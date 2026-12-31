// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
import Security
import CryptoKit

@MainActor final class OllamaRuntime: OllamaBootstrapRuntime {
    typealias Failure = OllamaBootstrap.Failure
    nonisolated static let version = "0.40.26"
    nonisolated static let size: Int64 = 242_325_423
    nonisolated static let modelBytes: Int64 = 2_497_293_803
    private let root = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0]
        .appendingPathComponent("PerceptionStudio-Ollama", isDirectory:true)
    private var archive: URL { root.appendingPathComponent("Ollama-\(Self.version)-darwin.zip") }
    private var service: Process?

    private final class LocalOnly: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
        func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }

    func probe() async throws -> Bool? {
        let config = OllamaTransfer.configuration()
        config.connectionProxyDictionary = ["HTTPEnable":false, "HTTPSEnable":false, "SOCKSEnable":false,
                                          "ProxyAutoConfigEnable":false, "ProxyAutoDiscoveryEnable":false]
        config.timeoutIntervalForResource = 4
        let endpoint = URL(string:"http://127.0.0.1:11434/api/tags")!
        let session = URLSession(configuration:config,delegate:LocalOnly(),delegateQueue:nil)
        defer { session.invalidateAndCancel() }
        do {
            try Task.checkCancellation()
            let (stream, response) = try await session.bytes(from:endpoint)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  http.url == endpoint, http.mimeType == "application/json" else { throw Failure.service }
            var data = Data()
            for try await byte in stream {
                guard data.count < 1_048_576 else { throw Failure.service }
                data.append(byte)
            }
            return try Self.hasExactModel(data)
        } catch let error as URLError where error.code == .cannotConnectToHost { return nil }
        catch { try Task.checkCancellation(); throw Failure.service }
    }

    nonisolated static func hasExactModel(_ data:Data) throws -> Bool {
        guard let object = try JSONSerialization.jsonObject(with:data) as? [String:Any],
              object["error"] == nil, let rows = object["models"] as? [[String:Any]],
              rows.allSatisfy({ $0["name"] is String }) else { throw Failure.service }
        return rows.contains { $0["name"] as? String == OllamaBootstrap.tag }
    }

    private nonisolated static let systemApp = URL(fileURLWithPath:"/Applications/Ollama.app",isDirectory:true)
    private nonisolated static let systemCLI = systemApp.appendingPathComponent("Contents/Resources/ollama")
    private var checkedInstall: Identity?

    /// Keep the pre-consent selection tied to the same on-disk objects.
    private struct Identity: Equatable, Sendable {
        let appDevice:dev_t, appInode:ino_t, cliDevice:dev_t, cliInode:ino_t
        let cliSize:off_t, cliSeconds:Int, cliNanos:Int
        init(_ app:URL, _ cli:URL) throws {
            var a = stat(), c = stat()
            guard lstat(app.path,&a) == 0, (a.st_mode & S_IFMT) == S_IFDIR,
                  lstat(cli.path,&c) == 0, (c.st_mode & S_IFMT) == S_IFREG,
                  app.resolvingSymlinksInPath().path == app.path,
                  cli.resolvingSymlinksInPath().path == cli.path,
                  FileManager.default.isExecutableFile(atPath:cli.path) else { throw Failure.trust }
            appDevice = a.st_dev; appInode = a.st_ino
            cliDevice = c.st_dev; cliInode = c.st_ino
            cliSize = c.st_size; cliSeconds = c.st_mtimespec.tv_sec; cliNanos = c.st_mtimespec.tv_nsec
        }
    }

    func installed() async throws -> URL? {
        checkedInstall = nil
        var st = stat()
        if lstat(Self.systemApp.path,&st) == 0 {
            checkedInstall = try await Self.verified(Self.systemApp,Self.systemCLI)
            return Self.systemCLI
        }
        guard errno == ENOENT else { throw Failure.trust }
        if FileManager.default.fileExists(atPath:archive.path) {
            // Reauthenticate the archive on each launch. Never trust an extracted copy by path.
            return archive
        }
        // Never follow a per-user bundle or a PATH entry automatically.
        let other = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications/Ollama.app")
        guard lstat(other.path,&st) != 0, errno == ENOENT else { throw Failure.trust }
        return nil
    }

    private func prepareDirectory() throws {
        if mkdir(root.path,0o700) != 0 && errno != EEXIST { throw Failure.disk }
        var st = stat()
        guard lstat(root.path,&st) == 0, (st.st_mode & S_IFMT) == S_IFDIR,
              st.st_uid == getuid(), (st.st_mode & 0o077) == 0,
              root.resolvingSymlinksInPath().path == root.path else { throw Failure.disk }
        let disk = try FileManager.default.attributesOfFileSystem(forPath:root.path)
        guard let free = disk[.systemFreeSize] as? NSNumber,
              free.int64Value > Self.size + Self.modelBytes + 2_147_483_648 else { throw Failure.disk }
    }

    func acquire(progress: @escaping OllamaBootstrap.Progress) async throws -> URL {
        try Task.checkCancellation()
        try prepareDirectory()
        let file = root.appendingPathComponent(".download-" + UUID().uuidString)
        let fd = open(file.path,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
        guard fd >= 0 else { throw Failure.disk }
        let output = FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        defer { try? output.close(); try? FileManager.default.removeItem(at:file) }
        progress("Downloading Ollama",0,Self.size)
        let transfer = OllamaTransfer(output:output) { count in
            DispatchQueue.main.async { progress("Downloading Ollama",count,Self.size) }
        }
        try await transfer.download()
        try Task.checkCancellation()
        try output.synchronize()
        try output.close()
        guard renamex_np(file.path,archive.path,UInt32(RENAME_EXCL)) == 0 else { throw Failure.disk }
        return archive
    }

    /// Authenticate twice for an existing install. Never extract into Applications.
    func start(_ executable: URL) async throws {
        try Task.checkCancellation()
        guard service?.isRunning != true else { throw Failure.trust }
        let selection = checkedInstall
        checkedInstall = nil
        let system = executable == Self.systemCLI
        guard system ? selection != nil : executable == archive else { throw Failure.trust }
        if !system { try prepareDirectory() }
        let base = system ? FileManager.default.temporaryDirectory : root
        let work = base.appendingPathComponent(".run-" + UUID().uuidString, isDirectory:true)
        guard mkdir(work.path,0o700) == 0 else { throw Failure.disk }
        var launched = false
        defer { if !launched { try? FileManager.default.removeItem(at:work) } }
        let app: URL
        if system {
            app = Self.systemApp
        } else {
            let checked = work.appendingPathComponent("verified.zip")
            try await Self.checkedCopy(archive,to:checked)
            try await Self.tool("/usr/bin/ditto",["-x","-k",checked.path,work.path])
            app = work.appendingPathComponent("Ollama.app", isDirectory:true)
        }
        let cli = app.appendingPathComponent("Contents/Resources/ollama")
        let identity = try await Self.verified(app,cli)
        guard !system || selection == identity else { throw Failure.trust }
        try Task.checkCancellation()
        let process = Process()
        process.executableURL = cli
        process.arguments = ["serve"]
        process.currentDirectoryURL = work
        process.environment = Self.environment(home:FileManager.default.homeDirectoryForCurrentUser.path)
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        process.terminationHandler = { _ in try? FileManager.default.removeItem(at:work) }
        guard try identity == Identity(app,cli) else { throw Failure.trust }
        try Task.checkCancellation()
        do { try process.run() } catch { throw Failure.launch }
        launched = true
        service = process
    }

    nonisolated static func environment(home:String) -> [String:String] {
        ["HOME":home, "PATH":"/usr/bin:/bin", "OLLAMA_HOST":"127.0.0.1:11434", "OLLAMA_NO_CLOUD":"1"]
    }

    func stopOwned() {
        guard let owned = service else { return }
        if owned.isRunning { owned.terminate() }
        service = nil
    }

    nonisolated private static func checkedCopy(_ source: URL, to destination: URL) async throws {
        let fd = open(source.path,O_RDONLY|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK)
        guard fd >= 0 else { throw Failure.archive }
        let input = FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        defer { try? input.close() }
        var st = stat()
        guard fstat(fd,&st) == 0, (st.st_mode & S_IFMT) == S_IFREG, st.st_size == size else { throw Failure.archive }
        let out = open(destination.path,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
        guard out >= 0 else { throw Failure.disk }
        let output = FileHandle(fileDescriptor:out,closeOnDealloc:true)
        defer { try? output.close() }
        var meter = OllamaTransfer.Meter()
        while let part = try input.read(upToCount:1_048_576), !part.isEmpty {
            try Task.checkCancellation()
            try meter.append(part)
            try output.write(contentsOf:part)
        }
        try meter.check()
        try output.synchronize()
    }

    nonisolated private static func verified(_ app:URL, _ cli:URL) async throws -> Identity {
        try Task.checkCancellation()
        let original = try Identity(app,cli)
        func team(_ url:URL, _ identifier:String) throws -> String {
            var code: SecStaticCode?
            var requirement: SecRequirement?
            let rule = "anchor apple generic and identifier \"\(identifier)\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
            var data: CFDictionary?
            guard SecRequirementCreateWithString(rule as CFString,[],&requirement) == errSecSuccess, let requirement,
                  SecStaticCodeCreateWithPath(url as CFURL,[],&code) == errSecSuccess, let code,
                  SecStaticCodeCheckValidity(code,SecCSFlags(rawValue:kSecCSCheckAllArchitectures),requirement) == errSecSuccess,
                  SecCodeCopySigningInformation(code, SecCSFlags(rawValue:kSecCSSigningInformation),&data) == errSecSuccess,
                  let info = data as? [String:Any], let team = info[kSecCodeInfoTeamIdentifier as String] as? String,
                  team == "3MU9H2V9Y9" else { throw Failure.trust }
            return team
        }
        _ = try team(app,"com.electron.ollama")
        _ = try team(cli,"ai.ollama.ollama")
        try await tool("/usr/bin/codesign",["--verify","--deep","--strict","--all-architectures",app.path])
        try await tool("/usr/sbin/spctl",["--assess","--type","execute",app.path])
        guard try original == Identity(app,cli) else { throw Failure.trust }
        return original
    }

    nonisolated private static func tool(_ path:String, _ args:[String]) async throws {
        try Task.checkCancellation()
        let process = Process()
        process.executableURL = URL(fileURLWithPath:path)
        process.arguments = args
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        try process.run()
        let deadline = Date().addingTimeInterval(120)
        while process.isRunning {
            if Task.isCancelled || Date() >= deadline {
                process.terminate()
                process.waitUntilExit()
                try Task.checkCancellation()
                throw Failure.trust
            }
            try? await Task.sleep(nanoseconds:50_000_000)
        }
        try Task.checkCancellation()
        guard process.terminationReason == .exit, process.terminationStatus == 0 else { throw Failure.trust }
    }
}
