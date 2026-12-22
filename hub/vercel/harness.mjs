import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import llm from '@deepseek-ai/dsh-llm'
import sessions from '@deepseek-ai/dsh-session-store'
import data from '@deepseek-ai/dsh-session-data-persisted'
import projection from '@deepseek-ai/dsh-session-projection'
import prompt from '@deepseek-ai/dsh-system-prompt'
import toolService from '@deepseek-ai/dsh-tools'
import * as registry from '@deepseek-ai/dsh-tool-registry-native'
import agents from '@deepseek-ai/dsh-agent'
import loop from '@deepseek-ai/dsh-agent-loop'
import {registerWork,name,inject} from '../harness/plugin/index.js'

// Fresh installations, Docker and Vercel can load the same DSH components in a short-lived,
// isolated context, with no filesystem persistence, CLI or provider credentials.
export async function invokeHosted({q,tools,signal,handle}){
  const ctx=new Context(),handles=new Map(),id='session-'+randomUUID()
  // A provider may ignore abort. Release its pending turn so the agent can
  // become idle and dispose its context without waiting for a late response.
  const stopped=Promise.withResolvers()
  const cancel=()=>{
    stopped.resolve()
    handles.get(id)?.cancel({kind:'user'})
  }
  let run,failure
  async function request(_,type,packet){
    if(failure)throw failure
    signal.throwIfAborted()
    try{
      const result=await Promise.race([handle({type,...packet}),stopped.promise])
      signal.throwIfAborted()
      return result
    }
    catch(err){failure=err;throw err}
  }
  try{
    for(const plugin of [llm,sessions,data,projection,prompt,toolService,registry,agents,loop]){
      const config=plugin===prompt?{includeHarnessIdentity:false,includeRuntimeContext:false,personaPrefix:'LZX 办公助手'}:{}
      await ctx.plugin(plugin,config).await()
    }
    await ctx.plugin({name,inject,apply(c){run=registerWork(c,request,handles)}}).await()
    signal.throwIfAborted()
    signal.addEventListener('abort',cancel,{once:true})
    await run({id,q,tools:tools.map(t=>t.function)})
    signal.throwIfAborted()
    if(failure)throw failure
  }catch(err){throw failure||err}
  finally{
    signal.removeEventListener('abort',cancel)
    await ctx.fiber.dispose()
  }
}
