import {nextCopyName} from './collections.mjs'
import {icon} from './icons.mjs'

export function toEnvironmentMap(draft) {
  const environments = new Map()
  for (const entry of draft) {
    const name = entry.name.trim()
    if (!name) throw Error('Enter a name for each environment.')
    if (environments.has(name)) throw Error('Environment names must be unique.')
    const variables = new Map()
    for (const row of entry.rows) {
      const key = row.key.trim()
      if (!key && !String(row.value ?? '').trim()) continue
      if (!key || /[{}]/.test(key)) throw Error('Enter a variable name without braces in “' + name + '”.')
      if (variables.has(key)) throw Error('Duplicate variable “' + key + '” in “' + name + '”.')
      variables.set(key, row.value)
    }
    environments.set(name, Object.fromEntries(variables))
  }
  return Object.fromEntries(environments)
}

export function variableToken(key, source, index, json = false) {
  const token = '{{' + key + '}}'
  if (!json) return token
  let quoted = false
  for (let i = 0; i < index; i++) {
    if (source[i] === '\\' && quoted) i++
    else if (source[i] === '"') quoted = !quoted
  }
  return quoted ? token : JSON.stringify(token)
}

// apply(key, value): replaces the value in the current request with {{key}} and returns how many places changed
export function createEnvironmentEditor({save, ask, toast, apply}) {
  const $ = id => document.getElementById(id)
  const view = $('settings'), list = $('environmentList'), name = $('environmentName')
  const rows = $('environmentRows'), problem = $('problem'), message = $('environmentMessage'), reveal = $('revealVariables')
  const filterInput = $('environmentFilter'), undoButton = $('environmentUndo')
  let baseline = null, saved = {}, draft = [], active, chosen, current, lines = new Map(), shown = false, busy = false, filterQuery = '', pendingUndo = null
  function showUndo(message, undo) {
    if (!undoButton) { toast?.(message, 'info', 'Undo', undo); return }
    pendingUndo = undo
    undoButton.textContent = 'Undo: ' + message
    undoButton.hidden = false
  }
  if (undoButton) undoButton.onclick = () => {
    const undo = pendingUndo
    pendingUndo = null
    undoButton.hidden = true
    undo?.()
  }

  const snapshot = () => JSON.stringify([draft, draft.indexOf(chosen)])
  function mark() { // inline validation so mistakes show before pressing Save
    const seen = new Map()
    for (const row of current?.rows ?? []) { const k = row.key.trim(); if (k) seen.set(k, (seen.get(k) ?? 0) + 1) }
    for (const [row, key] of lines) {
      const k = row.key.trim()
      const bad = /[{}]/.test(k) ? 'Use a name without braces' : k && seen.get(k) > 1 ? 'Duplicate variable name' : !k && String(row.value ?? '').trim() ? 'Enter a variable name' : ''
      key.classList.toggle('invalid', !!bad)
      key.title = bad
      key.setAttribute('aria-invalid', String(!!bad))
    }
  }
  function drawList() {
    list.replaceChildren()
    for (const entry of draft) {
      const option = document.createElement('button')
      option.type = 'button'
      const label = document.createElement('span')
      label.textContent = entry.name.trim() || 'Untitled'
      const meta = document.createElement('small')
      const count = entry.rows.filter(row => row.key.trim()).length
      meta.textContent = (entry === chosen ? '● In use · ' : '') + count + (count === 1 ? ' variable' : ' variables')
      option.append(label, meta)
      option.setAttribute('aria-pressed', String(entry === current))
      option.onclick = () => { current = entry; shown = false; render() }
      list.append(option)
    }
  }
  function drawRow(row) {
    const line = document.createElement('div')
    line.className = 'env-row'
    if (filterQuery && !row.key.toLowerCase().includes(filterQuery)) line.hidden = true
    const key = document.createElement('input'), value = document.createElement('textarea')
    key.value = row.key
    key.placeholder = 'Variable name'
    key.setAttribute('aria-label', 'Variable name')
    key.autocomplete = 'off'
    key.spellcheck = false
    key.oninput = () => { row.key = key.value; mark(); drawList() }
    value.rows = 1
    if (!shown) value.classList.add('env-masked')
    value.setAttribute('aria-label', shown ? 'Variable value' : 'Variable value (hidden)')
    value.value = String(row.value ?? '')
    value.placeholder = 'Value'
    value.autocomplete = 'off'
    const fit = () => { // masked values stay on one line; revealed ones grow with their content
      if (value.classList.contains('env-masked')) { value.style.height = ''; return }
      value.style.height = 'auto'; value.style.height = Math.min(value.scrollHeight, 110) + 'px'
    }
    value.oninput = () => { row.value = value.value; mark(); fit() }
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = '×'
    remove.setAttribute('aria-label', 'Remove variable')
    remove.onclick = () => {
      const entry = current, index = entry.rows.indexOf(row)
      entry.rows.splice(index, 1)
      line.remove(); lines.delete(row)
      $('environmentNoRows').hidden = entry.rows.length > 0; mark(); drawList()
      $('newVariable').focus()
      showUndo('Removed variable' + (row.key ? ' “' + row.key + '”' : ''), () => {
        entry.rows.splice(Math.min(index, entry.rows.length), 0, row)
        if (current === entry) render()
      })
    }
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.innerHTML = icon('copy', 14)
    copy.title = 'Copy {{name}} to paste into a request'
    copy.setAttribute('aria-label', 'Copy variable reference')
    copy.onclick = async () => {
      const token = '{{' + row.key.trim() + '}}'
      if (!row.key.trim()) { toast?.('Name the variable first', 'info'); return }
      try { await navigator.clipboard.writeText(token); toast?.('Copied ' + token, 'info') } catch { toast?.('Could not copy to the clipboard', 'info') }
    }
    const use = document.createElement('button')
    use.type = 'button'
    use.textContent = 'Apply'
    use.title = 'Replace this value in the current request with {{name}}'
    use.onclick = () => {
      const k = row.key.trim()
      if (!k) { message.textContent = 'Name the variable first.'; return }
      const n = apply?.(k, row.value) ?? 0
      message.textContent = n ? 'Replaced ' + n + (n === 1 ? ' place' : ' places') + ' in the current request with {{' + k + '}}.'
        : 'Value not found in the current request (values under 3 characters are skipped). Use the { } button beside the URL to insert {{' + k + '}}.'
    }
    line.append(key, value, use, copy, remove)
    lines.set(row, key)
    rows.append(line)
    queueMicrotask(fit) // after it is in the DOM so scrollHeight is real
    return key
  }
  function sync() { $('commit').disabled = busy || snapshot() === baseline } // nothing to save until something changes
  view.addEventListener('input', () => queueMicrotask(sync))
  function render() {
    queueMicrotask(sync)
    drawList()
    $('environmentEmpty').hidden = !!current
    $('environmentFields').hidden = !current
    if (!current) return
    name.value = current.name
    rows.replaceChildren(); lines = new Map()
    for (const row of current.rows) drawRow(row)
    $('environmentNoRows').hidden = current.rows.length > 0
    mark()
    const use = $('useEnvironment'), inUse = current === chosen
    use.textContent = inUse ? '✓ In use' : 'Use this environment'
    use.setAttribute('aria-pressed', String(inUse))
    use.classList.toggle('active', inUse)
    reveal.textContent = shown ? 'Hide values' : 'Show values'
    reveal.setAttribute('aria-pressed', String(shown))
  }
  $('useEnvironment').onclick = () => { chosen = current === chosen ? null : current; render() } // clicking again clears the selection
  name.oninput = () => { current.name = name.value; drawList() }
  $('newEnvironment').onclick = () => {
    const names = new Set(draft.map(entry => entry.name))
    let label = 'New environment'
    for (let i = 2; names.has(label); i++) label = 'New environment ' + i
    current = {name: label, rows: []}
    draft.push(current)
    shown = false
    render()
    name.focus(); name.select()
  }
  $('newVariable').onclick = () => {
    const row = {key: '', value: ''}
    current.rows.push(row)
    $('environmentNoRows').hidden = true
    drawRow(row).focus()
    drawList()
  }
  reveal.onclick = () => { shown = !shown; render() }
  $('duplicateEnvironment').onclick = () => {
    current = {name: nextCopyName(current.name, draft.map(entry => entry.name)), rows: structuredClone(current.rows)}
    draft.push(current)
    shown = false
    render()
    name.focus(); name.select()
  }
  $('deleteEnvironment').onclick = async () => {
    const entry = current
    if (!await ask('Delete environment “' + entry.name + '”? This only takes effect when you save environments.', undefined, {title: 'Delete environment', confirmLabel: 'Delete', danger: true})) return
    const index = draft.indexOf(entry)
    draft.splice(index, 1)
    current = draft[Math.min(index, draft.length - 1)]
    shown = false
    render()
    $('newEnvironment').focus()
    showUndo('Deleted environment “' + entry.name + '”', () => {
      draft.splice(Math.min(index, draft.length), 0, entry)
      current = entry
      render()
    })
  }
  if (filterInput) filterInput.oninput = () => {
    filterQuery = filterInput.value.trim().toLowerCase()
    render()
  }
  $('back').onclick = () => { fill(saved, active?.name); message.textContent = 'Unsaved changes discarded.' }
  $('commit').onclick = async () => {
    problem.textContent = ''
    const controls = [...view.querySelectorAll('button,input,textarea')]
    try {
      const next = toEnvironmentMap(draft)
      const selection = (draft.includes(chosen) ? chosen : chosen === null ? null : current)?.name.trim() ?? ''
      busy = true
      controls.forEach(control => { control.disabled = true })
      await save(next, selection)
      saved = next // the page stays open, so it now matches what was just saved
      active = chosen = draft.find(entry => entry.name.trim() === selection)
      baseline = snapshot()
      message.textContent = 'Saved.'
    } catch (error) {
      problem.textContent = error.message ?? String(error)
    } finally {
      busy = false
      controls.forEach(control => { control.disabled = false })
    }
  }
  function fill(environments, selected) {
    saved = environments
    draft = Object.entries(environments).map(([name, values]) => ({
      name, rows: Object.entries(values).map(([key, value]) => ({key, value: structuredClone(value)}))
    }))
    active = chosen = draft.find(entry => entry.name === selected)
    current = active ?? draft[0]
    shown = false
    filterQuery = ''
    if (filterInput) filterInput.value = ''
    pendingUndo = null
    if (undoButton) undoButton.hidden = true
    problem.textContent = ''
    baseline = snapshot()
    render()
  }
  // The page must already be visible so focus works. Unsaved edits survive leaving and coming back.
  return (environments, selected, addVariable = false) => {
    if (baseline === null || snapshot() === baseline) { fill(environments, selected); message.textContent = '' }
    if (addVariable) {
      if (!current) $('newEnvironment').click()
      $('newVariable').click()
    }
  }
}
