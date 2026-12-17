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
