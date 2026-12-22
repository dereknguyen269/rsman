import assert from 'node:assert/strict'
import {blank as blankRequest,parse,build,curl,query,sync,substitutedJsonText} from './ui/request.mjs'
import {ChainVariables} from './ui/chain.mjs'
import {formatDuration,formatSize} from './ui/response.mjs'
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
 assert.equal(items.length,3)
 assert.equal(items[0].request.params[1].on,false)
 assert.equal(items[1].request.type,'Multipart')
 assert.equal(items[2].request.auth,'None')
 assert.equal(items[2].request.url,'{{base}}/items/a%2Fb/{{sub}}?q=1')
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
import {flaggedItems,sortItems,withFlag} from './ui/collections.mjs'
test('pinned items sort first and flagged items are found with their path',()=>{
 const both={name:'Both',pinned:true,favorite:true,request:blankRequest()}
 const fav={name:'Fav',favorite:true,items:[]}
 const plain={name:'Plain',request:blankRequest()}
 const inner={name:'Inner',pinned:true,request:blankRequest()}
 const root=[plain,fav,both,{name:'Parent',items:[inner]}]
 assert.deepEqual(sortItems(root).map(i=>i.name),['Both','Fav','Plain','Parent'])
 assert.deepEqual(root.map(i=>i.name),['Plain','Fav','Both','Parent']) // stored order is untouched
 assert.deepEqual(flaggedItems(root,'pinned').map(f=>f.label),['Both','Parent / Inner'])
 assert.deepEqual(flaggedItems(root,'favorite').map(f=>f.label),['Fav','Both'])
 assert.equal(withFlag(plain,'pinned',true).pinned,true)
 assert.equal(withFlag(both,'pinned',false).pinned,undefined)
 assert.equal('pinned' in withFlag(both,'pinned',false),false) // cleared means absent, not false
 assert.equal(both.pinned,true) // original untouched
})
test('duplicating strips pinned and favorite flags from the copy',()=>{
 const item={name:'Demo',pinned:true,favorite:true,items:[{name:'Request',favorite:true,request:blankRequest()}]}
 const next=duplicateItem([item],item)
 assert.equal(next[1].name,'Demo copy')
 assert.equal(next[1].pinned,undefined)
 assert.equal(next[1].favorite,undefined)
 assert.equal(next[1].items[0].favorite,undefined)
 assert.equal(item.pinned,true)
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
test('environment map skips fully blank rows',()=>{
 assert.deepEqual(toEnvironmentMap([{name:'Stage',rows:[{key:'',value:''},{key:'  ',value:'  '},{key:'port',value:'3200'}]}]),{Stage:{port:'3200'}})
 assert.throws(()=>toEnvironmentMap([{name:'Stage',rows:[{key:'',value:'orphan'}]}]),/variable name/)
})
test('captured keys only includes captures with values',()=>{
 const chains=new ChainVariables()
 const save=chains.begin('Staging',['token','pending'])
 assert.deepEqual([...chains.capturedKeys('Staging')],[])
 save({token:'abc'})
 assert.deepEqual([...chains.capturedKeys('Staging')],['token'])
 chains.clear('Staging')
 assert.deepEqual([...chains.capturedKeys('Staging')],[])
})
test('duration and size formatting',()=>{
 assert.equal(formatDuration(0),'0 ms')
 assert.equal(formatDuration(999),'999 ms')
 assert.equal(formatDuration(1000),'1.0 s')
 assert.equal(formatDuration(1530),'1.5 s')
 assert.equal(formatSize(512),'512 B')
 assert.equal(formatSize(2048),'2.0 KB')
 assert.equal(formatSize(2*1024*1024),'2.0 MB')
})
test('substituted JSON text keeps variables parseable',()=>{
 const values={token:'a"b',count:'3',name:'Ada'}
 assert.deepEqual(JSON.parse(substitutedJsonText('{"token":"{{token}}","count":{{count}},"who":"{{name}}"}',values)),{token:'a"b',count:3,who:'Ada'})
 assert.deepEqual(JSON.parse(substitutedJsonText('{"x":"{{missing}}","y":{{missing}}}',values)),{x:'x',y:null})
 assert.throws(()=>JSON.parse(substitutedJsonText('{"x":}',values)))
 assert.equal(substitutedJsonText('{"x":"{{unclosed"}',values),'{"x":"{{unclosed"}')
})

test('diffRows aligns changed, added and removed lines', async () => {
  const {diffRows} = await import('./ui/diff.mjs')
  assert.deepEqual(diffRows(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd', 'e']).map(row => row.type), ['same', 'chg', 'same', 'same', 'add'])
  assert.deepEqual(diffRows(['a', 'b'], ['a']).map(row => row.type), ['same', 'del'])
  assert.equal(diffRows(['a'], ['a']).length, 1)
})

test('diffRows pairs unrelated bodies side by side', async () => {
  const {diffRows} = await import('./ui/diff.mjs')
  const a = ['{', '"id": "aaaa1",', '"x": "left one",', '"y": "left two",', '}']
  const b = ['{', '"id": "bbbb2",', '"q": "right one",', '"r": "right two",', '"s": "right three",', '}']
  const rows = diffRows(a, b)
  assert.deepEqual(rows.map(row => row.type), ['same', 'chg', 'chg', 'chg', 'add', 'same'])
})

test('diffRows pairs a changed value with its key and ignores trailing commas', async () => {
  const {diffRows} = await import('./ui/diff.mjs')
  const rows = diffRows(['{', '"a": 1,', '"b": 2', '}'], ['{', '"a": 1', '"b": 3,', '"c": 4', '}'])
  assert.deepEqual(rows.map(row => row.type), ['same', 'same', 'chg', 'add', 'same'])
})

test('k6Script embeds the request and scenario, and validates limits', async () => {
  const {k6Script, TEMPLATES} = await import('./ui/k6.mjs')
  const req = {method: 'POST', url: "https://a.test/x?q='1'", headers: [['X-A', '"b"']], body: '{"a":1}'}
  const script = k6Script(req, {stages: [{seconds: 5, target: 3}], p95: 500, errorRate: 2})
  assert.match(script, /"stages":\[\{"duration":"5s","target":3\}\]/)
  assert.match(script, /"p\(95\)<500"/)
  assert.match(script, /"rate<=0\.02"/)
  assert.ok(script.includes(`const R=[{"method":"POST","url":"https://a.test/x?q='1'","body":"{\\"a\\":1}","headers":{"X-A":"\\"b\\""}}]`))
  for (const t of Object.values(TEMPLATES)) k6Script(req, t)
  assert.throws(() => k6Script(req, {stages: []}))
  assert.throws(() => k6Script(req, {stages: [{seconds: 0, target: 1}]}))
  assert.throws(() => k6Script(req, {stages: [{seconds: 1, target: 5000}]}))
})

test('k6Script runs several requests as parallel scenarios and summarize splits them', async () => {
  const {k6Script, summarize} = await import('./ui/k6.mjs')
  const a = {method: 'GET', url: 'https://a.test/a', headers: [], body: null}, b = {method: 'POST', url: 'https://a.test/b', headers: [['X', '1']], body: '{}'}
  const script = k6Script([a, b], {stages: [{seconds: 5, target: 3}], p95: 500})
  assert.match(script, /"r1":\{"executor":"ramping-vus"/)
  assert.match(script, /"r2":\{/)
  assert.match(script, /"startVUs":1/) // 0 would bring a single user online only at the end of the first stage
  assert.match(script, /export function r2\(\)\{run\(1\)\}/)
  assert.match(script, /"http_req_duration\{req:r2\}":\["p\(95\)<500"\]/)
  assert.throws(() => k6Script([a, b], {stages: [{seconds: 5, target: 600}]}), /1000/)
  const lat = (p95) => ({min: 1, avg: 2, med: 2, 'p(90)': p95, 'p(95)': p95, max: p95})
  const m = {http_reqs: {count: 30, rate: 3}, http_req_duration: lat(50), http_req_failed: {value: 0.1}, vus_max: {value: 6},
    'http_reqs{req:r1}': {count: 20, rate: 2}, 'http_reqs{req:r2}': {count: 10, rate: 1},
    'http_req_duration{req:r1}': lat(10), 'http_req_duration{req:r2}': {...lat(90), thresholds: {'p(95)<80': true}},
    'http_req_failed{req:r1}': {value: 0}, 'http_req_failed{req:r2}': {value: 0.3}}
  const out = summarize({metrics: m}, ['List', 'Create'])
  assert.deepEqual(out.rows.map(x => [x.name, x.requests, Math.round(x.failed)]), [['List', 20, 0], ['Create', 10, 30]])
  assert.match(out.notes.join(' '), /Slowest request: Create/)
  assert.match(out.notes.join(' '), /Limit broken: Create: p\(95\)<80/)
  assert.equal(out.status, 'fail')
})

test('summarize turns a k6 summary into a verdict and plain notes', async () => {
  const {summarize} = await import('./ui/k6.mjs')
  const base = {http_reqs: {count: 100, rate: 10}, http_req_duration: {min: 1, avg: 5, med: 4, 'p(90)': 8, 'p(95)': 9, max: 20}, http_req_failed: {value: 0}, checks: {value: 1}, vus_max: {value: 3}}
  assert.equal(summarize({metrics: base}).status, 'pass')
  const warn = summarize({metrics: {...base, http_req_failed: {value: 0.02}}})
  assert.equal(warn.status, 'warn')
  assert.match(warn.notes.join(' '), /2\.0% of requests failed/)
  assert.equal((await import('./ui/k6.mjs')).pct(0.0001), '<0.01%')
  const slow = summarize(JSON.stringify({metrics: {...base, http_req_duration: {...base.http_req_duration, thresholds: {'p(95)<5': true}}}}))
  assert.equal(slow.status, 'fail')
  assert.match(slow.notes.join(' '), /Limit broken: p\(95\)<5/)
  assert.equal(summarize({metrics: {}}).status, 'fail')
})

test('compareRuns reports meaningful changes only', async () => {
  const {compareRuns} = await import('./ui/k6.mjs')
  const run = (p95, rps, failed) => ({latency: {p95}, rps, failed})
  assert.deepEqual(compareRuns(run(100, 50, 0), run(102, 51, 0)), [])
  assert.deepEqual(compareRuns(run(100, 50, 0), run(150, 40, 2)).map(x => [x.text, x.bad]),
    [['p95 +50%', true], ['throughput -20%', true], ['failed up from 0% to 2.0%', true]])
  assert.equal(compareRuns(run(100, 50, 0), run(60, 80, 0)).every(x => !x.bad), true)
})

test('resolve explains missing variables and applyVariable swaps literals for tokens', async () => {
  const {resolve, applyVariable} = await import('./ui/workspace.mjs')
  const req = () => ({...blankRequest(), url: 'https://api.test/v1/{{id}}'})
  assert.throws(() => resolve(req(), {}, ''), /No environment is selected/)
  assert.throws(() => resolve(req(), {}, 'Staging'), /“Staging” does not define it/)
  assert.throws(() => resolve(req(), {}), /^Error: Missing variable id$/)
  const r = {...blankRequest(), url: 'https://api.test/v1/users?token=abcdef', headers: [{key: 'X-Key', value: 'abcdef', on: true}], type: 'JSON', body: '{"k":"abcdef","n":123456}'}
  assert.equal(applyVariable(r, 'secret', 'abcdef'), 3) // url, header value, JSON string value
  assert.equal(r.url, 'https://api.test/v1/users?token={{secret}}')
  assert.equal(r.headers[0].value, '{{secret}}')
  assert.equal(applyVariable(r, 'short', 'ab'), 0)
  const num = {...blankRequest(), type: 'JSON', body: '{"n":123456}'}
  assert.equal(applyVariable(num, 'n', '123456'), 0) // outside a string: leave the number alone
  assert.equal(num.body, '{"n":123456}')
})

test('a request that cannot be built keeps earlier captures',()=>{
 const chains=new ChainVariables()
 chains.begin('Dev',['token'])({token:'captured'})
 assert.throws(()=>chains.prepare('Dev',{token:'env'},['token'],()=>{throw Error('Missing variable id')}),/Missing variable/)
 assert.equal(chains.values('Dev',{token:'env'}).token,'captured')
 const {request,save}=chains.prepare('Dev',{},['token'],values=>values.token)
 assert.equal(request,'captured')
 assert.equal(chains.values('Dev',{}).token,undefined) // superseded while in flight
 save({token:'new'})
 assert.equal(chains.values('Dev',{}).token,'new')
})

test('Basic auth allows an empty password but not missing credentials',()=>{
 const r=parse('curl -u sk_test: https://example.org')
 assert.deepEqual(build(r).headers,[['Authorization','Basic '+btoa('sk_test:')]])
 assert.throws(()=>build({...r,key:''}),/Missing credential/)
 assert.throws(()=>build({...r,auth:'Bearer'}),/Missing credential/)
})
test('cURL import accepts the --location flag that Postman exports',()=>{
 for(const flag of ['-L','--location'])assert.equal(parse('curl '+flag+" 'https://example.org/a'").url,'https://example.org/a')
})

test('k6 scripts keep repeated headers, do not follow redirects, and runs compare by requests and stages', async () => {
  const {k6Script, runSignature} = await import('./ui/k6.mjs')
  const stages = [{seconds: 1, target: 1}], req = {method: 'GET', url: 'https://a.test', headers: [['X-A', '1'], ['x-a', '2'], ['Cookie', 'a=1'], ['Cookie', 'b=2']], body: null}
  const script = k6Script(req, {stages})
  assert.ok(script.includes('"headers":{"X-A":"1, 2","Cookie":"a=1; b=2"}'))
  assert.match(script, /redirects:0/)
  assert.equal(runSignature([req], stages), runSignature([{...req, name: 'x'}], [{...stages[0]}]))
  assert.notEqual(runSignature([req], stages), runSignature([req], [{seconds: 1, target: 50}]))
})

test('table data keeps nulls and large IDs',async()=>{
 const {tableData}=await import('./ui/response.mjs')
 const {stringifyExact}=await import('./ui/exact-json.mjs')
 const table=body=>tableData({headers:['content-type: application/json'],body})
 const {rows}=table('[{"id":9007199254740993,"x":null},{"id":1,"y":{"n":9007199254740993}}]')
 assert.deepEqual(rows[0],['9007199254740993',null,''])
 assert.equal(rows[1][0],1)
 assert.equal(stringifyExact(rows[1][2]),'{"n":9007199254740993}')
 assert.deepEqual(table('{"id":9007199254740993,"x":null}').rows,[['id','9007199254740993'],['x',null]])
 assert.equal(table('[9007199254740993]'),null)
})
test('exact JSON numbers work without JSON.rawJSON or JSON.parse source access',async()=>{
 const text='{"id":-9007199254740993,"d":0.12345678901234567891,"big":1e999,"list":[12345678901234567890,1],"s":"9007199254740993 \\" 1e999","9007199254740993":1.5,"e":1e3}'
 const expected='{"id":-9007199254740993,"d":0.12345678901234567891,"big":1e999,"list":[12345678901234567890,1],"s":"9007199254740993 \\" 1e999","9007199254740993":1.5,"e":1000}'
 const parse=JSON.parse, raw=Object.getOwnPropertyDescriptor(JSON,'rawJSON'), isRaw=Object.getOwnPropertyDescriptor(JSON,'isRawJSON')
 try{
   delete JSON.rawJSON;delete JSON.isRawJSON
   JSON.parse=(source,reviver)=>parse(source,reviver&&function(key,value){return reviver.call(this,key,value)}) // no context argument
   const {parseExact,stringifyExact}=await import('./ui/exact-json.mjs?old-webview')
   assert.equal(stringifyExact(parseExact(text)),expected)
   assert.throws(()=>parseExact('{"id":0123456789012345678}'),SyntaxError)
   assert.equal(parseExact('[1,2.5]')[1],2.5)
 }finally{
   JSON.parse=parse
   if(raw)Object.defineProperty(JSON,'rawJSON',raw)
   if(isRaw)Object.defineProperty(JSON,'isRawJSON',isRaw)
 }
})

test('binary replies keep their exact bytes, size and file type',async()=>{
 const {readReply,responseType}=await import('./ui/response.mjs')
 const bytes=Buffer.from([0x89,0x50,0x4e,0x47,0xff])
 const image=readReply({text:'HTTP/1.1 200 OK\ncontent-type: Image/PNG; x=1\n\n'+bytes.toString('utf8'),base64:bytes.toString('base64'),size:5},1)
 assert.equal(image.bytes,5)
 assert.deepEqual(Buffer.from(image.base64,'base64'),bytes)
 assert.equal(responseType(image),'image/png')
 const text=readReply({text:'HTTP/1.1 200 OK\ncontent-type: application/json\n\n{}',base64:null,size:2},1)
 assert.equal(text.base64,undefined)
 assert.equal(text.bytes,2)
})

test('variables inside JSON strings are escaped when sent and cannot add fields',()=>{
 const send=(body,env,type='JSON')=>build(resolve({...blankRequest(),method:'POST',url:'https://a.test',type,body},env)).body
 const value='x","admin":"1\n\t\\'
 assert.deepEqual(JSON.parse(send('{"a":"{{ v }}"}',{v:value})),{a:value})
 assert.equal(send('{"q":"say \\"{{v}}\\"","n":{{n}},"o":{{o}}}',{v:'hi',n:3,o:'{"k":[1]}'}),'{"q":"say \\"hi\\"","n":3,"o":{"k":[1]}}')
 assert.equal(send('{{v}}',{v:'a"b'},'Raw'),'a"b') // Raw bodies stay literal
 assert.throws(()=>send('{"a":"{{missing}}"}',{}),/Missing variable missing/)
 assert.equal(substitutedJsonText('{"a":"{{v}}"}',{v:value}),send('{"a":"{{v}}"}',{v:value})) // validation matches what is sent
})
test('applying a variable to a JSON body round-trips escaped text',async()=>{
 const {applyVariable}=await import('./ui/workspace.mjs')
 const r={...blankRequest(),url:'https://a.test',type:'JSON',body:JSON.stringify({a:'say "hi"\nnow'})}
 assert.equal(applyVariable(r,'v','say "hi"\nnow'),1)
 assert.equal(r.body,'{"a":"{{v}}"}')
 assert.deepEqual(JSON.parse(resolve(r,{v:'say "hi"\nnow'}).body),{a:'say "hi"\nnow'})
})

test('saving keeps header variables and never stores a second copy of the body',async()=>{
 const {safeRequest}=await import('./ui/privacy.mjs')
 const {parse,blank,build}=await import('./ui/request.mjs')
 const header=value=>safeRequest({...blank(),url:'https://a.test',headers:[{key:'Authorization',value,on:true}]}).headers[0].value
 for(const value of ['Bearer {{token}}','Token {{ token }}','{{token}}'])assert.equal(header(value),value)
 for(const value of ['Bearer abc123','Bearer {{a}} abc123'])assert.equal(header(value),'[REDACTED]')
 for(const body of ['{"password":"hunter2&x=hunter3"}','{"pass":"hunter2"}','{"db_pwd":"hunter2"}']){
  const request=parse(`curl https://a.test -H 'Content-Type: application/json' -d '${body}'`)
  assert.doesNotMatch(JSON.stringify(safeRequest(request)),/hunter/)
 }
 const stale={...blank(),url:'https://a.test',type:'JSON',body:'{}',form:[{key:'old hunter2',value:'',on:true}]}
 assert.doesNotMatch(JSON.stringify(safeRequest(stale)),/hunter/)
 assert.equal(parse("curl https://a.test -d 'a=1&b=2'").form.length,2)
 assert.equal(safeRequest({...blank(),type:'JSON',body:'{"compass":"north"}'}).body,'{"compass":"north"}')
})

test('unsaved edits to a saved request come back without erasing what drafts omit',async()=>{
 const {writeDrafts,relink,pathOf,fingerprint}=await import('./ui/drafts.mjs')
 const {blank}=await import('./ui/request.mjs')
 const saved={name:'Login',request:{...blank(),url:'https://a.test',type:'Raw',body:'keep me',testScript:'keep()',assertions:[{target:'json',operator:'equals',path:'/id',expected:'7'}]}}
 const folders=[{name:'API',items:[saved]}]
 let stored
 writeDrafts({setItem:(_,value)=>stored=value},[{name:'Login',r:{...saved.request,url:'https://a.test/edited'},source:saved,path:pathOf(folders,saved)}],0,{})
 assert.doesNotMatch(stored,/keep/)
 const [draft]=JSON.parse(stored).tabs
 const linked=relink(folders,draft)
 assert.equal(linked.source,saved)
 assert.deepEqual(linked.r,{...saved.request,url:'https://a.test/edited'})
 assert.equal(relink([{name:'API',items:[saved,{...saved}]}],draft),null) // ambiguous
 assert.equal(relink([{name:'API',items:[{name:'Login',request:{...saved.request,method:'PUT'}}]}],draft),null) // changed on disk
 assert.equal(fingerprint({...blank(),assertions:[],queryFromParams:false}),fingerprint(blank()))
})

test('smoke load tests pause between requests and binary bodies are not printed',async()=>{
 const {k6Script,TEMPLATES,runSignature}=await import('./ui/k6.mjs')
 const req={method:'GET',url:'https://a.test',headers:[],body:null}
 assert.match(k6Script(req,TEMPLATES.smoke),/sleep\(1\)/)
 assert.doesNotMatch(k6Script(req,TEMPLATES.load),/sleep/)
 assert.notEqual(runSignature([req],TEMPLATES.smoke.stages,1),runSignature([req],TEMPLATES.smoke.stages))
 const {bodyText}=await import('./ui/response.mjs')
 assert.match(bodyText({headers:['content-type: image/png'],body:'\ufffdPNG',base64:'iVA=',bytes:70}),/Binary response \(image\/png, 70 B\)/)
 assert.equal(bodyText({headers:['content-type: text/html'],body:'caf\ufffd',base64:'Y2Fm6Q=='}),'caf\ufffd')
})
