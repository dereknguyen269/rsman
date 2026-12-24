import {redactText,safeRequest,secretValues} from './privacy.mjs'

// Stores scratch tabs with recognized credentials redacted. Responses are never written.
// Returns false when the browser refuses the write, for example because storage is full.
export function writeDrafts(storage, tabs, active, environment) {
  const drafts = tabs.map(({name, r, source, path}) => ({name: redactText(name, secretValues(r, environment)), r: safeRequest(r, environment, {draft: true}), ...(path && {path, base: base(source.request)})}))
  try { storage.setItem('rsman.drafts.v2', JSON.stringify({tabs: drafts, active})); return true } catch { return false }
}

// Key order and empty optional fields do not make a request different.
export const fingerprint = request => JSON.stringify(request, (key, value) => {
  if (value instanceof Uint8Array) return 'file:' + value.byteLength
  if (((key === 'assertions' || key === 'captures') && !value?.length) || (key === 'queryFromParams' && !value)) return
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort()) : value
})
const base = request => fingerprint(safeRequest(request, {}, {draft: true}))

export function pathOf(items, target, trail = []) {
  for (const item of items) {
    if (item === target) return [...trail, item.name]
    const found = item.items && pathOf(item.items, target, [...trail, item.name])
    if (found) return found
  }
  return null
}
function findByPath(items, [name, ...rest]) {
  const hits = items.filter(item => item.name === name && !!item.items === !!rest.length)
  if (hits.length !== 1) return null // never guess which duplicate Save would overwrite
  return rest.length ? findByPath(hits[0].items, rest) : hits[0]
}

// Reattaches a restored draft to its saved request, unless that was renamed, duplicated or changed.
export function relink(items, draft, r = draft.r) {
  const source = draft.path?.length && findByPath(items, draft.path)
  if (!source || base(source.request) !== draft.base) return null
  const saved = source.request, kept = {...r}
  // Drafts never hold these; take the saved ones so that Save does not erase them.
  if (saved.testScript) kept.testScript = saved.testScript
  if (!r.body && saved.body && r.type === saved.type) kept.body = saved.body
  if (r.assertions) kept.assertions = r.assertions.map(a => a.target !== 'json' || a.expected ? a
    : {...a, expected: saved.assertions?.find(s => s.target === 'json' && s.path === a.path && s.operator === a.operator)?.expected ?? ''})
  return {source, r: kept}
}

// The local workspace keeps its legacy storage keys; projects use opaque IDs.
// Never place a project path, environment value, or response in a storage key.
export function scopedStorage(storage, id) {
  const key = name => id === 'default' ? name : name + ':' + id
  return {
    getItem: name => storage.getItem(key(name)),
    setItem: (name, value) => storage.setItem(key(name), value),
    removeItem: name => storage.removeItem(key(name)),
  }
}
const views = new Set(['Params','Headers','Auth','Body','Tests'])
export function writeSession(storage, tabs, active, folders, environment) {
  try {
    const entries = tabs.map(t => {
      const path = t.source && pathOf(folders, t.source)
      const view = views.has(t.view) ? t.view : 'Params'
      if(path && findByPath(folders,path) === t.source && fingerprint(t.r) === fingerprint(t.source.request)) {
        // Saved clean tabs are references only; load the real current request.
        return {path, saved:true, view}
      }
      const name = redactText(t.name, secretValues(t.r,environment))
      return {name, view, r:safeRequest(t.r,environment,{draft:true}), ...(path && {path,base:base(t.source.request)})}
    })
    storage.setItem('rsman.session.v1',JSON.stringify({tabs:entries,active:Math.max(0,active)}))
    return true
  } catch { return false }
}
export function restoreSession(storage, folders, blank) {
  let saved
  try { saved=JSON.parse(storage.getItem('rsman.session.v1') ?? storage.getItem('rsman.drafts.v2') ?? storage.getItem('rsman.drafts')) }catch{}
  const tabs=[]
  let active=0
  for (const [i,d] of (Array.isArray(saved?.tabs)?saved.tabs:[]).entries()) {
    if(!d || typeof d!=='object')continue
    const path=Array.isArray(d.path)&&d.path.length&&d.path.every(n=>typeof n==='string')?d.path:null
    const view=views.has(d.view)?d.view:'Params'
    let t
    if(d.saved&&path) {
      const source=findByPath(folders,path)
      if(source?.request)t={name:source.name,r:structuredClone(source.request),source,view}
    } else if(d.r&&typeof d.r==='object'&&!Array.isArray(d.r)){
      try {
        const r={...blank(),...safeRequest(d.r,{}, {draft:true})}
        const linked=path&&relink(folders,{...d,path},r)
        t=linked?{name:linked.source.name,...linked,view}:{name:String(d.name||'Untitled'),r,source:null,view}
      }catch{}
    }
    if(t){if(i<=Number(saved.active??0))active=tabs.length;tabs.push(t)}
  }
  return {tabs, active}
}
