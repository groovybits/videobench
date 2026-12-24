// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// Real worker manifest and movies, synthetic player measurements. Never touch
// the originals. All destructive checks affect only the scratch archive.
func checkPair(master: Pick, outputs: [Pick], recipe: Data) throws {
    let grant = try Tape.PairGrant(master:master, outputs:outputs, settings:recipe)
    let workerURL = outputs[0].url.deletingLastPathComponent().appendingPathComponent("manifest.json")
    let worker = try JSONSerialization.jsonObject(with:Data(contentsOf:workerURL)) as! [String:Any]
    let timings = (worker["variants"] as! [[String:Any]]).map { $0["elapsed_ms"] as! Int }
    precondition(timings.count == 2 && timings.allSatisfy { $0 > 0 })
    precondition(grant.run.tracks.map(\.elapsedMs) == timings)
    let fm = FileManager.default
    let library = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory:true)
    try fm.createDirectory(at:library, withIntermediateDirectories:false)
    defer { try? fm.removeItem(at:library) }
    func progress() -> Progress { Progress(totalUnitCount:0) }
    let data = Data("""
        {"sides":["a","b"],"startMs":[125,250],"lengthMs":300,"preview":null,
         "run":{"active":1,"version":"not-from-page","recipe":{"command":"discard"},
         "tracks":[{"cueMs":0,"elapsedMs":-1,"preview":{"timesUs":[[125000],[0]],"pairs":[[0,0]],
         "partial":[false,false],"truncated":[true,true],"skipped":[false,true],"seek":false},
         "readings":[[0,0]]},{"cueMs":250,"preview":{"timesUs":[[125000],[250000]],"pairs":[[0,0]],
         "partial":[false,false],"truncated":[true,true],"skipped":[false,false],"seek":false},
         "readings":[[64,123.5]]}]}}
        """.utf8)
    let selected = ["a":master, "b":outputs[1]]
    let (settings,files) = try grant.snapshot(data, decks:selected, variants:outputs)
    precondition((try? grant.snapshot(data, decks:["a":master,"b":outputs[0]], variants:outputs)) == nil)
    precondition((try? grant.snapshot(data, decks:["a":outputs[0],"b":outputs[1]], variants:outputs)) == nil)
    precondition((try? grant.snapshot(data, decks:selected, variants:outputs.reversed())) == nil)
    precondition((try? grant.snapshot(data, decks:selected, variants:[nil,outputs[1]])) == nil)
    for row in [[], [[0]], [[1.5,1]], [[65,0]], [[0,-1]], [[1,65026]], [[0,1],[1,1]]] as [[[Double]]] {
        var malformed = settings
        malformed.run?.tracks[1].readings = row
        precondition(!malformed.valid)
    }
    var wrong = settings
    wrong.run?.active = 2
    precondition(!wrong.valid)
    wrong.run?.active = 0
    precondition(!wrong.valid) // active cue no longer agrees
    wrong = settings
    wrong.run?.tracks[0].preview = nil
    precondition(!wrong.valid)
    wrong.run?.tracks[0].readings = nil
    precondition(wrong.valid) // unmeasured B1 is allowed
    func checkClocks(_ a: [Int], _ b: [Int], _ pairs: [[Int]] = [[0,0]]) -> Bool {
        var test = settings
        test.run?.tracks[1].preview = Tape.Preview(timesUs:[a,b], pairs:pairs, skipped:[false,false],
                                                   partial:[false,false], truncated:[true,true], seek:false)
        test.run?.tracks[1].readings = nil
        return test.valid
    }
    let a = [125000,424999], b = [250000,549999]
    precondition(checkClocks(a,b,[[0,0],[1,1]]))
    precondition(!checkClocks([124999],b) && !checkClocks(a,[249999]))
    precondition(!checkClocks([425000],b) && !checkClocks(a,[550000]))
    precondition(!checkClocks([125000,125000],b) && !checkClocks(a,b.reversed()))
    precondition(!checkClocks(a,b,[[0,0],[0,1]]) && !checkClocks(a,b,[[0,1],[1,0]]))
    let swapped = ["a":master,"b1":outputs[1],"b2":outputs[0]]
    precondition((try? Tape.save(settings, files:swapped, inside:library, progress:progress())) == nil)
    let leftovers = try fm.contentsOfDirectory(atPath:library.path)
    precondition(leftovers.isEmpty)
    let folder = try Tape.save(settings, files:files, inside:library, progress:progress())
    let opened = try Tape.reopen(folder, progress:progress())
    let saved = opened.manifest.settings
    let run = saved.run!
    precondition(opened.manifest.format == "groovy-tape/2" && saved.startMs == [125,250] && saved.lengthMs == 300)
    precondition(opened.picks.map { $0.url.lastPathComponent } == ["A.mp4","B1.mp4","B2.mp4"])
    precondition(run.active == 1 && run.tracks.map(\.cueMs) == [0,250])
    precondition(run.tracks.map(\.elapsedMs) == timings) // Page-supplied timing ignored.
    func validWithTiming(_ elapsed: Any?) throws -> Bool {
        var track = try JSONSerialization.jsonObject(with:JSONEncoder().encode(run.tracks[0])) as! [String:Any]
        track["elapsedMs"] = elapsed
        let data = try JSONSerialization.data(withJSONObject:track)
        return (try? JSONDecoder().decode(Tape.Run.Track.self, from:data))?.valid == true
    }
    let legacy = try validWithTiming(nil)
    precondition(legacy)
    for invalid in [-1, 1.5, true, 9_007_199_254_740_992] as [Any] {
        let accepted = try validWithTiming(invalid)
        precondition(!accepted)
    }
    print("PASS native encode elapsed milliseconds",timings,"and optional legacy timing")
    precondition(run.tracks[0].preview?.skipped == [false,true] && run.tracks[0].readings == [[0,0]])
    precondition(run.tracks[1].readings == [[64,123.5]] && run.tracks[1].preview?.timesUs[1] == [250000])
    precondition(run.tracks.allSatisfy { $0.width == 1920 && $0.height == 1080 && $0.frames == 16 && $0.codec == "h264" })
    precondition(run.recipe.variants.map(\.crf) == [21,27] && run.version != "not-from-page")
    print("Worker",run.version,"FFmpeg",run.ffmpegVersion,"read back",run.tracks.map(\.codec))
    let archived = try String(contentsOf:folder.appendingPathComponent("Tape.json"), encoding:.utf8)
    precondition(!archived.contains("command") && !archived.contains("argv") && !archived.contains(master.url.path))
    let another = Tape.PairGrant(opened, run:run)
    let _ = try another.snapshot(data, decks:["a":opened.picks[0],"b":opened.picks[2]],
                                 variants:Array(opened.picks.dropFirst()))
    for pick in opened.picks {
        let original = try Data(contentsOf:pick.url)
        var changed = original
        changed[0] ^= 1
        try changed.write(to:pick.url, options:.atomic)
        precondition((try? Tape.reopen(folder, progress:progress())) == nil)
        try fm.removeItem(at:pick.url)
        precondition((try? Tape.reopen(folder, progress:progress())) == nil)
        try original.write(to:pick.url)
    }
    _ = try Tape.reopen(folder, progress:progress())
    print("PASS verified A/B1/B2, active selection, settings, cues, readings, incomplete files and equal-size changes")
}
