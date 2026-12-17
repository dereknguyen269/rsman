#!/usr/bin/env node
import {realpathSync} from 'node:fs'
import {readFile, writeFile} from 'node:fs/promises'
import {request as httpRequest} from 'node:http'
import {request as httpsRequest} from 'node:https'
import {createGunzip, createInflate, createBrotliDecompress} from 'node:zlib'
import {resolve as localPath, join} from 'node:path'
import {parseArgs} from 'node:util'
import {fileURLToPath} from 'node:url'
import {build} from '../ui/request.mjs'
import {resolve as resolveRequest} from '../ui/workspace.mjs'
import {captureNames, evaluate} from '../ui/checks.mjs'
import {readResponse} from '../ui/response.mjs'
import {ChainVariables} from '../ui/chain.mjs'

const LIMIT = 16 * 1024 * 1024
const help = `Usage: node cli/restman.mjs [options]

  --workspace PATH   Project directory containing .pmlite/ (default: cwd)
  --env NAME         Named environment in .pmlite/local.json
  --env-file PATH    Flat JSON object of variable overrides
  --collection PATH  Run only the specified collection path, e.g. "API / Smoke"
  --junit PATH       Write a JUnit XML report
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
  if (!request.headers.some(([name])=>/^host$/i.test(name))) headers.push('Host',url.host)
  if (request.body !== null &&
      !request.headers.some(([name])=>/^(content-length|transfer-encoding)$/i.test(name))) {
    headers.push('Content-Length', String(Buffer.byteLength(request.body)))
  }
  if (!request.headers.some(([name])=>/^(accept-encoding|range)$/i.test(name))) {
    headers.push('Accept-Encoding','gzip, br, deflate')
  }
  if (Buffer.byteLength(JSON.stringify(request)) > LIMIT) throw Error('Request exceeds 16 MiB.')
  const began = performance.now()
  // A single deadline covers DNS, connection, and response streaming.
  const signal = AbortSignal.timeout(60_000)
  return new Promise((resolve,reject)=>{
    let res
    const outgoing = transport(url,{method:request.method,headers,signal},incoming=>{
      res = incoming
      consume(incoming,began).then(resolve,reject)
    })
    outgoing.on('error',error=>{res?.destroy();reject(error)})
    outgoing.end(request.body ?? undefined)
  })
}

async function consume(incoming,began) {
  let body = incoming
  const decode = {gzip:createGunzip,br:createBrotliDecompress,deflate:createInflate}
  const encoding = incoming.headers['content-encoding']?.toLowerCase()
  const decoded = Object.hasOwn(decode,encoding)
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
    '<testsuite name="RESTman" tests="'+results.length+'" failures="'+failed+'" skipped="'+skipped+'" time="'+total+'">',
    ...cases,'</testsuite>',''].join('\n')
}

export async function run(args, output = console) {
  const {values: options} = parseArgs({args,options:{
    workspace:{type:'string'}, env:{type:'string'}, 'env-file':{type:'string'},
    collection:{type:'string'}, junit:{type:'string'}, 'allow-scripts':{type:'boolean'},help:{type:'boolean'}
  }})
  if(options.help){output.log(help);return 0}
  const workspace = localPath(options.workspace ?? '.')
  const entries = requests(await jsonFile(join(workspace,'.pmlite','collections.json')))
  const prefix = options.collection?.split('/').map(part=>part.trim())
  const selected = prefix ? entries.filter(({path})=>path.length>prefix.length&&prefix.every((part,i)=>path[i]===part)) : entries
  if (!selected.length) throw Error('No requests matched.')
  let environment = {}
  if (options.env !== undefined) {
    const environments = await jsonFile(join(workspace,'.pmlite','local.json'),{})
    if (!Object.hasOwn(environments,options.env) || !object(environments[options.env])) throw Error('Unknown environment: '+options.env)
    environment = environments[options.env]
  }
  if (options['env-file']) {
    const variables = await jsonFile(localPath(options['env-file']))
    if (!object(variables)) throw Error('The environment file must contain an object.')
    environment = {...environment,...variables}
  }
  const runScript = options['allow-scripts'] ? (await import('../ui/script-runtime.mjs')).runJavaScript : undefined
  const chains = new ChainVariables()
  const scope = options.env ?? ''
  const runs=[]
  for (const item of selected) {
    const env = chains.values(scope,environment)
    const finish = chains.begin(scope,captureNames(item.request))
    const run = {path:item.path,elapsed:0,results:[]}
    try{
      const response = await send(build(resolveRequest(item.request,env)))
      run.elapsed = response.elapsed
      const {results,values} = await evaluate(item.request,response,{runScript})
      const code = Number(response.status.split(' ')[0])
      if (!(item.request.assertions??[]).some(check=>check.target==='status')) {
        results.unshift({name:'HTTP response',state:code>=200&&code<400?'pass':'fail',detail:'HTTP '+response.status})
      }
      run.results=results
      if (!results.some(result=>result.state==='fail')) finish(values)
    }catch(error){run.results.push({name:'Request',state:'fail',detail:error.message??String(error)})}
    runs.push(run)
    const failed = run.results.some(result=>result.state==='fail')
    output.log((failed?'FAIL':'PASS')+' '+run.path.join(' / ')+' ('+run.elapsed+' ms)')
    for(const result of run.results.filter(result=>result.state!=='pass'))output.log('  '+result.state.toUpperCase()+' '+result.name+': '+result.detail)
  }
  if(options.junit)await writeFile(localPath(options.junit),junit(runs),'utf8')
  return runs.some(run=>run.results.some(result=>result.state==='fail')) ? 1 : 0
}

function isMain() {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) }
  catch { return false }
}

if (isMain()) {
  try { process.exitCode = await run(process.argv.slice(2)) }
  catch(error){console.error('RESTman: '+(error.message??String(error)));process.exitCode=2}
}
