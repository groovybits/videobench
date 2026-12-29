import Foundation
import CryptoKit

// A user-selected folder. The manifest carries no paths, bookmarks or grants.
// Every member has a fixed name derived from a deck and a supported extension.
enum Tape {
    enum Failure: LocalizedError {
        case invalid, changed, cancelled, unsupported, storage, savedDetails
        var errorDescription: String? {
            switch self {
            case .invalid: return "Choose a complete VideoBench Tape folder with its original files and Tape.json."
            case .changed: return "A clip changed or could not be verified. Choose the original files again."
            case .cancelled: return "Tape operation cancelled."
            case .unsupported: return "Select local MP4, M4V, MOV or WebM clips with Choose File before saving a tape."
            case .savedDetails: return "B is saved on disk. To save a tape, open a compatible MP4, MOV or WebM on B, or eject B to save A alone."
            case .storage: return "Could not save the complete tape. Check free space and folder permissions."
            }
        }
    }

    // Synthesized Decodable ignores unknown names. Inspect the original keys
    // as well for records with a closed schema.
    struct Field: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { return nil }
    }

    struct Preview: Codable {
        let timesUs: [[Int]]
        let pairs: [[Int]]
        let skipped, partial, truncated: [Bool]
        let seek: Bool

        var valid: Bool {
            guard timesUs.count == 2, pairs.count <= 16000,
                  [skipped,partial,truncated].allSatisfy({ $0.count == 2 }),
                  timesUs.allSatisfy({ $0.count <= 16000 && $0.allSatisfy { $0 >= 0 && $0 <= 9007199254740991 } })
            else { return false }
            return pairs.allSatisfy { row in
                row.count == 2 && timesUs[0].indices.contains(row[0]) && timesUs[1].indices.contains(row[1])
            }
        }

        // Only use after validating both column counts and pair indices.
        var strictlyOrdered: Bool {
            timesUs.allSatisfy { zip($0, $0.dropFirst()).allSatisfy(<) } &&
                zip(pairs, pairs.dropFirst()).allSatisfy { $0[0] < $1[0] && $0[1] < $1[1] }
        }

        // Mirror scopes.js reviewSteps without building the display list.
        // The longer side sets each gap's length, then the match takes one step.
        fileprivate func isGapStep(_ step: Int) -> Bool {
            guard step >= 0, strictlyOrdered, timesUs.allSatisfy({ !$0.isEmpty }) else { return false }
            var a = 0, b = 0, cursor = 0
            for pair in pairs {
                let match = cursor + max(pair[0] - a, pair[1] - b)
                if step <= match { return step < match }
                cursor = match + 1
                a = pair[0] + 1
                b = pair[1] + 1
            }
            return step < cursor + max(timesUs[0].count - a, timesUs[1].count - b)
        }

        func within(startMs: [Int], lengthMs: Int?) -> Bool {
            guard strictlyOrdered else { return false }
            return zip(timesUs,startMs).allSatisfy { times, start in
                guard let first = times.first, let last = times.last, first >= start * 1000 else { return false }
                return lengthMs.map { last - start * 1000 < $0 * 1000 } ?? true
            }
        }
    }

    // Only the numeric evidence survives a round trip. The pair index refers
    // to the saved preview, whose two columns index the original decks.
    struct Experiment: Codable, Equatable {
        let rates: [Int]
        let pairIndex: Int
        let mse: Double
        let distance: Int

        fileprivate func valid(for settings: Settings) -> Bool {
            guard rates.count == 2, 1 <= rates[0], rates[0] < rates[1], rates[1] <= 20000,
                  (0...64).contains(distance), mse.isFinite, mse > 0, mse <= 65025,
                  settings.sides == ["a","b"], settings.startMs[0].isMultiple(of: 1000),
                  settings.lengthMs?.isMultiple(of: 1000) ?? true,
                  let preview = settings.preview, preview.pairs.count >= 3,
                  preview.pairs.indices.contains(pairIndex),
                  !preview.seek, !preview.skipped.contains(true), !preview.partial.contains(true)
            else { return false }

            guard preview.strictlyOrdered else { return false }
            let timeUs = preview.timesUs[0][preview.pairs[pairIndex][0]]
            let elapsedUs = timeUs - settings.startMs[0] * 1000
            return elapsedUs >= 0 && (settings.lengthMs.map { elapsedUs < $0 * 1000 } ?? true)
        }
    }

    // A full-file measurement has its own picture counts and no cue or PTS
    // data. The preview can be absent or have zero matching pairs.
    struct VMAF: Codable, Equatable {
        let schema, scope, engine, version, player: String
        let source_sha256: [String]
        let models: [String:String]
        let mean_milli: [String:Int]
        let counts: [Int]
        let scored: Int
        let target: [Int]
        let signal: String
        let assumed709: [Bool]
        let kernel, format: String

        var valid: Bool {
            let release = #"^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}"#
            guard schema == "videobench.vmaf.v1", scope == "full-files",
                  ["videobench-web-vmaf/2","videobench-mac-vmaf/2"].contains(engine),
                  version.utf8.count <= 11, player.utf8.count <= 52,
                  version.range(of:release + #"\z"#, options:.regularExpression) != nil,
                  player.range(of:release + #"(?:\+[0-9a-f]{7,40})?\z"#, options:.regularExpression) != nil,
                  source_sha256.count == 2, source_sha256.allSatisfy(Tape.validDigest),
                  models == ["neg":"vmaf_v0.6.1neg","v1":"vmaf_v1.0.16_3d0h","legacy":"vmaf_v0.6.1"],
                  Set(mean_milli.keys) == Set(models.keys), mean_milli.values.allSatisfy({ (0...100000).contains($0) }),
                  counts.count == 2, counts.allSatisfy({ (1...4096).contains($0) }),
                  (1...min(counts[0],counts[1])).contains(scored), target.count == 2,
                  (180...1080).contains(min(target[0],target[1])),
                  (320...1920).contains(max(target[0],target[1])),
                  target.allSatisfy({ $0.isMultiple(of:2) }),
                  max(counts[0],counts[1]) * target[0] * target[1] <= 943_718_400,
                  assumed709.count == 2, signal == "bt709" || (signal == "hlg-code-values" && !assumed709.contains(true)),
                  format.range(of:#"^yuv(420|422|444)p(10le|12le)?\z"#, options:.regularExpression) != nil
            else { return false }
            // Only the direct Mac profile can score both originals unchanged.
            if kernel == "identity" {
                return engine == "videobench-mac-vmaf/2" && target == [1920,1080] &&
                    counts.allSatisfy { $0 <= 64 } && signal == "bt709" &&
                    assumed709 == [false,false] && format == "yuv420p"
            }
            return ["bicubic","bilinear","lanczos"].contains(kernel)
        }
    }

    // Full-file picture IDs do not index the independently sampled preview.
    // Each row starts with the A and B IDs and their 64-bit hash distance.
    struct VMAFGraph: Codable, Equatable {
        let schema: String
        let columns: [String]
        let rows: [[Double]]

        private static let metrics = ["neg","v1","legacy","psnr_y","psnr_cb","psnr_cr",
                                      "float_ssim","cambi_full_reference","cambi_source","cambi"]
        private static let features = ["integer_adm2","integer_aim","integer_vif_scale0","integer_vif_scale1",
                                       "integer_vif_scale2","integer_vif_scale3","integer_motion2","integer_motion3"]

        // Only called with a validated summary. Preserve any gaps in its source IDs.
        fileprivate func valid(for score: VMAF) -> Bool {
            guard schema == "videobench.vmaf-graph.v1", rows.count == score.scored,
                  columns.starts(with: Self.metrics),
                  columns.count <= Self.metrics.count + Self.features.count else { return false }
            var available = Self.features[...]
            for name in columns.dropFirst(Self.metrics.count) {
                guard let index = available.firstIndex(of:name) else { return false }
                available = available[(index + 1)...]
            }
            var previousA = -1, previousB = -1
            var sums = [0.0, 0.0, 0.0]
            for row in rows {
                guard row.count == 3 + columns.count,
                      row.allSatisfy({ $0.isFinite && abs($0) <= 10000 }),
                      let a = Int(exactly:row[0]), a > previousA, a < score.counts[0],
                      let b = Int(exactly:row[1]), b > previousB, b < score.counts[1],
                      let distance = Int(exactly:row[2]), (0...64).contains(distance)
                else { return false }
                previousA = a
                previousB = b
                for i in sums.indices {
                    guard (0...100).contains(row[i + 3]) else { return false }
                    sums[i] += row[i + 3]
                }
            }
            // Match JS Math.round(mean * 1000), including ties on nonnegative scores.
            return sums.indices.allSatisfy { i in
                let milli = (sums[i] / Double(rows.count) * 1000).rounded(.toNearestOrAwayFromZero)
                return score.mean_milli[columns[i]] == Int(milli)
            }
        }
    }

    // These are display hints from the player's pixel comparison. The tape
    // can verify the surrounding matches and timing, never add scored pairs.
    struct Likely: Codable, Equatable {
        let reason: String
        let starts: [Int]

        fileprivate func valid(for preview: Preview) -> Bool {
            guard reason == "similar-neighbors", !starts.isEmpty, preview.strictlyOrdered,
                  !preview.seek, !preview.skipped.contains(true), !preview.partial.contains(true),
                  !preview.truncated.contains(true), preview.pairs.allSatisfy({ $0[0] == $0[1] }),
                  preview.timesUs[0].count == preview.timesUs[1].count,
                  zip(preview.timesUs[0],preview.timesUs[1]).allSatisfy({ abs($0 - $1) <= 2 })
            else { return false }
            // Consume each start once in order, only in an exact two-frame
            // hole between consecutive confirmed pairs. Other gaps may remain.
            var pending = starts[...]
            for (left,right) in zip(preview.pairs,preview.pairs.dropFirst()) {
                if right[0] - left[0] == 3 && pending.first == left[0] + 1 {
                    pending.removeFirst()
                }
            }
            return pending.isEmpty
        }
    }

    // Per-track data is optional on older experiments. The caller owns the
    // slot number, verified media hashes and preview pair map independently.
    struct TrackMeasurement: Codable {
        let slot: Int
        let vmaf: VMAF?
        let vmaf_graph: VMAFGraph?
        let cursor: Selection.Quality?
        let ratings: [Rating]?

        func valid(slot index: Int, hashes: [String], pairs: Int) -> Bool {
            guard slot == index, vmaf != nil || ratings != nil else { return false }
            if let vmaf {
                guard vmaf.valid, vmaf.source_sha256 == hashes, vmaf_graph?.valid(for:vmaf) ?? true
                else { return false }
            } else if vmaf_graph != nil { return false }
            if let cursor {
                guard let vmaf_graph, vmaf_graph.rows.indices.contains(cursor.row),
                      vmaf_graph.columns.contains(cursor.metric) else { return false }
            }
            if let ratings {
                guard pairs > 0, (1...128).contains(ratings.count),
                      ratings.allSatisfy({ $0.valid(pairCount:pairs) }) else { return false }
            }
            return true
        }
    }

    // The sampled preview and the full-file graph have independent row
    // numbers. Resolve both against this revision's saved measurements.
    struct Selection: Codable, Equatable {
        struct Quality: Codable, Equatable {
            let row: Int
            let metric: String
        }
        let previewPair: Int?
        var gapStep: Int? = nil
        let quality: Quality?

        fileprivate func valid(for settings: Settings) -> Bool {
            guard settings.run == nil, previewPair != nil || gapStep != nil || quality != nil else { return false }
            if let gapStep {
                guard previewPair == nil, settings.sides == ["a","b"],
                      settings.preview?.isGapStep(gapStep) == true else { return false }
            }
            if let previewPair {
                guard let preview = settings.preview, preview.pairs.indices.contains(previewPair)
                else { return false }
            }
            if let quality {
                guard let graph = settings.vmaf_graph, graph.rows.indices.contains(quality.row),
                      graph.columns.contains(quality.metric) else { return false }
            }
            return true
        }
    }

    // Ratings use the one-based number shown in the player. A rating of
    // the whole comparison carries an explicit null in the same field.
    struct Rating: Codable, Equatable {
        enum Kind: String, Codable { case overall, detail, motion, banding, audio, sync }
        private enum CodingKeys: String, CodingKey { case type, score, pair }
        let type: Kind
        let score: Int
        let pair: Int?

        fileprivate func valid(pairCount: Int) -> Bool {
            (1...5).contains(score) && (pair.map { $0 >= 1 && $0 <= pairCount } ?? true)
        }
    }

    // Store only display bins and quarter-second offsets. A null deck was
    // unmeasured and a null offset is a gap in an otherwise usable trace.
    struct Audio: Codable, Equatable {
        struct Deck: Codable, Equatable {
            let sampleRate, frames, binFrames: Int
            let channels: [[[Double]]]

            var valid: Bool {
                let safe = 1...9_007_199_254_740_991
                guard (8000...192000).contains(sampleRate), safe.contains(frames),
                      safe.contains(binFrames), (1...2).contains(channels.count) else { return false }
                let bins = 1 + (frames - 1) / binFrames
                guard bins <= 160 else { return false }
                return channels.allSatisfy { channel in
                    channel.count == bins && channel.allSatisfy { bin in
                        bin.count == 3 && bin.allSatisfy(\.isFinite) &&
                            -16 <= bin[0] && bin[0] <= bin[1] && bin[1] <= 16 && (0...16).contains(bin[2]) &&
                            bin[2] <= max(abs(bin[0]),abs(bin[1])) * 1.000001 + 1e-9
                    }
                }
            }
        }

        let decks: [Deck?]
        let driftUs: [Int?]

        fileprivate func valid(for preview: Preview) -> Bool {
            guard decks.count == 2, decks.contains(where: { $0 != nil }),
                  decks.allSatisfy({ $0?.valid ?? true }) else { return false }
            if driftUs.isEmpty { return true }
            guard !preview.seek, !preview.partial.contains(true), let a = decks[0], decks[1] != nil,
                  driftUs.count <= 21_000, driftUs.count <= 1 + (a.frames * 4 - 1) / a.sampleRate
            else { return false }
            var measured = 0
            for case let offset? in driftUs {
                // The estimator measures changes from the first usable window.
                guard (measured > 0 || offset == 0), (-2_000_000...2_000_000).contains(offset)
                else { return false }
                measured += 1
            }
            return measured >= 2
        }
    }

    // Picture rows follow each deck's samples, including unpaired frames.
    // Measurements are integers so the bridge can restore the graph exactly.
    struct Picture: Codable, Equatable {
        enum Metric: String, Codable { case bits, peak, luma, contrast, black, still }
        let side: Int
        let metric: Metric
        let decks: [[[Int?]]]

        fileprivate func valid(for preview: Preview) -> Bool {
            guard decks.count == 2, decks.indices.contains(side) else { return false }
            for (rows,times) in zip(decks,preview.timesUs) {
                guard rows.count == times.count, let first = times.first else { return false }
                for (index,row) in rows.enumerated() {
                    guard row.count == 7,
                          let luma = row[2], (0...255_000).contains(luma),
                          let contrast = row[3], (0...255_000).contains(contrast),
                          let black = row[4], (0...100_000).contains(black),
                          let stillUs = row[5], stillUs >= 0, stillUs <= times[index] - first,
                          let gap = row[6], (0...2).contains(gap), index > 0 || gap == 0
                    else { return false }
                    // Neither the first frame nor a capture or clock gap has
                    // a continuous predecessor for a hash or still duration.
                    if index == 0 || gap != 0 {
                        guard row[0] == nil, row[1] == nil, stillUs == 0 else { return false }
                    } else {
                        for case let hash? in row.prefix(2) where !(0...64).contains(hash) { return false }
                    }
                }
            }
            return true
        }
    }

    // A remux can retain the packet measurements of its original recording.
    // Packet positions exclude leading bytes and the final incomplete packet.
    struct PacketGraph: Codable, Equatable {
        private enum CodingKeys: String, CodingKey {
            case scope, program, pid, pcrPid, programs, sourceBytes, leadingBytes, packets, bins, video, errors, pcrMs
            case audioPID, audio
        }
        let scope: String
        let program, pid: Int
        let pcrPid, audioPID: Int?
        let programs, sourceBytes, leadingBytes, packets: Int
        let bins, video, errors: [Int]
        let audio: [Int]?
        let pcrMs: [Double?]

        var valid: Bool {
            guard scope == "original", (1...65535).contains(program), (1...65535).contains(programs),
                  (16...8190).contains(pid), pcrPid.map({ (16...8190).contains($0) }) ?? true,
                  (0...187).contains(leadingBytes), (188...256*1024*1024).contains(sourceBytes),
                  packets == (sourceBytes - leadingBytes) / 188,
                  bins.count == 96, video.count == 96, errors.count == 96, pcrMs.count == 96,
                  video.contains(where: { $0 > 0 }) else { return false }
            if let audioPID {
                guard (16...8190).contains(audioPID), audioPID != pid, let audio,
                      audio.count == 96, audio.contains(where: { $0 > 0 }) else { return false }
            } else if audio != nil { return false }
            // Invert the meter's floor(packetIndex * 96 / packets) assignment.
            func boundary(_ i: Int) -> Int { (i * packets + 95) / 96 }
            for i in bins.indices {
                let count = boundary(i+1) - boundary(i)
                let audioCount = audio?[i] ?? 0
                guard bins[i] == count, (0...count).contains(video[i]),
                      (0...(count - video[i])).contains(audioCount),
                      (0...188*count).contains(errors[i]) else { return false }
                if let ms = pcrMs[i] {
                    guard count > 0, let pcrPid, pcrPid != pid || video[i] > 0,
                          pcrPid != audioPID || audioCount > 0,
                          ms.isFinite, ms >= 0, ms < Double(1 << 33) / 90 else { return false }
                }
            }
            return true
        }

        fileprivate func matchesLabel(_ label: String) -> Bool {
            if audioPID != nil && label.hasSuffix(" · video only).mp4") { return false }
            return label.range(
                of:#"\(TS copy [0-9]+ · P0*\#(program)(?: · video only)?\)\.mp4\z"#,
                options:.regularExpression) != nil
        }
    }

    // A local tape can remember the delivery form for A. Accept only its
    // control values. The player revalidates the complete combination with
    // deliveryArgs on restore and rebuilds the command from the controls.
    struct Delivery: Codable, Equatable {
        let version, preset: Int
        let values: [String:String]

        private static let choices: [String:Set<String>] = [
            "container":["mp4","mov","ts","mxf","webm","hls"],
            "codec":["h264","hevc","mpeg2","av1","vp9","prores"],
            "profile":["auto","baseline","main","high","high10","high422","high444","main10",
                       "main422-10","main444-8","main444-10","lt","standard","hq","4444"],
            "fps":["source","24000/1001","24","25","30000/1001","30","50","60000/1001","60"],
            "scan":["progressive","deinterlace","tff","bff"],
            "pixel":["yuv420p","yuv420p10le","yuv422p","yuv422p10le","yuv444p","yuv444p10le"],
            "color":["source","bt709","bt601-pal","bt601-ntsc","bt2020-pq","bt2020-hlg"],
            "range":["source","limited","full"], "scaler":["lanczos","bicubic","bilinear","area"],
            "audio":["aac","mp2","ac3","pcm","opus","none"],
            "captions":["omit","text"], "keyPlacement":["force"],
            "audioHz":["44100","48000","96000"], "channels":["1","2","6"],
            "mode":["vbr","cbr","crf"],
            "speed":["medium","ultrafast","superfast","veryfast","faster","fast","slow","slower","veryslow"],
            "tune":["none","film","animation","grain","fastdecode","zerolatency","psnr","ssim"]
        ]
        private static let integers: [String:ClosedRange<Int>] = [
            "bitrate":100...200000, "maxrate":0...400000, "bufsize":0...800000, "muxrate":0...500000,
            "crf":0...51, "gop":1...600, "bframes":0...8, "audioRate":32...512,
            "transportId":1...65535, "networkId":1...65535, "tableVersion":0...31,
            "pmtPid":0...8186, "pcrPeriod":0...1000, "patPeriod":0...10000, "sdtPeriod":0...10000,
            "videoPid":32...8186, "audioPid":32...8186, "service":1...65535, "segment":1...30,
            "videoIndex":0...255, "audioIndex":0...255, "cropLeft":0...7680, "cropRight":0...7680,
            "cropTop":0...7680, "cropBottom":0...7680, "refs":0...16, "sceneThreshold":0...100,
            "lookahead":0...250, "avSpeed":0...8
        ]

        var valid: Bool {
            guard version == 1, (0...15).contains(preset),
                  ["container","codec","size","pixel"].allSatisfy({ values[$0] != nil })
            else { return false }
            return values.allSatisfy { name, value in
                guard name.utf8.count <= 16, value.utf8.count <= 16 else { return false }
                if let options = Self.choices[name] { return options.contains(value) }
                if name == "size" {
                    return value == "source" ||
                        value.range(of:#"^[1-9][0-9]{1,3}x[1-9][0-9]{1,3}\z"#, options:.regularExpression) != nil
                }
                if name == "trimStart" || name == "trimLength" {
                    return value.range(of:#"^[0-9]{1,6}(?:\.[0-9]{1,3})?\z"#, options:.regularExpression) != nil &&
                        Double(value).map { $0 <= 86400 } == true
                }
                guard let range = Self.integers[name], value.utf8.count <= 6,
                      value.utf8.allSatisfy({ (48...57).contains($0) }), let number = Int(value)
                else { return false }
                return range.contains(number) && (name != "pmtPid" || number == 0 || number >= 32)
            }
        }
    }

    // Only the local Annotated MP4 controls travel with a measured pair.
    struct ReviewCopy: Codable, Equatable {
        let view, shape, fit: String
        let length, split: Int
        let cursor, scores: Bool

        var valid: Bool {
            ["wipe","a","b","delta"].contains(view) && ["auto","wide","square","tall"].contains(shape) &&
                ["fit","crop"].contains(fit) && [1,15,30,120].contains(length) && (0...100).contains(split)
        }
    }

    struct Settings: Codable {
        let sides: [String]
        let startMs: [Int]
        let lengthMs: Int?
        let preview: Preview?
        var experiment: Experiment? = nil
        var run: Run? = nil
        var vmaf: VMAF? = nil
        var vmaf_graph: VMAFGraph? = nil
        var delivery: Delivery? = nil
        var reviewCopy: ReviewCopy? = nil
        var selection: Selection? = nil
        var likely: Likely? = nil
        var readings: [[Double]]? = nil
        var ratings: [Rating]? = nil
        var audio: Audio? = nil
        var picture: Picture? = nil
        var packets: [String:PacketGraph]? = nil

        fileprivate var closedSchema: Bool {
            delivery != nil || reviewCopy != nil || vmaf != nil || selection != nil || likely != nil || readings != nil || ratings != nil ||
                audio != nil || picture != nil || packets != nil
        }

        // A and B remain the two logical decks. Only an explicit two-encode
        // save uses three physical members, in the original encode order.
        var members: [String] { run == nil ? sides : ["a","b1","b2"] }
        var format: String { run == nil ? "groovy-tape/1" : "groovy-tape/2" }

        var valid: Bool {
            let bound = 9007199254740
            guard [["a"],["b"],["a","b"]].contains(sides), startMs.count == 2,
                  startMs.allSatisfy({ (0...bound).contains($0) }),
                  lengthMs.map({ (1...bound).contains($0) }) ?? true,
                  preview?.valid ?? true, vmaf_graph == nil || vmaf != nil,
                  selection?.valid(for:self) ?? true else { return false }
            if let packets {
                guard run == nil, vmaf == nil, !packets.isEmpty,
                      packets.allSatisfy({ sides.contains($0.key) && $0.value.valid }) else { return false }
            }
            if likely != nil || readings != nil || ratings != nil || audio != nil || picture != nil {
                guard sides == ["a","b"], run == nil, let preview, !preview.pairs.isEmpty else { return false }
                if let likely, !likely.valid(for:preview) { return false }
                if let audio, !audio.valid(for:preview) { return false }
                if let picture, !picture.valid(for:preview) { return false }
                let count = preview.pairs.count
                if let readings {
                    guard readings.count == count, readings.allSatisfy({ row in
                        row.count == 2 && (0...64).contains(row[0]) && row[0].rounded() == row[0] &&
                            row[1].isFinite && (0...65025).contains(row[1])
                    }) else { return false }
                }
                if let ratings {
                    guard (1...128).contains(ratings.count), ratings.allSatisfy({ $0.valid(pairCount:count) })
                    else { return false }
                }
            }
            if let delivery {
                guard sides.contains("a"), run == nil, delivery.valid else { return false }
            }
            if let reviewCopy {
                guard sides == ["a","b"], let preview, !preview.pairs.isEmpty, reviewCopy.valid,
                      selection?.previewPair != nil || selection?.gapStep != nil else { return false }
            }
            if let vmaf {
                guard sides == ["a","b"], run == nil, vmaf.valid,
                      vmaf_graph?.valid(for:vmaf) ?? true else { return false }
                if let preview {
                    guard preview.strictlyOrdered, preview.timesUs.allSatisfy({ !$0.isEmpty })
                    else { return false }
                }
            }
            if let run {
                return sides == ["a","b"] && preview == nil && experiment == nil &&
                    run.valid && run.tracks[run.active].cueMs == startMs[1] &&
                    run.tracks.allSatisfy { $0.preview?.within(startMs:[startMs[0],$0.cueMs], lengthMs:lengthMs) ?? true }
            }
            return experiment?.valid(for: self) ?? true
        }
    }

    struct Deck: Codable {
        let side, label, ext: String
        let bytes: Int
        let sha256: String

        var filename: String { side.uppercased() + "." + ext }
    }

    // A missing key means a native or legacy tape. Explicit null means an
    // unreviewed TapeDeck v2 track and must still agree with its receipt.
    struct ReviewID: Codable {
        let value: String?

        init(from decoder: Decoder) throws {
            let field = try decoder.singleValueContainer()
            value = field.decodeNil() ? nil : try field.decode(String.self)
            if let value, !Tape.validDigest(value) { throw Failure.invalid }
        }
        func encode(to encoder: Encoder) throws {
            var field = encoder.singleValueContainer()
            try field.encode(value)
        }
    }

    struct Manifest: Codable {
        let format: String
        let settings: Settings
        let decks: [Deck]
        var review_id: ReviewID? = nil

        fileprivate var packetLabelsMatch: Bool {
            decks.allSatisfy { settings.packets?[$0.side]?.matchesLabel($0.label) ?? true }
        }

        var valid: Bool {
            guard format == settings.format, settings.valid,
                  decks.map({ $0.side }) == settings.members else { return false }
            if let packets = settings.packets {
                guard decks.allSatisfy({ packets[$0.side] == nil || $0.ext == "mp4" }) else { return false }
            }
            if let vmaf = settings.vmaf {
                // Save hashes the bytes during staging. Reopen hashes each
                // archived member again before offering any picker grants.
                return vmaf.source_sha256 == decks.map(\.sha256) &&
                    decks.allSatisfy { !Tape.transportLabel($0.label) }
            }
            if settings.run?.tracks.contains(where: { $0.measurement?.vmaf != nil }) == true &&
                decks.contains(where: { Tape.transportLabel($0.label) }) { return false }
            return settings.run?.matches(decks) ?? true
        }
    }

    struct ReviewSelection: Encodable {
        let number, count: Int
    }

    struct Opened {
        let manifest: Manifest
        let picks: [Pick]
        var queue: WorkerReview? = nil
        var checks: [Pick] = []
        var reviewSelection: ReviewSelection? = nil
        var reviewRecipe: Recipe? = nil

        // Only typed settings and numeric readback cross the bridge. A disk
        // manifest alone can never opt itself into a multi-encode handoff.
        struct Transfer: Encodable {
            let format: String
            let settings: Settings
            let decks: [Deck]
            let queue: WorkerReview?
            let reviewSelection: ReviewSelection?
            let reviewRecipe: Recipe?
        }
        var transfer: Transfer {
            Transfer(format:manifest.format, settings:manifest.settings, decks:manifest.decks,
                     queue:queue, reviewSelection:reviewSelection, reviewRecipe:reviewRecipe)
        }
        var current: Bool { (checks + picks).allSatisfy { $0.current } }
        // Grant slots once, after verification and only to the empty target
        // window. A simple pair still uses two ordinary pending selections.
        var grants: (pending:[Pick], variants:[Pick])? {
            let count = queue?.tracks.count ?? (manifest.settings.run != nil ? 2 : 0)
            guard current, picks.count == (count == 0 ? manifest.decks.count : count + 1)
            else { return nil }
            return count > 1 ? ([picks[0]], Array(picks.dropFirst())) : (picks, [])
        }
    }

    struct WorkerTrack: Codable {
        let id, codec, sha256, manifest_sha256: String
        let bytes, width, height, frames, attempts: Int
        let elapsed_ms: Int?

        var readback: Run.Track {
            Run.Track(width:width,height:height,frames:frames,codec:codec,sha256:sha256,elapsedMs:elapsed_ms)
        }
    }
    struct WorkerReview: Encodable {
        let tracks: [WorkerTrack]
        let recipe: Recipe
        let queue_sha256: String
        let variant = "VB01"
        let history: [Int] = []
    }
    private struct WorkerIndex: Decodable {
        struct Master: Decodable { let sha256: String; let bytes: Int }
        let schema, sweep_sha256: String
        let source: Master
        let variants: [WorkerTrack]
    }

    static let manifestLimit = 4 * 1024 * 1024
    private static let formats = ["mp4","m4v","mov","webm"]
    private static let chunk = 1024 * 1024

    private static func check(_ progress: Progress) throws {
        if progress.isCancelled { throw Failure.cancelled }
    }

    // Foundation shortens /private/var to /var. Resolve the parent with
    // the OS before asking open to reject symlinks throughout the path.
    private static func nativePath(_ url: URL) throws -> String {
        guard let path = realpath(url.deletingLastPathComponent().path,nil) else { throw Failure.invalid }
        defer { free(path) }
        return String(cString:path) + "/" + url.lastPathComponent
    }

    // Never read a manifest-provided path. Refuse links, devices and pipes
    // before reading. Keep each open file tied to the checked native selection.
    private static func input(_ file: Pick, archived: Bool) throws -> FileHandle {
        guard file.current else { throw Failure.changed }
        let fd = open(try nativePath(file.url), O_RDONLY | O_CLOEXEC | O_NOFOLLOW_ANY | O_NONBLOCK)
        guard fd >= 0 else { throw Failure.changed }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var st = stat()
        guard fstat(fd, &st) == 0, st.st_mode & S_IFMT == S_IFREG,
              !archived || st.st_nlink == 1, st.st_size == file.size, file.current,
              file.inode == st.st_ino, file.device == st.st_dev else {
            try? handle.close()
            throw Failure.changed
        }
        return handle
    }

    private static func digest(_ file: Pick, copyTo target: URL?, progress: Progress) throws -> String {
        let source = try input(file, archived: target == nil)
        defer { try? source.close() }
        var output: FileHandle?
        if let target {
            let fd = open(try nativePath(target), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW_ANY, 0o600)
            guard fd >= 0 else { throw Failure.storage }
            output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        }
        defer { try? output?.close() }
        var hash = SHA256()
        var remaining = file.size
        while remaining > 0 {
            try check(progress)
            try autoreleasepool {
                guard let data = try source.read(upToCount: min(remaining,chunk)), !data.isEmpty else {
                    throw Failure.changed
                }
                hash.update(data: data)
                try output?.write(contentsOf: data)
                remaining -= data.count
                progress.completedUnitCount += Int64(data.count)
            }
        }
        try output?.synchronize()
        try output?.close()
        output = nil
        guard file.current else { throw Failure.changed }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private static func checkedSize(_ sizes: [Int]) throws -> Int64 {
        var total: Int64 = 0
        for size in sizes {
            guard size > 0, Int64(size) <= Int64.max - total else { throw Failure.invalid }
            total += Int64(size)
        }
        return total
    }

    // Remuxes and playback proxies keep their generated labels on reopen,
    // even though their original transport grants are no longer available.
    private static func transportLabel(_ name: String) -> Bool {
        name.range(of:#"\(TS (?:copy [0-9]+ · P[0-9]+(?: · video only)?|preview)\)\.mp4\z"#,
                   options:[.regularExpression,.caseInsensitive]) != nil
    }

    static func save(_ settings: Settings, files: [String:Pick], inside parent: URL,
                     progress: Progress, available: Int64? = nil) throws -> URL {
        guard settings.valid, parent.isFileURL, files.keys.sorted() == settings.members else { throw Failure.invalid }
        if (settings.vmaf != nil || settings.run?.tracks.contains(where: { $0.measurement?.vmaf != nil }) == true)
            && files.values.contains(where: {
            $0.recording != nil || transportLabel($0.label) || transportLabel($0.url.lastPathComponent)
        }) { throw Failure.unsupported }
        for (side,graph) in settings.packets ?? [:] {
            guard let file = files[side], !file.isPreviewProxy, file.url.pathExtension.lowercased() == "mp4",
                  graph.matchesLabel(file.label),
                  let source = file.recording, source.program == graph.program, source.pid == graph.pid,
                  source.audioPID == graph.audioPID, source.size == graph.sourceBytes,
                  source.leadingBytes == graph.leadingBytes
            else { throw Failure.invalid }
            // The original grant is separate from the remux. Check that it
            // is still live without retaining or archiving any source bytes.
            _ = try source.read(at:0)
        }
        let total = try checkedSize(files.values.map { $0.size })
        progress.totalUnitCount = total
        // Some volumes report zero for important-usage capacity even when
        // writes are possible. Treat an absent estimate as unknown. Actual
        // write and sync errors still abort the entire staged directory.
        let capacity = try? parent.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity
        let space = available ?? capacity.flatMap { $0 > 0 ? Int64($0) : nil }
        if let space, total > space { throw Failure.storage }
        try check(progress)
        let root = parent.resolvingSymlinksInPath()
        let id = UUID().uuidString
        let staging = root.appendingPathComponent(".groovy-tape-" + id, isDirectory: true)
        let destination = root.appendingPathComponent("VideoBench Tape " + id, isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        var committed = false
        defer { if !committed { try? FileManager.default.removeItem(at: staging) } }
        var records = [Deck]()
        for side in settings.members {
            guard let file = files[side] else { throw Failure.invalid }
            let ext = file.url.pathExtension.lowercased()
            guard formats.contains(ext) else { throw Failure.unsupported }
            let member = staging.appendingPathComponent(side.uppercased() + "." + ext)
            let hash = try digest(file, copyTo: member, progress: progress)
            records.append(Deck(side: side, label: file.label, ext: ext, bytes: file.size, sha256: hash))
        }
        let manifest = Manifest(format: settings.format, settings: settings, decks: records)
        // Check both encoder readback and score provenance against the bytes
        // actually staged, even if a same-size file changed before this copy.
        guard manifest.valid else { throw Failure.changed }
        let data = try JSONEncoder().encode(manifest)
        guard data.count <= manifestLimit else { throw Failure.invalid }
        try data.write(to: staging.appendingPathComponent("Tape.json"), options: .withoutOverwriting)
        guard files.values.allSatisfy({ $0.current }) else { throw Failure.changed }
        try check(progress)
        // Same-volume rename, exclusively to a fresh name. Never replace another tape.
        guard renamex_np(staging.path, destination.path, UInt32(RENAME_EXCL)) == 0 else { throw Failure.storage }
        committed = true
        return destination
    }

    private static func member(_ directory: URL, _ name: String, label: String? = nil) throws -> Pick {
        let target = directory.appendingPathComponent(name)
        guard let file = Pick(target, label: label), file.url.path == target.path else { throw Failure.invalid }
        return file
    }

    static func readManifest(_ root: URL, name: String, limit: Int) throws -> (Pick,Data) {
        let meta = try member(root, name)
        guard meta.size <= limit else { throw Failure.invalid }
        let input = try input(meta, archived: true)
        defer { try? input.close() }
        guard let data = try input.read(upToCount: meta.size), data.count == meta.size, meta.current
        else { throw Failure.invalid }
        return (meta,data)
    }

    private static func validDigest(_ value: String) -> Bool {
        value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    // Decode optional encoder data separately. Missing or unsupported settings
    // leave the comparison usable. Only the checked track's typed settings
    // survive, with the original sweep interval even if review cues changed.
    private static func selectedRecipe(_ raw: Data, variant: String, manifest: Manifest) -> Recipe? {
        struct Source: Decodable {
            struct Track: Decodable {
                let worker: WorkerTrack?
                init(from decoder: Decoder) { worker = try? WorkerTrack(from:decoder) }
            }
            let tracks: [Track]
            let recipe: Recipe
        }
        guard manifest.decks.map(\.ext) == ["mp4","mp4"],
              let source = try? JSONDecoder().decode(Source.self, from:raw),
              source.recipe.schema == "videobench.sweep.v1",
              (0...2147483647).contains(source.recipe.start_seconds ?? 0),
              (1...6).contains(source.tracks.count), source.recipe.variants.count == source.tracks.count,
              let slot = source.tracks.firstIndex(where: { $0.worker?.id == variant }),
              let worker = source.tracks[slot].worker, validDigest(worker.manifest_sha256),
              (1...9_007_199_254_740_991).contains(worker.attempts),
              worker.readback.valid, source.recipe.variants[slot].valid(for:worker.readback)
        else { return nil }
        return Recipe(schema:"videobench.sweep.v1", seconds:source.recipe.seconds,
                      start_seconds:source.recipe.start_seconds, variants:[source.recipe.variants[slot]])
    }

    // Check the exact manifest bytes before deriving a position within the
    // chosen track. No history rows or archive IDs go to the web view.
    private static func selection(_ raw: Data, manifest: Manifest, data: Data) throws -> (ReviewSelection?, Recipe?) {
        struct Header: Decodable { let schema: String }
        struct Receipt: Decodable {
            struct Track: Decodable { let id, sha256: String; let bytes: Int }
            struct Event: Decodable { let review_id, variant, parent: String; let pairs: Int }
            let schema, tape_id, tape_sha256, variant: String
            let selected_review_id: ReviewID
            let tracks: [Track]
            let history: [Event]
        }
        guard let key = manifest.review_id else {
            // Legacy receipts predate full-file scores and cannot bind them
            // to a selected review. Standalone Mac tapes have no receipt.
            guard manifest.settings.vmaf == nil,
                  (try? JSONDecoder().decode(Header.self, from:raw))?.schema == "ensomnia.review.v1"
            else { throw Failure.invalid }
            return (nil,nil)
        }
        guard manifest.format == "groovy-tape/1", manifest.settings.sides == ["a","b"],
              let receipt = try? JSONDecoder().decode(Receipt.self, from:raw),
              receipt.schema == "ensomnia.review.v2", validDigest(receipt.tape_id),
              receipt.tape_sha256 == SHA256.hash(data:data).map({ String(format:"%02x",$0) }).joined(),
              receipt.selected_review_id.value == key.value,
              (1...16).contains(receipt.tracks.count), receipt.history.count <= 64,
              receipt.tracks.enumerated().allSatisfy({ i,t in
                  t.id == String(format:"VB%02d",i+1) && validDigest(t.sha256) && t.bytes > 0
              }),
              let track = receipt.tracks.first(where: { $0.id == receipt.variant }),
              track.sha256 == manifest.decks[1].sha256, track.bytes == manifest.decks[1].bytes,
              manifest.decks[0].label == "master." + manifest.decks[0].ext,
              manifest.decks[1].label == track.id + "." + manifest.decks[1].ext,
              Set(receipt.history.map(\.review_id)).count == receipt.history.count,
              receipt.history.allSatisfy({ row in
                  validDigest(row.review_id) && validDigest(row.parent) && (0...16000).contains(row.pairs) &&
                      receipt.tracks.contains(where: { $0.id == row.variant })
              }) else { throw Failure.invalid }
        let choices = receipt.history.filter { $0.variant == track.id }
        let recipe = selectedRecipe(raw, variant:track.id, manifest:manifest)
        guard let selected = key.value else {
            guard choices.isEmpty, manifest.settings.preview == nil, manifest.settings.vmaf == nil else { throw Failure.invalid }
            return (nil,recipe)
        }
        guard let index = choices.firstIndex(where: { $0.review_id == selected })
        else { throw Failure.invalid }
        if let preview = manifest.settings.preview {
            guard preview.pairs.count == choices[index].pairs,
                  preview.timesUs.allSatisfy({ !$0.isEmpty }), preview.strictlyOrdered
            else { throw Failure.invalid }
        } else {
            guard manifest.settings.vmaf != nil || manifest.settings.packets != nil,
                  choices[index].pairs == 0 else { throw Failure.invalid }
        }
        return (ReviewSelection(number:index+1, count:choices.count),recipe)
    }

    // Queue.json indexes a complete export. Derive every member from the
    // numeric slot, never from a manifest path. Keep metadata out of grants.
    private static func worker(_ root: URL, manifest: Manifest, names: Set<String>) throws
        -> (WorkerReview, [Pick], [Deck]) {
        let (index, raw) = try readManifest(root, name:"Queue.json", limit:65536)
        let (sweep, settings) = try readManifest(root, name:"sweep.json", limit:8192)
        func hash(_ bytes: Data) -> String {
            SHA256.hash(data:bytes).map { String(format:"%02x",$0) }.joined()
        }
        guard let queue = try? JSONDecoder().decode(WorkerIndex.self,from:raw),
              queue.schema == "videobench.queue-tape.v1", hash(settings) == queue.sweep_sha256,
              let recipe = try? JSONDecoder().decode(Recipe.self,from:settings),
              recipe.schema == "videobench.sweep.v1", (0...2147483647).contains(recipe.start_seconds ?? 0),
              (1...6).contains(queue.variants.count), queue.variants.count == recipe.variants.count,
              manifest.format == "groovy-tape/1", manifest.settings.sides == ["a","b"],
              manifest.settings.preview == nil, manifest.settings.experiment == nil,
              manifest.settings.startMs == [(recipe.start_seconds ?? 0)*1000,0],
              manifest.decks.map(\.ext) == ["mp4","mp4"],
              manifest.decks.map(\.label) == ["master.mp4","VB01.mp4"],
              manifest.decks.map(\.bytes) == [queue.source.bytes,queue.variants[0].bytes],
              manifest.decks.map(\.sha256) == [queue.source.sha256,queue.variants[0].sha256]
        else { throw Failure.invalid }
        let length: Int?
        switch recipe.seconds {
        case .end: length = nil
        case .seconds(let n): length = n*1000
        }
        guard manifest.settings.lengthMs == length else { throw Failure.invalid }
        var members = manifest.decks
        for (i,v) in queue.variants.enumerated() {
            let slot = String(format:"VB%02d",i+1)
            let track = v.readback
            guard v.id == slot, (1...9_007_199_254_740_991).contains(v.attempts),
                  track.valid, recipe.variants[i].valid(for:track), validDigest(v.manifest_sha256)
            else { throw Failure.invalid }
            if i > 0 {
                members.append(Deck(side:slot,label:slot+".mp4",ext:"mp4",bytes:v.bytes,sha256:v.sha256))
            }
        }
        guard names == Set(members.map(\.filename) + ["Queue.json","sweep.json","Tape.json"])
        else { throw Failure.invalid }
        return (WorkerReview(tracks:queue.variants,recipe:recipe,queue_sha256:hash(raw)),[index,sweep],members)
    }

    static func reopen(_ directory: URL, progress: Progress) throws -> Opened {
        guard directory.isFileURL else { throw Failure.invalid }
        try check(progress)
        let root = directory.resolvingSymlinksInPath()
        let (meta,data) = try readManifest(root, name:"Tape.json", limit:manifestLimit)
        guard let manifest = try? JSONDecoder().decode(Manifest.self, from: data),
              manifest.valid else { throw Failure.invalid }
        var checks = [meta], members = manifest.decks
        var review: WorkerReview?
        var position: ReviewSelection?
        var recipe: Recipe?
        let names = Set(try FileManager.default.contentsOfDirectory(atPath:root.path)).subtracting([".DS_Store"])
        if names.contains("Queue.json") || names.contains(where: { $0.hasPrefix("VB0") && $0.hasSuffix(".mp4") }) {
            guard manifest.review_id == nil, manifest.settings.vmaf == nil,
                  manifest.settings.delivery == nil, manifest.settings.reviewCopy == nil else { throw Failure.invalid }
            let (queue,metadata,decks) = try worker(root,manifest:manifest,names:names)
            review = queue
            checks += metadata
            members = decks
        } else if manifest.review_id != nil || names.contains("Review.json") {
            guard manifest.settings.delivery == nil, manifest.settings.reviewCopy == nil else { throw Failure.invalid }
            let (receipt,raw) = try readManifest(root, name:"Review.json", limit:65536)
            (position,recipe) = try selection(raw, manifest:manifest, data:data)
            checks.append(receipt)
        }
        // Only a selected v2 review has verified the canonical master/VBnn
        // labels and bound the exact manifest bytes to its receipt.
        guard position != nil || manifest.packetLabelsMatch else { throw Failure.invalid }
        progress.totalUnitCount = try checkedSize(members.map { $0.bytes })
        var picks = [Pick]()
        for deck in members {
            guard formats.contains(deck.ext), !deck.label.isEmpty, deck.label.utf8.count <= 1024,
                  !deck.label.contains("/"), deck.sha256.count == 64 else { throw Failure.invalid }
            let file = try member(root, deck.filename, label: deck.label)
            guard file.size == deck.bytes, try digest(file, copyTo: nil, progress: progress) == deck.sha256
                else { throw Failure.changed }
            picks.append(file)
        }
        try check(progress)
        let opened = Opened(manifest:manifest,picks:picks,queue:review,checks:checks,
                            reviewSelection:position,reviewRecipe:recipe)
        guard opened.current else { throw Failure.changed }
        return opened
    }
}

extension Tape.Settings {
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        sides = try fields.decode([String].self, forKey:.sides)
        startMs = try fields.decode([Int].self, forKey:.startMs)
        lengthMs = try fields.decodeIfPresent(Int.self, forKey:.lengthMs)
        preview = try fields.decodeIfPresent(Tape.Preview.self, forKey:.preview)
        experiment = try fields.decodeIfPresent(Tape.Experiment.self, forKey:.experiment)
        run = try fields.decodeIfPresent(Tape.Run.self, forKey:.run)
        if fields.contains(.delivery) {
            guard try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.delivery).allKeys.count == 3
            else { throw Tape.Failure.invalid }
            delivery = try fields.decode(Tape.Delivery.self, forKey:.delivery)
        }
        if fields.contains(.reviewCopy) {
            guard try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.reviewCopy).allKeys.count == 7
            else { throw Tape.Failure.invalid }
            reviewCopy = try fields.decode(Tape.ReviewCopy.self, forKey:.reviewCopy)
        }
        if fields.contains(.vmaf) {
            guard try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.vmaf).allKeys.count == 15
            else { throw Tape.Failure.invalid }
            vmaf = try fields.decode(Tape.VMAF.self, forKey:.vmaf)
        }
        if fields.contains(.vmaf_graph) {
            guard vmaf != nil,
                  try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.vmaf_graph).allKeys.count == 3
            else { throw Tape.Failure.invalid }
            vmaf_graph = try fields.decode(Tape.VMAFGraph.self, forKey:.vmaf_graph)
        }
        if fields.contains(.selection) {
            selection = try fields.decode(Tape.Selection.self, forKey:.selection)
        }
        if fields.contains(.likely) {
            guard try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.likely).allKeys.count == 2
            else { throw Tape.Failure.invalid }
            likely = try fields.decode(Tape.Likely.self, forKey:.likely)
        }
        if fields.contains(.readings) {
            readings = try fields.decode([[Double]].self, forKey:.readings)
        }
        if fields.contains(.ratings) {
            ratings = try fields.decode([Tape.Rating].self, forKey:.ratings)
        }
        if fields.contains(.audio) {
            guard try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.audio).allKeys.count == 2
            else { throw Tape.Failure.invalid }
            audio = try fields.decode(Tape.Audio.self, forKey:.audio)
        }
        if fields.contains(.picture) {
            guard try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.picture).allKeys.count == 3
            else { throw Tape.Failure.invalid }
            picture = try fields.decode(Tape.Picture.self, forKey:.picture)
        }
        if fields.contains(.packets) {
            packets = try fields.decode([String:Tape.PacketGraph].self, forKey:.packets)
        }
        if closedSchema {
            // A missing key is a legacy tape. Explicit null, program IDs or
            // additional metadata must not turn into an apparently valid pair.
            guard !fields.contains(.run),
                  try decoder.container(keyedBy:Tape.Field.self).allKeys.count == fields.allKeys.count
            else { throw Tape.Failure.invalid }
            if preview != nil {
                guard try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.preview).allKeys.count == 6
                else { throw Tape.Failure.invalid }
            }
        }
    }
}

extension Tape.PacketGraph {
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy:CodingKeys.self)
        guard try decoder.container(keyedBy:Tape.Field.self).allKeys.count == fields.allKeys.count
        else { throw Tape.Failure.invalid }
        scope = try fields.decode(String.self, forKey:.scope)
        program = try fields.decode(Int.self, forKey:.program)
        pid = try fields.decode(Int.self, forKey:.pid)
        pcrPid = try fields.decode(Int?.self, forKey:.pcrPid)
        programs = try fields.decode(Int.self, forKey:.programs)
        sourceBytes = try fields.decode(Int.self, forKey:.sourceBytes)
        leadingBytes = try fields.decode(Int.self, forKey:.leadingBytes)
        packets = try fields.decode(Int.self, forKey:.packets)
        bins = try fields.decode([Int].self, forKey:.bins)
        video = try fields.decode([Int].self, forKey:.video)
        // Legacy and video-only graphs omit both fields. Neither accepts explicit null.
        if fields.contains(.audioPID) || fields.contains(.audio) {
            audioPID = try fields.decode(Int.self, forKey:.audioPID)
            audio = try fields.decode([Int].self, forKey:.audio)
        } else {
            audioPID = nil
            audio = nil
        }
        errors = try fields.decode([Int].self, forKey:.errors)
        pcrMs = try fields.decode([Double?].self, forKey:.pcrMs)
    }

    func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy:CodingKeys.self)
        try fields.encode(scope, forKey:.scope)
        try fields.encode(program, forKey:.program)
        try fields.encode(pid, forKey:.pid)
        // An unsignalled PCR PID must be explicit null on the wire.
        try fields.encode(pcrPid, forKey:.pcrPid)
        try fields.encode(programs, forKey:.programs)
        try fields.encode(sourceBytes, forKey:.sourceBytes)
        try fields.encode(leadingBytes, forKey:.leadingBytes)
        try fields.encode(packets, forKey:.packets)
        try fields.encode(bins, forKey:.bins)
        try fields.encode(video, forKey:.video)
        try fields.encodeIfPresent(audioPID, forKey:.audioPID)
        try fields.encodeIfPresent(audio, forKey:.audio)
        try fields.encode(errors, forKey:.errors)
        try fields.encode(pcrMs, forKey:.pcrMs)
    }
}

extension Tape.Audio.Deck {
    init(from decoder: Decoder) throws {
        guard try decoder.container(keyedBy:Tape.Field.self).allKeys.count == 4
        else { throw Tape.Failure.invalid }
        let fields = try decoder.container(keyedBy:CodingKeys.self)
        sampleRate = try fields.decode(Int.self, forKey:.sampleRate)
        frames = try fields.decode(Int.self, forKey:.frames)
        binFrames = try fields.decode(Int.self, forKey:.binFrames)
        channels = try fields.decode([[[Double]]].self, forKey:.channels)
    }
}

extension Tape.Rating {
    init(from decoder: Decoder) throws {
        guard try decoder.container(keyedBy:Tape.Field.self).allKeys.count == 3
        else { throw Tape.Failure.invalid }
        let fields = try decoder.container(keyedBy:CodingKeys.self)
        type = try fields.decode(Kind.self, forKey:.type)
        score = try fields.decode(Int.self, forKey:.score)
        pair = try fields.decode(Int?.self, forKey:.pair)
    }

    func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy:CodingKeys.self)
        try fields.encode(type, forKey:.type)
        try fields.encode(score, forKey:.score)
        try fields.encode(pair, forKey:.pair)
    }
}

extension Tape.Selection {
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy:CodingKeys.self)
        guard !fields.allKeys.isEmpty,
              try decoder.container(keyedBy:Tape.Field.self).allKeys.count == fields.allKeys.count
        else { throw Tape.Failure.invalid }
        // An omitted cursor is valid. A present cursor must never be null.
        previewPair = fields.contains(.previewPair) ? try fields.decode(Int.self, forKey:.previewPair) : nil
        gapStep = fields.contains(.gapStep) ? try fields.decode(Int.self, forKey:.gapStep) : nil
        if fields.contains(.quality) {
            guard try fields.nestedContainer(keyedBy:Tape.Field.self, forKey:.quality).allKeys.count == 2
            else { throw Tape.Failure.invalid }
            quality = try fields.decode(Quality.self, forKey:.quality)
        } else {
            quality = nil
        }
    }
}

extension Tape.Manifest {
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        format = try fields.decode(String.self, forKey:.format)
        settings = try fields.decode(Tape.Settings.self, forKey:.settings)
        decks = try fields.decode([Tape.Deck].self, forKey:.decks)
        if settings.closedSchema {
            guard try decoder.container(keyedBy:Tape.Field.self).allKeys.count == fields.allKeys.count
            else { throw Tape.Failure.invalid }
            var members = try fields.nestedUnkeyedContainer(forKey:.decks)
            while !members.isAtEnd {
                guard try members.nestedContainer(keyedBy:Tape.Field.self).allKeys.count == 5
                else { throw Tape.Failure.invalid }
            }
        }
        if fields.contains(.review_id) {
            review_id = try fields.decode(Tape.ReviewID.self, forKey:.review_id)
        }
    }
}

extension Tape.Experiment {
    // Synthesized Decodable silently drops extra fields. Reject them in this
    // small fixed record before accepting it from the web view or a tape.
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: Tape.Field.self)
        guard fields.allKeys.count == 4 else { throw Tape.Failure.invalid }
        let values = try decoder.container(keyedBy: CodingKeys.self)
        rates = try values.decode([Int].self, forKey: .rates)
        pairIndex = try values.decode(Int.self, forKey: .pairIndex)
        mse = try values.decode(Double.self, forKey: .mse)
        distance = try values.decode(Int.self, forKey: .distance)
    }
}
