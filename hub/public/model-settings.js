import {e,ico} from './forms.js'

// In the hosted demo a visitor controls their tab's keys. Only a test or a
// model conversation passes one to the server. Desktop storage stays unchanged.
const slot=id=>'yf-visitor-key-'+id
const readKey=id=>sessionStorage.getItem(slot(id))
export function visitorOptions(providers){
  const options=providers.filter(p=>readKey(p.id)).map(p=>[p.id,p.label])
  return {aiReady:!!options.length,defaultProvider:'local',modelOptions:[...options,['local','本地模式']]}
}
export function visitorTurn(input,providers){
  for(const {id} of providers){
    const key=readKey(id)
    if(key&&input.message?.includes(key))throw Error('请勿将 API Key 粘贴到对话中。')
  }
  if(!input.provider||input.provider==='local')return input
  const key=providers.some(p=>p.id===input.provider)&&readKey(input.provider)
  if(!key)throw Error('请先在「API 设置」中填写密钥。')
  return {...input,visitor_key:key}
}
function configureTab(api,path,providers,action,id,typed){
  if(action==='test')return api(path,{action,provider:id,key:typed||readKey(id)})
  if(action==='remove')sessionStorage.removeItem(slot(id))
  else{
    if(!/^[A-Za-z0-9._~+\/=-]{8,512}$/.test(typed))throw Error('请输入完整的 API Key，请勿添加空格或 Bearer 前缀。')
    sessionStorage.setItem(slot(id),typed)
  }
  return visitorOptions(providers)
}

export async function openModelSettings({api,dialog,popup,provider,apply}){
  const path='/api/model-settings'
  const {providers,harnessReady,hostedPreview,personalModels}=await api(path)
  if(hostedPreview)for(const p of providers)if(readKey(p.id))p.source='saved'
  const statuses={saved:hostedPreview?'当前标签页已配置':personalModels?'本账号已配置':'本机已保存',legacy:'已有配置',environment:'环境变量',empty:'未配置'}
  const cards=providers.map(p=>'<button type="button" data-service="'+e(p.id)+'" aria-pressed="false">'+
    '<strong>'+e(p.id==='deepseek'?'DeepSeek 官方':'AIHubMix')+'</strong>'+
    '<span class="model-status '+(p.source==='empty'?'inactive':'')+'">'+e(statuses[p.source])+'</span></button>').join('')
  popup('模型 API 设置',
    '<form id="model-settings" autocomplete="off">'+
    '<div class="model-services" role="group" aria-label="选择模型提供商">'+cards+'</div>'+
    '<div class="model-detail"></div>'+
    (!harnessReady?'<p class="warn">未检测到 DeepSeek Harness。可以配置和测试 API，使用云端助手还需按项目说明安装 dsh。</p>':'')+
    '<div class="model-secret"><label for="model-secret">API Key</label>'+
    '<input type="password" id="model-secret" maxlength="512" autocomplete="new-password" spellcheck="false" autocapitalize="off" aria-describedby="model-source"></div>'+
    '<p id="model-source"></p><p class="model-tip">'+ico('shield-check',16)+
    '<span>'+(hostedPreview?'密钥只保存在当前标签页。测试和对话时，本站服务器会临时转发给所选服务商，费用由你的账户承担。使用公共设备后请移除密钥。':personalModels?'此密钥只供你的账号使用，保存在本机项目目录外。测试和对话会向所选提供商发起请求，可能产生费用。':'密钥仅保存在本机项目目录外，供本机各演示身份共用。测试仅发送一条简短消息，可能产生少量费用。')+'</span></p>'+
    '<p class="model-result" role="status" aria-live="polite"></p>'+
    '<div class="footer"><button type="button" class="plain danger" data-key-action="remove">移除密钥</button>'+
    '<button type="button" data-key-action="test">测试连接</button><button type="submit" class="primary">保存并使用</button></div>'+
    '<div class="model-remove" hidden><p></p><div class="actions"><button type="button" data-key-action="keep">取消</button>'+
    '<button type="button" class="danger" data-key-action="delete">确定移除</button></div></div></form>','model-dialog')
  const form=dialog.querySelector('#model-settings')
  const find=selector=>form.querySelector(selector)
  const key=find('#model-secret'),message=find('.model-result'),remove=find('.model-remove')
  let current,pending=false
  const feedback=(text='',kind='')=>{
    message.textContent=text
    message.className='model-result '+kind
  }
  function controls(){
    const typed=!!key.value.trim()
    for(const node of form.querySelectorAll('button,input'))node.disabled=pending
    find('[type=submit]').disabled=pending||!typed
    find('[data-key-action=test]').disabled=pending||(!typed&&current.source==='empty')
    find('.footer').hidden=!remove.hidden
    find('.model-secret').hidden=current.source==='environment'
    find('[type=submit]').hidden=current.source==='environment'
    find('[data-key-action=remove]').hidden=current.source!=='saved'
  }
  function select(id){
    current=providers.find(p=>p.id===id)||providers[0]
    for(const button of form.querySelectorAll('[data-service]'))
      button.setAttribute('aria-pressed',String(button.dataset.service===current.id))
    find('.model-detail').textContent='模型　'+current.model
    key.value=''
    key.placeholder=current.source==='empty'?'粘贴该提供商的 API Key':'留空测试当前密钥，输入新密钥可替换'
    find('#model-source').textContent=current.invalid?'本机密钥文件不可用，请检查文件权限或重新保存。':({
      empty:'保存后立即切换到该模型，也可以继续使用本地模式。',
      environment:'密钥由启动环境管理。请在环境变量中修改并重启应用。',
      legacy:'当前使用原有本机配置。保存新密钥会优先使用新配置，原文件保持不变。',
      saved:current.restoresLegacy?'当前使用本机保存的密钥。移除后会恢复原有配置。':'已保存的密钥不会在这里显示。'
    })[current.source]
    remove.hidden=true
    feedback()
    controls()
  }
  async function run(action){
    if(pending)return
    const id=current.id
    const typed=key.value.trim()
    if(action==='save'&&!typed)return
    pending=true
    controls()
    feedback(action==='test'?'正在测试连接…':'正在更新配置…')
    try{
      const result=hostedPreview?await configureTab(api,path,providers,action,id,typed):await api(path,{action,provider:id,...(typed&&action!=='remove'?{key:typed}:{})})
      if(action==='test'){
        feedback('连接成功'+(typed?'。新密钥尚未保存。':'。'),'ok')
        return
      }
      key.value=''
      if(form.isConnected)dialog.close()
      apply(result,action,id)
    }catch(err){
      feedback(err.message,'failed')
    }finally{
      pending=false
      controls()
    }
  }
  form.onsubmit=ev=>{ev.preventDefault();if(remove.hidden)run('save')}
  form.onclick=ev=>{
    const button=ev.target.closest('button')
    if(!button||pending)return
    const {service,keyAction}=button.dataset
    if(service&&service!==current.id)select(service)
    if(keyAction==='test')run('test')
    if(keyAction==='delete')run('remove')
    if(keyAction==='remove'||keyAction==='keep'){
      key.value=''
      feedback()
      remove.hidden=keyAction==='keep'
      find('.model-remove p').textContent=hostedPreview?'从当前标签页移除 '+current.label+' 的密钥？':'移除 '+current.label+' 的本机密钥？'+
        (current.restoresLegacy?'此操作会恢复原有配置。':'其他演示身份也将无法再使用这份密钥。')
      controls()
    }
  }
  key.oninput=()=>{feedback();controls()}
  dialog.addEventListener('close',()=>{key.value='';form.remove()},{once:true})
  select(provider)
}
