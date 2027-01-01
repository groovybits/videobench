import Foundation
import Darwin

struct HTTPReply {
    let status: Int
    var headers: [String: String] = [:]
    var body = Data()
}

/// Serves only a manifest-derived in-memory asset map. No user-selected file is
/// exposed over HTTP. Every session has a random capability path and loopback bind.
final class StaticServer {
    private var socketFD: Int32 = -1
    private var source: DispatchSourceRead?
    private let queue = DispatchQueue(label: "net.ensomnia.videobench.static", attributes: .concurrent)
    private(set) var port: UInt16 = 0
    let token = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    private let files: [String: Data]
    var origin: String { "http://127.0.0.1:\(port)" }
    var baseURL: URL { URL(string: "\(origin)/\(token)/")! }
    var mainURL: URL { baseURL.appendingPathComponent("lab/videobench/index.html") }

    init(root: URL) throws {
        // Bundle URLs can start with /var while the enumerator returns
        // /private/var. Use the same canonical prefix on both sides.
        let prefix = root.resolvingSymlinksInPath().path + "/"
        var assets = [String: Data]()
        guard let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey]) else {
            throw NSError(domain: "VideoBench", code: 1, userInfo: [NSLocalizedDescriptionKey: "Bundled VideoBench assets are missing."])
        }
        for case let url as URL in enumerator {
            let props = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
            guard props.isSymbolicLink != true else { continue }
            if props.isRegularFile == true {
                let path = url.resolvingSymlinksInPath().path
                guard path.hasPrefix(prefix) else { continue }
                let relative = String(path.dropFirst(prefix.count))
                #if os(iOS)
                // The optional offline source archives add over 80 MB. Let
                // Foundation map those immutable resources when safe.
                if relative == "lab/videobench/engine/transport-player.zip" ||
                   relative == "lab/videobench/engine/transport-source.zip" {
                    assets[relative] = try Data(contentsOf: url, options: .mappedIfSafe)
                    continue
                }
                #endif
                assets[relative] = try Data(contentsOf: url)
            }
        }
        guard assets["lab/videobench/index.html"] != nil, assets["lab/videobench/engine/framealign.wasm"] != nil else {
            throw NSError(domain: "VideoBench", code: 2, userInfo: [NSLocalizedDescriptionKey: "The bundled comparison engine is incomplete."])
        }
        #if os(macOS) && VB_LIBAV_CHECK
        let playerPath = "lab/videobench/bench.js"
        if let player = assets[playerPath] {
            assets[playerPath] = try StandaloneDeliveryPlayer.adapt(player)
        }
        #endif
        files = assets
    }

    // Each paired demo selects its own reference. Both sides are also
    // eligible as individual sources, but only the keys can select a pair.
    static let demoMasters = [
        "compressed": "master", "gap": "master", "sync": "master", "scale": "master",
        "estuary": "estuary-master", "nightdrive": "nightdrive-master",
        "express": "express-master", "lanterns": "lanterns-master",
        "orbit": "orbit-master", "pulse": "pulse-master",
        "lineart": "lineart-master", "shadows": "shadows-master", "crawl": "crawl-master",
        "avocets": "avocets-master", "river": "river-master",
        "hardcuts": "hardcuts-master", "cutburst": "cutburst-master", "dissolve": "dissolve-master",
        "dipblack": "dipblack-master", "spotlight": "spotlight-master", "pillar": "pillar-master",
        "letterbox": "letterbox-master", "chroma": "chroma-master", "highlights": "highlights-master",
        "finegrid": "finegrid-master", "pan": "pan-master", "beacon": "beacon-master",
        "audiosides": "audiosides-master", "dropout": "dropout-master", "levelstep": "levelstep-master"
    ]

    // Read from the same immutable, local assets served to the web player.
    // There is no arbitrary path or media URL in the demo bridge.
    func demoModule(_ id: String) -> Data? {
        guard Self.demoMasters[id] != nil || Self.demoMasters.values.contains(id) ||
              id == "spts" || id == "mpts" else { return nil }
        return files["lab/videobench/demo-\(id).js"]
    }

    // The native delivery validator comes only from this immutable bundle.
    #if os(iOS)
    // The private Debug opt-in adds this exact marker only after verifying
    // both HLS scripts against the pinned source archive.
    var allowsLocalHLS: Bool {
        let prefix = "lab/videobench/"
        let marker = Data(#"<meta name="videobench-local-hls" content="apple-trial">"#.utf8)
        return files[prefix + "index.html"]?.range(of: marker) != nil &&
            files[prefix + "hls-local.js"]?.isEmpty == false && files[prefix + "hls-zip.js"]?.isEmpty == false
    }
    #endif

    var deliveryPlayer: Data? { files["lab/videobench/bench.js"] }

    #if os(macOS)
    var deliveryClock: Data? { files["lab/videobench/engine/avc-clock.js"] }
    var deliveryReader: Data? { files["lab/videobench/quick-encode.js"] }
    #endif

    // Desktop requests an ephemeral port. The iOS library must reclaim
    // its exact origin or fail before opening the persistent WebKit store.
    func start(preferredPort: UInt16 = 0) throws {
        let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw posixError("Create local server") }
        if preferredPort != 0 {
            // A recent close can leave accepted connections in TIME_WAIT.
            // Never enable SO_REUSEPORT or share an active listener.
            var reuse: Int32 = 1
            guard setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size)) == 0 else {
                Darwin.close(fd)
                throw posixError("Prepare local server")
            }
        }
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        address.sin_port = preferredPort.bigEndian
        let result = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        guard result == 0, Darwin.listen(fd, 32) == 0 else { Darwin.close(fd); throw posixError("Start local server") }
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        withUnsafeMutablePointer(to: &address) { ptr in
            _ = ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &size) }
        }
        port = UInt16(bigEndian: address.sin_port)
        socketFD = fd
        _ = fcntl(fd, F_SETFL, O_NONBLOCK)
        let reader = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        reader.setEventHandler { [weak self] in
            guard let self else { return }
            while true {
                let client = Darwin.accept(fd, nil, nil)
                if client < 0 { break }
                self.queue.async { self.serve(client) }
            }
        }
        reader.setCancelHandler { Darwin.close(fd) }
        source = reader
        reader.resume()
    }

    func stop() { source?.cancel(); source = nil; socketFD = -1 }
    private func posixError(_ message: String) -> NSError {
        NSError(domain: NSPOSIXErrorDomain, code: Int(errno), userInfo: [NSLocalizedDescriptionKey: message + ": " + String(cString: strerror(errno))])
    }
    func localPath(_ url: URL) -> String? {
        guard url.scheme == "http", url.host == "127.0.0.1", url.port == Int(port), url.user == nil, url.password == nil else { return nil }
        let prefix = "/\(token)/"
        guard url.path.hasPrefix(prefix) else { return nil }
        var path = String(url.path.dropFirst(prefix.count))
        if path.hasSuffix("/") { path += "index.html" }
        return path
    }
    func contains(_ url: URL) -> Bool { localPath(url).map { files[$0] != nil } ?? false }

    func reply(method: String, target: String, headers: [String: String]) -> HTTPReply {
        guard method == "GET" || method == "HEAD" else { return HTTPReply(status: 405, headers: ["Allow": "GET, HEAD"]) }
        guard headers["host"] == "127.0.0.1:\(port)" else { return HTTPReply(status: 403) }
        if let supplied = headers["origin"], supplied != origin { return HTTPReply(status: 403) }
        if headers["sec-fetch-site"] == "cross-site" { return HTTPReply(status: 403) }
        guard target.hasPrefix("/"), !target.hasPrefix("//"), !target.contains("\\"),
              let decoded = target.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init)?.removingPercentEncoding,
              !decoded.contains("\\"), !decoded.contains("\0"),
              !decoded.split(separator: "/", omittingEmptySubsequences: false).contains(where: { $0 == ".." || $0 == "." }),
              decoded.hasPrefix("/\(token)/") else { return HTTPReply(status: 404) }
        var path = String(decoded.dropFirst(token.count + 2))
        if path.isEmpty || path.hasSuffix("/") { path += "index.html" }
        guard let data = files[path] else { return HTTPReply(status: 404) }
        let ext = (path as NSString).pathExtension.lowercased()
        let types = ["mjs":"text/javascript; charset=utf-8", "html":"text/html; charset=utf-8", "js":"text/javascript; charset=utf-8", "css":"text/css; charset=utf-8", "wasm":"application/wasm", "svg":"image/svg+xml", "webp":"image/webp", "png":"image/png", "jpg":"image/jpeg", "zip":"application/zip", "txt":"text/plain; charset=utf-8"]
        var responseHeaders = ["Content-Type": types[ext] ?? "application/octet-stream", "Accept-Ranges":"bytes"]
        if let range = headers["range"] {
            guard range.hasPrefix("bytes="), !range.contains(",") else { return HTTPReply(status: 416, headers: ["Content-Range":"bytes */\(data.count)"]) }
            let parts = range.dropFirst(6).split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2 else { return HTTPReply(status: 416) }
            let lower: Int, upper: Int
            if parts[0].isEmpty, let count = Int(parts[1]), count > 0 {
                lower = max(0, data.count - count); upper = data.count - 1
            } else if let start = Int(parts[0]), start >= 0 {
                lower = start
                if parts[1].isEmpty { upper = data.count - 1 }
                else if let end = Int(parts[1]) { upper = min(end, data.count - 1) }
                else { return HTTPReply(status: 416) }
            } else { return HTTPReply(status: 416) }
            guard lower <= upper, lower < data.count else { return HTTPReply(status: 416, headers: ["Content-Range":"bytes */\(data.count)"]) }
            responseHeaders["Content-Range"] = "bytes \(lower)-\(upper)/\(data.count)"
            return HTTPReply(status: 206, headers: responseHeaders, body: data.subdata(in: lower..<(upper + 1)))
        }
        return HTTPReply(status: 200, headers: responseHeaders, body: data)
    }

    private func serve(_ client: Int32) {
        defer { Darwin.close(client) }
        // Accepted sockets inherit nonblocking mode on some BSD systems.
        // Each request has a dedicated worker and bounded blocking timeouts.
        _ = fcntl(client, F_SETFL, fcntl(client, F_GETFL, 0) & ~O_NONBLOCK)
        var noSignal: Int32 = 1
        setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &noSignal, socklen_t(MemoryLayout<Int32>.size))
        var timeout = timeval(tv_sec: 5, tv_usec: 0)
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        var received = Data(); var chunk = [UInt8](repeating: 0, count: 4096)
        while received.count < 16384 {
            let count = Darwin.recv(client, &chunk, chunk.count, 0)
            if count <= 0 { return }
            received.append(contentsOf: chunk.prefix(count))
            if received.range(of: Data("\r\n\r\n".utf8)) != nil { break }
        }
        guard received.count <= 16384, let end = received.range(of: Data("\r\n\r\n".utf8)),
              let request = String(data: received[..<end.lowerBound], encoding: .utf8) else { return }
        let lines = request.components(separatedBy: "\r\n")
        let first = lines[0].split(separator: " ", omittingEmptySubsequences: false)
        guard first.count == 3, first[2] == "HTTP/1.1" || first[2] == "HTTP/1.0" else { return }
        var headers = [String: String]()
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { return }
            let name = line[..<colon].lowercased()
            guard headers[name] == nil else { return }
            headers[name] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        var response = reply(method: String(first[0]), target: String(first[1]), headers: headers)
        response.headers.merge(["Content-Length":"\(response.body.count)", "Connection":"close", "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "X-Frame-Options":"DENY", "Referrer-Policy":"no-referrer", "Cross-Origin-Resource-Policy":"same-origin"]) { _, new in new }
        let phrases = [200:"OK",206:"Partial Content",403:"Forbidden",404:"Not Found",405:"Method Not Allowed",416:"Range Not Satisfiable"]
        var wire = Data("HTTP/1.1 \(response.status) \(phrases[response.status] ?? "Error")\r\n".utf8)
        for (name, value) in response.headers.sorted(by: { $0.key < $1.key }) { wire.append(Data("\(name): \(value)\r\n".utf8)) }
        wire.append(Data("\r\n".utf8))
        if first[0] != "HEAD" { wire.append(response.body) }
        wire.withUnsafeBytes { buffer in
            guard let start = buffer.baseAddress else { return }
            var sent = 0
            while sent < buffer.count {
                let count = Darwin.send(client, start.advanced(by: sent), buffer.count - sent, 0)
                if count <= 0 { break }; sent += count
            }
        }
    }
}
