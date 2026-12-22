// Run from the main project with node hub/vercel/stage.mjs. Deploy only the
// printed directory, never the desktop project, a home directory or a checkout.
import {execFileSync} from 'node:child_process'
import {join,dirname} from 'node:path'
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,lstatSync} from 'node:fs'
const root=join(import.meta.dirname,'../..')
const temp=join(root,'.tmp/vercel')
mkdirSync(temp,{recursive:true,mode:0o700})
const out=mkdtempSync(join(temp,'preview-'))
const sourceFiles=[
  ...('installation operations ops-health ops-store ops-cases backups telemetry linux-reader accounts agenda decision delegation organization organization-input sources management agent agent-guardrails agent-memory insights preferences agent-access agent-binding agent-closure agent-context agent-continuity agent-draft-input agent-entities agent-evidence agent-init agent-planner agent-punch agent-queries agent-query-input agent-tools attendance attention business business-input capabilities chat-models claim-files claim-flow claim-input claim-review cloud conversations core documents employee-query goal-input goal-plan infra knowledge model-settings projects result-check seed server store tasks task-input travel-desk travel-input travel trip-recovery warehouse work-reports vercel/preview vercel/harness harness/budget harness/extract harness/profile harness/runtime harness/specialists').split(' ').map(n=>n+'.mjs'),
  'harness/plugin/index.js',
  ...'expense invoice issuer live oa-client oa-ledger oa-records receipts reports snapshot statistics trip-files trip-input trip-service trip'.split(' ').map(n=>'oa/'+n+'.js'),
  ...'index.html app.js operations.js organization.js decision.js agenda.js goals.js assignments.js account.js memory.js forms.js model-settings.js travel.js style.css'.split(' ').map(n=>'public/'+n)
]
function stage(source,target,transform=text=>text){
  const from=join(root,'hub',source),to=join(out,target)
  if(!lstatSync(from).isFile())throw Error('Expected source file '+source)
  const text=transform(readFileSync(from,'utf8'))
  if(/(?:\bsk-[\w-]{18,}|\byf_[\w-]{18,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\/Users\/|\/\/[^/\s]+:_authToken=)/.test(text))
    throw Error('Sensitive content in '+source)
  mkdirSync(dirname(to),{recursive:true})
  writeFileSync(to,text,{flag:'wx'})
}
for(const file of sourceFiles)stage(file,'hub/'+file)
stage('vercel/handler.mjs','api/preview.mjs')
stage('vercel/build.mjs','build.mjs')
stage('vercel/vercel.json','vercel.json')
stage('package.json','package.json',text=>{
  const p=JSON.parse(text)
  p.scripts={build:'node build.mjs'}
  p.dependencies['@vercel/functions']='4.0.3'
  p.engines.node='24.x'
  delete p.devDependencies
  return JSON.stringify(p,null,2)+'\n'
})
stage('package-lock.json','package-lock.json')
execFileSync('npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund','--cache',join(temp,'npm-cache')],{cwd:out,stdio:['ignore','ignore','inherit']})
console.log(out)
