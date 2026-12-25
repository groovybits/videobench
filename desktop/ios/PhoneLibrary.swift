// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// WebKit keys IndexedDB by origin, including the port. Keep the port and
// the app's WebKit profile across launches, but never reuse the URL token.
// This file contains no tape metadata, media, credentials or URLs.
final class PhoneLibrary {
    enum Failure: Error { case address, inUse }
    private struct Address: Codable {
        let port: UInt16
        let profile: UUID

        var valid: Bool {
            port >= 1024 && profile.uuidString != "00000000-0000-0000-0000-000000000000"
        }
    }

    let server: StaticServer
    let profile: UUID

    // The main actor serializes first use across iPad scenes. Keep the
    // listener for the process lifetime, including WebKit crash recovery.
    @MainActor private static var shared: PhoneLibrary?
    @MainActor static func open() throws -> PhoneLibrary {
        if let shared { return shared }
        guard let root = Bundle.main.resourceURL else { throw CocoaError(.fileNoSuchFile) }
        let directory = try FileManager.default.url(for: .applicationSupportDirectory,
            in: .userDomainMask, appropriateFor: nil, create: true)
        let library = try PhoneLibrary(web: root.appendingPathComponent("Web"), directory: directory)
        shared = library
        return library
    }

    init(web: URL, directory: URL) throws {
        let file = directory.appendingPathComponent("TapeDeck-v1.json")
        let saved: Address?
        do {
            let attrs = try FileManager.default.attributesOfItem(atPath: file.path)
            guard attrs[.type] as? FileAttributeType == .typeRegular,
                  let count = attrs[.size] as? NSNumber, count.intValue <= 512,
                  let address = try? JSONDecoder().decode(Address.self, from: Data(contentsOf: file)),
                  address.valid else { throw Failure.address }
            saved = address
        } catch CocoaError.fileReadNoSuchFile {
            saved = nil
        }

        let server = try StaticServer(root: web)
        do {
            try server.start(preferredPort: saved?.port ?? 0)
        } catch {
            // Never connect to the process that already owns this port.
            if saved != nil { throw Failure.inUse }
            throw error
        }
        do {
            let address = saved ?? Address(port: server.port, profile: UUID())
            guard address.valid, server.port == address.port else { throw Failure.address }
            if saved == nil {
                let bytes = try JSONEncoder().encode(address)
                try bytes.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            }
            self.server = server
            profile = address.profile
        } catch {
            server.stop()
            throw error
        }
    }

    deinit { server.stop() }
}
