import {redactText,safeRequest,secretValues} from './privacy.mjs'

// Stores scratch tabs with recognized credentials redacted. Responses are never written.
// Returns false when the browser refuses the write, for example because storage is full.
export function writeDrafts(storage, tabs, active, environment) {
  const drafts = tabs.map(({name, r}) => ({name: redactText(name, secretValues(r, environment)), r: safeRequest(r, environment, {draft: true})}))
  try { storage.setItem('rsman.drafts.v2', JSON.stringify({tabs: drafts, active})); return true } catch { return false }
}
