import {ExactNumber,parseExact,stringifyExact} from './exact-json.mjs'
const encoder = new TextEncoder()

export function readResponse(raw, elapsed) {
  const boundary = raw.indexOf('\n\n')
  const head = boundary < 0 ? raw : raw.slice(0, boundary)
  const body = boundary < 0 ? '' : raw.slice(boundary + 2)
  const [statusLine, ...headers] = head.split('\n')
  const status = statusLine.replace(/^HTTP\/\S+\s+/, '')
  return {status, statusLine, headers, body, elapsed, bytes: encoder.encode(body).length}
}

// The desktop app returns {text, base64, size}; base64 is the exact body when it is not UTF-8 text.
export function readReply({text, base64, size}, elapsed) {
  const response = readResponse(text, elapsed)
  if (base64) Object.assign(response, {base64, bytes: size})
  return response
}

export function responseType({headers}) {
  const line = (headers ?? []).find(line => /^content-type:/i.test(line)) ?? ''
  return line.slice(line.indexOf(':') + 1).split(';')[0].trim().toLowerCase()
}

export const textual = type => /^text\/|[/+](json|xml|yaml|javascript|x-www-form-urlencoded|x-ndjson|graphql)$/.test(type)

// base64 means the body is not UTF-8; unless it claims to be text, printing it shows garbage.
export function bodyText(response) {
  const type = responseType(response)
  return response.base64 && !textual(type)
    ? `Binary response (${type || 'unknown type'}, ${formatSize(response.bytes)}). Use Save to write the file.`
    : response.body
}

export function formatJson(source) {
  JSON.parse(source)
  const tokens=source.match(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g)??[]
  const output=[]
  let depth=0, previous=''
  const line=()=>output.push('\n','  '.repeat(depth))
  for(const token of tokens){
    if(token==='}'||token===']'){
      depth--
      if(previous!=='{'&&previous!=='[')line()
      output.push(token)
    }else{
      if(previous==='{'||previous==='['||previous===',')line()
      output.push(token===':'?': ':token)
      if(token==='{'||token==='[')depth++
    }
    previous=token
  }
  return output.join('')
}


function makeTable(cls, columns, rows) {
  const table = document.createElement('table')
  table.className = 'data-table ' + cls
  const thead = table.createTHead().insertRow()
  for (const text of columns) {
    const th = document.createElement('th')
    th.textContent = text
    th.scope = 'col'
    thead.append(th)
  }
  const body = table.createTBody()
  for (const cells of rows) {
    const tr = body.insertRow()
    for (const cell of cells) {
      const td = tr.insertCell()
      if (cell instanceof Node) td.append(cell)
      else { td.textContent = cell === null ? 'null' : typeof cell === 'object' ? JSON.stringify(cell) : String(cell); if (cell === null) td.className = 'cell-null' }
    }
  }
  return table
}

const tableCache = new WeakMap()
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof ExactNumber)
const cell = value => value === undefined ? '' : value instanceof ExactNumber ? value.text : value
export function tableData(response) {
  if (!response) return null
  if (tableCache.has(response)) return tableCache.get(response)
  let result = null
  if (response.body.length <= 5_000_000 && response.headers.some(line => /^content-type:.*(?:\/|\+)json\b/i.test(line))) {
    try {
      const data = parseExact(response.body)
      if (Array.isArray(data) && data.length && data.every(isRecord)) {
        const columns = [...new Set(data.flatMap(Object.keys))].slice(0, 30)
        result = {columns, rows: data.map(item => columns.map(key => cell(item[key])))}
      } else if (isRecord(data)) {
        const arrays = Object.entries(data).filter(([, v]) => Array.isArray(v) && v.length && v.every(isRecord))
        const main = arrays.sort((a, b) => b[1].length - a[1].length)[0]
        if (main) { // the response wraps its list ({rows: [...], total}), so show the list as the table
          const columns = [...new Set(main[1].flatMap(Object.keys))].slice(0, 30)
          result = {columns, rows: main[1].map(item => columns.map(key => cell(item[key]))), source: main[0]}
        } else result = {columns: ['Key', 'Value'], rows: Object.entries(data).map(([key, value]) => [key, cell(value)])}
      }
    } catch { /* not JSON */ }
  }
  tableCache.set(response, result)
  return result
}

const PAGE = 200
const tableStates = new WeakMap() // per output element, so two panes can each hold a table

function cellNode(value) {
  if (value !== null && typeof value === 'object') {
    const details = document.createElement('details')
    details.className = 'cell-nested'
    const summary = document.createElement('summary')
    const count = Array.isArray(value) ? value.length + (value.length === 1 ? ' item' : ' items') : (n => n + (n === 1 ? ' key' : ' keys'))(Object.keys(value).length)
    summary.textContent = (Array.isArray(value) ? '[ ] ' : '{ } ') + count
    const pre = document.createElement('pre')
    pre.textContent = stringifyExact(value, 2)
    details.append(summary, pre)
    return details
  }
  return value
}

function sortKey(value) {
  if (value === null || value === '') return {empty: true}
  if (typeof value === 'number') return {number: value}
  if (typeof value === 'object') return {text: JSON.stringify(value)}
  return {text: String(value)}
}

function compareCells(a, b) {
  const x = sortKey(a), y = sortKey(b)
  if (x.empty || y.empty) return x.empty === y.empty ? 0 : x.empty ? 1 : -1 // empties always last
  if ('number' in x && 'number' in y) return x.number - y.number
  return String(x.number ?? x.text).localeCompare(String(y.number ?? y.text), undefined, {numeric: true})
}

function drawJsonTable(target) {
  const state = tableStates.get(target)
  const order = state.rows.map((_, i) => i)
  if (state.sortCol !== null) {
    const c = state.sortCol, sign = state.dir === 'asc' ? 1 : -1
    order.sort((i, j) => {
      const r = compareCells(state.rows[i][c], state.rows[j][c])
      return sortKey(state.rows[i][c]).empty || sortKey(state.rows[j][c]).empty ? r : sign * r || i - j
    })
  }
  const visible = order.slice(0, state.shown).map(i => state.rows[i])
  const table = makeTable('json-table', state.columns, visible.map(row => row.map(cellNode)))
  table.querySelectorAll('thead th').forEach((th, i) => {
    th.setAttribute('aria-sort', state.sortCol === i ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'sort-button'
    button.dataset.col = i
    button.textContent = th.textContent
    const arrow = document.createElement('span')
    arrow.className = 'sort-arrow'
    arrow.textContent = state.sortCol === i ? (state.dir === 'asc' ? '▲' : '▼') : '↕'
    arrow.setAttribute('aria-hidden', 'true')
    button.append(arrow)
    th.replaceChildren(button)
  })
  const nodes = []
  if (state.source) {
    const note = document.createElement('div')
    note.className = 'table-footer'
    note.textContent = `Showing “${state.source}” from the response. Other fields are in the Body tab.`
    nodes.push(note)
  }
  nodes.push(table)
  const info = document.createElement('div')
  info.className = 'table-footer'
  const total = state.rows.length
  info.append(`Showing ${Math.min(state.shown, total)} of ${total} rows`)
  if (state.shown < total) {
    const more = document.createElement('button')
    more.type = 'button'
    more.className = 'show-more'
    more.textContent = `Show ${Math.min(PAGE, total - state.shown)} more`
    const all = document.createElement('button')
    all.type = 'button'
    all.className = 'show-more'
    all.dataset.all = '1'
    all.textContent = 'Show all'
    info.append(more, all)
  }
  nodes.push(info)
  target.replaceChildren(...nodes)
}

function bindTableEvents(target) {
  if (target.dataset.tableBound) return
  target.dataset.tableBound = '1'
  target.addEventListener('click', event => {
    const tableState = tableStates.get(target)
    if (!tableState || !target.querySelector('.json-table')) return
    const sort = event.target.closest('.sort-button')
    const more = event.target.closest('.show-more')
    if (!sort && !more) return
    target.dispatchEvent(new CustomEvent('table-change')) // lets the page drop search marks first
    if (sort) {
      const c = Number(sort.dataset.col)
      if (tableState.sortCol !== c) { tableState.sortCol = c; tableState.dir = 'asc' }
      else if (tableState.dir === 'asc') tableState.dir = 'desc'
      else tableState.sortCol = null
    } else tableState.shown = more.dataset.all ? tableState.rows.length : tableState.shown + PAGE
    const top = target.scrollTop
    drawJsonTable(target)
    target.scrollTop = top
    ;(sort ? target.querySelector(`.sort-button[data-col="${sort.dataset.col}"]`) : target.querySelector('.show-more'))?.focus()
  })
}

export function renderTable(target, response) {
  const data = tableData(response)
  if (!data) { target.textContent = 'This response is not a JSON object or an array of objects.'; return }
  if (!data.source && data.columns[0] === 'Key' && data.columns.length === 2 && data.rows.every(r => typeof r[0] === 'string') && !Array.isArray(JSON.parse(response.body))) {
    target.append(makeTable('json-table kv-table', data.columns, data.rows.map(([k, v]) => [k, cellNode(v)])))
    return
  }
  tableStates.set(target, {columns: data.columns, rows: data.rows, sortCol: null, dir: 'asc', shown: PAGE, source: data.source})
  bindTableEvents(target)
  drawJsonTable(target)
}

export function highlightJson(json) {
  const fragment = document.createDocumentFragment()
  const tokenPattern = /"(?:\\.|[^"\\])*"\s*:?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi
  let offset = 0
  for (const match of json.matchAll(tokenPattern)) {
    fragment.append(json.slice(offset, match.index))
    const span = document.createElement('span')
    span.textContent = match[0]
    span.className = match[0].endsWith(':') ? 'response-json-key'
      : match[0].startsWith('"') ? 'response-json-value' : 'response-json-literal'
    fragment.append(span)
    offset = match.index + match[0].length
  }
  fragment.append(json.slice(offset))
  return fragment
}

// Pretty-printed JSON when the body is JSON, otherwise the raw text; null means "show as plain text".
function prettyJson(response) {
  const isJson = response.headers.some(line => /^content-type:.*(?:\/|\+)json\b/i.test(line))
  if (!isJson || response.body.length > 1_000_000) return null
  try { return formatJson(response.body) } catch { return null }
}

export function bodyLines(response) {
  return (prettyJson(response) ?? bodyText(response)).split('\n')
}

export function renderBody(target, response) {
  const json = prettyJson(response)
  if (json === null) { target.textContent = bodyText(response) || 'Empty response body.'; return }
  target.append(highlightJson(json))
}

export function formatDuration(ms) {
  return ms >= 1000
    ? (ms / 1000).toFixed(1) + ' s'
    : new Intl.NumberFormat(undefined, {maximumFractionDigits: 0}).format(Math.round(ms)) + ' ms'
}

export function formatSize(bytes) {
  return bytes < 1024 ? bytes + ' B' : bytes < 1024 ** 2 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1024 ** 2).toFixed(1) + ' MB'
}

export function renderHeaders(target, response) {
  const rows = response.headers.map(line => {
    const i = line.indexOf(':')
    return i < 0 ? [line, ''] : [line.slice(0, i), line.slice(i + 1).trimStart()]
  })
  target.append(makeTable('response-headers', ['Name', 'Value'], rows))
}

export function responseView(tab) {
  const output = document.querySelector('#responseOutput')
  const status = document.querySelector('#responseStatus')
  const label = document.querySelector('#responseLabel')
  const meta = document.querySelector('#responseMeta')
  const send = document.querySelector('#send')
  const {response, busy, responseError} = tab
  let responseTab = tab.responseTab === 'Timeline' ? 'Overview' : (tab.responseTab ?? 'Body')
  if (responseTab === 'Table' && !tableData(response)) responseTab = 'Body'
  const keys = send.querySelector('kbd')
  const sendLabel = send.querySelector('#sendLabel')
  if (sendLabel) sendLabel.textContent = busy ? 'Sending…' : 'Send'
  else send.firstChild.textContent = busy ? 'Sending… ' : 'Send '
  keys.hidden = !!busy
  send.disabled = !!busy
  const cancel = document.querySelector('#cancelSend')
  if (cancel) cancel.hidden = !busy
  for (const id of ['copyResponse', 'saveResponse', 'findResponse']) {
    const b = document.getElementById(id)
    if (b) b.disabled = !!busy || !response
  }
  const tableTab = document.getElementById('response-tab-Table')
  if (tableTab) tableTab.hidden = !tableData(response)
  output.setAttribute('aria-labelledby', 'response-tab-' + responseTab)
  for (const button of document.querySelectorAll('#responseTabs button')) {
    button.setAttribute('aria-selected', String(button.dataset.view === responseTab))
    button.tabIndex = button.dataset.view === responseTab ? 0 : -1
    if(button.dataset.view==='Tests'){
      const total=tab.testResults?.length??0
      const failed=tab.testResults?.filter(result=>result.state==='fail').length??0
      button.textContent=total?'Tests ('+(failed?failed+' failed':total)+')':'Tests'
      button.classList.toggle('test-failed',failed>0)
    }
  }
  label.hidden = !busy && !!response
  label.textContent = busy ? 'Sending…' : 'Response'
  status.hidden = !!busy || !response
  meta.textContent = ''
  if (busy || !response) {
    if (busy || responseError) {
      output.textContent = busy ? 'Waiting for the server…' : responseError
    } else {
      const empty = document.createElement('div')
      empty.className = 'response-empty'
      const title = document.createElement('strong')
      title.textContent = 'Send a request to see its response'
      const hint = document.createElement('span')
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘↵' : 'Ctrl+Enter'
      hint.textContent = 'Press '
      const kbd = document.createElement('kbd')
      kbd.textContent = mod
      hint.append(kbd, ' to send, or paste a cURL command into the URL field.')
      empty.append(title, hint)
      output.replaceChildren(empty)
    }
    return
  }
  const code = Number(response.status.split(' ')[0])
  status.textContent = response.status
  status.className = code >= 400 ? 'failure' : code >= 300 ? 'warning' : 'success'
  const size = formatSize(response.bytes)
  const duration = formatDuration(response.elapsed)
  meta.textContent = duration + ' · ' + size
  output.replaceChildren()
  if (responseTab === 'Headers') renderHeaders(output, response)
  else if (responseTab === 'Raw') output.textContent = bodyText(response)
  else if (responseTab === 'Table') renderTable(output, response)
  else if (responseTab === 'Tests') {
    if (!tab.testResults?.length) output.textContent = 'Add assertions or captures in the request’s Tests tab.'
    else output.append(makeTable('test-table', ['Result', 'Test', 'Detail'], tab.testResults.map(result => {
      const badge = document.createElement('span')
      badge.className = 'badge badge-' + result.state
      badge.textContent = result.state.toUpperCase()
      return [badge, result.name, result.detail ?? '']
    })))
  }
  else if (responseTab === 'Overview') output.append(makeTable('overview-table', ['Property', 'Value'], [
    ['Status line', response.statusLine], ['Total time', duration], ['Response body', size], ['Response headers', response.headers.length]]))
  else renderBody(output, response)
}
