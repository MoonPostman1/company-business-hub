import Foundation
import Vision
import PDFKit
import ImageIO

struct Page: Encodable {
    let text: String
    let source: String
    let uncertain: Bool
}
enum Failure: Error { case unreadable, tooManyPages, protectedPDF, largeImage }
let previewPage = CommandLine.arguments.count == 2 ? Int(CommandLine.arguments[1]) : nil

func recognize(_ image: CGImage) throws -> Page {
    if previewPage != nil {
        let bitmap = NSBitmapImageRep(cgImage: image)
        guard let data = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.86])
        else { throw Failure.unreadable }
        FileHandle.standardOutput.write(data)
        return Page(text: "", source: "preview", uncertain: false)
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    let observations = (request.results ?? []).sorted { $0.boundingBox.midY > $1.boundingBox.midY }
    var lines = [[VNRecognizedTextObservation]]()
    var uncertain = observations.isEmpty
    for box in observations {
        if let base = lines.last?.first?.boundingBox,
           abs(box.boundingBox.midY - base.midY) < min(base.height, box.boundingBox.height) * 0.52 {
            lines[lines.count-1].append(box)
        } else { lines.append([box]) }
    }
    let text = lines.map { line in
        line.sorted { $0.boundingBox.minX < $1.boundingBox.minX }.compactMap { box -> String? in
            guard let candidate = box.topCandidates(1).first else { return nil }
            if candidate.confidence < 0.7 { uncertain = true }
            return candidate.string
        }.joined(separator: "  ")
    }.joined(separator: "\n")
    return Page(text: String(text.prefix(22000)), source: "OCR", uncertain: uncertain)
}

func read(_ data: Data) throws -> [Page] {
    if data.starts(with: Data("%PDF-".utf8)) {
        guard let pdf = PDFDocument(data: data) else { throw Failure.unreadable }
        if pdf.isLocked { throw Failure.protectedPDF }
        guard (1...6).contains(pdf.pageCount) else { throw Failure.tooManyPages }
        let indices = previewPage.map { [$0] } ?? Array(0..<pdf.pageCount)
        return try indices.map { i in
            try autoreleasepool {
                guard let page = pdf.page(at: i) else { throw Failure.unreadable }
                let text = page.string ?? ""
                if previewPage == nil && text.count > 28 && text.range(of: "发票|行程单|价税合计|电子客票", options: .regularExpression) != nil &&
                    text.range(of: "[0-9]{5,}", options: .regularExpression) != nil {
                    return Page(text: String(text.prefix(22000)), source: "PDF", uncertain: false)
                }
                let size = page.bounds(for: .mediaBox).size
                let scale = 2700 / max(size.width, size.height)
                guard scale.isFinite, scale > 0, min(size.width,size.height)*scale > 10 else { throw Failure.unreadable }
                let rendered = page.thumbnail(of: NSSize(width:size.width*scale,height:size.height*scale), for: .mediaBox)
                guard let image = rendered.cgImage(forProposedRect:nil,context:nil,hints:nil) else { throw Failure.unreadable }
                return try recognize(image)
            }
        }
    }
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          CGImageSourceGetCount(source) == 1,
          let meta = CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],
          let w = meta[kCGImagePropertyPixelWidth] as? Int, let h = meta[kCGImagePropertyPixelHeight] as? Int,
          w > 0, h > 0 else { throw Failure.unreadable }
    guard w <= 18000, h <= 18000, w*h <= 65000000 else { throw Failure.largeImage }
    let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true,
        kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:3000]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary) else { throw Failure.unreadable }
    return [try recognize(image)]
}
do {
    let pages = try read(FileHandle.standardInput.readDataToEndOfFile())
    if previewPage == nil { FileHandle.standardOutput.write(try JSONEncoder().encode(pages)) }
} catch {
    FileHandle.standardError.write(Data(String(describing:error).utf8))
    exit(1)
}
