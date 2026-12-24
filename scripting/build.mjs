import {readFile,writeFile,readdir,mkdir,rm,copyFile} from 'node:fs/promises'
import {join} from 'node:path'
import {brotliCompressSync,constants} from 'node:zlib'
import {build,transform} from 'esbuild'

await build({
  entryPoints:['scripting/quickjs.mjs'],
  bundle:true,
  platform:'browser',
  format:'esm',
  minify:true,
  outfile:'ui/script-runtime.mjs'
})
const modules=['@jitl/quickjs-singlefile-browser-release-sync','quickjs-emscripten-core']
const notices=await Promise.all(modules.map(async name=>name+'\n'+await readFile('node_modules/'+name+'/LICENSE','utf8')))
await writeFile('ui/script-licenses.txt',notices.join('\n\n'))

const editor = await build({
  entryPoints:['scripting/editor.mjs'],
  bundle:true,
  platform:'browser',
  format:'esm',
  minify:true,
  outfile:'ui/code-editor.mjs',
  metafile:true
})
const editorModules = new Set(Object.keys(editor.metafile.inputs).flatMap(input=>{
  const match = /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input)
  return match?[match[1]]:[]
}))
const editorNotices = await Promise.all([...editorModules].sort().map(async name=>
  name+'\n'+await readFile('node_modules/'+name+'/LICENSE','utf8')))
await writeFile('ui/editor-licenses.txt',editorNotices.join('\n\n'))

// YAML is parsed locally for OpenAPI import; the parser never resolves remote refs.
await build({entryPoints:['scripting/yaml.mjs'],bundle:true,platform:'browser',format:'esm',minify:true,outfile:'ui/yaml-runtime.mjs'})
await writeFile('ui/yaml-licenses.txt','yaml\n'+await readFile('node_modules/yaml/LICENSE','utf8'))

// The WebView embeds the ordinary ES module, whereas the bundled Node CLI
// reads a compact, offline Brotli copy. Do not embed that duplicate in Tauri.
const runtime=await readFile('ui/script-runtime.mjs')
await writeFile('ui/script-runtime.mjs.br',brotliCompressSync(runtime,{params:{[constants.BROTLI_PARAM_QUALITY]:11}}))

// Keep readable source files for development. Stage only runtime assets for
// Tauri, preserving original paths and offline fonts/license notices.
const dist='ui-dist'
await rm(dist,{recursive:true,force:true})
await mkdir(dist)
const prebuilt=new Set(['script-runtime.mjs','code-editor.mjs','yaml-runtime.mjs'])
async function stage(source,destination){
  for(const entry of await readdir(source,{withFileTypes:true})){
    if(entry.name.endsWith('.br'))continue
    const src=join(source,entry.name),dst=join(destination,entry.name)
    if(entry.isDirectory()){
      await mkdir(dst);await stage(src,dst);continue
    }
    if(!entry.isFile())throw Error('Unexpected frontend asset: '+src)
    if((entry.name.endsWith('.mjs')&&!prebuilt.has(entry.name))||entry.name.endsWith('.css')){
      const css=entry.name.endsWith('.css')
      const result=await transform(await readFile(src,'utf8'),{
        loader:css?'css':'js',...(css?{}:{format:'esm',keepNames:true}),
        minify:true,legalComments:'inline',target:'esnext'
      })
      await writeFile(dst,result.code)
    }else await copyFile(src,dst)
  }
}
await stage('ui',dist)
