import {B,P,S,allowed,internal,permit,check} from './core.mjs'
import {amountIn} from './business-input.mjs'
import {initCustomers} from './projects.mjs'

const create=/(?:新建|创建|新增|增加|添加|建立|开设|(?<!在)建|(?<!参)加|立)(?:一?个|一?项)?(?:新的?)?(?:公司内部|内部|客户|业务)?项目|立项/
const edit=/(?:改成|改为|换成|换为|调整|修改|补充|改一下|改名|换个)/
export function requestsInit(q){
  return create.test(q)&&!/同意|驳回|批准|审批|审核|查询|查看|查一下|有哪些|撤回|进度|在建|几个|列表|流程|怎么|如何|多少|吗|能否|是否|谁|权限|记录|通知|状态|已通过|待立项|情况|已立项|从立项到|历程|时间线|生命周期/.test(q)
}
export function initFollowup(q,prev){
  return prev?.action==='init'&&!!(prev.missing?.length||prev.pending)&&!requestsInit(q)&&
    !/查|看看|怎么|如何|撤回|审批|报销|签到|签退|打卡|请假|简报|待办|制度|消息|考勤|终止|领用|归库|出差|导出|[?？]/.test(q)&&
    (edit.test(q)||/项目名|项目叫|经理|负责人|预算|合同额|合同金额|客户是|公司是|备注|内部项目|客户项目|叫做|^叫/.test(q)||
      prev.missing?.length&&/^[\p{L}\d· -]{1,60}$/u.test(q))
}
const clean=s=>s?.trim().replace(/^[“「《"‘]|[”」》"’。！]$/g,'').trim()
const label=(q,re)=>clean(q.match(re)?.[1])
export function initInput(q,prev){
  const fields={}
  const type=/内部项目|公司内部|内部立项/.test(q)?'内部项目':/客户项目|对外项目|业务项目/.test(q)?'客户项目':null
  if(type)fields.project_type=type
  const inside=(type||prev?.fields?.project_type)==='内部项目'
  const missing=prev?.missing||[]
  const text=q.replace(/(?<=\d)[，,](?=\d{3}(?:[，,]|\D|$))/g,'')
    .replace(/\s*(?:[，,；;。]\s*|\s+)(?=项目经理|项目负责人|合同金额|拟合同额|预算|备注|客户是|负责人)/g,'，')
  const manager=label(text,/(?:项目经理|项目负责人|负责人|经理)(?:是|为|由|指定为|改成|改为|换成|换为|[:：])?\s*([\p{L}\d·]+?)(?:负责|担任)?(?=[\s，,。；;！]|$)/u)||
    label(text,/由([\p{L}\d·]+)(?:负责|担任项目经理)/u)
  const project=label(text,/(?:项目名称|项目名|命名|取名|(?<!客户)名为|(?<!客户|公司)名称|叫做|叫|改名|项目[：:])(?:是|为|改成|改为|换成|叫|[：:])?\s*([^，,。；;]+)/)||
    label(text,/[「《“"]([^」》”"]+)[」》”"]/)||
    label(text,/(?:创建|新建|添加|新增|增加|建立|建个)(?:一个)?(?:公司内部|内部|客户|业务)?项目(?:为|是)?\s*([^，,。；;]+)/)
  const customer=label(text.replace(/^帮我/,''),/(?:为|给|帮)(?:客户)?([^，,。]{1,45}?)(?:的)?(?:新增|增加|新建|建立|添加|创建|申请立项|立项|立个|立一个|建个|建一?个|加个|加一个)/)||
    label(text,/(?:客户(?!项目)(?:名称|姓名|公司)?|公司名称|公司是)(?:是|为|改成|改为|换成|[:：])?\s*([^，,。；;]+)/)||
    label(text,/^([^，,。]{2,20})立项/)||
    label(text,/\b(C\d{3,})\b/i)
  if(project&&!/^(?:经理|负责人|预算|合同|客户是)/.test(project))fields.project_name=project
  if(manager)fields.manager=manager
  if(customer&&!inside&&!/^(?:我|帮我|内部|客户|一个)$|项目$|^(?:项目|我想|我要|申请|发起)/.test(customer)){
    const parts=customer.split('的')
    fields.customer_name=parts.pop()
    if(parts.length)fields.company_name=parts.join('的')
  }
  const amount=amountIn(q)
  if(amount)fields[inside?'budget':'estimated_amount']=amount
  const remark=label(text,/(?:备注|事由|说明)[为是：:\s]*(.+)/)
  if(remark)fields.remark=remark
  if(!Object.keys(fields).length&&missing.length){
    const slot=['customer_id','project_type'].includes(missing[0])?'customer_name':missing[0]
    if(['manager','project_name','customer_name'].includes(slot))fields[slot]=clean(text.replace(/^(?:是|换成|改成|改为)/,''))
  }
  return fields
}

// Reuse the same bounded, role-specific projection as the form. Resolve again
// on every turn. Neither client nor model can assign the sales owner.
export function normalizeInit(route,{s,scope,u}){
  const d=route.fields
  if(!d.project_type&&!d.customer_id&&!d.customer_name&&!d.company_name&&!d.phone&&!d.estimated_amount){
    return {choiceSlot:'project_type',missing_slots:['project_type'],choices:['客户项目','内部项目'].map(id=>({id,name:id})),
      reply_to_user:'要为客户立项，还是建公司内部项目？客户项目请告诉我客户或公司名称，内部项目审批通过后可直接排期。'}
  }
  d.project_type||='客户项目'
  check(['内部项目','客户项目'].includes(d.project_type),'请明确是客户项目还是内部项目。')
  if(internal(d)){
    for(const k of ['customer_id','customer_name','company_name','phone','estimated_amount'])delete d[k]
  }else{
    delete d.budget
    if(d.phone)permit(allowed(u,B,S))
    const key=d.customer_id||d.phone||d.customer_name||d.company_name
    if(key){
      let hits=initCustomers(s,u,key)
      for(const filter of [d.company_name,d.customer_name,d.phone].filter(x=>x&&x!==key)){
        const ids=new Set(initCustomers(s,u,filter).map(c=>c.id))
        hits=hits.filter(c=>ids.has(c.id))
      }
      if(hits.length!==1){
        delete d.customer_id
        return {missing_slots:['customer_id'],choiceSlot:'customer_id',
          ...(hits.length?{matches:hits}:allowed(u,S)?{newCustomer:true,link:'crm'}:{}),
          reply_to_user:hits.length?'找到多位匹配客户，请按公司和归属销售选择。':'没有找到匹配的客户，请核对公司、姓名或编号，或请销售先建档。'}
      }
      route.customer=hits[0]
      d.customer_id=hits[0].id
      d.customer_name=hits[0].name
      delete d.company_name
      delete d.phone
    }
  }
  const managers=scope.users.filter(v=>allowed(v,P))
  const key=['我','本人'].includes(d.manager)?u.id:d.manager
  const hits=key?managers.filter(v=>v.id.toLowerCase()===key.toLowerCase()||v.name===key):
    allowed(u,P)?[u]:managers
  if(hits.length!==1){
    delete d.manager
    return {choiceSlot:'manager',missing_slots:['manager'],choices:(hits.length?hits:managers).map(v=>({id:v.id,name:v.name+' · '+v.id})),
      reply_to_user:!managers.length?'当前没有在职项目经理，请先配置项目经理。':
        key&&!hits.length?'指定人员不是可选的在职项目经理，请重新选择。':'请选择项目经理。'}
  }
  d.manager=hits[0].id
}
