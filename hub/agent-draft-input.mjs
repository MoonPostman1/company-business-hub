import {I,allowed} from './core.mjs'
import {requestKinds} from './agent-queries.mjs'
import {categories} from './knowledge.mjs'

const actions={invoice:'expense',contract:'contract',accept:'accept',customer:'customer',policy:'policy'}
const photoActions=['progress','warehouse','leave','checkin']
const requestId=/\b(?:REQ-[\w-]+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\b/i
export const withoutRequestId=q=>q.replace(requestId,' ')
const financeAction=q=>q.match(/减免|催收|开票|核销/)?.[0]||(/回款|到账|收款|又回了|收到/.test(q)?'核销':undefined)
const label=(q,re)=>q.match(re)?.[1]?.trim()
const remark=q=>label(q,/(?:驳回原因|质检说明|修改说明|校正说明|维修说明|修复说明|处理说明|跟进纪要|跟进内容|催收记录|审批意见|备注|说明|纪要|意见)[为是:：\s]*([^，,。；;]+)/)
const tail=q=>label(q,/[，,：:；;]\s*([^，,：:；;。]+)[。]?$/)
const includes=(q,x)=>q.includes(x.name)||q.toUpperCase().includes(x.id.toUpperCase())
import {amountIn as money} from './business-input.mjs'
export const expenseReason=q=>label(q,/((?:住宿|酒店|打车|出租车|网约车|交通|机票|高铁|招待|办公用品|办公|餐饮)费?)/)
export const expenseHistory=q=>/报销.{0,6}(?:多少|几笔)|之前的报销|报销历史|历史报销/.test(q)&&!/制度|上限|标准|能报|可报|查询申请|审批/.test(q)
const voucher=q=>label(q,/(?:流水|凭证|回单)(?:编号|号码|号)?[为是:：\s]*([a-z0-9._-]+)/i)
const promptForApproval=/同意|驳回|审批通过|批准|质检合格|通过审批|赔偿核价|维修分摊|个人承担/
const quality=q=>q.match(/人为损坏不可修|人为损坏可修|正常损耗可修|正常损耗报废|遗失|(?<!不)合格/)?.[0]

// Only explicit commands take priority over the existing read routes.
export function draftIntent(q,prev,file){
  if(file&&actions[file.kind])return actions[file.kind]
  if(file?.kind==='photo'){
    if(/打卡|签到|签退/.test(q))return 'checkin'
    if(/请假|病假|年假|事假/.test(q))return 'leave'
    if(/归库|维修|领用|报修|遗失|转交/.test(q))return 'warehouse'
    return photoActions.includes(prev?.action)?prev.action:'progress'
  }
  if(/^(?:查询?|查看|看看|有哪些|谁|怎么|如何|为什么|哪些|搜索|导出|我的|最近有哪些)|(?:吗|多少|哪些|有没有|是否|谁批|被驳回|为什么|什么原因|审批记录|审批历史|驳回意见|驳回原因是什么|[？?])/.test(q))return
  if(/(?:花了|打车|住宿|交通).*(?:帮我报了|帮我报掉|报一下|帮忙报了)/.test(q))return 'expense'
  if(prev?.action==='policy'&&prev.missing?.length&&categories.some(k=>q.includes(k)))return 'policy'
  if(prev?.action==='review'&&prev.missing?.length&&/报价|核价|分摊|承担|质检|驳回原因|审批意见/.test(q))return 'review'
  if(/(?:发布|导入|上传|新增).*(?:制度|政策|规定|经验案例)|制度.*(?:发布|导入)/.test(q))return 'policy'
  if(/(?:校正|更正|修正).{0,25}(?:报销|票据|发票|金额|抬头|REQ-)|(?:报销|票据|发票).{0,20}(?:校正|更正|修正)|财务校正/i.test(q))return 'correct'
  if(/(?:登记|录入|提交|确认|补录|办理).{0,24}打款|打款.{0,24}(?:流水|凭证|回单)|^给.+报销打款/.test(q)&&!/待打款/.test(q))return 'payout'
  if(/(?:记录|新增|添加|登记|补充).*跟进(?:纪要|记录|内容)|(?:聊|联系|沟通|拜访).*(?:记一下|记下来|记录一下)/.test(q))return 'follow'
  if((promptForApproval.test(q)&&!/(?:已|被|待)(?:同意|批准|驳回)|驳回的|同意的/.test(q))||
    /^(?:请|帮我|我要)?(?:审批|审核)(?!记录|历史|中心|进度|列表|意见|中|状态)|质检.{0,12}(?:损耗|损坏|遗失)|(?:损耗|赔偿).{0,8}核价/.test(q))return 'review'
  if(/终止/.test(q)&&!/已终止|终止的项目|终止记录/.test(q))return 'terminate'
  if(/离职/.test(q)&&!/已离职|离职流程|离职记录/.test(q))return 'departure'
  if(/午休|围栏|假日|补班|工作日历|调班|节假|休息日/.test(q)&&/改|增|设|更新|调整|关闭|取消|添加|启用|配置为/.test(q))return 'calendar'
  if(/(?:记录|新增|添加|写|登记|补充|记一?条|记个).*跟进|跟进(?:纪要|记录)?[，,：:]|^跟进.+[，,：:]|^给.*跟进/.test(q))return 'follow'
  if(/核销赔偿|赔偿核销|修复|(?<!已)入库/.test(q)&&!/记录|情况|待入库/.test(q))return 'warehouse'
  if(/排期|分配成员|分配实施/.test(q)&&!/通知|消息|列表|情况|记录|计划如何|排期是|排期呢/.test(q))return 'schedule'
  if(/(?:提交|上传|登记|录入).*合同|签约.*(?:尾款|账期|金额)|合同.*(?:账期|尾款\s*\d+%)/.test(q))return 'contract'
  if(/(?:提交|上传|申请|发起).*验收/.test(q))return 'accept'
  if(/(?:现场汇报|汇报.*进度|更新进度|提交进度|进度.*[%％])/.test(q)&&!/最近|最新|记录/.test(q))return 'progress'
  if(/未开票|待开票|催收记录|催收跟进|开票状态|待催收|未核销|已减免/.test(q))return
  if(/收到.{0,28}(?:万|千|百|元)/.test(q)&&/银行流水|流水号|回单|收款凭证|尾款|首款/.test(q)&&!/发票|报销|通知|提醒/.test(q))return 'finance'
  if(/核销|减免|催收|开票(?!日期)|(?:登记|录入).*(?:回款|收款|到账)|(?:回款|到账|又回了|收款)(?:了)?[\s¥￥负+\-]*[零一二两三四五六七八九十壹贰叁肆伍陆柒捌玖拾０-９\d]/.test(q)&&!/制度|流程|规则|报销|查询|记录$|情况|明细|催收人/.test(q))return 'finance'
  if(prev?.missing?.length&&!/重新|申请|新建|查询|我要|帮我|提交|撤回|报销|打卡|签到|请假/.test(q)&&
    ['review','correct','payout','follow','terminate','departure','calendar','policy','finance','schedule','contract','accept','warehouse','expense'].includes(prev.action))return prev.action
}

function ticket(q,put){
  put('invoice_no',label(q,/(?:发票号码?|开票号码?|票号|票据号码?)[为是改成:：\s]*([a-z0-9-]+)/i))
  put('invoice_code',label(q,/(?:发票代码|票据代码|代码)[为是改成:：\s]*([a-z0-9-]+)/i))
  put('invoice_title',label(q,/(?:抬头|购买方(?:名称)?)[为是改成:：\s]*([^，,。；;\s]+?)(?=税号|发票|金额|[，,。；;\s]|$)/))
  put('tax_id',label(q,/(?:税号|纳税人识别号)[为是改成:：\s]*([a-z0-9-]+)/i))
}
function calendar(q,dates,put){
  const times=[...q.matchAll(/(\d{1,2})[:：](\d\d)/g)].map(m=>m[1].padStart(2,'0')+':'+m[2])
  put('lunch_start',times[0])
  put('lunch_end',times[1])
  const groups=q.split(/(?=法定假日|节假日|补班|调班|工作日(?!历))/).filter(Boolean)
  for(const [key,re] of [['holidays',/假日|休息日/],['workdays',/补班|调班|工作日(?!历)/]]){
    if(!re.test(q))continue
    const subset=groups.filter(g=>re.test(g)).join(' ')
    const values=dates.map(t=>t.date).filter(x=>subset.includes(x))
    put(key,values.length?values:dates.map(t=>t.date))
  }
  if(/关闭|取消|停用/.test(q)&&/围栏/.test(q))put('clear_fence',true)
  else if(/纬度|经度|围栏|半径/.test(q)){
    put('clear_fence',false)
    put('lat',label(q,/纬度[为是:：\s]*(-?\d+(?:\.\d+)?)/))
    put('lng',label(q,/经度[为是:：\s]*(-?\d+(?:\.\d+)?)/))
    put('radius',label(q,/半径[为是改成:：\s]*(\d+)/))
  }
}

export function fillLocalDraft(a,d,{q,s,u,context,dates,materials}){
  const put=(k,x)=>{if(x!=null&&x!=='')d[k]=x}
  const [from,to]=dates
  const missing=context?.missing||[]
  const withoutId=withoutRequestId(q)
  const people=s.users.filter(x=>!x.disabled&&includes(withoutId,x))
  const person=people.length===1?people[0].id:people[0]?.name
  const number=['finance','review','correct','contract','expense','warehouse'].includes(a)?money(withoutId,missing.length===1):undefined
  const why=label(q,/(?:原因|事由|因为|减免说明|终止理由)[为是:：\s]*([^，,。；;]+)/)
  const last=tail(q)
  const text=last&&!/金额|报价|核价|个人承担|分摊|凭证|流水|票号|\d+元|^(同意|驳回|合格)$/.test(last)?last:undefined
  if(['review','correct','payout'].includes(a)){
    put('apply_id',q.match(requestId)?.[0])
    const applicant=label(q,/(?:申请人|经办人)[为是:：\s]*([\u4e00-\u9fa5]{2,4}|[a-z]\d+)/i)||
      label(q,/(?:同意|驳回|批准|审批)([\u4e00-\u9fa5]{2,3}|[a-z]\d+)的(?:请假|加班|报销|补签|设备|维修|立项|验收|合同)/i)
    put('applicant',person||(/(?:同意|驳回|审批)(?:我|本人)(?:发起|提交)?的(?!待办|待审)/.test(q)?u.id:
      !/提交|刚刚|项目|待办|^我$/.test(applicant)?applicant:undefined))
    if(a==='review'){
      if(!context?.fields?.apply_id)put('kind',requestKinds.find(k=>q.includes(k))||
        (/赔偿/.test(q)?'资产损耗赔偿':/归库质检/.test(q)?'设备归库':undefined))
      put('decision',/驳回|不同意/.test(q)?'驳回':/同意|批准|审批通过|通过审批|质检|核价|个人承担|分摊/.test(q)?'同意':undefined)
      put('quality',quality(q))
      const detail=text&&!quality(text)&&!/质检|同意|驳回/.test(text)?text:undefined
      put('note',why||remark(q)||detail)
      put('amount',number)
      if(/个人承担|分摊|负担|承担/.test(q)||missing.includes('share'))put('share',number)
    }else if(a==='payout')put('voucher',voucher(q))
    else{
      ticket(q,put)
      put('note',remark(q)||label(q,/(?:校正|修改)原因[为是:：\s]*([^，,。]+)/))
      if(!/(校正|修改)原因/.test(q))put('reason',why)
      else delete d.reason
      put('date',from?.date)
      put('amount',number)
    }
  }else if(a==='follow'){
    const customers=s.customers.filter(c=>includes(q,c)||q.includes(c.company))
    const company=customers.find(c=>q.includes(c.company))?.company
    put('customer_id',customers.find(c=>q.toUpperCase().includes(c.id.toUpperCase()))?.id||q.match(/\bC\d{3,}\b/i)?.[0])
    put('company_name',company)
    put('customer_name',customers.find(c=>q.includes(c.name))?.name)
    const conversation=q.match(/(?:聊了一下|聊了|沟通过|联系了|拜访了)[，,。]?(.+?)[，,。]?(?:帮我|请)?(?:记一下|记录一下|记下来)/)?.[1]
    put('note',remark(q)||conversation||last)
    put('opportunity_stage',label(q,/商机(?:阶段)?[为是:：\s]*(初步接触|需求确认|报价|洽谈|成交|暂停)/))
    if(/下次|下回|再次联系/.test(q))put('next_contact',dates.at(-1)?.date)
  }else if(a==='departure')put('target_user_id',person||q.match(/\b[A-Z]\d{2,}\b/i)?.[0])
  else if(a==='terminate')put('reason',why||text)
  else if(a==='calendar')calendar(q,dates,put)
  else if(a==='policy'){
    put('title',label(q,/《([^》]+)》/)||label(q,/(?:标题|制度名(?:称)?)[为是:：\s]*([^，,。\s]+)/))
    put('policy_category',q.includes('经验案例')?'经验案例':categories.find(k=>q.includes(k)))
    put('version',label(q,/(?:版本号?|版次)[为是:：\s]*([\w.-]+)/)||q.match(/\bv\d+(?:\.\d+)*/i)?.[0])
    if(/生效/.test(q))put('effective',from?.date)
    put('content',label(q,/(?:正文|内容)[为是:：\s]*([\s\S]+)/))
  }else if(a==='schedule'){
    if(/结束|完工/.test(q)&&!to&&!/开始|开工/.test(q))put('end',from?.date)
    else{put('start',from?.date);put('end',to?.date)}
    const members=people.filter(p=>allowed(p,I))
    if(members.length)d.members=[...new Set(members.map(p=>q.includes(p.name)?p.name:p.id))]
    if(!to&&missing.includes('end')&&!missing.includes('start')&&from&&!/开始|开工/.test(q)){
      d.start=context.fields.start
      d.end=from.date
    }
  }else if(a==='finance'){
    put('action',financeAction(q))
    put('bill_id',q.match(/首款|尾款|P\d+-(?:A|T)/i)?.[0])
    put(d.action==='开票'?'invoice_amount':'received_amount',number)
    put('voucher',voucher(q))
    ticket(q,put)
    if(d.action==='催收')put('note',remark(q)||text||label(q,/催收[，,:：\s]+(.+)/))
    if(d.action==='减免')put('reason',why||text)
  }else if(a==='contract'){
    put('amount',number)
    put('tail_percent',label(q,/尾款(?:比例)?[为是:：\s]*(\d+)\s*[%％]/))
    put('days',label(q,/账期[为是:：\s]*(\d+)\s*天?/))
    put('first_due',from?.date)
  }else if(a==='accept')put('date',from?.date)
  else if(a==='expense'){
    ticket(q,put)
    put('amount',number)
    put('reason',why||expenseReason(q))
  }else if(a==='warehouse'){
    put('action_type',/核销赔偿|赔偿核销/.test(q)?'核销赔偿':/修复/.test(q)?'修复':/入库/.test(q)?'入库':undefined)
    const sku=label(q,/(?:SKU[为是:：\s]*)([\w.-]+)/i)||q.match(/\bMAT-[\w.-]+/i)?.[0]
    const sn=label(q,/\bSN[为是:：\s]*([\w.-]+)/i)||q.match(/\bEQ-[\w.-]+/i)?.[0]
    if(sku||sn){delete d.sku;delete d.asset_sn;put('sku',sku);put('asset_sn',sn)}
    put('qty',label(q,/数量[为是:：\s]*(\d+)/))
    if(/计划归还|预计归还|归还日|还到/.test(q))put('due',dates.at(-1)?.date)
    if(d.action_type==='入库'){
      put('min_stock',label(q,/安全库存[为是:：\s]*(\d+)/))
      put('cost',number)
      put('name',label(q,/(?:物资名|名称|品名)[为是:：\s]*([^，,。\s]+)/)||materials[0]?.name||
        label(q,/(?:入库(?:设备|耗材)?|(?:EQ|MAT)-[\w.-]+)[，,\s]*([\u4e00-\u9fa5]{2,20})(?=[，,\s]|$)/i))
    }else if(d.action_type==='修复')put('note',remark(q)||text)
    else if(d.action_type==='核销赔偿')put('voucher',voucher(q))
    else if(d.action_type==='转交'&&person!==u.id)put('target_user_id',person)
    else if(d.action_type==='维修')put('amount',number)
  }
  if(missing.length===1){
    const key=missing[0]
    if(!d[key]&&['note','reason','voucher','name','invoice_title','invoice_no','invoice_code','version','title','content'].includes(key)&&
      !(a==='review'&&key==='note'&&(quality(q)||/^(?:同意|驳回|批准)/.test(q))))put(key,q)
    if(['amount','received_amount','share','cost','qty','tail_percent','days'].includes(key))put(key,number||label(q,/^(\d+(?:\.\d+)?)\s*[%％天]?$/))
  }
}

// A quotation, an inspection verdict and the observed damage are separate
// evidence. A generated explanation is never an inspection by the holder.
export function inspectionEvidence(d,{q,context,selection}){
  if(selection)return
  const prior=context?.action==='review'&&context.fields?.apply_id===d.apply_id?context.fields:{}
  const input=withoutRequestId(q).trim()
  const quote=money(input)||(/^\d+(?:\.\d{1,2})?$/.test(input)&&context?.missing?.includes('amount')?input:undefined)
  const verdict=quality(input)||prior.quality
  const explicit=remark(input)||label(input,/(?:损坏情况|故障|原因)[为是:：\s]*([^，,。；;]+)/)
  const detail=input.split(/[,，;；。]/).map(x=>x.trim()).find(x=>x&&
    !/同意|驳回|审批|归库|质检|报价|维修费|金额|^\d|元$|^改为$|^确认|^继续|^好$|^可以$|^补充$|^请问|[？?]/.test(x)&&
    !quality(x)&&(context?.missing?.includes('note')||d.note===x))
  const candidate=explicit||detail
  const note=candidate&&!/^(?:维修)?(?:报价|价格|金额)?[为是:：\s￥¥]*\d+(?:\.\d+)?\s*元?$|^(?:质检)?(?:人为损坏(?:不?可修)?|正常损耗(?:可修|报废)?|遗失|合格)$/.test(candidate)?candidate:prior.note
  for(const [key,value] of Object.entries({quality:verdict,amount:quote??prior.amount,note})){
    if(value==null||value==='')delete d[key]
    else d[key]=value
  }
}
