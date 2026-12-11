// Draws the app icon: the suite's Target Planner mark (two overlapping frames, design/README.md in the
// suite home repo) in the planner's teal on the dark tile the suite's apps use. iOS rounds the corners
// itself, so the tile fills the square.
//
//     swift tools/make_icon.swift      → App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png

import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func color(_ hex: UInt32) -> CGColor {
    CGColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
}

let size = 1024
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
ctx.setFillColor(color(0x171b21))
ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))

// The mark is drawn on a 32-unit grid with y down (as the suite's SVG); it fills the middle 62 %.
let k = CGFloat(size) * 0.62 / 32
let origin = CGPoint(x: (CGFloat(size) - 32 * k) / 2, y: (CGFloat(size) - 32 * k) / 2)
func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> CGRect {
    // flip y: the context's origin is bottom left
    CGRect(x: origin.x + x * k, y: CGFloat(size) - origin.y - (y + h) * k, width: w * k, height: h * k)
}
ctx.setStrokeColor(color(0x3bb3a1))
ctx.setLineWidth(2.6 * k)
for r in [rect(4, 6, 14, 11), rect(14, 15, 14, 11)] {
    ctx.addPath(CGPath(roundedRect: r, cornerWidth: 1.5 * k, cornerHeight: 1.5 * k, transform: nil))
    ctx.strokePath()
}

let here = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().deletingLastPathComponent()
let out = here.appendingPathComponent("App/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png")
let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
CGImageDestinationFinalize(dest)
print("Wrote \(out.path)")
