import {blank,sync,rows,query,build,substituteJson} from './request.mjs'
// label: name of the active environment ('' = none selected); only used to make the error say what to fix
export function resolve(r,env,label){
 const where=label===undefined?'':label?'. Environment “'+label+'” does not define it; add it under Envs':'. No environment is selected; choose one in the top bar'
 const x=structuredClone(r)
 const lookup=name=>{
   if(!Object.hasOwn(env,name))throw Error('Missing variable '+name+where)
   return String(env[name])
 }
 const sub=s=>s.replace(/{{\s*([^{}]+?)\s*}}/g,(_,name)=>lookup(name))
 for(const k of ['url','body','key','secret']){
   if(k==='body'&&!['JSON','Raw'].includes(x.type))continue
   if(['key','secret'].includes(k)&&x.auth==='None')continue
   x[k]=k==='url'&&x.queryFromParams?query(x.url,x.params,sub):k==='body'&&x.type==='JSON'?substituteJson(x.body,lookup):sub(x[k])
 }
 for(const list of [x.headers,...(x.type==='Form'?[x.form]:x.type==='Multipart'?[x.multipart??[]]:[])])
   for(const item of list)if(item.on){item.key=sub(item.key);if(item.kind!=='file')item.value=sub(item.value)}
 return x
}
export function wire(r){
 const {method,url,headers,body}=build(r)
 if(/[\r\n\0]/.test(url))throw Error('Invalid URL')
 return [method,url,...headers.map(([k,v])=>k+':'+(v?' '+v:'')),'',body??''].join('\n')
}
export function postman(doc){
 if(doc?._postman_variable_scope==='environment'&&Array.isArray(doc.values)){
   const enabled=doc.values.filter(v=>v.enabled!==false&&!v.disabled&&v.key)
   return {environment:String(doc.name||'Imported'),variables:Object.fromEntries(enabled.map(v=>[v.key,String(v.value??'')])),warnings:enabled.length===doc.values.length?[]:['Disabled or unnamed variables omitted']}
 }
 if(!/\/v2\.1\.0\/collection\.json#?$/.test(doc?.info?.schema)||!Array.isArray(doc.item))throw Error('Choose a Postman v2.1 collection or exported environment JSON file.')
 const warnings=new Set()
 const pairs=list=>(list??[]).map(h=>({key:h.key??'',value:String(h.value??''),on:!h.disabled}))
 function walk(items,parent){
  return items.map(item=>{
   try{
   const name=String(item.name||"")||'Untitled'
   if(item.event?.length)warnings.add('Scripts skipped')
   if(item.item)return {name,items:walk(item.item,item.auth??parent)}
   const p=typeof item.request==='string'?{url:item.request}:item.request
   const r=blank()
   r.method=p.method||'GET'
   const u=p.url
   let raw=typeof u==='string'?u:u?.raw
   if(!raw&&u?.host){
     const join=(v,d)=>Array.isArray(v)?v.join(d):v
     raw=(u.protocol?u.protocol+'://':'')+join(u.host,'.')+(u.port?':'+u.port:'')+'/'+join(u.path??[],'/')
   }
   if(typeof raw!=='string'||!raw)throw Error('Missing URL')
   const params=Object.fromEntries(pairs(u.variable).filter(v=>v.on).map(v=>[v.key,v.value]))
   raw=raw.replace(/^[^?#]+/,path=>path.replace(/\/:([\w.-]+)(?=\/|$)/g,(_,key)=>{
     const value=Object.hasOwn(params,key)&&params[key]?params[key]:'{{'+key+'}}'
     return '/'+(value.includes('{{')?value:encodeURIComponent(value))
   }))
   sync(r,raw)
   if(u.query?.length){r.params=pairs(u.query);r.url=query(raw,r.params);r.queryFromParams=true}
   r.headers=typeof p.header==='string'?p.header.split(/\r?\n/).filter(Boolean).map(s=>({key:s.split(':')[0],value:s.slice(s.indexOf(':')+1).trim(),on:true})):pairs(p.header)
   const b=p.body
   if(b&&!b.disabled){
     if(b.mode==='raw'){
       r.type=b.options?.raw?.language==='json'||r.headers.some(h=>/^content-type$/i.test(h.key)&&/json/i.test(h.value))?'JSON':'Raw'
       r.body=b.raw??''
     }else if(b.mode==='urlencoded'){r.type='Form';r.form=pairs(b.urlencoded)}
     else if(b.mode==='formdata'){
       r.type='Multipart'
       r.multipart=(b.formdata??[]).map(h=>({key:String(h.key??''),value:h.type==='file'?'':String(h.value??''),on:!h.disabled,kind:h.type==='file'?'file':'text'}))
       if(r.multipart.some(h=>h.kind==='file'))warnings.add('Multipart files must be selected locally before sending')
     }
     else if(b.mode)throw Error('Unsupported body '+b.mode)
   }
   const a=p.auth??parent
   if(a&&a.type!=='noauth'){
     const v=Object.fromEntries((a[a.type]??[]).map(h=>[h.key,h.value]))
     if(a.type==='bearer')Object.assign(r,{auth:'Bearer',secret:v.token??''})
     else if(a.type==='basic')Object.assign(r,{auth:'Basic',key:v.username??'',secret:v.password??''})
     else if(a.type==='apikey')Object.assign(r,{auth:'API key',key:v.key??'',secret:v.value??'',location:v.in==='query'?'Query':'Header'})
     else throw Error('Unsupported auth '+a.type)
   }
   if(!/^[A-Za-z]+$/.test(r.method)||typeof r.body!=='string')throw Error('Invalid method or body')
   return {name,request:r}
   }catch(e){warnings.add('Skipped '+(item?.name||'unnamed request')+' — '+e.message);return null}
  }).filter(Boolean)
 }
 if(doc.event?.length)warnings.add('Scripts skipped')
 return {folder:{name:String(doc.info.name||"")||'Imported',items:walk(doc.item,doc.auth)},warnings:[...warnings],variables:Object.fromEntries(pairs(doc.variable).filter(h=>h.on).map(h=>[h.key,h.value]))}
}

export function previewPostman(text,folders,envs){
 let doc
 try{doc=JSON.parse(text.replace(/^\uFEFF/,''))}
 catch{throw Error('Invalid JSON. Choose an exported JSON file or paste the full document.')}
 const result=postman(doc)
 function unique(label,used){
   let candidate=label
   for(let i=2;used(candidate);i++)candidate=label+' ('+i+')'
   return candidate
 }
 const lines=[]
 let count=0,groups=0
 function visit(items,prefix){
   for(const item of items){
     if(item.items){groups++;visit(item.items,prefix+item.name+' / ')}
     else{
       count++
       if(lines.length<20)lines.push(item.request.method+'  '+prefix+item.name)
     }
   }
 }
 if(result.folder){
   result.folder.name=unique(result.folder.name,n=>folders.some(f=>f.name===n))
   visit(result.folder.items,'')
   if(!count)throw Error(['No supported requests.',...result.warnings].join('\n'))
   if(count>20)lines.push('… and '+(count-20)+' more')
   lines.unshift(result.folder.name+' · '+count+' requests · '+groups+' folders')
 }
 const total=Object.keys(result.variables).length
 if(result.environment||total){
   result.environment=unique(result.environment||result.folder.name,n=>Object.hasOwn(envs,n))
   lines.unshift('Environment '+result.environment+' · '+total+' variables')
 }
 result.summary=[...lines,...result.warnings].join('\n')
 return result
}

// Replaces literal occurrences of a variable's value in the request with {{key}}; returns how many were replaced.
// JSON bodies only change inside strings, so numbers and booleans keep their type.
export function applyVariable(r,key,value){
 value=String(value??'')
 if(value.length<3)return 0 // shorter values would match far too much
 const token='{{'+key+'}}';let n=0
 const swap=s=>{const parts=String(s??'').split(value);n+=parts.length-1;return parts.join(token)}
 const url=swap(r.url)
 if(url!==r.url)sync(r,url)
 for(const list of [r.headers,r.form,r.multipart])for(const item of list??[])item.value=swap(item.value)
 if(r.auth!=='None'){r.key=swap(r.key);r.secret=swap(r.secret)}
 if(r.type==='Raw')r.body=swap(r.body)
 if(r.type==='JSON'){
   const text=JSON.stringify(value).slice(1,-1) // as written inside a JSON string; resolve() escapes it again
   let out='',from=0,quoted=false,scanned=0
   for(let i=r.body.indexOf(text);i>=0;i=r.body.indexOf(text,from)){
     for(;scanned<i;scanned++){
       if(r.body[scanned]==='\\'&&quoted)scanned++
       else if(r.body[scanned]==='"')quoted=!quoted
     }
     out+=r.body.slice(from,i)+(quoted?(n++,token):text)
     from=i+text.length
   }
   r.body=out+r.body.slice(from)
 }
 return n
}
