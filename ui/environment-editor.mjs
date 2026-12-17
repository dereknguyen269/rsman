import {nextCopyName} from './collections.mjs'

export function toEnvironmentMap(draft) {
  const environments = new Map()
  for (const entry of draft) {
    const name = entry.name.trim()
    if (!name) throw Error('Enter a name for each environment.')
    if (environments.has(name)) throw Error('Environment names must be unique.')
    const variables = new Map()
    for (const row of entry.rows) {
      const key = row.key.trim()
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

export function createEnvironmentEditor({save, ask}) {
  const $ = id => document.getElementById(id)
  const dialog = $('settings'), list = $('environmentList'), name = $('environmentName')
  const rows = $('environmentRows'), problem = $('problem'), reveal = $('revealVariables')
  let draft = [], active, current, shown = false, busy = false

  function drawList() {
    list.replaceChildren()
    for (const entry of draft) {
      const option = document.createElement('button')
      option.type = 'button'
      option.textContent = entry.name.trim() || 'Untitled'
      option.setAttribute('aria-pressed', String(entry === current))
      option.onclick = () => { current = entry; shown = false; render() }
      list.append(option)
    }
  }
  function drawRow(row) {
    const line = document.createElement('div')
    line.className = 'env-row'
    const key = document.createElement('input'), value = document.createElement(shown ? 'textarea' : 'input')
    key.value = row.key
    key.placeholder = 'Variable name'
    key.setAttribute('aria-label', 'Variable name')
    key.autocomplete = 'off'
    key.spellcheck = false
    key.oninput = () => { row.key = key.value }
    if (shown) value.rows = 1
    else value.type = 'password'
    value.value = String(row.value ?? '')
    value.placeholder = 'Value'
    value.setAttribute('aria-label', 'Variable value')
    value.autocomplete = 'off'
    value.oninput = () => { row.value = value.value }
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = '×'
    remove.setAttribute('aria-label', 'Remove variable')
    remove.onclick = () => {
      current.rows.splice(current.rows.indexOf(row), 1)
      line.remove()
      $('newVariable').focus()
    }
    line.append(key, value, remove)
    rows.append(line)
    return key
  }
  function render() {
    drawList()
    $('environmentEmpty').hidden = !!current
    $('environmentFields').hidden = !current
    if (!current) return
    name.value = current.name
    rows.replaceChildren()
    for (const row of current.rows) drawRow(row)
    reveal.textContent = shown ? 'Hide values' : 'Show values'
    reveal.setAttribute('aria-pressed', String(shown))
  }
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
    drawRow(row).focus()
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
    if (!await ask('Delete environment “' + entry.name + '”?')) return
    const index = draft.indexOf(entry)
    draft.splice(index, 1)
    current = draft[Math.min(index, draft.length - 1)]
    shown = false
    render()
    $('newEnvironment').focus()
  }
  $('back').onclick = () => dialog.close()
  dialog.oncancel = event => { if (busy) event.preventDefault() }
  $('commit').onclick = async () => {
    problem.textContent = ''
    const controls = [...dialog.querySelectorAll('button,input,textarea')]
    try {
      const next = toEnvironmentMap(draft)
      const selection = (draft.includes(active) ? active : current)?.name.trim() ?? ''
      busy = true
      controls.forEach(control => { control.disabled = true })
      await save(next, selection)
      dialog.close()
    } catch (error) {
      problem.textContent = error.message ?? String(error)
    } finally {
      busy = false
      controls.forEach(control => { control.disabled = false })
    }
  }
  return (environments, selected, addVariable = false) => {
    draft = Object.entries(environments).map(([name, values]) => ({
      name, rows: Object.entries(values).map(([key, value]) => ({key, value: structuredClone(value)}))
    }))
    active = draft.find(entry => entry.name === selected)
    current = active ?? draft[0]
    shown = false
    problem.textContent = ''
    render()
    dialog.showModal()
    if (addVariable) {
      if (!current) $('newEnvironment').click()
      $('newVariable').click()
    }
  }
}
