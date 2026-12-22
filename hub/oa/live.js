import {pathToFileURL} from 'node:url'
import {isKey,tripKey} from './trip.js'
import {validateTrip,findTrip,canRecheckTrip} from './trip-service.js'
import {randomUUID} from 'node:crypto'
import {snapshot} from './snapshot.js'
import {today} from './expense.js'
import {connectOA,writeIssue} from './oa-client.js'
import {digest} from './oa-ledger.js'
import {expense,submit,withdraw,readOwner,ownDetail,summary,checkExpense,isExpense,isTrip,
  finalStatus,scopeOf,detailSignature,signature,withdrawalSignature,requireFact,SafetyStop} from './oa-records.js'

// The host writes through the direct MCP client. Reuse the installed guard's
// pre-execution decision here as well as the Harness tool pipeline.
export async function writeGuard(path,tool){
  const guard=await import(pathToFileURL(path))
  let inspect
  guard.apply({on(name,handler){if(name==='tools/pre-execute')inspect=handler}})
  const decision=await inspect({name:tool},async()=>null)
  requireFact(decision?.kind==='ask','写入保护未生效，已停止操作。')
}
const blocked=reason=>({state:'blocked',reason})
const unknown=(op,no)=>({state:'unknown',reason:'OA 结果暂时无法唯一确认，已冻结本次操作，不会重发。请稍后查询或联系管理员。',
  query:(op===withdraw?'查询撤回结果 ':'查询提交结果 ')+no})
const label=op=>op===withdraw?'撤回':'提交'
const fixed=n=>Number(n).toFixed(2)
const safe=s=>String(s??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')
function prompt(plan,me){
  const banner='真实课堂 OA · '+safe(me.姓名)+'（'+safe(me.工号)+'）'
  if(plan.op===withdraw)return [banner,'撤回审批中的'+(isExpense(plan.no)?'差旅报销':'出差申请')+' '+plan.no,
    safe(plan.detail.title)+' · ¥'+fixed(plan.detail.amount),'当前审批人：'+safe(plan.detail.current_approver||'OA 未提供'),
    '撤回原因：'+safe(plan.reason),
    '允许一次将结束该单当前审批。'].join('\n')
  const data=plan.payload.data
  if(plan.payload.form_code==='TRIP'){
    const {budget,policy,expected,origin,days}=plan.review
    return [banner,...(plan.retryAttempt?['上次未收到回执，暂未查到原单。OA 可能延迟入账，允许一次将重新提交，请先确认没有重复。']:[]),
      ...(plan.overlaps||[]).map(s=>'日期重叠提醒 '+safe(s)),
      '提交真实出差申请 v'+plan.version+' · '+origin+' ⇄ '+data.destination+' · '+safe(me.职级),
      data.start_date+' 至 '+data.end_date+' · '+days+' 天 '+budget.nights+' 晚',
      '事由 '+safe(data.purpose)+' · 拜访对象 '+safe(data.visit_target||'未填写'),
      data.transport_mode+'往返 ¥'+fixed(budget.transport)+' · '+budget.transportBasis,
      '住宿 ¥'+fixed(data.lodging_per_night)+' × '+budget.nights+' = ¥'+fixed(budget.lodging)+' · 标准 ¥'+policy.limit+'/晚',
      ...(data.over_standard_reason?['超标说明 '+safe(data.over_standard_reason)]:[]),
      '市内交通 ¥'+fixed(budget.local)+' · 合计 ¥'+fixed(budget.total),
      '预计 '+expected.map(safe).join(' → '),'允许一次将创建真实出差申请。审批通过后方可出行，未订票或酒店。'].join('\n')
  }
  return [banner,'提交'+safe(plan.review.result.destination)+'差旅报销 v'+plan.version+' · 原单 '+plan.no,
    safe(plan.review.result.purpose)+' · '+data.items.length+' 笔 · 合计 ¥'+fixed(plan.amount/100),
    ...data.items.map((r,i)=>(i+1)+'. '+r.date+' '+r.type+(r.nights?' '+r.nights+'晚':'')+' ¥'+fixed(r.amount)+
      ' · 票号 '+safe(r.invoice_no)+' · '+safe(r.invoice_title)),
    ...(data.over_standard_approval_no?['事前超标审批 '+data.over_standard_approval_no]:[]),
    '允许一次将创建真实报销单，凭证未上传。'].join('\n')
}
function cleanViolations(v){
  return v.map(row=>Object.fromEntries(['rule','title','detail','basis','fix','field'].map(k=>[k,safe(row[k])])))
}

export class LiveOA {
  constructor(session,ledger,audit=()=>{},connect=connectOA){
    this.session=session
    this.ledger=ledger
    this.audit=audit
    this.connect=connect
  }
  log(plan,action){
    this.audit('oa-operation',{action,operation:plan.op,task:plan.task,version:plan.version,
      attempt:plan.attempt,digest:plan.digest.slice(0,16)})
  }
  invalidate(){
    this.resumeReview=null
    this.plan=null
    this.pending?.abort.abort()
  }
  clear(){
    this.invalidate()
    this.tripDraft=null
    this.last=null
    this.unresolved=null
  }
  review(employee,draft,review){
    this.invalidate()
    this.tripDraft=null
    if(!isTrip(draft?.trip_no))return
    const task=randomUUID()
    const record=snapshot(this.session,task,employee,draft,review,submit)
    if(!record)return
    this.plan={...record,task,op:submit,no:draft.trip_no,employee,draft,review,
      signature:signature(draft.trip_no,record.amount/100,record.payload.data.items)}
    this.log(this.plan,'reviewed')
  }
  observe(event){
    const p=this.pending
    if(!p)return
    const d=event.data
    if(event.type==='agent/inbox/spliced' && d.inserted?.some(m=>m.source?.kind==='user'))this.invalidate()
    if(event.type==='approval/asked' && d.toolName===p.tool && d.reason===p.reason && d.id && !p.id)p.id=d.id
    if(event.type==='approval/decided' && p.id && d.id===p.id && !p.outcome)p.outcome=d.outcome
  }

  async progress(client,owner,no,date){
    const {me}=owner
    const rows=date?owner.rows.filter(r=>r.submitted_at?.slice(0,10)===date):owner.rows
    if(!rows.length)return blocked('未找到符合条件的本人差旅单据。')
    if(!date)no??=this.last?.employee===me.工号?this.last.no:null
    if(!no && rows.length===1)no=rows[0].application_no
    if(!no)return {state:'needs_input',reason:'请指定本人差旅单号。',choices:rows.map(r=>({
      application_no:r.application_no,title:r.title,status:r.status,submitted_at:r.submitted_at}))}
    const detail=await ownDetail(client,rows,no)
    this.last={employee:me.工号,no}
    return {state:'progress',detail:summary(detail)}
  }
  async prepareWithdrawal(client,owner,no,reason){
    this.invalidate()
    if(!no||!reason||safe(reason)!==reason||!/[a-z0-9\p{Script=Han}]/iu.test(reason))
      return blocked('请发送“撤回 单号 原因”，写明需要撤回的本人差旅单及原因。')
    const {me,rows}=owner
    const d=await ownDetail(client,rows,no)
    requireFact(d.status==='审批中','该单目前为'+d.status+'，只有本人审批中的差旅单可撤回。')
    const task=randomUUID(), payload={application_no:no,reason}
    const employee=me.工号
    this.plan={task,employee,op:withdraw,version:1,day:today(),no,reason,payload,detail:summary(d),
      scope:scopeOf(employee,withdraw,no),signature:withdrawalSignature(d),
      digest:digest([this.session,task,employee,withdraw,payload])}
    this.log(this.plan,'reviewed')
    return {state:'withdraw_review',detail:this.plan.detail,reason,next:'确认撤回 '+no}
  }

  // A successful write reply alone is not a status. Read the user's list and
  // the selected document again, including after an interrupted request.
  async reconcile(client,owner,op,no){
    const {me,rows}=owner
    const scope=scopeOf(me.工号,op,no),claim=this.ledger.get(scope)
    if(!claim)return blocked('未找到可核对的本人操作记录，请按单号查询审批进度。')
    let detail
    if(op===withdraw){
      detail=await ownDetail(client,rows,no)
      if(detail.status!=='已撤回')return {...unknown(op,no),detail:summary(detail)}
    }else if(isKey(no)){
      detail=await findTrip(client,rows,claim)
      if(!detail||tripKey(detail.data)!==no){
        const trips=rows.filter(r=>r.form_code==='TRIP')
        const changed=trips.length!==claim.baseline.length||trips.some(r=>!claim.baseline.includes(digest(r.application_no)))
        const reason=claim.reference?'OA 已返回单号 '+claim.reference+'，还未核对到一致的单据明细，请勿重交。':
          changed?'本人出差单列表有变化，暂未找到唯一匹配的明细，请核对单据，勿重复提交。':
          '已查本人 '+trips.length+' 张出差单，暂未查到新增单据。'
        return {...unknown(op,no),reason,checked:true,reference:claim.reference,changed,
          canRecheck:canRecheckTrip(claim,rows,no),attempt:claim.attempt}
      }
      if(!this.ledger.link(scope,claim.attempt,detail.application_no))return unknown(op,no)
      this.recovery?.remove(claim.attempt)
      if(finalStatus(detail.status))this.ledger.release(scope,claim.attempt)
    }else{
      const candidates=rows.filter(r=>r.form_code===expense && r.trip_no===no &&
        !claim.baseline.includes(digest(r.application_no)) && (!claim.reference || r.application_no===claim.reference))
      if(!candidates.length||candidates.length>10)return unknown(op,no)
      for(const row of candidates){
        const record=await ownDetail(client,rows,row.application_no)
        if(record.trip_no!==no||detailSignature(record)!==claim.signature)continue
        if(detail)return unknown(op,no)
        detail=record
      }
      if(!detail)return unknown(op,no)
      this.ledger.link(scope,claim.attempt,detail.application_no)
      if(finalStatus(detail.status))this.ledger.release(scope,claim.attempt)
    }
    this.last={employee:me.工号,no:detail.application_no}
    this.unresolved=null
    return {state:'verified',operation:op,detail:summary(detail)}
  }
  async validatePlan(client,owner,plan,signal){
    requireFact(owner.me.工号===plan.employee && plan.day===today(),'身份或日期已变化，请重新核对。')
    if(plan.op===withdraw){
      const detail=await ownDetail(client,owner.rows,plan.no)
      requireFact(detail.status==='审批中' && withdrawalSignature(detail)===plan.signature &&
        digest([this.session,plan.task,plan.employee,withdraw,plan.payload])===plan.digest,
        '单据状态或内容发生变化，未撤回。')
      return {payload:{...plan.payload},baseline:[]}
    }
    if(isKey(plan.no))return validateTrip(this,client,owner,plan,signal)
    if(this.expenseCheck)return this.expenseCheck(client,owner,plan,signal)
    return checkExpense(client,owner,this.session,plan)
  }

  async confirm(agent,approval,signal,message,op,version,no,restored){
    const plan=this.plan
    if(!plan||plan.op!==op||this.pending||!approval?.request||signal?.aborted)
      return blocked('当前没有相符的待确认操作，请先重新核对。')
    if(isKey(plan.no)&&!version)return blocked('请按出差核对稿中的完整版本号确认。')
    if((version && Number(version)!==plan.version)||(no && no!==plan.no))return blocked('单号或草稿版本不匹配，未执行。')
    if(!this.ledger.consume(this.session,message.source.rpcId))return blocked('这次确认已使用。')
    const abort=new AbortController()
    const pending={abort,tool:'yunfan_oa__'+op}
    this.pending=pending
    const reading=AbortSignal.any([abort.signal,...(signal?[signal]:[])])
    const attempt=randomUUID()
    const record={...plan,attempt}
    let sent=false
    try{
      const resumed=restored?.plan===plan
      const client=resumed?restored.client:await this.connect(reading)
      const owner=resumed?restored.owner:await readOwner(client)
      requireFact(owner.me.工号===plan.employee,'本人身份已变化，未执行。')
      const previous=this.ledger.get(plan.scope)
      if(plan.retryAttempt){
        requireFact(op===submit&&isKey(plan.no)&&previous?.attempt===plan.retryAttempt&&!restored,
          '原操作已变化，请重新查询提交结果。')
      }else if(previous){
        const ref=previous.reference
        if(op===submit && ref && owner.rows.some(r=>r.application_no===ref && (isKey(plan.no)?r.form_code==='TRIP':r.trip_no===plan.no) && finalStatus(r.status))){
          const d=await ownDetail(client,owner.rows,ref)
          requireFact(finalStatus(d.status) && (isKey(plan.no)?tripKey(d.data)===plan.no:d.trip_no===plan.no),'原申请状态不确定，请先查单。')
          this.ledger.release(plan.scope,previous.attempt)
        }else return {...blocked('该单已有操作记录，请先'+(op===submit?'查询提交结果 ':'查询撤回结果 ')+plan.no),
          query:unknown(op,plan.no).query}
      }
      if(!resumed)await this.validatePlan(client,owner,plan,reading)
      if(this.guard)await this.guard(pending.tool)
      if(reading.aborted||this.plan!==plan)return blocked('操作已取消。')
      requireFact(!plan.validBatch||plan.validBatch(),'原件已删除或批次已更新，请重新核对。')
      pending.reason=prompt(plan,owner.me)+'\n核对码 '+plan.digest.slice(0,12)+' · '+attempt.slice(0,8)
      const promptSignal=AbortSignal.any([reading,AbortSignal.timeout(90000)])
      this.log(record,'confirmed')
      const outcome=await approval.request({agent,toolName:pending.tool,reason:pending.reason,signal:promptSignal})
      if(outcome!=='allowed-once'||pending.outcome!==outcome||this.plan!==plan||promptSignal.aborted){
        this.log(record,outcome==='rejected'?'rejected':'cancelled')
        return {...blocked('未获得本次平台授权，没有'+label(op)+'。'),next:this.plan===plan
          ?(isKey(plan.no)?'如需继续，请核对后单独发送“提交”，再选择是否允许一次。'
            :op===submit?'重新核对后单独发送“确认提交 v'+plan.version+'”，再选择是否允许一次。'
            :'如仍需按原原因撤回，先单独发送“确认撤回 '+plan.no+'”，再选择是否允许一次。')
          :'本次操作已失效，请重新核对。'}
      }
      this.log(record,'allowed-once')
      // Refresh eligibility after the user has made the decision. No untrusted
      // model output or network re-try can substitute for this exact payload.
      const latest=await readOwner(client)
      const {payload,baseline}=await this.validatePlan(client,latest,plan,reading)
      requireFact(this.plan===plan && !promptSignal.aborted && prompt(plan,latest.me)===prompt(plan,owner.me),
        '授权已失效，未执行。')
      requireFact(!plan.validBatch||plan.validBatch(),'原件已删除或批次已更新，请重新核对。')
      requireFact(this.ledger.reserve({...record,baseline}),'该操作已在处理，请查询进度。')
      const recovery=isKey(plan.no)?this.recovery:null
      if(recovery)try{recovery.save(record)}catch{this.log(record,'recovery-unavailable')}
      this.plan=null
      if(isKey(plan.no))this.tripDraft=null
      sent=true
      this.unresolved={employee:plan.employee,op,no:plan.no}
      this.log(record,'sending')
      let receipt,issue
      try{
        receipt=await (op===submit?client.submit(payload):client.withdraw(payload))
      }catch(error){issue=writeIssue(error)}
      if(receipt?.ok===false && !receipt.application_no && Array.isArray(receipt.violations) && receipt.violations.length){
        this.ledger.release(plan.scope,attempt)
        recovery?.remove(attempt)
        this.unresolved=null
        if(isKey(plan.no))this.tripDraft=plan.draft
        this.log(record,'violations')
        return {state:'violations',reason:'OA 拒绝操作，未自动重试。',violations:cleanViolations(receipt.violations)}
      }
      if(receipt?.ok===false && !receipt.application_no && receipt.error){
        this.ledger.release(plan.scope,attempt)
        recovery?.remove(attempt)
        this.unresolved=null
        this.log(record,'denied')
        return blocked('OA 拒绝操作，未自动重试。'+safe(receipt.error?.message??receipt.error))
      }
      if(receipt?.ok===true && op===submit && (isKey(plan.no)?isTrip:isExpense)(receipt.application_no)){
        this.ledger.link(plan.scope,attempt,receipt.application_no)
      }
      if(recovery&&!receipt)try{recovery.save(record,true)}catch{this.log(record,'recovery-unavailable')}
      const after=await readOwner(client)
      if(after.me.工号!==plan.employee)return unknown(op,plan.no)
      const result=await this.reconcile(client,after,op,plan.no)
      if(result.state==='unknown'&&issue)result.issue=issue
      const matched=receipt?.ok===true && receipt.application_no===result.detail?.application_no &&
        (op===submit?['审批中','已通过'].includes(receipt.status):receipt.status==='已撤回')
      if(result.state==='verified' && matched){
        result.state='done'
        result.receipt={application_no:receipt.application_no,status:receipt.status,
          approval_chain:receipt.approval_chain}
      }
      this.log(record,result.state)
      if(isKey(plan.no)&&this.tripFiles&&['done','verified'].includes(result.state)&&
        ['审批中','已通过'].includes(result.detail.status)){
        const number=result.detail.application_no
        try{
          result.files=await this.tripFiles(plan.review,latest.me.部门,number,result.detail.status,undefined,signal)
        }catch{
          result.file_error='文件生成失败。请单独发送“重新生成行程单 '+number+'”，无需重交申请。'
        }
      }
      return result
    }catch(error){
      this.log(record,sent?'unknown':'stopped')
      if(sent){
        const ref=this.ledger.get(plan.scope)?.reference
        return {...unknown(op,plan.no),reason:(ref?'OA 已返回单号 '+ref+'。':'')+
          '本次未能完成 OA 回查，提交或撤回结果尚未核实。请重新查单，系统不会自动重发。'}
      }
      if(this.plan===plan)this.plan=null
      return blocked(error instanceof SafetyStop?error.message:isKey(plan.no)?
        'OA 或授权服务暂不可用，未提交。请发送“查看草稿”重新核对。':'OA 或授权服务不可用，未发出写请求，请重新核对。')
    }finally{
      abort.abort()
      this.pending=null
    }
  }
}
