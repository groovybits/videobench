// SPDX-License-Identifier: LGPL-2.1-or-later
// From desktop/ios run xcrun swift app-icon.swift. Use the same approved
// transparent console as About. Preserve its proportions and visible edges.
import CoreGraphics
import Foundation
import ImageIO

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().standardizedFileURL
let lab = root.appendingPathComponent("../../lab", isDirectory: true)
let art = lab.appendingPathComponent("videobench/studio.webp")
let dock = root.appendingPathComponent("../macos/Artwork/VideoBench.iconset", isDirectory: true)
guard let input = CGImageSourceCreateWithURL(art as CFURL, nil),
      let console = CGImageSourceCreateImageAtIndex(input, 0, nil),
      console.width == 1600, console.height == 900,
      let color = CGColorSpace(name: CGColorSpace.sRGB)
else { fatalError("Cannot load the 1600 × 900 Perception Studio mosaic.") }

// The source includes transparent side margins. Leave the console inside
// the system mask with room for a soft shadow under the bottom deck.
func render(_ destination: URL, size: Int, mac: Bool = false) {
    let alpha: CGImageAlphaInfo = mac ? .premultipliedLast : .noneSkipLast
    guard let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: color, bitmapInfo: alpha.rawValue)
    else { fatalError("Cannot allocate the app icon.") }
    let n = CGFloat(size)
    context.scaleBy(x: n / 1024, y: n / 1024)
    if mac {
        context.translateBy(x: 100, y: 100)
        context.scaleBy(x: 824 / 1024, y: 824 / 1024)
        let mask = CGPath(roundedRect: CGRect(x: 0, y: 0, width: 1024, height: 1024),
                          cornerWidth: 224, cornerHeight: 224, transform: nil)
        context.addPath(mask)
        context.clip()
    }
    let colors: [CGFloat] = [0.14, 0.32, 0.33, 1, 0.042, 0.107, 0.129, 1, 0.024, 0.044, 0.075, 1]
    let backdrop = CGGradient(colorSpace: color, colorComponents: colors, locations: [0, 0.58, 1], count: 3)!
    context.drawLinearGradient(backdrop, start: CGPoint(x: 0, y: 1024), end: .zero, options: [])
    context.interpolationQuality = .high
    context.setShadow(offset: CGSize(width: 0, height: -n * 0.014), blur: n * 0.025,
                      color: CGColor(gray: 0, alpha: 0.62))
    context.draw(console, in: CGRect(x: -48, y: 197, width: 1120, height: 630))
    guard let image = context.makeImage(),
          let writer = CGImageDestinationCreateWithURL(destination as CFURL, "public.png" as CFString, 1, nil)
    else { fatalError("Cannot open the icon destination.") }
    CGImageDestinationAddImage(writer, image, nil)
    guard CGImageDestinationFinalize(writer) else { fatalError("Cannot save the icon.") }
}

render(root.appendingPathComponent("Artwork.xcassets/AppIcon.appiconset/AppIcon.png"), size: 1024)
render(lab.appendingPathComponent("touch-icon.png"), size: 180)
render(lab.appendingPathComponent("videobench/studio-icon.png"), size: 512)
for size in [16, 32, 128, 256, 512] {
    let stem = "icon_\(size)x\(size)"
    render(dock.appendingPathComponent(stem + ".png"), size: size, mac: true)
    render(dock.appendingPathComponent(stem + "@2x.png"), size: size * 2, mac: true)
}
