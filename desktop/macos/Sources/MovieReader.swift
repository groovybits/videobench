// Local, bounded preview decoding on the caller's dedicated serial queue.
// Presentation times come from AVFoundation's asset timeline, never a display clock.
import AVFoundation
import CoreImage
import Foundation
import os

final class MovieReader {
    private enum Failure: Error {
        case unsupported, invalidRange, unavailable, badSample, cancelled
    }

    private struct Source {
        let asset: AVURLAsset
        let track: AVAssetTrack
        let emptyEdits: [CMTimeRange]
        let orientation: CGAffineTransform
        let aperture: CGRect
        let width: Int
        let height: Int
        let durationUs: Int
    }

    private static let maxTimeUs = 7 * 24 * 60 * 60 * 1_000_000
    private let reader: AVAssetReader
    private let output: AVAssetReaderTrackOutput
    private let source: Source
    private let startUs, endUs, width, height: Int
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    private var nextEdit = 0
    private var previousUs = -1
    private var cancelled = false
    private var finished = false

    private static func microseconds(_ time: CMTime) throws -> Int {
        guard time.isNumeric, time.epoch == 0 else { throw Failure.badSample }
        let us = time.convertScale(1_000_000, method: .roundHalfAwayFromZero)
        guard us.isNumeric, us.value >= -Int64(maxTimeUs), us.value <= Int64(maxTimeUs) else {
            throw Failure.badSample
        }
        return Int(us.value)
    }

    private static func validSize(_ size: CGSize) -> Bool {
        size.width >= 32 && size.height >= 32 && size.width <= 3840 && size.height <= 3840 &&
        size.width * size.height <= 3840 * 2160 && size.width <= 4 * size.height && size.height <= 4 * size.width
    }

    private static func metadata(_ asset: AVURLAsset) async throws -> Source {
        let tracks = try await asset.loadTracks(withMediaType: .video)
        guard tracks.count == 1, let track = tracks.first else { throw Failure.unsupported }
        let duration = try microseconds(await asset.load(.duration))
        let formats = try await track.load(.formatDescriptions)
        guard duration > 0, formats.count == 1, let format = formats.first else { throw Failure.unsupported }
        let encoded = CMVideoFormatDescriptionGetDimensions(format)
        let aperture = CMVideoFormatDescriptionGetCleanAperture(format, originIsAtTopLeft: false)
        let size = CMVideoFormatDescriptionGetPresentationDimensions(format, usePixelAspectRatio: true, useCleanAperture: true)
        guard validSize(CGSize(width: Int(encoded.width), height: Int(encoded.height))),
              validSize(size), validSize(aperture.size),
              CGRect(x: 0, y: 0, width: Int(encoded.width), height: Int(encoded.height)).contains(aperture)
        else { throw Failure.unsupported }

        // AV track transforms use a top-left origin. CI uses a bottom-left
        // origin. Apply only the linear part, then normalize the resulting extent.
        let t = try await track.load(.preferredTransform)
        let axes = [t.a, t.b, t.c, t.d]
        guard axes.allSatisfy({ $0 == 0 || abs($0) == 1 }),
              abs(t.a) + abs(t.b) == 1, abs(t.c) + abs(t.d) == 1, abs(t.a*t.d - t.b*t.c) == 1
        else { throw Failure.unsupported }
        let orientation = CGAffineTransform(a: t.a, b: -t.b, c: -t.c, d: t.d, tx: 0, ty: 0)
        let display = CGRect(origin: .zero, size: size).applying(orientation)
        // AVAssetReader can render black at the start of an empty edit.
        // Keep these intervals on the asset clock, separate from coded black
        // pictures and ordinary long intervals between two real samples.
        let segments = try await track.load(.segments)
        let emptyEdits = segments.compactMap { $0.isEmpty ? $0.timeMapping.target : nil }
        return Source(asset: asset, track: track, emptyEdits: emptyEdits,
                      orientation: orientation, aperture: aperture,
                      width: Int(display.width.rounded()), height: Int(display.height.rounded()), durationUs: duration)
    }

    private static func open(_ url: URL) throws -> Source {
        guard url.isFileURL, try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
        else { throw Failure.unsupported }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        guard let head = try file.read(upToCount: 16), head.count == 16, head[4..<8].elementsEqual("ftyp".utf8)
        else { throw Failure.unsupported }
        let asset = AVURLAsset(url: url, options: [
            AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue,
            AVURLAssetShouldSupportAliasDataReferencesKey: false,
            AVURLAssetPreferPreciseDurationAndTimingKey: true
        ])
        // The bridge serializes requests on a non-main queue. Bound the wait
        // for asynchronous metadata without blocking AppKit or the WebView.
        let done = DispatchSemaphore(value: 0)
        let result = OSAllocatedUnfairLock<Result<Source, Error>?>(initialState: nil)
        let task = Task.detached(priority: .userInitiated) {
            do {
                let source = try await metadata(asset)
                result.withLock { $0 = .success(source) }
            } catch {
                result.withLock { $0 = .failure(Failure.unavailable) }
            }
            done.signal()
        }
        guard done.wait(timeout: .now() + 10) == .success, let loaded = result.withLock({ $0 }) else {
            task.cancel()
            asset.cancelLoading()
            throw Failure.unavailable
        }
        return try loaded.get()
    }

    static func inspect(url: URL) throws -> (width: Int, height: Int, durationUs: Int) {
        let source = try open(url)
        return (source.width, source.height, source.durationUs)
    }

    init(url: URL, startUs: Int, endUs: Int, width: Int, height: Int) throws {
        guard (1...480).contains(width), (1...480).contains(height), width * height <= 320 * 180,
              startUs >= 0, startUs < endUs, endUs <= 9_007_199_254_740_991 else { throw Failure.invalidRange }
        source = try Self.open(url)
        guard startUs < source.durationUs else { throw Failure.invalidRange }
        self.startUs = startUs
        self.endUs = min(endUs, source.durationUs)
        self.width = width
        self.height = height
        reader = try AVAssetReader(asset: source.asset)
        output = AVAssetReaderTrackOutput(track: source.track, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
        ])
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw Failure.unsupported }
        reader.add(output)
        // A read can trim the first sample. Start early and gate on the actual
        // PTS, so a frame covering the start cannot be relabeled as that start.
        let lead = max(0, startUs - 1_000_000)
        reader.timeRange = CMTimeRange(start: CMTime(value: Int64(lead), timescale: 1_000_000),
                                       duration: CMTime(value: Int64(self.endUs - lead + 1), timescale: 1_000_000))
        guard reader.startReading() else { throw Failure.unavailable }
    }

    func next() throws -> (timeUs: Int, rgba: Data)? {
        if cancelled { throw Failure.cancelled }
        while !finished {
            if let frame = try autoreleasepool(invoking: readOne) { return frame }
        }
        return nil
    }

    private func readOne() throws -> (timeUs: Int, rgba: Data)? {
        guard let sample = output.copyNextSampleBuffer() else {
            guard reader.status == .completed else { throw Failure.unavailable }
            finished = true
            return nil
        }
        let pts = sample.presentationTimeStamp
        let timeUs = try Self.microseconds(pts)
        if timeUs < startUs { return nil }
        if timeUs >= endUs {
            finished = true
            reader.cancelReading()
            return nil
        }
        // Both the track segments and reader output are in presentation order.
        // Use the exact half-open interval so the first real picture survives.
        while nextEdit < source.emptyEdits.count {
            let gap = source.emptyEdits[nextEdit]
            if pts < gap.start { break }
            if pts < gap.end { return nil }
            nextEdit += 1
        }
        guard timeUs > previousUs, sample.numSamples == 1, let buffer = sample.imageBuffer else {
            throw Failure.badSample
        }
        let image = CIImage(cvPixelBuffer: buffer)
        guard image.extent.contains(source.aperture), Self.validSize(image.extent.size) else { throw Failure.badSample }
        let oriented = image.cropped(to: source.aperture).transformed(by: source.orientation)
        let box = oriented.extent
        let preview = oriented.transformed(by: CGAffineTransform(translationX: -box.minX, y: -box.minY))
            .transformed(by: CGAffineTransform(scaleX: CGFloat(width) / box.width, y: CGFloat(height) / box.height),
                         highQualityDownsample: true)
        var rgba = Data(count: width * height * 4)
        rgba.withUnsafeMutableBytes { bytes in
            context.render(preview, toBitmap: bytes.baseAddress!, rowBytes: width * 4,
                           bounds: CGRect(x: 0, y: 0, width: width, height: height), format: .RGBA8, colorSpace: colorSpace)
        }
        previousUs = timeUs
        return (timeUs, rgba)
    }

    func cancel() {
        cancelled = true
        if reader.status == .reading { reader.cancelReading() }
    }

    deinit { cancel() }
}
