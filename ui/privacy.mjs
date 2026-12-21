import {blank,query,rows,encode,build} from './request.mjs'

export const REDACTED = '[REDACTED]'
const sensitive = key => /authorization|cookie|password|passwd|secret|token|api[-_. ]?key|private[-_. ]?key|credential|session[-_. ]?id|signature/i.test(String(key))
const placeholder = value => /^\s*{{[^{}]+}}\s*$/.test(String(value))
export function secretValues(request, environment = {}) {
  const values = [request?.secret, ...Object.entries(environment).filter(([key])=>sensitive(key)).map(([,value])=>value)]
  for (const list of [request?.headers,request?.params,request?.form,request?.multipart]) {
    for (const row of list ?? []) if (sensitive(row.key)) {values.push(row.value);if(/^Bearer /i.test(row.value??''))values.push(row.value.slice(7))}
  }
  if(request?.type==='JSON'){
    try{JSON.parse(request.body,(key,value)=>{if(sensitive(key)&&typeof value==='string')values.push(value);return value})}catch{}
  }
  return [...new Set(values.filter(v=>typeof v==='string' && v.length >= 3 && !placeholder(v)&&v!==REDACTED).flatMap(v=>[v,encodeURIComponent(v)]))].sort((a,b)=>b.length-a.length)
}
export function redactText(value, secrets = []) {
  let text = String(value ?? '')
  for (const secret of secrets) if (secret) text=text.split(secret).join(REDACTED)
  return text
}
const redactValue = (key,value,secrets) => sensitive(key) && !placeholder(value) && value !== '' ? REDACTED : redactText(value,secrets)
export function redactUrl(url,secrets = []) {
  // Preserve unresolved templates and do not round-trip through URL (which escapes them).
  const [base,...rest] = String(url ?? '').split('?')
  const cleanBase = redactText(base.replace(/(\/\/)[^/@\s]+@/,'$1[REDACTED]@'),secrets)
  if (!rest.length) return cleanBase
  const [search,...hash] = rest.join('?').split('#')
  return cleanBase+'?'+search.split('&').map(p=>{
    const i=p.indexOf('=')
    if(i<0)return redactText(p,secrets)
    let key=p.slice(0,i),value=p.slice(i+1),decoded=key
    try{decoded=decodeURIComponent(key)}catch{}
    return redactText(key,secrets)+'='+redactValue(decoded,value,secrets)
  }).join('&')+(hash.length?'#'+redactText(hash.join('#'),secrets):'')
}
export function redactJson(text,secrets = []) {
  try {
    const original=JSON.parse(text)
    const sanitized=JSON.parse(text,(key,value)=>sensitive(key)&&!placeholder(value)?REDACTED:typeof value==='string'?redactText(value,secrets):value)
    return JSON.stringify(original)===JSON.stringify(sanitized)?text:JSON.stringify(sanitized,null,2)
  } catch { return REDACTED }
}
function cleanRows(list,secrets) {
  return (list??[]).map(row=>{
    const key=redactText(row.key,secrets),value=redactValue(row.key,row.value,secrets)
    return {key,value,on:!!row.on,...(row.segment&&key===row.key&&value===row.value&&!secrets.some(v=>row.segment.includes(v))&&{segment:row.segment})}
  })
}
// Drafts and shareable collection templates never retain response bodies, file bytes,
// raw bodies or script source. Collection templates keep raw/script source after review.
export function safeRequest(request,environment = {},{draft=false}={}) {
  const {multipart,...withoutFiles}=request
  const r = {...blank(),...structuredClone(withoutFiles)}, secrets = secretValues(request,environment)
  r.multipart=multipart??[]
  r.url = redactUrl(r.url,secrets)
  r.params = cleanRows(r.params,secrets)
  if(r.queryFromParams)r.url=query(r.url,r.params)
  r.headers = cleanRows(r.headers,secrets)
  r.form = cleanRows(r.form,secrets)
  r.multipart = (r.multipart??[]).map(row=>({...cleanRows([row],secrets)[0],kind:row.kind==='file'?'file':'text',...(row.kind==='file'&&{value:''})}))
  r.secret = !r.secret||placeholder(r.secret)?r.secret:REDACTED
  if(r.auth==='Basic')r.key=redactText(r.key,secrets)
  if(r.type==='JSON' && r.body) r.body=redactJson(r.body,secrets)
  else if(r.body)r.body=draft?'':redactText(r.body,secrets)
  if(r.testScript&&!draft)r.testScript=redactText(r.testScript,secrets)
  if(draft){delete r.testScript;r.assertions=(r.assertions??[]).map(a=>({...a,expected:a.target==='json'?'':a.expected}))}
  return r
}
export function safeResponse(response,secrets = [],environment = {}) {
  secrets=[...secrets,...Object.values(environment).filter(v=>typeof v==='string'&&v.length>=3)]
  return {...response,headers:(response.headers??[]).map(line=>{
    const i=line.indexOf(':')
    return i<0?redactText(line,secrets):line.slice(0,i+1)+' '+redactValue(line.slice(0,i),line.slice(i+1).trim(),secrets)
  }),body:redactJson(response.body,secrets)}
}

const quote = s => "'"+String(s).replaceAll("'","'\\''")+"'"
export function safeCurl(request,environment={}) {
  const wire=build(request)
  if(wire.bytes)throw Error('Multipart cURL export is not available; selected files are session-only.')
  const secrets=[...secretValues(request,environment),...Object.values(environment).filter(v=>typeof v==='string'&&v.length>=3).flatMap(v=>[v,encodeURIComponent(v)])]
  const headers=wire.headers.map(([name,value])=>[redactText(name,secrets),redactValue(name,value,secrets)])
  if(request.auth==='API key'&&request.location==='Header'){
    const header=headers.find(([name])=>name.toLowerCase()===request.key.toLowerCase())
    if(header)header[1]=REDACTED
  }
  let url=redactUrl(wire.url,secrets)
  if(request.auth==='API key'&&request.location==='Query'){
    // Includes custom API-key names that do not match the sensitive-key heuristic.
    const parsed=new URL(wire.url)
    parsed.searchParams.set(request.key,REDACTED)
    url=redactUrl(parsed.href,secrets)
  }
  const body=wire.body===null?null:request.type==='JSON'?redactJson(wire.body,secrets):request.type==='Form'?encode(cleanRows(rows(wire.body),secrets)):REDACTED
  return ['curl -g -X',quote(wire.method),quote(url),...headers.map(([k,v])=>'-H '+quote(k+': '+v)),...(body===null?[]:['--data-raw '+quote(body)])].join(' ')
}
