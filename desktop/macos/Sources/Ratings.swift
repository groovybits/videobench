import Foundation
import SQLite3

// The player hashes the comparison identity and keeps collected votes under
// a separate key. Neither key identifies a filesystem location to the app.
struct Ratings: Sendable {
    private enum Failure: Error { case invalid, storage }
    private enum Action: Sendable { case load, save(String), clear }
    private static let queue = DispatchQueue(label: "net.ensomnia.videobench.ratings", qos: .userInitiated)
    private static let limit = 32 * 1024
    private let key: String
    private let action: Action

    private static func digest(_ value: String) -> Bool {
        value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    init?(_ message: [String:Any]) {
        guard let key = message["sha256"] as? String, Self.digest(key) else { return nil }
        self.key = key
        switch message["op"] as? String {
        case "loadRatings" where message.count == 2: action = .load
        case "clearRatings" where message.count == 2: action = .clear
        case "saveRatings" where message.count == 3:
            guard let state = message["state"] as? String, state.utf8.count <= Self.limit else { return nil }
            action = .save(state)
        default: return nil
        }
    }

    // One FIFO across all windows, independent of decode, tape export and
    // navigation. Wait for disk work on exit without waiting for a UI reply.
    static func drainOnQuit() { queue.sync {} }

    func submit(support: URL? = nil, reply: @escaping (Any?, String?) -> Void) {
        Self.queue.async {
            let result = Result { try perform(support: support) }
            DispatchQueue.main.async {
                switch result {
                case .success(let state):
                    if let state { reply(state, nil) }
                    else if case .load = action { reply(NSNull(), nil) }
                    else { reply(true, nil) }
                case .failure: reply(nil, "Could not access local ratings. Check available storage.")
                }
            }
        }
    }

    private func validate(_ state: String) throws {
        func integer(_ value: Any?, _ range: ClosedRange<Int>) -> Bool {
            guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                  let i = Int(exactly: n.doubleValue) else { return false }
            return range.contains(i)
        }
        guard state.utf8.count <= Self.limit,
              let rows = try JSONSerialization.jsonObject(with: Data(state.utf8)) as? [[String:Any]],
              rows.count <= 128 else { throw Failure.invalid }
        var quotes = 0
        for row in rows {
            let grouped = row["batch"] != nil
            guard row.count == (grouped ? 6 : 5), let kind = row["type"] as? String,
                  Tape.Rating.Kind(rawValue: kind) != nil, integer(row["score"], 1...5),
                  !grouped || Self.digest(row["batch"] as? String ?? "") else { throw Failure.invalid }
            let us = 0...9_007_199_254_740_991
            guard (row["pair"] is NSNull && row["a"] is NSNull && row["b"] is NSNull) ||
                  (integer(row["pair"], 1...16000) && integer(row["a"], us) && integer(row["b"], us))
            else { throw Failure.invalid }
            quotes += grouped ? 16 : 12
        }
        // Preserve the exact JSON, rejecting duplicate fields collapsed by Foundation.
        guard state.utf8.filter({ $0 == 34 }).count == quotes else { throw Failure.invalid }
    }

    // The support override is for isolated tests only. Never accept a path
    // from the page, and keep a first comparison read free of database writes.
    private func database(_ support: URL?) throws -> URL? {
        let home = try support ?? FileManager.default.url(for: .applicationSupportDirectory,
            in: .userDomainMask, appropriateFor: nil, create: true)
        // Foundation shortens /private/var back to /var, a symlink that
        // SQLite's NOFOLLOW correctly rejects. Resolve only the trusted parent.
        guard let resolved = realpath(home.path, nil) else { throw Failure.storage }
        defer { free(resolved) }
        let root = URL(fileURLWithPath: String(cString: resolved)).appendingPathComponent("net.ensomnia.videobench.ratings")
        let file = root.appendingPathComponent("ratings.sqlite3")
        var info = stat()
        if case .save = action {
            if mkdir(root.path, 0o700) != 0 && errno != EEXIST { throw Failure.storage }
        }
        if lstat(root.path, &info) != 0 {
            if case .save = action { throw Failure.storage }
            if errno == ENOENT { return nil }
            throw Failure.storage
        }
        guard info.st_mode & S_IFMT == S_IFDIR, info.st_uid == geteuid(), info.st_mode & 0o077 == 0
        else { throw Failure.storage }
        if case .save = action {
            let fd = open(file.path, O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC | O_NOFOLLOW, 0o600)
            if fd >= 0 { close(fd) }
            else if errno != EEXIST { throw Failure.storage }
        }
        if lstat(file.path, &info) != 0 {
            if case .save = action { throw Failure.storage }
            if errno == ENOENT { return nil }
            throw Failure.storage
        }
        guard info.st_mode & S_IFMT == S_IFREG, info.st_uid == geteuid(), info.st_nlink == 1,
              info.st_mode & 0o077 == 0 else { throw Failure.storage }
        return file
    }

    private func perform(support: URL?) throws -> String? {
        if case .save(let state) = action { try validate(state) }
        guard let file = try database(support) else { return nil }
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        let schema = """
            PRAGMA trusted_schema=OFF;
            PRAGMA secure_delete=ON;
            CREATE TABLE IF NOT EXISTS ratings(sha256 TEXT PRIMARY KEY, state TEXT NOT NULL) WITHOUT ROWID;
            """
        guard sqlite3_open_v2(file.path, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOFOLLOW, nil) == SQLITE_OK,
              sqlite3_busy_timeout(db, 2000) == SQLITE_OK,
              sqlite3_exec(db, schema, nil, nil, nil) == SQLITE_OK else { throw Failure.storage }
        let sql: String
        switch action {
        case .load: sql = "SELECT state FROM ratings WHERE sha256=?1"
        case .save: sql = "INSERT OR REPLACE INTO ratings(sha256,state) VALUES(?1,?2)"
        case .clear: sql = "DELETE FROM ratings WHERE sha256=?1"
        }
        var stmt: OpaquePointer?
        defer { sqlite3_finalize(stmt) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK,
              sqlite3_bind_text(stmt, 1, key, -1, transient) == SQLITE_OK else { throw Failure.storage }
        if case .save(let state) = action {
            guard sqlite3_bind_text(stmt, 2, state, -1, transient) == SQLITE_OK else { throw Failure.storage }
        }
        let result = sqlite3_step(stmt)
        if result == SQLITE_DONE { return nil }
        guard case .load = action, result == SQLITE_ROW, sqlite3_column_type(stmt, 0) == SQLITE_TEXT,
              let bytes = sqlite3_column_text(stmt, 0) else { throw Failure.storage }
        let count = Int(sqlite3_column_bytes(stmt, 0))
        guard count <= Self.limit, let state = String(bytes: UnsafeBufferPointer(start: bytes, count: count),
                                                     encoding: .utf8) else { throw Failure.invalid }
        try validate(state)
        return state
    }
}
