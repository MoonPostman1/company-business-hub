import {createHash} from 'node:crypto'
import {today} from './expense.js'
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function snapshot(session,task,employee,draft,review,operation){
  if(!employee || draft?.employee!==employee || review?.state!=='ready' ||
    review.error || review.missing?.length || review.violations?.length || review.receipt)return
  const r=review.result
  if(!r?.policy || r.form_code!=='TRAVEL_EXPENSE'||r.submitted!==false ||
    r.trip_no!==draft.trip_no || r.version!==draft.version || !draft.items?.length ||
    draft.items.length!==r.items?.length)return
  const items=[]
  let amount=0
  for(const [i,item] of draft.items.entries()){
    const {type,date,amount:price,nights,invoice_no,invoice_title}=item
    const row=r.items[i]
    if(!invoice_no || !invoice_title || !date || !row?.has_invoice ||
       row.type!==type || row.date!==date || row.amount!==price || row.invoice_title!==invoice_title ||
       row.nights!==nights || !Number.isFinite(price) || price<=0 || (type==='住宿' && !(nights>0)))return
    items.push({type,date,amount:price,invoice_no,invoice_title,...(type==='住宿'?{nights}:{})})
    amount+=Math.round(price*100)
  }
  if(amount!==Math.round(r.total*100)||amount>5000000)return
  const data={trip_no:draft.trip_no,items}
  if(r.over_standard_approval_no)data.over_standard_approval_no=r.over_standard_approval_no
  const payload={form_code:r.form_code,data}
  const scope=hash([employee,operation,draft.trip_no])
  const digest=hash([session,task,employee,operation,draft.version,payload])
  return {scope,digest,amount,payload,version:draft.version,day:today()}
}
