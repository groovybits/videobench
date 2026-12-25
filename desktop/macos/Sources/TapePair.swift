// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

extension Tape {
    // A tape carries the exact declarative sweep, never a worker command,
    // path or executable. No settings from an archive are run on reopen.
    struct Recipe: Codable {
        enum Duration: Codable {
            case end, seconds(Int)
            init(from decoder: Decoder) throws {
                let value = try decoder.singleValueContainer()
                if let n = try? value.decode(Int.self), (1...2147483647).contains(n) { self = .seconds(n) }
                else if try value.decode(String.self) == "end" { self = .end }
                else { throw Failure.invalid }
            }
            func encode(to encoder: Encoder) throws {
                var value = encoder.singleValueContainer()
                switch self {
                case .end: try value.encode("end")
                case .seconds(let n): try value.encode(n)
                }
            }
        }
        struct Variant: Codable {
            let preset: String
            let crf, bitrate_kbps, max_gop, max_b_frames, width, height, audio_kbps: Int?
            let codec, pixel_format, fps: String?

            func valid(for track: Run.Track) -> Bool {
                guard ["ultrafast","superfast","veryfast","faster","fast","medium","slow","slower","veryslow"].contains(preset),
                      (crf == nil) != (bitrate_kbps == nil), (0...51).contains(crf ?? 0),
                      (1...1000000).contains(bitrate_kbps ?? 1), (1...600).contains(max_gop ?? 1),
                      (0...16).contains(max_b_frames ?? 0),
                      ["libx264":"h264","libx265":"hevc"][codec ?? "libx264"] == track.codec,
                      ["yuv420p","yuv420p10le","yuv422p","yuv422p10le","yuv444p","yuv444p10le"].contains(pixel_format ?? "yuv420p"),
                      fps.map({ ["24000/1001","24","25","30000/1001","30","50","60000/1001","60"].contains($0) }) ?? true,
                      audio_kbps.map({ [96,128,160,192,256,320].contains($0) }) ?? true else { return false }
                if width == nil && height == nil { return true }
                return width == track.width && height == track.height &&
                    (16...3840).contains(track.width) && (16...2160).contains(track.height)
            }
        }
        let schema: String
        let seconds: Duration
        let start_seconds: Int?
        let variants: [Variant]
    }

    struct Run: Codable {
        struct Track: Codable {
            let width, height, frames: Int
            let codec, sha256: String
            // Per-output wall time of the FFmpeg encode. Older tapes have no
            // timing. Never infer it from progress (a media clock) or frame rate.
            let elapsedMs: Int?
            var cueMs = 0
            var preview: Preview?
            var readings: [[Double]]?
            var measurement: TrackMeasurement?

            var valid: Bool {
                guard (0...9007199254740).contains(cueMs), (1...100000).contains(frames),
                      elapsedMs.map({ (0...9_007_199_254_740_991).contains($0) }) ?? true,
                      (1...8294400).contains(width), (1...8294400).contains(height), width*height <= 8294400,
                      sha256.count == 64, preview?.valid ?? true else { return false }
                guard let readings else { return true }
                guard readings.count == preview?.pairs.count else { return false }
                return readings.allSatisfy { row in
                    row.count == 2 && (0...64).contains(row[0]) && row[0].rounded() == row[0] &&
                        row[1].isFinite && (0...65025).contains(row[1])
                }
            }
        }
        let version, ffmpegVersion, sourceSHA256: String
        let recipe: Recipe
        var active: Int
        var tracks: [Track]

        var valid: Bool {
            guard [version,ffmpegVersion].allSatisfy({
                $0.utf8.count <= 64 && $0.range(of:"^[A-Za-z0-9][A-Za-z0-9._+-]*\\z",options:.regularExpression) != nil
            }), sourceSHA256.count == 64, recipe.schema == "videobench.sweep.v1",
                (0...2147483647).contains(recipe.start_seconds ?? 0),
                recipe.variants.count == 2, tracks.count == 2, tracks.indices.contains(active)
            else { return false }
            return tracks.enumerated().allSatisfy { i, track in
                track.valid && recipe.variants[i].valid(for:track) &&
                    (track.measurement?.valid(slot:i, hashes:[sourceSHA256,track.sha256],
                                              pairs:track.preview?.pairs.count ?? 0) ?? true)
            }
        }

        func matches(_ decks: [Deck]) -> Bool {
            let limit = 48 * 1024 * 1024
            return decks.count == 3 && ["mp4","mov"].contains(decks[0].ext) &&
                decks.dropFirst().allSatisfy { $0.ext == "mp4" && (1...limit).contains($0.bytes) } &&
                decks[1].bytes + decks[2].bytes <= limit &&
                decks.map(\.sha256) == [sourceSHA256] + tracks.map(\.sha256)
        }
    }

    // Native authority for a completed batch, or for three already verified
    // members of a reopened tape. A manual multiselect never creates one.
    struct PairGrant {
        let files: [Pick]
        let run: Run

        init(_ opened: Opened, run: Run) {
            files = opened.picks
            self.run = run
        }

        init(master: Pick, outputs: [Pick], settings: Data) throws {
            struct Worker: Decodable {
                struct Source: Decodable { let bytes: Int; let sha256: String }
                struct Output: Decodable {
                    let file, sha256, codec: String
                    let bytes, width, height, window_pictures: Int
                    let elapsed_ms: Int?
                }
                let schema, tool_version, ffmpeg_version: String
                let source: Source
                let variants: [Output]
            }
            guard outputs.count == 2 else { throw Failure.invalid }
            let directory = outputs[0].url.deletingLastPathComponent()
            let (_,data) = try Tape.readManifest(directory, name:"manifest.json", limit:8*1024*1024)
            let worker = try JSONDecoder().decode(Worker.self, from:data)
            let recipe = try JSONDecoder().decode(Recipe.self, from:settings)
            guard worker.schema == "videobench.variants.v1", worker.variants.count == 2,
                  master.size == worker.source.bytes else { throw Failure.invalid }
            files = [master] + outputs
            let tracks = try zip(outputs,worker.variants).map { pick, item in
                guard pick.label == item.file, pick.size == item.bytes else { throw Failure.changed }
                return Run.Track(width:item.width, height:item.height, frames:item.window_pictures,
                                 codec:item.codec, sha256:item.sha256, elapsedMs:item.elapsed_ms)
            }
            run = Run(version:worker.tool_version, ffmpegVersion:worker.ffmpeg_version,
                      sourceSHA256:worker.source.sha256, recipe:recipe, active:0, tracks:tracks)
            guard run.valid else { throw Failure.invalid }
        }

        // The page owns only selection, timestamps and measurements. It can't
        // supply media, worker versions, recipes or file hashes for a pair.
        func snapshot(_ data: Data, decks: [String:Pick], variants: [Pick?]) throws -> (Settings,[String:Pick]) {
            struct Request: Decodable {
                struct Choice: Decodable {
                    struct Track: Decodable {
                        let cueMs: Int
                        let preview: Preview?
                        let readings: [[Double]]?
                        let measurement: TrackMeasurement?
                    }
                    let active: Int
                    let tracks: [Track]
                }
                let sides: [String]
                let startMs: [Int]
                let lengthMs: Int?
                let run: Choice
            }
            let request = try JSONDecoder().decode(Request.self, from:data)
            let choice = request.run
            guard files.count == 3, variants.count == 2, choice.tracks.count == 2,
                  variants.indices.contains(choice.active), decks["a"]?.identity == files[0].identity,
                  decks["b"]?.identity == files[choice.active+1].identity,
                  zip(variants,files.dropFirst()).allSatisfy({ $0?.identity == $1.identity }),
                  files.allSatisfy({ $0.current && !$0.isPreviewProxy }) else { throw Failure.changed }
            var bound = run
            bound.active = choice.active
            for (index,track) in choice.tracks.enumerated() {
                bound.tracks[index].cueMs = track.cueMs
                bound.tracks[index].preview = track.preview
                bound.tracks[index].readings = track.readings
                bound.tracks[index].measurement = track.measurement
            }
            let settings = Settings(sides:request.sides, startMs:request.startMs,
                                    lengthMs:request.lengthMs, preview:nil, run:bound)
            guard settings.valid else { throw Failure.invalid }
            return (settings,Dictionary(uniqueKeysWithValues:zip(settings.members,files)))
        }
    }
}
