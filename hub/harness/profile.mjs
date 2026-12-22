import {mkdirSync,mkdtempSync,symlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

// A positive list, independent of every personal DSH profile. No desktop,
// HTTP listener, filesystem tools, terminal, MCP, credential store or telemetry.
export function profile(){
  const dir=join(import.meta.dirname,'../../.tmp')
  mkdirSync(dir,{recursive:true,mode:0o700})
  const home=mkdtempSync(join(dir,'harness-'))
  const profile=join(home,'profiles/work')
  mkdirSync(join(profile,'node_modules'),{recursive:true})
  symlinkSync(join(import.meta.dirname,'plugin'),join(profile,'node_modules/dsh-lzx-hub'))
  const bundle={name:'dsh-profile-work',private:true,dependencies:{'dsh-lzx-hub':'link:'+join(import.meta.dirname,'plugin')},dsh:{profile:{bundles:[]}}}
  const plugins=['llm','session-store','session-projection','system-prompt','tools','tool-registry-native',
    'agent','agent-loop','session-persistence-jsonl','session-data-persisted']
  const settings={
    'system-prompt':{includeHarnessIdentity:false,includeRuntimeContext:false,personaPrefix:'LZX 办公助手'},
    'session-persistence-jsonl':{root:join(home,'sessions'),compression:'none'}
  }
  const entries=plugins.map(id=>({id,name:'@deepseek-ai/dsh-'+id,config:settings[id]}))
  entries.push({id:'work',name:'dsh-lzx-hub'})
  writeFileSync(join(profile,'package.json'),JSON.stringify(bundle))
  writeFileSync(join(profile,'cordis.patch.yml'),JSON.stringify([{insert:entries}]))
  return home
}
