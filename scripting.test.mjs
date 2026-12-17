import test from 'node:test'
import assert from 'node:assert/strict'
import {runJavaScript} from './ui/script-runtime.mjs'

test('optional JavaScript evaluates synchronous checks without host APIs',async()=>{
 const results=await runJavaScript(`
   test("status",response.status===200)
   test("isolated",typeof fetch==="undefined" && typeof process==="undefined" && typeof require==="undefined")
   test("failed callback",()=>{throw new Error("sensitive value")})
   test("async callback needs a synchronous check",async()=>true)
 `,{status:200})
 assert.deepEqual(results.map(result=>result.state),['pass','pass','fail','fail'])
 assert.ok(!JSON.stringify(results).includes('sensitive value'))
})

test('an infinite JavaScript loop is interrupted and a later test still runs',async()=>{
 await assert.rejects(runJavaScript('while(true){}',{}),/time or memory limit/)
 assert.equal((await runJavaScript('test("next", true)',{}))[0].state,'pass')
})
