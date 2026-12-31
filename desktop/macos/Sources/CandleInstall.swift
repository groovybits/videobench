import Foundation
import Darwin

/// Single pinned pair. Neither filenames nor URLs come from a page.
enum CandleInstall {
    enum Failure: Error { case unavailable }
    enum File: CaseIterable, Sendable {
        case tokenizer, model
        var name: String { self == .tokenizer ? "tokenizer.json" : "model.gguf" }
        var size: Int {
            #if CANDLE_INSTALL_TEST && CANDLE_HOST_TEST
            return self == .tokenizer ? 5 : 3
            #else
            return self == .tokenizer ? 7_031_645 : 491_400_032
            #endif
        }
        var source: URL {
            let base = "https://huggingface.co/Qwen/"
            return URL(string: base + (self == .tokenizer
                ? "Qwen2.5-0.5B-Instruct/resolve/7ae557604adf67be50417f59c2c2f167def9a775/tokenizer.json"
                : "Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf"))!
        }
        func accepts(_ url: URL) -> Bool {
            guard url.scheme == "https", url.port == nil, url.user == nil, url.password == nil,
                  url.fragment == nil, let host = url.host else { return false }
            if url == source { return true }
            if host == "huggingface.co" {
                return url.path == "/api/resolve-cache/models" + source.path.replacingOccurrences(of: "/resolve/", with: "/")
            }
            guard let path=URLComponents(url:url,resolvingAgainstBaseURL:false)?.percentEncodedPath,
                  path == url.path else {return false}
            return self == .model && ["us.aws.cdn.hf.co","cas-bridge.xethub.hf.co"].contains(host)
                && url.path.range(of: #"^/xet-bridge-us/[0-9a-f]{24}/[0-9a-f]{64}$"#, options:.regularExpression) != nil
        }
    }
    #if CANDLE_INSTALL_TEST && CANDLE_HOST_TEST
    static let modelID = "qwen-test"
    static let support = URL(fileURLWithPath: CommandLine.arguments[1],isDirectory:true)
    #else
    static let modelID = "qwen-05"
    static let support = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask).first!
    #endif
    static let base = support.appendingPathComponent("VideoBench-Candle",isDirectory:true)
    static let destination = base.appendingPathComponent("qwen-05-74a4da8c-c0382117",isDirectory:true)

    struct Identity: Equatable, Sendable {
        let device: dev_t
        let inode: ino_t
        let size,seconds,nanos: Int64
        init(_ url: URL, directory: Bool = false) throws {
            var s = stat()
            guard lstat(url.path, &s) == 0, s.st_uid == geteuid(), s.st_flags & UInt32(SF_DATALESS) == 0,
                  (s.st_mode & S_IFMT) == (directory ? S_IFDIR : S_IFREG),
                  directory || s.st_nlink == 1,
                  url.standardizedFileURL.path == url.resolvingSymlinksInPath().path else { throw Failure.unavailable }
            let v = try URL(fileURLWithPath:url.path).resourceValues(forKeys:[.volumeIsLocalKey,.isUbiquitousItemKey])
            guard v.volumeIsLocal == true, v.isUbiquitousItem != true, !FileManager.default.isUbiquitousItem(at:url) else { throw Failure.unavailable }
            device=s.st_dev; inode=s.st_ino
            size=directory ? 0 : s.st_size
            seconds=directory ? 0 : Int64(s.st_ctimespec.tv_sec)
            nanos=directory ? 0 : Int64(s.st_ctimespec.tv_nsec)
        }
    }
    final class Candidate: @unchecked Sendable {
        let root,folder: Identity
        let pending: URL
        var files = [Identity]()
        init(_ url: URL) throws {
            pending=url; root=try Identity(base,directory:true); folder=try Identity(url,directory:true)
        }
        deinit {
            guard pending != destination, (try? Identity(base,directory:true)) == root,
                  (try? Identity(pending,directory:true)) == folder else { return }
            for f in File.allCases { _ = unlink(pending.appendingPathComponent(f.name).path) }
            _ = rmdir(pending.path)
        }
        func snapshot(_ url: URL) throws -> [Identity] {
            guard try Identity(base,directory:true) == root,
                  try Identity(url,directory:true) == folder else { throw Failure.unavailable }
            return try File.allCases.map { try Identity(url.appendingPathComponent($0.name)) }
        }
        func verify() throws {
            files=try snapshot(pending)
            let id=try CandleFiles.verify(model:pending.appendingPathComponent(File.model.name),
                                          tokenizer:pending.appendingPathComponent(File.tokenizer.name))
            guard id == modelID, try snapshot(pending) == files else { throw Failure.unavailable }
        }
        // Main actor: commit only a fully verified candidate after the final
        // selection, consent, capture and generation checks. No overwrite.
        @MainActor func commit() throws -> (model:URL,tokenizer:URL,id:String) {
            try Task.checkCancellation()
            guard files.count == 2, try snapshot(pending) == files else { throw Failure.unavailable }
            if pending != destination {
                guard renamex_np(pending.path,destination.path,UInt32(RENAME_EXCL)) == 0,
                      try snapshot(destination) == files else { throw Failure.unavailable }
            }
            return (destination.appendingPathComponent(File.model.name),
                    destination.appendingPathComponent(File.tokenizer.name),modelID)
        }
    }

    // Decide whether this explicit setup needs a download prompt. Presence
    // never grants access. A saved pair must still pass full verification.
    static func needsDownload() throws -> Bool {
        _ = try Identity(support,directory:true)
        for directory in [base,destination] {
            var st = stat()
            if lstat(directory.path,&st) != 0 {
                if errno == ENOENT { return true }
                throw Failure.unavailable
            }
            _ = try Identity(directory,directory:true)
        }
        return false
    }

    static func prepare(install: Bool) async throws -> Candidate {
        try Task.checkCancellation()
        _ = try Identity(support,directory:true)
        if install && mkdir(base.path,0o700) != 0 && errno != EEXIST { throw Failure.unavailable }
        _ = try Identity(base,directory:true)
        var st = stat()
        if lstat(destination.path,&st) == 0 {
            let old=try Candidate(destination)
            try old.verify()
            return old
        }
        guard install, errno == ENOENT else { throw Failure.unavailable }
        let disk=try FileManager.default.attributesOfFileSystem(forPath:base.path)
        guard let free=disk[.systemFreeSize] as? NSNumber,
              free.int64Value > Int64(File.model.size+File.tokenizer.size)+(512<<20) else { throw Failure.unavailable }
        let pending=base.appendingPathComponent(".staging-"+UUID().uuidString,isDirectory:true)
        guard mkdir(pending.path,0o700) == 0 else { throw Failure.unavailable }
        let staged=try Candidate(pending)
        for f in File.allCases {
            try Task.checkCancellation()
            guard try Identity(pending,directory:true) == staged.folder else { throw Failure.unavailable }
            let out=pending.appendingPathComponent(f.name)
            let fd=open(out.path,O_CREAT|O_EXCL|O_WRONLY|O_NOFOLLOW|O_CLOEXEC,0o600)
            guard fd >= 0 else { throw Failure.unavailable }
            let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true)
            let transfer=Transfer(f,handle)
            #if CANDLE_INSTALL_TEST && CANDLE_HOST_TEST
            try await TestTransport.issue(f,transfer)
            #else
            try await transfer.run()
            #endif
            try Task.checkCancellation()
            guard transfer.count == f.size else { throw Failure.unavailable }
            try handle.synchronize()
            try handle.close()
        }
        try staged.verify()
        return staged
    }

    final class Transfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
        let file:File, output:FileHandle
        private(set) var count=0
        private var continuation:CheckedContinuation<Void,Error>?
        // Cancellation can arrive before the URL task starts. Never lose a
        // completion between registering the continuation and resuming it.
        private let lock=NSLock()
        private var cancelled=false
        private func start(_ task:URLSessionDataTask,_ result:CheckedContinuation<Void,Error>) {
            lock.lock()
            if cancelled {
                lock.unlock()
                result.resume(throwing:CancellationError())
                return
            }
            continuation=result
            task.resume()
            lock.unlock()
        }
        private func cancel(_ task:URLSessionDataTask) {
            lock.lock()
            cancelled=true
            let running=continuation != nil
            lock.unlock()
            if running {task.cancel()}
        }
        // Delegate callbacks run on URLSession's serial delegate queue.
        private var valid=false
        private var redirects=0
        init(_ f:File,_ h:FileHandle){file=f;output=h}
        func write(_ data:Data)throws {
            guard data.count <= file.size-count else { throw Failure.unavailable }
            try output.write(contentsOf:data)
            count+=data.count
        }
        func run() async throws {
            let cfg=URLSessionConfiguration.ephemeral
            cfg.httpCookieStorage=nil;cfg.httpShouldSetCookies=false
            cfg.urlCache=nil;cfg.urlCredentialStorage=nil
            cfg.timeoutIntervalForRequest=45;cfg.timeoutIntervalForResource=1800
            let session=URLSession(configuration:cfg,delegate:self,delegateQueue:nil)
            defer {session.invalidateAndCancel()}
            let task=session.dataTask(with:file.source)
            try await withTaskCancellationHandler(operation:{
                try await withCheckedThrowingContinuation { result in
                    start(task,result)
                }
            },onCancel:{self.cancel(task)})
        }
        func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,
                        newRequest request:URLRequest, completionHandler:@escaping @Sendable (URLRequest?)->Void) {
            redirects+=1
            guard redirects <= 3, let url=request.url, file.accepts(url) else {completionHandler(nil);return}
            completionHandler(URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:45))
        }
        func urlSession(_ session:URLSession,dataTask:URLSessionDataTask,didReceive response:URLResponse,
                        completionHandler:@escaping @Sendable (URLSession.ResponseDisposition)->Void) {
            guard let http=response as? HTTPURLResponse,http.statusCode==200,
                  let url=http.url,file.accepts(url),
                  http.expectedContentLength == Int64(file.size) else {completionHandler(.cancel);return}
            valid=true;completionHandler(.allow)
        }
        func urlSession(_ session:URLSession,dataTask:URLSessionDataTask,didReceive data:Data) {
            do {guard valid else {throw Failure.unavailable};try write(data)}
            catch {valid=false;dataTask.cancel()}
        }
        func urlSession(_ session:URLSession,task:URLSessionTask,didCompleteWithError error:Error?) {
            lock.lock()
            let result=continuation;continuation=nil
            lock.unlock()
            if error==nil && valid && count==file.size {result?.resume()}
            else {result?.resume(throwing:Failure.unavailable)}
        }
    }
}
