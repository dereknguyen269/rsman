import {blank,query} from './request.mjs'

const methods=new Set(['get','post','put','patch','delete','head','options','trace'])
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const text=x=>typeof x==='string'?x:''
const token=name=>'{{'+String(name).replace(/[^A-Za-z0-9_.-]/g,'_').slice(0,120)+'}}'
const row=(key,value,on=true)=>({key,value,on})
const own=(o,k)=>object(o)&&Object.hasOwn(o,k)?o[k]:undefined

// Import only local references; remote refs, examples, scripts and callbacks
// are never fetched or executed. Limits keep hostile documents bounded.
export function openapi(doc, folders=[]){
  const v3=/^3\.[01](?:\.\d+)?$/.test(text(doc?.openapi)),v2=doc?.swagger==='2.0'
  if((!v3&&!v2)||!object(doc.paths))throw Error('Choose an OpenAPI 3.0/3.1 or Swagger 2.0 document.')
  const warnings=new Set(), groups=new Map();let count=0,budget=20000
  const warn=msg=>{if(warnings.size<100)warnings.add(msg)}
  function deref(value){
    const seen=new Set()
    while(object(value)&&typeof value.$ref==='string'){
      const ref=value.$ref
      if(!ref.startsWith('#/')||seen.has(ref)||seen.size>=20){warn('Remote or cyclic references skipped');return null}
      seen.add(ref)
      let pointer
      try{pointer=decodeURIComponent(ref.slice(2)).split('/').map(s=>s.replace(/~1/g,'/').replace(/~0/g,'~'))}
      catch{warn('Invalid local reference skipped');return null}
      value=pointer.reduce((o,k)=>own(o,k),doc)
      if(value===undefined){warn('Unresolved local reference skipped');return null}
    }
    return value
  }
  function sample(schema,depth=0){
    if(depth>8||--budget<0)return null
    schema=deref(schema)
    if(!object(schema))return null
    if(Array.isArray(schema.allOf))return Object.fromEntries(schema.allOf.slice(0,20).map(s=>sample(s,depth+1)).filter(object).flatMap(Object.entries))
    if(Array.isArray(schema.oneOf)||Array.isArray(schema.anyOf))return sample((schema.oneOf??schema.anyOf)[0],depth+1)
    const type=Array.isArray(schema.type)?schema.type.find(t=>t!=='null'):schema.type
    if(type==='object'||object(schema.properties)){
      const required=new Set(Array.isArray(schema.required)?schema.required:[])
      return Object.fromEntries(Object.entries(schema.properties??{}).slice(0,100).filter(([k,v])=>!v?.readOnly&&(required.has(k)||!required.size)).map(([k,v])=>[k,sample(v,depth+1)]))
    }
    if(type==='array')return [sample(schema.items,depth+1)]
    if(type==='integer'||type==='number')return 0
    if(type==='boolean')return false
    if(type==='null')return null
    return ''
  }
  function base(path,op){
    if(v2){
      const schemes=op.schemes??doc.schemes;const scheme=(Array.isArray(schemes)?schemes:[]).find(s=>s==='https'||s==='http')||'https'
      return text(doc.host)?scheme+'://'+doc.host+text(doc.basePath).replace(/\/$/,''):'{{baseUrl}}'+text(doc.basePath).replace(/\/$/,'')
    }
    const servers=op.servers??path.servers??doc.servers
    const server=Array.isArray(servers)?servers[0]:null
    if(!server?.url){warn('Set baseUrl for operations without a server');return '{{baseUrl}}'}
    if(servers.length>1)warn('First server selected; edit the URL to use another')
    const url=text(server.url).replace(/\{([^{}]+)\}/g,(_,key)=>{
      const v=own(server.variables,key)
      return typeof v?.default==='string'?v.default:token(key)
    }).replace(/\/$/,'')
    if(/^https?:\/\//i.test(url))return url
    if(url.startsWith('/')){warn('Relative server requires baseUrl');return '{{baseUrl}}'+url}
    warn('Unsupported server URL; set baseUrl');return '{{baseUrl}}'
  }
  function auth(r,op){
    const choices=op.security??doc.security
    if(!Array.isArray(choices)||!choices.length)return
    const requirements=choices[0]
    if(!object(requirements))return
    const names=Object.keys(requirements)
    if(!names.length)return
    if(names.length>1||choices.length>1)warn('Only the first supported security scheme is imported; review authentication')
    const schemes=v3?doc.components?.securitySchemes:doc.securityDefinitions
    for(const name of names){
      const scheme=deref(own(schemes,name))
      if(scheme?.type==='http'&&scheme.scheme?.toLowerCase()==='bearer'){Object.assign(r,{auth:'Bearer',secret:'{{token}}'});return}
      if(scheme?.type==='basic'||scheme?.type==='http'&&scheme.scheme?.toLowerCase()==='basic'){Object.assign(r,{auth:'Basic',key:'{{username}}',secret:'{{password}}'});return}
      if(scheme?.type==='apiKey'&&['header','query'].includes(scheme.in)&&scheme.name){Object.assign(r,{auth:'API key',key:scheme.name,secret:token(name),location:scheme.in==='query'?'Query':'Header'});return}
    }
    warn('Unsupported security scheme; configure authentication manually')
  }
  for(const [route,raw] of Object.entries(doc.paths)){
    if(!route.startsWith('/'))continue
    const path=deref(raw);if(!object(path))continue
    for(const [method,rawOp] of Object.entries(path)){
      if(!methods.has(method))continue
      if(++count>5000)throw Error('Specification exceeds 5,000 operations; split it into smaller files.')
      const op=deref(rawOp);if(!object(op))continue
      const r=blank();r.method=method.toUpperCase()
      r.url=base(path,op)+route.replace(/\{([^{}]+)\}/g,(_,key)=>token(key))
      const params=new Map()
      for(const p of [...(Array.isArray(path.parameters)?path.parameters:[]),...(Array.isArray(op.parameters)?op.parameters:[])]){
        const parameter=deref(p);if(parameter?.name)params.set(parameter.in+'\0'+parameter.name,parameter)
      }
      for(const p of params.values()){
        if(['query','header'].includes(p.in)){
          const value=token(p.name),on=p.required===true
          ;(p.in==='query'?r.params:r.headers).push(row(p.name,value,on))
        }else if(p.in==='cookie')warn('Cookie parameters require a manually configured Cookie header')
        else if(v2&&p.in==='body'){r.type='JSON';r.body=JSON.stringify(sample(p.schema),null,2)}
        else if(v2&&p.in==='formData'){
          const multipart=(op.consumes??doc.consumes??[]).includes('multipart/form-data')||p.type==='file'
          r.type=multipart?'Multipart':'Form'
          ;(multipart?r.multipart:r.form).push({...row(p.name,p.type==='file'?'':token(p.name),!!p.required),...(multipart&&{kind:p.type==='file'?'file':'text'})})
        }
      }
      if(r.params.length){r.url=query(r.url,r.params);r.queryFromParams=true}
      if(v3){
        const body=deref(op.requestBody),content=body?.content
        if(object(content)){
          const json=Object.keys(content).find(k=>k==='application/json'||k.endsWith('+json'))
          if(json){r.type='JSON';r.body=JSON.stringify(sample(content[json].schema),null,2);if(json!=='application/json')r.headers.push(row('Content-Type',json))}
          else if(content['application/x-www-form-urlencoded']||content['multipart/form-data']){
            const multi=!!content['multipart/form-data'];r.type=multi?'Multipart':'Form'
            const schema=deref(content[multi?'multipart/form-data':'application/x-www-form-urlencoded'].schema)
            const required=new Set(Array.isArray(schema?.required)?schema.required:[])
            for(const [name,rawSchema] of Object.entries(schema?.properties??{}).slice(0,100)){
              const field=deref(rawSchema),file=field?.format==='binary'
              ;(multi?r.multipart:r.form).push({...row(name,file?'':token(name),required.has(name)),...(multi&&{kind:file?'file':'text'})})
            }
          }else warn('Unsupported request body media type; configure it manually')
        }
      }
      auth(r,op)
      if(r.url.includes('{{'))warn('Define referenced variables in an environment before sending')
      if(r.type==='Multipart')warn('Select multipart files locally before sending')
      const name=text(op.summary)||text(op.operationId)||r.method+' '+route
      const group=text(op.tags?.[0])||'Endpoints'
      if(!groups.has(group))groups.set(group,[])
      groups.get(group).push({name,request:r})
    }
  }
  const items=[...groups].map(([name,items])=>({name,items}))
  const total=items.reduce((n,g)=>n+g.items.length,0)
  if(!total)throw Error('No supported OpenAPI operations found.')
  const label=text(doc.info?.title)||'OpenAPI',used=new Set(folders.map(f=>f.name))
  let name=label;for(let i=2;used.has(name);i++)name=label+' ('+i+')'
  return {folder:{name,items},variables:{},warnings:[...warnings],summary:[name+' · '+total+' requests · '+items.length+' folders',...items.flatMap(g=>g.items.map(i=>i.request.method+'  '+g.name+' / '+i.name)).slice(0,20),...(total>20?['… and '+(total-20)+' more']:[]),...warnings,'Review generated URL, parameters, bodies and authentication before sending. Examples and remote references are not imported.'].join('\n')}
}
