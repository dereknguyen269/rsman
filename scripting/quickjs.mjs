import variant from '@jitl/quickjs-singlefile-browser-release-sync'
import {newQuickJSWASMModuleFromVariant} from 'quickjs-emscripten-core'

let modulePromise
const MAX_SCRIPT = 32_768
const MAX_RESULTS = 100

export async function runJavaScript(source, response) {
  if (source.length > MAX_SCRIPT) throw Error('JavaScript exceeds 32 KiB.')
  modulePromise ??= newQuickJSWASMModuleFromVariant(variant)
  const quickJS = await modulePromise
  const runtime = quickJS.newRuntime()
  try {
    runtime.setMemoryLimit(48 * 1024 * 1024)
    runtime.setMaxStackSize(256 * 1024)
    const deadline = performance.now() + 200
    runtime.setInterruptHandler(() => performance.now() > deadline)
    const vm = runtime.newContext()
    try {
      // Embed only serialized data. The guest has no host functions, network, or filesystem.
      const input = JSON.stringify(JSON.stringify(response))
      const program = `(() => {
        const response = JSON.parse(${input});
        const results = [];
        const test = (name, check) => {
          if (results.length >= ${MAX_RESULTS}) throw new Error("Too many script tests");
          let passed;
          try {
            const value = typeof check === "function" ? check() : check;
            passed = Boolean(value) && typeof value?.then !== "function";
          }
          catch { passed = false; }
          results.push({name: String(name).slice(0, 120), state: passed ? "pass" : "fail"});
        };
        (() => { "use strict";\n${source}\n })();
        return JSON.stringify(results);
      })()`
      const result = vm.evalCode(program, 'restman-test.js', {type:'global'})
      if (result.error) {
        result.error.dispose()
        throw Error('JavaScript failed or exceeded its time or memory limit.')
      }
      try {
        const values = JSON.parse(vm.getString(result.value))
        if (!Array.isArray(values) || values.length > MAX_RESULTS ||
            values.some(row => typeof row?.name !== 'string' || !['pass','fail'].includes(row?.state))) {
          throw Error('Invalid JavaScript test results.')
        }
        return values.map(({name,state}) => ({name, state, detail: state === 'fail' ? 'JavaScript check failed.' : ''}))
      } finally {
        result.value.dispose()
      }
    } finally {
      vm.dispose()
    }
  } finally {
    runtime.dispose()
  }
}
