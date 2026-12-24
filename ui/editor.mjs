import {celebrations, createHolidayEffects} from './holidays.mjs'
import {createVault,sealVault,unlockVault,isVault,isEnvironmentMap} from './vault.mjs'
import {safeRequest,safeResponse,safeCurl,exportResponse,secretValues,REDACTED} from './privacy.mjs'
import {captureNames,evaluate} from './checks.mjs'
import {ChainVariables} from './chain.mjs'
import {renderTests} from './test-editor.mjs'
import {createEnvironmentEditor,variableToken} from './environment-editor.mjs'
import {openMenu} from './menu.mjs'
import {collectionOptions,containsItem,duplicateItem,moveItem,replaceItem,withFlag} from './collections.mjs'
import {indexCollections,projectCollections,revealAncestors,readExpanded,saveExpanded,COLLECTION_PAGE} from './collection-tree.mjs'
import {formatJson,readReply,responseView as drawResponse,formatDuration} from './response.mjs'
import {createCompare} from './compare.mjs'
import {icon} from './icons.mjs'
import {writeSession,restoreSession,scopedStorage,fingerprint} from './drafts.mjs'
import {createLoadTest} from './load-test.mjs'
import {createCollectionRunner} from './collection-runner.mjs'
import {blank,parse,sync,query,build,curl,substitutedJsonText} from './request.mjs'
import {resolve,previewPostman,applyVariable} from "./workspace.mjs"
import {openapi} from './openapi.mjs'
const $=s=>document.querySelector(s),main=$('main'),url=$('#url'),dialog=$('#curlDialog'),box=$('#curlDialog textarea')
for(const el of document.querySelectorAll('[data-icon]'))el.innerHTML=icon(el.dataset.icon,Number(el.dataset.iconSize)||16)
function withIcon(el,name,size){
  el.insertAdjacentHTML('afterbegin',icon(name,size))
  el.classList.add('with-icon')
  return el
}
let r=blank(),tab='Params'
function element(parent,tag,text=''){
  const e=document.createElement(tag)
  parent.append(e)
  e.textContent=text
  return e
}
function select(e,field,options){
  e.replaceChildren()
  for(const v of new Set([...options,r[field]]))e.add(new Option(v,v))
  e.value=r[field]
  e.onchange=()=>{r[field]=e.value;render()}
}
function field(parent,obj,key,label,change=()=>{},type='text'){
  const wrapper=element(parent,'div')
  wrapper.className='field-with-variable'
  const e=element(wrapper,'input')
  e.type=type
  e.placeholder=label
  e.setAttribute('aria-label',label)
  e.spellcheck=false
  e.autocomplete='off'
  e.value=obj[key]
  e.oninput=()=>{obj[key]=e.value;change();scheduleStateRefresh()}
  const picker=element(wrapper,'button','{ }')
  picker.className='field-variable'
  attachVariablePicker(picker,e,label)
  return e
}
function table(name){
  const list=r[name]
  function update(){if(name==='params'){r.queryFromParams=true;url.value=r.url=query(r.url,list);paintUrl()}}
  const tableRows=element(main,'div')
  tableRows.className='table-rows'
  const header=element(tableRows,'div')
  header.className='row-header'
  header.setAttribute('aria-hidden','true')
  element(header,'span','On')
  element(header,'span','Key')
  element(header,'span','Value')
  element(header,'span','')
  function row(item){
    const line=element(tableRows,'div')
    line.className='row'
    const check=element(line,'input')
    check.type='checkbox'
    check.setAttribute('aria-label','Enabled')
    check.checked=item.on
    const edit=update
    check.onchange=()=>{item.on=check.checked;edit();drawTabs();refreshTabBadges()}
    const key=field(line,item,'key','Key',edit)
    field(line,item,'value','Value',edit)
    const remove=element(line,'button','×')
    remove.setAttribute('aria-label','Remove '+(item.key||'row'))
    remove.onclick=()=>{
      const index=list.indexOf(item)
      list.splice(index,1)
      line.remove();update();drawTabs();refreshTabBadges()
      $('#addRow').focus()
      toast('Removed '+(item.key||'row'),'info','Undo',()=>{
        list.splice(Math.min(index,list.length),0,item)
        render()
      })
    }
    return key
  }
  list.forEach(row)
  if(!list.length){const hint=element(main,'p');hint.className='empty-hint';hint.textContent=({params:'No query parameters yet. Add one here, or type ?key=value in the URL.',headers:'No headers yet. Add one, for example Accept: application/json.',form:'No form fields yet.'})[name]||''}
  const toolbar=element(main,'div')
  toolbar.className='table-toolbar'
  const add=button(toolbar,'＋ Add '+({params:'parameter',headers:'header',form:'field'})[name],()=>{
    const item={key:'',value:'',on:true}
    main.querySelector('.empty-hint')?.remove()
    list.push(item)
    row(item).focus()
  })
  add.id='addRow'
}
function tabCountsFor(){
  return {
    Params:r.params.filter(p=>p.on&&p.key).length,
    Headers:r.headers.filter(h=>h.on&&h.key).length,
    Auth:r.auth!=='None'?'●':'',
    Body:r.type==='None'?'':r.type==='Form'?r.form.filter(f=>f.on&&f.key).length:r.type==='Multipart'?(r.multipart??[]).filter(f=>f.on&&f.key).length:(r.body?'●':''),
    Tests:(r.assertions?.length||0)+(r.captures?.length||0)
  }
}
function setTabBadge(b,t,count){
  b.querySelector('.tab-badge')?.remove()
  if(count!==''&&count!==0)element(b,'span',String(count)).className='tab-badge'
  if(count&&count!=='●')b.setAttribute('aria-label',t+', '+count+' configured')
  else if(count==='●')b.setAttribute('aria-label',t+' configured')
  else b.removeAttribute('aria-label')
}
function refreshTabBadges(){
  const counts=tabCountsFor()
  for(const t of ['Params','Headers','Auth','Body','Tests']){
    const b=document.getElementById('request-tab-'+t)
    if(b)setTabBadge(b,t,counts[t])
  }
}
let bodyEditorPromise=null,currentBodyEditor=null,currentBodyField=null
let stateRefreshTimer=null,validateTimer=null
function scheduleStateRefresh(){
 if(stateRefreshTimer)return
 stateRefreshTimer=setTimeout(()=>{stateRefreshTimer=null;drawTabs();refreshTabBadges()},200)
}
function scheduleValidateBody(){
 clearTimeout(validateTimer)
 validateTimer=setTimeout(validateBody,250)
}
function validateBody(){
 const err=$('#bodyError')
 if(!err)return
 err.textContent=''
 if(r.type!=='JSON'||!r.body.trim())return
 try{JSON.parse(substitutedJsonText(r.body,effectiveEnvironment()))}catch(e){err.textContent='Invalid JSON: '+e.message}
}
function formatBody(){
 if(r.type!=='JSON')return
 let formatted // reformat the source text: parse + stringify would round large numbers and drop repeated keys
 try{formatted=formatJson(r.body)}catch(e){validateBody();toast('Cannot format JSON: '+e.message+(r.body.includes('{{')?' Variables must be inside strings (or substituted) to format.':''),'error');return}
 const ed=currentBodyEditor
 if(ed?.view&&ed.isConnected)ed.view.dispatch({changes:{from:0,to:ed.view.state.doc.length,insert:formatted}})
 else if(currentBodyField){currentBodyField.value=formatted;currentBodyField.dispatchEvent(new Event('input',{bubbles:true}))}
 validateBody()
}
async function upgradeBodyEditor(textarea,picker){
 if(!textarea.isConnected||textarea.dataset.upgraded)return
 textarea.dataset.upgraded='1'
 currentBodyField=textarea
 try{
   bodyEditorPromise??=import('./code-editor.mjs')
   await bodyEditorPromise
   if(!textarea.isConnected)return
   const ed=document.createElement('rsman-script-editor')
   ed.setAttribute('mode',r.type==='JSON'?'json':'raw')
   ed.setAttribute('data-label','Request body')
   ed.setAttribute('data-placeholder',r.type==='JSON'?'{\n  "key": "value"\n}':'Request body')
   ed.setAttribute('data-maxlength',String(16*1024*1024))
   ed.value=r.body
   ed.onEdit=value=>{r.body=value;scheduleStateRefresh();scheduleValidateBody()}
   ed.onFormat=()=>formatBody()
   if(picker)ed.addEventListener('rsman-insert-variable',()=>picker.click())
   textarea.upgradedElement=ed
   currentBodyEditor=ed
   const hadFocus=document.activeElement===textarea
   textarea.parentElement?.querySelector('.format-json')?.remove() // the editor has its own
   textarea.replaceWith(ed)
   validateBody()
   if(hadFocus)ed.view?.focus()
 }catch{bodyEditorPromise=null;delete textarea.dataset.upgraded}
}
function render(){
  drawTabs()
  url.value=r.url
  paintUrl()
  select($('#method'),'method',['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])
  $('#method').dataset.method=r.method
  drawTree()
  $('#requestTabs').replaceChildren()
  const tabCounts=tabCountsFor()
  for(const t of ['Params','Headers','Auth','Body','Tests']){
    const b=element($('#requestTabs'),'button',t)
    b.id='request-tab-'+t
    b.setAttribute('role','tab')
    b.setAttribute('aria-selected',String(t===tab))
    b.setAttribute('aria-controls','requestPanel')
    b.tabIndex=t===tab?0:-1
    setTabBadge(b,t,tabCounts[t])
    b.onclick=()=>{tab=t;render();document.getElementById('request-tab-'+t)?.focus()}
  }
  main.setAttribute('aria-labelledby','request-tab-'+tab)
  main.replaceChildren()
  if(tab==='Tests'){renderTests(main,r,scriptAccess);return}
  if(tab==='Auth'){
    const line=element(main,'section')
    const typeLabel=element(line,'span','Type');typeLabel.className='auth-label'
    select(element(line,'select'),'auth',['None','Bearer','Basic','API key'])
    if(r.auth==='None')return
    const authLabel=text=>{const s=element(line,'span',text);s.className='auth-label';return s}
    if(r.auth!=='Bearer'){authLabel(r.auth==='Basic'?'Username':'Key name');field(line,r,'key',r.auth==='Basic'?'Username':'Key name')}
    authLabel(r.auth==='Basic'?'Password':r.auth==='Bearer'?'Token':'Value')
    const secret=field(line,r,'secret',r.auth==='Basic'?'Password':'Value',undefined,'password')
    const reveal=element(line,'button','Show')
    reveal.className='secret-toggle'
    reveal.type='button'
    reveal.setAttribute('aria-label',(secret.type==='password'?'Show':'Hide')+' credential')
    reveal.onclick=()=>{secret.type=secret.type==='password'?'text':'password';reveal.textContent=secret.type==='password'?'Show':'Hide';reveal.setAttribute('aria-label',(secret.type==='password'?'Show':'Hide')+' credential');secret.focus()}
    if(r.auth==='API key'){authLabel('Location');select(element(line,'select'),'location',['Header','Query'])}
  }else if(tab==='Body'){
    select(element(element(main,'section'),'select'),'type',['None','JSON','Form','Multipart','Raw'])
    if(r.type==='None'){const hint=element(main,'p','This request has no body. Choose JSON, Form, Multipart or Raw to add one.');hint.className='empty-hint'}
    else if(r.type==='Form'){element(main,'small','application/x-www-form-urlencoded');table('form')}
    else if(r.type==='Multipart'){
      const request=r, list=r.multipart??=[]
      element(main,'p','Text fields and local files. File contents are kept only in this tab; reselect files after reopening. Maximum total request: 16 MiB.').className='empty-hint'
      for(const item of list){
        const line=element(main,'div');line.className='row'
        const check=element(line,'input');check.type='checkbox';check.checked=item.on;check.setAttribute('aria-label','Enabled')
        check.onchange=()=>{item.on=check.checked;scheduleStateRefresh()}
        field(line,item,'key','Field name')
        const kind=element(line,'select')
        for(const k of ['text','file'])kind.add(new Option(k,k))
        kind.value=item.kind??'text';kind.setAttribute('aria-label','Field type')
        kind.onchange=()=>{item.kind=kind.value;delete item.content;delete item.filename;delete item.mime;item.value='';render()}
        const remove=element(line,'button','×');remove.type='button';remove.setAttribute('aria-label','Remove field')
        remove.onclick=()=>{list.splice(list.indexOf(item),1);render()}
        const value=element(main,'div')
        if(item.kind==='file'){
          const file=element(value,'input');file.type='file';file.setAttribute('aria-label','Choose file for '+item.key)
          if(item.filename)element(value,'small',item.filename)
          file.onchange=async()=>{
            const chosen=file.files[0];if(!chosen)return
            if(chosen.size+list.reduce((sum,part)=>sum+(part===item?0:part.content?.byteLength??0),0)>16*1024*1024){toast('File exceeds 16 MiB','error');return}
            try{
              const content=new Uint8Array(await chosen.arrayBuffer())
              if(!list.includes(item))return
              Object.assign(item,{filename:chosen.name,mime:chosen.type,content})
              if(r===request)render()
            }catch{toast('Could not read file','error')}
          }
        }else field(value,item,'value','Value')
      }
      button(main,'＋ Add multipart field',()=>{list.push({key:'',value:'',on:true,kind:'text'});render()})
    }
    else if(r.type!=='None'){
      const tools=element(main,'div')
      tools.className='body-tools'
      const picker=element(tools,'button','{ } Insert variable')
      if(r.type==='JSON'){
        const format=element(tools,'button','Format JSON')
        format.type='button'
        format.className='format-json'
        format.onclick=()=>formatBody()
      }
      const e=element(main,'textarea')
      e.setAttribute('aria-label','Request body')
      e.spellcheck=false
      attachVariablePicker(picker,e,'request body',r.type==='JSON')
      e.value=r.body
      e.oninput=()=>{r.body=e.value;scheduleStateRefresh();scheduleValidateBody()}
      const bodyError=element(main,'p')
      bodyError.id='bodyError'
      bodyError.className='body-error'
      bodyError.setAttribute('role','alert')
      currentBodyField=e
      currentBodyEditor=null
      validateBody()
      upgradeBodyEditor(e,picker)
    }
  }else table(tab.toLowerCase())
}
url.oninput=()=>{sync(r,url.value);paintUrl();scheduleStateRefresh();if(tab==="Params"){main.replaceChildren();table('params')}}
function load(s){
  const next=parse(s)
  openTab("Imported",next);tab=r.type==='None'?'Params':'Body'
  $('#error').textContent=''
  render()
  toast('Imported cURL into a new tab')
}
url.onpaste=e=>{
  const s=e.clipboardData.getData('text')
  if(!/^\s*curl\s/.test(s))return
  e.preventDefault()
  try{load(s)}
  catch(err){
    $('#error').textContent=err.message
    const start=url.selectionStart??url.value.length,end=url.selectionEnd??url.value.length
    url.setRangeText(s,start,end,'end')
    url.dispatchEvent(new Event('input',{bubbles:true}))
    toast('That looked like cURL but could not be imported — pasted as text instead','error')
  }
}
function show(exporting){
  try{
    box.value=exporting?exportCurl():''
    box.readOnly=exporting
    box.placeholder=exporting?'':'Paste a cURL command, e.g.\ncurl https://api.example.com -H "Accept: application/json"'
    dialog.querySelector('h2').textContent=exporting?'Export as cURL':'Import cURL'
    dialog.setAttribute('aria-label',exporting?'Export as cURL':'Import cURL')
    $('dialog p').textContent=exporting?'Credentials and sensitive fields are redacted. Review the remaining command before sharing.':''
    $('#apply').textContent=exporting?'Copy':'Import'
    dialog.showModal();box.select()
  }catch(err){$('#error').textContent=err.message}
}
$('#imp').onclick=()=>show(false)
$('#exp').onclick=()=>show(true)
$('#cancel').onclick=()=>dialog.close()
$('#apply').onclick=async()=>{
  try{
    if(box.readOnly){
      try{await navigator.clipboard.writeText(box.value)}
      catch{
        box.focus();box.select()
        if(!document.execCommand('copy'))throw Error('Press Command+C or Ctrl+C to copy the selected command.')
      }
      toast('Redacted cURL copied','info')
    }
    else load(box.value)
    dialog.close()
  }catch(err){$('dialog p').textContent=err.message}
}
const invoke=window.__TAURI__?.core.invoke
let workspaceId='default',workspaceInfo=null,workspaceSwitching=false
const workspaceStorage={getItem:key=>scopedStorage(localStorage,workspaceId).getItem(key),setItem:(key,value)=>scopedStorage(localStorage,workspaceId).setItem(key,value),removeItem:key=>scopedStorage(localStorage,workspaceId).removeItem(key)}
function api(op,body=null,expectedRevision=null){
 if(!invoke)throw Error('Open rsman from its desktop executable.')
 return invoke('workspace',{op,body,expectedRevision,workspaceId})
}
function toast(message,kind='success',actionLabel,actionFn){
 const wrap=$('#toasts')
 if(!wrap)return
 while(wrap.children.length>=3)wrap.firstElementChild.remove()
 const el=element(wrap,'div',message)
 el.className='toast toast-'+kind
 el.setAttribute('role',kind==='error'?'alert':'status')
 let dismissed=false
 const dismiss=()=>{if(!dismissed){dismissed=true;el.remove()}}
 if(actionLabel){
   const action=element(el,'button',actionLabel)
   action.type='button'
   action.onclick=async()=>{dismiss();try{await actionFn?.()}catch(e){showError(e)}}
 }
 const close=element(el,'button','×')
 close.type='button'
 close.setAttribute('aria-label','Dismiss notification')
 close.onclick=dismiss
 setTimeout(dismiss,kind==='error'?8000:5000)
}
function confirmAction({title='Confirm',message='',confirmLabel='OK',danger=false}={}){
 const confirmDialog=$('#confirmDialog'),ok=$('#confirmOk')
 $('#confirmTitle').textContent=title
 $('#confirmMessage').textContent=message
 ok.textContent=confirmLabel
 ok.classList.toggle('primary',!danger)
 ok.classList.toggle('danger',danger)
 confirmDialog.returnValue=''
 return new Promise(resolve=>{
   confirmDialog.addEventListener('close',()=>resolve(confirmDialog.returnValue==='ok'),{once:true})
   confirmDialog.showModal()
   ;(danger?$('#confirmCancel'):ok).focus()
 })
}
$('#confirmOk').onclick=()=>$('#confirmDialog').close('ok')
$('#confirmCancel').onclick=()=>$('#confirmDialog').close('cancel')
function ask(message,_initial,options={}){
 return confirmAction({title:options.title||'Are you sure?',message,confirmLabel:options.confirmLabel||'OK',danger:!!options.danger})
}
let folders=[],envs={},recent=[],ready=false
const env=$('#env'),tabs=[]
let current,compare
const chains=new ChainVariables()
let scriptEnabled=false
const scriptAccess={enabled:()=>scriptEnabled,set:value=>{scriptEnabled=value}}
function effectiveEnvironment(scope=env.value){return chains.values(scope,envs[scope])}
let draftsStored=true
function saveDrafts(){
 if(!ready||workspaceSwitching)return true
 if(current)current.view=tab
 let stored=false
 try{stored=writeSession(workspaceStorage,tabs,tabs.indexOf(current),folders,effectiveEnvironment())}catch{}
 if(!stored&&draftsStored)toast('Session could not be stored. Save unsaved tabs to collections.','error')
 draftsStored=stored
 return stored
}
function refreshFooter(){
 const footerEnv=$('#footerEnv'),footerState=$('#footerState')
 if(!footerEnv)return
 footerEnv.textContent=env.value?('Environment: '+env.value):'No environment'
 const dirty=tabs.filter(isDirtyTab).length
 saveDrafts()
 const captured=chains.capturedKeys(env.value).size
 const parts=[]
 if(dirty)parts.push(dirty+(dirty===1?' unsaved tab':' unsaved tabs'))
 if(captured)parts.push(captured+' captured variable'+(captured===1?'':'s'))
 footerState.textContent=parts.join(' · ')
}
if(/Mac/.test(navigator.platform))document.documentElement.classList.add('mac-overlay')
let themeMode='system'
function applyTheme(mode){
 if(!['system','dark','light'].includes(mode))mode='system'
 themeMode=mode
 const root=document.documentElement
 root.dataset.theme=mode==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):mode
 const names={system:'monitor',dark:'moon',light:'sun'}
 const toggle=$('#themeToggle')
 if(toggle){
   toggle.querySelector('[data-icon]').innerHTML=icon(names[mode])
   toggle.dataset.mode=mode
   toggle.setAttribute('aria-label','Theme: '+mode+'. Activate to change theme.')
   toggle.title='Theme: '+mode+' (click to change)'
 }
 try{localStorage.setItem('rsman.theme',mode)}catch{}
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change',()=>{if(themeMode==='system')applyTheme('system')})
function cycleTheme(){applyTheme(themeMode==='system'?'dark':themeMode==='dark'?'light':'system')}
function setSidebar(open){
 document.querySelector('.workspace').classList.toggle('no-sidebar',!open)
 $('#panelToggle').setAttribute('aria-pressed',String(open))
 try{localStorage.setItem('rsman.sidebar',open?'1':'0')}catch{}
}
function resolved(){return resolve(r,effectiveEnvironment(),env.value)}
function exportCurl(){return safeCurl(resolved(),effectiveEnvironment())}
function button(parent,label,fn){
 const b=element(parent,'button',label)
 b.onclick=async()=>{try{await fn()}catch(e){$('#error').textContent=(e.message??String(e))}}
 return b
}
function responseView(t){drawResponse(t);compare?.refresh()}
function activate(t){
 showLoad(false)
 if(current&&current!==t){
   current.view=tab
   current.scroll={...(current.scroll||{}),[tab]:main.scrollTop,url:url.scrollLeft}
   current.responseScroll=$('#responseOutput').scrollTop
 }
 clearResponseSearch()
 current=t;r=t.r;tab=t.view||'Params'
 responseView(t)
 $('#error').textContent=''
 render()
 main.scrollTop=t.scroll?.[tab]||0
 url.scrollLeft=t.scroll?.url||0
 $('#responseOutput').scrollTop=t.responseScroll||0
}
function openTab(name,request=blank(),source=null){
 if(current)current.view=tab
 const t={name,r:structuredClone(request),source}
 tabs.push(t);activate(t)
}
function isDirtyTab(t){
 return fingerprint(t.r)!==fingerprint(t.source?.request??blank())
}
function displayTabName(t){
 if(t.source)return t.name
 if(t.r.url){try{const u=new URL(t.r.url);const seg=u.pathname.split('/').filter(Boolean).pop();return (t.r.method||'GET')+' '+(seg||u.host)}catch{
   // not a full URL yet (e.g. {{host}}/list): still name the tab after its last path segment
   const seg=t.r.url.split(/[?#]/)[0].split('/').filter(Boolean).pop();return (t.r.method||'GET')+' '+(seg||t.r.url)}}
 return t.name
}
async function closeTab(t){
 const index=tabs.indexOf(t)
 if(isDirtyTab(t)&&!await ask('Discard unsaved changes to “'+displayTabName(t)+'”?',undefined,{title:'Discard unsaved changes',confirmLabel:'Discard changes',danger:true}))return
 tabs.splice(index,1)
 if(!tabs.length)openTab('Untitled')
 else if(t===current)activate(tabs.at(-1))
 else drawTabs()
 toast('Tab closed: '+displayTabName(t),'info','Undo',()=>{
   if(tabs.length===1&&tabs[0]!==t&&tabs[0].name==='Untitled'&&!tabs[0].source&&!isDirtyTab(tabs[0]))tabs.splice(0,1)
   tabs.splice(Math.min(index,tabs.length),0,t)
   activate(t)
 })
}
function drawTabs(){
 const bar=$('#tabs')
 bar.replaceChildren()
 for(const t of tabs){
  const group=element(bar,'div')
  group.className=t===current?'open-tab selected':'open-tab'
  const name=displayTabName(t),dirty=isDirtyTab(t)
  const b=button(group,name,()=>{if(current!==t){current.view=tab;activate(t)}})
  b.setAttribute('aria-pressed',t===current)
  b.setAttribute('aria-label',name+(dirty?', unsaved changes':''))
  b.title=name
  if(dirty){const dot=element(b,'span','●');dot.className='dirty-dot';dot.setAttribute('aria-hidden','true')}
  const close=withIcon(button(group,'',async()=>{await closeTab(t)}),'x',12)
  close.title='Close '+name
  close.setAttribute('aria-label','Close '+name)
 }
 const plus=withIcon(button(bar,'',()=>openTab('Untitled')),'plus',14)
 plus.setAttribute('aria-label','New request')
 plus.title='New request'
 const update=$('#update')
 update.disabled=!current?.source
 update.classList.toggle('primary',!!current?.source&&isDirtyTab(current))
 refreshFooter()
}
const historyLabel=new WeakMap()
function historyPath(u){try{const x=new URL(u);return (x.pathname==='/'?x.host:x.pathname)+x.search}catch{return u}}
function flagIcons(parent,item){
 if(!item.pinned&&!item.favorite)return
 const flags=element(parent,'span')
 flags.className='item-flags'
 flags.setAttribute('aria-hidden','true')
 if(item.pinned)flags.innerHTML+=icon('pin',12)
 if(item.favorite)flags.innerHTML+=`<span class="flag-favorite">${icon('star',12)}</span>`
}
function requestRow(parent,item,action){
 const b=button(parent,'',action)
 b.className='request-row'
 const method=element(b,'span',item.request.method)
 method.className='method'
 method.dataset.method=item.request.method
 const name=element(b,'span')
 name.className='request-name-group'
 element(name,'span',item.name).className='request-name'
 flagIcons(name,item)
 b.title=item.title||item.name
 if(item.pinned||item.favorite)b.setAttribute('aria-label',item.name+(item.pinned?', pinned':'')+(item.favorite?', favorite':''))
 if(current?.source===item)b.setAttribute('aria-current','true')
 return b
}
function openSaved(item){
 if(editorArea.dataset.layout==='response'||panes.classList.contains('comparing')&&!editorArea.classList.contains('wide'))setPaneLayout('request')
 const existing=tabs.find(t=>t.source===item)
 if(existing && current!==existing){current.view=tab;activate(existing)}
 else if(!existing)openTab(item.name,item.request,item)
}
const collectionSearch=$('#collectionSearch'),collectionScroll=$('#collectionScroll')
const collectionStorage=workspaceStorage
const expandedCollections=readExpanded(collectionStorage),searchClosed=new Set()
let collectionIndex,indexedFolders,lastCollectionQuery,searchTimer,visibleStart=0,visibleLimit=COLLECTION_PAGE
const formatCollectionCount=n=>n.toLocaleString('en-US')
const quickState={pinned:{limit:20},favorite:{limit:20}}
let collectionFocus, normalLibraryPosition=null
function rememberExpansion(){saveExpanded(collectionStorage,expandedCollections)}
function focusedControl(){
 const active=document.activeElement
 return active?.dataset?.libraryControl||null
}
function restoreLibraryFocus(key){
 if(!key)return
 const control=[...collectionScroll.querySelectorAll('[data-library-control]')].find(el=>el.dataset.libraryControl===key)
 control?.focus({preventScroll:true})
}
function setCurrentLibraryRow(){
 const node=current?.source&&collectionIndex?.byItem.get(current.source)
 $('#revealRequest').disabled=!node
 const context=$('#collectionContext'),path=$('#collectionPath')
 context.hidden=!node
 if(node){path.textContent=node.parent?.label||'Workspace root';path.title=node.label;path.onclick=revealCurrent}
 for(const row of collectionScroll.querySelectorAll('[data-request-key]')){
   if(row.dataset.requestKey===node?.key)row.setAttribute('aria-current','true')
   else row.removeAttribute('aria-current')
 }
}
function requestControl(parent,node,prefix='tree'){
 const b=requestRow(parent,node.item,()=>openSaved(node.item))
 b.title=node.label
 b.setAttribute('aria-label',node.item.request.method+' '+node.label+(node.item.pinned?', pinned':'')+(node.item.favorite?', favorite':''))
 b.dataset.requestKey=node.key
 b.dataset.libraryControl=prefix+'-'+node.key
 return b
}
function revealNode(node){
 if(!node)return
 setSidebar(true);showLibrary(false)
 clearTimeout(searchTimer)
 collectionSearch.value=''
 lastCollectionQuery=''
 normalLibraryPosition=null
 searchClosed.clear()
 revealAncestors(node,expandedCollections)
 if(node.folder)expandedCollections.add(node.key)
 rememberExpansion()
 const index=projectCollections(collectionIndex,'',expandedCollections).rows.findIndex(row=>row.node===node)
 // Jump to a bounded page rather than creating thousands of preceding DOM rows.
 visibleStart=Math.max(0,Math.floor(index/COLLECTION_PAGE)*COLLECTION_PAGE)
 visibleLimit=visibleStart+COLLECTION_PAGE
 collectionFocus='tree-'+node.key
 drawTree(true)
 const target=[...$('#tree').querySelectorAll('[data-library-control]')].find(el=>el.dataset.libraryControl===collectionFocus)
 if(target){target.scrollIntoView({block:'nearest'});target.focus({preventScroll:true})}
 collectionFocus=null
}
function revealCurrent(){revealNode(current?.source&&collectionIndex?.byItem.get(current.source))}
function focusCollectionSearch(){
 setSidebar(true);showLibrary(false)
 collectionSearch.focus();collectionSearch.select()
}
function folderControl(parent,node,open,count,action,prefix='tree'){
 const b=button(parent,'',action)
 b.className='collection-folder'
 b.dataset.libraryControl=prefix+'-'+node.key
 b.title=node.label+' ('+node.requestCount+' requests)'
 b.setAttribute('aria-label',node.label+', '+node.requestCount+' requests')
 b.setAttribute('aria-expanded',String(open))
 const caret=element(b,'span')
 caret.className='collection-caret'
 caret.innerHTML=icon('chevronRight',12)
 const folderIcon=element(b,'span')
 folderIcon.className='collection-folder-icon'
 folderIcon.innerHTML=icon('folder',15)
 const group=element(b,'span')
 group.className='request-name-group'
 element(group,'span',node.item.name).className='request-name'
 flagIcons(group,node.item)
 element(b,'span',formatCollectionCount(count)).className='collection-badge'
 return b
}
function actions(parent,item){
   const manage=element(parent,'button','⋯')
   manage.className='item-actions'
   const control=parent.querySelector('[data-library-control]')
   if(control)manage.dataset.libraryControl=control.dataset.libraryControl+'-actions'
   manage.setAttribute('aria-label','Actions for '+item.name)
   manage.setAttribute('aria-haspopup','menu')
   manage.setAttribute('aria-expanded','false')
   const show=(origin,point)=>{
     const options=[
       {label:item.pinned?'Unpin':'Pin',run:()=>toggleFlag(item,'pinned')},
       {label:item.favorite?'Remove from Favorites':'Add to Favorites',run:()=>toggleFlag(item,'favorite')},
       {label:'Rename…',run:()=>openCollectionDialog('rename',item)},
       {label:'Move…',run:()=>openCollectionDialog('move',item)},
       {label:'Duplicate',run:()=>saveTree(items=>({next:duplicateItem(items,item)}))}
     ]
     if(item.items)options.push({label:'New subcollection…',run:()=>openCollectionDialog('new',item)})
     options.push({label:'Delete…',danger:true,run:()=>deleteSavedItem(item)})
     openMenu(origin,options,{point,label:'Actions for '+item.name,onError:showError})
   }
   manage.onclick=event=>{event.preventDefault();event.stopPropagation();show(manage)}
   parent.oncontextmenu=event=>{
     event.preventDefault()
     event.stopPropagation()
     show(manage,event.clientX||event.clientY?{x:event.clientX,y:event.clientY}:undefined)
   }
   parent.onkeydown=event=>{
     if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){
       event.preventDefault()
       show(manage)
     }
   }
 }
function drawQuick(flag){
 if(!collectionIndex)return
 const isPinned=flag==='pinned'
 const section=$(isPinned?'#pinnedSection':'#favoritesSection')
 const list=$(isPinned?'#pinnedItems':'#favoritesItems')
 const count=$(isPinned?'#pinnedCount':'#favoritesCount')
 const nodes=isPinned?collectionIndex.pinned:collectionIndex.favorites
 const state=quickState[flag]
 section.hidden=!!collectionSearch.value.trim()||!nodes.length
 count.textContent=formatCollectionCount(nodes.length)
 if(nodes.length&&!section.dataset.initialized){
   section.dataset.initialized='true'
   section.open=nodes.length<=6
 }
 list.replaceChildren()
 if(section.hidden||!section.open)return
 for(const node of nodes.slice(0,state.limit)){
   const row=element(list,'div')
   row.className='saved-request quick-row'
   if(node.folder){
     const b=button(row,'',()=>revealNode(node))
     b.className='collection-folder quick-folder'
     b.dataset.libraryControl=flag+'-'+node.key
     b.title=node.label
     b.setAttribute('aria-label','Reveal '+node.label)
     const folderIcon=element(b,'span')
     folderIcon.className='collection-folder-icon'
     folderIcon.innerHTML=icon('folder',15)
     element(b,'span',node.item.name).className='request-name'
     element(b,'span',formatCollectionCount(node.requestCount)).className='collection-badge'
   }else requestControl(row,node,flag)
   actions(row,node.item)
 }
 if(nodes.length>state.limit){
   const more=button(list,'Show '+Math.min(20,nodes.length-state.limit)+' more',()=>{
     const previous=state.limit
     state.limit+=20
     drawQuick(flag)
     const next=list.querySelectorAll('.quick-row')[previous]?.querySelector('button')
     next?.focus({preventScroll:true});next?.scrollIntoView({block:'nearest'})
   })
   more.className='collection-more'
 }
}
$('#pinnedSection').addEventListener('toggle',()=>drawQuick('pinned'))
$('#favoritesSection').addEventListener('toggle',()=>drawQuick('favorite'))
function drawTree(force=false){
 const query=collectionSearch.value.trim()
 const changed=indexedFolders!==folders
 if(changed){
   collectionIndex=indexCollections(folders)
   indexedFolders=folders
   if(ready||folders.length){
     const keys=new Set(collectionIndex.folders.map(n=>n.key))
     for(const key of expandedCollections)if(!keys.has(key))expandedCollections.delete(key)
     rememberExpansion()
   }
 }
 if(!force&&!changed&&query===lastCollectionQuery){setCurrentLibraryRow();return}
 let beforeScroll=collectionScroll.scrollTop
 const focused=collectionFocus||focusedControl()
 if(query!==lastCollectionQuery){
   searchClosed.clear()
   if(query&&!lastCollectionQuery)normalLibraryPosition={start:visibleStart,limit:visibleLimit,scroll:beforeScroll}
   if(!query&&normalLibraryPosition){
     ({start:visibleStart,limit:visibleLimit,scroll:beforeScroll}=normalLibraryPosition);normalLibraryPosition=null
   }else{visibleStart=0;visibleLimit=COLLECTION_PAGE;beforeScroll=0}
   lastCollectionQuery=query
 }
 const project=projectCollections(collectionIndex,query,expandedCollections,searchClosed)
 const {rows,searching,requests,folders:folderCount}=project
 $('#collectionCount').textContent=searching
   ? formatCollectionCount(requests)+' '+(requests===1?'request':'requests')+' · '+formatCollectionCount(folderCount)+' '+(folderCount===1?'collection':'collections')+' matched'
   : formatCollectionCount(collectionIndex.folders.length)+' '+(collectionIndex.folders.length===1?'collection':'collections')+' · '+formatCollectionCount(collectionIndex.requests)+' '+(collectionIndex.requests===1?'request':'requests')
 $('#clearCollectionSearch').hidden=!collectionSearch.value
 $('#collapseCollections').disabled=!collectionIndex.folders.length
 $('#expandCollections').disabled=!collectionIndex.folders.length
 drawQuick('pinned');drawQuick('favorite')
 const el=$('#tree')
 el.replaceChildren()
 if(!rows.length){
   element(el,'p',searching?'No collections or requests match your search.':'No saved requests yet. Send a request, then use Save as… to keep it here.').className='empty'
 }else{
   if(visibleStart>=rows.length){visibleStart=Math.floor((rows.length-1)/COLLECTION_PAGE)*COLLECTION_PAGE;visibleLimit=visibleStart+COLLECTION_PAGE}
   if(visibleStart>0){
     const more=button(el,'Show '+Math.min(COLLECTION_PAGE,visibleStart)+' earlier · '+visibleStart+' above',()=>{
       visibleStart=Math.max(0,visibleStart-COLLECTION_PAGE)
       drawTree(true)
       el.querySelector('.collection-node button')?.focus()
     })
     more.className='collection-more'
   }
   for(const {node,open,count} of rows.slice(visibleStart,visibleLimit)){
     const row=element(el,'div')
     row.className=node.folder?'saved-request collection-node folder-node':'saved-request collection-node request-node'
     row.style.setProperty('--depth',String(Math.min(node.depth,5)))
     if(node.folder){
       folderControl(row,node,open,count,()=>{
         if(searching){
           if(open)searchClosed.add(node.key);else searchClosed.delete(node.key)
         }else{
           if(open)expandedCollections.delete(node.key);else expandedCollections.add(node.key)
           rememberExpansion()
         }
         collectionFocus='tree-'+node.key
         drawTree(true)
         collectionFocus=null
       })
     }else requestControl(row,node)
     actions(row,node.item)
   }
   if(rows.length>visibleLimit){
     const more=button(el,'Show '+Math.min(COLLECTION_PAGE,rows.length-visibleLimit)+' more · '+(rows.length-visibleLimit)+' remaining',()=>{
       const previous=visibleLimit-visibleStart
       visibleLimit+=COLLECTION_PAGE
       drawTree(true)
       const next=el.querySelectorAll('.collection-node')[previous]?.querySelector('button')
       next?.focus({preventScroll:true});next?.scrollIntoView({block:'nearest'})
     })
     more.className='collection-more'
   }
 }
 setCurrentLibraryRow()
 collectionScroll.scrollTop=beforeScroll
 restoreLibraryFocus(focused)
}
function changeCollectionSearch(){
 drawTree(true)
}
collectionSearch.addEventListener('input',()=>{
 $('#clearCollectionSearch').hidden=!collectionSearch.value
 clearTimeout(searchTimer)
 searchTimer=setTimeout(changeCollectionSearch,80)
})
collectionSearch.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&collectionSearch.value){
   event.preventDefault();collectionSearch.value='';clearTimeout(searchTimer);changeCollectionSearch()
 }else if(event.key==='Enter'){
   event.preventDefault();clearTimeout(searchTimer);changeCollectionSearch()
   const first=$('#tree').querySelector('[data-request-key]')
   if(first){first.focus();first.click()}
 }else if(event.key==='ArrowDown'){
   event.preventDefault();clearTimeout(searchTimer);changeCollectionSearch()
   $('#tree').querySelector('.collection-node button')?.focus()
 }
})
$('#clearCollectionSearch').onclick=()=>{collectionSearch.value='';clearTimeout(searchTimer);changeCollectionSearch();collectionSearch.focus()}
$('#collapseCollections').onclick=()=>{
 if(collectionSearch.value.trim())for(const node of collectionIndex.folders)searchClosed.add(node.key)
 else{expandedCollections.clear();rememberExpansion()}
 visibleStart=0;visibleLimit=COLLECTION_PAGE;collectionScroll.scrollTop=0;drawTree(true)
}
$('#expandCollections').onclick=()=>{
 if(collectionSearch.value.trim())searchClosed.clear()
 else{for(const node of collectionIndex.folders)expandedCollections.add(node.key);rememberExpansion()}
 visibleStart=0;visibleLimit=COLLECTION_PAGE;collectionScroll.scrollTop=0;drawTree(true)
}
$('#revealRequest').onclick=revealCurrent
$('#tree').addEventListener('keydown',event=>{
 const controls=[...$('#tree').querySelectorAll('.collection-node > [data-library-control]:not(.item-actions)')]
 const active=event.target,index=controls.indexOf(active)
 if(index<0||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
 event.preventDefault()
 let next=event.key==='Home'?controls[0]:event.key==='End'?controls.at(-1):event.key==='ArrowUp'?controls[index-1]:event.key==='ArrowDown'?controls[index+1]:null
 const nodeKey=active.dataset.libraryControl.slice(5)
 const node=projectCollections(collectionIndex,collectionSearch.value,expandedCollections,searchClosed).rows.find(row=>row.node.key===nodeKey)?.node
 if(event.key==='ArrowRight'&&node?.folder){
   if(active.getAttribute('aria-expanded')==='false'){active.click();return}
   const child=node.children.find(c=>controls.some(b=>b.dataset.libraryControl==='tree-'+c.key))
   if(child)next=controls.find(b=>b.dataset.libraryControl==='tree-'+child.key)
 }else if(event.key==='ArrowLeft'){
   if(node?.folder&&active.getAttribute('aria-expanded')==='true'){active.click();return}
   if(node?.parent){next=controls.find(c=>c.dataset.libraryControl==='tree-'+node.parent.key);if(!next&&!collectionSearch.value.trim()){revealNode(node.parent);return}}
 }
 if(!next&&event.key==='ArrowDown'&&index===controls.length-1)next=$('#tree .collection-more:last-child')
 if(!next&&event.key==='ArrowUp'&&index===0&&visibleStart>0)next=$('#tree .collection-more:first-child')
 next?.focus()
})

let queue=Promise.resolve()
let collectionRevision
async function loadCollections(){
 const snapshot=JSON.parse(await api('load'))
 const next=JSON.parse(snapshot.content)
 if(!Array.isArray(next))throw Error('Expected a collection array in collections.json.')
 folders=next
 collectionRevision=snapshot.revision
 $('#reloadCollections').hidden=true
}
async function writeCollections(next){
 try{
   collectionRevision=await api('save',JSON.stringify(next,null,2)+'\n',collectionRevision)
 }catch(error){
   if((error.message??error)==='COLLECTION_CONFLICT'){
     $('#reloadCollections').hidden=false
     const message='Collections changed on disk. Close any open dialog and click Reload collections before saving again.'
     $('#status').textContent=message
     throw Error(message)
   }
   throw error
 }
}
handler('#reloadCollections',()=>{
 const operation=queue.catch(()=>{}).then(async()=>{
   await loadCollections()
   for(const t of tabs)t.source=null
   drawTree()
   drawTabs()
   $('#status').textContent='Collections reloaded. Open tabs can still be saved as new requests.'
 })
 queue=operation
 return operation
})

function saveTree(plan){
 const operation=queue.catch(()=>{}).then(async()=>{
   if(!ready)throw Error('Wait for the workspace to load.')
   const {next,commit}=plan(folders)
   await writeCollections(next)
   folders=next
   commit?.()
   $('#status').textContent='Saved to .pmlite'
    toast('Saved to .pmlite')
   drawTree()
   drawTabs()
 })
 queue=operation
 return operation
}
function editItem(items,target,replacement){
 const next=replaceItem(items,target,replacement)
 if(next===items)throw Error('This item is no longer in the collection.')
 return next
}
function addItem(items,parent,item){
 return parent?editItem(items,parent,{...parent,items:[...parent.items,item]}):[...items,item]
}
function updateSource(original,replacement){
 for(const t of tabs){
   if(t.source===original){t.source=replacement;t.name=replacement.name}
 }
}

const collectionDialog=$('#collectionDialog')
const itemName=$('#itemName'),parentCollection=$('#parentCollection'),collectionError=$('#collectionError')
let collectionAction,collectionBusy=false
function openCollectionDialog(mode,item=null){
 if(!ready)throw Error('Wait for the workspace to load.')
 const isRename=mode==='rename',isMove=mode==='move',isRequest=mode==='save'
 const kind=isRequest||item?.request?'request':'collection'
 const options=collectionOptions(folders).filter(({item:destination})=>
   !isMove||!containsItem(item,destination))
 collectionAction={mode,item,tab:current,options}
 $('#collectionTitle').textContent=isRename?'Rename '+kind:isMove?'Move '+item.name:isRequest?'Save request':'New collection'
 $('#itemNameField').hidden=isMove
 itemName.required=!isMove
 $('#itemNameLabel').textContent=(kind==='request'?'Request':'Collection')+' name'
 itemName.value=isRename?item.name:isRequest?displayTabName(current):''
 $('#parentField').hidden=isRename
 $('#commitCollection').textContent=isRename?'Rename':isMove?'Move':isRequest?'Save':'Create'
 parentCollection.replaceChildren(new Option('Workspace root',''))
 options.forEach(({label},index)=>parentCollection.add(new Option(label,String(index))))
 if(mode==='new'&&item){
   const index=options.findIndex(option=>option.item===item)
   if(index>=0)parentCollection.value=String(index)
 }
 collectionError.textContent=''
 collectionDialog.showModal()
 if(isMove)parentCollection.focus();else{itemName.focus();itemName.select()}
}
function setCollectionBusy(busy){
 collectionBusy=busy
 for(const control of collectionDialog.querySelectorAll('input,select,button'))control.disabled=busy
}
async function submitCollection(change,reveal){
 setCollectionBusy(true)
 collectionError.textContent=''
 try{
   await saveTree(change)
   collectionDialog.close()
   if(reveal)revealNode(collectionIndex.byItem.get(reveal))
 }catch(error){collectionError.textContent=error.message??String(error)}
 finally{setCollectionBusy(false)}
}
$('#cancelCollection').onclick=()=>collectionDialog.close()
collectionDialog.oncancel=event=>{if(collectionBusy)event.preventDefault()}
$('#collectionForm').onsubmit=event=>{
 event.preventDefault()
 if(collectionBusy)return
 const {mode,item,tab:sourceTab,options}=collectionAction
 const parent=options[parentCollection.value]?.item
 if(mode==='move')return submitCollection(items=>({next:moveItem(items,item,parent)}),item)
 const name=itemName.value.trim()
 if(!name){collectionError.textContent='Enter a name.';itemName.focus();return}
 if(mode==='rename'){
   if(name===item.name){collectionDialog.close();return}
   const renamed={...item,name}
   return submitCollection(items=>({next:editItem(items,item,renamed),commit:()=>updateSource(item,renamed)}),renamed)
 }
 const created=mode==='save'?{name,request:safeRequest(sourceTab.r,effectiveEnvironment())}:{name,items:[]}
 return submitCollection(items=>({
   next:addItem(items,parent,created),
   commit:mode==='save'?()=>{sourceTab.source=created;sourceTab.name=name}:null
 }),created)
}
function toggleFlag(item,flag){
 const replacement=withFlag(item,flag,!item[flag])
 return saveTree(items=>({next:editItem(items,item,replacement),commit:()=>updateSource(item,replacement)}))
}
async function deleteSavedItem(item){
 const kind=item.items?'collection':'request'
 const detail=item.items?.length?' and everything inside it':''
 if(!await ask('Delete '+kind+' “'+item.name+'”'+detail+'? This cannot be undone.',undefined,{title:'Delete '+kind,confirmLabel:'Delete',danger:true}))return
 await saveTree(items=>({
   next:editItem(items,item,null),
   commit:()=>{
     for(const tab of tabs){
       if(tab.source&&containsItem(item,tab.source))tab.source=null
     }
   }
 }))
}
function showError(error){
 $('#error').textContent=error.message??String(error)
}
function handler(id,fn){
 $(id).onclick=async()=>{
   $('#error').textContent=''
   try{await fn()}catch(e){$('#error').textContent=(e.message??String(e))}
 }
}
handler('#folder',()=>openCollectionDialog('new'))
function checkSecrets(){
 const sanitized=safeRequest(r,effectiveEnvironment())
 if(JSON.stringify(sanitized).includes(REDACTED)||r.type==='Raw'||r.testScript)
   return ask('Recognized credentials will be redacted. Raw bodies and scripts may still contain secrets; review them before committing. Use environment variables for credentials.',undefined,{title:'Review saved request',confirmLabel:'Save template'})
 return true
}
handler('#save',async()=>{if(await checkSecrets())openCollectionDialog('save')})
handler('#update',async()=>{
 if(!current.source||!await checkSecrets())return
 const original=current.source
 const updated={...original,request:safeRequest(r,effectiveEnvironment())}
 await saveTree(items=>({next:editItem(items,original,updated),commit:()=>updateSource(original,updated)}))
})
function choices(value){
 env.replaceChildren(new Option('No environment',''))
 for(const name of Object.keys(envs))env.add(new Option(name,name))
 selectEnvironment(value)
}
function selectEnvironment(value){
 env.value=Object.hasOwn(envs,value)?value:''
 try{workspaceStorage.setItem('rsman.environment',env.value)}catch{}
 refreshFooter()
}
env.onchange=()=>selectEnvironment(env.value)

let vaultSession=null,vaultEnvelope=null
function vaultPassword(create){
 const dialog=$('#vaultDialog'), form=$('#vaultForm'), password=$('#vaultPassword'), confirm=$('#vaultConfirm')
 $('#vaultTitle').textContent=create?'Create environment vault':'Unlock environment vault'
 $('#vaultHint').textContent=create?'Encrypt all environment values on this device. Use at least 12 characters. There is no password recovery.':'Enter your passphrase to access saved environments.'
 password.value='';confirm.value='';confirm.required=create
 $('#vaultConfirmRow').hidden=!create
 password.minLength=create?12:1
 $('#vaultProblem').textContent=''
 dialog.returnValue=''
 return new Promise((resolve,reject)=>{
   form.onsubmit=e=>{
     e.preventDefault()
     if(create&&password.value!==confirm.value){$('#vaultProblem').textContent='Passphrases do not match.';return}
     const value=password.value;password.value='';confirm.value='';dialog.close('ok');resolve(value)
   }
   dialog.addEventListener('close',()=>{password.value='';confirm.value='';if(dialog.returnValue!=='ok')reject(Error('Vault remains locked.'))},{once:true})
   dialog.showModal();password.focus()
 })
}
$('#vaultCancel').onclick=()=>$('#vaultDialog').close()
async function openVault(prefs){
 const encrypted=isVault(prefs)
 if(!encrypted&&!isEnvironmentMap(prefs))throw Error('Unsupported or damaged environment vault. No data was overwritten.')
 const password=await vaultPassword(!encrypted)
 if(encrypted){
   const unlocked=await unlockVault(prefs,password)
   vaultSession=unlocked.session;envs=unlocked.data
 }else{
   const session=await createVault(password)
   const sealed=await sealVault(session,prefs)
   await api('prefs',JSON.stringify(sealed)+'\n')
   vaultSession=session;vaultEnvelope=sealed;envs=prefs
 }
}

async function saveEnv(next,selected=env.value||Object.keys(next)[0],announce=true){
 if(!ready)throw Error('Workspace unavailable')
 if(!vaultSession){
   if(Object.keys(vaultEnvelope??{}).length)throw Error('Unlock the existing vault before editing environments.')
   const password=await vaultPassword(true)
   vaultSession=await createVault(password)
 }
 const sealed=await sealVault(vaultSession,next)
 await api('prefs',JSON.stringify(sealed)+'\n')
 vaultEnvelope=sealed
 for(const name of Object.keys(envs)){
   if(!Object.hasOwn(next,name)||JSON.stringify(next[name])!==JSON.stringify(envs[name]))chains.clear(name)
 }
 envs=next
 choices(selected)
 if(announce)toast('Environments saved')
}
const openEnvironmentEditor=createEnvironmentEditor({save:saveEnv,ask,toast,apply:(key,value)=>{const n=applyVariable(r,key,value);if(n)render();return n}})
async function manageEnvironments(addVariable=false){
 if(!vaultSession&&Object.keys(vaultEnvelope??{}).length){try{await openVault(vaultEnvelope);choices(workspaceStorage.getItem('rsman.environment')??'')}catch(e){toast(e.message??String(e),'error');return}}
 if(!ready)throw Error('Wait for the workspace to load before editing environments.')
 showPage('envs')
 openEnvironmentEditor(envs,env.value,addVariable)
}
handler('#manage',()=>manageEnvironments())

function attachVariablePicker(trigger,field,label,json=false){
 trigger.setAttribute('aria-label','Insert variable in '+label)
 trigger.setAttribute('aria-haspopup','menu')
 trigger.setAttribute('aria-expanded','false')
 trigger.title='Insert variable (Ctrl+Space in the field)'
 function show(){
   const editorEl=field.upgradedElement
   const view=editorEl?.view
   const range=view
     ?[view.state.selection.main.from,view.state.selection.main.to]
     :[field.selectionStart??field.value.length,field.selectionEnd??field.value.length]
   const values=effectiveEnvironment()
   const captured=chains.capturedKeys(env.value)
   const variableOptions=Object.keys(values).map(key=>({
     label:'{{'+key+'}}',
     meta:captured.has(key)?'captured':undefined,
     run:()=>{
       if(view&&editorEl.isConnected){
         const token=variableToken(key,view.state.doc.toString(),range[0],json)
         view.dispatch({changes:{from:range[0],to:range[1],insert:token},selection:{anchor:range[0]+token.length}})
         view.focus()
         return
       }
       if(!field.isConnected)return
       field.setRangeText(variableToken(key,field.value,range[0],json),...range,'end')
       field.dispatchEvent(new Event('input',{bubbles:true}))
       field.focus()
     }
   }))
   const baseTitle=env.value?(variableOptions.length?env.value:'No variables in '+env.value):variableOptions.length?'Captured variables':'No environment selected'
   const title=baseTitle+(captured.size?' · '+captured.size+' captured':'')+' · Ctrl+Space inserts'
   const options=[...variableOptions,
     {label:'Add variable…',keepAlways:true,run:()=>manageEnvironments(true)},
     {label:'Manage environments…',keepAlways:true,run:()=>manageEnvironments()}]
   openMenu(trigger,options,{label:'Insert environment variable',title,onError:showError,filterable:variableOptions.length>3})
 }
 trigger.onclick=show
 field.addEventListener('keydown',event=>{
   if(event.ctrlKey&&event.code==='Space'){event.preventDefault();show()}
 })
}
attachVariablePicker($('#urlVariables'),url,'URL')

const importer=$('#importer'),summary=$('#summary'),confirmImport=$('#confirmImport')
let pending,busy=false,revision=0
function invalidate(){
 revision++
 pending=null
 confirmImport.disabled=true
 summary.textContent=''
}
async function preview(text){
 invalidate()
 const ticket=revision
 try{
   if(text.length>16*1024*1024)throw Error('Document exceeds 16 MiB.')
   let doc
   try{doc=JSON.parse(text.replace(/^\uFEFF/,''))}catch{
     const {parseYaml}=await import('./yaml-runtime.mjs')
     doc=parseYaml(text)
   }
   if(ticket!==revision)return
   pending=doc?.openapi||doc?.swagger?openapi(doc,folders):previewPostman(text,folders,envs)
   const list=document.createElement('ul')
   for(const line of pending.summary.split('\n'))element(list,'li',line)
   summary.replaceChildren(list)
   confirmImport.disabled=false
 }catch(err){if(ticket===revision)summary.textContent=err.message}
}
handler('#postman',()=>{
 if(!ready)throw Error('Wait for the workspace to load before importing.')
 invalidate()
 importer.showModal()
})
importer.onclose=()=>{invalidate();$('#file').value=$('#pasted').value='';setDrop()}
importer.oncancel=e=>{if(busy)e.preventDefault()}
$('#dismiss').onclick=()=>importer.close()
$('#pasted').oninput=()=>{invalidate();$('#file').value='';setDrop()}
$('#pasted').onpaste=()=>setTimeout(()=>preview($('#pasted').value))
$('#preview').onclick=()=>$('#file').files.length?readExport():preview($('#pasted').value)
function setDrop(name){$('#dropTitle').textContent=name||'Choose a file or drop it here'}
async function readExport(droppedFile){
 invalidate()
 const file=droppedFile instanceof File?droppedFile:$('#file').files[0],ticket=revision
 if(!file)return
 setDrop(file.name)
 $('#pasted').value=''
 if(file.size>16*1024*1024){summary.textContent='File exceeds 16 MiB.';return}
 try{
   const text=await file.text()
   if(ticket===revision)preview(text)
 }catch{if(ticket===revision)summary.textContent='Unable to read file.'}
}
$('#file').onchange=()=>readExport()
const importDrop=$('#importDrop')
for(const type of ['dragenter','dragover'])importer.addEventListener(type,event=>{event.preventDefault();importDrop.classList.add('dragging')})
importer.addEventListener('dragleave',event=>{if(event.target===importDrop)importDrop.classList.remove('dragging')})
importer.addEventListener('drop',event=>{
 event.preventDefault()
 importDrop.classList.remove('dragging')
 if(busy)return
 const file=event.dataTransfer?.files?.[0]
 if(!file)return
 try{$('#file').files=event.dataTransfer.files}catch{}
 $('#pasted').value=''
 readExport(file)
})
importDrop.onclick=()=>$('#file').click()
confirmImport.onclick=async()=>{
 if(!pending||busy)return
 const {folder,environment,variables}=pending
 const previous=envs,selected=env.value
 const controls=importer.querySelectorAll('button,input,textarea')
 busy=true
 controls.forEach(el=>el.disabled=true)
 try{
   await queue.catch(()=>{})
   if(environment)await saveEnv({...envs,[environment]:variables},undefined,false)
   if(folder){
     const sanitize=entry=>entry.items?{...entry,items:entry.items.map(sanitize)}:{...entry,request:safeRequest(entry.request,variables)}
     const next=[...folders,sanitize(folder)]
     try{await writeCollections(next)}
     catch(e){
       if(environment){
         try{await saveEnv(previous,selected,false)}
         catch{throw Error('Collection save failed. Check local.json for remaining imported variables.')}
       }
       throw e
     }
     folders=next
     drawTree()
   }
   if(environment)selectEnvironment(environment)
   importer.close()
   $('#status').textContent='Imported '+(folder?.name??environment)
    toast('Imported '+(folder?.name??environment))
 }catch(e){summary.textContent='Import failed. '+(e.message??String(e))}
 finally{busy=false;controls.forEach(el=>el.disabled=false);confirmImport.disabled=!pending}
}
let sendSequence=0
function loadTargets(){
 const list=r.url.trim()?[{name:displayTabName(current),method:r.method,group:'Open tab',request:r}]:[] // an empty draft is not a request to test
 ;(function visit(items,path=[]){for(const item of items){
   if(item.items)visit(item.items,[...path,item.name])
   else list.push({name:item.name,method:item.request.method,group:path.join(' / '),request:item.request})
 }})(folders)
 return list
}
const loadTest=createLoadTest({storage:workspaceStorage,invoke,targets:loadTargets,build:request=>build(resolve(structuredClone(request),effectiveEnvironment(),env.value)),envName:()=>env.value})
const runner=createCollectionRunner({invoke,folders:()=>folders,environment:()=>effectiveEnvironment(),envName:()=>env.value,collectionOptions,toast,confirm:ask})
// Pages share the main area with the request editor: '' = request editor, 'load', 'envs'
let page=''
function showPage(name){
 page=name
 $('#loadView').hidden=name!=='load';$('#runnerView').hidden=name!=='runner';$('#settings').hidden=name!=='envs';$('.editors').hidden=!!name
 syncRail()
}
const showLoad=on=>showPage(on?'load':'')
function syncRail(){
 const history=!$('#historyView').hidden
 for(const [id,active] of [['#runnerRail',page==='runner'],['#loadRail',page==='load'],['#manage',page==='envs'],['#apiRail',!page&&!history],['#logRail',!page&&history]]){
   $(id).classList.toggle('current',active);$(id).setAttribute('aria-pressed',active)
 }
}
handler('#loadTest',()=>{showLoad(true);return loadTest.open()})
handler('#loadRail',()=>{showLoad(true);return loadTest.open()})
handler('#runnerRail',()=>{showPage('runner');runner.open()})
handler('#cancelSend',async()=>{
 const t=current
 if(!t?.busy||!t.sendId)return
 toast('Cancelling request…','info')
 try{await invoke('cancel_request',{requestId:t.sendId})}catch{}
})
handler('#send',async()=>{
 const t=current
 if(t.busy)return
 const copy=structuredClone(r),scope=env.value
 const {request,save:saveCaptures}=chains.prepare(scope,envs[scope],captureNames(copy),values=>build(resolve(copy,values,scope)))
 if(request.bytes)request.bytes=Array.from(request.bytes)
 const runScripts=scriptEnabled
 clearResponseSearch()
 t.busy=true;t.testResults=[];t.response=null;t.responseError=null
 t.sendId='req-'+Date.now()+'-'+(++sendSequence)
 const layoutAtSend=editorArea.dataset.layout
 responseView(t)
 const start=performance.now()
 const timer=setInterval(()=>{
   if(t===current&&t.busy)$('#responseMeta').textContent=formatDuration(performance.now()-start)
 },100)
 try{
  const response=await invoke('send_request',{request,requestId:t.sendId})
  t.response=readReply(response,Math.round(performance.now()-start))
  t.responseError=null
  const scriptRunner=runScripts?async(source,data)=>(await import('./script-runtime.mjs')).runJavaScript(source,data):undefined
  const {results,values}=await evaluate(copy,t.response,{runScript:scriptRunner})
  t.testResults=results
  saveCaptures(values)
  refreshFooter()
  recent.unshift(copy);recent=recent.slice(0,50)
  $('#recent').replaceChildren()
  historyLabel.set(copy,(t.response?.status?.split(' ')[0]||'')+'\u2002'+historyPath(copy.url))
  for(const item of recent)requestRow($('#recent'),{name:historyLabel.get(item)||item.url,title:item.url,request:item},()=>openTab('History',item))
 }catch(e){
  t.response=null
  if(String(e.message??e).includes('CANCELLED')){
    t.responseError='Request cancelled.'
    toast('Request cancelled','info')
  }else t.responseError=e.message??String(e)
 }
 finally{
  clearInterval(timer)
  t.busy=false;t.sendId=null
  if(t===current){
    responseView(t)
    if(editorArea.dataset.layout===layoutAtSend){
      if(layoutAtSend==='request')setPaneLayout('response')
      else if(layoutAtSend==='auto'&&editorArea.classList.contains('narrow'))$('.response-pane').scrollIntoView({block:'start'})
    }
  }
  refreshFooter()
 }
})
function paintUrl(){
 const preview=$('#urlPreview')
 const content=document.createElement('span')
 for(const part of url.value.split(/({{[^{}]+}})/g)){
   if(part.startsWith('{{')&&part.endsWith('}}'))element(content,'mark',part)
   else content.append(part)
 }
 preview.replaceChildren(content)
 preview.scrollLeft=url.scrollLeft
}
url.addEventListener('scroll',()=>{$('#urlPreview').scrollLeft=url.scrollLeft})

let findSnapshot=null,findHits=[],findIndex=0
function restoreResponseMarks(){
 const output=$('#responseOutput')
 if(findSnapshot!==null){output.innerHTML=findSnapshot;findSnapshot=null}
 findHits=[]
}
function clearResponseSearch(){
 restoreResponseMarks()
 const bar=$('#responseFind')
 if(bar){bar.hidden=true;$('#responseFindInput').value='';$('#responseFindCount').textContent=''}
}
function openResponseFind(){
 if(!current?.response)return
 $('#responseFind').hidden=false
 const input=$('#responseFindInput')
 input.focus();input.select()
}
function markCurrentFind(){
 for(const [i,hit] of findHits.entries())hit.classList.toggle('find-current',i===findIndex)
 $('#responseFindCount').textContent=findHits.length?(findIndex+1)+' / '+findHits.length:'No results'
 findHits[findIndex]?.scrollIntoView({block:'nearest'})
}
function applyResponseFind(){
 const output=$('#responseOutput'),queryText=$('#responseFindInput').value
 restoreResponseMarks()
 $('#responseFindCount').textContent=''
 if(!queryText||!current?.response)return
 findSnapshot=output.innerHTML
 const needle=queryText.toLowerCase()
 const walker=document.createTreeWalker(output,NodeFilter.SHOW_TEXT)
 const nodes=[]
 while(walker.nextNode())nodes.push(walker.currentNode)
 for(const node of nodes){
   const text=node.nodeValue
   if(!text.toLowerCase().includes(needle))continue
   const frag=document.createDocumentFragment()
   let pos=0,at=text.toLowerCase().indexOf(needle,pos)
   while(at>=0){
     if(at>pos)frag.append(text.slice(pos,at))
     const mark=document.createElement('mark')
     mark.className='find-hit'
     mark.textContent=text.slice(at,at+queryText.length)
     findHits.push(mark)
     frag.append(mark)
     pos=at+queryText.length
     at=text.toLowerCase().indexOf(needle,pos)
   }
   if(pos<text.length)frag.append(text.slice(pos))
   node.replaceWith(frag)
 }
 findIndex=0
 markCurrentFind()
}
function stepResponseFind(direction){
 if(!findHits.length){applyResponseFind();return}
 findIndex=(findIndex+direction+findHits.length)%findHits.length
 markCurrentFind()
}
async function copyText(text){
 try{await navigator.clipboard.writeText(text)}
 catch{
   const area=document.createElement('textarea')
   area.value=text
   document.body.append(area)
   area.select()
   const ok=document.execCommand('copy')
   area.remove()
   if(!ok)throw Error('Copy failed. Select the text and press Command+C or Ctrl+C.')
 }
}
handler('#copyResponse',async()=>{
 if(!current?.response)return
 const safe=safeResponse(current.response,secretValues(current.r,effectiveEnvironment()),effectiveEnvironment())
 const text=current.responseTab==='Headers'
   ?[safe.statusLine,...safe.headers].join('\n')
   :safe.body
 await copyText(text)
 toast(safe.body===REDACTED?'Non-JSON response omitted from safe export':'Redacted response copied')
})
handler('#saveResponse',async()=>{
 if(!current?.response)return
 const slug=(displayTabName(current)||'response').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'response'
 const saved=exportResponse(current.response,secretValues(current.r,effectiveEnvironment()),effectiveEnvironment())
 if(!saved){toast('Non-JSON response omitted from safe export. Copy selected text manually if you have reviewed it.','info');return}
 if(saved.raw&&!await ask('This saves the original bytes ('+saved.type+', '+saved.size.toLocaleString()+' bytes). Credentials inside a binary file cannot be redacted. Review it before sharing.',undefined,{title:'Save original binary file?',confirmLabel:'Save original'}))return
 const filename=slug+saved.extension
 if(invoke){
   try{
     const path=await invoke('save_response',{filename,content:saved.content,base64:saved.base64,size:saved.size})
     if(path)toast('Saved response to '+path)
   }catch(e){toast('Could not save response: '+(e.message??String(e)),'error')}
   return
 }
 const blob=new Blob([saved.base64?Uint8Array.from(atob(saved.base64),c=>c.charCodeAt(0)):saved.content])
 const link=document.createElement('a')
 link.href=URL.createObjectURL(blob)
 link.download=filename
 document.body.append(link)
 link.click()
 link.remove()
 setTimeout(()=>URL.revokeObjectURL(link.href),1000)
 toast('Response saved to downloads')
})
handler('#findResponse',async()=>openResponseFind())
$('#responseFindInput').addEventListener('input',applyResponseFind)
$('#responseFindInput').addEventListener('keydown',event=>{
 if(event.key==='Enter'){event.preventDefault();stepResponseFind(event.shiftKey?-1:1)}
 else if(event.key==='Escape'){event.preventDefault();clearResponseSearch();$('#findResponse').focus()}
})
$('#responseFindNext').onclick=()=>stepResponseFind(1)
$('#responseFindPrev').onclick=()=>stepResponseFind(-1)
$('#responseFindClose').onclick=()=>{clearResponseSearch();$('#findResponse').focus()}
document.addEventListener('keydown',event=>{
 if(event.isComposing||event.shiftKey||!(event.metaKey||event.ctrlKey)||event.key.toLowerCase()!=='f')return
 if(document.querySelector('dialog[open]')||event.target.closest?.('input,textarea,[contenteditable="true"]'))return
 event.preventDefault()
 openResponseFind()
})
handler('#newRequest',()=>{openTab('Untitled');focusUrl()})
function showLibrary(history){
 $('#collectionView').hidden=history
 $('#historyView').hidden=!history
 syncRail()
}
handler('#apiRail',()=>{showLibrary(false);showLoad(false)})
handler('#logRail',()=>{showLibrary(true);showLoad(false)})
for(const b of document.querySelectorAll('#responseTabs button')){
 b.onclick=()=>{current.responseTab=b.dataset.view;clearResponseSearch();responseView(current)}
}
function tablistKeys(nav){
 nav.addEventListener('keydown',event=>{
  if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return
  const buttons=[...nav.querySelectorAll('[role=tab]')].filter(b=>!b.hidden&&!b.disabled&&b.getClientRects().length)
  const index=buttons.indexOf(document.activeElement)
  if(index<0)return
  event.preventDefault()
  const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length
  buttons[next].focus();buttons[next].scrollIntoView({block:'nearest',inline:'nearest'})
  buttons[next].click()
 })
}
compare=createCompare({getTabs:()=>tabs,getCurrent:()=>current,nameOf:displayTabName,toast,redrawMain:()=>current&&drawResponse(current)})
$('#responseOutput').addEventListener('table-change',()=>clearResponseSearch())
tablistKeys($('#requestTabs'));tablistKeys($('#responseTabs'))
main.addEventListener('rsman-state-change',scheduleStateRefresh)
addEventListener('beforeunload',event=>{if(!workspaceSwitching&&tabs.some(isDirtyTab)){event.preventDefault();event.returnValue=''}})
const searchDialog=$('#searchDialog'),searchInput=$('#searchInput'),searchResults=$('#searchResults')
const mac=/Mac|iPhone|iPad/.test(navigator.platform)
const mod=mac?'⌘':'Ctrl+'
if(!mac)for(const key of document.querySelectorAll('kbd[data-shortcut]'))key.textContent=mod+key.dataset.shortcut
let paletteIndex=0,palettePage=0,paletteItems=[],paletteEntries=[]
const PALETTE_PAGE=100
function paletteCommands(){
 const entries=[]
 function visit(items,path=[]){
   for(const item of items){
     if(item.items)visit(item.items,[...path,item.name])
     else entries.push({group:'Request',label:item.name,meta:[item.request.method,...path].join(' · ')+(item.pinned?' · pinned':'')+(item.favorite?' · favorite':''),
       terms:item.request.url,run:()=>openSaved(item)})
   }
 }
 visit(folders)
 entries.push(...['',...Object.keys(envs)].map(name=>({
   group:'Environment',label:name||'No environment',meta:env.value===name?'Active':'Switch',
   run:()=>{selectEnvironment(name);$('#status').textContent=name?'Environment switched to '+name:'Environment cleared'}
 })))
 const commands=[
   ['Switch workspace','',openWorkspaceManager],
   ['Run collection','',()=>$('#runnerRail').click()],
   ['New request',mod+'T',()=>$('#newRequest').click()],
   ['Focus URL',mod+'L',focusUrl],
   ['Send request',mod+'↵',()=>$('#send').click()],
   ['Save request',mod+'S',()=>saveFromKeyboard()],
   ['Manage environments','',()=>manageEnvironments()],
   ['Compare responses side by side','',()=>{if(editorArea.dataset.layout==='request')setPaneLayout('response');compare.toggle()}],
 ['Settings…','⌘,',openSettings],
   ['Find collections and requests',mod+'Shift+F',focusCollectionSearch],
   ['Toggle sidebar',mod+'B',()=>setSidebar(document.querySelector('.workspace').classList.contains('no-sidebar'))],
   ['Cycle theme: '+themeMode,'',()=>cycleTheme()],
   ['Copy response body','',()=>{$('#copyResponse').click()}],
 ['Copy request as cURL','',async()=>{try{await copyText(exportCurl());toast('Redacted cURL copied','info')}catch(err){showError(err)}}],
   ['Clear captured variables','',()=>{chains.clear(env.value);$('#status').textContent='Captured variables cleared';refreshFooter();toast('Captured variables cleared','info')}]
 ]
 entries.push(...commands.map(([label,meta,run])=>({group:'Command',label,meta,run})))
 return entries
}
function selectPalette(index){
 const options=[...searchResults.querySelectorAll('[role=option]')]
 if(!options.length){searchInput.removeAttribute('aria-activedescendant');return}
 paletteIndex=(index+options.length)%options.length
 for(const [i,option] of options.entries())option.setAttribute('aria-selected',String(i===paletteIndex))
 const active=options[paletteIndex]
 searchInput.setAttribute('aria-activedescendant',active.id)
 active.scrollIntoView({block:'nearest'})
}
function drawPalettePage(index=0){
 searchResults.replaceChildren()
 const start=palettePage*PALETTE_PAGE,items=paletteItems.slice(start,start+PALETTE_PAGE)
 for(const [i,item] of items.entries()){
   const row=button(searchResults,'',()=>{
     searchDialog.close()
     requestAnimationFrame(()=>{try{item.run()}catch(error){showError(error)}})
   })
   row.className='palette-entry'
   row.id='palette-option-'+(start+i)
   row.tabIndex=-1
   row.setAttribute('role','option')
   row.setAttribute('aria-posinset',String(start+i+1));row.setAttribute('aria-setsize',String(paletteItems.length))
   element(row,'span',item.group).className='palette-group'
   element(row,'span',item.label).className='palette-label'
   element(row,'span',item.meta).className='palette-meta'
   row.title=item.label+' · '+item.meta
 }
 if(!items.length)element(searchResults,'p','No matches.').className='empty'
 $('#palettePageInfo').textContent=items.length?(start+1)+'–'+(start+items.length)+' of '+paletteItems.length.toLocaleString()+' matches':'0 matches'
 $('#palettePrevious').disabled=palettePage===0
 $('#paletteNext').disabled=start+items.length>=paletteItems.length
 searchResults.scrollTop=0
 selectPalette(index)
}
function searchRequests(){
 let query=searchInput.value.toLowerCase().trim()
 const group=query.startsWith('@')?'Environment':query.startsWith('>')?'Command':''
 if(group)query=query.slice(1).trim()
 const words=query.split(/\s+/).filter(Boolean)
 const scoring=item=>!query?0:item.nameKey===query?0:item.nameKey.startsWith(query)?1:item.nameKey.includes(query)?2:3
 paletteItems=paletteEntries.filter(item=>(!group||group===item.group)&&words.every(word=>item.searchKey.includes(word)))
 if(query)paletteItems.sort((a,b)=>scoring(a)-scoring(b))
 palettePage=0;drawPalettePage()
}
$('#palettePrevious').onclick=()=>{if(palettePage>0){palettePage--;drawPalettePage();searchInput.focus()}}
$('#paletteNext').onclick=()=>{if((palettePage+1)*PALETTE_PAGE<paletteItems.length){palettePage++;drawPalettePage();searchInput.focus()}}
function openPalette(filter=''){
 searchInput.value=filter
 paletteEntries=paletteCommands().map(item=>({...item,nameKey:item.label.toLowerCase(),searchKey:[item.group,item.label,item.meta,item.terms].join(' ').toLowerCase()}))
 searchDialog.showModal()
 searchInput.setAttribute('aria-expanded','true')
 searchRequests()
 searchInput.focus()
}
handler('#search',()=>openPalette())
searchDialog.onclose=()=>{searchInput.setAttribute('aria-expanded','false');searchInput.removeAttribute('aria-activedescendant');paletteEntries=[];paletteItems=[];searchResults.replaceChildren()}
searchInput.oninput=searchRequests
searchInput.onkeydown=event=>{
 if(event.isComposing)return
 if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   event.preventDefault()
   const step=event.key==='ArrowDown'?1:-1,absolute=palettePage*PALETTE_PAGE+paletteIndex+step
   if(paletteItems.length){const next=(absolute+paletteItems.length)%paletteItems.length,page=Math.floor(next/PALETTE_PAGE);if(page!==palettePage){palettePage=page;drawPalettePage(next%PALETTE_PAGE)}else selectPalette(next%PALETTE_PAGE)}
 }else if(event.key==='Escape'){
   event.preventDefault() // a search input otherwise keeps Escape for clearing itself
   searchDialog.close()
 }else if(event.key==='Enter'){
   event.preventDefault()
   searchResults.querySelector('[aria-selected=true]')?.click()
 }
}
$('#closeSearch').onclick=()=>searchDialog.close()
function focusUrl(){showLoad(false);if(editorArea.dataset.layout==='response'||panes.classList.contains('comparing')&&!editorArea.classList.contains('wide'))setPaneLayout('request');url.focus()}
function saveFromKeyboard(){(current?.source?$('#update'):$('#save')).click()}
document.addEventListener('keydown',event=>{
 if(event.isComposing||event.altKey||!(event.metaKey||event.ctrlKey)||document.querySelector('dialog[open]'))return
 const key=event.key.toLowerCase()
 const action=key==='f'&&event.shiftKey?focusCollectionSearch:key==='k'?()=>openPalette():key==='e'&&event.shiftKey?()=>openPalette('@'):
   key==='enter'?()=>$('#send').click():key==='l'?focusUrl:
   key==='t'?()=>$('#newRequest').click():key==='s'?saveFromKeyboard:
   key==='b'?()=>setSidebar(document.querySelector('.workspace').classList.contains('no-sidebar')):
   key==='w'?()=>{if(current)void closeTab(current)}:
   /^[1-9]$/.test(key)?()=>{const t=tabs[Number(key)-1];if(t&&t!==current){current.view=tab;activate(t)}}:null
 if(action){event.preventDefault();action()}
})
const resize=$('#resize')
let preferredSidebarWidth=280
try{
 const saved=Number(localStorage.getItem('rsman.sidebarWidth'))
 if(Number.isFinite(saved)&&saved>=160&&saved<=520)preferredSidebarWidth=saved
}catch{}
function persistSidebarWidth(){try{localStorage.setItem('rsman.sidebarWidth',String(preferredSidebarWidth))}catch{}}
function sidebarWidth(width,remember=true,persist=remember){
 if(remember){
   preferredSidebarWidth=Math.round(Math.max(160,Math.min(520,width)))
   if(persist)persistSidebarWidth()
 }
 const viewport=window.innerWidth
 const max=viewport<=700?Math.max(160,Math.floor(viewport*.42)):Math.max(160,Math.min(520,viewport-520))
 const value=Math.min(max,preferredSidebarWidth)
 document.documentElement.style.setProperty('--sidebar',value+'px')
 resize.setAttribute('aria-valuemax',String(max))
 resize.setAttribute('aria-valuenow',String(value))
}
sidebarWidth(preferredSidebarWidth,false)
window.addEventListener('resize',()=>sidebarWidth(preferredSidebarWidth,false))
resize.onpointerdown=event=>{
 if(event.button!==0)return
 event.preventDefault()
 resize.setPointerCapture(event.pointerId)
 const start=event.clientX,width=$('.sidebar').offsetWidth
 resize.onpointermove=move=>sidebarWidth(width+move.clientX-start,true,false)
}
resize.onlostpointercapture=()=>{resize.onpointermove=null;persistSidebarWidth()}
resize.ondblclick=()=>sidebarWidth(280)
resize.title='Drag to resize. Double-click to reset.'
resize.onkeydown=event=>{
 if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
 event.preventDefault()
 sidebarWidth(event.key==='Home'?160:event.key==='End'?Number(resize.getAttribute('aria-valuemax')):$('.sidebar').offsetWidth+(event.key==='ArrowLeft'?-16:16))
}

const paneResize=$('#paneResize'),panes=$('.panes')
const editorArea=$('.editors')
let preferredRequestShare=50
function setRequestShare(share,remember=true){
 if(remember)preferredRequestShare=Math.max(30,Math.min(70,share))
 const width=Math.max(1,panes.clientWidth-7)
 const min=Math.min(50,Math.max(30,420/width*100))
 const value=Math.max(min,Math.min(100-min,preferredRequestShare))
 panes.style.setProperty('--request-share',String(value/100))
 paneResize.setAttribute('aria-valuemin',String(Math.ceil(min)))
 paneResize.setAttribute('aria-valuemax',String(Math.floor(100-min)))
 paneResize.setAttribute('aria-valuenow',String(Math.round(value)))
}
function setPaneLayout(mode,remember=true){
 editorArea.dataset.layout=mode
 if(remember)try{workspaceStorage.setItem('rsman.paneLayout',mode)}catch{}
 for(const b of $('#paneLayout').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.layout===mode))
}
setPaneLayout('auto',false)
$('#paneLayout').onclick=event=>{const b=event.target.closest('[data-layout]');if(b)setPaneLayout(b.dataset.layout)}
const layoutObserver=new ResizeObserver(entries=>{
 for(const {target,contentRect:{width}} of entries){
   if(!width)continue
   if(target===editorArea){
     target.classList.toggle('narrow',width<860)
     target.classList.toggle('wide',width>=1320)
     setRequestShare(preferredRequestShare,false)
   }else target.classList.toggle('compact',width< (target.id==='settings'?760:900))
 }
})
for(const el of [editorArea,$('#settings'),$('#loadView')])layoutObserver.observe(el)
paneResize.onpointerdown=event=>{
 const bounds=panes.getBoundingClientRect()
 paneResize.setPointerCapture(event.pointerId)
 paneResize.onpointermove=move=>setRequestShare(100*(move.clientX-bounds.x)/bounds.width)
}
paneResize.onlostpointercapture=()=>{paneResize.onpointermove=null}
paneResize.ondblclick=()=>setRequestShare(50)
paneResize.onkeydown=event=>{
 const direction={'ArrowLeft':-5,'ArrowRight':5}[event.key]
 if(!direction)return
 event.preventDefault()
 setRequestShare(Number(paneResize.getAttribute('aria-valuenow'))+direction)
}

const settings=$('#settingsDialog')
const holidayEffects=createHolidayEffects({
 header:$('.top-bar'),layer:$('#holidayLayer'),badge:$('#holidayBadge'),
 symbol:$('#holidaySymbol'),label:$('#holidayLabel'),storage:(()=>{try{return localStorage}catch{return null}})(),window,document
})
const holidayEnabled=$('#holidayEnabled'),holidayPreview=$('#holidayPreview'),holidayPreviewButton=$('#holidayPreviewButton')
for(const [id,holiday] of Object.entries(celebrations))holidayPreview.add(new Option(holiday.label,id))
function updateHolidaySettings(){
 holidayEnabled.checked=holidayEffects.enabled
 holidayPreview.disabled=holidayPreviewButton.disabled=!holidayEffects.enabled
}
holidayEnabled.onchange=()=>{holidayEffects.setEnabled(holidayEnabled.checked);updateHolidaySettings()}
holidayPreviewButton.onclick=()=>{if(holidayEffects.showPreview(holidayPreview.value))settings.close()}
function openSettings(){$('#settingsTheme').value=themeMode;updateHolidaySettings();settings.showModal()}
$('#settingsTheme').onchange=ev=>applyTheme(ev.target.value)
$('#clearDrafts').onclick=()=>{try{for(const key of ['rsman.session.v1','rsman.drafts.v2','rsman.drafts'])workspaceStorage.removeItem(key)}catch{};toast('Saved session cleared. Open tabs stay until you close them.','info')}
$('#installCli').onclick=async()=>{try{const f=await window.__TAURI__.core.invoke('install_cli');$('#cliHint').textContent='Installed '+f+'. Make sure its folder is on your PATH.'}catch(e){toast('Install failed: '+(e.message??e),'error')}}
$('#settingsClose').onclick=()=>settings.close()
window.__TAURI__?.event?.listen('open-settings',openSettings)
$('#themeToggle').onclick=()=>cycleTheme()
$('#panelToggle').onclick=()=>setSidebar(document.querySelector('.workspace').classList.contains('no-sidebar'))
try{applyTheme(localStorage.getItem('rsman.theme')||'system')}catch{applyTheme('system')}
try{setSidebar(localStorage.getItem('rsman.sidebar')!=='0')}catch{setSidebar(true)}
async function getWorkspaceInfo(){
 const info=await invoke('workspace_info')
 if(!info?.active||!Array.isArray(info.projects))throw Error('Invalid workspace registry')
 workspaceInfo=info;workspaceId=info.active
 try{const mode=workspaceStorage.getItem('rsman.paneLayout');if(['auto','request','response'].includes(mode))setPaneLayout(mode,false)}catch{}
 const active=info.projects.find(p=>p.id===info.active)
 $('#workspaceSwitch').textContent=(active?.name||'Workspace')+' ▾'
 $('#workspaceSwitch').title=active?.root||'Switch project workspace'
 expandedCollections.clear()
 for(const key of readExpanded(workspaceStorage))expandedCollections.add(key)
 return info
}
const workspaceDialog=$('#workspaceDialog')
async function openWorkspaceManager(){
 if(!workspaceInfo){toast('Wait for the workspace to load.','info');return}
 $('#workspaceProblem').textContent=''
 workspaceDialog.showModal()
 try{await drawWorkspaces()}catch(e){$('#workspaceProblem').textContent=e.message??String(e)}
}
async function drawWorkspaces(){
 const info=await invoke('workspace_info')
 const list=$('#workspaceList');list.replaceChildren()
 for(const p of info.projects){
   const b=button(list,'',()=>switchWorkspace('workspace_select',{id:p.id}))
   b.className='workspace-option'
   b.setAttribute('aria-current',String(info.active===p.id))
   b.disabled=info.active===p.id
   element(b,'strong',p.name+(info.active===p.id?' (current)':''))
   element(b,'small',p.root)
 }
}
async function switchWorkspace(command,args={}){
 if(workspaceSwitching)return
 const controls=[...workspaceDialog.querySelectorAll('button')].filter(b=>!b.disabled)
 $('#workspaceProblem').textContent=''
 try{
   if(tabs.some(t=>t.busy)||loadTest.busy()||runner.busy())throw Error('Wait for running requests or load tests before switching.')
   await queue
   if(tabs.some(isDirtyTab)&&!await ask('Safe drafts are restored when you return. Unsaved raw bodies, scripts, selected files and sensitive fields are not stored. Save those changes first if needed.',undefined,{title:'Switch workspace?',confirmLabel:'Switch workspace'}))return
   if(!saveDrafts())throw Error('Cannot save session. Save your tabs before switching.')
   workspaceSwitching=true
   controls.forEach(b=>b.disabled=true)
   const info=await invoke(command,args)
   if(info&&info.active!==workspaceId){location.reload();return}
   workspaceSwitching=false
 }catch(e){workspaceSwitching=false;$('#workspaceProblem').textContent=e.message??String(e)}
 finally{if(!workspaceSwitching)controls.forEach(b=>b.disabled=false)}
}
handler('#workspaceSwitch',openWorkspaceManager)
$('#workspacePick').onclick=()=>switchWorkspace('workspace_pick')
$('#workspaceClose').onclick=()=>workspaceDialog.close()
workspaceDialog.oncancel=event=>{if(workspaceSwitching)event.preventDefault()}
try{
 await getWorkspaceInfo()
 await loadCollections()
 const restored=restoreSession(workspaceStorage,folders,blank)
 tabs.push(...restored.tabs)
 if(tabs.length)activate(tabs[Math.min(restored.active,tabs.length-1)])
 else openTab('Untitled')
 const prefs=JSON.parse(await api('local'))
 vaultEnvelope=prefs
 if(Object.keys(prefs).length){try{await openVault(prefs)}catch(e){toast(e.message??String(e),'error')}}
 let selected=''
 try{selected=workspaceStorage.getItem('rsman.environment')??''}catch{}
 if(vaultSession||!Object.keys(prefs).length)choices(selected);else env.replaceChildren(new Option('Vault locked',''))
 drawTree();ready=true;saveDrafts()
}catch(e){$('#error').textContent='Cannot open workspace. '+(e.message??String(e));if(!tabs.length)openTab('Untitled')}
