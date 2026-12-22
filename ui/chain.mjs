export class ChainVariables {
  scopes = new Map()

  values(scope, environment) {
    const resolved = {...environment}
    for (const [key, entry] of this.scopes.get(scope) ?? []) {
      if (entry.value === undefined) delete resolved[key]
      else Object.defineProperty(resolved,key,{value:entry.value,enumerable:true,configurable:true,writable:true})
    }
    return resolved
  }

  begin(scope, names) {
    if (!this.scopes.has(scope)) this.scopes.set(scope,new Map())
    const entries = this.scopes.get(scope)
    const run = Symbol()
    for (const name of names) entries.set(name,{run})
    return values => {
      if (this.scopes.get(scope) !== entries) return
      for (const name of names) {
        if (entries.get(name)?.run === run && Object.hasOwn(values,name)) entries.set(name,{run,value:values[name]})
      }
    }
  }

  // Build first: a request that cannot be sent must not discard values captured earlier.
  prepare(scope, environment, names, make) {
    const request = make(this.values(scope,environment))
    return {request, save:this.begin(scope,names)}
  }

  capturedKeys(scope) {
    const keys = new Set()
    for (const [key, entry] of this.scopes.get(scope) ?? []) {
      if (entry.value !== undefined) keys.add(key)
    }
    return keys
  }

  clear(scope) { this.scopes.delete(scope) }
}
