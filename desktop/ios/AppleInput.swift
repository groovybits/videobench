// SPDX-License-Identifier: LGPL-2.1-or-later
import Accelerate
import AVFoundation

// The bridge owns both private file URLs and serializes jobs. Never return a
// partially written movie, a path from a framework error or a network URL.
enum AppleInput {
    private typealias Failure = AppleMovie.Failure

    // A retry may omit only timed metadata from the same staged input.
    struct MetadataChoice: Error { let count: Int }

    struct Receipt: Sendable {
        // Samples count audio frames per channel, regardless of the layout.
        let frames, samples, width, height, bytes, videoKbps, audioChannels, audioSampleRate: Int
        let firstVideoUs, videoEndUs, audioEndUs: Int64
        let rotation: Rotation
        let hasAudio: Bool
        var clockwise: Bool { rotation == .clockwise }
    }

    // Require the complete track matrix, including the translation that keeps
    // the rotated picture at the origin. Never silently discard an edit.
    enum Rotation: Sendable {
        case upright, clockwise, halfTurn, counterclockwise

        init(_ matrix: CGAffineTransform, size: CGSize) throws {
            if matrix.isIdentity {
                self = .upright
            } else if matrix == CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: size.height, ty: 0) {
                self = .clockwise
            } else if matrix == CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: size.width, ty: size.height) {
                self = .halfTurn
            } else if matrix == CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: size.width) {
                self = .counterclockwise
            } else {
                throw Failure("Use upright video or standard quarter-turns without mirroring, scaling or extra positioning.")
            }
        }

        var swapsAxes: Bool { self == .clockwise || self == .counterclockwise }

        var vImageCode: UInt8? {
            switch self {
            case .upright: nil
            case .clockwise: UInt8(kRotate90DegreesClockwise)
            case .halfTurn: UInt8(kRotate180DegreesClockwise)
            case .counterclockwise: UInt8(kRotate90DegreesCounterClockwise)
            }
        }
    }

    static func transcode(_ source: URL, to destination: URL, codec: AppleMovie.Codec,
                          container: AppleMovie.Container, bitrateKbps: Int, keepAudio: Bool,
                          confirmedMetadataTracks: Int = 0,
                          progress: @Sendable (Double) -> Void = { _ in }) async throws -> Receipt {
        do {
            try Task.checkCancellation()
            guard [1500, 4000, 8000].contains(bitrateKbps) else {
                throw Failure("Choose 1,500, 4,000 or 8,000 kb/s.")
            }
            guard source.isFileURL, destination.isFileURL,
                  (source.host ?? "").isEmpty, (destination.host ?? "").isEmpty,
                  ["mov", "mp4"].contains(source.pathExtension.lowercased()),
                  destination.pathExtension.lowercased() == container.rawValue else {
                throw Failure("Choose a local MOV or MP4 and a valid save format.")
            }
            guard !FileManager.default.fileExists(atPath: destination.path) else {
                throw Failure("The destination already exists. Choose another filename.")
            }
            let movie = try await inspect(source, codec: codec, container: container,
                                          bitrateKbps: bitrateKbps, keepAudio: keepAudio,
                                          confirmedMetadataTracks: confirmedMetadataTracks)
            try Task.checkCancellation()
            progress(0.05)
            let temp = destination.deletingLastPathComponent()
                .appendingPathComponent(UUID().uuidString).appendingPathExtension(container.rawValue)
            defer { try? FileManager.default.removeItem(at: temp) }
            try await movie.encode(temp, progress: progress)
            let bytes = try AppleMovie.byteCount(temp)
            guard bytes > 0 else { throw Failure("The encoder returned an empty file.") }
            guard bytes <= AppleMovie.maximumBytes else { throw AppleMovie.tooLarge }
            try Task.checkCancellation()
            progress(0.80)
            let receipt = try await movie.verify(temp, bytes: bytes, progress: progress)
            try Task.checkCancellation()
            try FileManager.default.moveItem(at: temp, to: destination)
            progress(1)
            return receipt
        } catch {
            if Task.isCancelled || error is CancellationError { throw CancellationError() }
            if let choice = error as? MetadataChoice { throw choice }
            if let failure = error as? Failure { throw failure }
            throw Failure("Cannot read or write this local movie. Check the file and available storage.")
        }
    }

    private static func asset(_ url: URL) -> AVURLAsset {
        var options: [String: Any] = [
            AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue,
            AVURLAssetAllowsCellularAccessKey: false,
            AVURLAssetAllowsExpensiveNetworkAccessKey: false,
            AVURLAssetAllowsConstrainedNetworkAccessKey: false,
            AVURLAssetPreferPreciseDurationAndTimingKey: true
        ]
        #if os(macOS)
        options[AVURLAssetShouldSupportAliasDataReferencesKey] = false
        #endif
        return AVURLAsset(url: url, options: options)
    }

    private static func inspect(_ source: URL, codec: AppleMovie.Codec, container: AppleMovie.Container,
                                bitrateKbps: Int, keepAudio: Bool, confirmedMetadataTracks: Int) async throws -> Recording {
        let values = try source.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true, let size = values.fileSize,
              (16...256 * 1024 * 1024).contains(size) else {
            throw Failure("Choose a regular MOV or MP4 file up to 256 MiB.")
        }
        let handle = try FileHandle(forReadingFrom: source)
        defer { try? handle.close() }
        guard let head = try handle.read(upToCount: 16), head.count == 16, head[4..<8].elementsEqual("ftyp".utf8)
        else { throw Failure("The file has no MOV or MP4 header.") }
        let sourceAsset = asset(source)
        let tracks = try await sourceAsset.load(.tracks)
        let videos = tracks.filter { $0.mediaType == .video }
        let sounds = tracks.filter { $0.mediaType == .audio }
        let metadata = tracks.filter { $0.mediaType == .metadata }.count
        guard videos.count == 1, let video = videos.first else {
            throw Failure("Found \(videos.count) video tracks. Choose a movie with one video track.")
        }
        guard videos.count + sounds.count + metadata == tracks.count else {
            throw Failure("This movie has other tracks, such as captions or timecode. Keep the original and choose a copy with only picture and sound.")
        }
        guard !keepAudio || sounds.count <= 1 else {
            throw Failure("Found \(sounds.count) audio tracks. Choose a copy with one AAC track, or turn off audio for a silent copy.")
        }
        let audio = sounds.first
        let descriptions = try await video.load(.formatDescriptions)
        guard descriptions.count == 1, let desc = descriptions.first else {
            throw Failure("The video format changes within the recording.")
        }
        try checkVideo(desc)
        let dims = CMVideoFormatDescriptionGetDimensions(desc)
        let sizeOnScreen = try await video.load(.naturalSize)
        guard min(dims.width, dims.height) >= 16, dims.width % 2 == 0, dims.height % 2 == 0,
              max(dims.width, dims.height) <= 1920, min(dims.width, dims.height) <= 1080,
              sizeOnScreen == CGSize(width: Int(dims.width), height: Int(dims.height)) else {
            throw Failure("Use even video dimensions up to 1920 × 1080 in either orientation.")
        }
        let matrix = try await video.load(.preferredTransform)
        let rotation = try Rotation(matrix, size: sizeOnScreen)
        let sound = keepAudio ? audio : nil
        let format = if let sound { try await audioFormat(sound) } else { (channels: 0, rate: CMTimeScale(48_000)) }
        let timing = try await CameraTimeline.read(sourceAsset, video: video, audio: sound, sampleRate: format.rate)
        guard metadata == confirmedMetadataTracks else {
            if metadata > 0, confirmedMetadataTracks == 0 { throw MetadataChoice(count: metadata) }
            throw Failure("The metadata selection changed. Reopen the source and try again.")
        }
        let writer = AppleMovie(codec: codec, container: container,
                                width: rotation.swapsAxes ? dims.height : dims.width,
                                height: rotation.swapsAxes ? dims.width : dims.height, bitrateKbps: bitrateKbps,
                                audioChannels: format.channels)
        return Recording(source: sourceAsset, video: video, audio: sound, timing: timing,
                         writer: writer, rotation: rotation)
    }

    private static func audioFormat(_ track: AVAssetTrack) async throws -> (channels: Int, rate: CMTimeScale) {
        let descriptions = try await track.load(.formatDescriptions)
        guard descriptions.count == 1, let description = descriptions.first,
              let spec = CMAudioFormatDescriptionGetStreamBasicDescription(description)?.pointee,
              spec.mFormatID == kAudioFormatMPEG4AAC, spec.mSampleRate == 44_100 || spec.mSampleRate == 48_000,
              spec.mChannelsPerFrame == 1 || (spec.mChannelsPerFrame == 2 && isStereo(description)) else {
            throw Failure("Keeping audio requires one mono or stereo 44.1 or 48 kHz AAC track. Turn off audio for a silent copy.")
        }
        return (Int(spec.mChannelsPerFrame), CMTimeScale(spec.mSampleRate))
    }

    // Two channels alone do not establish standard left/right order.
    private static func isStereo(_ format: CMAudioFormatDescription) -> Bool {
        var size = 0
        // The layout header precedes zero or more channel descriptions.
        guard let layout = CMAudioFormatDescriptionGetChannelLayout(format, sizeOut: &size),
              let header = MemoryLayout<AudioChannelLayout>.offset(of: \.mChannelDescriptions),
              size >= header else { return false }
        return layout.pointee.mChannelLayoutTag == kAudioChannelLayoutTag_Stereo
    }

    private struct Recording {
        let source: AVAsset
        let video: AVAssetTrack
        let audio: AVAssetTrack?
        let timing: CameraTimeline
        let writer: AppleMovie
        let rotation: Rotation

        func encode(_ url: URL, progress: @Sendable (Double) -> Void) async throws {
            let pcm = try audio.map {
                try readPCM(source, $0, timeline: timing, channels: writer.audioChannels, collect: true)
            } ?? []
            try Task.checkCancellation()
            let (reader, decoded) = try openPictures(source, video, timing)
            defer { if reader.status == .reading { reader.cancelReading() } }
            let count = timing.starts.count
            try await writer.write(to: url, timeline: timing, pcm: pcm) { index, target in
                let pixel = try picture(decoded, timing, index)
                try copy420(pixel, into: target, rotation: rotation)
                if index + 1 == count {
                    guard decoded.copyNextSampleBuffer() == nil, reader.status == .completed else {
                        throw Failure("Unexpected video at the end of the source.")
                    }
                }
                if index % max(1, count / 70) == 0 {
                    progress(0.10 + 0.65 * Double(index + 1) / Double(count))
                }
            }
        }

        // Independently reopen the encoded output before returning it. Confirm
        // the stream layout, packet payload rate, every picture and presented PCM.
        func verify(_ url: URL, bytes: Int, progress: @Sendable (Double) -> Void) async throws -> Receipt {
            let copy = asset(url)
            let tracks = try await copy.load(.tracks)
            let sound = tracks.first { $0.mediaType == .audio }
            let hasAudio = timing.audioCount > 0
            let mismatch = Failure("The finished movie did not pass the video and audio checks.")
            guard tracks.count == (hasAudio ? 2 : 1), (sound != nil) == hasAudio,
                  let track = tracks.first(where: { $0.mediaType == .video }),
                  try await track.load(.preferredTransform).isIdentity else { throw mismatch }
            let formats = try await track.load(.formatDescriptions)
            guard formats.count == 1, let format = formats.first,
                  CMFormatDescriptionGetMediaSubType(format) == writer.codec.fourCC else { throw mismatch }
            let dimensions = CMVideoFormatDescriptionGetDimensions(format)
            guard dimensions.width == writer.width, dimensions.height == writer.height else { throw mismatch }
            try checkVideo(format)
            let checked = try await CameraTimeline.read(copy, video: track, audio: sound, sampleRate: timing.sampleRate)
            guard checked.starts == timing.starts, checked.end == timing.end,
                  checked.audioCount == timing.audioCount else { throw mismatch }
            if let sound {
                let format = try await audioFormat(sound)
                guard format.channels == writer.audioChannels, format.rate == timing.sampleRate else { throw mismatch }
                _ = try readPCM(copy, sound, timeline: checked, channels: writer.audioChannels, collect: false)
            }
            let kbps = try videoRate(copy, track, checked)
            let (reader, output) = try openPictures(copy, track, checked)
            defer { if reader.status == .reading { reader.cancelReading() } }
            let count = checked.starts.count
            for index in 0..<count {
                try Task.checkCancellation()
                try autoreleasepool {
                    let pixel = try picture(output, checked, index)
                    guard CVPixelBufferGetWidth(pixel) == writer.width, CVPixelBufferGetHeight(pixel) == writer.height
                    else { throw mismatch }
                }
                if index % max(1, count / 18) == 0 {
                    progress(0.81 + 0.18 * Double(index + 1) / Double(count))
                }
            }
            guard output.copyNextSampleBuffer() == nil, reader.status == .completed else { throw mismatch }
            func us(_ time: CMTime) -> Int64 {
                CMTimeConvertScale(time, timescale: 1_000_000, method: .default).value
            }
            return Receipt(frames: count, samples: checked.audioCount, width: Int(writer.width),
                           height: Int(writer.height), bytes: bytes, videoKbps: kbps,
                           audioChannels: writer.audioChannels, audioSampleRate: hasAudio ? Int(checked.sampleRate) : 0,
                           firstVideoUs: us(checked.starts[0]),
                           videoEndUs: us(checked.end),
                           audioEndUs: us(CMTime(value: Int64(checked.audioCount), timescale: checked.sampleRate)),
                           rotation: rotation, hasAudio: hasAudio)
        }
    }

    private static func videoRate(_ asset: AVAsset, _ video: AVAssetTrack,
                                  _ timing: CameraTimeline) throws -> Int {
        let failure = Failure("The encoded video packets could not be verified.")
        let reader = try AVAssetReader(asset: asset)
        defer { if reader.status == .reading { reader.cancelReading() } }
        let output = AVAssetReaderTrackOutput(track: video, outputSettings: nil)
        guard reader.canAdd(output) else { throw failure }
        reader.add(output)
        guard reader.startReading() else { throw failure }
        var count = 0, bytes = 0, markers = 0
        while let sample = output.copyNextSampleBuffer() {
            try Task.checkCancellation()
            let n = CMSampleBufferGetNumSamples(sample)
            let size = CMSampleBufferGetTotalSampleSize(sample)
            if n == 0 {
                markers += 1
                guard markers <= 16, size == 0 else { throw failure }
                continue
            }
            guard n == 1, count < timing.starts.count, size > 0, size <= AppleMovie.maximumBytes - bytes,
                  CMSampleBufferGetOutputPresentationTimeStamp(sample) == timing.starts[count],
                  CMSampleBufferGetDuration(sample) == timing.hold(count) else { throw failure }
            bytes += size
            count += 1
        }
        guard count == timing.starts.count, reader.status == .completed else { throw failure }
        return Int((Double(bytes) * 8 / (timing.end - timing.starts[0]).seconds / 1000).rounded())
    }

    private static func openPictures(_ asset: AVAsset, _ track: AVAssetTrack, _ timing: CameraTimeline)
        throws -> (AVAssetReader, AVAssetReaderTrackOutput) {
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        ])
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw Failure("Cannot open the video track on this device.") }
        reader.add(output)
        // AVAssetReader can synthesize a black picture during an empty edit.
        if timing.delayed { reader.timeRange = CMTimeRange(start: timing.starts[0], end: timing.end) }
        guard reader.startReading() else { throw Failure("This device cannot start the video decoder.") }
        return (reader, output)
    }

    private static func picture(_ output: AVAssetReaderTrackOutput, _ timing: CameraTimeline,
                                _ index: Int) throws -> CVPixelBuffer {
        guard let sample = output.copyNextSampleBuffer(), let pixel = CMSampleBufferGetImageBuffer(sample) else {
            throw Failure("The video stopped before all pictures could be read.")
        }
        // The decoder may omit a duration. Check every PTS and the track endpoint.
        let interval = CMSampleBufferGetDuration(sample)
        guard CMSampleBufferGetPresentationTimeStamp(sample) == timing.starts[index],
              !interval.isValid || interval == timing.hold(index) else {
            throw Failure("Unsupported picture timing at frame \(index + 1).")
        }
        guard CVPixelBufferGetPixelFormatType(pixel) == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
              CVPixelBufferGetPlaneCount(pixel) == 2 else { throw Failure("Unexpected decoded pixel format.") }
        for (key, value) in colorTags {
            guard let tag = CVBufferCopyAttachment(pixel, key, nil), CFEqual(tag, value) else {
                throw Failure("Missing or changing BT.709 picture color information.")
            }
        }
        return pixel
    }

    // MOV may spell out a square pixel shape. Never reinterpret anamorphic
    // material as square or round a near-equal spacing ratio to unity.
    private static func squarePixels(_ value: Any?) -> Bool {
        guard let value else { return true }
        guard let spacing = value as? [String: Any],
              let x = spacing[kCVImageBufferPixelAspectRatioHorizontalSpacingKey as String] as? UInt32,
              let y = spacing[kCVImageBufferPixelAspectRatioVerticalSpacingKey as String] as? UInt32
        else { return false }
        return x > 0 && x == y
    }

    private static func checkVideo(_ d: CMVideoFormatDescription) throws {
        guard let fields = CMFormatDescriptionGetExtensions(d) as? [String: Any],
              (fields[kCMFormatDescriptionExtension_FullRangeVideo as String] as? NSNumber)?.boolValue == false,
              fields[kCMFormatDescriptionExtension_ColorPrimaries as String] as? String == AVVideoColorPrimaries_ITU_R_709_2,
              fields[kCMFormatDescriptionExtension_TransferFunction as String] as? String == AVVideoTransferFunction_ITU_R_709_2,
              fields[kCMFormatDescriptionExtension_YCbCrMatrix as String] as? String == AVVideoYCbCrMatrix_ITU_R_709_2,
              (fields[kCMFormatDescriptionExtension_FieldCount as String] as? NSNumber)?.intValue == 1,
              fields[kCMFormatDescriptionExtension_CleanAperture as String] == nil,
              squarePixels(fields[kCMFormatDescriptionExtension_PixelAspectRatio as String]),
              let atoms = fields[kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms as String] as? [String: Data]
        else { throw Failure("Use progressive, limited-range BT.709 with square pixels and no crop.") }
        switch CMFormatDescriptionGetMediaSubType(d) {
        case kCMVideoCodecType_H264:
            guard let avc = atoms["avcC"], avc.count >= 7, avc[0] == 1,
                  [66, 77, 88, 100].contains(avc[1]) else { throw Failure("Choose 8-bit H.264 Baseline, Main, Extended or High.") }
        case kCMVideoCodecType_HEVC:
            guard let hevc = atoms["hvcC"], hevc.count >= 23, hevc[0] == 1, hevc[1] & 31 == 1,
                  hevc[16] & 3 == 1, hevc[17] & 7 == 0, hevc[18] & 7 == 0 else {
                throw Failure("Use HEVC Main, 8-bit 4:2:0.")
            }
        default: throw Failure("Choose H.264 (avc1) or HEVC (hvc1).")
        }
    }

    // 120 s of interleaved Int16 PCM uses at most 23,040,000 bytes in stereo.
    private static func readPCM(_ asset: AVAsset, _ track: AVAssetTrack, timeline: CameraTimeline,
                                channels: Int, collect: Bool) throws -> [Int16] {
        let count = timeline.audioCount
        let stride = channels * MemoryLayout<Int16>.stride
        let reader = try AVAssetReader(asset: asset)
        defer { if reader.status == .reading { reader.cancelReading() } }
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsFloatKey: false,
            AVLinearPCMIsNonInterleaved: false
        ])
        guard reader.canAdd(output) else { throw Failure("Cannot decode audio") }
        reader.add(output)
        guard reader.startReading() else { throw Failure("This device cannot start the audio decoder.") }
        var pcm = [Int16](repeating: 0, count: collect ? count * channels : 0)
        var cursor = 0
        while let buffer = output.copyNextSampleBuffer() {
            try Task.checkCancellation()
            let n = CMSampleBufferGetNumSamples(buffer)
            guard n > 0, n <= count - cursor,
                  CMSampleBufferGetPresentationTimeStamp(buffer) == CMTime(value: Int64(cursor), timescale: timeline.sampleRate),
                  let d = CMSampleBufferGetFormatDescription(buffer),
                  let spec = CMAudioFormatDescriptionGetStreamBasicDescription(d)?.pointee,
                  spec.mSampleRate == Double(timeline.sampleRate), spec.mChannelsPerFrame == channels,
                  spec.mBytesPerFrame == stride, channels == 1 || isStereo(d),
                  let block = CMSampleBufferGetDataBuffer(buffer),
                  CMBlockBufferGetDataLength(block) == n * stride else {
                throw Failure("Audio format, timing or sample count changed at \(cursor)")
            }
            if collect {
                let status = pcm.withUnsafeMutableBytes { bytes -> OSStatus in
                    guard let base = bytes.baseAddress else { return -1 }
                    return CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: n * stride,
                                                       destination: base.advanced(by: cursor * stride))
                }
                guard status == noErr else { throw Failure("Audio block copy failed.") }
            }
            cursor += n
        }
        guard reader.status == .completed, cursor == count else {
            throw Failure("Audio ended at sample \(cursor) of \(count).")
        }
        return pcm
    }

    private static var colorTags: [(CFString, CFString)] {
        [
            (kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2),
            (kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_709_2),
            (kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2)
        ]
    }

    static func copy420(_ src: CVPixelBuffer, into dst: CVPixelBuffer, rotation: Rotation) throws {
        guard src !== dst, CVPixelBufferGetPixelFormatType(src) == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
              CVPixelBufferGetPlaneCount(src) == 2 else { throw Failure("Unexpected input pixel format.") }
        guard CVPixelBufferGetPixelFormatType(dst) == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
              CVPixelBufferGetPlaneCount(dst) == 2 else { throw Failure("Unexpected output pixel format.") }
        for (key, value) in colorTags {
            CVBufferSetAttachment(dst, key, value, .shouldPropagate)
        }
        guard CVPixelBufferLockBaseAddress(src, .readOnly) == kCVReturnSuccess else {
            throw Failure("Cannot lock input")
        }
        defer { CVPixelBufferUnlockBaseAddress(src, .readOnly) }
        guard CVPixelBufferLockBaseAddress(dst, []) == kCVReturnSuccess else { throw Failure("Cannot lock output") }
        defer { CVPixelBufferUnlockBaseAddress(dst, []) }
        for plane in 0..<2 {
            let w = CVPixelBufferGetWidthOfPlane(src, plane), h = CVPixelBufferGetHeightOfPlane(src, plane)
            let ins = CVPixelBufferGetBytesPerRowOfPlane(src, plane)
            let outs = CVPixelBufferGetBytesPerRowOfPlane(dst, plane)
            let unit = plane == 0 ? 1 : 2
            let outWidth = rotation.swapsAxes ? h : w
            let outHeight = rotation.swapsAxes ? w : h
            guard let from = CVPixelBufferGetBaseAddressOfPlane(src, plane),
                  let to = CVPixelBufferGetBaseAddressOfPlane(dst, plane),
                  CVPixelBufferGetWidthOfPlane(dst, plane) == outWidth,
                  CVPixelBufferGetHeightOfPlane(dst, plane) == outHeight,
                  ins >= w * unit, outs >= outWidth * unit else {
                throw Failure("Invalid plane dimensions or strides")
            }
            if let code = rotation.vImageCode {
                // Treat each interleaved CbCr pair as one 16-bit cell, without conversion.
                var source = vImage_Buffer(data: from, height: UInt(h), width: UInt(w), rowBytes: ins)
                var target = vImage_Buffer(data: to, height: UInt(outHeight), width: UInt(outWidth), rowBytes: outs)
                let flags = vImage_Flags(kvImageDoNotTile)
                let status = plane == 0
                    ? vImageRotate90_Planar8(&source, &target, code, 0, flags)
                    : vImageRotate90_Planar16U(&source, &target, code, 0, flags)
                guard status == kvImageNoError else { throw Failure("Cannot rotate the camera picture.") }
            } else {
                for y in 0..<h {
                    to.advanced(by: y * outs).copyMemory(from: from.advanced(by: y * ins), byteCount: w * unit)
                }
            }
        }
    }
}
