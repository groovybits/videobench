// SPDX-License-Identifier: LGPL-2.1-or-later
import WebKit

// Pure decisions only. No camera, microphone, window or listening socket.
typealias Origin = MediaCapturePermission.Origin
let trusted: Origin = ("http", "127.0.0.1", 59001)
let player = URL(string: "http://127.0.0.1:59001/session/lab/videobench/index.html")!
func decision(_ type: WKMediaCaptureType = .camera, main: Bool = true,
              origin: Origin = trusted, frameOrigin: Origin = trusted,
              frame: URL? = player, page: URL? = player) -> WKPermissionDecision {
    MediaCapturePermission.decision(type: type, mainFrame: main, origin: origin, frameOrigin: frameOrigin,
                                    frameURL: frame, pageURL: page, playerURL: player)
}

precondition(decision() == .prompt)
precondition(decision(.cameraAndMicrophone, page: URL(string: player.absoluteString + "#signals")) == .prompt)
precondition(decision(.microphone) == .deny)
precondition(decision(main: false) == .deny)
precondition(decision(frame: nil) == .deny && decision(page: nil) == .deny)
for other in [("https", trusted.host, trusted.port), ("http", "localhost", trusted.port),
              ("http", trusted.host, trusted.port + 1)] {
    precondition(decision(origin: other, frameOrigin: other) == .deny)
    precondition(decision(origin: other) == .deny && decision(frameOrigin: other) == .deny)
}
for (old, new) in [("session", "expired"), ("index.html", "tools.html"), ("index.html", "index.html.bak"),
                   ("index.html", "%69ndex.html"), ("127.0.0.1", "user@127.0.0.1"), (":59001", ":59002")] {
    let other = URL(string: player.absoluteString.replacingOccurrences(of: old, with: new))!
    precondition(decision(frame: other) == .deny && decision(page: other) == .deny)
}
print("PASS camera and optional microphone prompt, restricted to the session player and main frame")
