import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {gzipSync} from 'node:zlib'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {blank} from './ui/request.mjs'
import {junit, USER_AGENT} from './cli/rsman.mjs'
import {evaluate} from './ui/checks.mjs'
import {ChainVariables} from './ui/chain.mjs'

const invoke = promisify(execFile)

test('collection CLI chains values across requests and reports JUnit',async t=>{
 const workspace = await mkdtemp(join(tmpdir(),'rsman-cli-'))
 t.after(()=>rm(workspace,{recursive:true,force:true}))
 await mkdir(join(workspace,'.pmlite'))
 const server=createServer((req,res)=>{
   res.setHeader('Content-Type','application/json')
   if(req.url==='/first'){
     res.setHeader('Content-Encoding','gzip')
     res.setHeader('X-Session','test-session')
     res.end(gzipSync('{"data":{"id":"a&b"}}'));return
   }
   if(req.url==='/next?id=a%26b' && req.headers.authorization==='Bearer test-session'){
     res.statusCode=201;res.end('{"ok":true}');return
   }
   res.statusCode=404
   res.end('{}')
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>server.close())
 const baseUrl='http://127.0.0.1:'+server.address().port
 const create={...blank(),url:'{{base}}/first',
   assertions:[{target:'status',operator:'equals',expected:'200'},{target:'json',operator:'exists',path:'/data/id'}],
   captures:[{source:'json',name:'id',path:'/data/id'},{source:'header',name:'token',path:'X-Session'}]}
 const next={...blank(),url:'{{base}}/next?id={{id}}',queryFromParams:true,
   params:[{key:'id',value:'{{id}}',on:true}],auth:'Bearer',secret:'{{token}}',
   assertions:[{target:'status',operator:'equals',expected:'201'},{target:'time',operator:'lessThan',expected:'5000'}],
   testScript:'test("JSON & result", response.json.ok === true)'}
 await writeFile(join(workspace,'.pmlite','collections.json'),JSON.stringify([
   {name:'API',items:[{name:'First',request:create},{name:'Next',request:next}]},
   {name:'Other',items:[{name:'Broken',request:{...blank(),url:'{{base}}/bad'}}]}
 ]))
 await writeFile(join(workspace,'.pmlite','local.json'),JSON.stringify({Local:{base:'http://127.0.0.1:1'}}))
 const overrides=join(workspace,'env.json'), report=join(workspace,'junit.xml')
 await writeFile(overrides,JSON.stringify({base:baseUrl}))
 const args=['cli/rsman.mjs','--workspace',workspace,'--env','Local','--env-file',overrides,'--junit',report]
 let result=await invoke(process.execPath,[...args,'--collection','API','--allow-scripts'])
 assert.match(result.stdout,/PASS API \/ Next/)
 let xml=await readFile(report,'utf8')
 assert.match(xml,/tests="7" failures="0" skipped="0"/)
 assert.match(xml,/JSON &amp; result/)
 assert.ok(!xml.includes('test-session'))
 result=await invoke(process.execPath,[...args,'--collection','API'])
 assert.match(result.stdout,/SKIP JavaScript/)
 xml=await readFile(report,'utf8')
 assert.match(xml,/skipped="1"/)
 result=await invoke(process.execPath,[...args,'--collection','API','--json','--include-body'])
 let json=JSON.parse(result.stdout)
 assert.equal(json.ok,true)
 assert.equal(json.runs[1].status,'201 Created')
 assert.equal(json.runs[1].body,'{"ok":true}')
 json=JSON.parse((await invoke(process.execPath,[...args,'--curl',"curl '"+baseUrl+"/next?id=a%26b' -H 'Authorization: Bearer test-session'",'--json'])).stdout)
 assert.equal(json.runs[0].status,'201 Created')
 json=JSON.parse((await invoke(process.execPath,[...args,'--list','--json'])).stdout)
 assert.deepEqual(json.map(r=>r.path),['API / First','API / Next','Other / Broken'])
 await assert.rejects(invoke(process.execPath,[...args,'--curl','wget x','--json']),e=>e.code===2&&JSON.parse(e.stdout).ok===false)
 await assert.rejects(invoke(process.execPath,[...args,'--collection','Other']),{code:1})
 assert.match(await readFile(report,'utf8'),/failures="1"/)
})

test('capture results are atomic and failed assertions skip captures',async()=>{
 const response={status:'200 OK',elapsed:12,headers:['X-Test: synthetic'],body:'{"nested":{"a/b":42}}'}
 let result=await evaluate({captures:[{source:'json',name:'item',path:'/nested/a~1b'},{source:'header',name:'id',path:'x-test'}]},response)
 assert.equal(result.values.item,'42')
 assert.equal(result.values.id,'synthetic')
 result=await evaluate({assertions:[{target:'time',operator:'atMost',expected:'10'}],captures:[{source:'header',name:'id',path:'X-Test'}]},response)
 assert.deepEqual(result.results.map(r=>r.state),['fail','skip'])
 assert.deepEqual(result.values,{})
 result=await evaluate({captures:[{source:'header',name:'id',path:'X-Test'},{source:'json',name:'missing',path:'/absent'}]},response)
 assert.deepEqual(result.values,{})
})

test('captured variables are scoped and superseded by newer sends',()=>{
 const chain=new ChainVariables()
 const first=chain.begin('staging',['id'])
 const second=chain.begin('staging',['id'])
 first({id:'stale'})
 assert.equal(chain.values('staging',{id:'fallback'}).id,undefined)
 second({id:'new'})
 assert.equal(chain.values('staging',{}).id,'new')
 assert.equal(chain.values('prod',{}).id,undefined)
 chain.clear('staging')
 second({id:'late'})
 assert.equal(chain.values('staging',{}).id,undefined)
})

test('JUnit escapes names and omits invalid XML characters',()=>{
 assert.match(junit([{path:['A&B'],elapsed:100,results:[{name:'<x>',state:'fail',detail:'invalid\u0000'}]}]),
  /classname="A&amp;B" name="&lt;x&gt;"><failure message="invalid"/)
})

test('CLI sends User-Agent and Accept defaults unless overridden',async t=>{
 const seen=[]
 const server=createServer((req,res)=>{seen.push(req.headers);res.end('{}')})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>server.close())
 const baseUrl='http://127.0.0.1:'+server.address().port
 const {version}=JSON.parse(await readFile(new URL('./package.json',import.meta.url),'utf8'))
 assert.equal(USER_AGENT,'rsman/'+version)
 await invoke(process.execPath,['cli/rsman.mjs','--curl',"curl '"+baseUrl+"/default'",'--json'])
 assert.equal(seen[0]['user-agent'],USER_AGENT)
 assert.equal(seen[0].accept,'*/*')
 await invoke(process.execPath,['cli/rsman.mjs','--curl',"curl '"+baseUrl+"/custom' -H 'User-Agent: custom-agent' -H 'Accept: application/json'",'--json'])
 assert.equal(seen[1]['user-agent'],'custom-agent')
 assert.equal(seen[1].accept,'application/json')
})

test('large JSON IDs are captured without rounding',async()=>{
 const response={status:'200 OK',elapsed:12,headers:[],body:'{"id":9007199254740993}'}
 const assertion={target:'json',operator:'equals',expected:'9007199254740993',path:'/id'}
 const capture={name:'id',source:'json',path:'/id'}
 const result=await evaluate({assertions:[assertion],captures:[capture]},response)
 assert.equal(result.values.id,'9007199254740993')
 const wrong=await evaluate({assertions:[{...assertion,expected:'9007199254740992'}]},response)
 assert.equal(wrong.results[0].state,'fail')
})

test('CLI unlocks encrypted environment and sends multipart text to loopback',async t=>{
 const {createVault,sealVault}=await import('./ui/vault.mjs')
 const workspace=await mkdtemp(join(tmpdir(),'rsman-vault-'))
 t.after(()=>rm(workspace,{recursive:true,force:true}))
 await mkdir(join(workspace,'.pmlite'))
 let received
 const server=createServer(async(req,res)=>{
   const chunks=[];for await(const chunk of req)chunks.push(chunk)
   received={headers:req.headers,body:Buffer.concat(chunks).toString()}
   res.setHeader('Content-Type','application/json')
   res.end(JSON.stringify({token:'synthetic-cli-token',ok:true}))
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>server.close())
 const password='synthetic CLI vault password', session=await createVault(password)
 const sealed=await sealVault(session,{Dev:{base:'http://127.0.0.1:'+server.address().port,token:'synthetic-cli-token'}})
 await writeFile(join(workspace,'.pmlite','local.json'),JSON.stringify(sealed))
 await writeFile(join(workspace,'.pmlite','collections.json'),JSON.stringify([{name:'Upload',request:{...blank(),url:'{{base}}',method:'POST',type:'Multipart',auth:'Bearer',secret:'{{token}}',multipart:[{key:'text',value:'hello',on:true,kind:'text'}]}}]))
 const args=['cli/rsman.mjs','--workspace',workspace,'--env','Dev','--json','--include-body']
 await assert.rejects(invoke(process.execPath,args,{env:{...process.env,RSMAN_VAULT_PASSWORD:'wrong'}}),{code:2})
 const result=await invoke(process.execPath,args,{env:{...process.env,RSMAN_VAULT_PASSWORD:password}})
 assert.equal(JSON.parse(result.stdout).ok,true)
 assert.ok(!result.stdout.includes('synthetic-cli-token'))
 assert.equal(received.headers['content-length'],String(Buffer.byteLength(received.body)))
 assert.match(received.headers['content-type'],/^multipart\/form-data; boundary=/)
 assert.match(received.body,/name="text"\r\n\r\nhello/)
 assert.equal(received.headers.authorization,'Bearer synthetic-cli-token')
})

test('CLI handles bodyless requests and compressed responses without a body',async t=>{
 const seen=[]
 const server=createServer((req,res)=>{
   seen.push(req.headers)
   res.setHeader('Content-Encoding','gzip')
   if(req.url==='/304')res.statusCode=304
   if(req.url==='/zero')res.setHeader('Content-Length','0')
   res.end()
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>server.close())
 const send=async(method,path)=>JSON.parse((await invoke(process.execPath,['cli/rsman.mjs','--json','--curl','curl -X '+method+' http://127.0.0.1:'+server.address().port+path])).stdout)
 assert.equal((await send('HEAD','/')).ok,true)
 assert.equal((await send('GET','/304')).ok,true)
 assert.equal((await send('POST','/zero')).ok,true)
 assert.equal(seen[2]['content-length'],'0')
 assert.equal(seen[2]['transfer-encoding'],undefined)
})
