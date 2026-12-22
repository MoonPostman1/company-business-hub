import http from 'node:http'
import {join} from 'node:path'
import {parseEnv} from 'node:util'
import {oaConfig} from './installation.mjs'
import {randomUUID} from 'node:crypto'
import {readFile,mkdir,stat} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {operationsCenter} from './operations.mjs'
import {turnMeter} from './telemetry.mjs'
import {backupService,recoverySpace,selectedSpace} from './backups.mjs'
import {historyOwner} from './delegation.mjs'
import {handoverCheck} from './organization.mjs'
import {actor,view,canAct,mayReview} from './business.mjs'
import {taskView} from './tasks.mjs'
import {capabilities} from './capabilities.mjs'
import {B,H,W,S,roles,allowed,permit,Problem,check,day,hash,blank,lookup,required} from './core.mjs'
import {preferenceOptions,recallPreference,rememberPreference,forgetMemory} from './preferences.mjs'
import {agendaFor} from './agenda.mjs'
import {attentionFor} from './attention.mjs'
import {rankedWork} from './insights.mjs'
import {workList} from './agent-memory.mjs'
import {scopeFor} from './agent-context.mjs'
import {checkedFile} from './result-check.mjs'
import {reportData,formats} from './work-reports.mjs'
import {gps} from './attendance.mjs'
import {staffSnapshot} from './employee-query.mjs'
import {adapters} from './cloud.mjs'
import {demo} from './seed.mjs'
import {postgres,service} from './store.mjs'
import {folder,serviceURLs,provision} from './infra.mjs'
import {flow,customerSearch,initCustomers} from './projects.mjs'
import {chunks,searchPolicy,customerRecord} from './knowledge.mjs'
import {embeddings} from './agent.mjs'
import {chatConfig} from './chat-models.mjs'
import {personalModels,visitorModels} from './model-settings.mjs'
import {accountLogin,invitations,newCompany,provisionAccounts,issueInvitation,retireInvitation} from './accounts.mjs'
import {agentTurn,closeTemporary,forgetConversations,attachPreview,decideChat,listChats,readChat,restoreChats,travelDecision} from './conversations.mjs'
import {stageInvoices} from './claim-files.mjs'
import {configuredTravel} from './travel.mjs'
import {upload,metadata,chatAttachment,verifiedFile,matchingInvoice,exportData,retry} from './documents.mjs'

async function preparePolicy(d,vectorKey){
  delete d._vectors
  if(!vectorKey||!d.content||d.policy_category==='经验案例')return
  const parts=chunks(required(d.content,'制度正文',120000),d.policy_category==='常见问题')
  check(parts.length&&parts.length<=500,'正文为空或超过 500 个分块，请按章节整理。')
  try{d._vectors=await embeddings(parts,vectorKey)}catch{throw new Problem('向量服务暂不可用，请稍后再发布。',503)}
}

const routes={'/api/subscription':'subscription','/api/attendance/checkin':'checkin','/api/attendance/apply':'attendance','/api/leave/apply':'leave',
  '/api/task/create':'taskCreate','/api/task/update':'taskUpdate','/api/task/verify':'taskVerify',
  '/api/crm/customer':'customer','/api/crm/follow':'follow','/api/project/init':'init','/api/finance/expense':'expense',
  '/api/finance/project-flow':'finance','/api/warehouse/action':'warehouse','/api/kb/policy':'policy',
  '/api/approval':'review','/api/withdraw':'withdraw','/api/finance/payout':'payout','/api/finance/correct':'correct','/api/attendance/calendar':'calendar',
  '/api/organization':'organization','/api/attendance/departure':'departure',...Object.fromEntries(['contract','accept','schedule','progress','terminate'].map(v=>['/api/project/'+v,v]))}
const actionRoutes=Object.fromEntries(Object.entries(routes).map(([path,action])=>[action,path]))
const staticFiles={
  '/':['public/index.html','text/html'],'/style.css':['public/style.css','text/css'],'/app.js':['public/app.js','text/javascript'],
  '/goals.js':['public/goals.js','text/javascript'],
  '/organization.js':['public/organization.js','text/javascript'],
  '/decision.js':['public/decision.js','text/javascript'],
  '/agenda.js':['public/agenda.js','text/javascript'],
  '/assignments.js':['public/assignments.js','text/javascript'],
  '/account.js':['public/account.js','text/javascript'],
  '/memory.js':['public/memory.js','text/javascript'],
  '/operations.js':['public/operations.js','text/javascript'],
  '/travel.js':['public/travel.js','text/javascript'],
  '/model-settings.js':['public/model-settings.js','text/javascript'],
  '/forms.js':['public/forms.js','text/javascript'],'/icons.js':['node_modules/lucide/dist/umd/lucide.min.js','text/javascript'],
  '/scan.js':['node_modules/@zxing/browser/umd/zxing-browser.min.js','text/javascript']}
async function body(req,limit=512000){
  const parts=[]
  let n=0
  for await(const chunk of req){
    n+=chunk.length;check(n<=limit,'请求内容过大。',413)
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}
async function json(req,limit){
  check(req.headers['content-type']?.startsWith('application/json'),'需要 JSON 请求。')
  let obj
  const buf=await body(req,limit)
  try{obj=JSON.parse(buf.toString())}catch{throw new Problem('请求格式错误。')}
  check(obj&&typeof obj==='object'&&!Array.isArray(obj),'请求格式错误。')
  delete obj._vectors
  return obj
}
// A deadline or a warehouse receipt can change next steps without changing
// the task revision. Tabs only need the version of their own visible list.
const agendaVersion=items=>hash(JSON.stringify(items))
const taskVersion=rows=>hash(JSON.stringify(rows.map(t=>[t.id,t.revision,t.due_today,t.overdue,t.waiting,t.proof.ok,t.actions])))
const redact=({at,uid,action,request_id,changes=[]})=>({at,uid,action,request_id,changes:changes.map(v=>({key:v.key}))})
export function application({store,root,isDemo=false,accounts=[],credentialsDir,setupId,individualModels,aiKey,deepseekKey,modelSettings,vectorKey,mapKey,cloud={},now=Date.now,travel,readUpload,preview,renderFile,runHarness,backups,localPort}){
  if(preview)check(isDemo&&!travel&&!modelSettings&&!aiKey&&!deepseekKey&&!vectorKey&&!mapKey&&!Object.keys(cloud).length,'线上预览不允许使用共享密钥。')
  check(!isDemo||!credentialsDir&&!individualModels,'账号与访客预览不能共用身份或密钥。')
  check(!credentialsDir||individualModels,'请配置独立的个人模型存储。')
  if(!isDemo&&!credentialsDir)travel=undefined
  const auth=accountLogin({store,accounts,dir:credentialsDir,clock:now})
  const manageDirectory=isDemo||!!credentialsDir
  const api=service(store,now,preview?.cards,{manageDirectory})
  const ops=!preview&&operationsCenter({store,now,backups,root,runHarness})
  const sharedChat=preview?visitorModels:isDemo?modelSettings||chatConfig({aiKey,deepseekKey}):chatConfig({})
  // A browser sends all same-origin cookies. The random tab selector picks just
  // one HttpOnly cookie. The selector alone is never an authentication token.
  const nameFor=tab=>preview?'__Host-yf_preview':isDemo?'yf_hub_demo_v1':'yf_hub_org_v2'+(tab?'_'+tab:'')
  const cookie=(req,name)=>req.headers.cookie?.split(/;\s*/).find(k=>k.startsWith(name+'='))?.slice(name.length+1)
  const cookieFor=(tab,id)=>nameFor(tab)+'='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(id?28800:0)+(preview?'; Secure':'')
  const sessions=preview?.sessions||new Map()
  // A single small verified file per active session, never in persisted chat.
  const prepared=new WeakMap()
  function logout(id){
    ops?.forget?.(id)
    for(const op of sessions.get(id)?.operations?.values()||[])op.abort()
    for(const t of sessions.get(id)?.threads?.values()||[])t.trip?.close()
    if(!isDemo&&id)api.endSession(id)
    sessions.delete(id)
  }
  const sessionFor=async(res,{uid:user,revision,keyspace},tab='')=>{
    for(const [id,v] of sessions)if(v.expires<now())logout(id)
    const id=randomUUID()
    const current=await api.read()
    const session={id,user,revision,tab,keyspace,historyOwner:historyOwner(current,actor(current,user),now()),operations:new Map(),expires:now()+28800000}
    await restoreChats(session,api)
    sessions.set(id,session)
    res.setHeader('Set-Cookie',cookieFor(tab,id))
    return sessions.get(id)
  }
  const handler=async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    res.setHeader('Referrer-Policy','no-referrer')
    const send=(obj,code=200)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
    const host=req.headers.host
    if(preview)permit(/^[a-z0-9-]+\.vercel\.app$/.test(host))
    else check(['127.0.0.1:'+(localPort||req.socket.localPort),'localhost:'+(localPort||req.socket.localPort)].includes(host),'请从本机工作台打开。',403)
    const origin=(preview?'https://':'http://')+host
    if(req.headers.origin)permit(req.headers.origin===origin)
    const url=new URL(req.url,origin)
    if(preview)permit(url.origin===origin&&url.pathname.startsWith('/api/'))
    const path=url.pathname,get=req.method==='GET',arg=k=>url.searchParams.get(k)
    if(!preview&&get&&Object.hasOwn(staticFiles,path)){
      const [source,mime]=staticFiles[path]
      const buffer=await readFile(join(import.meta.dirname,source))
      res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});return res.end(buffer)
    }
    if(path==='/api/health'&&get){
      if(setupId&&(await api.read()).setupId!==setupId)setupId=undefined
      return send({app:'lzx-hub-v1',engine:'harness',demo:isDemo,...(!isDemo&&{login:auth.managed?'password':'token'}),
        ...setupId&&auth.managed&&{setup:localPort?'container':'local'}})
    }
    check(get||req.method==='POST','请求方法错误。',405)
    // Previously opened tabs may still send the original headers. Never resolve conflicting identities by precedence.
    const clientHeader=field=>{
      const current=req.headers['x-lzx-'+field],previous=req.headers['x-yunfan-'+field]
      permit(current===undefined||previous===undefined||current===previous)
      return current??previous
    }
    if(!get)permit(clientHeader('hub')==='1')
    const requestedActor=clientHeader('actor')
    const tab=isDemo?'':clientHeader('tab')||''
    check(!tab||/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(tab),'登录标签无效。',400)
    let session=sessions.get(cookie(req,nameFor(tab)))
    if(session&&(session.tab||'')!==tab)session=null
    if(session&&(session.expires<=now()||!await auth.current(session))){logout(session.id);session=null}
    if(!get&&(path==='/api/login'||path==='/api/demo')){
      permit(isDemo===(path==='/api/demo'))
      const d=await json(req,4096)
      const s=await api.read()
      let account
      if(d.action==='setup'){
        check(auth.managed&&!session&&setupId&&s.setupId===setupId&&!s.users.length,'首次设置已关闭，请刷新并登录。',409)
        account=await auth.setup(d,setupId)
        setupId=undefined
      }else{
        account=isDemo?{uid:actor(s,d.user_id).id}:await auth.authenticate(d,s.users)
        actor(s,account.uid)
      }
      if(session)logout(session.id)
      await sessionFor(res,account,tab)
      return send({ok:true})
    }
    // Automatic sign-in exists only in the separate, synthetic preview.
    if(!session&&isDemo&&path==='/api/state'&&get&&!requestedActor)session=await sessionFor(res,{uid:'B71'})
    check(session,'请先登录业务中台。',401)
    const uid=session.user
    if((!get||!isDemo)&&requestedActor)check(requestedActor===uid,'登录身份已变化，请刷新。',409)
    if(!get&&path==='/api/logout'){
      logout(session.id)
      res.setHeader('Set-Cookie',cookieFor(tab,''))
      return send({ok:true})
    }
    const s=await api.read()
    const active=s.users.find(v=>v.id===uid&&!v.disabled)
    if(!active||historyOwner(s,active,now())!==(session.historyOwner||uid)){
      logout(session.id)
      throw new Problem(active?'岗位或代理权限已变化，请重新登录。':'账号已停用，请联系管理员。',401)
    }
    const u=actor(s,uid)
    if(!get&&path==='/api/account/password'){
      permit(requestedActor===uid)
      const revision=await auth.change(session,await json(req,4096))
      for(const [id,other] of sessions)if(other.user===uid&&other.revision!==revision)logout(id)
      res.setHeader('Set-Cookie',cookieFor(tab,''))
      return send({ok:true})
    }
    if(get&&path==='/api/organization/check')return send(handoverCheck(s,u,now(),arg('employee_id')))
    if(get&&path==='/api/account/session'){
      const tasks=taskView(s,u,now()),pending=s.requests.filter(r=>mayReview(r,u,s,now())).length
      const alerts=attentionFor(s,u,now(),mayReview,tasks)
      const operationsAlerts=ops&&allowed(u,B)?await ops.indicators():undefined
      return send({user_id:uid,expires:session.expires,pending,operationsAlerts,agendaVersion:agendaVersion(alerts),taskCount:tasks.filter(t=>t.pending).length,taskVersion:taskVersion(tasks)})
    }
    const myTravel=isDemo||travel?.uid===uid?travel:undefined
    const canManageModels=!!individualModels||!!preview||!!(isDemo&&modelSettings&&allowed(u,B))
    const chat=individualModels?individualModels(uid,session.keyspace):sharedChat
    if(path==='/api/ops'||path.startsWith('/api/ops/')){
      permit(ops&&allowed(u,B))
      if(get&&path==='/api/ops')return send(await ops.dashboard(arg))
      if(get&&path==='/api/ops/cases')return send(await ops.dashboard(arg,true))
      if(!get&&path==='/api/ops/preview')return send(await ops.preview(session,u,await json(req,4096),chat))
      throw new Problem('未找到该接口。',404)
    }
    if(path==='/api/model-settings'){
      permit(canManageModels&&requestedActor===uid)
      if(get)return send({...chat.describe(),...runHarness?{harnessReady:true}:{},personalModels:!!individualModels})
      const update=await json(req,2048)
      if(individualModels)permit(Object.keys(update).every(k=>['action','key','provider'].includes(k)))
      return send(await chat.update(update))
    }
    if(path==='/api/memory'){
      if(!get){
        const change=await json(req,65536)
        if(change.action==='save')await rememberPreference(api,u,change)
        else if(['clear','forget'].includes(change.action))await forgetMemory(api,u,change)
        else if(['forgetConversation','clearPersonal'].includes(change.action))
          await forgetConversations(session,sessions,api,change)
        else check(false,'未知的记忆操作。')
      }
      const chats=await listChats(session,api,now())
      return send({chats,...await recallPreference(api,u),options:preferenceOptions(u),temporary:!!preview,
        tasks:workList(session,u,scopeFor({s,u,now:now()}))})
    }
    if(!get&&path==='/api/temporary/end'){
      const {id}=await json(req,1024)
      closeTemporary(session,api,id)
      return send({ok:true})
    }
    if(get&&path==='/api/conversations')return send({chats:await listChats(session,api,now())})
    if(get&&path==='/api/conversation')return send(await readChat(session,api,arg('id'),now()))
    if(get&&path==='/api/travel/file'){
      permit(myTravel&&travel.uid===uid)
      const {bytes,name,type}=await travel.file(session,arg('id'))
      res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.'+type,
        'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(name)})
      return res.end(bytes)
    }
    if(get&&path==='/api/state'){
      const at=now(),state=view(s,uid,at,arg('month')||undefined)
      if(allowed(u,B,H))state.teamToday=staffSnapshot(s,u,{from:day(at),to:day(at)},at)
      const audit=allowed(u,B)?(await api.audit()).map(redact):[]
      const chats=await listChats(session,api,at)
      const agenda=agendaFor(state,workList(session,u,state))
      state.organization.manageDirectory=manageDirectory&&allowed(u,B,H)
      if(ops&&allowed(u,B)){
        state.operationsEnabled=true
        state.operationsAlerts=await ops.indicators()
      }
      return send({...state,agenda,agendaVersion:agendaVersion(state.attention),taskVersion:taskVersion(state.assignments),priorities:rankedWork(state,u,at).slice(0,3),capabilities:capabilities(u,state),isDemo,roles,personalModels:!!individualModels,sessionTTL:isDemo?undefined:session.expires-at,travelUser:myTravel?.uid,travelOrigin:myTravel?.origin,chats,routes:actionRoutes,audit,...chat.publicInfo,hostedPreview:!!preview,canManageModels,vectorReady:!!vectorKey,mapReady:!!mapKey,cloudKinds:Object.keys(cloud)})
    }
    if(get&&path==='/api/project/customers')return send({matches:initCustomers(s,u,arg('query'))})
    if(get&&path==='/api/crm/customer/search'){
      const matches=customerSearch(s,u,arg('phone')||arg('customer_name')||arg('query'),!arg('query'))
      return send({matches})
    }
    if(get&&path==='/api/kb/customers'){
      permit(allowed(u,B,S))
      return send({chunks:view(s,uid,now()).customers.map(customerRecord)})
    }
    if(get&&path==='/api/kb/policy'){
      const query=required(arg('query'),'查询内容',600)
      let v,notice
      try{v=(await embeddings([query],vectorKey,'query'))?.[0]}catch(e){notice=e.message}
      return send({...searchPolicy(s,query,day(now()),v),notice})
    }
    if(get&&path==='/api/finance/project-flow'){
      permit(allowed(u,B,H))
      return send(flow(s,lookup(s.projects,arg('project_id'),'项目')))
    }
    if(get&&path==='/api/report'){
      const at=now(),format=arg('format')
      const ctx={s,u,scope:scopeFor({s,u,now:at}),now:at}
      const data=reportData(Object.fromEntries(url.searchParams),ctx)
      const {table,download}=data
      // Old single-topic links used the full dated table, including its print date.
      const rev=arg('rev')
      check(download.rev===rev||(!table.sections&&hash(JSON.stringify([uid,table]))===rev),'数据或身份已变化，请重新生成汇报。',409)
      const file=prepared.get(session)
      const bytes=file?.rev===download.rev&&file.asOf===table.asOf?file.bytes:(await checkedFile(data,ctx,renderFile)).bytes
      check(bytes,'文件核对未通过，请重新生成汇报。',503)
      res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.'+formats[format],
        'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent('LZX_'+table.title+'.'+format)})
      return res.end(bytes)
    }
    if(get&&path==='/api/export'){
      const at=now(),state=view(s,uid,at,arg('month')||undefined)
      if(allowed(u,B,H))state.teamToday=staffSnapshot(s,u,{from:day(at),to:day(at)},at)
      const data=await exportData(state,arg('kind'),arg('month'),Object.fromEntries(url.searchParams))
      res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="LZX-'+arg('kind')+'.xlsx"'})
      return res.end(data)
    }
    if(get&&path==='/api/file'){
      const m=await metadata(root,arg('id'))
      const visible=view(s,uid,now())
      const cols=['requests','projects','progress','policies','customers','clock']
      permit(m.owner===uid||cols.some(k=>visible[k].some(v=>[v.attachment,v.data?.attachment,v.contractFile,v.acceptFile].some(f=>f?.id===m.id))))
      const data=await readFile(join(root,m.id))
      check(hash(data)===m.hash,'附件校验失败。',409)
      const disp=m.mime.startsWith('image/')||m.mime==='application/pdf'?'inline':'attachment'
      res.writeHead(200,{'Content-Type':m.mime,'Content-Disposition':disp+"; filename*=UTF-8''"+encodeURIComponent(m.name)})
      return res.end(data)
    }
    if(path==='/api/travel/archive'){
      permit(travel&&uid===travel.uid&&requestedActor===uid)
      if(get){
        const uploads=[...(session.claimUploads||[])].filter(([,x])=>x.expires>Date.now())
          .map(([id,x])=>({id,name:x.items[0]?.source.name,staged:true}))
        return send({files:[...uploads,...(travel.archive?.()||[])]})
      }
      const {id}=await json(req)
      check(typeof id==='string'&&id.length>0,'请选择票据。')
      const file=travel.archive?.(id)
      permit(file?.bytes)
      return send(await stageInvoices(session,root,file.name,Buffer.from(file.bytes)))
    }
    if(!get&&path==='/api/travel/invoice'){
      permit(travel&&travel.uid===uid&&requestedActor===uid)
      return send(await stageInvoices(session,root,arg('name')||'票据',await body(req,10485760)))
    }
    if(!get&&path==='/api/upload'){
      const kind=arg('kind'),online=arg('cloud')==='1'
      if(online)check(Object.hasOwn(cloud,kind),'未配置此类文件的云端识别。')
      const out=await upload(root,u,kind,arg('name')||'file',await body(req,preview?1048576:10485760),online?cloud[kind]:undefined,readUpload)
      return send(out)
    }
    check(!get,'未找到该接口。',404)
    const d=await json(req)
    if(path==='/api/travel/decision'){
      permit(travel&&travel.uid===uid&&requestedActor===uid)
      return send(await travelDecision(session,api,d,now))
    }
    if(path==='/api/discard'||path==='/api/confirm'){
      if(typeof d.confirm_card_id==='string'&&d.confirm_card_id.startsWith('ops-')){
        permit(ops&&allowed(u,B))
        return send(await ops.decide(session,u,d,chat,path==='/api/confirm'))
      }
      const result=await decideChat(session,api,d,path==='/api/confirm')
      if(result.committed&&result.action==='organization'){
        const current=await api.read()
        for(const [id,v] of sessions){
          const person=current.users.find(p=>p.id===v.user&&!p.disabled)
          if(!person||historyOwner(current,person,now())!==(v.historyOwner||v.user))logout(id)
        }
        if(credentialsDir&&['停用','离职交接'].includes(result.data.operation))await retireInvitation(credentialsDir,result.data.target_user_id)
        if(result.data.operation==='入职'&&credentialsDir){
          // The invitation never enters a chat, audit record, card or response.
          // An idempotent confirmation can safely retry an interrupted issuance.
          const person=current.users.find(p=>p.id===result.data.target_user_id&&!p.disabled)
          if(person)try{
            await issueInvitation(store,credentialsDir,person,now())
            const account=await store.readAccount(person.id)
            const activation=account?.kind==='invite'?'请管理员在本机员工激活码目录领取一次性激活码。':
              account?'账号已激活，无需重新领取激活码。':'请刷新并核对该员工的最新账号状态。'
            return send({...result,activation})
          }catch{
            return send({...result,activation:'员工已登记，激活文件生成失败。请管理员检查目录权限并重新签发激活码。'})
          }
        }
      }
      return send(result)
    }
    if(path==='/api/agent/cancel'){
      const operation=session.operations.get(d.operation_id)
      if(preview)permit(requestedActor===uid)
      check(operation||preview&&typeof d.operation_id==='string'&&await preview.stop(uid,d.operation_id),'该任务已结束或不存在。',404)
      operation?.abort()
      return send({stopped:true})
    }
    if(path==='/api/agent'){
      check(d.attachment_id===undefined||d.invoices===undefined&&!d.choice,'中台附件、差旅票据和点选操作请分别发送。')
      const attachment=d.attachment_id===undefined?undefined:await chatAttachment(root,d.attachment_id,uid,readUpload)
      const loadFiles=async fields=>{
        if(!fields.attachment)return {}
        const m=await verifiedFile(root,fields.attachment,uid)
        return {[m.id]:m}
      }
      if(d.invoices!==undefined)permit(travel&&travel.uid===uid&&requestedActor===uid&&!d.choice)
      const model=chat.choose(d)
      delete d.visitor_key
      if((preview||individualModels)&&model.key)permit(requestedActor===uid)
      if(preview&&model.key||individualModels){
        const data=JSON.stringify(d)
        check(!(individualModels?chat.containsKey(data):data.includes(model.key)),'请勿在消息或业务字段中填写 API Key。')
      }
      const readAudit=allowed(u,B)?async()=>(await api.audit()).map(redact):undefined
      const op=d.operation_id??randomUUID()
      check(typeof op==='string'&&/^[a-f0-9-]{36}$/.test(op)&&!session.operations.has(op),'请刷新后重新发送。')
      const controller=new AbortController()
      session.operations.set(op,controller)
      const meter=ops?turnMeter({at:now(),temporary:d.temporary===true,provider:model.provider,signal:controller.signal}):undefined
      let finishWatch,reply,failure
      try{
        if(preview&&model.key)finishWatch=await preview.watch?.(uid,op,controller)
        const keepFile=(rev,asOf,bytes)=>{
          if(bytes.length<=1024*1024&&!d.temporary)prepared.set(session,{rev,asOf,bytes})
        }
        reply=await agentTurn({meter,readOperations:ops&&allowed(u,B)?ops.summary:undefined,session,api,d,s,u,now:now(),renderFile,keepFile,...model,vectorKey:model.key?vectorKey:null,isDemo,loadFiles,travel:myTravel,readAudit,
          attachment,findInvoice:fields=>matchingInvoice(root,uid,fields,s.requests,readUpload),runHarness:preview?.runHarness||runHarness,cancel:controller.signal,preparePolicy:fields=>preparePolicy(fields,vectorKey)})
      }catch(error){failure=error;throw error}
      finally{
        session.operations.delete(op)
        await finishWatch?.()
        if(ops)await ops.record(meter,reply,failure)
      }
      return send(reply)
    }
    if(path==='/api/location'){
      const {lat,lng}=gps(d)
      if(!mapKey)return send({address:Math.abs(lat).toFixed(5)+(lat<0?'° S, ':'° N, ')+Math.abs(lng).toFixed(5)+(lng<0?'° W':'° E'),source:'浏览器定位'})
      return send(await retry(async()=>{
        const p=new URLSearchParams({key:mapKey,location:lng+','+lat,coordsys:'gps'})
        const g=await fetch('https://restapi.amap.com/v3/assistant/coordinate/convert?'+p,{signal:AbortSignal.timeout(3000)})
        const xy=(await g.json()).locations
        if(!xy)throw Error()
        const r=await fetch('https://restapi.amap.com/v3/geocode/regeo?'+new URLSearchParams({key:mapKey,location:xy}),{signal:AbortSignal.timeout(3000)})
        const address=(await r.json()).regeocode?.formatted_address
        if(!address)throw Error()
        return {address,source:'高德逆地理编码'}
      },'地址查询失败，已保留坐标，可手动补充地址。'))
    }
    if(path==='/api/reminder/preview'){
      const {source,type,unfollowed_only,overdue_only,holder,project_id}=d
      return send(await api.preview(uid,session.id,'reminder',{source,type,unfollowed_only:unfollowed_only===true,overdue_only:overdue_only===true,holder,project_id},{},s))
    }
    const action=routes[path]
    check(action,'未找到该操作。',404)
    permit(canAct(u,action))
    const docs={}
    const file=d.attachment||d.invoice_img||d.file||d.photo_url
    if(file){
      const m=await metadata(root,file)
      permit(m.owner===uid);docs[m.id]=m
    }
    if(action==='policy'){
      if(file)d.attachment=file
      if(!d.content&&file){
        const {readDocument}=await import('./documents.mjs')
        const pages=await readDocument(root,await readFile(join(root,file)),'.'+docs[file].name.split('.').at(-1).toLowerCase())
        d.content=pages.map(p=>p.text).join('\n')
      }
      await preparePolicy(d,vectorKey)
    }
    if(action==='init'&&d.project_type!=='内部项目'&&!d.customer_id){
      const matches=initCustomers(s,u,d.customer_name||d.company_name)
      if(matches.length!==1)return send({matches,missing_slots:['customer_id'],need_human_confirm:false,reply_to_user:matches.length?'请选择客户':'请先建档'})
      d.customer_id=matches[0].id
    }
    const thread=d.conversation_id,newThread=d.new_turn===true
    delete d.conversation_id;delete d.new_turn
    const card=await api.preview(uid,session.id,action,d,docs,s)
    if(thread||newThread){
      delete d._vectors
      try{return send(await attachPreview(session,api,thread,card,action,d,now()))}
      catch(err){api.discard(uid,session.id,card.confirm_card_id);throw err}
    }
    return send(card)
  }
  const handle=(req,res)=>handler(req,res).catch(err=>{
    if(!res.headersSent){
      const known=err instanceof Problem
      if(!known)console.error('业务中台操作异常',/^(?:E[A-Z_]{2,20}|[0-9A-Z]{5})$/.test(err.code)?err.code:'内部错误')
      res.writeHead(known?err.code:500,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify({error:known?err.message:'处理未完成，请刷新核对台账后再试。'}))
    }else res.destroy()
  })
  if(preview)return {handle,api}
  return {server:http.createServer(handle),api}
}
export async function start(port=Number(process.env.HUB_PORT||3095),open=false,container){
  process.umask(0o077)
  const managed=!process.env.HUB_USERS_FILE
  const base='http://127.0.0.1:'+(container?.localPort||port)
  const existing=!container&&await fetch(base+'/api/health',{signal:AbortSignal.timeout(1300),redirect:'error'}).then(r=>r.json()).catch(()=>null)
  if(existing?.app==='lzx-hub-v1'){
    check(existing.engine==='harness','端口已被旧版本占用，请先关闭再重新启动。')
    check(!existing.demo&&existing.login===(managed?'password':'token'),'此端口运行旧版本或另一种登录模式，请先关闭或更换端口。')
    if(open)execFile('open',[base])
    console.log('已运行 '+base)
    return
  }
  check(!existing,'端口已被其他应用使用，请更换 HUB_PORT。')
  let accounts=[],seed
  // Keep the original space: switching to accounts must not reset the shared
  // ledger or detach existing conversations, preferences and attachments.
  const restored=await selectedSpace(folder)
  if(restored)check(managed&&recoverySpace(restored),'恢复副本须使用独立员工账号和有效的副本编号。')
  const space=restored||(container?.production?'production-v1':managed?'demo-v1':'company-v1')
  if(managed)seed=container?.production===false?demo():newCompany()
  else{
    check(((await stat(process.env.HUB_USERS_FILE)).mode&0o077)===0,'账号文件权限应为 600。')
    accounts=JSON.parse(await readFile(process.env.HUB_USERS_FILE,'utf8'))
    check(accounts.length&&new Set(accounts.map(a=>a.id)).size===accounts.length&&accounts.every(a=>/^[A-Za-z0-9_-]{1,40}$/.test(a.id)&&a.name&&a.roles.length&&a.roles.every(k=>Object.hasOwn(roles,k))&&/^[a-f0-9]{64}$/.test(a.token_sha256)),'请检查员工编号、角色与登录口令摘要。')
    seed=blank(accounts.map(({id,name,dept,roles,disabled=false})=>({id,name,dept,roles,disabled})))
  }
  const root=join(folder,space,'attachments')
  if(restored)check((await stat(root).catch(()=>null))?.isDirectory(),'恢复副本附件目录不存在。')
  else await mkdir(root,{recursive:true,mode:0o700})
  if(!container&&!process.env.HUB_DATABASE_URL)provision()
  const {url,cache}=container||serviceURLs(),db=await postgres(url,space,seed,cache,{syncDirectory:!managed,existingOnly:!!restored})
  const backups=backupService({store:db,home:folder,root})
  let api,server,travel,setupId
  try{
    const credentialsDir=managed?(restored?join(folder,space,'secrets','员工激活码'):invitations):undefined
    if(managed){
      setupId=await provisionAccounts(db,credentialsDir)
      if(!container&&!restored){
        const config=oaConfig()
        const local=existsSync(config)?parseEnv(await readFile(config,'utf8')):{}
        travel=await configuredTravel(local)
      }
    }
    const individualModels=personalModels(join(folder,space,'models'))
    ;({api,server}=application({store:db,root,accounts,travel,individualModels,credentialsDir,setupId,backups,
      localPort:container?.localPort,runHarness:container?.runHarness,
      vectorKey:process.env.DASHSCOPE_API_KEY,mapKey:process.env.AMAP_WEB_KEY,cloud:adapters()}))
    await api.tick()
    await new Promise((resolve,reject)=>{
      server.once('error',reject)
      server.listen(port,container?'0.0.0.0':'127.0.0.1',()=>{server.off('error',reject);resolve()})
    })
  }catch(e){travel?.close();await db.close();throw e}
  async function scheduledBackup(){
    if(setupId&&(await db.read()).setupId)return
    setupId=undefined
    await backups.tick()
  }
  const backupJob=setInterval(()=>scheduledBackup().catch(()=>console.warn('备份检查延迟，下一次自动重试。')),60000)
  const job=setInterval(()=>api.tick().catch(()=>console.warn('巡检延迟，下一次自动重试。')),15000)
  console.log('LZX Work · 办公 Agent '+base+(managed?'  员工账号登录':'  组织账号登录'))
  if(setupId&&!container)console.log('首次设置请在本机打开',join(invitations,'首次设置.txt'))
  if(open)execFile('open',[base])
  const stop=()=>{clearInterval(backupJob);clearInterval(job);server.close(()=>{travel?.close();db.close()})}
  process.once('SIGINT',stop);process.once('SIGTERM',stop)
  return {server,api,stop}
}
if(import.meta.main)start(undefined,process.argv.includes('--open')).catch(err=>{console.error(err instanceof Problem?err.message:'业务中台启动失败，请检查 Docker 与数据库连接。',err.code||'');process.exitCode=1})
