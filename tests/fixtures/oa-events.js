// Test-only replay of earlier OA event transcripts against the current
// authorization and reconciliation logic. Not loaded by the application.
import {LiveOA as Gate} from '../../hub/oa/live.js'
import {regenerate} from '../../hub/oa/trip-files.js'
import {restoreDraft,resumeTrip,submitTrip} from './trip-session.js'
import {isKey} from '../../hub/oa/trip.js'
import {prepareTrip} from '../../hub/oa/trip-service.js'
import {InvoiceError} from '../../hub/oa/invoice.js'
import {unsupportedExpenseDestination} from '../../hub/oa/expense.js'
import {submit,withdraw,readOwner,requireFact,SafetyStop} from '../../hub/oa/oa-records.js'

const blocked=reason=>({state:'blocked',reason})
const token=/\b(?:EX|TR)-\d{8}-\d+\b/gi
export class LiveOA extends Gate {
  async handle(agent,messages,signal,approval){
    const user=messages.filter(m=>m.source?.kind==='user')
    if(!user.length)return
    const m=user[0]
    if(user.length!==1 || !m.id || !m.source.rpcId || agent.id!==this.session ||
      m.content.length!==1 || m.content[0].type!=='text'){this.invalidate();return}
    const s=m.content[0].text.trim()
    const tripCmd=s.match(submitTrip)
    const submitCmd=s.match(/^确认提交(?:\s*[vV](\d+))?[。！!]?$/)
    const withdrawCmd=s.match(/^确认撤回(?:\s*((?:EX|TR)-\d{8}-\d+))?[。！!]?$/i)
    const request=s.match(/^(?:请|帮我|请帮我)?撤回(?:申请|报销单|单据)?\s*((?:TR|EX)-\d{8}-\d+)(?:[，,。\s]+(.+))?$/i)
    const progress=/^(?:请帮我|帮我|请)?(?:查询|查看|查一下|查)?\s*(?:本人|我的)?(?:差旅|报销|单据)?(?:审批进度|审批状态|报销进度|单据进度|进度)|^(?:刚才那张|到谁了|现在到谁了)|^查询(?:撤回|提交)结果/
    const numbers=s.match(token)?.map(n=>n.toUpperCase())??[]
    const date=s.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]
    try{
      restoreDraft(this,agent,m)
      if(tripCmd||submitCmd&&this.resumeReview){
        if(this.pending)return blocked('已有操作等待授权，请查看当前弹窗。')
        if(this.resumeReview&&!this.plan){
          const version=tripCmd?.[1]??submitCmd?.[1]
          if(version&&Number(version)!==this.tripDraft.version)return blocked('草稿版本不匹配，未提交。请发送“查看草稿”。')
          const restored=await resumeTrip(this,signal)
          if(restored.state)return restored
          return await this.confirm(agent,approval,signal,m,submit,version??(tripCmd?restored.plan.version:undefined),undefined,restored)
        }
        if(!isKey(this.plan?.no)){
          if(this.tripDraft)return blocked('当前出差申请需要重新核对。请发送“查看草稿”，补齐或修改后再提交。')
          if(this.plan)return blocked('当前待办不是出差申请，请按核对稿中的完整指令操作。')
          return blocked('当前对话没有待提交的出差申请。请回到生成核对稿的原对话，或从“出差申请”重新填写。')
        }
        if(tripCmd)return await this.confirm(agent,approval,signal,m,submit,tripCmd[1]??this.plan.version)
      }
      if(submitCmd||withdrawCmd)return await this.confirm(agent,approval,signal,m,
        submitCmd?submit:withdraw,submitCmd?.[1],withdrawCmd?.[1]?.toUpperCase())
      this.invalidate()
      if(/^(取消|放弃|不用了)(?:出差申请|草稿)?[。！!]?$/.test(s)){
        this.tripDraft=null
        return blocked('已取消待确认操作。')
      }
      if(this.tripFiles){
        const rebuild=s.match(/^(?:重新生成行程单|生成出差文件|导出出差预算|生成行程单)\s*(TR-\d{8}-\d+)$/i)
        if(rebuild){
          try{return await regenerate(this,rebuild[1].toUpperCase(),signal)}
          catch(e){return blocked(e instanceof SafetyStop?e.message:'出差文件生成失败，请稍后按原单号重试，无需重交。')}
        }
        if(/^(?:导出出差预算|导出预算表|生成出差预算表|导出预算Excel)$/i.test(s)){
          requireFact(this.tripDraft,'请先核对出差草稿，或在指令后附上本人 TR 单号。')
          const review=await prepareTrip(this,'重新核对',signal)
          if(review.state!=='trip_ready')return review
          try{
            review.files=await this.tripFiles(this.plan.review,this.plan.review.department,'','',undefined,signal)
          }catch{review.file_error='预算草稿导出失败，可稍后重新导出。'}
          return review
        }
      }
      const lookup=s.match(/^查询提交结果\s*(行程-[a-f0-9]{20})$/)
      if(lookup){
        const client=await this.connect(signal)
        return await this.reconcile(client,await readOwner(client),submit,lookup[1])
      }
      if(!request&&!progress.test(s)&&/报销|帮我报|报一下|报这趟/.test(s)&&!/能报|标准|制度|多少|进度|统计|查询|撤回|汇报/.test(s)){
        const notice=unsupportedExpenseDestination(s)
        if(notice)return blocked(notice)
      }
      if(this.tripReader&&!request&&!progress.test(s)&&!numbers.length){
        try{
          const trip=await prepareTrip(this,s,signal)
          if(trip)return trip
        }catch(e){
          if(e instanceof SafetyStop||e instanceof InvoiceError)throw e
          return blocked('OA 或制度库读取失败，本次没有提交。请稍后原样重发本次出差信息进行核对。')
        }
      }
      if(this.importBatch && s.startsWith('以票据重建上海报销草稿')){
        const id=s.match(/^以票据重建上海报销草稿 ([0-9a-f-]{36})$/)?.[1]
        if(!id)return blocked('请单独发送发票夹生成的完整指令。')
        return await this.importBatch(id,signal)
      }
      if(!request && !progress.test(s) && !/^撤回/.test(s) &&
        !((numbers.length||date) && /进度|到谁了|审批状态/.test(s)) && s.toUpperCase()!==numbers[0])return
      if(numbers.length>1)return blocked('请一次指定一个单号。')
      if(!request && /^撤回/.test(s))return blocked('请发送“撤回 单号 原因”，只支持本人审批中的差旅单据。')
      if(!request && /[a-z]{2}-/i.test(s.replace(token,'')))return blocked('请核对完整的差旅单号。')
      if(!request && !numbers.length && !date && /\d/.test(s))return blocked('请核对差旅单号或按 YYYY-MM-DD 指定提交日期。')
      const client=await this.connect(signal), owner=await readOwner(client)
      if(request)return await this.prepareWithdrawal(client,owner,request[1].toUpperCase(),request[2]?.trim().replace(/^原因[：:]?\s*/,''))
      const recovery=s.match(/^查询(撤回|提交)结果/)
      if(recovery){
        const op=recovery[1]==='撤回'?withdraw:submit
        const no=numbers[0]??(this.unresolved?.op===op && this.unresolved.employee===owner.me.工号?this.unresolved.no:null)
        if(!no)return blocked('请在查询提交结果后写原出差单号，查询撤回结果请写撤回的单号。')
        return await this.reconcile(client,owner,op,no)
      }
      return await this.progress(client,owner,numbers[0],date)
    }catch(e){
      return blocked(e instanceof SafetyStop||e instanceof InvoiceError?e.message:'OA 或制度库暂时无法读取，未发出写入请求，请稍后重试。')
    }
  }
}
