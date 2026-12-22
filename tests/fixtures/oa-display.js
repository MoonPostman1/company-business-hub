// Render financial data directly. No model rewrite of the approved fields.
const md=value=>String(value??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/([\\\x60*_[\]<>|])/g,'\\$1')
export function displayNotice(r){
  if(r.state==='blocked')return [md(r.reason),md(r.next)].filter(Boolean).join('\n\n')
  if(r.state==='unknown')return md(r.reason)+'\n\n请单独发送 **'+md(r.query)+'**。'
  if(!['trip_ready','trip_blocked','trip_missing'].includes(r.state))return
  const v=r.data??r.input,b=r.budget,p=r.policy
  const lines=['**出差核对稿 v'+r.version+' · 尚未提交**',md(r.reason),
    md(r.applicant)+'（'+md(r.employee)+'）　'+md(r.department)+' · '+md(r.grade),
    md(r.origin||'待填')+' → '+md(v.destination||'待填')+'　'+md(v.start_date||'待填')+' 至 '+md(v.end_date||'待填')+
      (b?'　'+r.days+' 天 '+b.nights+' 晚':''),
    '事由　'+md(v.purpose||'待填')+'　　拜访对象　'+md(v.visit_target||'未填写'),
    '交通方式　'+md(v.transport_mode||'待填')]
  if(b)lines.push('**预算合计 '+b.total+' 元**',
    '- 往返交通　'+md(b.transportBasis)+'，共 '+b.transport+' 元\n'+
    '- 住宿　'+v.lodging_per_night+' 元 × '+b.nights+' 晚，共 '+b.lodging+' 元\n'+
    '- 市内交通　'+md(b.localBasis)+'，共 '+b.local+' 元',
    '预计审批　'+r.expected.map(md).join(' → '))
  if(p)lines.push(md(p.tier)+'住宿标准为每晚 '+p.limit+' 元。'+(p.fare?'附表单程参考价为 '+p.fare+' 元。':'')+
    '依据《'+md(p.source.title)+'》'+md(p.source.number)+' '+md(p.source.clause)+'。')
  if(r.over)lines.push('住宿超标，需部门负责人审批。'+md(v.over_standard_reason))
  for(const reason of r.errors)lines.push(md(reason))
  if(r.missing.length)lines.push('请补充'+r.missing.map(md).join('、')+'。')
  for(const file of r.files?.paths??[])lines.push('预算草稿已保存至 '+md(file))
  if(r.file_error)lines.push(md(r.file_error))
  if(r.state==='trip_ready')lines.push('核对无误后，请单独发送 **提交** 或 **'+md(r.next)+'**。请在弹窗核对后选择“允许一次”，届时才会写入课堂 OA。预算不代表实付，系统未代订。')
  return lines.filter(Boolean).join('\n\n')
}

export function mountDisplay(ctx,audit=()=>{}){
  const pending=new Map()
  ctx.on('llm/stream',async function* (options,next){
    const entry=pending.get(options.sessionId)
    if(!entry||!options.messages.some(m=>m.id===entry.id&&m.source?.kind==='user-approval')){
      if(options.sessionId)audit('model-request',{provider:options.provider,model:options.model})
      yield* next()
      return
    }
    pending.delete(options.sessionId)
    const text=entry.body
    yield {type:'block-start',index:0,blockType:'text'}
    yield {type:'text-delta',index:0,text}
    yield {type:'block-end',index:0,block:{type:'text',text}}
    yield {type:'finish',reason:{kind:'stop'}}
  })
  ctx.on('agent/disposed',({agent})=>pending.delete(agent?.id))
  return (agent,id,reply)=>{
    const body=displayNotice(reply)
    if(body)pending.set(agent.id,{id,body})
    else pending.delete(agent.id)
  }
}
