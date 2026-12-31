// SPDX-License-Identifier: LGPL-2.1-or-later
import AVFoundation
import Foundation

@main struct AudioRead {
    static func main() async {
        do {
            try await measure()
        } catch {
            FileHandle.standardError.write(Data("AVFoundation read failed: \(error)\n".utf8))
            exit(1)
        }
    }

    enum Failure: Error {
        case trackCount(String), discontinuity(String), emptyTrack(String)
    }

    static func measure() async throws {
        for file in CommandLine.arguments.dropFirst() {
            let asset = AVURLAsset(url: URL(fileURLWithPath: file),
                                   options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
            let tracks = try await asset.loadTracks(withMediaType: .audio)
            guard tracks.count == 1 else { throw Failure.trackCount(file) }
            let range = try await tracks[0].load(.timeRange)
            let reader = try AVAssetReader(asset: asset)
            reader.timeRange = range
            let output = AVAssetReaderTrackOutput(track: tracks[0], outputSettings: [
                AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false, AVLinearPCMIsNonInterleaved: false
            ])
            reader.add(output)
            guard reader.startReading() else { throw reader.error ?? CocoaError(.fileReadUnknown) }
            var count: Int64 = 0
            while let buffer = output.copyNextSampleBuffer() {
                let pts = CMSampleBufferGetPresentationTimeStamp(buffer)
                guard pts == CMTime(value: count, timescale: 44100) else { throw Failure.discontinuity(file) }
                count += Int64(CMSampleBufferGetNumSamples(buffer))
            }
            guard reader.status == .completed else { throw reader.error ?? CocoaError(.fileReadUnknown) }
            guard count > 0, range.start == .zero else { throw Failure.emptyTrack(file) }
            print(file, count, range.duration.seconds)
        }
    }
}
