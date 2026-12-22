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
