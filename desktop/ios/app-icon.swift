// SPDX-License-Identifier: LGPL-2.1-or-later
// Run from desktop/ios with: xcrun swift app-icon.swift
// The Mac master includes a transparent margin for the Dock. Fill the
// iOS canvas with the same dark ink, leaving the final mask to the system.
import CoreGraphics
import Foundation
import ImageIO

let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let master = directory.appendingPathComponent("../macos/Artwork/VideoBench.iconset/icon_512x512@2x.png")
let output = directory.appendingPathComponent("Artwork.xcassets/AppIcon.appiconset/AppIcon.png")
let size = 1024
guard let input = CGImageSourceCreateWithURL(master as CFURL, nil),
      let icon = CGImageSourceCreateImageAtIndex(input, 0, nil),
      icon.width == size, icon.height == size,
      let tile = icon.cropping(to: CGRect(x: 164, y: 164, width: 696, height: 696)),
      let color = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                              bytesPerRow: 0, space: color, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
else { fatalError("Cannot load the VideoBench icon master") }
let canvas = CGRect(x: 0, y: 0, width: size, height: size)
context.setFillColor(red: 0.059, green: 0.122, blue: 0.141, alpha: 1)
context.fill(canvas)
context.interpolationQuality = .high
context.draw(tile, in: canvas)
guard let image = context.makeImage(),
      let png = CGImageDestinationCreateWithURL(output as CFURL, "public.png" as CFString, 1, nil)
else { fatalError("Cannot open iOS icon destination") }
CGImageDestinationAddImage(png, image, nil)
guard CGImageDestinationFinalize(png) else { fatalError("Cannot save the iOS icon") }
