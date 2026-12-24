import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank} from './ui/request.mjs'
import {scopedStorage,writeSession,restoreSession} from './ui/drafts.mjs'
import {openapi} from './ui/openapi.mjs'
import {parseYaml} from './scripting/yaml.mjs'
import {runnerRequests,runCollection} from './ui/collection-runner.mjs'
const memory=()=>{const m=new Map();return{getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),m}}
const request=(url,extra={})=>({...blank(),url,...extra})
test('session restores clean saved tabs by reference and isolated dirty drafts',()=>{
 const storage=memory(),a=scopedStorage(storage,'a'),b=scopedStorage(storage,'b')
 const saved={name:'List',request:request('https://a.test')},tree=[{name:'API',items:[saved]}]
 const scratch={name:'Unsaved',r:request('https://a.test/draft',{auth:'Bearer',secret:'very-secret',type:'Raw',body:'raw-secret'}),view:'Body',response:{body:'private-response'}}
 assert(writeSession(a,[{name:saved.name,r:structuredClone(saved.request),source:saved,view:'Headers'},scratch],1,tree,{}))
 assert(!a.getItem('rsman.session.v1').includes('very-secret'))
 assert(!a.getItem('rsman.session.v1').includes('private-response'))
 assert(!a.getItem('rsman.session.v1').includes('raw-secret'))
 assert.equal(restoreSession(b,tree,blank).tabs.length,0)
 const restored=restoreSession(a,tree,blank)
 assert.equal(restored.active,1);assert.equal(restored.tabs[0].source,saved);assert.equal(restored.tabs[0].view,'Headers')
 assert.equal(restored.tabs[1].r.secret,'[REDACTED]')
 assert.equal(restored.tabs[1].view,'Body')
 assert.equal(restoreSession(a,[],blank).tabs.length,1)
})
test('clean saved session reads latest request without persisting payload',()=>{
 const s=memory(),saved={name:'A',request:request('https://a.test',{type:'JSON',body:'{"old":true}'})}
 writeSession(s,[{name:'A',r:saved.request,source:saved}],0,[saved],{})
 assert(!s.getItem('rsman.session.v1').includes('old'))
 const replacement={name:'A',request:request('https://changed.test')}
 assert.equal(restoreSession(s,[replacement],blank).tabs[0].r.url,'https://changed.test')
 assert.equal(restoreSession(s,[replacement,replacement],blank).tabs.length,0)
})
test('OpenAPI YAML local refs, server, query, schema and auth; no remote fetch',()=>{
 const doc=parseYaml(`openapi: 3.1.0
info:
  title: Sample
servers:
  - url: https://example.test/v1
paths:
  /items/{id}:
    parameters:
      - name: id
        in: path
        required: true
    post:
      tags: [Items]
      summary: Create item
      parameters:
        - name: filter
          in: query
          required: true
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/Item'
      security:
        - bearer: []
  /remote:
    $ref: https://example.test/remote.json
components:
  securitySchemes:
    bearer:
      type: http
      scheme: bearer
  schemas:
    Item:
      type: object
      required: [qty]
      properties:
        qty:
          type: integer
        password:
          type: string
          example: never-copy-me
`)
 const result=openapi(doc,[{name:'Sample'}]),r=result.folder.items[0].items[0].request
 assert.equal(result.folder.name,'Sample (2)')
 assert.equal(r.method,'POST');assert.equal(r.url,'https://example.test/v1/items/{{id}}?filter={{filter}}')
 assert.equal(r.secret,'{{token}}');assert.deepEqual(JSON.parse(r.body),{qty:0})
 assert(result.warnings.some(w=>w.includes('Remote')))
 assert(!JSON.stringify(result).includes('never-copy-me'))
})
test('Swagger import and no remote references',()=>{
 const result=openapi({swagger:'2.0',info:{title:'Legacy'},host:'example.test',basePath:'/api',paths:{'/ping':{get:{}}}})
 assert.equal(result.folder.items[0].items[0].request.url,'https://example.test/api/ping')
 assert.throws(()=>openapi({openapi:'3.1.0',paths:{'/remote':{$ref:'https://example.test/remote'}}}),/No supported/)
})
test('runner executes sequentially and chains captures without storing response',async()=>{
 const entries=runnerRequests([{name:'API',items:[{name:'Login',request:request('https://example.test/login',{captures:[{source:'json',path:'/token',name:'token'}]})},{name:'Next',request:request('https://example.test/next',{auth:'Bearer',secret:'{{token}}'})}]}])
 const sent=[]
 const report=await runCollection(entries,{send:async r=>{sent.push(r);return {status:'200 OK',elapsed:2,headers:[],body:sent.length===1?'{"token":"private-token"}':'{}'}}})
 assert.equal(sent.length,2);assert(sent[1].headers.some(([k,v])=>k.toLowerCase()==='authorization'&&v==='Bearer private-token'))
 assert.equal(report.ok,true);assert(!JSON.stringify(report).includes('private-token'))
})
test('runner stops on failure or abort and hides diagnostic payload',async()=>{
 const entries=[1,2].map(i=>({path:['R'+i],request:request('https://example.test/'+i)}))
 let sent=0
 let report=await runCollection(entries,{stopOnFailure:true,send:async()=>{sent++;return {status:'500 secret-reason',elapsed:1,headers:[],body:'private'}}})
 assert.equal(sent,1);assert.equal(report.ok,false);assert(!JSON.stringify(report).includes('secret-reason'))
 const controller=new AbortController()
 report=await runCollection(entries,{signal:controller.signal,send:async()=>{controller.abort();throw Error('secret')}})
 assert(report.stopped);assert.equal(report.runs.length,0)
})
