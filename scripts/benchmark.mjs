// Reproducible local CLI benchmark; no external endpoint or personal data.
import {createServer} from 'node:http'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {cpus,platform,arch,release,totalmem} from 'node:os'
import {performance} from 'node:perf_hooks'
import {fileURLToPath} from 'node:url'
import {run} from '../cli/rsman.mjs'
const CLI=fileURLToPath(new URL('../cli/rsman.mjs',import.meta.url))
const server=createServer((req,res)=>{
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify({ok:true,items:Array.from({length:100},(_,id)=>({id,name:'fixture-'+id}))}))
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const target='http://127.0.0.1:'+server.address().port
const cmd=['--curl','curl '+target,'--json']
const samples=async(count,fn)=>{const result=[];for(let i=0;i<count;i++)result.push(await fn());return result}
const stats=values=>{
 const sorted=[...values].sort((a,b)=>a-b)
 const pct=p=>+sorted[Math.ceil(sorted.length*p)-1].toFixed(3)
 return {n:sorted.length,median_ms:pct(.5),p95_ms:pct(.95),min_ms:pct(1/sorted.length),max_ms:pct(1)}
}
async function launch(){
 const began=performance.now()
 const child=spawn(process.execPath,[CLI,...cmd],{stdio:['ignore','ignore','pipe']})
 let stderr='';child.stderr.on('data',chunk=>stderr+=chunk)
 const [code]=await once(child,'close');if(code!==0)throw Error(stderr||'CLI failed')
 return performance.now()-began
}
async function inProcess(){
 let text
 const code=await run(cmd,{log:value=>{text=value}})
 if(code!==0||!JSON.parse(text).ok)throw Error('Request failed')
 return JSON.parse(text).runs[0].elapsed
}
try{
 await samples(5,launch);await samples(10,inProcess)
 const result={node:process.version,os:platform(),kernel:release(),arch:arch(),cpu:cpus()[0]?.model,logical_cpus:cpus().length,ram_gib:+(totalmem()/2**30).toFixed(1),
 fixture:'HTTP loopback; 100 JSON records; sequential; 5 process / 10 in-process warm-up runs',
 cold_cli_end_to_end:stats(await samples(30,launch)),in_process_http_elapsed:stats(await samples(100,inProcess))}
 console.log(JSON.stringify(result,null,2))
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
