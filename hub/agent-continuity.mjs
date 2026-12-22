import {draftIntent} from './agent-draft-input.mjs'
import {requestsInit} from './agent-init.mjs'
import {isDraft} from './agent-planner.mjs'
import {toolNames} from './agent-tools.mjs'

// One editable form, independent of the last lookup (which can have choices
// of its own). Never copy a card token or recursively nest older contexts.
export const activeDraft=ctx=>ctx?.pending&&isDraft(ctx.action)?ctx:ctx?.draft
export const resumeStep=q=>/^(?:继续(?:办理)?(?:下一步|下一个|第二步)?|开始下一步|下一步)[。！!]*$/.test(q)
export const resumeForm=q=>/^(?:继续(?:办理|核对|修改)?(?:刚才的?|上次的?|原来的?)?(?:草稿|申请|报销|请假|审批|立项|办理)?|回到刚才的?草稿)[。！!]*$/.test(q)
export const editing=q=>/改成|改为|改到|修改|调整|换成|改一下|改下|补充|接着办|刚才.{0,8}改/.test(q)
export const lookupTurn=q=>/^(?:查|帮我查|帮我看|看看|我想知道|先查|先看|最近|有哪些|谁|怎么|为什么|我的|导出)|多少|哪些|结项|审批记录|待办|余额|工作简报|历史|项目进度|项目状态|谁负责|回款情况|[？?]$/.test(q)&&!editing(q)
export function contextFor(ctx,q,d,attachment){
  const draft=activeDraft(ctx)
  if(d.choice){
    if(ctx?.choices?.some(x=>x.id===d.choice))return ctx
    if(draft?.choices?.some(x=>x.id===d.choice))return draft
  }
  if(!draft)return ctx
  if(attachment||editing(q)||resumeForm(q)||draft.missing?.length&&!lookupTurn(q)&&!ctx.choices?.length)return draft
  return ctx
}

function operation(q){
  if(requestsInit(q))return 'init'
  if(/新建客户|客户建档|录入客户|添加客户|新增客户|建客户/.test(q))return 'customer'
  if(/撤回/.test(q))return 'withdraw'
  return draftIntent(q)||(/请假|事假|年假|病假|调休/.test(q)?'leave':/报销/.test(q)?'expense':
    /领用|归库|转交|报修/.test(q)?'warehouse':/签到|签退/.test(q)?'checkin':undefined)
}
// Split only explicit sequences of distinct commands. A step is plain text
// until its predecessor is confirmed. It gets no authority from the plan.
export function planSteps(q,replacement=false){
  if(!replacement&&!/先|然后|接着|之后/.test(q))return
  const parts=q.split(/(?:[，,。；;]\s*|\s+)(?:然后再?|再|接着|之后再?)(?=\S)/).map(x=>x.trim())
  if(parts.length<(replacement?1:2)||parts.length>16||parts.some(x=>!x||x.length>600||/差旅|出差|[？?]/.test(x)))return
  parts[0]=parts[0].replace(/^(?:请|帮我|请帮我)?先/,'')
  const steps=parts.map(text=>({text,action:operation(text)}))
  if(steps.every(s=>isDraft(s.action)))return {index:0,steps}
}
export function planSummary(plan){
  if(!plan)return
  return {step:plan.index+1,labels:plan.steps.map(x=>toolNames[x.action]),actions:plan.steps.map(x=>x.action),ready:!!plan.ready}
}
export function chatState(thread){
  const draft=activeDraft(thread.context)
  const resume=draft&&{action:draft.action,label:toolNames[draft.action],hasCard:!!thread.pending,missing:draft.missing||[]}
  return {resume,plan:planSummary(thread.context?.plan)}
}
export function advancePlan(ctx,receipt){
  const plan=ctx?.plan
  if(!plan||plan.ready||!receipt?.committed||plan.index+1>=plan.steps.length)return
  const fields=activeDraft(ctx)?.fields
  const next=plan.steps[plan.index+1].action
  const customer=receipt.customer_id||fields?.customer_id
  const project=receipt.project_id||fields?.project_id
  const request=receipt.apply_id||fields?.apply_id
  const ref=plan.independent?undefined:customer&&['init','follow'].includes(next)?{type:'customer',id:customer}:
    request&&['review','correct','payout','withdraw'].includes(next)?{type:'request',id:request}:
    project?{type:'project',id:project}:undefined
  return {...plan,index:plan.index+1,ready:true,ref}
}

// A plan contains no field values invented by an agent. It can only order
// excerpts of this request. Each future step runs against a fresh catalog.
export function planTool(actions){
  const list=description=>({type:'array',maxItems:16,items:{type:'string'},description})
  return {type:'function',function:{name:'planWork',
    description:'多项业务办理时先安排待办顺序，再调用第一步的草稿工具。每步都要本人另行确认。单项或纯查询不需要。',
    parameters:{type:'object',properties:{
      actions:{...list('动作名，依次列出'),items:{type:'string',enum:actions}},
      texts:list('每个动作对应的原文片段，逐字引用本次用户输入，不添加细节')
    },required:['actions','texts'],additionalProperties:false}}}
}
export function proposedPlan(q,{actions,texts},permitted){
  if(!Array.isArray(actions)||!Array.isArray(texts)||actions.length!==texts.length||
      actions.length<2||actions.length>16||actions.some(a=>!permitted.includes(a)))return
  const steps=actions.map((action,i)=>({action,text:texts[i]}))
  if(steps.some(x=>!x.text||!q.includes(x.text)||/出差|差旅|允许一次/.test(x.text))||
    new Set(steps.map(x=>x.text)).size!==steps.length)return
  return {index:0,steps}
}
