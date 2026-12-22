import AppKit

// Reuse the hub's sail motif at every native icon size.
let iconset = URL(fileURLWithPath: CommandLine.arguments[1])
for size in [16, 32, 128, 256, 512] {
    for scale in 1...2 {
        let n = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: n, pixelsHigh: n, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        let context = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.current = context
        let k = CGFloat(n) / 1024
        context.cgContext.scaleBy(x: k, y: k)
        let bg = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 187, yRadius: 187)
        let shadow = NSShadow()
        shadow.shadowOffset = NSSize(width:0, height: -CGFloat(n)*0.014)
        shadow.shadowBlurRadius = CGFloat(n)*0.024
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.24)
        NSGraphicsContext.saveGraphicsState()
        shadow.set()
        NSColor(calibratedRed:0.03, green:0.26, blue:0.27, alpha:1).setFill()
        bg.fill()
        NSGraphicsContext.restoreGraphicsState()
        NSGradient(starting: NSColor(calibratedRed:0.05,green:0.21,blue:0.23,alpha:1),
                   ending: NSColor(calibratedRed:0.03,green:0.51,blue:0.42,alpha:1))!.draw(in: bg,angle:65)
        func shape(_ points: [(Int,Int)], _ fill: NSColor) {
            let p = NSBezierPath()
            for (i,v) in points.enumerated() {
                let pt = NSPoint(x:v.0, y:v.1)
                if i == 0 { p.move(to:pt) } else { p.line(to:pt) }
            }
            p.close()
            fill.setFill()
            p.fill()
        }
        shape([(220,366),(480,808),(480,366)], .white)
        shape([(544,366),(544,707),(804,366)], NSColor(calibratedRed:0.51,green:0.94,blue:0.81,alpha:1))
        shape([(208,320),(816,320),(690,233),(334,233)], .white)
        context.flushGraphics()
        NSGraphicsContext.restoreGraphicsState()
        let name = "icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
        try bitmap.representation(using:.png,properties:[:])!.write(to:iconset.appendingPathComponent(name))
    }
}
