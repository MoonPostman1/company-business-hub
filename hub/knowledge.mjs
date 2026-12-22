import {H,check,required,permit,allowed,day,date,choice} from './core.mjs'
export const fallback='知识库未查到明确条款，请联系人事财务。'
export const categories=['考勤请假','财务报销','仓库管理','常见问题','经验案例']
export function clean(text){
  const normalized=text.normalize('NFKC').replaceAll('\r','').replace(/[\x00-\x08\x0b-\x1f]/g,'')
  const version=normalized.match(/^(?:文档)?版本号?\s*:\s*([^\n ]+)/m)?.[1]
  const effective=normalized.match(/^生效日期\s*:\s*(\d{4}[-./年]\d{1,2}[-./月]\d{1,2})/m)?.[1]?.split(/[-./年月]/).map(n=>n.padStart(2,'0')).join('-')
  const content=normalized.split('\n').map(x=>x.trim()).filter(x=>x&&!/^(?:第?\s*\d+\s*页|[-— ]*\d+[-— ]*|(?:文档)?版本号?\s*:.*|生效日期\s*:.*|目录|内部资料|仅限内部使用|.*\.{4,}\s*\d+|(?:页眉|页脚|水印):.*)$/.test(x)).join('\n')
  return {version,effective,content}
}
export function chunks(source,faq=false){
  const list=[]
  const parts=clean(source).content.split(faq?/\n(?=(?:问[:：]|Q[:：])|[^\n,，]+[,，])/i:/\n(?=#{1,6}\s|第[一二三四五六七八九十百\d]+[章节条]|[一二三四五六七八九十]+、)/)
  for(const text of parts.filter(Boolean)){
    if(faq){list.push(text);continue}
    let i=0
    while(i<text.length){
      let end=Math.min(i+350,text.length)
      if(end<text.length){
        const pos=Math.max(...['。','\n','！','？'].map(c=>text.lastIndexOf(c,end-1)))
        if(pos>i+250)end=pos+1
      }
      list.push(text.slice(i,end))
      if(end===text.length)break
      i=end-60
    }
  }
  return list
}
export function publish({s,u,d,id,now,file}){
  permit(allowed(u,H))
  const title=required(d.title,'制度名',80),version=required(d.version,'版本号',40)
  const category=choice(d.policy_category,categories,'制度分类')
  const content=required(d.content,'制度正文',120000)
  if(category==='经验案例'){
    const text=[title,version,content].join('\n').normalize('NFKC')
    check(!d.attachment,'经验仅发布人工审核过的脱敏摘要，请移除原始附件。')
    const labels=[...s.users.map(x=>x.name),...s.customers.flatMap(c=>[c.company,c.name]),...s.projects.map(p=>p.name.split(' · ')[0])]
    check(!labels.some(x=>x&&text.includes(x))&&!/(?:[a-z]\d{2,}|REQ-|TR-|EX-|YF\d|sk-|yf_|token|密钥|密码|凭证|[\d -]{8,}|@|经纬度|https?:|[¥￥]|\d+\s*(?:万|元))/i.test(text),
      '经验中请去除人名、客户与项目名、编号、金额及敏感信息，再由人事财务核对发布。')
  }
  const parts=chunks(content,category==='常见问题')
  check(parts.length&&parts.length<=500,'正文为空或超过 500 个分块，请按章节整理。')
  const effective=date(d.effective,'生效日期')
  check(effective<=day(now),'本次只发布已生效的版本。')
  for(const prev of s.policies.filter(p=>p.title===title&&p.category===category)){
    check(prev.version!==version,'该版本号已使用。')
    if(prev.active)check(effective>=prev.effective,'不能用旧制度覆盖新版本。')
    prev.active=false
  }
  const doc={id,title,category,version,effective,active:true,owner:u.id,at:now,parts}
  if(d.attachment)doc.attachment=file('policy')
  if(ctxVectors(d))doc.vectors=d._vectors
  s.policies.push(doc)
  return {title:category==='经验案例'?'确认脱敏并发布全员可见的经验摘要':'发布制度并归档同名旧版',data:{title,version,category,effective,count:parts.length,preview:parts.slice(0,10)},doc_id:id,chunk_count:parts.length}
}
const ctxVectors=d=>Array.isArray(d._vectors)
export function records(doc){
  return doc.parts.map((content,i)=>({chunk_id:doc.id+'-'+(i+1),kb_type:'policy_kb',entity_id:doc.id,policy_category:doc.category,
    title:doc.title,version:doc.version,is_active:doc.active,owner:doc.owner,last_updated:doc.at,effective:doc.effective,content}))
}
export const customerRecord=c=>({chunk_id:c.id+'-1',kb_type:'customer_kb',entity_id:c.id,customer_name:c.name,phone:c.phone,
  is_active:true,owner:c.owner,last_updated:c.changed||c.at,content:[c.name,c.company,c.address,...c.notes].join(' · ')})
const surface=v=>v.normalize('NFKC').toLowerCase()
  .replace(/(?:漏|忘记?|补)打卡|(?:漏|忘记?)签[到退]?/g,'补签')
  .replace(/下班(?:打卡)?|早退/g,'签退').replace(/上班(?:打卡)?|迟到|打卡/g,'签到')
  .replace(/倒休|串休/g,'调休').replace(/年休假/g,'年假').replace(/孕产假|孕假|产假/g,'孕产假')
  .replace(/每个?月|一天|能否|是否|公司|允许|可以|怎么|如何|需要|申请|办理|制度|规定|告诉我|我想|能不能|多少|具体|几次|什么|一下|标准|关于|请问|报多少|有哪些|[？?。的了呢嘛吗呀，、！ ]/g,'')
const topics=['补签','加班','调休','事假','罚款','扣钱','扣款','病假','请假','年假','孕产假','签退','签到','午休','报销','发票','丢失','损耗','赔偿','领用','维修','归库','住宿','差旅','转交','证明','宠物','寄养','餐费','餐补','婚假','产检','折旧','交通']
const bigrams=q=>[...new Set(Array.from(q).slice(1).map((_,i)=>q.slice(i,i+2)))]
export function searchPolicy(s,query,asOf,vector){
  const q=surface(required(query,'咨询内容',600)),words=bigrams(q)
  const entities=topics.filter(x=>q.includes(x))
  const special=entities.filter(x=>!['请假','报销','差旅'].includes(x))
  const target=special.length?special:entities
  const norm=v=>Math.sqrt(v.reduce((sum,x)=>sum+x*x,0))
  const queryNorm=vector&&norm(vector)
  const hits=[]
  const conditions=[[/旷工/,/旷工/],[/扣钱|扣款|扣工资|扣薪|罚款/,/扣钱|扣款|扣工资|扣薪|罚款/],[/处罚|惩罚/,/处罚|惩罚/],[/寄养|宠物/,/寄养|宠物/]]
  for(const doc of s.policies.filter(p=>p.category!=='经验案例'&&p.active&&p.effective<=asOf)){
    for(const [i,row] of records(doc).entries()){
      const content=surface(row.content)
      const ratio=words.length?words.filter(w=>content.includes(w)).length/words.length:0
      const v=doc.vectors?.[i]
      const scale=queryNorm&&v?.length===vector.length?queryNorm*norm(v):0
      const sim=scale?v.reduce((n,x,j)=>n+x*vector[j],0)/scale:0
      // Generic terms alone ("报销"/"请假") are not sufficient evidence for a specific entitlement.
      const lexical=ratio>0&&target.every(x=>content.includes(x))&&(special.length>0||ratio>=.58)
      if(!lexical&&!(sim>=.74))continue
      if(conditions.some(([question,evidence])=>question.test(query)&&!evidence.test(row.content)))continue
      hits.push({...row,score:+(ratio+.3*sim+(content.includes(q)?.3:0)).toFixed(4)})
    }
  }
  const chunks=hits.sort((a,b)=>b.score-a.score).slice(0,5)
  return {chunks,reply:chunks.length?chunks.slice(0,2).map(x=>'《'+x.title+'》 '+x.version+' · '+x.chunk_id+'\n'+x.content).join('\n\n'):fallback}
}

// Experience is curated, published text. It has no authority over policy or
// over the current state of a project. Neither draft chats nor file contents
// are ever searched for examples.
export function knowledgeRequest(q){
  if(/(?:发布|导入|上传|新增).*(?:制度|规定|经验案例)/.test(q))return
  if(/类似.{0,8}(?:项目|案例|问题)|历史经验|经验案例|经验教训|以往.{0,8}(?:教训|案例|经验)|容易出问题的地方/.test(q))return {query:q,experience:true}
  if(/制度|条款|规定|知识库/.test(q)&&/旧版|上一版|历史版本|历次版本|以前版本|各版/.test(q))return {query:q,history:true}
}
export function searchExperience(s,scope,query,today){
  const visible=new Set(scope.policies.filter(x=>x.category==='经验案例'&&x.active&&x.effective<=today).map(x=>x.id))
  const words=bigrams(surface(query.replace(/项目|类似|之前|历史|经验|案例|参考|容易|问题|有哪些|地方|教训/g,'')))
  const examples=s.policies.filter(x=>visible.has(x.id)).flatMap(doc=>records(doc).map(row=>{
    const content=surface(row.title+row.content)
    return {id:row.chunk_id,title:row.title,effective:row.effective,version:row.version,content:row.content,
      hits:words.filter(w=>content.includes(w)).length}
  })).filter(r=>r.hits||!words.length).sort((a,b)=>b.hits-a.hits||b.effective.localeCompare(a.effective)).slice(0,3)
  return {examples,link:'knowledge',reply_to_user:examples.length?
    '经审核的经验仅供参考，办理时以现行制度为准。\n'+examples.map(x=>'《'+x.title+'》 '+x.version+' · '+x.id+'\n'+x.content).join('\n'):
    '没有查到已审核的相关经验案例。可由人事财务核对后发布脱敏摘要。'}
}
export function policyVersions(scope,query){
  const title=query.match(/《([^》]+)》/)?.[1]
  const documents=scope.policies.filter(p=>p.category!=='经验案例'&&(!title||p.title===title))
    .sort((a,b)=>b.effective.localeCompare(a.effective)||b.at-a.at)
    .map(({id,title,category,effective,active,version})=>({id,title,category,effective,active,version}))
  return {documents,link:'knowledge',reply_to_user:'当前权限内可见的制度版本（旧版仅供追溯）\n'+
    (documents.map(x=>'《'+x.title+'》 '+x.version+' · '+x.effective+' · '+(x.active?'现行':'已归档')).join('\n')||'暂无记录。')}
}
