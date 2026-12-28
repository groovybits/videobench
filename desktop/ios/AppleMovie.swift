// SPDX-License-Identifier: LGPL-2.1-or-later
import AVFoundation

// One offline encode at a time. Only the caller can publish a checked file.
struct AppleMovie: Sendable {
    enum Codec: String, CaseIterable, Sendable {
        case h264, hevc
        var type: AVVideoCodecType { self == .h264 ? .h264 : .hevc }
        var fourCC: CMVideoCodecType { self == .h264 ? kCMVideoCodecType_H264 : kCMVideoCodecType_HEVC }
    }

    enum Container: String, CaseIterable, Sendable {
        case mp4, mov
        var type: AVFileType { self == .mp4 ? .mp4 : .mov }
    }

    struct Failure: LocalizedError, Sendable {
        let message: String
        var errorDescription: String? { message }
        init(_ message: String) { self.message = message }
    }

    static let maximumBytes = 64 * 1024 * 1024
    static let tooLarge = Failure("The copy exceeds 64 MiB. Choose a lower bitrate or a shorter clip.")
    let codec: Codec
    let container: Container
    let width: Int32
    let height: Int32
    let bitrateKbps: Int
    let audioChannels: Int

    // Awaiting both inputs simultaneously can stall when one codec is draining.
    // Advance whichever is ready, preferring the earlier timestamp on a tie.
    func write(to url: URL, timeline: CameraTimeline, pcm: [Int16],
               render: (Int, CVPixelBuffer) throws -> Void) async throws {
        try Task.checkCancellation()
        let writer = try AVAssetWriter(outputURL: url, fileType: container.type)
        writer.movieTimeScale = timeline.movieScale
        let settings: [String: Any] = [
            AVVideoCodecKey: codec.type, AVVideoWidthKey: width, AVVideoHeightKey: height,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: bitrateKbps * 1000,
                AVVideoExpectedSourceFrameRateKey: timeline.encoderRate,
                AVVideoAllowFrameReorderingKey: false
            ] as [String: Any],
            AVVideoColorPropertiesKey: [
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2
            ]
        ]
        guard writer.canApply(outputSettings: settings, forMediaType: .video) else {
            throw Failure("This device cannot apply those video settings. Try another codec or size.")
        }
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
        input.expectsMediaDataInRealTime = false
        input.mediaTimeScale = timeline.scale
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height
        ])
        guard writer.canAdd(input) else { throw Failure("Cannot add the video track.") }
        writer.add(input)
        guard timeline.audioCount == 0 ? audioChannels == 0 : (1...2).contains(audioChannels),
              pcm.count == timeline.audioCount * audioChannels else {
            throw Failure("Audio length or channel count changed before encoding.")
        }
        let sound = pcm.isEmpty ? nil : try AudioTrack(
            writer: writer, pcm: pcm, channels: audioChannels, sampleRate: timeline.sampleRate)
        guard writer.startWriting() else { throw Failure("Cannot start this encoder. Check storage and codec support.") }
        defer { if writer.status == .writing { writer.cancelWriting() } }
        writer.startSession(atSourceTime: .zero)
        guard let pool = adaptor.pixelBufferPool else { throw Failure("Cannot allocate a video buffer pool.") }
        let bounds = [kCVPixelBufferPoolAllocationThresholdKey as String: 24] as CFDictionary
        let frames = timeline.starts.count
        var frame = 0
        var deadline = ContinuousClock.now + .seconds(10)
        while frame < frames || sound?.pending == true {
            try Task.checkCancellation()
            guard writer.status == .writing else { throw Failure("The encoder stopped before completing the movie.") }
            let pts = frame < frames ? timeline.starts[frame] : timeline.end
            let videoReady = frame < frames && input.isReadyForMoreMediaData
            if let sound, sound.pending, sound.input.isReadyForMoreMediaData,
               !videoReady || sound.pts <= pts {
                try sound.append()
                if !sound.pending { sound.input.markAsFinished() }
            } else if videoReady {
                try autoreleasepool {
                    var pixel: CVPixelBuffer?
                    let status = CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(nil, pool, bounds, &pixel)
                    guard status == kCVReturnSuccess, let pixel else {
                        throw Failure("Cannot allocate another video buffer. Try a smaller picture size.")
                    }
                    try render(frame, pixel)
                    try Task.checkCancellation()
                    if timeline.explicitHolds {
                        try appendTimed(pixel, at: pts, duration: timeline.hold(frame), to: input)
                    } else if !adaptor.append(pixel, withPresentationTime: pts) {
                        throw Failure("The encoder rejected a video picture.")
                    }
                }
                frame += 1
                if frame.isMultiple(of: 30), try Self.byteCount(url) > Self.maximumBytes { throw Self.tooLarge }
                if frame == frames { input.markAsFinished() }
            } else {
                guard ContinuousClock.now < deadline else { throw Failure("The encoder stopped responding.") }
                try await Task.sleep(for: .milliseconds(2))
                continue
            }
            deadline = ContinuousClock.now + .seconds(10)
        }

        // Explicit durations preserve the last variable hold. Let a shorter
        // audio track finish on its own sample boundary without stretching it.
        if !timeline.explicitHolds { writer.endSession(atSourceTime: timeline.end) }
        try Task.checkCancellation()
        await writer.finishWriting()
        try Task.checkCancellation()
        guard writer.status == .completed else { throw Failure("The device could not finish writing the movie.") }
    }

    static func byteCount(_ url: URL) throws -> Int {
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        guard let value = attributes[.size] as? NSNumber else { throw Failure("Unknown movie size.") }
        return value.intValue
    }

    private func appendTimed(_ pixel: CVPixelBuffer, at pts: CMTime, duration: CMTime,
                             to input: AVAssetWriterInput) throws {
        var format: CMVideoFormatDescription?
        var sample: CMSampleBuffer?
        var timing = CMSampleTimingInfo(duration: duration, presentationTimeStamp: pts, decodeTimeStamp: .invalid)
        guard CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: pixel,
                  formatDescriptionOut: &format) == noErr, let format,
              CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: pixel,
                  formatDescription: format, sampleTiming: &timing, sampleBufferOut: &sample) == noErr,
              let sample, input.append(sample) else {
            throw Failure("The encoder rejected the camera picture timing.")
        }
    }

    private final class AudioTrack {
        let input: AVAssetWriterInput
        let format: CMAudioFormatDescription
        let pcm: [Int16]
        let channels: Int
        let sampleRate: CMTimeScale
        // Count frames for timestamps. Byte offsets include both interleaved channels.
        var cursor = 0
        var remaining: Int { pcm.count / channels - cursor }
        var pending: Bool { remaining > 0 }
        var pts: CMTime { CMTime(value: Int64(cursor), timescale: sampleRate) }

        init(writer: AVAssetWriter, pcm: [Int16], channels: Int, sampleRate: CMTimeScale) throws {
            self.sampleRate = sampleRate
            self.pcm = pcm
            self.channels = channels
            guard let source = AVAudioFormat(commonFormat: .pcmFormatInt16,
                    sampleRate: Double(sampleRate), channels: AVAudioChannelCount(channels),
                    interleaved: true) else {
                throw Failure("Cannot set up the requested audio channels on this device.")
            }
            format = source.formatDescription
            let settings: [String: Any] = [
                AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: sampleRate,
                AVNumberOfChannelsKey: channels, AVEncoderBitRateKey: 96_000 * channels
            ]
            guard writer.canApply(outputSettings: settings, forMediaType: .audio) else {
                throw Failure("This device cannot encode this AAC layout.")
            }
            input = AVAssetWriterInput(mediaType: .audio, outputSettings: settings, sourceFormatHint: format)
            input.expectsMediaDataInRealTime = false
            guard writer.canAdd(input) else { throw Failure("Cannot add the audio track.") }
            writer.add(input)
        }

        func append() throws {
            let count = min(1024, remaining)
            var stride = channels * MemoryLayout<Int16>.stride
            let bytes = count * stride
            var block: CMBlockBuffer?
            let allocation = CMBlockBufferCreateWithMemoryBlock(
                allocator: nil, memoryBlock: nil, blockLength: bytes, blockAllocator: nil,
                customBlockSource: nil, offsetToData: 0, dataLength: bytes, flags: 0, blockBufferOut: &block)
            guard allocation == noErr, let block else { throw Failure("Cannot allocate audio storage.") }
            // The encoder may retain this block past the Swift buffer lifetime.
            try pcm.withUnsafeBytes { raw in
                guard let base = raw.baseAddress,
                      CMBlockBufferReplaceDataBytes(with: base.advanced(by: cursor * stride),
                          blockBuffer: block, offsetIntoDestination: 0, dataLength: bytes) == noErr else {
                    throw Failure("Cannot copy the audio samples.")
                }
            }
            var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: sampleRate),
                                            presentationTimeStamp: pts, decodeTimeStamp: .invalid)
            var buffer: CMSampleBuffer?
            let status = CMSampleBufferCreateReady(
                allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: count,
                sampleTimingEntryCount: 1, sampleTimingArray: &timing,
                sampleSizeEntryCount: 1, sampleSizeArray: &stride, sampleBufferOut: &buffer)
            guard status == noErr, let buffer, input.append(buffer) else {
                throw Failure("The encoder rejected an audio buffer.")
            }
            cursor += count
        }
    }
}
