import {captureNames,evaluate} from './checks.mjs'
import {ChainVariables} from './chain.mjs'
import {renderTests} from './test-editor.mjs'
import {createEnvironmentEditor,variableToken} from './environment-editor.mjs'
import {openMenu} from './menu.mjs'
import {collectionOptions,containsItem,duplicateItem,moveItem,replaceItem} from './collections.mjs'
import {readResponse,responseView} from './response.mjs'
import {blank,parse,sync,query,build,curl} from './request.mjs'
import {resolve,previewPostman} from "./workspace.mjs"
const $=s=>document.querySelector(s),main=$('main'),url=$('#url'),dialog=$('#curlDialog'),box=$('#curlDialog textarea')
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
  e.value=obj[key]
  e.oninput=()=>{obj[key]=e.value;change()}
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
  function row(item){
    const line=element(tableRows,'div')
    line.className='row'
    const check=element(line,'input')
    check.type='checkbox'
    check.setAttribute('aria-label','Enabled')
    check.checked=item.on
    const edit=update
    check.onchange=()=>{item.on=check.checked;edit()}
    const key=field(line,item,'key','Key',edit)
    field(line,item,'value','Value',edit)
    const remove=element(line,'button','×')
    remove.setAttribute('aria-label','Remove row')
    remove.onclick=()=>{
      list.splice(list.indexOf(item),1)
      line.remove();update()
      $('#addRow').focus()
    }
    return key
  }
  list.forEach(row)
  const toolbar=element(main,'div')
  toolbar.className='table-toolbar'
  const add=button(toolbar,'＋ Add '+({params:'parameter',headers:'header',form:'field'})[name],()=>{
    const item={key:'',value:'',on:true}
    list.push(item)
    row(item).focus()
  })
  add.id='addRow'
}
function render(){
  drawTabs()
  url.value=r.url
  paintUrl()
  select($('#method'),'method',['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])
  $('#method').dataset.method=r.method
  drawTree()
  $('#requestTabs').replaceChildren()
  for(const t of ['Params','Headers','Auth','Body','Tests']){
    const b=element($('#requestTabs'),'button',t)
    b.setAttribute('aria-pressed',t===tab)
    b.onclick=()=>{tab=t;render()}
  }
  main.replaceChildren()
  if(tab==='Tests'){renderTests(main,r,scriptAccess);return}
  if(tab==='Auth'){
    const line=element(main,'section')
    select(element(line,'select'),'auth',['None','Bearer','Basic','API key'])
    if(r.auth==='None')return
    if(r.auth!=='Bearer')field(line,r,'key',r.auth==='Basic'?'Username':'Key name')
    field(line,r,'secret',r.auth==='Basic'?'Password':'Value',undefined,'password')
    if(r.auth==='API key')select(element(line,'select'),'location',['Header','Query'])
  }else if(tab==='Body'){
    select(element(element(main,'section'),'select'),'type',['None','JSON','Form','Raw'])
    if(r.type==='Form'){element(main,'small','application/x-www-form-urlencoded');table('form')}
    else if(r.type!=='None'){
      const tools=element(main,'div')
      tools.className='body-tools'
      const picker=element(tools,'button','{ } Insert variable')
      const e=element(main,'textarea')
      e.setAttribute('aria-label','Request body')
      attachVariablePicker(picker,e,'request body',r.type==='JSON')
      e.value=r.body
      e.oninput=()=>r.body=e.value
    }
  }else table(tab.toLowerCase())
}
url.oninput=()=>{sync(r,url.value);paintUrl();if(tab==="Params"){main.replaceChildren();table('params')}}
function load(s){
  const next=parse(s)
  openTab("Imported",next);tab=r.type==='None'?'Params':'Body'
  $('#error').textContent=''
  render()
}
url.onpaste=e=>{
  const s=e.clipboardData.getData('text')
  if(/^\s*curl\s/.test(s)){e.preventDefault();try{load(s)}catch(err){$('#error').textContent=err.message}}
}
function show(exporting){
  try{
    box.value=exporting?curl(resolved()):''
    box.readOnly=exporting
    $('dialog p').textContent=exporting?'Includes credentials. Review before sharing.':''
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
    }
    else load(box.value)
    dialog.close()
  }catch(err){$('dialog p').textContent=err.message}
}
const invoke=window.__TAURI__?.core.invoke
function api(op,body=null,expectedRevision=null){
 if(!invoke)throw Error('Open RESTMan from its desktop executable.')
 return invoke('workspace',{op,body,expectedRevision})
}
$('#questionForm').onsubmit=event=>{event.preventDefault();$('#question').close('ok')}
$('#cancelQuestion').onclick=()=>$('#question').close('cancel')
function ask(message,initial){
 const dialog=$('#question'), input=$('#answer')
 $('#questionText').textContent=message
 input.hidden=initial===undefined
 input.value=initial??''
 dialog.returnValue=''
 return new Promise(resolve=>{
   dialog.addEventListener('close',()=>resolve(dialog.returnValue==='ok'?(input.hidden?true:input.value.trim()):null),{once:true})
   dialog.showModal()
   if(!input.hidden)input.select()
 })
}
let folders=[],envs={},recent=[],ready=false
const env=$('#env'),tabs=[]
let current
const chains=new ChainVariables()
let scriptEnabled=false
const scriptAccess={enabled:()=>scriptEnabled,set:value=>{scriptEnabled=value}}
function effectiveEnvironment(scope=env.value){return chains.values(scope,envs[scope])}
function resolved(){return resolve(r,effectiveEnvironment())}
function button(parent,label,fn){
 const b=element(parent,'button',label)
 b.onclick=async()=>{try{await fn()}catch(e){$('#error').textContent=(e.message??String(e))}}
 return b
}
function activate(t){
 current=t;r=t.r;tab=t.view||'Params'
 responseView(t)
 $('#error').textContent=''
 render()
}
function openTab(name,request=blank(),source=null){
 if(current)current.view=tab
 const t={name,r:structuredClone(request),source}
 tabs.push(t);activate(t)
}
function drawTabs(){
 const bar=$('#tabs')
 bar.replaceChildren()
 for(const t of tabs){
  const group=element(bar,'div')
  group.className=t===current?'open-tab selected':'open-tab'
  const b=button(group,t.name,()=>{if(current!==t){current.view=tab;activate(t)}})
  b.setAttribute('aria-pressed',t===current)
  button(group,'×',async()=>{
   if(JSON.stringify(t.r)!==JSON.stringify(t.source?.request??blank())&&!await ask('Discard unsaved changes?'))return
   tabs.splice(tabs.indexOf(t),1)
   if(!tabs.length)openTab('Untitled')
   else if(t===current)activate(tabs.at(-1))
   else drawTabs()
  }).title='Close '+t.name
 }
 button(bar,'＋',()=>openTab('Untitled'))
 $('#update').disabled=!current?.source
}
function requestRow(parent,item,action){
 const b=button(parent,'',action)
 b.className='request-row'
 const method=element(b,'span',item.request.method)
 method.className='method'
 method.dataset.method=item.request.method
 element(b,'span',item.name).className='request-name'
 b.title=item.name
 if(current?.source===item)b.setAttribute('aria-current','true')
 return b
}
function openSaved(item){
 const existing=tabs.find(t=>t.source===item)
 if(existing && current!==existing){current.view=tab;activate(existing)}
 else if(!existing)openTab(item.name,item.request,item)
}
function drawTree(){
 const el=$('#tree')
 const expanded=new Map([...el.querySelectorAll('details')].map(d=>[d.dataset.path,d.open]))
 el.replaceChildren()
 if(!folders.length)element(el,'p','No saved requests yet.').className='empty'

 function actions(parent,item){
   const manage=element(parent,'button','⋯')
   manage.className='item-actions'
   manage.setAttribute('aria-label','Actions for '+item.name)
   manage.setAttribute('aria-haspopup','menu')
   manage.setAttribute('aria-expanded','false')
   const show=(origin,point)=>{
     const options=[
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
 function draw(list,parent,path=[]){
  for(const item of list){
   if(item.items){
    const d=element(parent,'details')
    d.dataset.path=JSON.stringify([...path,item.name])
    d.open=expanded.get(d.dataset.path)??true
    const summary=element(d,'summary')
    element(summary,'span',item.name)
    actions(summary,item)
    draw(item.items,d,[...path,item.name])
   }else{
    const row=element(parent,'div')
    row.className='saved-request'
    requestRow(row,item,()=>openSaved(item))
    actions(row,item)
   }
  }
 }
 draw(folders,el)
}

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
 itemName.value=isRename?item.name:isRequest?current.name:''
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
async function submitCollection(change){
 setCollectionBusy(true)
 collectionError.textContent=''
 try{
   await saveTree(change)
   collectionDialog.close()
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
 if(mode==='move')return submitCollection(items=>({next:moveItem(items,item,parent)}))
 const name=itemName.value.trim()
 if(!name){collectionError.textContent='Enter a name.';itemName.focus();return}
 if(mode==='rename'){
   if(name===item.name){collectionDialog.close();return}
   const renamed={...item,name}
   return submitCollection(items=>({next:editItem(items,item,renamed),commit:()=>updateSource(item,renamed)}))
 }
 const created=mode==='save'?{name,request:structuredClone(sourceTab.r)}:{name,items:[]}
 return submitCollection(items=>({
   next:addItem(items,parent,created),
   commit:mode==='save'?()=>{sourceTab.source=created;sourceTab.name=name}:null
 }))
}
async function deleteSavedItem(item){
 const kind=item.items?'collection':'request'
 const detail=item.items?.length?' and everything inside it':''
 if(!await ask('Delete '+kind+' “'+item.name+'”'+detail+'?'))return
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
 const values=[r.secret,...r.headers.filter(h=>/authorization|cookie|api.key/i.test(h.key)).map(h=>h.value)]
 return !values.some(s=>s&&!s.includes('{{'))||ask('This saves plaintext credentials to collections.json. Continue?')
}
handler('#save',async()=>{if(await checkSecrets())openCollectionDialog('save')})
handler('#update',async()=>{
 if(!current.source||!await checkSecrets())return
 const original=current.source
 const updated={...original,request:structuredClone(r)}
 await saveTree(items=>({next:editItem(items,original,updated),commit:()=>updateSource(original,updated)}))
})
function choices(value){
 env.replaceChildren(new Option('No environment',''))
 for(const name of Object.keys(envs))env.add(new Option(name,name))
 selectEnvironment(value)
}
function selectEnvironment(value){
 env.value=Object.hasOwn(envs,value)?value:''
 try{localStorage.setItem('restman.environment',env.value)}catch{}
}
env.onchange=()=>selectEnvironment(env.value)

async function saveEnv(next,selected=env.value||Object.keys(next)[0]){
 if(!ready)throw Error('Workspace unavailable')
 await api('prefs',JSON.stringify(next,null,2)+'\n')
 for(const name of Object.keys(envs)){
   if(!Object.hasOwn(next,name)||JSON.stringify(next[name])!==JSON.stringify(envs[name]))chains.clear(name)
 }
 envs=next
 choices(selected)
}
const openEnvironmentEditor=createEnvironmentEditor({save:saveEnv,ask})
function manageEnvironments(addVariable=false){
 if(!ready)throw Error('Wait for the workspace to load before editing environments.')
 openEnvironmentEditor(envs,env.value,addVariable)
}
handler('#manage',()=>manageEnvironments())

function attachVariablePicker(trigger,field,label,json=false){
 trigger.setAttribute('aria-label','Insert variable in '+label)
 trigger.setAttribute('aria-haspopup','menu')
 trigger.setAttribute('aria-expanded','false')
 function show(){
   const range=[field.selectionStart??field.value.length,field.selectionEnd??field.value.length]
   const values=effectiveEnvironment()
   const options=Object.keys(values).map(key=>({
     label:'{{'+key+'}}',
     run:()=>{
       if(!field.isConnected)return
       field.setRangeText(variableToken(key,field.value,range[0],json),...range,'end')
       field.dispatchEvent(new Event('input',{bubbles:true}))
       field.focus()
     }
   }))
   const title=env.value?(options.length?env.value:'No variables in '+env.value):options.length?'Captured variables':'No environment selected'
   options.push({label:'Add variable…',run:()=>manageEnvironments(true)})
   options.push({label:'Manage environments…',run:()=>manageEnvironments()})
   openMenu(trigger,options,{label:'Insert environment variable',title,onError:showError})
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
function preview(text){
 invalidate()
 try{
   pending=previewPostman(text,folders,envs)
   summary.textContent=pending.summary
   confirmImport.disabled=false
 }catch(err){summary.textContent=err.message}
}
handler('#postman',()=>{
 if(!ready)throw Error('Wait for the workspace to load before importing.')
 invalidate()
 importer.showModal()
})
importer.onclose=()=>{invalidate();$('#file').value=$('#pasted').value=''}
importer.oncancel=e=>{if(busy)e.preventDefault()}
$('#dismiss').onclick=()=>importer.close()
$('#pasted').oninput=()=>{invalidate();$('#file').value=''}
$('#preview').onclick=()=>$('#file').files.length?readExport():preview($('#pasted').value)
async function readExport(){
 invalidate()
 const file=$('#file').files[0],ticket=revision
 if(!file)return
 $('#pasted').value=''
 if(file.size>16*1024*1024){summary.textContent='File exceeds 16 MiB.';return}
 try{
   const text=await file.text()
   if(ticket===revision)preview(text)
 }catch{if(ticket===revision)summary.textContent='Unable to read file.'}
}
$('#file').onchange=readExport
confirmImport.onclick=async()=>{
 if(!pending||busy)return
 const {folder,environment,variables}=pending
 const previous=envs,selected=env.value
 const controls=importer.querySelectorAll('button,input,textarea')
 busy=true
 controls.forEach(el=>el.disabled=true)
 try{
   await queue.catch(()=>{})
   if(environment)await saveEnv({...envs,[environment]:variables})
   if(folder){
     const next=[...folders,folder]
     try{await writeCollections(next)}
     catch(e){
       if(environment){
         try{await saveEnv(previous,selected)}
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
 }catch(e){summary.textContent='Import failed. '+(e.message??String(e))}
 finally{busy=false;controls.forEach(el=>el.disabled=false)}
}
handler('#send',async()=>{
 const t=current
 if(t.busy)return
 const copy=structuredClone(r),scope=env.value
 const environment=effectiveEnvironment(scope)
 const saveCaptures=chains.begin(scope,captureNames(copy))
 const request=build(resolve(copy,environment))
 const runScripts=scriptEnabled
 t.busy=true;t.testResults=[];responseView(t)
 const start=performance.now()
 try{
  const response=await invoke('send_request',{request})
  t.response=readResponse(response,Math.round(performance.now()-start))
  t.responseError=null
  const scriptRunner=runScripts?async(source,data)=>(await import('./script-runtime.mjs')).runJavaScript(source,data):undefined
  const {results,values}=await evaluate(copy,t.response,{runScript:scriptRunner})
  t.testResults=results
  saveCaptures(values)
  recent.unshift(copy);recent=recent.slice(0,50)
  $('#recent').replaceChildren()
  for(const item of recent)requestRow($('#recent'),{name:item.url,request:item},()=>openTab('History',item))
 }catch(e){t.response=null;t.responseError=e.message??String(e)}
 finally{
  t.busy=false
  if(t===current)responseView(t)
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

handler('#newRequest',()=>{openTab('Untitled');url.focus()})
function showLibrary(history){
 $('#collectionView').hidden=history
 $('#historyView').hidden=!history
 for(const [id,active] of [['#apiRail',!history],['#logRail',history]]){
   $(id).classList.toggle('current',active)
   $(id).setAttribute('aria-pressed',active)
 }
}
handler('#apiRail',()=>showLibrary(false))
handler('#logRail',()=>showLibrary(true))
for(const b of document.querySelectorAll('#responseTabs button')){
 b.onclick=()=>{current.responseTab=b.dataset.view;responseView(current)}
}
const searchDialog=$('#searchDialog'),searchInput=$('#searchInput'),searchResults=$('#searchResults')
const mac=/Mac|iPhone|iPad/.test(navigator.platform)
const mod=mac?'⌘':'Ctrl+'
if(!mac)for(const key of document.querySelectorAll('kbd[data-shortcut]'))key.textContent=mod+key.dataset.shortcut
let paletteIndex=0
function paletteCommands(){
 const entries=[]
 function visit(items,path=[]){
   for(const item of items){
     if(item.items)visit(item.items,[...path,item.name])
     else entries.push({group:'Request',label:item.name,meta:[item.request.method,...path].join(' · '),
       terms:item.request.url,run:()=>openSaved(item)})
   }
 }
 visit(folders)
 entries.push(...['',...Object.keys(envs)].map(name=>({
   group:'Environment',label:name||'No environment',meta:env.value===name?'Active':'Switch',
   run:()=>{selectEnvironment(name);$('#status').textContent=name?'Environment switched to '+name:'Environment cleared'}
 })))
 const commands=[
   ['New request',mod+'T',()=>$('#newRequest').click()],
   ['Focus URL',mod+'L',()=>url.focus()],
   ['Send request',mod+'↵',()=>$('#send').click()],
   ['Save request',mod+'S',()=>saveFromKeyboard()],
   ['Manage environments','',()=>manageEnvironments()],
   ['Clear captured variables','',()=>{chains.clear(env.value);$('#status').textContent='Captured variables cleared'}]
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
function searchRequests(){
 searchResults.replaceChildren()
 let query=searchInput.value.toLowerCase().trim()
 const group=query.startsWith('@')?'Environment':query.startsWith('>')?'Command':''
 if(group)query=query.slice(1).trim()
 const words=query.split(/\s+/).filter(Boolean)
 const items=paletteCommands().filter(item=>(!group||group===item.group)&&
   words.every(word=>[item.group,item.label,item.meta,item.terms].join(' ').toLowerCase().includes(word)))
 for(const [i,item] of items.entries()){
   const row=button(searchResults,'',()=>{
     searchDialog.close()
     requestAnimationFrame(()=>{try{item.run()}catch(error){showError(error)}})
   })
   row.className='palette-entry'
   row.id='palette-option-'+i
   row.tabIndex=-1
   row.setAttribute('role','option')
   element(row,'span',item.group).className='palette-group'
   element(row,'span',item.label).className='palette-label'
   element(row,'span',item.meta).className='palette-meta'
 }
 if(!items.length)element(searchResults,'p','No matches.').className='empty'
 selectPalette(0)
}
function openPalette(filter=''){
 searchInput.value=filter
 searchDialog.showModal()
 searchInput.setAttribute('aria-expanded','true')
 searchRequests()
 searchInput.focus()
}
handler('#search',()=>openPalette())
searchDialog.onclose=()=>{searchInput.setAttribute('aria-expanded','false');searchInput.removeAttribute('aria-activedescendant')}
searchInput.oninput=searchRequests
searchInput.onkeydown=event=>{
 if(event.isComposing)return
 if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   event.preventDefault()
   selectPalette(paletteIndex+(event.key==='ArrowDown'?1:-1))
 }else if(event.key==='Enter'){
   event.preventDefault()
   searchResults.querySelector('[aria-selected=true]')?.click()
 }
}
$('#closeSearch').onclick=()=>searchDialog.close()
function saveFromKeyboard(){(current?.source?$('#update'):$('#save')).click()}
document.addEventListener('keydown',event=>{
 if(event.isComposing||event.altKey||!(event.metaKey||event.ctrlKey)||document.querySelector('dialog[open]'))return
 const key=event.key.toLowerCase()
 const action=key==='k'?()=>openPalette():key==='e'&&event.shiftKey?()=>openPalette('@'):
   key==='enter'?()=>$('#send').click():key==='l'?()=>url.focus():
   key==='t'?()=>$('#newRequest').click():key==='s'?saveFromKeyboard:null
 if(action){event.preventDefault();action()}
})
const resize=$('#resize')
function sidebarWidth(width){
 const value=Math.round(Math.max(160,Math.min(360,width)))
 document.documentElement.style.setProperty('--sidebar',value+'px')
 resize.setAttribute('aria-valuenow',value)
}
resize.onpointerdown=event=>{
 resize.setPointerCapture(event.pointerId)
 const start=event.clientX,width=$('.sidebar').offsetWidth
 resize.onpointermove=move=>sidebarWidth(width+move.clientX-start)
}
resize.onlostpointercapture=()=>{resize.onpointermove=null}
resize.onkeydown=event=>{
 if(!['ArrowLeft','ArrowRight'].includes(event.key))return
 event.preventDefault()
 sidebarWidth($('.sidebar').offsetWidth+(event.key==='ArrowLeft'?-10:10))
}

const paneResize=$('#paneResize'),panes=$('.panes')
function setRequestShare(share){
 const value=Math.max(30,Math.min(70,share))
 panes.style.setProperty('--request-share',String(value/100))
 paneResize.setAttribute('aria-valuenow',String(Math.round(value)))
}
paneResize.onpointerdown=event=>{
 const bounds=panes.getBoundingClientRect()
 paneResize.setPointerCapture(event.pointerId)
 paneResize.onpointermove=move=>setRequestShare(100*(move.clientX-bounds.x)/bounds.width)
}
paneResize.onlostpointercapture=()=>{paneResize.onpointermove=null}
paneResize.onkeydown=event=>{
 const direction={'ArrowLeft':-5,'ArrowRight':5}[event.key]
 if(!direction)return
 event.preventDefault()
 setRequestShare(Number(paneResize.getAttribute('aria-valuenow'))+direction)
}

openTab('Untitled')
try{
 await loadCollections()
 const prefs=JSON.parse(await api('local'))
 envs=Array.isArray(prefs)?{}:prefs
 let selected=''
 try{selected=localStorage.getItem('restman.environment')??''}catch{}
 choices(selected);drawTree();ready=true
}catch(e){$('#error').textContent='Cannot open workspace. '+(e.message??String(e))}
