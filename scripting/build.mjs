import {readFile,writeFile} from 'node:fs/promises'
import {build} from 'esbuild'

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
