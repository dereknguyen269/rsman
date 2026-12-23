import {multipartBody} from './multipart.mjs'
export const rows = s => Array.from(new URLSearchParams(s), ([key,value])=>({key,value,on:true}))
export const enabled = list => list.filter(r=>r.on && r.key)
export const encode = list => new URLSearchParams(enabled(list).map(r=>[r.key,r.value])).toString()

function urlParts(url){
  const hashIndex=url.indexOf('#')
  const beforeHash=hashIndex<0?url:url.slice(0,hashIndex)
  const searchIndex=beforeHash.indexOf('?')
  return {
    base:searchIndex<0?beforeHash:beforeHash.slice(0,searchIndex),
    search:searchIndex<0?'':beforeHash.slice(searchIndex+1),
    hash:hashIndex<0?'':url.slice(hashIndex)
  }
}

function queryRows(url){
  return urlParts(url).search.split('&').filter(Boolean).map(segment=>({
    ...rows('?'+segment)[0], segment
  }))
}

export function sync(r,url){
  r.url=url
  r.queryFromParams=false
  r.params=[...queryRows(url),...r.params.filter(p=>!p.on)]
}

function encodePart(part){
  return new URLSearchParams([['',part]]).toString().slice(1)
}

function queryPart(part, resolveVariable){
  return part.split(/({{\s*[^{}]+?\s*}})/g).map((piece,index)=>index%2
    ? resolveVariable?encodePart(resolveVariable(piece)):piece
    : encodePart(piece)).join('')
}

export function query(url,params,resolveVariable){
  const {base,hash}=urlParts(url)
  const search=params.filter(p=>p.on&&(p.key||p.segment)).flatMap(row=>{
    if(row.segment){
      const original=rows('?'+row.segment)[0]
      if(original.key===row.key&&original.value===row.value){
        return [resolveVariable?row.segment.replace(/{{\s*[^{}]+?\s*}}/g,value=>encodePart(resolveVariable(value))):row.segment]
      }
    }
    if(!row.key)return []
    return [queryPart(row.key,resolveVariable)+'='+queryPart(row.value,resolveVariable)]
  }).join('&')
  const resolve=resolveVariable??(value=>value)
  return resolve(base)+(search?'?'+search:'')+resolve(hash)
}

export function blank(){
  return {method:'GET',url:'',headers:[],params:[],type:'None',body:'',form:[],multipart:[],auth:'None',key:'',secret:'',location:'Header'}
}
function tokens(s){
  const out=[]
  let word='',q='',started=false
  function flush(){if(started)out.push(word);started=false;word=''}
  for(let i=0;i<s.length;i++){
    const c=s[i]
    if(c==='\\' && q!=="'"){
      const n=s[++i]
      if(!n)throw Error('Incomplete escape')
      if(n==='\n')continue
      word+=q && !'\\$"`'.includes(n)?'\\'+n:n
    }else if(q){
      if(q===c)q=''
      else word+=c
    }else if(/\s/.test(c)){flush();continue}
    else if(c==="'"||c==='"')q=c
    else if('|;&<>`'.includes(c)||c==='$')throw Error('Quote literal values. Shell expressions are unsupported.')
    else word+=c
    started=true
  }
  if(q)throw Error('Unclosed quote')
  flush()
  return out
}
export function parse(s){
  const a=tokens(s.trim().replace(/\r\n/g,'\n')),r=blank(),data=[]
  if(a.shift()!=='curl')throw Error('Expected curl (Bash format)')
  let method,json=false
  while(a.length){
    let f=a.shift()
    if(['--compressed','--globoff','-g','-s','--silent','-L','--location'].includes(f))continue
    if(/^-[HXubd]./.test(f)){a.unshift(f.slice(2));f=f.slice(0,2)}
    if(f.startsWith('--')&&f.includes('=')){a.unshift(f.slice(f.indexOf('=')+1));f=f.split('=')[0]}
    const take=()=>{if(!a.length)throw Error('Missing value for '+f);return a.shift()}
    if(['-X','--request'].includes(f))method=take()
    else if(['-H','--header','-b','--cookie'].includes(f)){
      const isCookie=['-b','--cookie'].includes(f)
      const value=take()
      if(isCookie&&!value.includes('='))throw Error('cURL cookie files are unsupported. Supply an inline name=value cookie.')
      const h=(isCookie?'Cookie: ':'')+value,i=h.indexOf(':')
      if(i<1)throw Error('Expected Name: value')
      r.headers.push({key:h.slice(0,i),value:h.slice(i+1).trimStart(),on:true})
    }else if(['-u','--user'].includes(f)){
      const v=take(),i=v.indexOf(':')
      if(i<0)throw Error('Expected username:password')
      Object.assign(r,{auth:'Basic',key:v.slice(0,i),secret:v.slice(i+1)})
    }else if(['-d','--data','--data-binary','--data-raw','--json'].includes(f)){
      const v=take()
      if(v.startsWith('@')&&f!=='--data-raw')throw Error('File input unsupported')
      data.push(v);json||=f==='--json'
    }else{
      if(f.startsWith('-')&&f!=='--url')throw Error('Unsupported option '+f)
      if(r.url)throw Error('Only one URL is supported')
      sync(r,f==='--url'?take():f)
    }
  }
  if(!r.url)throw Error('Missing URL')
  r.method=method??(data.length?'POST':'GET')
  if(json&&!r.headers.some(h=>/^accept$/i.test(h.key)))r.headers.push({key:'Accept',value:'application/json',on:true})
  if(data.length){
    r.body=data.join('&')
    const ct=r.headers.find(h=>/^content-type$/i.test(h.key))?.value
    r.type=/json/i.test(ct??'')||(!ct&&json)?'JSON':(!ct||/urlencoded/i.test(ct))?'Form':'Raw'
    if(r.type==='Form')r.form=rows(r.body)
    if(r.type==='Form'&&encode(r.form)!==r.body){
      r.type='Raw'
      r.form=[]
      if(!ct)r.headers.push({key:'Content-Type',value:'application/x-www-form-urlencoded',on:true})
    }
  }
  return r
}
export function build(r){
  let url=r.url
  if([r.url,...(r.auth==='None'?[]:[r.key,r.secret]),['JSON','Raw'].includes(r.type)?r.body:'',...[r.headers,r.params,...(r.type==='Form'?[r.form]:r.type==='Multipart'?[r.multipart]:[])].flatMap(list=>(list??[]).filter(row=>row.on).flatMap(row=>[row.key,row.value]))].some(value=>String(value??'').includes('[REDACTED]')))throw Error('Replace redacted fields with environment variables or new values before sending.')
  const headers=enabled(r.headers).map(({key,value})=>[key,value])
  function add(k,v,optional=false){
    if(headers.some(([name])=>name.toLowerCase()===k.toLowerCase())){
      if(optional)return
      throw Error('Duplicate auth header '+k)
    }
    headers.push([k,v])
  }
  if(!/^https?:\/\//i.test(url)||!new URL(url).hostname)throw Error('Enter an HTTP(S) URL')
  if(!/^[A-Za-z]+$/.test(r.method))throw Error('Invalid method')
  if(r.auth!=='None'&&!r.secret&&!(r.auth==='Basic'&&r.key))throw Error('Missing credential')
  if(r.auth==='Bearer')add('Authorization','Bearer '+r.secret)
  if(r.auth==='Basic')add('Authorization','Basic '+btoa(String.fromCharCode(...new TextEncoder().encode(r.key+':'+r.secret))))
  if(r.auth==='API key'){
    if(!r.key)throw Error('Missing API key name')
    if(r.location==='Header')add(r.key,r.secret)
    else {
      const params=queryRows(url).filter(item=>item.key!==r.key)
      const parts=urlParts(url)
      const existing=params.map(item=>item.segment)
      existing.push(encodePart(r.key)+'='+encodePart(r.secret))
      url=new URL(parts.base+'?'+existing.join('&')+parts.hash).href
    }
  }
  if(r.type==='Multipart'){
    if(headers.some(([name])=>/^(content-type|content-length|transfer-encoding)$/i.test(name)))throw Error('Remove manually configured Content-Type, Content-Length or Transfer-Encoding for multipart.')
    const {bytes,contentType}=multipartBody(r.multipart)
    add('Content-Type',contentType)
    return {method:r.method,url,headers,body:null,bytes}
  }
  const body=r.type==='None'?null:r.type==='Form'?encode(r.form):r.body
  if(r.type==='JSON')JSON.parse(body)
  if(body!==null)add('Content-Type',({'JSON':'application/json',Form:'application/x-www-form-urlencoded',Raw:'text/plain'})[r.type],true)
  for(const [k,v] of headers)new Headers([[k,v]])
  return {method:r.method,url,headers,body}
}
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
export function curl(r){
  const {method,url,headers,body,bytes}=build(r)
  if(bytes)throw Error('Multipart cURL export requires reselecting files in another client.')
  return ['curl -g -X',quote(method),quote(url),...headers.map(([k,v])=>'-H '+quote(k+': '+v)),...(body===null?[]:['--data-raw '+quote(body)])].join(' ')
}
// Replace {{variables}} in a JSON body. Inside a string the value is escaped, so it stays that string's
// text and cannot break the JSON or add fields; outside a string it is inserted as JSON.
// lookup(name, inString) returns the value.
export function substituteJson(body,lookup){
  const variable=/{{\s*([^{}]+?)\s*}}/y
  let out='',inString=false
  for(let i=0;i<body.length;){
    variable.lastIndex=i
    const match=body.startsWith('{{',i)?variable.exec(body):null
    if(match){
      const value=String(lookup(match[1],inString))
      out+=inString?JSON.stringify(value).slice(1,-1):value
      i=variable.lastIndex
      continue
    }
    if(inString&&body[i]==='\\'){out+=body.slice(i,i+2);i+=2;continue}
    if(body[i]==='"')inString=!inString
    out+=body[i++]
  }
  return out
}
// For validating while typing: unknown variables never make otherwise-valid JSON fail.
export function substitutedJsonText(body,values){
  return substituteJson(body,(name,inString)=>Object.hasOwn(values,name)?values[name]:inString?'x':null)
}
