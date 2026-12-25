// SPDX-License-Identifier: LGPL-2.1-or-later
import WebKit

enum MediaCapturePermission {
    typealias Origin = (scheme: String, host: String, port: Int)

    // Only WebKit can ask for consent. The player never needs microphone-only access.
    static func decision(type: WKMediaCaptureType, mainFrame: Bool, origin: Origin, frameOrigin: Origin,
                         frameURL: URL?, pageURL: URL?, playerURL: URL) -> WKPermissionDecision {
        // A deck or panel link can change the fragment without navigating away.
        func isPlayer(_ url: URL?) -> Bool {
            guard let url else { return false }
            return url == playerURL || url.absoluteString.hasPrefix(playerURL.absoluteString + "#")
        }
        guard mainFrame, let port = playerURL.port, port > 0,
              origin == ("http", "127.0.0.1", port), frameOrigin == origin,
              isPlayer(frameURL), isPlayer(pageURL) else { return .deny }
        switch type {
        case .camera, .cameraAndMicrophone: return .prompt
        case .microphone: return .deny
        @unknown default: return .deny
        }
    }
}
