import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline'
export const name='lzx-hub'
export const inject=['llm','tools','agents','agentLoop']
const emit=data=>process.stdout.write('YF '+JSON.stringify(data)+'\n')
const pending=new Map()
function request(id,type,data){
  const seq=randomUUID()
  return new Promise(resolve=>{
    pending.set(seq,resolve)
    emit({id,seq,type,...data})
  })
}
// Both the desktop worker and hosted sessions use this same Harness adapter.
// The transport receives only the task and sanitized tool messages.
export function registerWork(ctx,request,handles){
  const adapter={
    providerInfo:id=>({id,name:id}),providerRetryPolicy:()=>undefined,
    imageRequestPricing:()=>undefined,listModels:async()=>[],
    resolveModel:async(provider,id)=>({provider,id,name:id}),
    async prepareCall(provider,id){return {model:await this.resolveModel(provider,id),stream:this.stream}},
    async *stream({sessionId,messages,tools}){
      const result=await request(sessionId,'model',{messages,tools:tools?.map(t=>t.name)})
      const calls=result.calls||[]
      const blocks=calls.length?calls.map(c=>({type:'tool-call',id:c.id,name:c.name,arguments:JSON.stringify(c.args)})):
        [{type:'text',text:result.text||' '}]
      for(const [index,block] of blocks.entries()){
        yield {type:'block-start',index,blockType:block.type}
        yield block.type==='text'?{type:'text-delta',index,text:block.text}:
          {type:'tool-call-delta',index,id:block.id,name:block.name,argumentsDelta:block.arguments}
        yield {type:'block-end',index,block}
      }
      yield {type:'finish',reason:{kind:calls.length?'tool-calls':'stop'}}
    }
  }
  ctx.llm.registerAdapter(['work'],adapter)
  return async function run({id,q,tools}){
    let handle
    try{
      handle=await ctx.agents.create({sessionId:id,meta:{cwd:process.cwd()},agentOptions:{provider:'work',model:'lzx'},
        setup:async scope=>{
          for(const spec of tools)scope.tools.register({...spec,
            isConcurrencySafe:()=>spec.name==='delegate',
            output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
            execute:async(args,exec)=>(await request(id,'tool',{name:spec.name,callId:exec.callId,args})).content
          })
        }})
      const {agent}=handle
      let completed=false
      agent.ctx.on('session/event',(s,e)=>{if(s===agent.session&&e.type==='assistant/message')completed=true})
      handles.set(id,agent)
      await agent.followup({id:randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text:q}]})
      await agent.whenIdle()
      if(!completed)throw Error('Agent failed')
    }finally{
      handles.delete(id)
      await handle?.dispose()
    }
  }
}

export function apply(ctx){
  const handles=new Map()
  const run=registerWork(ctx,request,handles)
  const input=createInterface({input:process.stdin})
  input.on('line',line=>{
    const x=JSON.parse(line)
    if(x.seq){pending.get(x.seq)?.(x);pending.delete(x.seq)}
    else if(x.cancel)handles.get(x.id)?.cancel({kind:'user'})
    else run(x).then(()=>emit({id:x.id,type:'end'}),()=>emit({id:x.id,type:'error'}))
  })
  input.on('close',()=>process.exit(0))
  emit({type:'ready'})
}
