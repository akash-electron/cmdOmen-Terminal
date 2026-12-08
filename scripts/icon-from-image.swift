// Renders a square logo into a 1024px macOS app icon: a rounded tile with the
// standard 100px margin, the logo's centre filling the tile.
// Usage: swift scripts/icon-from-image.swift <source image> <output png>
import AppKit

let args = CommandLine.arguments
guard args.count == 3, let source = NSImage(contentsOfFile: args[1]),
      let cg = source.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  FileHandle.standardError.write("usage: icon-from-image <source> <output.png>\n".data(using: .utf8)!); exit(1)
}
let size = 1024, tile = CGRect(x: 100, y: 100, width: 824, height: 824)
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.interpolationQuality = .high
let path = CGPath(roundedRect: tile, cornerWidth: 185, cornerHeight: 185, transform: nil)
ctx.addPath(path); ctx.clip()
ctx.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1)); ctx.fill(tile)
// Keep the central 84% of the source so its outer ring sits just inside the tile.
let side = Double(min(cg.width, cg.height)) * 0.84
let crop = CGRect(x: (Double(cg.width) - side) / 2, y: (Double(cg.height) - side) / 2, width: side, height: side)
ctx.draw(cg.cropping(to: crop)!, in: tile)
let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[2]))
