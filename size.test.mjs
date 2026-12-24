import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile, mkdtemp, mkdir, copyFile, rm, readdir, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {brotliDecompressSync} from 'node:zlib'
import {loadScriptRunner} from './cli/rsman.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer} from 'node:http'
const exec=promisify(execFile)
const tauri=JSON.parse(await readFile('desktop/tauri.conf.json','utf8'))
test('compressed CLI runtime is identical and not duplicated in embedded UI',async t=>{
  const raw=await readFile('ui/script-runtime.mjs'),packed=await readFile('ui/script-runtime.mjs.br')
  assert.deepEqual(brotliDecompressSync(packed),raw)
  assert(packed.length<raw.length*.4)
  assert.deepEqual(await readFile('ui-dist/script-runtime.mjs'),raw)
  assert.equal(tauri.build.frontendDist,'../ui-dist')
  assert.equal(tauri.bundle.resources['../ui/script-runtime.mjs.br'],'ui/script-runtime.mjs.br')
  assert(!Object.hasOwn(tauri.bundle.resources,'../ui/script-runtime.mjs'))
  await assert.rejects(stat('ui-dist/script-runtime.mjs.br'),{code:'ENOENT'})
  const temp=await mkdtemp(join(tmpdir(),'rsman-runtime-'))
  t.after(()=>rm(temp,{recursive:true,force:true}))
  await copyFile('ui/script-runtime.mjs.br',join(temp,'script-runtime.mjs.br'))
  const run=await loadScriptRunner(pathToFileURL(temp+'/'))
  assert.deepEqual(await run('test("isolated", response.status === 200)',{status:200}),[{name:'isolated',state:'pass',detail:''}])
  await assert.rejects(run('while(true){}',{}),/time or memory/)
})
test('staged asset tree retains all fonts, licenses, images and generated engines',async()=>{
  async function files(dir,prefix=''){
    let result=[]
    for(const item of await readdir(dir,{withFileTypes:true})){
      if(item.name.endsWith('.br'))continue
      if(item.isDirectory())result.push(...await files(join(dir,item.name),prefix+item.name+'/'))
      else result.push(prefix+item.name)
    }
    return result.sort()
  }
  const original=await files('ui'),staged=await files('ui-dist')
  assert.deepEqual(staged,original)
  let srcSize=0,dstSize=0
  for(const file of original){
    const src=await readFile(join('ui',file)),dst=await readFile(join('ui-dist',file))
    srcSize+=src.length;dstSize+=dst.length
    if(/\.(woff2|png|txt)$/.test(file)||['script-runtime.mjs','code-editor.mjs','yaml-runtime.mjs'].includes(file))assert.deepEqual(dst,src,file)
  }
  assert(dstSize<srcSize)
})
test('bundled CLI resource layout executes optional tests without raw runtime',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'rsman-packed-cli-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  for(const [source,dest] of Object.entries(tauri.bundle.resources)){
    const path=join(dir,dest),parent=join(path,'..')
    await mkdir(parent,{recursive:true})
    await copyFile(join('desktop',source),path)
  }
  await assert.rejects(stat(join(dir,'ui/script-runtime.mjs')),{code:'ENOENT'})
  const server=createServer((_req,res)=>{res.setHeader('Content-Type','application/json');res.end('{"ok":true}')})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const {blank}=await import('./ui/request.mjs')
  await mkdir(join(dir,'.pmlite'))
  const {writeFile}=await import('node:fs/promises')
  await writeFile(join(dir,'.pmlite/collections.json'),JSON.stringify([{name:'Mock',request:{...blank(),url:'http://127.0.0.1:'+server.address().port,testScript:'test("offline packed runtime", response.json.ok)'}}]))
  const r=await exec(process.execPath,[join(dir,'cli/rsman.mjs'),'--workspace',dir,'--allow-scripts','--json'])
  const json=JSON.parse(r.stdout)
  assert.equal(json.ok,true)
  assert(json.runs[0].results.some(r=>r.name==='offline packed runtime'&&r.state==='pass'))
})
