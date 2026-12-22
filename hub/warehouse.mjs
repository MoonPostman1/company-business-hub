import {B,H,W,I,P,check,permit,allowed,choice,required,lookup,employee,active,money,number,notify,day,date,dayMS,yuan} from './core.mjs'
import {addEvent} from './projects.mjs'

function ensureMember(s,user,pid){
  const p=lookup(s.projects,pid,'项目')
  check(active(p),'领取或转交须绑定已签约且尚未验收的项目。')
  permit((allowed(user,I)&&p.members.includes(user.id))||(allowed(user,P)&&p.manager===user.id))
  return p
}
const free=a=>Object.assign(a,{due:undefined,status:'在库',holder:null,project_id:null})
const retire=a=>Object.assign(a,{status:'报废',holder:null,project_id:null})
export function warehouse(ctx){
  const {s,d,u,submit,now,id}=ctx
  const op=d.action_type
  check(!!d.asset_sn!==!!d.sku,'请填写一个设备 SN 或耗材 SKU。')
  const key=required(d.asset_sn||d.sku,'物料编码',48).toUpperCase()
  check(/^[A-Z0-9._-]+$/.test(key),'编码仅允许字母、数字、点和横线。')
  const equip=!!d.asset_sn
  const q=number(d.qty??1,'数量',1,99999)
  if(equip)check(q===1,'设备一物一码，每次只能操作一台。')
  if(op==='入库'){
    permit(allowed(u,W))
    const name=required(d.name,'物品名称'),cost=money(d.cost,'入库单价',true)
    if(equip){
      check(!s.assets.some(a=>a.sn===key),'设备 SN 已存在。')
      s.assets.push(free({id:key,sn:key,name,cost}))
    }else{
      const item=s.stock.find(v=>v.id===key)
      if(item){
        check(item.name===name&&item.cost===cost,'同一 SKU 名称与成本单价必须一致，变价请用新批次编码。')
        item.qty+=q
      }else s.stock.push({id:key,name,qty:q,cost,reserved:0})
    }
    const threshold={}
    if(!equip&&d.min_stock!==undefined&&d.min_stock!==''){
      threshold.min_stock=number(d.min_stock,'安全库存',0)
      lookup(s.stock,key).min_stock=threshold.min_stock
    }
    return {title:'入库登记',data:{name,code:key,qty:q,cost,...threshold},new_asset_status:'在库'}
  }
  if(!equip){
    const item=lookup(s.stock,key,'耗材')
    const data={sku:key,name:item.name,qty:q,cost:item.cost,amount:item.cost*q,project_id:d.project_id}
    check(Number.isSafeInteger(data.amount),'请拆分大额领料单。')
    if(op==='拿取'){
      ensureMember(s,u,d.project_id)
      check(item.qty-item.reserved>=q,'可用库存不足，当前可领 '+(item.qty-item.reserved)+'。')
      item.reserved+=q
      return submit('耗材领用',data,[W])
    }
    check(op==='归库','耗材请使用领用或余料归库。')
    const allocation=s.alloc.find(x=>x.sku===key&&x.project_id===d.project_id&&x.holder===u.id)
    check(allocation&&allocation.qty-allocation.pending>=q,'余料超过本人可归还数量。')
    allocation.pending+=q
    return submit('余料归库',data,[W])
  }
  const a=lookup(s.assets,key,'设备')
  const data={asset_sn:key,name:a.name,project_id:a.project_id,holder:a.holder}
  if(op==='拿取'){
    ensureMember(s,u,d.project_id)
    check(a.status==='在库','设备不在库，当前为'+a.status+'。')
    a.status='待出库';a.project_id=d.project_id
    if(d.due){
      check(date(d.due)>=day(now),'计划归还日期不能早于今天。')
      data.due=d.due
    }
    return submit('设备领用',{...data,project_id:d.project_id,holder:u.id},[W])
  }
  if(op==='修复'){
    permit(allowed(u,W))
    check(a.status==='待修复','没有已获批的维修单。')
    a.status='外借'
    if(a.returning){free(a);delete a.returning}
    return {title:'确认修复并质检',data:{...data,note:required(d.note,'修复结果'),status:a.status},new_asset_status:a.status}
  }
  if(op==='核销赔偿'){
    permit(allowed(u,H))
    check(a.status==='待赔偿核销','须经财务核价与老板确认。')
    const r=lookup(s.requests,a.loss)
    check(r.status==='已通过','赔偿没有通过。')
    const voucher=required(d.voucher,'赔偿核销凭证')
    r.voucher=voucher;r.paid=now;retire(a)
    return {title:'核销赔偿并解除责任',data:{...data,amount:r.data.amount,voucher},new_asset_status:a.status}
  }
  permit(a.holder===u.id)
  check(a.status==='外借','设备为'+a.status+'，不能发起其他流转。')
  if(op==='转交'){
    const target=employee(s,d.target_user_id)
    check(target.id!==u.id&&!target.disabled,'请选择其他在职接收人。')
    ensureMember(s,target,d.project_id)
    a.status='转交中'
    return submit('设备转交',{...data,from_project:a.project_id,project_id:d.project_id,target_user_id:target.id},['@'+target.id],'接收人确认前仍由原持有人负责，24 小时未确认自动撤回。')
  }
  if(op==='归库'){
    a.status='待质检'
    return submit('设备归库',{...data,note:String(d.note||'').slice(0,300)},[W])
  }
  if(op==='维修'||op==='遗失'){
    data.reason=required(d.reason,'故障或遗失说明',500)
    if(d.attachment)data.attachment=ctx.file('photo')
    if(op==='遗失'){
      a.status='赔偿审核中'
      return submit('资产损耗赔偿',data,[H,B])
    }
    a.status='维修中'
    return submit('维修',{...data,amount:money(d.amount,'维修报价',true),cause:choice(d.cause,['正常损耗','人为损坏'],'损耗类型')},[H,B])
  }
  check(false,'不支持的设备操作。')
}
export function reviewWarehouse(ctx,r,reject){
  const {s,d,now,u,submit}=ctx,v=r.data
  if(v.sku){
    const item=lookup(s.stock,v.sku)
    let a=s.alloc.find(m=>m.sku===v.sku&&m.holder===r.by&&m.project_id===v.project_id)
    const take=r.kind==='耗材领用'
    if(take)item.reserved-=v.qty
    else a.pending-=v.qty
    if(reject)return
    if(take){
      ensureMember(s,employee(s,r.by),v.project_id)
      if(!a){a={id:r.id,holder:r.by,sku:v.sku,project_id:v.project_id,qty:0,pending:0};s.alloc.push(a)}
    }else check(d.quality==='合格','余料须质检合格后入库。')
    const delta=take?v.qty:-v.qty
    a.qty+=delta;item.qty-=delta
    check(item.qty>=0&&a.qty>=0,'库存已变化，请重新核实。')
    addEvent(ctx,v.project_id,'耗材',delta*v.cost,v.name+' × '+delta,r.id)
    return
  }
  const a=lookup(s.assets,v.asset_sn)
  if(r.kind==='设备转交')check(now<r.at+dayMS,'转交已超时，等待系统回滚。')
  if(reject){
    if(r.kind==='设备领用')free(a)
    else if(['维修','自然报废','资产损耗赔偿'].includes(r.kind)&&(v.from_return||a.returning||r.warning?.startsWith('源自质检'))){
      a.status='待质检'
      delete a.returning
      const {asset_sn,name,holder,project_id}=v
      return submit('设备归库',{asset_sn,name,holder,project_id,note:d.note},[W],r.kind+'被驳回，请重新质检',holder)
    }else if(r.kind==='资产损耗赔偿'&&r.history.at(-1)?.role===B){
      // The asset is still missing. A new price requires both reviews again.
      const {amount,...loss}=v
      a.status='赔偿审核中'
      return submit(r.kind,loss,[H,B],'遗失核价被驳回，请重新核价。'+d.note,r.by)
    }
    else {a.status='外借';delete a.returning}
    return
  }
  if(r.kind==='设备领用'){
    ensureMember(s,employee(s,r.by),v.project_id)
    a.holder=r.by;a.status='外借';a.due=v.due
  }
  if(r.kind==='设备转交'){
    permit(u.id===v.target_user_id)
    ensureMember(s,u,v.project_id)
    check(a.project_id===v.from_project&&a.holder===r.by,'原归属已变化。')
    a.holder=u.id;a.project_id=v.project_id;a.status='外借'
  }
  if(r.kind==='设备归库'){
    const quality=choice(d.quality,['合格','正常损耗可修','正常损耗报废','人为损坏可修','人为损坏不可修','遗失'],'质检结果')
    r.quality=quality
    if(quality==='合格'){free(a);return}
    const repair=quality.endsWith('可修')&&!quality.endsWith('不可修')
    const extra={...v,from_return:true,reason:required(d.note,'质检说明'),cause:quality.startsWith('正常')?'正常损耗':'人为损坏'}
    let kind,chain
    if(repair){
      kind='维修';a.status='维修中';chain=[H,B];a.returning=true
      extra.amount=money(d.amount,'报价',true)
    }else if(quality==='正常损耗报废'){
      kind='自然报废';a.status='报废审核中';chain=[B]
    }else{
      kind='资产损耗赔偿';a.status='赔偿审核中';chain=[H,B]
    }
    return submit(kind,extra,chain,'源自质检 · '+quality,v.holder)
  }
  if(r.kind==='维修'){
    if(v.amount-v.share>0)addEvent(ctx,v.project_id,'维修',v.amount-v.share,a.name+' · '+v.reason,r.id)
    a.status='待修复'
    notify(s,[W,v.holder],'维修','维修审批已通过',a.sn+' · 公司承担 '+yuan(v.amount-v.share)+'，个人承担 '+yuan(v.share),now,r.id+'-fix')
  }
  if(r.kind==='自然报废')retire(a)
  if(r.kind==='资产损耗赔偿'){
    a.status='待赔偿核销';a.loss=r.id
    notify(s,[H],'赔偿',a.sn+' · 待财务核销',yuan(v.amount)+'，核销前不解除资产责任。',now,r.id+'-settle')
  }
}
export function rollbackTransfers(s,now){
  for(const r of s.requests.filter(r=>r.kind==='设备转交'&&r.status==='审批中'&&now-r.at>=dayMS)){
    const a=lookup(s.assets,r.data.asset_sn)
    if(a.status==='转交中'&&a.holder===r.by)a.status='外借'
    r.status='已撤回';r.history.push({at:now,by:'system',result:'超过 24 小时自动撤回'})
    notify(s,[r.by,r.data.target_user_id,W],'转交','转交已超时撤回',a.name+' 仍由 '+employee(s,r.by).name+' 持有。',now,r.id+'-expire')
  }
}
