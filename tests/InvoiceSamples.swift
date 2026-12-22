import AppKit
// Local QA samples only. No OA requests.
let dir = URL(fileURLWithPath:CommandLine.arguments[1])
let image = NSImage(size:NSSize(width:1500,height:1000))
image.lockFocus()
NSColor.white.setFill()
NSRect(x:0,y:0,width:1500,height:1000).fill()
let lines = ["电子发票   测试样张", "发票号码：12345678901234567890","购买方名称：LZX科技有限公司",
 "费用日期：2026年12月08日", "服务名称：住宿费  2晚","价税合计（小写）：￥1,180.00","销售方名称：测试酒店有限公司"]
for (i,line) in lines.enumerated(){
    (line as NSString).draw(at:NSPoint(x:80,y:860-115*i),withAttributes:[.font:NSFont.systemFont(ofSize:50),.foregroundColor:NSColor.black])
}
image.unlockFocus()
let rep = NSBitmapImageRep(data:image.tiffRepresentation!)!
for (fmt,ext) in [(NSBitmapImageRep.FileType.png,"png"),(.jpeg,"jpg")] {
    try rep.representation(using:fmt,properties:[:])!.write(to:dir.appendingPathComponent("sample."+ext))
}
for scan in [true,false] {
    var bounds=CGRect(x:0,y:0,width:1500,height:1000)
    let path=dir.appendingPathComponent(scan ? "scan.pdf":"sample.pdf")
    let pdf=CGContext(path as CFURL,mediaBox:&bounds,nil)!
    pdf.beginPDFPage(nil)
    if scan { pdf.draw(rep.cgImage!,in:bounds) }
    else {
        NSGraphicsContext.current=NSGraphicsContext(cgContext:pdf,flipped:false)
        for (i,line) in lines.enumerated(){
            (line as NSString).draw(at:NSPoint(x:80,y:860-115*i),withAttributes:[.font:NSFont.systemFont(ofSize:50),.foregroundColor:NSColor.black])
        }
        NSGraphicsContext.current=nil
    }
    pdf.endPDFPage()
    pdf.closePDF()
}
