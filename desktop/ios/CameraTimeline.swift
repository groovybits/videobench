// SPDX-License-Identifier: LGPL-2.1-or-later
import AVFoundation

// Exact movie times. A nominal frame rate is only an encoder hint for a
// delayed recording. It cannot describe the individual picture intervals.
struct CameraTimeline: Sendable {
    private typealias Failure = AppleMovie.Failure
    static let maximumFrames = 3600
    static let maximumSeconds = 120

    let starts: [CMTime]
    let end: CMTime
    let audioCount: Int
    let sampleRate: CMTimeScale
    let encoderRate: Int32
    let explicitHolds: Bool
    var delayed: Bool { (starts.first ?? .zero) > .zero }
    let scale: CMTimeScale
    // Use a clock divisible by both track clocks, even when a picture
    // ends between audio samples. Divide first to stay within Int32.
    var movieScale: CMTimeScale {
        var a = sampleRate, b = scale
        while b != 0 { (a, b) = (b, a % b) }
        return sampleRate / a * scale
    }

    func hold(_ index: Int) -> CMTime {
        (index + 1 < starts.count ? starts[index + 1] : end) - starts[index]
    }

    static func read(_ asset: AVAsset, video: AVAssetTrack, audio: AVAssetTrack?,
                     sampleRate: CMTimeScale) async throws -> Self {
        let range = try await video.load(.timeRange)
        let end = try await asset.load(.duration)
        guard range.start == .zero, end.isNumeric, end.epoch == 0, end == range.duration,
              end > .zero, end <= CMTime(value: Int64(maximumSeconds), timescale: 1) else {
            throw Failure("Choose a movie with a complete video track up to 120 seconds.")
        }
        let segments = try await video.load(.segments)
        let rate = try await video.load(.nominalFrameRate)
        let samples = try await audioSamples(audio, videoEnd: end, sampleRate: sampleRate)
        try Task.checkCancellation()
        if segments.count == 1 {
            let run = segments[0].timeMapping
            guard !segments[0].isEmpty, run.target == range, run.source.duration == end else {
                throw Failure("Choose one continuous full-speed video track.")
            }
            if rate >= 29, rate < 30, try await video.load(.naturalTimeScale) == 600 {
                return try camera600(asset, video: video, start: run.source.start, end: end,
                                     rate: rate, samples: samples, sampleRate: sampleRate)
            }
            return try continuous(rate: rate, end: end, audioCount: samples, sampleRate: sampleRate)
        }

        // Accept a single short empty edit followed by one full-speed run.
        // Audio, if requested, must start at zero and overlap the pictures.
        guard segments.count == 2, segments[0].isEmpty, !segments[1].isEmpty else {
            throw Failure("Choose a continuous clip without cuts or gaps.")
        }
        let lead = segments[0].timeMapping.target
        let run = segments[1].timeMapping
        let limit = CMTime(value: 150, timescale: 600)
        let audioEnd = CMTime(value: Int64(samples), timescale: sampleRate)
        guard lead.start == .zero, lead.duration > .zero, lead.duration <= limit,
              run.source.start == .zero, run.source.duration == run.target.duration,
              run.target.start == lead.duration, run.target.end == end,
              samples == 0 || (audioEnd > lead.duration && end - audioEnd <= limit),
              rate.isFinite, rate >= 24, rate <= 60 else {
            throw Failure("This camera timing is unsupported. Use full-speed video with a lead and tail up to 250 ms.")
        }
        let starts = try delayedStarts(asset, video: video, first: lead.duration, end: end)
        return Self(starts: starts, end: end, audioCount: samples, sampleRate: sampleRate,
                    encoderRate: Int32(rate.rounded()), explicitHolds: true, scale: 600)
    }

    // The float only selects a candidate clock. Require an exact endpoint,
    // then AppleInput checks each decoded picture against this schedule.
    static func continuous(rate: Float, end: CMTime, audioCount: Int,
                           sampleRate: CMTimeScale = 48_000) throws -> Self {
        guard sampleRate == 44_100 || sampleRate == 48_000 else { throw Failure("Unsupported audio sample rate.") }
        let rates: [(scale: CMTimeScale, step: Int64)] = [
            (24, 1), (25, 1), (30, 1), (50, 1), (60, 1),
            (24_000, 1001), (30_000, 1001), (60_000, 1001)
        ]
        // AVFoundation can report adjacent Float values for the same
        // fractional rate in MOV and MP4. Never round picture times.
        guard let (scale, step) = rates.first(where: {
            let fps = Float($0.scale) / Float($0.step)
            return $0.step == 1 ? rate == fps : abs(fps - rate) <= fps.ulp
        }) else {
            throw Failure("Choose continuous video at 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps.")
        }
        let ticks = CMTimeConvertScale(end, timescale: scale, method: .default)
        guard ticks.isNumeric, ticks == end, ticks.value > 0, ticks.value.isMultiple(of: step),
              ticks.value / step <= maximumFrames else {
            throw Failure("Choose a clip with up to 3,600 complete pictures.")
        }
        let audioEnd = CMTime(value: Int64(audioCount), timescale: sampleRate)
        guard audioCount == 0 || (audioEnd > .zero && audioEnd <= end &&
                end - audioEnd <= CMTime(value: 1, timescale: 4)) else {
            throw Failure("Keep continuous audio ending with the picture or up to 250 ms earlier, or turn off audio.")
        }
        let starts = (0..<(ticks.value / step)).map { CMTime(value: $0 * step, timescale: scale) }
        return Self(starts: starts, end: ticks, audioCount: audioCount, sampleRate: sampleRate,
                    encoderRate: Int32(rate.rounded()), explicitHolds: false, scale: scale)
    }

    private static func audioSamples(_ audio: AVAssetTrack?, videoEnd: CMTime,
                                     sampleRate: CMTimeScale) async throws -> Int {
        guard let audio else { return 0 }
        let range = try await audio.load(.timeRange)
        let sound = try await audio.load(.segments)
        let count = CMTimeConvertScale(range.duration, timescale: sampleRate, method: .default)
        guard range.start == .zero, range.duration.isNumeric, range.duration.epoch == 0,
              range.duration > .zero, range.duration <= videoEnd, count == range.duration,
              sound.count == 1, !sound[0].isEmpty, sound[0].timeMapping.target == range,
              sound[0].timeMapping.source.duration == range.duration else {
            throw Failure("Audio must be continuous from the start. Choose another clip or turn off audio.")
        }
        return Int(count.value)
    }

    // A single full-speed edit may remove a decode lead even though the
    // first displayed picture is at zero. Read the *output* duration with
    // each presentation time. Decode-order packet spacing isn't a hold.
    private static func camera600(_ asset: AVAsset, video: AVAssetTrack, start: CMTime,
                                  end: CMTime, rate: Float, samples: Int, sampleRate: CMTimeScale) throws -> Self {
        let failure = Failure("This camera edit needs continuous picture times. Choose a full-speed recording.")
        func exact(_ t: CMTime) throws -> CMTime {
            let value = CMTimeConvertScale(t, timescale: 600, method: .default)
            guard t.isNumeric, t.epoch == 0, value.isNumeric, value == t else { throw failure }
            return value
        }
        let offset = try exact(start)
        let finish = try exact(end)
        let limit = CMTime(value: 1, timescale: 4)
        let audioEnd = CMTime(value: Int64(samples), timescale: sampleRate)
        guard offset >= .zero, offset <= limit, sampleRate == 44_100 || sampleRate == 48_000,
              samples == 0 || (audioEnd > .zero && audioEnd <= finish && finish - audioEnd <= limit)
        else { throw failure }

        let reader = try AVAssetReader(asset: asset)
        defer { if reader.status == .reading { reader.cancelReading() } }
        let packets = AVAssetReaderTrackOutput(track: video, outputSettings: nil)
        guard reader.canAdd(packets) else { throw failure }
        reader.add(packets)
        guard reader.startReading() else { throw failure }
        var times = [EditedPicture]()
        var markers = 0
        while let sample = packets.copyNextSampleBuffer() {
            try Task.checkCancellation()
            let count = CMSampleBufferGetNumSamples(sample)
            let size = CMSampleBufferGetTotalSampleSize(sample)
            if count == 0 {
                markers += 1
                guard markers <= 16, size == 0 else { throw failure }
                continue
            }
            guard count == 1, size > 0, times.count < maximumFrames else { throw failure }
            let pts = try exact(CMSampleBufferGetOutputPresentationTimeStamp(sample))
            let media = try exact(CMSampleBufferGetPresentationTimeStamp(sample))
            let hold = try exact(CMSampleBufferGetOutputDuration(sample))
            let raw = try exact(CMSampleBufferGetDuration(sample))
            guard media == pts + offset else { throw failure }
            times.append((pts, hold, raw))
        }
        guard reader.status == .completed else { throw failure }
        let starts = try editedStarts(times, offset: offset, finish: finish)
        return Self(starts: starts, end: finish, audioCount: samples, sampleRate: sampleRate,
                    encoderRate: Int32(rate.rounded()), explicitHolds: true, scale: 600)
    }

    typealias EditedPicture = (pts: CMTime, hold: CMTime, raw: CMTime)

    // Require a complete presentation timeline and account for the entire
    // media edit. A short raw last sample can look complete after the edit.
    static func editedStarts(_ times: [EditedPicture], offset: CMTime, finish: CMTime) throws -> [CMTime] {
        let failure = Failure("The camera picture times do not cover this edit. Choose a continuous recording.")
        guard times.count <= maximumFrames, times.contains(where: { $0.hold.value == 20 }),
              times.contains(where: { $0.hold.value == 21 }) else { throw failure }
        let ordered = times.sorted { $0.pts < $1.pts }
        var cursor = CMTime.zero
        for (pts, hold, raw) in ordered {
            guard pts == cursor, hold.timescale == 600, hold.value == 20 || hold.value == 21 else { throw failure }
            cursor = pts + hold
            let required = cursor == finish ? hold + offset : hold
            guard cursor <= finish, raw == required else { throw failure }
        }
        guard cursor == finish else { throw failure }
        return ordered.map { $0.pts }
    }

    // For a delayed camera track, require each compressed sample to carry its
    // own duration in presentation order. This also proves the final hold.
    private static func delayedStarts(_ asset: AVAsset, video: AVAssetTrack,
                                      first: CMTime, end: CMTime) throws -> [CMTime] {
        let reader = try AVAssetReader(asset: asset)
        defer { if reader.status == .reading { reader.cancelReading() } }
        let packets = AVAssetReaderTrackOutput(track: video, outputSettings: nil)
        guard reader.canAdd(packets) else { throw Failure("Cannot read camera frame times.") }
        reader.add(packets)
        guard reader.startReading() else { throw Failure("Cannot start checking camera frame times.") }
        var starts = [CMTime]()
        var cursor = first
        var markers = 0
        while let sample = packets.copyNextSampleBuffer() {
            try Task.checkCancellation()
            let count = CMSampleBufferGetNumSamples(sample)
            let size = CMSampleBufferGetTotalSampleSize(sample)
            if count == 0 {
                markers += 1
                guard markers <= 16, size == 0 else { throw Failure("Invalid camera timing markers.") }
                continue
            }
            let pts = CMSampleBufferGetOutputPresentationTimeStamp(sample)
            let duration = CMSampleBufferGetDuration(sample)
            let start = CMTimeConvertScale(pts, timescale: 600, method: .default)
            let hold = CMTimeConvertScale(duration, timescale: 600, method: .default)
            guard count == 1, starts.count < maximumFrames, size > 0,
                  pts.isNumeric, pts.epoch == 0, pts == cursor, start == pts,
                  CMSampleBufferGetPresentationTimeStamp(sample) + first == pts,
                  duration.isNumeric, duration.epoch == 0, hold == duration,
                  (10...25).contains(hold.value), pts + hold <= end else {
                throw Failure("This delayed recording needs up to 3,600 ordered pictures with continuous 600 Hz timing.")
            }
            starts.append(start)
            cursor = start + hold
        }
        guard reader.status == .completed, starts.count >= 2, cursor == end else {
            throw Failure("The camera recording ends before its picture timing is complete.")
        }
        return starts
    }
}
