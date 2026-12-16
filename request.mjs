export const rows = s => Array.from(new URLSearchParams(s), ([key,value])=>({key,value,on:true}))
export const enabled = list => list.filter(r=>r.on && r.key)
export const encode = list => new URLSearchParams(enabled(list).map(r=>[r.key,r.value])).toString().replace(/%7B%7B([A-Za-z0-9_.-]+)%7D%7D/gi,'{{$1}}')
export function sync(r,url){
  r.url=url
  r.params=[...rows(url.split('#')[0].replace(/^[^?]*(?:\?|$)/,'')),...r.params.filter(p=>!p.on)]
}
export function query(url,params){
  const [base,...hash]=url.split('#'), s=encode(params)
  return base.split('?')[0]+(s?'?'+s:'')+(hash.length?'#'+hash.join('#'):'')
}
export function blank(){
  return {method:'GET',url:'',headers:[],params:[],type:'None',body:'',form:[],auth:'None',key:'',secret:'',location:'Header'}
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
    if(['--compressed','--globoff','-g','-s','--silent'].includes(f))continue
    if(/^-[HXubd]./.test(f)){a.unshift(f.slice(2));f=f.slice(0,2)}
    if(f.startsWith('--')&&f.includes('=')){a.unshift(f.slice(f.indexOf('=')+1));f=f.split('=')[0]}
    const take=()=>{if(!a.length)throw Error('Missing value for '+f);return a.shift()}
    if(['-X','--request'].includes(f))method=take()
    else if(['-H','--header','-b','--cookie'].includes(f)){
      const h=(['-b','--cookie'].includes(f)?'Cookie: ':'')+take(),i=h.indexOf(':')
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
    r.form=rows(r.body)
    if(r.type==='Form'&&encode(r.form)!==r.body){
      r.type='Raw'
      if(!ct)r.headers.push({key:'Content-Type',value:'application/x-www-form-urlencoded',on:true})
    }
  }
  return r
}
export function build(r){
  let url=r.url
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
  if(r.auth!=='None'&&!r.secret)throw Error('Missing credential')
  if(r.auth==='Bearer')add('Authorization','Bearer '+r.secret)
  if(r.auth==='Basic')add('Authorization','Basic '+btoa(String.fromCharCode(...new TextEncoder().encode(r.key+':'+r.secret))))
  if(r.auth==='API key'){
    if(!r.key)throw Error('Missing API key name')
    if(r.location==='Header')add(r.key,r.secret)
    else {
      const u=new URL(url)
      u.searchParams.set(r.key,r.secret)
      url=u.href
    }
  }
  const body=r.type==='None'?null:r.type==='Form'?encode(r.form):r.body
  if(r.type==='JSON')JSON.parse(body)
  if(body!==null)add('Content-Type',({'JSON':'application/json',Form:'application/x-www-form-urlencoded',Raw:'text/plain'})[r.type],true)
  for(const [k,v] of headers)new Headers([[k,v]])
  return {method:r.method,url,headers,body}
}
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
export function curl(r){
  const {method,url,headers,body}=build(r)
  return ['curl -g -X',quote(method),quote(url),...headers.map(([k,v])=>'-H '+quote(k+': '+v)),...(body===null?[]:['--data-raw '+quote(body)])].join(' ')
}
