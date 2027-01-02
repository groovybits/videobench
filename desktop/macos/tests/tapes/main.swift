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
let recentData = root.appendingPathComponent("recent.plist")
let bytes = Data(repeating: 19, count: 1081344)
let other = Data(repeating: 81, count: 31789)
let settings = Tape.Settings(sides: ["a","b"], startMs: [500,750], lengthMs: 1250, preview:
    .init(timesUs: [[500000,600000],[750000]], pairs: [[0,0]], skipped: [false,true],
          partial: [false,true], truncated: [true,true], seek: false))

let delivery = Tape.Delivery(version:1, preset:12, values:[
    "container":"ts", "codec":"mpeg2", "pixel":"yuv420p", "size":"704x576", "fps":"30000/1001",
    "scan":"tff", "mode":"vbr", "bitrate":"6000", "service":"1", "videoPid":"256", "audioPid":"257",
    "transportId":"6", "networkId":"81", "tableVersion":"15", "pmtPid":"222",
    "pcrPeriod":"20", "patPeriod":"90", "sdtPeriod":"480",
    "muxrate":"0", "audio":"mp2", "audioRate":"192", "audioHz":"48000", "channels":"2",
    "videoIndex":"0", "audioIndex":"0", "gop":"12", "bframes":"2", "maxrate":"0", "bufsize":"0",
    "scaler":"lanczos", "range":"limited", "color":"bt601-pal", "cropTop":"0", "cropBottom":"0",
    "cropLeft":"0", "cropRight":"0", "trimStart":"1.125", "trimLength":"0"
])

func testDelivery(_ master: Pick) throws {
    let forced = delivery.values.merging(["keyPlacement":"force"]) { _, new in new }
    check(Tape.Delivery(version:1, preset:12, values:forced).valid, "MPEG-2 TS key placement")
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
    for preset in 13...15 {
        check(Tape.Delivery(version:1, preset:preset, values:delivery.values).valid, "appended delivery preset")
    }
    for (key,value) in [("version",2),("preset",-1),("preset",16),("preset",0.5),
                        ("command","ffmpeg"),("values",[:])] as [(String,Any)] {
        var changed = draft
        changed[key] = value
        try refuse(changed)
    }
    for (key,value) in [("width","704"),("command","ffmpeg"),("codec","text"),("fps","./path"),
                        ("size","custom"),("size","704x576\n"),("trimStart","1.0001"),
                        ("bitrate",6000),("gop","-1"),("keyPlacement","-invalid"),("videoPid","8192"),("pmtPid","31"),
                        ("tableVersion","32"),("networkId","0"),("transportId","65536"),
                        ("pcrPeriod","1001"),("patPeriod","10001"),("sdtPeriod","-1")] as [(String,Any)] {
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

// Matches trial(): four samples on A and three on B, only three pairs.
func picture(_ side: Int, _ metric: Tape.Picture.Metric) -> Tape.Picture {
    let first: [Int?] = [nil,nil,0,0,100_000,0,0]
    return .init(side:side,metric:metric,decks:[
        [first,[64,0,255_000,255_000,0,500_000,0],[nil,nil,1,2,3,0,1],[nil,64,1,2,3,1,0]],
        [first,[0,nil,1,2,3,1_000_000,0],[nil,nil,1,2,3,0,2]]
    ])
}

func testPicture(_ files: [String:Pick]) throws {
    var snapshot = trial()
    snapshot.experiment = nil
    let metrics: [Tape.Picture.Metric] = [.bits,.peak,.luma,.contrast,.black,.still]
    for (index,metric) in metrics.enumerated() {
        snapshot.picture = picture(index % 2,metric)
        let incoming = try JSONDecoder().decode(Tape.Settings.self,from:JSONEncoder().encode(snapshot))
        let folder = try Tape.save(incoming,files:files,inside:library,progress:progress())
        defer { try? fm.removeItem(at:folder) }
        let opened = try Tape.reopen(folder,progress:progress())
        let data = try JSONEncoder().encode(opened.transfer)
        let sent = try JSONDecoder().decode(Tape.Manifest.self,from:data).settings
        check(sent.picture == snapshot.picture && sent.audio == nil && sent.readings == nil,
              "picture alone through Mac snapshot, disk and transfer")
    }
    for var base in [trial(sides:["b"]),trial(pairs:[]),Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil)] {
        base.experiment = nil
        base.picture = snapshot.picture
        check(!base.valid, "picture needs both decks and at least one pair")
    }
    var single = trial(pairs:[[2,1]],skipped:true,partial:true)
    single.experiment = nil
    single.picture = snapshot.picture
    check(single.valid, "one matching pair is enough to retain both decks' samples")

    // Give every sample after the first a 16-digit time and still duration.
    let last = 9_007_199_254_740_991
    let times = [0] + Array((last - 16_000 + 2)...last)
    let rows: [[Int?]] = times.map { [nil,nil,255_000,255_000,100_000,$0,0] }
    var full = trial(times:[times,times],pairs:times.indices.map { [$0,$0] })
    full.experiment = nil
    full.picture = .init(side:0,metric:.still,decks:[rows,rows])
    let large = try Tape.save(full,files:files,inside:library,progress:progress())
    defer { try? fm.removeItem(at:large) }
    let restored = try Tape.reopen(large,progress:progress()).transfer
    let size = try JSONEncoder().encode(restored).count
    check(size <= Tape.manifestLimit && restored.settings.picture == full.picture,
          "16,000 samples on each deck fit the manifest and restore exactly")

    let folder = try Tape.save(snapshot,files:files,inside:library,progress:progress())
    defer { try? fm.removeItem(at:folder) }
    let file = folder.appendingPathComponent("Tape.json")
    var manifest = try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as! [String:Any]
    var fields = manifest["settings"] as! [String:Any]
    let original = fields["picture"] as! [String:Any]
    let decks = original["decks"] as! [[[Any]]]
    func reject(_ value: Any) throws {
        fields["picture"] = value
        manifest["settings"] = fields
        try JSONSerialization.data(withJSONObject:manifest).write(to:file)
        expectRefusal("malformed picture \(value)") { _ = try Tape.reopen(folder,progress:progress()) }
    }
    try reject(NSNull())
    try reject(["side":0,"decks":decks])
    for (key,value) in [("extra",0),("side",-1),("side",2),("side",true),("side",0.5),("metric","motion"),
                        ("metric",0),("decks",[decks[0]]),("decks",decks + [decks[1]]),
                        ("decks",[decks[1],decks[0]])] as [(String,Any)] {
        var bad = original
        bad[key] = value
        try reject(bad)
    }
    func rejectRow(_ side: Int, _ index: Int, _ row: [Any]) throws {
        var changed = decks
        changed[side][index] = row
        try reject(["side":0,"metric":"bits","decks":changed])
    }
    try rejectRow(0,1,Array(decks[0][1].dropLast()))
    try rejectRow(0,1,decks[0][1] + [0])
    for (column,value) in [(0,-1),(0,65),(1,-1),(1,65),(2,-1),(2,255001),(3,-1),(3,255001),
                           (4,-1),(4,100001),(5,-1),(5,500001),(6,-1),(6,3),(0,true),(1,"0"),
                           (2,0.5),(2,NSNull()),(3,NSNull()),(4,NSNull()),(5,NSNull()),(6,NSNull())] as [(Int,Any)] {
        var row = decks[0][1]
        row[column] = value
        try rejectRow(0,1,row)
    }
    // The B clock starts at 250000, so its second sample has only 1 s of history.
    try rejectRow(1,1,[0,1,2,3,4,1_000_001,0])
    try rejectRow(1,0,[NSNull(),NSNull(),1,2,3,0,1])
    for (side,index) in [(0,0),(0,2),(1,2)] {
        for column in [0,1,5] {
            var row = decks[side][index]
            row[column] = 1
            try rejectRow(side,index,row)
        }
    }
    fields["extra"] = 0
    try reject(original)
    print("PASS picture-only graph, six metrics, unpaired samples, gaps, timing, malformed records and 32,000 samples (\(size) bytes)")
}

func packetGraph(_ program: Int, _ pid: Int, _ clock: Bool, audioPID: Int? = nil) -> Tape.PacketGraph {
    // Two complete packets, with a 187-byte prefix and a one-byte tail.
    var bins = Array(repeating:0,count:96), video = bins, errors = bins, audio = bins
    var spacing = Array<Double?>(repeating:nil,count:96)
    bins[0] = 1
    bins[48] = 1
    video[0] = 1
    audio[48] = 1
    errors[48] = 188
    if clock { spacing[audioPID == nil ? 0 : 48] = 0.125 }
    return .init(scope:"original",program:program,pid:pid,pcrPid:clock ? (audioPID ?? pid) : nil,audioPID:audioPID,
                 programs:2,sourceBytes:564,leadingBytes:187,packets:2,
                 bins:bins,video:video,errors:errors,audio:audioPID == nil ? nil : audio,pcrMs:spacing)
}

func testPacketAudio(_ source: Pick, _ first: URL, _ second: URL) throws {
    // Same recording, program and video PID. Only the selected audio differs.
    func copy(_ url: URL, _ audioPID: Int?, videoOnly: Bool = false) -> Pick {
        let suffix = videoOnly ? " · video only" : ""
        return Pick(url,label:"Original (TS copy 1 · P101\(suffix)).mp4",
                    recording:.init(source,program:101,pid:257,audioPID:audioPID,leadingBytes:187))!
    }
    let left = packetGraph(101,257,true,audioPID:16)
    let right = packetGraph(101,257,false,audioPID:8190)
    let pair = Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil,packets:["a":left,"b":right])
    let a = copy(first,16), b = copy(second,8190)
    for invalid in [copy(first,8190),copy(first,nil),copy(first,16,videoOnly:true)] {
        expectRefusal("audio must match the selected recording and label") {
            _ = try Tape.save(pair,files:["a":invalid,"b":b],inside:library,progress:progress())
        }
    }
    var missing = pair
    missing.packets?["a"] = packetGraph(101,257,true)
    expectRefusal("cannot drop selected audio from the graph") {
        _ = try Tape.save(missing,files:["a":a,"b":b],inside:library,progress:progress())
    }
    let folder = try Tape.save(pair,files:["a":a,"b":b],inside:library,progress:progress())
    defer { try? fm.removeItem(at:folder) }
    let opened = try Tape.reopen(folder,progress:progress())
    let sent = try JSONDecoder().decode(Tape.Manifest.self,from:JSONEncoder().encode(opened.transfer))
    check(sent.settings.packets == pair.packets, "distinct audio PIDs and audio PCR survive transfer")
    print("PASS original TS audio PID grants, distinct selections and audio PCR round trip")
}

func testPackets(_ files: [String:Pick]) throws {
    let stream = root.appendingPathComponent("Original.ts")
    let copy = root.appendingPathComponent("Program B.mp4")
    try Data(repeating:71,count:564).write(to:stream)
    try other.write(to:copy)
    defer { try? fm.removeItem(at:stream); try? fm.removeItem(at:copy) }
    let source = Pick(stream)!
    try testPacketAudio(source,files["a"]!.url,copy)
    let left = packetGraph(101,257,true), right = packetGraph(202,513,false)
    let label = "Original (TS copy 1 · P101).mp4"
    func remux(_ origin: Pick, _ program: Int, _ pid: Int, _ head: Int, _ name: String = label) -> Pick {
        Pick(files["a"]!.url,label:name,recording:.init(origin,program:program,pid:pid,leadingBytes:head))!
    }
    let a = remux(source,101,257,187)
    let b = Pick(copy,label:"Other (TS copy 2 · P202 · video only).mp4",
                 recording:.init(source,program:202,pid:513,leadingBytes:187))!
    let solo = Tape.Settings(sides:["a"],startMs:[0,0],lengthMs:nil,preview:nil,packets:["a":left])
    let both = Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil,packets:["a":left,"b":right])
    var absent = solo
    absent.packets = ["b":right]
    check(!absent.valid, "graph must refer to an active deck")
    var mixed = trial()
    mixed.picture = picture(0,.contrast)
    mixed.packets = ["a":left]
    for (snapshot,picks) in [(solo,["a":a]),(mixed,["a":a,"b":files["b"]!])] {
        let incoming = try JSONDecoder().decode(Tape.Settings.self,from:JSONEncoder().encode(snapshot))
        let folder = try Tape.save(incoming,files:picks,inside:library,progress:progress())
        defer { try? fm.removeItem(at:folder) }
        let sent = try Tape.reopen(folder,progress:progress()).transfer.settings
        check(sent.packets == snapshot.packets && sent.picture == snapshot.picture, "single and mixed packet evidence")
    }
    func refuseSave(_ candidate: Pick) {
        expectRefusal("wrong recording grant or remux") {
            _ = try Tape.save(solo,files:["a":candidate],inside:library,progress:progress())
        }
    }
    for invalid in [remux(source,102,257,187),remux(source,101,258,187),remux(source,101,257,0),
                    remux(files["b"]!,101,257,187),remux(source,101,257,187,"X (TS preview).mp4"),
                    remux(source,101,257,187,"master.mp4"),remux(source,101,257,187,"X (TS copy 1 · P102).mp4"),
                    Pick(files["b"]!.url,label:label,recording:a.recording)!] { refuseSave(invalid) }

    let folder = try Tape.save(both,files:["a":a,"b":b],inside:library,progress:progress())
    defer { try? fm.removeItem(at:folder) }
    try fm.removeItem(at:stream)
    refuseSave(a)
    let opened = try Tape.reopen(folder,progress:progress())
    refuseSave(opened.picks[0])
    let transfer = try JSONEncoder().encode(opened.transfer)
    let sent = try JSONDecoder().decode(Tape.Manifest.self,from:transfer)
    check(sent.settings.packets == both.packets && opened.picks.allSatisfy { $0.recording == nil },
          "transfer includes original packet evidence, explicit null PCR PID and no live grants")
    let file = folder.appendingPathComponent("Tape.json")
    var manifest = try JSONSerialization.jsonObject(with:transfer) as! [String:Any]
    let fields = manifest["settings"] as! [String:Any]
    let original = (fields["packets"] as! [String:[String:Any]])["a"]!
    func reject(_ packets: Any) throws {
        var changed = fields
        changed["packets"] = packets
        manifest["settings"] = changed
        try JSONSerialization.data(withJSONObject:manifest).write(to:file)
        expectRefusal("malformed packet graph") { _ = try Tape.reopen(folder,progress:progress()) }
    }
    for value in [NSNull(),[:],["c":original],["a":NSNull()],["a":original,"b":original]] as [Any] {
        try reject(value)
    }
    for key in original.keys {
        var changed = original
        changed.removeValue(forKey:key)
        try reject(["a":changed])
    }
    let empty = Array(repeating:0,count:96)
    check(original["audioPID"] == nil && original["audio"] == nil, "legacy graph omits both audio fields")
    var audio = empty
    audio[48] = 1
    var withAudio = original
    withAudio["audioPID"] = 258
    withAudio["audio"] = audio
    for key in ["audioPID","audio"] {
        var changed = withAudio
        changed.removeValue(forKey:key)
        try reject(["a":changed])
    }
    for (key,value) in [("audioPID",NSNull()),("audioPID",15),("audioPID",8191),("audioPID",257),
                        ("audioPID",258.5),("audio",NSNull()),("audio",empty),("audio",audio + [0]),
                        ("audio",Array(audio.dropLast())),("pcrPid",258),("extra",0)] as [(String,Any)] {
        var changed = withAudio
        changed[key] = value
        try reject(["a":changed])
    }
    for value in [-1,1,Int.max,0.5,true,NSNull()] as [Any] {
        var changed = withAudio, row = audio as [Any]
        row[0] = value
        changed["audio"] = row
        try reject(["a":changed])
    }
    var videoOnly = (fields["packets"] as! [String:[String:Any]])["b"]!
    videoOnly["audioPID"] = 514
    videoOnly["audio"] = audio
    try reject(["b":videoOnly])
    for (key,value) in [("extra",0),("scope","copy"),("program",0),("program",65536),("pid",15),("pid",8191),
                        ("pcrPid",15),("pcrPid",8191),("pcrPid",NSNull()),("programs",0),("programs",65536),
                        ("sourceBytes",187),("sourceBytes",256*1024*1024+1),("leadingBytes",-1),("leadingBytes",188),
                        ("leadingBytes",true),("packets",3),("bins",empty),("video",empty),("errors",[]),("pcrMs",[])]
                       as [(String,Any)] {
        var changed = original
        changed[key] = value
        try reject(["a":changed])
    }
    for (key,index,value) in [("bins",0,2),("video",0,2),("video",0,0.5),("errors",48,189),("errors",1,1),
                              ("pcrMs",0,-1),("pcrMs",0,Double(1 << 33)/90),("pcrMs",1,0),("pcrMs",48,1)]
                             as [(String,Int,Any)] {
        var changed = original, row = original[key] as! [Any]
        row[index] = value
        changed[key] = row
        try reject(["a":changed])
    }
    // The CLI relabels decks. Only a verified selected revision can do so.
    manifest["settings"] = fields
    var decks = manifest["decks"] as! [[String:Any]]
    decks[0]["label"] = "master.mp4"
    decks[1]["label"] = "VB01.mp4"
    manifest["decks"] = decks
    try JSONSerialization.data(withJSONObject:manifest).write(to:file)
    expectRefusal("canonical labels without review") { _ = try Tape.reopen(folder,progress:progress()) }
    let id = String(repeating:"a",count:64)
    manifest["review_id"] = id
    let data = try JSONSerialization.data(withJSONObject:manifest)
    try data.write(to:file)
    expectRefusal("unverified review ID") { _ = try Tape.reopen(folder,progress:progress()) }
    let receipt: [String:Any] = [
        "schema":"ensomnia.review.v2","variant":"VB01","tape_id":id,"selected_review_id":id,
        "tape_sha256":SHA256.hash(data:data).map { String(format:"%02x",$0) }.joined(),
        "tracks":[["id":"VB01","sha256":decks[1]["sha256"]!,"bytes":decks[1]["bytes"]!]],
        "history":[["review_id":id,"variant":"VB01","parent":id,"pairs":0]]
    ]
    try JSONSerialization.data(withJSONObject:receipt).write(to:folder.appendingPathComponent("Review.json"))
    let review = try Tape.reopen(folder,progress:progress()).transfer
    check(review.reviewSelection?.number == 1 && review.settings.packets == both.packets, "verified packet-only review")
    try reject(["a":original])
    print("PASS original TS graphs, recording guards, bin and PCR limits, remux labels and verified packet-only review")
}

func testGapReviews(_ files: [String:Pick], _ scored: Tape.Settings) throws {
    let a = [0,10,20,30,40,50,60], b = [2,8,22,28,42,48,62]
    let matches = [[0,0],[3,3],[6,6]]
    let hints = Tape.Likely(reason:"similar-neighbors",starts:[1,4])
    func review(_ pairs: [[Int]], times: [[Int]]? = nil, sides: [String] = ["a","b"]) -> Tape.Settings {
        let preview = Tape.Preview(timesUs:times ?? [a,b],pairs:pairs,skipped:[false,false],
                                   partial:[false,false],truncated:[false,false],seek:false)
        return Tape.Settings(sides:sides,startMs:[0,0],lengthMs:nil,preview:preview)
    }
    // B leads, then A and B each have two unmatched samples. A ends
    // one sample later. Display steps can exceed either source index.
    var uneven = review([[0,1],[3,2],[4,5]])
    for step in -1...10 {
        uneven.selection = .init(previewPair:nil,gapStep:step,quality:nil)
        check(uneven.valid == [0,2,3,5,6,8,9].contains(step), "asymmetric gap step \(step)")
    }
    var allGap = review([],times:[a,[0]])
    allGap.selection = .init(previewPair:nil,gapStep:6,quality:nil)
    check(allGap.valid, "ordered preview with no confirmed pairs")
    var snapshot = review(matches)
    snapshot.likely = hints
    check(snapshot.valid, "hints without a selection or score")
    snapshot.selection = .init(previewPair:nil,gapStep:5,quality:.init(row:46,metric:"integer_motion3"))
    snapshot.vmaf = scored.vmaf
    snapshot.vmaf_graph = scored.vmaf_graph
    snapshot.readings = [[1,4],[3,7],[2,8]]
    let incoming = try JSONDecoder().decode(Tape.Settings.self,from:JSONEncoder().encode(snapshot))
    let folder = try Tape.save(incoming,files:files,inside:library,progress:progress())
    defer { try? fm.removeItem(at:folder) }
    let transfer = try JSONEncoder().encode(Tape.reopen(folder,progress:progress()).transfer)
    let sent = try JSONDecoder().decode(Tape.Manifest.self,from:transfer).settings
    check(sent.selection == snapshot.selection && sent.likely == hints && sent.preview?.pairs == matches &&
          sent.readings == snapshot.readings && sent.vmaf == scored.vmaf && sent.vmaf_graph == scored.vmaf_graph,
          "gap selection and unscored hints survive the Mac bridge independently of quality")
    for var invalid in [review([],times:[a,[]]),review([],times:[[0,0],b]),review([[1,1],[0,0]]),
                        review(matches,sides:["a"]),Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil)] {
        invalid.selection = .init(previewPair:nil,gapStep:1,quality:nil)
        check(!invalid.valid, "invalid preview for a gap")
        invalid.selection = nil
        invalid.likely = hints
        check(!invalid.valid, "invalid preview for hints")
    }
    // Check malformed hints without a selection, scores or observations
    // that could independently reject a broken preview.
    let base = try JSONSerialization.jsonObject(with:JSONEncoder().encode(review(matches))) as! [String:Any]
    func reject(_ fields: [String:Any]) throws {
        let data = try JSONSerialization.data(withJSONObject:base.merging(fields) { _, value in value })
        let decoded = try? JSONDecoder().decode(Tape.Settings.self,from:data)
        check(decoded?.valid != true, "invalid gap or likely evidence \(fields)")
    }
    for step: Any in [NSNull(),true,1.5,"1",0,-1,3,6,7] { try reject(["selection":["gapStep":step]]) }
    try reject(["selection":["previewPair":0,"gapStep":1]])
    try reject(["selection":["gapStep":1,"extra":false]])
    let reason = hints.reason
    let bad: [Any] = [NSNull(), [], [:], ["starts":[1]], ["reason":reason], ["reason":"other","starts":[1]],
                      ["reason":reason,"starts":[1],"confidence":1]]
    for value in bad { try reject(["likely":value]) }
    let starts: [Any] = [NSNull(),1,[],[false],[1.5],["1"],[-1],[0],[2],[3],[5],[7],[Int.max],[1,1],[4,1]]
    for value in starts { try reject(["likely":["reason":reason,"starts":value]]) }
    let likely: [String:Any] = ["reason":reason,"starts":[1]]
    var subset = review(matches)
    subset.likely = .init(reason:reason,starts:[4])
    check(subset.valid, "other two-frame gaps can remain unresolved")
    let changes: [(String,Any)] = [
        ("seek",true),("partial",[false,true]),("skipped",[true,false]),("truncated",[false,true]),
        ("timesUs",[a,Array(b.dropLast())]),("timesUs",[a,[0,10,20,30,40,50,63]]),
        ("timesUs",[a,[0,10,20,30,40,50,50]]),("pairs",[[0,0],[3,3],[6,5]]),
        ("pairs",[[0,0],[3,3],[2,2]]),("pairs",[[0,0],[1,1],[3,3]]),
        ("pairs",[[0,0],[4,4]]),("pairs",[[0,0]]),("pairs",[[3,3]])
    ]
    for (key,value) in changes {
        var preview = base["preview"] as! [String:Any]
        preview[key] = value
        try reject(["likely":likely,"preview":preview])
    }
    try reject(["likely":likely,"readings":Array(repeating:[0,0],count:5)])
    try reject(["likely":likely,"ratings":[["type":"motion","pair":4,"score":5]]])
    try reject(["likely":likely,"run":NSNull()])
    try reject(["likely":likely,"unknown":true])
    print("PASS gap steps, unscored neighbor hints, independent quality, timing and malformed records")
}

func testReviewCopy(_ files: [String:Pick]) throws {
    var pair = trial()
    let draft = Tape.ReviewCopy(view:"wipe",shape:"tall",fit:"crop",length:1,split:31,cursor:true,scores:false)
    pair.reviewCopy = draft
    check(!pair.valid, "review copy requires a saved position")
    pair.selection = .init(previewPair:1,quality:nil)
    let folder = try Tape.save(pair,files:files,inside:library,progress:progress())
    defer { try? fm.removeItem(at:folder) }
    let reopened = try Tape.reopen(folder,progress:progress())
    let transfer = try JSONEncoder().encode(reopened.transfer)
    let sent = try JSONDecoder().decode(Tape.Manifest.self,from:transfer)
    check(sent.settings.reviewCopy == draft, "review copy controls through Mac transfer")
    var manifest = try JSONSerialization.jsonObject(with:transfer) as! [String:Any]
    var snapshot = manifest["settings"] as! [String:Any]
    let controls = snapshot["reviewCopy"] as! [String:Any]
    for (key,value) in [("view","private"),("shape","other"),("fit","private"),("length",2),("split",101),
                        ("split",-1),("split",1.5),("scores",1),("cursor","yes"),("url","blob:private")] as [(String,Any)] {
        var changed = controls
        changed[key] = value
        snapshot["reviewCopy"] = changed
        manifest["settings"] = snapshot
        try JSONSerialization.data(withJSONObject:manifest).write(to:folder.appendingPathComponent("Tape.json"))
        expectRefusal("invalid review copy controls") { _ = try Tape.reopen(folder,progress:progress()) }
    }
    print("PASS local review copy controls, position and malformed settings")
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
            let imageTrace = picture(i,i == 0 ? .luma : .still)
            values["picture"] = try JSONSerialization.jsonObject(with:JSONEncoder().encode(imageTrace))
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
                  review.settings.ratings == [.init(type:.detail,score:4+i,pair:i+1)] && review.settings.audio == audio &&
                  review.settings.picture == imageTrace, "selection and measurements belong to the selected revision")
            for key in ["audio","picture"] {
                var altered = values
                altered.removeValue(forKey:key)
                manifest["settings"] = altered
                try JSONSerialization.data(withJSONObject:manifest).write(to:file)
                expectRefusal("\(key) removed after review") { _ = try Tape.reopen(folder,progress:progress()) }
            }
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
    multi.selection = .init(previewPair:nil,gapStep:1,quality:nil)
    check(!multi.valid, "multi-encode track preview cannot supply a gap")
    multi.selection = nil
    multi.likely = .init(reason:"similar-neighbors",starts:[1])
    check(!multi.valid, "multi-encode tracks cannot supply top-level hints")
    multi.likely = nil
    multi.readings = [[0,0],[0,0],[0,0]]
    check(!multi.valid, "multi-encode readings belong to individual tracks")
    multi.readings = nil
    multi.ratings = [.init(type:.motion,score:4,pair:1)]
    check(!multi.valid, "multi-encode track preview cannot supply a rating")
    multi.ratings = nil
    multi.picture = picture(0,.bits)
    check(!multi.valid, "multi-encode track preview cannot supply a picture graph")
    multi.picture = nil
    multi.packets = ["a":packetGraph(1,16,false)]
    check(!multi.valid, "no packet graph in multi-encode tapes")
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
    try testGapReviews(files,scored)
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
    only.packets = ["a":packetGraph(1,16,false)]
    check(!only.valid, "no packet graph with full-file VMAF")
    only.packets = nil
    only.experiment = trial().experiment
    check(!only.valid,"no experiment without a preview")
    try fm.removeItem(at:saved)
    try fm.removeItem(at:both)
    print("PASS verified VMAF alone and with a preview, missing or null preview, reversed sources refused")
}

// Hardware names describe another worker's outputs. These checks validate
// its metadata without probing, selecting or running an encoder on this Mac.
func testWorkerRecipes() throws {
    typealias Row = [String:Any]
    func accepts(_ row: Row, as codec: String, width: Int = 320, height: Int = 180) -> Bool {
        let raw: Row = ["schema":"videobench.sweep.v1","seconds":"end","variants":[row]]
        guard let bytes = try? JSONSerialization.data(withJSONObject:raw),
              let value = try? JSONDecoder().decode(Tape.Recipe.self,from:bytes) else { return false }
        let track = Tape.Run.Track(width:width,height:height,frames:12,codec:codec,
                                   sha256:String(repeating:"3",count:64),elapsedMs:nil)
        return value.variants[0].valid(for:track)
    }
    for backend in ["videotoolbox","nvenc","qsv"] {
        for codec in ["h264","hevc"] {
            var row: Row = ["codec":codec+"_"+backend,"preset":"default","bitrate_kbps":1000,
                            "width":320,"height":180,"fps":"30000/1001","audio_kbps":128]
            check(accepts(row,as:codec), "hardware 8-bit")
            check(!accepts(row,as:"av1"), "hardware output codec mismatch")
            row["pixel_format"] = "yuv420p10le"
            check(accepts(row,as:codec) == (codec=="hevc"), "hardware depth")
            row["pixel_format"] = "yuv420p"
            for (key,value) in [("preset","fast"),("max_b_frames",0),("width",318),("codec","hevc_unknown"),
                                ("pixel_format","yuv422p"),("command","ignored"),("crf",NSNull())] as [(String,Any)] {
                var invalid = row
                invalid[key] = value
                check(!accepts(invalid,as:codec),"invalid hardware setting "+key)
            }
            row["bitrate_kbps"] = nil
            row["crf"] = 24
            check(!accepts(row,as:codec), "hardware CRF")
        }
    }
    for preset in ["veryfast","fast","medium","slow"] {
        var row: Row = ["codec":"libsvtav1","preset":preset,"crf":24,"pixel_format":"yuv420p10le"]
        check(accepts(row,as:"av1"),"AV1 CRF")
        row["crf"] = nil
        row["bitrate_kbps"] = 400
        check(accepts(row,as:"av1"),"AV1 bitrate")
        for (key,value) in [("preset","slower"),("max_b_frames",0),("pixel_format","yuv444p"),
                            ("height",180),("fps",NSNull())] as [(String,Any)] {
            var invalid = row
            invalid[key] = value
            check(!accepts(invalid,as:"av1"),"invalid AV1 setting "+key)
        }
        row["height"] = 64
        row["width"] = 62
        check(!accepts(row,as:"av1",width:62,height:64),"AV1 side below 64")
        row["width"] = 64
        check(accepts(row,as:"av1",width:64,height:64),"AV1 minimum side")
    }
    check(accepts(["preset":"veryslow","crf":51,"max_b_frames":16],as:"h264"),"default AVC")
    check(accepts(["preset":"slower","crf":0,"codec":"libx265","pixel_format":"yuv444p10le"],as:"hevc"),"HEVC")
    print("PASS AV1 and six hardware recipes, legacy software settings, invalid profiles, nulls and unknown fields")
}

func testExport() throws {
    let folder = root.appendingPathComponent(UUID().uuidString)
    try fm.copyItem(at:root.appendingPathComponent("export"),to:folder)
    defer { try? fm.removeItem(at:folder) }
    let tape = try Tape.reopen(folder,progress:progress())
    let settings = try Data(contentsOf:folder.appendingPathComponent("sweep.json"))
    let recipe = try JSONSerialization.jsonObject(with:settings) as! NSDictionary
    let sent = try JSONSerialization.jsonObject(with:JSONEncoder().encode(tape.transfer)) as! [String:Any]
    let queue = sent["queue"] as! [String:Any]
    check(queue["recipe"] as? NSDictionary == recipe, "exact exported settings")
    check(tape.queue?.tracks.map(\.codec) == ["h264","av1"], "recorded codecs")
    check(tape.grants?.variants.count == 2 && tape.current,"both output grants")
    // A selected AV1 review must carry the matching variant only.
    let selected = root.appendingPathComponent(UUID().uuidString)
    try fm.createDirectory(at:selected, withIntermediateDirectories:false)
    defer { try? fm.removeItem(at:selected) }
    try fm.copyItem(at:folder.appendingPathComponent("A.mp4"),to:selected.appendingPathComponent("A.mp4"))
    try fm.copyItem(at:folder.appendingPathComponent("VB02.mp4"),to:selected.appendingPathComponent("B.mp4"))
    let tracks = queue["tracks"] as! [[String:Any]]
    var metadata = try JSONSerialization.jsonObject(with:Data(contentsOf:folder.appendingPathComponent("Tape.json"))) as! [String:Any]
    var decks = metadata["decks"] as! [[String:Any]]
    decks[1].merge(["bytes":tracks[1]["bytes"]!, "sha256":tracks[1]["sha256"]!, "label":"VB02.mp4"]) { _,new in new }
    metadata["decks"] = decks
    metadata["review_id"] = NSNull()
    let manifest = try JSONSerialization.data(withJSONObject:metadata)
    try manifest.write(to:selected.appendingPathComponent("Tape.json"))
    let digest = SHA256.hash(data:manifest).map { String(format:"%02x",$0) }.joined()
    let review: [String:Any] = ["schema":"ensomnia.review.v2","tape_id":digest,"tape_sha256":digest,
        "variant":"VB02","selected_review_id":NSNull(),"tracks":tracks,"recipe":recipe,"history":[]]
    try JSONSerialization.data(withJSONObject:review).write(to:selected.appendingPathComponent("Review.json"))
    let reopened = try Tape.reopen(selected,progress:progress())
    check(reopened.reviewRecipe?.variants.count == 1 && reopened.reviewRecipe?.variants.first?.codec == "libsvtav1",
          "selected AV1 worker recipe")
    // Alter the recipe and recompute its digest. The codec readback still
    // rules out this otherwise valid replacement.
    let index = folder.appendingPathComponent("Queue.json")
    var changed = try JSONSerialization.jsonObject(with:Data(contentsOf:index)) as! [String:Any]
    let wrong = Data(String(decoding:settings,as:UTF8.self).replacingOccurrences(of:"libsvtav1",with:"libx265").utf8)
    changed["sweep_sha256"] = SHA256.hash(data:wrong).map { String(format:"%02x",$0) }.joined()
    try wrong.write(to:folder.appendingPathComponent("sweep.json"))
    try JSONSerialization.data(withJSONObject:changed).write(to:index)
    expectRefusal("queue codec mismatch") { _ = try Tape.reopen(folder,progress:progress()) }
    print("PASS generated AVC + AV1 queue, both grants, exact settings, selected AV1 review, codec substitution refused")
}

func save() throws {
    try fm.createDirectory(at: library, withIntermediateDirectories: false)
    try bytes.write(to:a, options: .withoutOverwriting)
    try other.write(to:b, options: .withoutOverwriting)
    let sources = ["a": Pick(a)!, "b": Pick(b)!]
    let first = sources["a"]!, second = sources["b"]!
    func descriptor(_ pick: Pick) -> [String: Any] {
        ["name": pick.url.lastPathComponent, "size": pick.size,
         "modified": floor(pick.modified.timeIntervalSince1970) * 1000]
    }
    let granted: [Pick?] = [second, first]
    check(Pick.recipePick(granted, for: descriptor(first))?.identity == first.identity, "recipe picker order")
    check(Pick.recipePick([first, second, first], for: descriptor(first)) == nil, "ambiguous recipe grant")
    var path = descriptor(first)
    path["path"] = first.url.path
    check(Pick.recipePick(granted, for: path) == nil, "recipe grant rejects paths")
    check(Pick.recipePick([second], for: descriptor(first)) == nil, "recipe recording must be picked")
    let p = progress()
    let tape = try Tape.save(settings, files: sources, inside: library, progress: p)
    var history = RecentTapes()
    let meta = Pick(tape.appendingPathComponent("Tape.json"))!
    history.record(manifest:meta, labels:["Original.mp4","Second.mov"])
    history.record(manifest:meta, labels:["Original.mp4","Second.mov"])
    check(history.entries.count == 1 && history.entries[0].title.contains("Second.mov"),"recent label and deduplication")
    try history.data!.write(to:recentData)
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
// A copied pair must restore its selected take and evidence without its original folder.
func testPortablePair(_ master: Pick) throws {
    let first = root.appendingPathComponent("portable-first.mp4")
    let second = root.appendingPathComponent("portable-second.mp4")
    let firstBytes = Data(repeating: 41, count: 4096)
    let secondBytes = Data(repeating: 42, count: 4096)
    try firstBytes.write(to:first)
    try secondBytes.write(to:second)
    defer { try? fm.removeItem(at:first); try? fm.removeItem(at:second) }
    func hash(_ data: Data) -> String {
        SHA256.hash(data:data).map { String(format:"%02x",$0) }.joined()
    }
    let recipe = try JSONDecoder().decode(Tape.Recipe.self,from:Data("""
        {"schema":"videobench.sweep.v1","seconds":"end","variants":[
         {"preset":"fast","crf":22},{"preset":"fast","crf":28}]}
        """.utf8))
    func track(_ data: Data, _ cue: Int) -> Tape.Run.Track {
        var value = Tape.Run.Track(width:640,height:360,frames:47,codec:"h264",
                                   sha256:hash(data),elapsedMs:nil)
        value.cueMs = cue
        value.preview = .init(timesUs:[[500000],[cue * 1000]], pairs:[[0,0]],
                              skipped:[false,false], partial:[false,false],
                              truncated:[false,false], seek:false)
        value.readings = [[0,0.125]]
        return value
    }
    let saved = Tape.Settings(sides:["a","b"],startMs:[500,750],lengthMs:1250,preview:nil,
        run:.init(version:"0.7.0",ffmpegVersion:"8",sourceSHA256:hash(bytes),recipe:recipe,
                  active:1,tracks:[track(firstBytes,500),track(secondBytes,750)]))
    let original = try Tape.save(saved,files:["a":master,"b1":Pick(first)!,"b2":Pick(second)!],
                                 inside:library,progress:progress())
    let copy = root.appendingPathComponent("portable-pair",isDirectory:true)
    try fm.copyItem(at:original,to:copy)
    try fm.removeItem(at:original)
    defer { try? fm.removeItem(at:copy) }
    let opened = try Tape.reopen(copy,progress:progress())
    let run = opened.transfer.settings.run!
    check(run.active == 1 && run.tracks.map(\.cueMs) == [500,750] &&
          opened.transfer.settings.startMs == [500,750] &&
          run.tracks.map(\.readings) == [[[0,0.125]],[[0,0.125]]],
          "copied pair restores selected take, cues and readings")
    let selectedBytes = try Data(contentsOf:opened.picks[2].url)
    check(opened.picks.map { $0.url.deletingLastPathComponent().path } == Array(repeating:copy.path,count:3) &&
          opened.grants?.variants.count == 2 && selectedBytes == secondBytes,
          "copied pair grants selected archived bytes")
    try Data(repeating: 43,count:secondBytes.count).write(to:opened.picks[2].url,options:.atomic)
    expectRefusal("copied pair rejects same-size selected take substitution") {
        _ = try Tape.reopen(copy,progress:progress())
    }
    print("PASS copied pair, selected take, cues, readings and substitution refusal")
}
func reopen() throws {
    let children = try names(library)
    check(children.count == 1, "one saved tape")
    let tape = library.appendingPathComponent(children[0])
    var history = RecentTapes(data:try Data(contentsOf:recentData))
    check(history.entries.count == 1, "reloaded recent tape")
    let entry = history.entries[0]
    check(try entry.checkedFolder().path == tape.path, "reveal tape folder")
    let restored = try entry.reopen(progress:progress())
    let transfer = String(decoding:try JSONEncoder().encode(restored.transfer),as:UTF8.self)
    check(!transfer.contains(root.path), "no recent path in window transfer")
    history.clear()
    check(history.entries.isEmpty && history.data == nil, "clear recent list")
    check(try names(library) == children, "clearing history does not remove a tape")
    check(RecentTapes(data:Data("bad".utf8)).entries.isEmpty, "malformed history")
    // A stored path on a disconnected drive must not trigger a lookup at
    // startup. The user can clear it without touching the unavailable folder.
    let offline = RecentTapes.Entry(path:root.appendingPathComponent("absent volume/tape").path,
        title:entry.title, date:entry.date, device:entry.device, inode:entry.inode, size:entry.size,
        modified:entry.modified)
    var unavailable = RecentTapes(data:try PropertyListEncoder().encode([offline]))
    check(unavailable.entries == [offline], "offline volume remains listed")
    expectRefusal("offline recent tape") { _ = try unavailable.entries[0].reopen(progress:progress()) }
    unavailable.clear()
    check(unavailable.data == nil, "offline listing cleared")
    let moved = library.appendingPathComponent("moved")
    try fm.moveItem(at:tape,to:moved)
    expectRefusal("moved recent tape") { _ = try entry.checkedFolder() }
    try fm.createSymbolicLink(at:tape,withDestinationURL:moved)
    expectRefusal("symlinked recent tape") { _ = try entry.reopen(progress:progress()) }
    try fm.removeItem(at:tape)
    try fm.moveItem(at:moved,to:tape)
    check(restored.picks.map(\.label) == ["Original.mp4","Second.mov"], "labels")
    let saved = restored.manifest.settings
    check(saved.experiment == nil && saved.delivery == nil && saved.selection == nil && saved.likely == nil &&
          saved.readings == nil && saved.ratings == nil && saved.audio == nil &&
          saved.picture == nil && saved.packets == nil, "legacy tape")
    check(saved.startMs == [500,750] && saved.lengthMs == 1250, "time range")
    check(saved.preview?.skipped == [false,true] && saved.preview?.partial == [false,true] &&
          saved.preview?.pairs == [[0,0]] && saved.preview?.timesUs[0] == [500000,600000], "preview")
    let left = restored.picks[0].url, right = restored.picks[1].url
    check(try Data(contentsOf:left) == bytes, "A")
    check(try Data(contentsOf:right) == other, "B")
    let meta = tape.appendingPathComponent("Tape.json")
    let data = try Data(contentsOf:meta)
    let json = String(decoding:data,as:UTF8.self)
    check(["experiment","selection","likely","readings","ratings","audio","picture","packets"].allSatisfy { !json.contains($0) },
          "legacy JSON unchanged")
    let picks = ["a":restored.picks[0], "b":restored.picks[1]]
    try testPortablePair(restored.picks[0])
    try testDelivery(restored.picks[0])
    try testReviewCopy(picks)
    try testTrial(picks)
    try testPairEvidence(picks)
    try testAudio(picks)
    try testPicture(picks)
    try testPackets(picks)
    try testScore(picks, restored.manifest.decks.map(\.sha256))
    check(!String(decoding:data,as:UTF8.self).contains(root.path), "no paths")
    func refuse(_ why: String) {
        expectRefusal(why) { _ = try Tape.reopen(tape, progress:progress()) }
    }
    try Data(repeating: 90, count: other.count).write(to:right, options:.atomic)
    expectRefusal("changed recent media") { _ = try entry.reopen(progress:progress()) }
    print("PASS recent tape restart, deduplication, clear, offline path, moved folder, symlink and changed clip")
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
    if args[1] == "save" { try testWorkerRecipes(); try save() }
    else if args[1] == "queue" { try testExport() }
    else if args[1] == "reopen" { try reopen() }
    else { exit(2) }
} catch { print("FAIL",error); exit(1) }
