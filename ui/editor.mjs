import {blank,parse,sync,query,build,curl} from './request.mjs'
import {resolve,previewPostman} from "./workspace.mjs"
const $=s=>document.querySelector(s),main=$('main'),url=$('#url'),dialog=$('dialog'),box=$('dialog textarea')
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
  const e=element(parent,'input')
  e.type=type
  e.placeholder=label
  e.setAttribute('aria-label',label)
  e.value=obj[key]
  e.oninput=()=>{obj[key]=e.value;change()}
  return e
}
function table(name){
  const list=r[name]
  function update(){if(name==='params')url.value=r.url=query(r.url,list)}
  function row(item){
    const line=element(main,'div')
    line.className='row'
    const check=element(line,'input')
    check.type='checkbox'
    check.setAttribute('aria-label','Enabled')
    check.checked=item.on
    function edit(){
      if(!list.includes(item)){list.push(item);empty()}
      update()
    }
    check.onchange=()=>{item.on=check.checked;edit()}
    field(line,item,'key','Key',edit)
    field(line,item,'value','Value',edit)
    element(line,'button','Remove').onclick=()=>{
      if(list.includes(item))list.splice(list.indexOf(item),1)
      update();render()
    }
  }
  function empty(){row({key:'',value:'',on:true})}
  list.forEach(row);empty()
}
function render(){
  drawTabs()
  url.value=r.url
  select($('#method'),'method',['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])
  $('nav').replaceChildren()
  for(const t of ['Params','Headers','Auth','Body']){
    const b=element($('nav'),'button',t)
    b.classList.toggle('active',t===tab)
    b.onclick=()=>{tab=t;render()}
  }
  main.replaceChildren()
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
      const e=element(main,'textarea')
      e.value=r.body
      e.oninput=()=>r.body=e.value
    }
  }else table(tab.toLowerCase())
}
url.oninput=()=>{sync(r,url.value);if(tab==="Params"){main.replaceChildren();table('params')}}
function load(s){
  const next=parse(s)
  openTab("Imported",next);tab=r.type==='None'?'Params':'Body'
  $('#error').textContent=$('pre').textContent=''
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
const article=$('article')
document.body.insertBefore($('#tools'),$('header').nextSibling)
for(const selector of ['section:not(#tools)','nav','main','#error','hr','body>h3','body>small','pre'])article.append($(selector))
const invoke=window.__TAURI__?.core.invoke
function api(op,body=null){
 if(!invoke)throw Error('Open RESTman from its desktop executable.')
 return invoke('workspace',{op,body})
}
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
function resolved(){return resolve(r,envs[env.value]??{})}
function button(parent,label,fn){
 const b=element(parent,'button',label)
 b.onclick=async()=>{try{await fn()}catch(e){$('#error').textContent=(e.message??String(e))}}
 return b
}
function activate(t){
 current=t;r=t.r;tab=t.view||'Params'
 $('pre').textContent=t.response||''
 $('#send').disabled=!!t.busy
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
  const b=button(bar,t.name,()=>{current.view=tab;activate(t)})
  if(t===current)b.className='active'
  button(bar,'×',async()=>{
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
function drawTree(){
 const el=$('#tree');el.replaceChildren()
 function draw(list,parent){
  for(const item of list){
   if(item.items){
    const d=element(parent,'details');d.open=true
    element(d,'summary',item.name)
    draw(item.items,d)
   }else button(parent,item.request.method+'  '+item.name,()=>openTab(item.name,item.request,item))
  }
 }
 draw(folders,el)
}
async function destination(){
 const path=await ask('Folder path, e.g. Personal / Users','Personal')
 if(!path)return
 let items=folders
 for(const name of path.split('/').map(x=>x.trim()).filter(Boolean)){
   let f=items.find(i=>i.items&&i.name===name)
   if(!f){f={name,items:[]};items.push(f)}
   items=f.items
 }
 return items
}
let queue=Promise.resolve()
function persist(){
 if(!ready)throw Error('Restart RESTman and check the workspace files')
 const json=JSON.stringify(folders,null,2)+'\n'
 queue=queue.catch(()=>{}).then(()=>api('save',json))
 return queue.then(()=>{$('#status').textContent='Saved to .pmlite';drawTree();drawTabs()})
}
function handler(id,fn){
 $(id).onclick=async()=>{
   $('#error').textContent=$('#status').textContent=''
   try{await fn()}catch(e){$('#error').textContent=(e.message??String(e))}
 }
}
handler('#folder',async()=>{if(await destination())return persist()})
function checkSecrets(){
 const values=[r.secret,...r.headers.filter(h=>/authorization|cookie|api.key/i.test(h.key)).map(h=>h.value)]
 return !values.some(s=>s&&!s.includes('{{'))||ask('This saves plaintext credentials to collections.json. Continue?')
}
handler('#save',async()=>{
 if(!await checkSecrets())return
 const name=await ask('Request name',current.name)
 if(!name)return
 const list=await destination()
 if(!list)return
 const item={name,request:structuredClone(r)}
 list.push(item);current.source=item;current.name=name
 await persist()
})
handler('#update',async()=>{
 if(current.source&&await checkSecrets()){current.source.request=structuredClone(r);return persist()}
})
function choices(value){
 env.replaceChildren(new Option('No environment',''))
 for(const name of Object.keys(envs))env.add(new Option(name,name))
 env.value=Object.hasOwn(envs,value)?value:''
}
handler('#manage',()=>{
 $('#settings textarea').value=JSON.stringify(Object.keys(envs).length?envs:{Development:{baseUrl:'http://localhost:3000',token:''}},null,2)
 $('#problem').textContent=''
 $('#settings').showModal()
})
handler('#back',()=>$('#settings').close())
async function saveEnv(next){
 if(!ready)throw Error('Workspace unavailable')
 await api('prefs',JSON.stringify(next,null,2)+'\n')
 envs=next;choices(env.value||Object.keys(next)[0])
}
handler('#commit',async()=>{
 try{
  const next=JSON.parse($('#settings textarea').value)
  const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)
  if(!obj(next)||Object.entries(next).some(([k,v])=>!k||!obj(v)))throw Error('Use named objects')
  await saveEnv(next);$('#settings').close()
 }catch(e){$('#problem').textContent=(e.message??String(e))}
})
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
     try{await api('save',JSON.stringify(next,null,2)+'\n')}
     catch(e){
       if(environment){
         try{await saveEnv(previous);env.value=selected}
         catch{throw Error('Collection save failed. Check local.json for remaining imported variables.')}
       }
       throw e
     }
     folders=next
     drawTree()
   }
   if(environment)env.value=environment
   importer.close()
   $('#status').textContent='Imported '+(folder?.name??environment)
 }catch(e){summary.textContent='Import failed. '+(e.message??String(e))}
 finally{busy=false;controls.forEach(el=>el.disabled=false)}
}
handler('#send',async()=>{
 const t=current,copy=structuredClone(r),request=build(resolved())
 t.busy=true;$('#send').disabled=true
 const start=performance.now()
 try{
  const response=await invoke('send_request',{request})
  t.response=Math.round(performance.now()-start)+' ms\n'+response
  recent.unshift(copy);recent=recent.slice(0,50)
  $('#recent').replaceChildren()
  for(const item of recent)button($('#recent'),item.method+' '+item.url,()=>openTab('History',item))
 }catch(e){t.response=e.message??String(e)}
 finally{
  t.busy=false
  if(t===current){$('#send').disabled=false;$('pre').textContent=t.response}
 }
})
openTab('Untitled')
try{
 folders=JSON.parse(await api('load'))
 const prefs=JSON.parse(await api('local'))
 envs=Array.isArray(prefs)?{}:prefs
 choices('');drawTree();ready=true
}catch(e){$('#error').textContent='Cannot open workspace. '+(e.message??String(e))}
