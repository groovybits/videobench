// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// The loopback port changes on relaunch. Remember only the operator's
// preferred local tag, never an endpoint, prompt, report or authorization.
enum OllamaChoice {
    private static let key = "VideoBench.preferredOllamaTag"

    private static func allowed(_ tag: String) -> Bool {
        tag.utf8.count <= 160 && !tag.lowercased().contains("cloud") &&
        !tag.contains("..") && !tag.contains("//") &&
        tag.filter({ $0 == ":" }).count <= 1 &&
        tag.range(of: #"\A[A-Za-z0-9][A-Za-z0-9._:/-]*\z"#, options: .regularExpression) != nil
    }

    static func handle(_ data: [String: Any], defaults: UserDefaults) -> String? {
        guard data["op"] as? String == "ollamaChoice" else { return nil }
        if data.count != 1 {
            guard data.count == 2, let tag = data["tag"] as? String else { return nil }
            if tag.isEmpty {
                defaults.removeObject(forKey: key)
            } else {
                guard allowed(tag) else { return nil }
                defaults.set(tag, forKey: key)
            }
        }
        guard let tag = defaults.string(forKey: key), allowed(tag) else { return "" }
        return tag
    }
}
