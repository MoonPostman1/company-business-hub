import {active,day,owns,permit} from './core.mjs'
import {chooseProject} from './agent-tools.mjs'

const compact=q=>q.normalize('NFKC').replace(/\s/g,'').replace(/打(?:一下|个)(上班|下班)?卡/g,'打$1卡')
export const cancelPunch=q=>/(?:别|不用|不要|取消|停止|放弃|暂不|先不|不想|不需要|不必|不打算|不)(?:帮我|给我|再|办理|今天的|这次|申请|定位|上班|下班|内勤|外勤|的)*(?:签到|签退|打卡|打上班卡|打下班卡)(?:了|吧|啦)?[!。]*$/.test(compact(q))
const forAnother=/(?:代签|代打卡|(?:帮|替|给)(?!我|本人).{1,10}(?:签到|签退|打卡))/
const liveCommand=/^(?:麻烦|请|帮我|给我|我|想|要|需要|现在|今天|直接|办理|开始|重新|定位|改成|改为|换成|去|一下|先|内勤|外勤|上班了?|下班了?|,)*(?:签到|签退|打卡|打上班卡|打下班卡)(?:打卡|一下|吧|啦|请求|!|。)*$/
const siteMention=/(?:外勤|项目是|(?<!现)在(?!公司|办公室|内勤).+(?:签到|签退|打卡))/

// A narrow safety check for the current utterance. In cloud mode we consult it
// after planning, so reports and other business tasks still use the tool loop.
export function punchIntent({q,s,u,context,attachment}){
  if(attachment&&attachment.kind!=='photo')return
  const text=compact(q)
  if(!/打卡|签到|签退|上班卡|下班卡|忘签|漏签|补卡|补签/.test(text))return
  const kind=/签退|下班/.test(text)?'签退':/签到|上班/.test(text)?'签到':undefined
  if(/审批|同意|驳回|报表|日报|月报|导出|下载|撤回|发布|围栏|报销|制度|打卡规则|余额|剩余|还剩|额度|待办/.test(text))return
  if(/怎么|如何|为什么|流程|规则|几次|允许|能不能|可以.*吗|算不算|需要什么|规定/.test(text))return {type:'policy'}
  if(forAnother.test(text)&&!/查|看|问/.test(text))return {type:'proxy'}
  const others=/员工|他人|同事|全员|全公司|谁|哪些人/.test(text)||
    s.users.some(x=>x.id!==u.id&&!x.disabled&&(text.includes(x.name)||text.toUpperCase().includes(x.id.toUpperCase())))
  if(others||/查|看看|记录|情况|有没有|是否|几点|多少|了没|签退没|签到没|[吗嘛呢么?]|已签|未签|没签|签过|打过/.test(text))
    return {type:'read'}
  if(context?.action==='attendance'&&context.fields?.apply_type==='补签'&&context.missing?.includes('kind')&&/^(签到|签退)[。!]*$/.test(text))
    return {type:'missed',kind}
  if(/忘.{0,8}(?:打卡|签退|签到|上班卡|下班卡)|漏.{0,4}(?:签到|签退|打卡)|忘签|漏签|补打卡|补签|补卡|(?:签到|签退|打卡).{0,3}忘/.test(text))
    return {type:'missed',kind}
  if(/请假|加班|工时/.test(text))return
  if(/昨天|昨日|前天|明天|后天|上周|下周|\d+[月./-]\d+|^(?:我|今天|刚才)*(?:签到|签退|打卡)了[。!]*$/.test(text))return {type:'read'}
  if(liveCommand.test(text.replace(/打卡(?=签到|签退)/,''))||/内勤|在公司|在办公室/.test(text)||siteMention.test(text)||chooseProject(s,u,text).length)
    return {type:'live',kind}
}

// Recover a missing tool call and refuse write proposals for status questions.
export function wrongPunchPlan(intent,calls){
  if(!intent)return false
  const first=calls[0]
  if(intent.type==='proxy')return true
  if(intent.type==='live')return first?.name!=='checkin'||!!first.error
  if(intent.type==='missed')return first?.name!=='attendance'||first.args.apply_type!=='补签'||
    !!intent.kind&&first.args.kind!==intent.kind
  return !first||calls.some(c=>c.name==='checkin'||c.name==='attendance')
}

function recorded(p){
  const when=(p.stamp.startsWith(p.date)?'':'次日 ')+p.stamp.slice(-5)
  return p.date+' 班次已'+p.kind+'，时间为 '+when+'（'+p.status+'）。无需重复打卡。'
}

// Both engines return the same actionable, evidence-free location request.
// Only the separate browser preview route may turn it into a confirmable card.
export function preparePunch(d,ctx){
  const {scope,s,u,q,now,punch,context,selection}=ctx
  const reply=(reply_to_user,extra={})=>({reply_to_user,...extra})
  const live=punch?.type==='live'&&!selection
  if(live&&punch.kind){
    if(context?.fields?.kind&&context.fields.kind!==punch.kind){
      delete d.project_id
      if(!ctx.attachment)delete d.attachment
    }
    d.kind=punch.kind
  }
  if(live&&!punch.kind)delete d.kind
  const candidates=scope.punches.filter(x=>!x.stamp&&!x.pending)
  const current=scope.punches.find(x=>x.kind===d.kind)
  if(current?.stamp)return reply(recorded(current),{link:'attendance'})
  if(current?.pending)return reply(current.date+' 的'+d.kind+'补签正在审批中，无需重复办理。',{link:'approval'})
  if(!current&&!candidates.length)return reply(scope.punches.map(x=>x.stamp?recorded(x):x.kind+'补签正在审批中。').join('\n'),{link:'attendance'})

  const spoken=selection?[]:chooseProject(s,u,q)
  const internal=/内勤|在公司|在办公室/.test(q)
  if(internal||live&&!spoken.length&&!siteMention.test(q)&&!context?.fields?.project_id)delete d.project_id
  else if(spoken.length===1)d.project_id=spoken[0].id
  const eligible=scope.projects.filter(p=>owns(p,u)&&active(p))
  const projectRequested=!internal&&(siteMention.test(q)||spoken.length||d.project_id)
  if(projectRequested){
    const key=String(d.project_id||'')
    const exact=eligible.filter(p=>p.id===key.toUpperCase()||p.name===key)
    const matches=exact.length?exact:eligible.filter(p=>key.length>=2&&p.name.includes(key))
    if(spoken.length===1)permit(eligible.some(p=>p.id===spoken[0].id))
    const unnamed=!key&&!spoken.length&&!/项目是|(?<!现)在(?!外勤|内勤).+(?:签到|签退|打卡)/.test(q)
    const options=matches.length?matches:eligible
    if(matches.length===1||unnamed&&options.length===1)d.project_id=options[0].id
    else{
      delete d.project_id
      if(!options.length)return reply('没有可以打卡的在办外勤项目，请核对项目分工。',{link:'projects'})
      return reply('请选择本次外勤服务的项目。',{choiceSlot:'project_id',missing_slots:['project_id'],
        choices:options.map(({id,name})=>({id,name}))})
    }
  }
  if(!current){
    delete d.kind
    const choices=candidates.map(({kind,date})=>({id:kind,name:kind+' · '+date}))
    return reply('请选择本次要办理的打卡类型。',{form:'checkin',choices,choiceSlot:'kind',missing_slots:['kind','lat']})
  }
  const {kind,date,expected}=current
  const project=eligible.find(p=>p.id===d.project_id)
  const title=(project?'外勤 · '+project.name:'内勤')+' · '+kind
  const notes=[]
  if(date!==day(now))notes.push('凌晨 06:00 前的签退归入前一天。')
  if(kind==='签退'){
    const first=scope.clock.find(x=>x.uid===u.id&&x.date===date&&x.kind==='签到')
    if(first)notes.push('本班次已于 '+first.stamp.slice(-5)+' 签到。')
    else if(expected)notes.push('本班次暂无签到记录，如有漏打可另行申请补签。')
  }
  if(!expected)notes.push('本班次无需常规打卡，如实际出勤仍可办理。')
  else notes.push('应'+kind+'时间 '+expected+'。')
  notes.push('点击「获取定位并核对'+kind+'」，确认后才会记录。')
  return reply(notes.join(''),{form:'checkin',missing_slots:['lat'],punch:{date,title}})
}
