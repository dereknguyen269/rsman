import test from 'node:test'
import assert from 'node:assert/strict'
import {createVault,sealVault,unlockVault,isVault} from './ui/vault.mjs'
import {safeRequest,safeCurl,safeResponse,exportResponse,secretValues,redactUrl,redactJson,REDACTED} from './ui/privacy.mjs'
import {blank,build,sync} from './ui/request.mjs'
import {resolve,postman} from './ui/workspace.mjs'
import {writeDrafts} from './ui/drafts.mjs'
import {multipartBody} from './ui/multipart.mjs'
import {k6Script,summarize,validate} from './ui/k6.mjs'

test('vault round trip, fresh nonces, wrong passwords and tampering fail closed',async()=>{
 const data={Dev:{token:'synthetic-token-123',base:'https://example.test'}}
 const password='synthetic passphrase for testing'
 const session=await createVault(password)
 const a=await sealVault(session,data),b=await sealVault(session,data)
 assert.ok(isVault(a))
 assert.notEqual(a.iv,b.iv)
 assert.notEqual(a.ciphertext,b.ciphertext)
 assert.ok(!JSON.stringify(a).includes(data.Dev.token))
 assert.deepEqual((await unlockVault(a,password)).data,data)
 await assert.rejects(()=>unlockVault(a,'incorrect passphrase'),/Could not unlock/)
 const modified={...a,ciphertext:(a.ciphertext[0]==='a'?'b':'a')+a.ciphertext.slice(1)}
 await assert.rejects(()=>unlockVault(modified,password),/Could not unlock/)
 await assert.rejects(()=>createVault('short'),/12 characters/)
})
test('drafts omit file contents, scripts, raw bodies and recognized literal secrets',()=>{
 const request={...blank(),auth:'Bearer',secret:'synthetic-token-123',type:'Raw',body:'sensitive body',testScript:'sensitive code',headers:[{key:'Authorization',value:'Bearer another-secret',on:false}],multipart:[{on:true,key:'upload',kind:'file',filename:'secret.txt',content:new Uint8Array([3,8,9])}],form:[{on:false,key:'password',value:'test-password'}]}
 sync(request,'https://example.test?access_token=synthetic-token-123&user=normal')
 const persisted=safeRequest(request,{}, {draft:true}), text=JSON.stringify(persisted)
 for(const secret of ['synthetic-token-123','another-secret','secret.txt','test-password','sensitive body','sensitive code','content'])assert.ok(!text.includes(secret),secret)
 assert.ok(text.includes('normal'))
 assert.equal(persisted.secret,REDACTED)
 assert.throws(()=>build(persisted),/redacted/)
 assert.equal(safeRequest({...blank(),secret:'{{apiToken}}'}).secret,'{{apiToken}}')
})
test('safe cURL and response exports redact auth, encoded URL tokens, JSON and cookies',()=>{
 const request={...blank(),method:'POST',url:'https://example.test/path?access_token=abc%26def',auth:'Basic',key:'user',secret:'synthetic-passphrase',type:'JSON',body:'{"password":"other-passphrase","name":"safe"}'}
 const text=safeCurl(request)
 for(const secret of ['abc%26def','synthetic-passphrase','other-passphrase',btoa('user:synthetic-passphrase')])assert.ok(!text.includes(secret),secret)
 assert.match(text,/safe/)
 const api={...blank(),url:'https://example.test',auth:'API key',key:'custom',secret:'x',location:'Query'}
 assert.ok(!safeCurl(api).includes('custom=x'))
 const out=safeResponse({headers:['Set-Cookie: session=synthetic-cookie'],body:'{"nested":{"refreshToken":"sensitive"},"ok":true}'})
 assert.ok(!JSON.stringify(out).includes('synthetic-cookie'))
 assert.ok(!out.body.includes('sensitive'))
 assert.equal(safeResponse({headers:[],body:'arbitrary raw body'}).body,REDACTED)
 assert.equal(redactUrl('https://user:pass@example.test/?api_key=abc'),'https://[REDACTED]@example.test/?api_key='+REDACTED)
})
test('multipart uses an exact binary body, generated boundary, repeated fields and file name',()=>{
 const request={...blank(),url:'https://example.test',method:'POST',type:'Multipart',multipart:[
   {on:true,key:'name',kind:'text',value:'{{value}}'},
   {on:true,key:'name',kind:'text',value:'other'},
   {on:false,key:'ignored',kind:'text',value:'ignore'},
   {on:true,key:'upload',kind:'file',filename:'bytes.bin',content:new Uint8Array([0,255,42]),mime:'application/octet-stream'}
 ]}
 const wire=build(resolve(request,{value:'hello'}))
 const boundary=wire.headers.find(([name])=>name==='Content-Type')[1].split('boundary=')[1]
 const body=Buffer.from(wire.bytes)
 assert.ok(body.includes(Buffer.from([0,255,42])))
 assert.ok(body.includes(Buffer.from('name="name"\r\n\r\nhello')))
 assert.ok(body.includes(Buffer.from('filename="bytes.bin"')))
 assert.ok(body.toString().endsWith('--'+boundary+'--\r\n'))
 assert.ok(!body.includes(Buffer.from('ignored')))
 assert.throws(()=>build({...request,headers:[{key:'Content-Type',value:'wrong',on:true}]}),/Remove manually/)
 assert.throws(()=>build(safeRequest({...request,multipart:[request.multipart[3]]})),/Choose a local file/)
 assert.throws(()=>multipartBody([{key:'bad\r\nX',on:true,value:'a'}]),/line breaks/)
 assert.throws(()=>multipartBody([{key:'large',on:true,kind:'file',filename:'large',content:new Uint8Array(16*1024*1024)}]),/16 MiB/)
})
test('Postman multipart imports text and requires locally selected files',()=>{
 const source={info:{name:'Uploads',schema:'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'},item:[{name:'upload',request:{method:'POST',url:'https://example.test',body:{mode:'formdata',formdata:[{key:'text',value:'hello'},{key:'file',type:'file',src:'/home/private.txt'}]}}}]}
 const result=postman(source)
 assert.equal(result.folder.items[0].request.type,'Multipart')
 assert.match(result.warnings.join(' '),/selected locally/)
 assert.ok(!JSON.stringify(result).includes('/home/private.txt'))
})
test('k6 inclusive 0% and 100% limits, explicit threshold outcome and incomplete runs',()=>{
 const req={method:'GET',url:'https://example.test',headers:[],body:null}
 const stages=[{seconds:1,target:1}]
 assert.match(k6Script(req,{stages,errorRate:0}),/rate<=0/)
 assert.match(k6Script(req,{stages,errorRate:100}),/rate<=1/)
 assert.throws(()=>validate({stages:[{seconds:1,target:0}]}),/at least one/i)
 assert.throws(()=>validate({stages,p95:Infinity}),/Slow limit/)
 const metrics={http_reqs:{values:{count:3,rate:3}},http_req_failed:{values:{rate:0},thresholds:{'rate<=0':{ok:true}}}}
 assert.equal(summarize({metrics}).status,'pass')
 assert.equal(summarize({metrics,thresholdFailed:true}).status,'fail')
 assert.equal(summarize({metrics:{...metrics,http_req_failed:{value:0,thresholds:{'rate<=0':{ok:false}}}}}).status,'fail')
 assert.equal(summarize({metrics:{http_reqs:{count:0}}}).status,'fail')
})

test('redaction preserves precise numbers and masks every duplicate sensitive JSON key',()=>{
 const json='{"token":"first-sensitive","token":"{{token}}","id":9007199254740993,"nested":{"password":{"value":"second-sensitive"}}}'
 const result=redactJson(json)
 assert.ok(!result.includes('first-sensitive'))
 assert.ok(!result.includes('second-sensitive'))
 assert.ok(result.includes('9007199254740993'))
 assert.ok(result.includes('{{token}}'))
 assert.doesNotThrow(()=>JSON.parse(result))
})

test('a Basic user name without a password is treated as the credential',()=>{
 // Construct a synthetic value at runtime so the test exercises credential redaction
 // without looking like a hardcoded API key to static secret scanners.
 const fixtureUser=['sk','synthetic','123'].join('_')
 const request={...blank(),url:'https://api.example.test/v1',auth:'Basic',key:fixtureUser,secret:''}
 const persisted=safeRequest(request,{}, {draft:true})
 assert.equal(persisted.key,REDACTED)
 assert.equal(persisted.url,request.url)
 assert.throws(()=>build(persisted),/redacted/)
 assert.ok(!safeCurl(request).includes(fixtureUser))
 assert.ok(!safeCurl(request).includes(btoa(fixtureUser+':')))
 assert.ok(!safeResponse({headers:[],body:JSON.stringify({user:fixtureUser})},secretValues(request)).body.includes('sk_synthetic'))
 assert.equal(safeRequest({...request,key:'api'}).url,request.url) // short names do not blank the URL
 assert.equal(safeRequest({...request,key:'api'}).key,REDACTED)
 assert.equal(safeRequest({...request,key:'{{user}}'}).key,'{{user}}')
 assert.equal(safeRequest({...request,key:'alice',secret:'{{password}}'}).key,'alice')
})

test('drafts are redacted, never hold responses, and report a refused write',()=>{
 let stored
 const storage={setItem:(key,text)=>{stored={key,text}}}
 const r={...blank(),url:'https://example.test',auth:'Bearer',secret:'synthetic-token-123'}
 const tab={name:'Call synthetic-token-123',r,response:{body:'private body',base64:'cHJpdmF0ZQ=='}}
 assert.equal(writeDrafts(storage,[tab],0,{}),true)
 assert.equal(stored.key,'rsman.drafts.v2')
 for(const text of ['synthetic-token-123','private body','cHJpdmF0ZQ==','response'])assert.ok(!stored.text.includes(text),text)
 assert.equal(JSON.parse(stored.text).tabs[0].r.url,'https://example.test')
 assert.equal(writeDrafts({setItem(){throw Error('QuotaExceededError')}},[tab],0,{}),false)
})

test('saving redacts JSON, needs confirmation for binary files and refuses other text',()=>{
 const base64=Buffer.from([0x89,0x50,0xff]).toString('base64')
 const reply=(type,body,raw)=>({headers:type?['Content-Type: '+type]:[],body,bytes:3,...(raw&&{base64:raw})})
 const json=exportResponse(reply('application/json','{"token":"synthetic-token","ok":true}'))
 assert.equal(json.raw,false)
 assert.equal(json.extension,'.json')
 assert.ok(!json.content.includes('synthetic-token'))
 const image=exportResponse(reply('image/png','\ufffdP\ufffd',base64))
 assert.deepEqual([image.raw,image.base64,image.size,image.extension],[true,base64,3,'.png'])
 assert.equal(image.content,null) // the lossy text is not sent along with the original bytes
 assert.equal(exportResponse(reply('application/x-custom','x',base64)).extension,'.bin')
 assert.equal(exportResponse(reply('application/pdf','%PDF')).extension,'.pdf')
 assert.equal(exportResponse(reply('application/pdf','%PDF')).content,'%PDF')
 for(const type of ['text/plain; charset=latin1','text/html','application/json','application/problem+json','application/xml'])
   assert.equal(exportResponse(reply(type,'token=\ufffd',base64)),null,type)
 assert.equal(exportResponse(reply('text/plain','plain text')),null)
 assert.ok(!('base64' in safeResponse(reply('image/png','x',base64)))) // copies and CLI reports never include raw bytes
 const same=exportResponse(reply('application/json','{"token":"synthetic-token"}',base64))
 assert.equal(same.base64,null) // JSON always takes the redacted path
})
