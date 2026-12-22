import {btn,e,ico} from './forms.js'

// Only a random cookie selector lives in sessionStorage. The session credential
// is HttpOnly. A fresh login always uses a new selector, even in a cloned tab.
const key='yf-login-tab'
const fresh=()=>crypto.randomUUID()
let tab=sessionStorage.getItem(key)||''
export const tabHeaders=()=>tab?{'X-LZX-Tab':tab}:{}
export const hasTab=()=>!!tab
export const storageKey=name=>tab?name+':'+tab:name
let leaving=false

function clearTab(){
  for(const name of ['yf-chat-provider','yf-current-chat']){
    sessionStorage.removeItem(storageKey(name))
    sessionStorage.removeItem(name)
  }
  sessionStorage.removeItem(key)
  tab=''
}
export function exitAccount(message=''){
  if(leaving)return
  leaving=true
  document.querySelector('#dialog')?.close()
  document.querySelector('#dialog')?.replaceChildren()
  document.querySelector('#root')?.replaceChildren()
  document.querySelector('#toast').hidden=true
  clearTab()
  if(message)sessionStorage.setItem('yf-login-hint',message)
  history.replaceState(null,'',location.pathname)
  location.reload()
}
export function watchAccount(ttl,api,update){
  const startTab=tab
  async function verify(){
    if(leaving||document.hidden)return
    if(startTab!==sessionStorage.getItem(key))return location.reload()
    try{await update(await api('/api/account/session'))}catch{/* 401 is handled by api(). */}
  }
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
  document.addEventListener('visibilitychange',verify)
  setInterval(verify,30000)
  setTimeout(()=>exitAccount('登录已过期，请重新登录。未确认的操作不会提交。'),Math.max(1,ttl))
}

const mark='<svg aria-hidden="true" width="34" height="34" viewBox="0 0 32 32"><path d="M14 2 2 23h12zm3 6v15h12z" fill="#7de2c6"/><path d="M2 26h27l-5 4H7z" fill="white"/></svg>'
// Inlined vector illustration stays available offline.
const harbour='<svg aria-hidden="true" class="harbour" viewBox="0 0 420 375" fill="none">'+
  '<defs><linearGradient id="water" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#41ac98" stop-opacity=".6"/><stop offset="1" stop-color="#124746" stop-opacity="0"/></linearGradient>'+
  '<linearGradient id="sail" x1="120" y1="42" x2="220" y2="255" gradientUnits="userSpaceOnUse"><stop stop-color="#fcfff9"/><stop offset="1" stop-color="#a2edda"/></linearGradient></defs>'+
  '<circle cx="293" cy="154" r="72" fill="#80dec2" opacity=".14"/><circle cx="293" cy="154" r="53" fill="#a6efd5"/>'+
  '<path fill="#338b81" d="m0 200 47-25 37 15 45-24 90 28 58-19 39 11 74-44 30 10v91H0z"/>'+
  '<path fill="#1d6c67" d="m0 187 57 22 81-12 79 16 75-18 40 6 88-31v66H0z"/>'+
  '<path fill="#154c4d" d="m0 209 69 14 51-4 103 9 120-11 77-16v42H0z"/>'+
  '<path d="M0 233h420v142H0z" fill="url(#water)"/>'+
  '<g stroke="#a5f2df" stroke-linecap="round"><path d="M29 251h52m226-5h75m-92 6h32M75 294h49m23 13h56m49 5h31m38-43h28M42 324h19m135 7h43m-75 29h13M271 235h36" opacity=".52"/>'+
  '<path d="M94 110q6-3 12 2 3-7 11-8m-43 23q5-2 8 1 3-5 7-6m213-53q8-3 13 2 4-7 12-7" stroke-width="1.8"/></g>'+
  '<path d="M207 50 101 240h106z" fill="url(#sail)"/><path d="m216 96 72 144h-72z" fill="#64d3b1"/>'+
  '<path d="m98 249 199-1-28 20H126z" fill="#ddfff6"/><path d="M207 49v19l-36 3z" fill="#55d8b4"/>'+
  '<path d="m120 278 75 1 88-3-58 11h-61zm30 17 66 2 25-2-58 6z" fill="#a3f4d8" opacity=".35"/></svg>'

const passField=(label,name,placeholder,autocomplete)=>'<div class="account-field"><label for="login-'+name+'">'+label+'</label>'+
  '<div class="login-input">'+ico('lock-keyhole',17)+'<input type="password" id="login-'+name+'" name="'+name+'" required autocomplete="'+autocomplete+
  '" maxlength="'+(autocomplete==='new-password'?256:2048)+'" placeholder="'+placeholder+'">'+
  '<button type="button" class="plain reveal" aria-label="显示'+label+'" aria-pressed="false">'+ico('eye',17)+'</button></div></div>'
const newFields=()=>passField('新密码','token','至少 15 个字符','new-password')+
  passField('确认新密码','repeat','再次输入新密码','new-password')
function bindForm(form,icons,submit){
  icons()
  for(const b of form.querySelectorAll('.reveal')){
    b.onclick=()=>{
      const field=b.previousElementSibling,show=field.type==='password'
      field.type=show?'text':'password'
      b.setAttribute('aria-pressed',String(show))
      b.setAttribute('aria-label',(show?'隐藏':'显示')+b.closest('.account-field').querySelector('label').textContent)
      b.innerHTML=ico(show?'eye-off':'eye',17)
      icons()
      field.focus()
    }
  }
  form.onsubmit=async event=>{
    event.preventDefault()
    const send=form.querySelector('button[type=submit]'),warning=form.querySelector('[role=alert]')
    if(send.disabled)return
    const values=Object.fromEntries(new FormData(form))
    warning.textContent=''
    if('repeat' in values){
      if([...values.token.trim()].length<15||[...values.token].length>128){
        warning.textContent='请设置 15 至 128 个字符的密码，可以使用长句。'
        return form.elements.token.focus()
      }
      if(values.token!==values.repeat){
        warning.textContent='两次输入的密码不一致，请重新核对。'
        return form.elements.repeat.focus()
      }
      delete values.repeat
    }
    form.setAttribute('aria-busy','true')
    const controls=form.querySelectorAll('button,input')
    controls.forEach(n=>n.disabled=true)
    try{await submit(values)}catch(err){
      warning.textContent=err.message
      form.removeAttribute('aria-busy')
      controls.forEach(n=>n.disabled=false)
    }
  }
}
export function loginPage(root,mode,icons,setup){
  const managed=mode==='password'
  const hint=sessionStorage.getItem('yf-login-hint')||''
  sessionStorage.removeItem('yf-login-hint')
  document.title='登录 · LZX Work'
  root.className='login-page'
  root.innerHTML='<section class="login-shell"><div class="login-brand"><div class="brand">'+mark+'LZX <em>Work</em></div>'+
    '<div class="login-caption"><strong>团队协作</strong><p>个人对话独立保存，业务提交后按权限流转。</p></div>'+harbour+
    '</div><div class="login-pane"></div></section>'
  const pane=root.querySelector('.login-pane')
  const field=(label,name,placeholder,icon,options='required')=>'<div class="account-field"><label for="login-'+name+'">'+label+'</label>'+
    '<div class="login-input">'+ico(icon,17)+'<input id="login-'+name+'" name="'+name+'" maxlength="40" placeholder="'+placeholder+'" '+options+'></div></div>'
  function draw(first=false,id=''){
    const tabs=managed&&!setup?'<div class="login-tabs" role="group" aria-label="登录方式">'+
      '<button type="button" data-mode="login" aria-pressed="'+!first+'">密码登录</button>'+
      '<button type="button" data-mode="activate" aria-pressed="'+first+'">首次登录</button></div>':''
    const heading=setup?'创建管理员账号':first?'激活员工账号':'登录工作台'
    const help=setup==='container'?'在安装机器运行 <code>npm run hub:deploy -- production setup</code>，打开取出的文件。':
      '打开项目的 <strong>secrets/员工激活码/首次设置.txt</strong>，复制一次性设置码。'
    pane.innerHTML='<form method="post" id="login" class="account-form'+(setup||first?' first-access':'')+'">'+
      '<h1>'+heading+'</h1>'+tabs+
      (setup?'<p class="login-hint">'+help+' 设置成功后，只有受邀员工可以加入。</p>':
        hint&&!first?'<p class="login-hint" role="status">'+e(hint)+'</p>':'')+
      '<div class="account-field"><label for="employee-id">'+(setup?'管理员账号（同时用作工号）':first||!managed?'员工编号':'登录名或工号')+'</label><div class="login-input">'+ico('user-round',17)+
      '<input name="user_id" id="employee-id" required maxlength="40" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="'+
      (setup?'字母、数字、短横线或下划线':first||!managed?'请输入工号':'请输入登录名或工号')+'" value="'+e(id)+'"></div></div>'+
      (setup?field('姓名','employee_name','在团队中显示的姓名','contact','required autocomplete="name"')+
          passField('一次性设置码','code','从首次设置文件中复制','one-time-code')+newFields():
        first?field('个人登录名（选填）','login_name','留空则直接用工号登录','at-sign','autocapitalize="off" autocomplete="off" spellcheck="false"')+
          passField('一次性激活码','code','请输入专属激活码','one-time-code')+newFields():
        passField(managed?'密码':'登录口令','token',managed?'请输入密码':'请输入组织分配的登录口令','current-password'))+
      '<p role="alert"></p><button class="primary login-submit" type="submit">'+(setup?'创建并进入工作台':first?'激活并登录':'登录')+ico('arrow-right',18)+'</button>'+
      (setup?'<details class="account-help"><summary>找不到设置码？</summary><p>本机总启动器中可打开「激活码文件夹」。设置码 7 天内有效，已过期或文件遗失时请重启服务，再打开新文件。若已完成设置，请刷新登录。</p></details>':
      '<details class="account-help"><summary>'+(managed?(first?'如何获取激活码？':'忘记密码？'):'需要帮助？')+'</summary><p>'+
      (managed?(first?'请向管理员领取本人专属激活码。激活码 7 天内有效，只能使用一次。':'请联系管理员重发本人的激活码，再选择「首次登录」设置新密码。'):'请联系管理员确认员工编号和登录口令。')+
      '</p></details>')+'</form>'
    const form=pane.querySelector('form')
    for(const b of form.querySelectorAll('[data-mode]'))b.onclick=()=>{
      if(b.getAttribute('aria-pressed')==='true')return
      draw(b.dataset.mode==='activate',form.elements.user_id.value)
    }
    bindForm(form,icons,async values=>{
      const selector=fresh()
      const res=await fetch('/api/login',{method:'POST',redirect:'error',
        headers:{'X-LZX-Hub':'1','X-LZX-Tab':selector,'Content-Type':'application/json'},
        body:JSON.stringify({...values,...(setup?{action:'setup'}:first&&{action:'activate'})})})
      if(!res.ok)throw Error((await res.json()).error||'登录失败，请重试。')
      clearTab()
      sessionStorage.setItem(key,selector)
      form.reset()
      location.reload()
    })
  }
  draw()
}
export function accountDetails(user,role,managed){
  return '<div class="account-info"><span class="avatar">'+e(user.name.slice(-2))+'</span><div><h3>'+e(user.name)+
    ' <small>'+e(user.id)+'</small></h3><p>'+e([user.dept,role].filter((v,i,a)=>v&&a.indexOf(v)===i).join(' · '))+'</p></div></div>'+
    '<p class="intro">对话、草稿、记忆和模型密钥仅供本账号使用。退出登录后，未提交的确认卡会失效。</p>'+
    '<a class="link account-new" href="/" rel="noopener noreferrer" target="_blank">'+ico('external-link',15)+'打开独立登录页</a>'+
    '<div class="footer">'+(managed?btn('修改密码','changePassword'):'')+btn(ico('log-out')+'退出登录','logout','','danger')+'</div>'
}
export function changePassword({dialog,popup,api,icons}){
  popup('修改密码','<form method="post" class="account-form" id="change-password">'+
    '<p class="intro">修改后，本账号在所有设备上都需要重新登录。</p>'+
    passField('当前密码','current','请输入当前密码','current-password')+newFields()+
    '<p role="alert"></p><div class="footer">'+btn('取消','close')+
    '<button type="submit" class="primary">修改并退出登录</button></div></form>','account-dialog')
  bindForm(dialog.querySelector('#change-password'),icons,async values=>{
    await api('/api/account/password',values)
    exitAccount('密码已更新，请使用新密码登录。')
  })
}

// Ordinary links cannot supply the tab header. Keep selectors and credentials
// out of URLs and use the exact same authenticated fetch as the rest of the UI.
export async function openAttachment(link,api){
  const res=await api(link.getAttribute('href'))
  const blob=await res.blob()
  const disposition=res.headers.get('content-disposition')||''
  const name=disposition.match(/filename\*=UTF-8''(.+)$/i)?.[1]
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  if(disposition.startsWith('inline')&&/^application\/pdf$|^image\/(png|jpeg|webp)$/.test(blob.type)){
    a.target='_blank'
    a.rel='noopener noreferrer'
  }else a.download=name?decodeURIComponent(name):link.textContent.trim()
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
