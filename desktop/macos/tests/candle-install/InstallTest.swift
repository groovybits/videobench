#if CANDLE_HOST_TEST && CANDLE_INSTALL_TEST
import Foundation
import Darwin

enum TestError: Error {case failed(String)}
func expect(_ value:Bool,_ label:String)throws {
    if !value { throw TestError.failed(label) }
}
actor TestTransport {
    static let shared=TestTransport()
    var asked=0,mode=""
    func set(_ value:String){mode=value}
    func status()->Int{asked}
    func begin()->String {asked+=1;return mode}
    static func issue(_ file:CandleInstall.File,_ transfer:CandleInstall.Transfer)async throws {
        let mode=await shared.begin()
        let bytes=file == .tokenizer ? "hello" : "abc"
        if mode=="oversize" {try transfer.write(Data((bytes+"x").utf8));return}
        if mode=="short" {try transfer.write(Data(bytes.dropLast().utf8));return}
        if mode=="interrupt" {try await Task.sleep(nanoseconds:3_000_000_000)}
        if mode=="bad" && file == .tokenizer {try transfer.write(Data("hullo".utf8));return}
        if mode=="unexpected" {throw TestError.failed("unexpected transfer")}
        try transfer.write(Data(bytes.prefix(1).utf8))
        try transfer.write(Data(bytes.dropFirst().utf8))
    }
}
@MainActor func controls() async throws {
    let fm=FileManager.default,base=CandleInstall.support
    let path=base.path
    try expect(base.deletingLastPathComponent().path=="/private/tmp" && base.lastPathComponent.hasPrefix("VBMacInstall."),"unique test directory")
    var st=stat()
    try expect(lstat(path,&st)==0 && st.st_ino==UInt64(CommandLine.arguments[3]) && st.st_uid==geteuid(),"scratch identity")
    let s=CandleSession(host:CandleHost())
    let model=base.appendingPathComponent("prior.gguf"),tokens=base.appendingPathComponent("prior.json")
    let ready=CandleInstall.destination.appendingPathComponent("model.gguf")
    let saved=CandleInstall.destination.appendingPathComponent("tokenizer.json")
    let transfer=TestTransport.shared
    func noneStaged()throws{
        if fm.fileExists(atPath:CandleInstall.base.path) {
            try expect(!fm.contentsOfDirectory(atPath:CandleInstall.base.path).contains{$0.hasPrefix(".staging-")},"staging cleanup")
        }
    }
    if CommandLine.arguments[2]=="initial" {
        try Data("abc".utf8).write(to:model,options:.withoutOverwriting)
        try Data("hello".utf8).write(to:tokens,options:.withoutOverwriting)
        let manual=await s.select(model:model,tokenizer:tokens)
        try expect(manual=="qwen-test","prior source")
        try expect(try CandleInstall.needsDownload(),"empty setup should require permission")
        try expect(!fm.fileExists(atPath:CandleInstall.base.path),"inspection created a folder")
        let blocked=await s.activate(install:true,trusted:{false})
        let noData=await s.activate(install:false,trusted:{true})
        try expect(blocked==nil && noData==nil && s.testSelection==model,"prior selection should survive")
        try expect(await transfer.status()==0,"no silent install")
        print("PASS rejected consent, absent reopen, no silent install")
        let modelSource=CandleInstall.File.model, tokenSource=CandleInstall.File.tokenizer
        let suffix="/xet-bridge-us/"+String(repeating:"a",count:24)+"/"+String(repeating:"7",count:64)
        let signed=URL(string:"https://us.aws.cdn.hf.co"+suffix+"?test=1")!
        try expect(modelSource.accepts(signed) && !tokenSource.accepts(signed),"model-only CDN")
        try expect(!modelSource.accepts(URL(string:"https://example.invalid"+suffix)!),"wrong origin")
        try expect(!modelSource.accepts(tokenSource.source),"revision mismatch")
        print("PASS fixed model-only CDN and source rejection")
        _=try CandleInstall.Identity(base,directory:true)
        for mode in ["bad","oversize","short"] {
            let seen=await transfer.status()
            await transfer.set(mode)
            let rejected=await s.activate(install:true,trusted:{true})
            try expect(await transfer.status()>seen,"fault exercised")
            try expect(rejected==nil && s.testSelection==model && !fm.fileExists(atPath:ready.path),mode)
            try noneStaged()
            print("PASS preserved prior",mode)
        }
        for capture in [true,false] {
            await transfer.set("interrupt")
            let started=await transfer.status()
            let task=Task {await s.activate(install:true,trusted:{true})}
            for _ in 0..<150 {
                if await transfer.status()>started {break}
                try await Task.sleep(nanoseconds:10_000_000)
            }
            try expect(await transfer.status()>started,"started")
            s.update(encoding:!capture,capture:capture,changed:false)
            let cancelled=await task.value
            try expect(cancelled==nil && s.testSelection==model && !fm.fileExists(atPath:ready.path),"priority")
            s.update(encoding:false,capture:false,changed:false)
            try noneStaged()
            print("PASS discarded pending setup during",capture ? "Capture":"ENC")
        }
        await transfer.set("ok")
        var checks=0
        let revoked=await s.activate(install:true,trusted:{checks+=1;return checks==1})
        try expect(revoked==nil && !fm.fileExists(atPath:ready.path) && s.testSelection==model,"lost trust")
        try noneStaged()
        print("PASS no commit on lost trust")
        let installed=await s.activate(install:true,trusted:{true})
        try expect(installed=="qwen-test" && s.testSelection==ready,"install")
        try expect(try Data(contentsOf:ready)==Data("abc".utf8) && Data(contentsOf:saved)==Data("hello".utf8),"installed bytes")
        try expect(try Data(contentsOf:model)==Data("abc".utf8) && Data(contentsOf:tokens)==Data("hello".utf8),"prior bytes")
        try noneStaged()
        s.clear()
        try expect(s.testSelection==nil && fm.fileExists(atPath:ready.path),"clear")
        print("PASS explicit installation, preserved originals, Clear retains both files",getpid())
    } else {
        await transfer.set("unexpected")
        try expect(s.testSelection==nil,"no auto activation")
        let download=try CandleInstall.needsDownload()
        try expect(!download,"offline restore must not prompt for a download")
        let picked=await s.activate(install:download,trusted:{true})
        try expect(picked=="qwen-test" && s.testSelection==ready,"offline reopen")
        try expect(await transfer.status()==0,"no source needed")
        print("PASS fresh process explicit offline reopen, zero transfer",getpid())
        let manual=await s.select(model:model,tokenizer:tokens)
        try expect(manual=="qwen-test","manual selection")
        try Data("hullo".utf8).write(to:saved,options:.atomic)
        try expect(try !CandleInstall.needsDownload(),"modified pair cannot trigger download")
        let changed=await s.activate(install:false,trusted:{true})
        try expect(changed==nil && s.testSelection==model,"tamper")
        try expect(await transfer.status()==0,"no silent fallback")
        print("PASS changed saved tokenizer refused, prior manual selection retained")
        try fm.removeItem(at:saved)
        try expect(try !CandleInstall.needsDownload(),"partial pair cannot trigger download")
        let missing=await s.activate(install:false,trusted:{true})
        try expect(missing==nil && s.testSelection==model,"partial pair must preserve prior selection")
        try expect(await transfer.status()==0,"unexpected repair")
        print("PASS local-first setup with incomplete pair, no transfer")
    }
}
Task { @MainActor in
 do {try await controls();exit(0)}
 catch {print("FAIL",error);exit(1)}
}
dispatchMain()
#endif
