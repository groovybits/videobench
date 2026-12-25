// SPDX-License-Identifier: LGPL-2.1-or-later
// The parent test holds stdin open for the lifetime of a simulated launch.
import Foundation

@main
struct LibraryLaunch {
    static func main() throws {
        let home = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        do {
            let library = try PhoneLibrary(web: home.appendingPathComponent("Studio.app/Web"), directory: home)
            withExtendedLifetime(library) {
                print(library.server.mainURL.absoluteString)
                fflush(stdout)
                _ = readLine()
            }
        } catch PhoneLibrary.Failure.inUse {
            print("busy")
        } catch PhoneLibrary.Failure.address {
            print("invalid")
        }
    }
}
