import assert from 'node:assert/strict'
import {blank as blankRequest,parse,build,curl,query,sync} from './ui/request.mjs'
for(const s of [
  "curl https://example.org",
  "curl 'https://example.org/?q=x&q=y' -H 'X: a' -H 'X: b' -b 'a=b' --compressed",
  "curl https://example.org --json '{\"name\":\"Sam\"}'",
  "curl https://example.org -d a=b -d a=c",
  "curl -XPUT https://example.org -u a:b:c --data-raw '@raw'",
  "curl https://example.org -H \"X: O'Brien\""
]){
  const r=parse(s)
  assert.deepEqual(build(parse(curl(r))),build(r))
}
const r=parse('curl https://example.org?a=1#top')
r.params[0].on=false
assert.equal(query(r.url,r.params),'https://example.org#top')
sync(r,'https://example.org?a=2')
assert.equal(r.params.length,2)
r.auth='API key';r.key='token';r.secret='a&b';r.location='Query'
assert.equal(build(r).url,'https://example.org/?a=2&token=a%26b')
r.auth='Bearer'
assert.equal(build(r).headers[0][1],'Bearer a&b')
for(const s of ["curl 'bad",'curl -d @file https://example.org','curl x | sh','curl -k x'])assert.throws(()=>parse(s))
import {resolve,wire,postman} from './ui/workspace.mjs'
const doc={info:{schema:'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',name:'Demo'},auth:{type:'bearer',bearer:[{key:'token',value:'{{token}}'}]},item:[{name:'nested',item:[{name:'Create',request:{method:'POST',url:{raw:'{{base}}/users',query:[{key:'user',value:'{{user}}'},{key:'omit',disabled:true}]},header:[{key:'X-User',value:'{{user}}'}],body:{mode:'raw',raw:'{"name":"{{user}}"}',options:{raw:{language:'json'}}}}}]}]}
const imported=postman(doc).folder.items[0].items[0].request
const data=wire(resolve(imported,{base:'http://localhost',user:'Test',token:'abc'}))
assert.equal(data,'POST\nhttp://localhost/users?user=Test\nX-User: Test\nAuthorization: Bearer abc\nContent-Type: application/json\n\n{"name":"Test"}')
assert.throws(()=>resolve(imported,{}))
assert.equal(imported.secret,'{{token}}')
import {previewPostman} from './ui/workspace.mjs'
import test from 'node:test'
test('environment preview hides values and preserves existing names',()=>{
 const source={name:'Dev',_postman_variable_scope:'environment',values:[{key:'token',value:'secret123'},{key:'skip',enabled:false}]}
 const plan=previewPostman('\uFEFF'+JSON.stringify(source),[],{Dev:{}})
 assert.equal(plan.environment,'Dev (2)')
 assert.deepEqual(plan.variables,{token:'secret123'})
 assert.ok(!plan.summary.includes('secret123'))
})
test('nested requests, disabled rows, path variables and unsupported requests',()=>{
 const source=structuredClone(doc)
 source.variable=[{key:'base',value:'http://localhost'}]
 const nested=source.item[0].item
 nested.push({name:'Upload',request:{url:'http://localhost',body:{mode:'formdata'}}},
 {name:'Private',request:{url:'http://localhost',auth:{type:'oauth2'}}},
 {name:'Public',request:{url:{raw:'{{base}}/items/:id/:sub?q=1',variable:[{key:'id',value:'a/b'}]},auth:{type:'noauth'}}})
 const plan=previewPostman(JSON.stringify(source),[{name:'Demo'}],{})
 assert.equal(plan.folder.name,'Demo (2)')
 assert.equal(plan.environment,'Demo (2)')
 const items=plan.folder.items[0].items
 assert.equal(items.length,2)
 assert.equal(items[0].request.params[1].on,false)
 assert.equal(items[1].request.auth,'None')
 assert.equal(items[1].request.url,'{{base}}/items/a%2Fb/{{sub}}?q=1')
 assert.match(plan.summary,/Skipped Upload/)
 assert.match(plan.summary,/Skipped Private/)
})
test('reject malformed or unsupported exports before writing',()=>{
 for(const s of ['{','null','{}',JSON.stringify({info:doc.info,item:[]})])assert.throws(()=>previewPostman(s,[],{}))
})

import {readResponse} from './ui/response.mjs'
test('response layout preserves HTTP errors and measures UTF-8 bodies',()=>{
 const parsed=readResponse('HTTP/1.1 403 Forbidden\ncontent-type: text/html\n\n<h1>Cấm</h1>\n\nDetails',416)
 assert.equal(parsed.status,'403 Forbidden')
 assert.deepEqual(parsed.headers,['content-type: text/html'])
 assert.equal(parsed.body,'<h1>Cấm</h1>\n\nDetails')
 assert.equal(parsed.bytes,Buffer.byteLength(parsed.body))
 assert.equal(parsed.elapsed,416)
})

import {collectionOptions,containsItem,replaceItem} from './ui/collections.mjs'
test('renaming and deleting a nested collection preserves unrelated request references',()=>{
 const a={name:'First',request:parse('curl https://example.org')}
 const b={name:'Second',request:parse('curl https://example.org?q=x')}
 const group={name:'Child',items:[a]}
 const parent={name:'Parent',items:[group,b]}
 const base=[parent]
 const renamed={...group,name:'Renamed'}
 const changed=replaceItem(base,group,renamed)
 assert.equal(base[0].items[0].name,'Child')
 assert.equal(changed[0].items[0],renamed)
 assert.equal(changed[0].items[1],b)
 assert.deepEqual(collectionOptions(changed).map(x=>x.label),['Parent','Parent / Renamed'])
 assert.equal(containsItem(renamed,a),true)
 assert.equal(containsItem(renamed,b),false)
 assert.deepEqual(replaceItem(changed,renamed,null)[0].items,[b])
 assert.equal(replaceItem(changed,group,null),changed)
})

import {formatJson} from './ui/response.mjs'
test('pretty JSON preserves numeric lexemes, escaped strings, and repeated keys',()=>{
 const raw=String.raw`{"id":9007199254740993,"x":1e+21,"x":-0,"text":"say \"hi\"","nested":[{},[],1.000]}`
 const formatted=formatJson(raw)
 assert.match(formatted,/"id": 9007199254740993/)
 assert.match(formatted,/"x": 1e\+21,\n  "x": -0/)
 assert.match(formatted,/1\.000/)
 assert.equal(formatJson('{"a":[],"b":{}}'),'{\n  "a": [],\n  "b": {}\n}')
 assert.deepEqual(JSON.parse(formatted),JSON.parse(raw))
 assert.throws(()=>formatJson('{"a":}'))
})
test('parameter edits keep the spelling, order and duplicates of untouched query segments',()=>{
 const r=parse("curl 'https://example.org/?flag&value=a%20b&q=%7e&q=%7E#here'")
 r.params[3].on=false
 r.params.push({key:'new',value:'a b',on:true})
 assert.equal(query(r.url,r.params),'https://example.org/?flag&value=a%20b&q=%7e&new=a+b#here')
})
test('parameter table variables are encoded, while the raw URL keeps literal substitution',()=>{
 const raw='https://example.org/?q={{search}}'
 const r=blankRequest()
 sync(r,raw)
 assert.equal(resolve(r,{search:'red & blue'}).url,'https://example.org/?q=red & blue')
 r.queryFromParams=true
 r.params.push({key:'{{key}}',value:'a + {{value}}',on:true})
 const url=new URL(build(resolve(r,{search:'red & blue',key:'a=b',value:'#é + %'})).url)
 assert.deepEqual([...url.searchParams],[['q','red & blue'],['a=b','a + #é + %']])
})
test('query API-key auth preserves unrelated query spelling',()=>{
 const r=parse("curl 'https://example.org/?flag&value=a%20b&key=old&q=%7e#here'")
 Object.assign(r,{auth:'API key',location:'Query',key:'key',secret:'test & ok'})
 assert.equal(build(r).url,'https://example.org/?flag&value=a%20b&q=%7e&key=test+%26+ok#here')
})
test('cURL import distinguishes inline cookies from files',()=>{
 assert.throws(()=>parse('curl -b cookies.txt https://example.org'),/cookie files are unsupported/)
 assert.throws(()=>parse('curl --cookie=cookies.txt https://example.org'),/cookie files are unsupported/)
 assert.deepEqual(build(parse("curl --cookie 'a=b; c=d' https://example.org")).headers,[['Cookie','a=b; c=d']])
})

import {duplicateItem,moveItem} from './ui/collections.mjs'
import {toEnvironmentMap,variableToken} from './ui/environment-editor.mjs'
test('moving items keeps request identity and prevents collection cycles',()=>{
 const request={name:'API',request:blankRequest()}
 const nested={name:'Nested',items:[request]}
 const parent={name:'Parent',items:[nested]}
 const root=[parent]
 assert.throws(()=>moveItem(root,parent,nested),/outside/)
 assert.throws(()=>moveItem(root,parent,parent),/outside/)
 assert.equal(moveItem(root,request,nested),root)
 const moved=moveItem(root,request,parent)
 assert.equal(moved[0].items[1],request)
 assert.deepEqual(moved[0].items[0].items,[])
 assert.deepEqual(root[0].items[0].items,[request])
 const restored=moveItem(moved,request,null)
 assert.equal(restored[1],request)
})
test('duplicating a collection deep copies requests and avoids name collisions',()=>{
 const item={name:'Demo',items:[{name:'Request',request:blankRequest()}]}
 const parent={name:'Parent',items:[item,{name:'Demo copy',items:[]}]}
 const next=duplicateItem([parent],item)
 assert.equal(next[0].items[0],item)
 assert.equal(next[0].items[1].name,'Demo copy 2')
 assert.notEqual(next[0].items[1].items[0].request,item.items[0].request)
})
test('environment editing preserves values and rejects duplicates',()=>{
 const draft=[{name:' Stage ',rows:[{key:' port ',value:3200},{key:'empty',value:''},{key:'__proto__',value:'literal'}]}]
 const saved=toEnvironmentMap(draft)
 assert.equal(saved.Stage.port,3200)
 assert.equal(saved.Stage.empty,'')
 assert.equal(saved.Stage.__proto__,'literal')
 assert.throws(()=>toEnvironmentMap([...draft,{name:'Stage',rows:[]}]),/unique/)
 assert.throws(()=>toEnvironmentMap([{name:'Stage',rows:[...draft[0].rows,{key:'port',value:'other'}]}]),/Duplicate variable/)
})
test('variable picker inserts a template and handles quoted JSON strings',()=>{
 assert.equal(variableToken('baseUrl','/users',0),'{{baseUrl}}')
 assert.equal(variableToken('token','{"token":}',9,true),'"{{token}}"')
 assert.equal(variableToken('token','{"token":""}',10,true),'{{token}}')
})
