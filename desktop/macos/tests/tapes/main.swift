import Foundation
import CryptoKit

// Run "save" then "reopen" as separate processes in a new temporary directory.
let args = CommandLine.arguments
guard args.count == 3 else { exit(2) }
let root = URL(fileURLWithPath: args[2], isDirectory: true).resolvingSymlinksInPath()
let fm = FileManager.default
func check(_ good: Bool, _ label: String) {
    if !good { print("FAIL", label); exit(1) }
}
func expectRefusal(_ label: String, _ operation: () throws -> Void) {
    do { try operation(); check(false, label) } catch {}
}
func progress() -> Progress { Progress(totalUnitCount: 0) }
func names(_ url: URL) throws -> [String] { try fm.contentsOfDirectory(atPath: url.path).sorted() }
let a = root.appendingPathComponent("Original.mp4")
let b = root.appendingPathComponent("Second.mov")
let library = root.appendingPathComponent("Library")
let bytes = Data(repeating: 19, count: 1081344)
let other = Data(repeating: 81, count: 31789)
let settings = Tape.Settings(sides: ["a","b"], startMs: [500,750], lengthMs: 1250, preview:
    .init(timesUs: [[500000,600000],[750000]], pairs: [[0,0]], skipped: [false,true],
          partial: [false,true], truncated: [true,true], seek: false))

let delivery = Tape.Delivery(version:1, preset:12, values:[
    "container":"ts", "codec":"mpeg2", "pixel":"yuv420p", "size":"704x576", "fps":"30000/1001",
    "scan":"tff", "mode":"vbr", "bitrate":"6000", "service":"1", "videoPid":"256", "audioPid":"257",
    "muxrate":"0", "audio":"mp2", "audioRate":"192", "audioHz":"48000", "channels":"2",
    "videoIndex":"0", "audioIndex":"0", "gop":"12", "bframes":"2", "maxrate":"0", "bufsize":"0",
    "scaler":"lanczos", "range":"limited", "color":"bt601-pal", "cropTop":"0", "cropBottom":"0",
    "cropLeft":"0", "cropRight":"0", "trimStart":"1.125", "trimLength":"0"
])

func testDelivery(_ master: Pick) throws {
    let solo = Tape.Settings(sides:["a"],startMs:[0,0],lengthMs:nil,preview:nil,delivery:delivery)
    check(!Tape.Settings(sides:["b"],startMs:[0,0],lengthMs:nil,preview:nil,delivery:delivery).valid,
          "delivery requires A")
    let incoming = try JSONDecoder().decode(Tape.Settings.self,from:JSONEncoder().encode(solo))
    let folder = try Tape.save(incoming,files:["a":master],inside:library,progress:progress())
    let opened = try Tape.reopen(folder,progress:progress())
    let transfer = try JSONEncoder().encode(opened.transfer)
    let sent = try JSONDecoder().decode(Tape.Manifest.self,from:transfer)
    check(sent.settings.delivery == delivery && sent.format == "groovy-tape/1", "delivery round trip")
    let receipt = folder.appendingPathComponent("Review.json")
    try Data(#"{"schema":"ensomnia.review.v1"}"#.utf8).write(to:receipt)
    expectRefusal("delivery on a review") { _ = try Tape.reopen(folder,progress:progress()) }
    try fm.removeItem(at:receipt)
    let meta = folder.appendingPathComponent("Tape.json")
    var manifest = try JSONSerialization.jsonObject(with:transfer) as! [String:Any]
    var snapshot = manifest["settings"] as! [String:Any]
    let draft = snapshot["delivery"] as! [String:Any]
    func refuse(_ value: Any) throws {
        snapshot["delivery"] = value
        manifest["settings"] = snapshot
        try JSONSerialization.data(withJSONObject:manifest).write(to:meta)
        expectRefusal("invalid delivery \(value)") { _ = try Tape.reopen(folder,progress:progress()) }
    }
    try refuse(NSNull())
    for (key,value) in [("version",2),("preset",-1),("preset",13),("preset",0.5),
                        ("command","ffmpeg"),("values",[:])] as [(String,Any)] {
        var changed = draft
        changed[key] = value
        try refuse(changed)
    }
    for (key,value) in [("width","704"),("command","ffmpeg"),("codec","text"),("fps","./path"),
                        ("size","custom"),("size","704x576\n"),("trimStart","1.0001"),
                        ("bitrate",6000),("gop","-1"),("videoPid","8192")] as [(String,Any)] {
        var fields: [String:Any] = delivery.values
        fields[key] = value
        var changed = draft
        changed["values"] = fields
        try refuse(changed)
    }
    try fm.removeItem(at:folder)
    print("PASS local A delivery form, Mac transfer, required source, review and malformed record checks")
}

func trial(rates: [Int] = [1500,4000], pairIndex: Int = 1, mse: Double = 23.01, distance: Int = 2,
           sides: [String] = ["a","b"], start: Int = 1000, length: Int? = 1000,
           times: [[Int]] = [[0,500000,1000000,2000000],[250000,1250000,2250000]],
           pairs: [[Int]] = [[0,0],[2,1],[3,2]], skipped: Bool = false,
           partial: Bool = false, seek: Bool = false) -> Tape.Settings {
    let preview = Tape.Preview(timesUs: times, pairs: pairs, skipped: [false,skipped],
                               partial: [partial,false], truncated: [true,true], seek: seek)
    return Tape.Settings(sides: sides, startMs: [start,250], lengthMs: length, preview: preview,
                         experiment: .init(rates: rates, pairIndex: pairIndex, mse: mse, distance: distance))
}

func testTrial(_ files: [String: Pick]) throws {
    check(trial(rates:[1,20000], mse:65025, distance:64).valid, "inclusive trial bounds")
    check(trial(pairIndex:2, distance:0, length:nil).valid, "open-ended range")
    for rates in [[1], [1,2,3], [0,1], [1,1], [2,1], [1,20001]] {
        check(!trial(rates:rates).valid, "invalid rates")
    }
    for mse in [0, -1, .nan, .infinity, 65025.01] {
        check(!trial(mse:mse).valid, "invalid MSE")
    }
    check(!trial(distance:-1).valid && !trial(distance:65).valid, "distance")
    check(!trial(pairIndex:-1).valid && !trial(pairIndex:3).valid, "pair index")
    check(!trial(pairIndex:0).valid && !trial(pairIndex:2).valid, "before start or exactly at end")
    check(!trial(start:500).valid && !trial(length:1500).valid, "whole seconds")
    check(!trial(sides:["a"]).valid && !trial(sides:["b"]).valid, "both originals")
    check(!trial(skipped:true).valid && !trial(partial:true).valid && !trial(seek:true).valid, "capture")
    check(!trial(times:[[0,0,1000000,2000000],[0,1,2]]).valid, "duplicate A timestamp")
    check(!trial(times:[[0,1,1000000,2000000],[0,2,1]]).valid, "unordered B timestamps")
    check(!trial(pairs:[[0,0],[2,1]]).valid, "short preview")
    check(!trial(pairs:[[0,0],[2,1],[2,2]]).valid, "duplicate A index")
    check(!trial(pairs:[[0,0],[2,2],[3,1]]).valid, "unordered B indices")
    check(!trial(pairs:[[0,0],[4,1],[3,2]]).valid, "out-of-bounds index")
    var missing = Tape.Settings(sides:["a","b"], startMs:[0,0], lengthMs:nil, preview:nil)
    missing.experiment = trial().experiment
    check(!missing.valid, "missing preview")
    expectRefusal("save invalid experiment") {
        _ = try Tape.save(missing, files:files, inside:library, progress:progress())
    }
    let tape = try Tape.save(trial(), files:files, inside:library, progress:progress())
    let saved = try Tape.reopen(tape, progress:progress()).manifest.settings
    check(saved.experiment == trial().experiment, "experiment round trip")
    let meta = tape.appendingPathComponent("Tape.json")
    var manifest = try JSONSerialization.jsonObject(with: Data(contentsOf:meta)) as! [String:Any]
    var snapshot = manifest["settings"] as! [String:Any]
    let evidence = snapshot["experiment"] as! [String:Any]
    check(evidence.keys.sorted() == ["distance","mse","pairIndex","rates"], "only numeric evidence")
    for (key,value) in [("rates",[1.5,2]), ("pairIndex",1.5), ("distance",2.5),
                        ("mse","23.01"), ("command","unknown"), ("distance",65)] as [(String,Any)] {
        var altered = evidence
        altered[key] = value
        snapshot["experiment"] = altered
        manifest["settings"] = snapshot
        try JSONSerialization.data(withJSONObject: manifest).write(to:meta)
        expectRefusal("tampered experiment") { _ = try Tape.reopen(tape, progress:progress()) }
    }
    try fm.removeItem(at:tape)
    print("PASS numeric experiment round trip, bounds, timing, preview and malformed records")
}

func testPairEvidence(_ files: [String:Pick]) throws {
    var base = trial()
    base.experiment = nil
    var measured = base, rated = base
    measured.readings = [[0,0],[27,0.125],[64,65025]]
    rated.ratings = [
        .init(type:.overall,score:5,pair:nil), .init(type:.detail,score:1,pair:1),
        .init(type:.motion,score:2,pair:3), .init(type:.banding,score:3,pair:2),
        .init(type:.audio,score:4,pair:nil), .init(type:.sync,score:5,pair:1)
    ]
    var both = measured
    both.ratings = rated.ratings
    both.selection = .init(previewPair:0,quality:nil)
    for snapshot in [measured,rated,both] {
        let incoming = try JSONDecoder().decode(Tape.Settings.self,from:JSONEncoder().encode(snapshot))
        let folder = try Tape.save(incoming,files:files,inside:library,progress:progress())
        defer { try? fm.removeItem(at:folder) }
        let opened = try Tape.reopen(folder,progress:progress())
        let data = try JSONEncoder().encode(opened.transfer)
        let sent = try JSONDecoder().decode(Tape.Manifest.self,from:data).settings
        check(sent.readings == snapshot.readings && sent.ratings == snapshot.ratings &&
              sent.selection == snapshot.selection, "independent preview evidence survives Mac transfer")
        if snapshot.ratings != nil {
            let raw = try JSONSerialization.jsonObject(with:data) as! [String:Any]
            let fields = raw["settings"] as! [String:Any]
            let ratings = fields["ratings"] as! [[String:Any]]
            check(ratings[0]["pair"] is NSNull && ratings[2]["pair"] as? Int == 3, "explicit null and one-based pair")
        }
    }
    var many = base
    many.ratings = Array(repeating:.init(type:.overall,score:5,pair:nil),count:128)
    check(many.valid, "128 ratings allowed")
    many.ratings?.append(.init(type:.detail,score:1,pair:1))
    check(!many.valid, "129 ratings refused")
    for value in [Double.nan,Double.infinity,-1,65025.001] {
        var copy = measured
        copy.readings?[1][1] = value
        check(!copy.valid, "MSE must be finite and in range")
    }
    let unmeasured = Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil)
    let empty = trial(pairs:[])
    for var missing in [unmeasured,empty] {
        missing.experiment = nil
        check(missing.valid, "unmeasured or zero pairs allowed without ratings")
        missing.ratings = [.init(type:.overall,score:4,pair:nil)]
        check(!missing.valid, "even an unpositioned rating requires pairs")
        missing.ratings = nil
        missing.readings = []
        check(!missing.valid, "empty readings cannot supply pairs")
    }
    let folder = try Tape.save(base,files:files,inside:library,progress:progress())
    defer { try? fm.removeItem(at:folder) }
    let file = folder.appendingPathComponent("Tape.json")
    var manifest = try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as! [String:Any]
    let original = manifest["settings"] as! [String:Any]
    func reject(_ key: String, _ value: Any) throws {
        var fields = original
        fields[key] = value
        manifest["settings"] = fields
        try JSONSerialization.data(withJSONObject:manifest).write(to:file)
        expectRefusal("malformed \(key) \(value)") { _ = try Tape.reopen(folder,progress:progress()) }
    }
    for bad in [NSNull(),[],[[0,0]],Array(repeating:[0,0],count:4)] as [Any] { try reject("readings",bad) }
    for row in [NSNull(),[0],[1,2,3],[-1,0],[65,0],[0.5,0],[true,0],["0",0],[0,"1"],[0,NSNull()],
                [0,false],[0,-1],[0,65025.001]] as [Any] {
        try reject("readings",[[0,0],row,[1,2]])
    }
    for bad in [NSNull(),[],[NSNull()],[["type":"overall","score":1]],
                [["type":"overall","score":1,"extra":1]]] as [Any] { try reject("ratings",bad) }
    for (key,value) in [("extra",0),("type","unknown"),("type",NSNull()),("type",1),
                        ("score",0),("score",6),("score","3"),("score",1.5),("score",true),("score",NSNull()),
                        ("pair",0),("pair",4),("pair",1.5),("pair","1"),("pair",false)] as [(String,Any)] {
        var rating: [String:Any] = ["type":"motion","score":3,"pair":1]
        rating[key] = value
        try reject("ratings",[rating])
    }
    print("PASS independent readings and ratings, explicit null, one-based positions, counts, bounds and malformed rows")
}

let mono = Tape.Audio.Deck(sampleRate:8000,frames:4001,binFrames:4000,
                           channels:[[[-16,16,16],[-0.5,0.75,0.25]]])
let stereo = Tape.Audio.Deck(sampleRate:192000,frames:1,binFrames:8,
                             channels:[[[0,0,0]],[[1,1,1]]])

func testAudio(_ files: [String:Pick]) throws {
    let trace = Tape.Audio(decks:[mono,stereo],driftUs:[0,nil,2_000_000])
    let leadingGap = Tape.Audio(decks:[mono,stereo],driftUs:[nil,0,-2_000_000])
    let single = Tape.Audio(decks:[nil,stereo],driftUs:[])
    func snapshot(_ audio: Tape.Audio, _ base: Tape.Settings = trial()) -> Tape.Settings {
        var copy = base
        copy.experiment = nil
        copy.audio = audio
        return copy
    }
    for value in [snapshot(trace), snapshot(leadingGap), snapshot(single,settings), snapshot(.init(decks:[mono,nil],driftUs:[]))] {
        let incoming = try JSONDecoder().decode(Tape.Settings.self,from:JSONEncoder().encode(value))
        let folder = try Tape.save(incoming,files:files,inside:library,progress:progress())
        defer { try? fm.removeItem(at:folder) }
        let opened = try Tape.reopen(folder,progress:progress())
        let data = try JSONEncoder().encode(opened.transfer)
        let sent = try JSONDecoder().decode(Tape.Manifest.self,from:data).settings
        check(sent.audio == value.audio && sent.readings == nil, "audio alone through Mac snapshot, disk and transfer")
    }
    for base in [trial(sides:["a"]),trial(pairs:[]),Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil)] {
        check(!snapshot(single,base).valid, "audio needs at least one pair")
    }
    for base in [trial(seek:true),trial(partial:true)] {
        check(snapshot(single,base).valid && !snapshot(trace,base).valid, "only drift requires continuous capture")
    }
    let frames = 9_007_199_254_740_991
    let bins = Array(repeating:[-Double.leastNormalMagnitude,Double.leastNormalMagnitude,Double.leastNormalMagnitude],count:160)
    let large = Tape.Audio.Deck(sampleRate:48000,frames:frames,binFrames:1+(frames-1)/160,channels:[bins,bins])
    let limit = [0] + Array<Int?>(repeating:-2_000_000,count:20_999)
    let full = Tape.Audio(decks:[large,large],driftUs:limit)
    check(snapshot(full).valid &&
          !snapshot(.init(decks:[large,mono],driftUs:limit + [nil])).valid, "absolute drift limit")
    let encoded = try JSONEncoder().encode(full)
    check(encoded.count <= 256*1024, "full stereo evidence stays compact")
    check(!Tape.Audio.Deck(sampleRate:44100,frames:161,binFrames:1,channels:[bins + [[0,0,0]]]).valid, "bin limit")
    let ceiling = 0.5 * 1.000001 + 1e-9
    for x in [ceiling,ceiling.nextUp,Double.nan,Double.infinity,-Double.infinity] {
        let deck = Tape.Audio.Deck(sampleRate:48000,frames:1,binFrames:1,channels:[[[-0.5,0.25,x]]])
        check(deck.valid == (x == ceiling),"RMS bounded by peak with rounding tolerance")
    }
    let folder = try Tape.save(snapshot(trace),files:files,inside:library,progress:progress())
    defer { try? fm.removeItem(at:folder) }
    let file = folder.appendingPathComponent("Tape.json")
    var manifest = try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as! [String:Any]
    var fields = manifest["settings"] as! [String:Any]
    let original = fields["audio"] as! [String:Any]
    let decks = original["decks"] as! [[String:Any]]
    func reject(_ audio: Any) throws {
        fields["audio"] = audio
        manifest["settings"] = fields
        try JSONSerialization.data(withJSONObject:manifest).write(to:file)
        expectRefusal("malformed audio \\(audio)") { _ = try Tape.reopen(folder,progress:progress()) }
    }
    try reject(NSNull())
    try reject(["decks":decks])
    try reject(["decks":decks,"driftUs":[],"envelope":[0]])
    for bad in [[],[NSNull(),NSNull()],[decks[0]],decks + [decks[1]]] as [Any] {
        try reject(["decks":bad,"driftUs":[]])
    }
    try reject(["decks":[decks[0],NSNull()],"driftUs":[0,2]])
    for bad in [NSNull(),[0],[NSNull(),0],[1,2],[NSNull(),-1,0],[0,2,3,4],
                [0,-2000001],[0,2000001],[0,true],[0,0.1]] as [Any] {
        try reject(["decks":decks,"driftUs":bad])
    }
    for (key,value) in [("samples",[0]),("sampleRate",7999),("sampleRate",192001),("sampleRate",44100.5),
                        ("frames",0),("frames",9_007_199_254_740_992),("binFrames",0),("binFrames",true),
                        ("channels",[]),("channels",[[[0,0,0]]]),("channels",Array(repeating:mono.channels[0],count:3))]
                       as [(String,Any)] {
        var deck = decks[0]
        deck[key] = value
        try reject(["decks":[deck,NSNull()],"driftUs":[]])
    }
    for bad in [[0,0],[0,1,0,0],[-17,1,0],[1,0,0],[0,17,0],[0,1,-1],[0,1,17],[0,true,1],
                [0,0,0.000000002],[-0.1,0.2,0.3]] as [Any] {
        var deck = decks[0]
        deck["channels"] = [[[0,0,0],bad]]
        try reject(["decks":[deck,NSNull()],"driftUs":[]])
    }
    print("PASS audio-only evidence, one or both decks, bin and RMS bounds, drift baseline and gaps, malformed audio and full trace (\(encoded.count) bytes)")
}

func testSelections(_ files: [String:Pick], _ scored: Tape.Settings) throws {
    let first = Tape.Selection.Quality(row:0,metric:"neg")
    let last = Tape.Selection.Quality(row:46,metric:"integer_motion3")
    var preview = trial()
    preview.experiment = nil
    preview.selection = .init(previewPair:2,quality:nil)
    var graph = scored
    graph.selection = .init(previewPair:nil,quality:last)
    var both = preview
    both.vmaf = scored.vmaf
    both.vmaf_graph = scored.vmaf_graph
    both.selection = .init(previewPair:0,quality:last)

    for snapshot in [preview,graph,both] {
        let incoming = try JSONDecoder().decode(Tape.Settings.self,from:JSONEncoder().encode(snapshot))
        let folder = try Tape.save(incoming,files:files,inside:library,progress:progress())
        defer { try? fm.removeItem(at:folder) }
        let opened = try Tape.reopen(folder,progress:progress())
        let transfer = try JSONEncoder().encode(opened.transfer)
        let sent = try JSONDecoder().decode(Tape.Manifest.self,from:transfer)
        check(sent.settings.selection == snapshot.selection, "selection from snapshot through Mac transfer")
        if snapshot.selection != both.selection { continue }

        let file = folder.appendingPathComponent("Tape.json")
        var manifest = try JSONSerialization.jsonObject(with:transfer) as! [String:Any]
        var values = manifest["settings"] as! [String:Any]
        let bad: [Any] = [
            NSNull(), [], [:], ["previewPair":0,"extra":1],
            ["previewPair":NSNull(),"quality":["row":0,"metric":"neg"]], ["previewPair":0,"quality":NSNull()],
            ["previewPair":-1], ["previewPair":3], ["previewPair":true], ["previewPair":1.5], ["previewPair":"1"],
            ["quality":["row":1]], ["quality":["metric":"neg"]], ["quality":["row":0,"metric":"neg","extra":0]],
            ["quality":["row":-1,"metric":"neg"]], ["quality":["row":47,"metric":"neg"]],
            ["quality":["row":false,"metric":"neg"]], ["quality":["row":0.5,"metric":"neg"]],
            ["quality":["row":NSNull(),"metric":"neg"]], ["quality":["row":0,"metric":NSNull()]],
            ["quality":["row":0,"metric":1]], ["quality":["row":0,"metric":"integer_aim"]]
        ]
        for value in bad {
            values["selection"] = value
            manifest["settings"] = values
            try JSONSerialization.data(withJSONObject:manifest).write(to:file)
            expectRefusal("invalid selection \(value)") { _ = try Tape.reopen(folder,progress:progress()) }
        }

        // The same recordings can have several reviews. Open the newer one
        // first, then the older one, each bound to its own exact manifest.
        var decks = manifest["decks"] as! [[String:Any]]
        decks[0]["label"] = "master.mp4"
        decks[1]["label"] = "VB01.mov"
        manifest["decks"] = decks
        let ids = ["a","b"].map { String(repeating:$0,count:64) }
        let history = ids.map { ["review_id":$0,"variant":"VB01","parent":ids[0],"pairs":3] as [String:Any] }
        let positions = [Tape.Selection(previewPair:2,quality:first), both.selection!]
        for i in [1,0] {
            manifest["review_id"] = ids[i]
            values["selection"] = try JSONSerialization.jsonObject(with:JSONEncoder().encode(positions[i]))
            values["readings"] = [[i,0],[1,2],[3,4]]
            values["ratings"] = [["type":"detail","score":4+i,"pair":i+1]]
            let audio = Tape.Audio(decks:[mono,stereo],driftUs:[0,nil,i+1])
            values["audio"] = try JSONSerialization.jsonObject(with:JSONEncoder().encode(audio))
            manifest["settings"] = values
            let data = try JSONSerialization.data(withJSONObject:manifest)
            try data.write(to:file)
            let receipt: [String:Any] = [
                "schema":"ensomnia.review.v2","variant":"VB01","tape_id":ids[1],
                "tape_sha256":SHA256.hash(data:data).map { String(format:"%02x",$0) }.joined(),
                "selected_review_id":ids[i],"tracks":[["id":"VB01","sha256":decks[1]["sha256"]!,
                    "bytes":decks[1]["bytes"]!]],"history":history
            ]
            try JSONSerialization.data(withJSONObject:receipt).write(to:folder.appendingPathComponent("Review.json"))
            let review = try Tape.reopen(folder,progress:progress()).transfer
            check(review.reviewSelection?.number == i+1 && review.reviewSelection?.count == 2 &&
                  review.settings.selection == positions[i] && review.settings.readings?.first == [Double(i),0] &&
                  review.settings.ratings == [.init(type:.detail,score:4+i,pair:i+1)] && review.settings.audio == audio,
                  "selection, readings, ratings and audio belong to the selected revision")
            var altered = values
            altered.removeValue(forKey:"audio")
            manifest["settings"] = altered
            try JSONSerialization.data(withJSONObject:manifest).write(to:file)
            expectRefusal("audio removed after review") { _ = try Tape.reopen(folder,progress:progress()) }
            values["selection"] = ["previewPair":1]
            manifest["settings"] = values
            try JSONSerialization.data(withJSONObject:manifest).write(to:file)
            expectRefusal("selection changed after review") { _ = try Tape.reopen(folder,progress:progress()) }
        }
    }
    var unmeasured = Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil)
    unmeasured.selection = preview.selection
    preview.selection = graph.selection
    graph.selection = both.selection
    both.vmaf_graph = nil
    for invalid in [unmeasured,preview,graph,both] {
        expectRefusal("missing measurement for selection") {
            _ = try Tape.save(invalid,files:files,inside:library,progress:progress())
        }
    }
    // A track's own preview cannot satisfy a top-level selection.
    let recipe = try JSONDecoder().decode(Tape.Recipe.self,from:Data("""
        {"schema":"videobench.sweep.v1","seconds":"end","variants":[
         {"preset":"fast","crf":22},{"preset":"fast","crf":28}]}
        """.utf8))
    let hashes = scored.vmaf!.source_sha256
    let track = Tape.Run.Track(width:640,height:360,frames:47,codec:"h264",sha256:hashes[1],
                               elapsedMs:nil,preview:preview.preview)
    var multi = Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil,
        run:.init(version:"0.7.0",ffmpegVersion:"8",sourceSHA256:hashes[0],recipe:recipe,active:0,tracks:[track,track]))
    check(multi.valid, "valid multi-encode fixture")
    multi.selection = .init(previewPair:0,quality:nil)
    check(!multi.valid, "multi-encode track preview cannot supply a selection")
    multi.selection = nil
    multi.readings = [[0,0],[0,0],[0,0]]
    check(!multi.valid, "multi-encode readings belong to individual tracks")
    multi.readings = nil
    multi.ratings = [.init(type:.motion,score:4,pair:1)]
    check(!multi.valid, "multi-encode track preview cannot supply a rating")
    print("PASS independent selections, revision restore, malformed cursors, missing measurements and multi-encode tapes")
}

func testGraph(_ files: [String:Pick], _ score: Tape.Settings) throws {
    let base = ["neg","v1","legacy","psnr_y","psnr_cb","psnr_cr","float_ssim",
                "cambi_full_reference","cambi_source","cambi"]
    let columns = base + ["integer_adm2","integer_motion3"]
    var rows = [[Double]]()
    for i in 0..<47 {
        // A has an unpaired picture. The preview has different sample IDs.
        let ids = [Double(i < 8 ? i : i + 1),Double(i),Double(i == 0 ? 64 : 0)]
        rows.append(ids + [84,87,85,36,37,38,0.98,1.2,0.1,1.3,0.9,2.25])
    }
    rows[0][3] = 83.98 // The NEG mean rounds up to 84,000 thousandths.
    let graph = Tape.VMAFGraph(schema:"videobench.vmaf-graph.v1", columns:columns, rows:rows)
    var scored = score
    scored.vmaf_graph = graph
    try testSelections(files,scored)
    let data = try JSONEncoder().encode(scored)
    let incoming = try JSONDecoder().decode(Tape.Settings.self,from:data)
    let folder = try Tape.save(incoming,files:files,inside:library,progress:progress())
    let tape = try Tape.reopen(folder,progress:progress())
    let transfer = try JSONEncoder().encode(tape.transfer)
    let sent = try JSONDecoder().decode(Tape.Manifest.self,from:transfer)
    check(sent.settings.vmaf_graph == graph && sent.settings.vmaf == score.vmaf &&
          sent.settings.preview == nil, "Mac bridge returns the graph with the original score")
    var preview = settings
    preview.vmaf = scored.vmaf
    preview.vmaf_graph = graph
    preview.delivery = delivery
    let combined = try Tape.save(preview,files:files,inside:library,progress:progress())
    let report = try Tape.reopen(combined,progress:progress()).manifest.settings
    check(report.vmaf_graph == graph && report.preview?.pairs == settings.preview?.pairs &&
          report.delivery == delivery, "graph independent of preview samples and delivery draft")
    try fm.removeItem(at:combined)

    var broken = scored
    broken.vmaf = nil
    expectRefusal("save graph without summary") {
        _ = try Tape.save(broken,files:files,inside:library,progress:progress())
    }
    func valid(_ names: [String], _ values: [[Double]]) -> Bool {
        var candidate = score
        candidate.vmaf_graph = .init(schema:graph.schema,columns:names,rows:values)
        return candidate.valid
    }
    check(valid(base,rows.map { Array($0.dropLast(2)) }), "required metrics alone")
    check(!valid(base + ["integer_motion3","integer_adm2"],rows) &&
          !valid(base + ["integer_aim","integer_aim"],rows) &&
          !valid(base + ["integer_aim","extra"],rows), "feature order, repeats and unknown names")
    var wrong = columns
    wrong.swapAt(0,1)
    check(!valid(wrong,rows) && !valid(columns,Array(rows.dropLast())), "column order and scored count")
    for (column,value) in [(0,0.0),(1,0.0),(0,48.0),(1,47.0),(0,1.5),(1,1.5),
                           (2,-1.0),(2,65.0),(2,0.5),(3,101.0),(4,-1.0),(5,86.0),
                           (6,10001.0),(7,-10001.0),(8,Double.infinity),(9,Double.nan)] {
        var altered = rows
        altered[1][column] = value
        check(!valid(columns,altered), "invalid graph value in column \(column)")
    }
    let file = folder.appendingPathComponent("Tape.json")
    var manifest = try JSONSerialization.jsonObject(with:transfer) as! [String:Any]
    var snapshot = manifest["settings"] as! [String:Any]
    let original = snapshot["vmaf_graph"] as! [String:Any]
    func refuseGraph(_ value: Any) throws {
        snapshot["vmaf_graph"] = value
        manifest["settings"] = snapshot
        try JSONSerialization.data(withJSONObject:manifest).write(to:file)
        expectRefusal("malformed graph on disk") { _ = try Tape.reopen(folder,progress:progress()) }
    }
    try refuseGraph(NSNull())
    for (key,value) in [("schema","unknown"), ("extra",true),
                         ("rows",Array(rows.dropLast()) + [[1.0]])] as [(String,Any)] {
        var altered = original
        altered[key] = value
        try refuseGraph(altered)
    }
    snapshot.removeValue(forKey:"vmaf")
    try refuseGraph(original)
    try fm.removeItem(at:folder)
    print("PASS saved VMAF graph, Mac transfer, independent preview and malformed graph checks")
}

func testScore(_ files: [String:Pick], _ hashes: [String]) throws {
    var only = Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil)
    only.vmaf = Tape.VMAF(schema:"videobench.vmaf.v1", scope:"full-files",
        engine:"videobench-mac-vmaf/2",version:"3.2.1",player:"0.7.0",
        source_sha256:hashes,
        models:["neg":"vmaf_v0.6.1neg","v1":"vmaf_v1.0.16_3d0h","legacy":"vmaf_v0.6.1"],
        mean_milli:["neg":84000,"v1":87000,"legacy":85000],counts:[48,47],scored:47,
        target:[640,360],signal:"bt709",assumed709:[false,false],kernel:"bicubic",format:"yuv420p")
    let saved = try Tape.save(only,files:files,inside:library,progress:progress())
    let reopened = try Tape.reopen(saved,progress:progress()).manifest.settings
    check(reopened.preview == nil && reopened.vmaf == only.vmaf, "VMAF without a preview")
    var raw = try JSONSerialization.jsonObject(with:JSONEncoder().encode(only)) as! [String:Any]
    raw["preview"] = NSNull()
    let decoded = try JSONDecoder().decode(Tape.Settings.self,from:JSONSerialization.data(withJSONObject:raw))
    check(decoded.valid && decoded.preview == nil && decoded.vmaf == only.vmaf, "explicit null preview")
    var combined = settings
    combined.vmaf = only.vmaf
    let both = try Tape.save(combined,files:files,inside:library,progress:progress())
    let report = try Tape.reopen(both,progress:progress()).manifest.settings
    check(report.preview?.pairs == settings.preview?.pairs && report.vmaf == only.vmaf, "VMAF and preview")
    expectRefusal("changed deck order") {
        _ = try Tape.save(only,files:["a":files["b"]!, "b":files["a"]!],inside:library,progress:progress())
    }
    try testGraph(files,only)
    only.experiment = trial().experiment
    check(!only.valid,"no experiment without a preview")
    try fm.removeItem(at:saved)
    try fm.removeItem(at:both)
    print("PASS verified VMAF alone and with a preview, missing or null preview, reversed sources refused")
}

func save() throws {
    try fm.createDirectory(at: library, withIntermediateDirectories: false)
    try bytes.write(to:a, options: .withoutOverwriting)
    try other.write(to:b, options: .withoutOverwriting)
    let sources = ["a": Pick(a)!, "b": Pick(b)!]
    let p = progress()
    let tape = try Tape.save(settings, files: sources, inside: library, progress: p)
    check(p.completedUnitCount == bytes.count + other.count, "all bytes")
    let before = try names(library)
    check(before == [tape.lastPathComponent], "one tape")
    let cancelled = progress()
    cancelled.cancel()
    expectRefusal("cancel") { _ = try Tape.save(settings, files:sources, inside:library, progress:cancelled) }
    expectRefusal("capacity") { _ = try Tape.save(settings, files:sources, inside:library, progress:progress(), available:1) }
    let midCopy = progress()
    let observer = midCopy.observe(\.completedUnitCount, options: [.new]) { p, _ in
        if p.completedUnitCount > 0 { p.cancel() }
    }
    expectRefusal("cancel during write") {
        _ = try Tape.save(settings,files:sources,inside:library,progress:midCopy)
    }
    observer.invalidate()
    check(midCopy.isCancelled && midCopy.completedUnitCount < bytes.count, "cancelled after first chunk")
    let wrong = Tape.Settings(sides:["a","b"], startMs:[0,-1], lengthMs:nil, preview:nil)
    expectRefusal("invalid cue") { _ = try Tape.save(wrong, files:sources, inside:library, progress:progress()) }
    // Make B stale. This fails after the first file has already been staged.
    try Data(repeating: 79, count: other.count).write(to:b, options:.atomic)
    expectRefusal("replacement") { _ = try Tape.save(settings, files:sources, inside:library, progress:progress()) }
    check(try names(library) == before, "failed writes left no stage or replacement")
    try fm.removeItem(at:a)
    try fm.removeItem(at:b)
    print("PASS two-deck save, capacity, cancellation, bad cue, changed B, rollback")
}
func reopen() throws {
    let children = try names(library)
    check(children.count == 1, "one saved tape")
    let tape = library.appendingPathComponent(children[0])
    let restored = try Tape.reopen(tape, progress:progress())
    check(restored.picks.map(\.label) == ["Original.mp4","Second.mov"], "labels")
    let saved = restored.manifest.settings
    check(saved.experiment == nil && saved.delivery == nil && saved.selection == nil &&
          saved.readings == nil && saved.ratings == nil && saved.audio == nil, "legacy tape")
    check(saved.startMs == [500,750] && saved.lengthMs == 1250, "time range")
    check(saved.preview?.skipped == [false,true] && saved.preview?.partial == [false,true] &&
          saved.preview?.pairs == [[0,0]] && saved.preview?.timesUs[0] == [500000,600000], "preview")
    let left = restored.picks[0].url, right = restored.picks[1].url
    check(try Data(contentsOf:left) == bytes, "A")
    check(try Data(contentsOf:right) == other, "B")
    let meta = tape.appendingPathComponent("Tape.json")
    let data = try Data(contentsOf:meta)
    let json = String(decoding:data,as:UTF8.self)
    check(["experiment","selection","readings","ratings","audio"].allSatisfy { !json.contains($0) }, "legacy JSON unchanged")
    let picks = ["a":restored.picks[0], "b":restored.picks[1]]
    try testDelivery(restored.picks[0])
    try testTrial(picks)
    try testPairEvidence(picks)
    try testAudio(picks)
    try testScore(picks, restored.manifest.decks.map(\.sha256))
    check(!String(decoding:data,as:UTF8.self).contains(root.path), "no paths")
    func refuse(_ why: String) {
        expectRefusal(why) { _ = try Tape.reopen(tape, progress:progress()) }
    }
    try Data(repeating: 90, count: other.count).write(to:right, options:.atomic)
    refuse("equal size change")
    try fm.removeItem(at:right)
    refuse("missing B")
    try other.write(to:b)
    try fm.createSymbolicLink(at:right,withDestinationURL:b)
    refuse("symbolic link")
    try fm.removeItem(at:right)
    try fm.linkItem(at:b,to:right)
    refuse("linked file")
    try fm.removeItem(at:right)
    try other.write(to:right)
    try Data(repeating: 1, count:Tape.manifestLimit+1).write(to:meta)
    refuse("oversize manifest")
    try Data("{}".utf8).write(to:meta)
    refuse("invalid manifest")
    try data.write(to:meta)
    _ = try Tape.reopen(tape, progress:progress())
    let solo = Tape.Settings(sides:["b"],startMs:[0,1000],lengthMs:nil,preview:nil)
    let second = try Tape.save(solo, files:["b":Pick(b)!],inside:library,progress:progress())
    check(try Tape.reopen(second,progress:progress()).picks.count == 1, "single B")
    try fm.removeItem(at:second)
    try fm.removeItem(at:tape)
    check(try names(library).isEmpty, "removed")
    check(try Data(contentsOf:b) == other, "independent media")
    print("PASS separate process, source removal, cues, preview warnings, digest, link guards, invalid manifests, single B and delete")
}
do {
    if args[1] == "save" { try save() }
    else if args[1] == "reopen" { try reopen() }
    else { exit(2) }
} catch { print("FAIL",error); exit(1) }
