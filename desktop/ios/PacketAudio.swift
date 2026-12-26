// SPDX-License-Identifier: LGPL-2.1-or-later
import AVFAudio

enum PacketAudio {
    // Keep the encoder delay. The caller applies the track edits and discards
    // any packets it supplied for preroll, including on a midstream seek.
    static func decode(_ request: [String: Any]) -> [String]? {
        let rates = [48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000]
        guard request.count == 4,
              let rate = request["rate"] as? Int, let index = rates.firstIndex(of: rate),
              let number = request["channels"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let channels = number as? Int, (1...2).contains(channels),
              let sizes = request["sizes"] as? [Int], (1...64).contains(sizes.count),
              sizes.allSatisfy({ (2...768 * channels).contains($0) }),
              let encoded = request["bytes"] as? String else { return nil }
        let length = sizes.reduce(0, +)
        guard encoded.utf8.count == (length + 2) / 3 * 4,
              let bytes = Data(base64Encoded: encoded), bytes.count == length,
              bytes.base64EncodedString() == encoded else { return nil }

        let frames = AVAudioFrameCount(1024 * sizes.count)
        let object = MPEG4ObjectID.AAC_LC.rawValue
        var stream = AudioStreamBasicDescription(
            mSampleRate: Double(rate), mFormatID: kAudioFormatMPEG4AAC, mFormatFlags: UInt32(object),
            mBytesPerPacket: 0, mFramesPerPacket: 1024, mBytesPerFrame: 0,
            mChannelsPerFrame: UInt32(channels), mBitsPerChannel: 0, mReserved: 0)
        guard let input = AVAudioFormat(streamDescription: &stream),
              let output = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: UInt32(channels)),
              let pcm = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: frames),
              let converter = AVAudioConverter(from: input, to: output) else { return nil }
        // AudioSpecificConfig. The supported sample rates start at MPEG-4 frequency index 3.
        let config = (object << 11) | ((index + 3) << 7) | (channels << 3)
        converter.magicCookie = Data([UInt8(config >> 8), UInt8(config & 255)])
        converter.primeMethod = .none

        let aac = AVAudioCompressedBuffer(format: input, packetCapacity: UInt32(sizes.count),
                                          maximumPacketSize: 768 * channels)
        guard let packets = aac.packetDescriptions else { return nil }
        var offset = 0
        for (i, size) in sizes.enumerated() {
            // A raw block cannot begin with ID_END or end with a whole byte of padding.
            guard bytes[offset] < 0xe0, bytes[offset + size - 1] != 0 else { return nil }
            packets[i] = AudioStreamPacketDescription(mStartOffset: Int64(offset),
                mVariableFramesInPacket: 0, mDataByteSize: UInt32(size))
            offset += size
        }
        bytes.copyBytes(to: aac.data.assumingMemoryBound(to: UInt8.self), count: length)
        aac.byteLength = UInt32(length)
        aac.packetCount = UInt32(sizes.count)

        var supplied = false
        let status = converter.convert(to: pcm, error: nil) { _, state in
            guard !supplied else { state.pointee = .endOfStream; return nil }
            supplied = true
            state.pointee = .haveData
            return aac
        }
        guard status == .haveData, pcm.frameLength == frames, let planes = pcm.floatChannelData else { return nil }
        // Standard format is planar Float32, little-endian on both supported Mac architectures.
        return withExtendedLifetime(pcm) {
            var result = [String]()
            for channel in 0..<channels {
                let samples = UnsafeBufferPointer(start: planes[channel], count: Int(frames))
                guard samples.allSatisfy(\.isFinite) else { return nil }
                result.append(Data(buffer: samples).base64EncodedString())
            }
            return result
        }
    }
}
