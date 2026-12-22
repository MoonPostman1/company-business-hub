// Local worker. Read the reviewed snapshot, never OA credentials.
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
const {Workbook,SpreadsheetFile}=await import(createRequire(import.meta.url).resolve('@oai/artifact-tool',{paths:[join(process.env.RUNTIME_NODE_MODULES,'..')]}))
const {review:r,department,number,status}=JSON.parse(await readFile('trip.json','utf8'))
const {data:d,policy:p,budget:b}=r
const book=Workbook.create(),sheet=book.worksheets.add('出差预算')
sheet.showGridLines=false
const range=a=>sheet.getRange(a)
const fmt=(fill='#FFFFFF',color='#1F2328',bold=false,size=11)=>({fill,font:{name:'微软雅黑',size,color,bold},verticalAlignment:'center',wrapText:true})
const line=(row,value,style,height)=>{
  const span=range('A'+row+':F'+row)
  span.merge()
  range('A'+row).values=[[value]]
  span.format=style
  span.format.rowHeight=height
}
;[17,25,15,11,17,42].forEach((width,i)=>{range('ABCDEF'[i]+'1').format.columnWidth=width})
line(1,'  出差预算     /     '+(number||'草稿 · 未提交')+'    '+status,fmt('#1F6FEB','#FFFFFF',true,15),35)
line(2,'  出差人　'+r.applicant+'　'+department+'　'+r.grade+'　　 目的地　'+d.destination+'（'+p.tier+'）',fmt('#F6F8FA'),27)
line(3,'  行程　'+d.start_date+' 至 '+d.end_date+'　'+r.days+' 天 '+b.nights+' 晚　　 金额单位　元',fmt(),25)
line(4,'  事由　'+d.purpose,fmt(),Math.max(28,20*Math.ceil((d.purpose.length+6)/50)))
range('A5:F5').values=[['费用类型','明细','单价','数量','小计','依据']]
range('A5:F5').format={...fmt('#1F6FEB','#FFFFFF',true),horizontalAlignment:'center'}
range('A5:F5').format.rowHeight=26
const basis='《'+p.source.title+'》'
const amounts=[
  ['城市间交通',r.origin+' ⇄ '+d.destination+' · '+d.transport_mode,r.input.transport_budget?b.transport:p.fare,r.input.transport_budget?1:2,b.transport,basis+(r.input.transport_budget?'第六条，个人估价':'附表，单程参考价')],
  ['住宿',d.destination+' · 每晚',d.lodging_per_night,b.nights,b.lodging,basis+(r.over?'第四、七条，超标申请':'第四条，'+(r.input.lodging_per_night?'个人估价':'职级标准'))],
  ['市内交通',r.input.local_transport_budget?'全程合计':'每日上限',r.input.local_transport_budget?b.local:150,r.input.local_transport_budget?1:r.days,b.local,basis+'第五、六条']
]
const styleMoney=amounts.some(row=>!Number.isInteger(row[2]))?'#,##0.00':'#,##0'
for(const [i,[type,item,unit,count,,ref]] of amounts.entries()){
  const n=6+i,row=range('A'+n+':F'+n)
  row.values=[[type,item,unit,count,null,ref]]
  row.format=fmt(i%2?'#F6F8FA':'#FFFFFF')
  row.format.rowHeight=48
  range('E'+n).formulas=[['=ROUND(C'+n+'*D'+n+',2)']]
  range('C'+n).setNumberFormat(styleMoney)
  range('E'+n).setNumberFormat(styleMoney)
  range('C'+n+':D'+n).format.font.color=r.over&&i===1?'#D93025':'#1758AE'
}
range('A9:F9').format=fmt('#EAF2FF','#154580',true,12)
range('A9:F9').format.rowHeight=31
range('A9').values=[['合计']]
range('E9').formulas=[['=SUM(E6:E8)']]
range('E9').setNumberFormat(styleMoney)
const note=d.over_standard_reason?'  超标说明　'+d.over_standard_reason:'  预算仅用于出差申请，报销以实际发生的合规费用为准。'
line(10,note,fmt('#FFFFFF',r.over?'#D93025':'#525F70'),Math.max(30,20*Math.ceil(note.length/50)))
line(11,'  LZX科技 · '+department+' · 内部资料',fmt('#F6F8FA','#54677B',false,10),25)
book.recalculate()
if(Math.round(range('E9').values[0][0]*100)!==Math.round(b.total*100))throw Error('预算合计校验失败')
await (await SpreadsheetFile.exportXlsx(book)).save('budget.xlsx')
