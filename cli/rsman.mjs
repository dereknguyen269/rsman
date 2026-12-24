#!/usr/bin/env node
import {readFileSync, realpathSync, existsSync} from 'node:fs'
import {readFile, writeFile} from 'node:fs/promises'
import {request as httpRequest} from 'node:http'
import {request as httpsRequest} from 'node:https'
import {createGunzip, createInflate, createBrotliDecompress, brotliDecompressSync} from 'node:zlib'
import {resolve as localPath, join} from 'node:path'
import {parseArgs} from 'node:util'
import {fileURLToPath} from 'node:url'
import {build,parse} from '../ui/request.mjs'
import {resolve as resolveRequest} from '../ui/workspace.mjs'
import {captureNames, evaluate} from '../ui/checks.mjs'
import {readResponse} from '../ui/response.mjs'
import {ChainVariables} from '../ui/chain.mjs'
import {isVault,unlockVault} from '../ui/vault.mjs'
import {redactUrl,secretValues,safeResponse,redactText} from '../ui/privacy.mjs'

// Source checkouts contain the regular module. Desktop and npm packages carry
// its Brotli-compressed, self-contained equivalent to avoid an uncompressed
// duplicate of the embedded WebView runtime. No network or disk extraction.
export async function loadScriptRunner(directory=new URL('../ui/',import.meta.url)){
  const plain=new URL('script-runtime.mjs',directory)
  if(existsSync(plain))return (await import(plain.href)).runJavaScript
  const packed=await readFile(new URL('script-runtime.mjs.br',directory))
  if(packed.length>1024*1024)throw Error('Bundled script runtime exceeds its size limit.')
  const decoded=brotliDecompressSync(packed,{maxOutputLength:2*1024*1024})
  // The generated file bundles its WASM and all imports, so a data URL works
  // directly in Node, retaining the same QuickJS resource limits.
  return (await import('data:text/javascript;base64,'+decoded.toString('base64'))).runJavaScript
}

const LIMIT = 16 * 1024 * 1024
// Read the version from package.json when available (source, npm package, Tauri resources).
const version = (() => {
  try { return JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version }
  catch { return null }
})()
export const USER_AGENT = version ? 'rsman/'+version : 'rsman'
const help = `Usage: node cli/rsman.mjs [options]

  --workspace PATH   Project directory containing .pmlite/ (default: cwd)
  --env NAME         Named environment in .pmlite/local.json (RSMAN_VAULT_PASSWORD unlocks encrypted vault)
  --env-file PATH    Flat JSON object of variable overrides
  --collection PATH  Run only the specified collection path, e.g. "API / Smoke"
  --junit PATH       Write a JUnit XML report
  --json             Print one JSON document to stdout instead of text (for agents and scripts)
  --include-body     With --json, include response headers and JSON body with recognized secrets redacted
  --curl 'CMD'       Send one ad hoc request from a cURL command instead of saved requests
  --list             Print the matching saved requests (method, url, path) and exit; honors --json
  --allow-scripts    Run optional, isolated JavaScript tests in saved requests
  --help            Show this help
`

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function jsonFile(path, fallback) {
  let data
  try { data = await readFile(path) }
  catch(error) { if (error.code === 'ENOENT' && fallback !== undefined) return fallback; throw error }
  if (data.length > LIMIT) throw Error('Collection or environment file exceeds 16 MiB.')
  return JSON.parse(data.toString('utf8').replace(/^\uFEFF/,''))
}

function requests(items, ancestors = []) {
  if (!Array.isArray(items)) throw Error('Invalid collection tree.')
  return items.flatMap(item => {
    if (!object(item) || typeof item.name !== 'string') throw Error('Invalid collection entry.')
    const path = [...ancestors,item.name]
    if (item.items) return requests(item.items,path)
    if (!object(item.request)) throw Error('Invalid saved request at '+path.join(' / '))
    return [{path, request:item.request}]
  })
}

async function send(request) {
  const url = new URL(request.url)
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest
  const headers = request.headers.flat()
  if (!request.headers.some(([name])=>/^user-agent$/i.test(name))) headers.push('User-Agent',USER_AGENT)
  if (!request.headers.some(([name])=>/^accept$/i.test(name))) headers.push('Accept','*/*')
  if (!request.headers.some(([name])=>/^host$/i.test(name))) headers.push('Host',url.host)
  const body = request.bytes ? Buffer.from(request.bytes) : request.body
  if (body !== null &&
      !request.headers.some(([name])=>/^(content-length|transfer-encoding)$/i.test(name))) {
    headers.push('Content-Length', String(Buffer.byteLength(body)))
  }
  // Without this Node sends an empty chunked body, which some servers reject.
  if (body == null && /^(POST|PUT|PATCH)$/i.test(request.method) &&
      !request.headers.some(([name])=>/^(content-length|transfer-encoding)$/i.test(name))) headers.push('Content-Length','0')
  if (!request.headers.some(([name])=>/^(accept-encoding|range)$/i.test(name))) {
    headers.push('Accept-Encoding','gzip, br, deflate')
  }
  if (Buffer.byteLength(request.url)+Buffer.byteLength(JSON.stringify(request.headers))+(body==null?0:Buffer.byteLength(body)) > LIMIT) throw Error('Request exceeds 16 MiB.')
  const began = performance.now()
  // A single deadline covers DNS, connection, and response streaming.
  const signal = AbortSignal.timeout(60_000)
  return new Promise((resolve,reject)=>{
    let res
    const outgoing = transport(url,{method:request.method,headers,signal},incoming=>{
      res = incoming
      consume(incoming,began,request.method).then(resolve,reject)
    })
    outgoing.on('error',error=>{res?.destroy();reject(error)})
    outgoing.end(body ?? undefined)
  })
}

async function consume(incoming,began,method) {
  let body = incoming
  const decode = {gzip:createGunzip,br:createBrotliDecompress,deflate:createInflate}
  const encoding = incoming.headers['content-encoding']?.toLowerCase()
  // These responses have no body to decompress even when they name an encoding.
  const empty = method.toUpperCase()==='HEAD' || [204,304].includes(incoming.statusCode) || incoming.headers['content-length']==='0'
  const decoded = !empty && Object.hasOwn(decode,encoding)
  if (decoded) {
    body = decode[encoding]()
    incoming.on('error',error=>body.destroy(error))
    incoming.pipe(body)
  }
  const headers = []
  for (let i=0;i<incoming.rawHeaders.length;i+=2) {
    const name=incoming.rawHeaders[i]
    if (decoded && /^(content-encoding|content-length)$/i.test(name)) continue
    headers.push(name+': '+incoming.rawHeaders[i+1])
  }
  const line = 'HTTP/'+incoming.httpVersion+' '+incoming.statusCode+' '+incoming.statusMessage
  let size = Buffer.byteLength(line+'\n'+headers.join('\n')+'\n\n')
  const chunks=[]
  try {
    for await(const chunk of body) {
      size += chunk.length
      if(size>LIMIT)throw Error('Response exceeds 16 MiB.')
      chunks.push(chunk)
    }
  } catch(error) { incoming.destroy(); throw error }
  return readResponse(line+'\n'+headers.join('\n')+(headers.length?'\n\n':'\n')+Buffer.concat(chunks).toString('utf8'),Math.round(performance.now()-began))
}

function xml(value) {
  return String(value).replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,'')
    .replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c])
}

export function junit(runs) {
  const results = runs.flatMap(run=>run.results.map(result=>({...result, path:run.path})))
  const failed = results.filter(result=>result.state==='fail').length
  const skipped = results.filter(result=>result.state==='skip').length
  const total = (runs.reduce((sum,run)=>sum+run.elapsed,0)/1000).toFixed(3)
  const cases = results.map(result=>{
    const detail = result.state==='fail'?'<failure message="'+xml(result.detail)+'"/>'
      :result.state==='skip'?'<skipped message="'+xml(result.detail)+'"/>':''
    return '  <testcase classname="'+xml(result.path.join(' / '))+'" name="'+xml(result.name)+'">'+detail+'</testcase>'
  })
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="rsman" tests="'+results.length+'" failures="'+failed+'" skipped="'+skipped+'" time="'+total+'">',
    ...cases,'</testsuite>',''].join('\n')
}

export async function run(args, output = console) {
  const {values: options} = parseArgs({args,options:{
    workspace:{type:'string'}, env:{type:'string'}, 'env-file':{type:'string'},
    collection:{type:'string'}, junit:{type:'string'}, 'allow-scripts':{type:'boolean'},
    json:{type:'boolean'}, curl:{type:'string'}, 'include-body':{type:'boolean'}, list:{type:'boolean'}, help:{type:'boolean'}
  }})
  if(options.help){output.log(help);return 0}
  const workspace = localPath(options.workspace ?? '.')
  const entries = options.curl ? [{path:['curl'],request:parse(options.curl)}]
    : requests(await jsonFile(join(workspace,'.pmlite','collections.json')))
  const prefix = !options.curl && options.collection?.split('/').map(part=>part.trim())
  const selected = prefix ? entries.filter(({path})=>path.length>prefix.length&&prefix.every((part,i)=>path[i]===part)) : entries
  if (!selected.length) throw Error('No requests matched.')
  if (options.list) {
    const rows = selected.map(({path,request})=>({path:path.join(' / '),method:request.method,url:redactUrl(request.url,secretValues(request))}))
    output.log(options.json ? JSON.stringify(rows,null,2) : rows.map(r=>r.method+' '+r.url+'  '+r.path).join('\n'))
    return 0
  }
  const log = options.json ? ()=>{} : output.log.bind(output)
  let environment = {}
  if (options.env !== undefined) {
    let environments = await jsonFile(join(workspace,'.pmlite','local.json'),{})
    if(isVault(environments)){
      if(!process.env.RSMAN_VAULT_PASSWORD)throw Error('Set RSMAN_VAULT_PASSWORD to unlock the environment vault, or omit --env and inject overrides with --env-file.')
      environments=(await unlockVault(environments,process.env.RSMAN_VAULT_PASSWORD)).data
    }
    if (!Object.hasOwn(environments,options.env) || !object(environments[options.env])) throw Error('Unknown environment: '+options.env)
    environment = environments[options.env]
  }
  if (options['env-file']) {
    const variables = await jsonFile(localPath(options['env-file']))
    if (!object(variables)) throw Error('The environment file must contain an object.')
    environment = {...environment,...variables}
  }
  const runScript = options['allow-scripts'] ? await loadScriptRunner() : undefined
  const chains = new ChainVariables()
  const scope = options.env ?? ''
  const runs=[]
  for (const item of selected) {
    const env = chains.values(scope,environment)
    const run = {path:item.path,elapsed:0,results:[]}
    try{
      let resolved
      const {request,save:finish} = chains.prepare(scope,environment,captureNames(item.request),values=>build(resolved=resolveRequest(item.request,values)))
      const response = await send(request)
      run.elapsed = response.elapsed
      run.response = safeResponse(response,secretValues(resolved,env),env)
      const {results,values} = await evaluate(item.request,response,{runScript})
      const code = Number(response.status.split(' ')[0])
      if (!(item.request.assertions??[]).some(check=>check.target==='status')) {
        results.unshift({name:'HTTP response',state:code>=200&&code<400?'pass':'fail',detail:'HTTP '+response.status})
      }
      run.results=results.map(result=>({...result,name:redactText(result.name,secretValues(resolved,env)),detail:redactText(result.detail,secretValues(resolved,env))}))
      if (!results.some(result=>result.state==='fail')) finish(values)
    }catch(error){run.results.push({name:'Request',state:'fail',detail:redactText(error.message??String(error),secretValues(item.request,env))})}
    runs.push(run)
    const failed = run.results.some(result=>result.state==='fail')
    log((failed?'FAIL':'PASS')+' '+run.path.join(' / ')+' ('+run.elapsed+' ms)')
    for(const result of run.results.filter(result=>result.state!=='pass'))log('  '+result.state.toUpperCase()+' '+result.name+': '+result.detail)
  }
  const failures = runs.some(run=>run.results.some(result=>result.state==='fail'))
  if(options.json)output.log(JSON.stringify({ok:!failures,runs:runs.map(run=>({
    path:run.path.join(' / '),ok:!run.results.some(result=>result.state==='fail'),elapsed:run.elapsed,
    ...(run.response&&{status:run.response.status}),results:run.results,
    ...(options['include-body']&&run.response&&{headers:run.response.headers,body:run.response.body})}))},null,2))
  if(options.junit)await writeFile(localPath(options.junit),junit(runs),'utf8')
  return failures ? 1 : 0
}

function isMain() {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) }
  catch { return false }
}

if (isMain()) {
  try { process.exitCode = await run(process.argv.slice(2)) }
  catch(error){
    const message = error.message??String(error)
    // Agents parsing stdout still get JSON when setup fails.
    if(process.argv.includes('--json'))console.log(JSON.stringify({ok:false,error:message}))
    console.error('rsman: '+message);process.exitCode=2
  }
}
