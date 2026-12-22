import {renderBody, renderTable, renderHeaders, tableData, formatSize, formatDuration, bodyLines, highlightJson} from './response.mjs'
import {diffRows} from './diff.mjs'

const VIEWS = ['Body', 'Table', 'Headers']
const MAX_PINS = 10

// Side-by-side response viewer: pick another open tab (live) or a pinned snapshot to read next to the current response.
export function createCompare({getTabs, getCurrent, nameOf, toast, redrawMain}) {
  const $ = id => document.getElementById(id)
  const panes = document.querySelector('.panes')
  const pane = $('comparePane'), toggle = $('compareToggle'), picker = $('compareSource')
  const output = $('compareOutput'), meta = $('compareMeta'), status = $('compareStatus')
  const viewButtons = $('compareViews')
  const pins = []
  const mainOut = $('responseOutput'), diffButton = $('compareDiff'), diffInfo = $('compareDiffInfo')
  const LINE = 20, MAX_LINES = 20000
  let on = false, source = null, view = 'Body', diffOn = false, hunks = [], hunkAt = -1, syncing = false

  const choices = () => [
    ...getTabs().filter(t => t !== getCurrent()).map(t => ({ref: t, label: 'Tab: ' + nameOf(t)})),
    ...pins.map(p => ({ref: p, label: 'Pinned: ' + p.label}))
  ]

  function refresh() {
    if (!on) return
    const list = choices()
    if (!list.some(c => c.ref === source)) source = list.find(c => c.ref.response)?.ref ?? list[0]?.ref ?? null
    picker.replaceChildren(...list.map((c, i) => new Option(c.label, i, false, c.ref === source)))
    picker.disabled = !list.length
    for (const b of viewButtons.children) b.setAttribute('aria-selected', String(b.dataset.view === view))
    draw()
    applyDiff()
  }

  function draw() {
    output.replaceChildren()
    status.hidden = true
    meta.textContent = ''
    const response = source?.response
    if (!source) { output.textContent = 'Open a second request, or pin the current response with “Pin current”, then choose it above.'; return }
    if (source.busy) { output.textContent = 'Waiting for the server…'; return }
    if (!response) { output.textContent = source.responseError || 'No response yet. Send that request first.'; return }
    const code = Number(response.status.split(' ')[0])
    status.hidden = false
    status.textContent = response.status
    status.className = code >= 400 ? 'failure' : code >= 300 ? 'warning' : 'success'
    meta.textContent = formatDuration(response.elapsed) + ' · ' + formatSize(response.bytes)
    if (view === 'Headers') renderHeaders(output, response)
    else if (view === 'Table' && tableData(response)) renderTable(output, response)
    else renderBody(output, response)
  }


  function lineNode(text, type) {
    const div = document.createElement('div')
    div.className = 'diff-line' + (type ? ' diff-' + type : '')
    if (type === 'gap') div.textContent = ' '
    else if (text === '') div.textContent = ' '
    else div.append(highlightJson(text))
    return div
  }

  function applyDiff() {
    hunks = []; hunkAt = -1
    diffInfo.textContent = ''
    $('compareNext').disabled = $('comparePrev').disabled = true
    const current = getCurrent()
    const a = current?.response, b = source?.response
    const mainIsBody = (current?.responseTab ?? 'Body') === 'Body'
    const active = diffOn && on && view === 'Body' && mainIsBody && a && b && !current.busy && !source.busy
    if (mainOut.classList.contains('diffing')) { mainOut.classList.remove('diffing'); redrawMain() } // drop the previous diff's lines
    mainOut.classList.toggle('diffing', !!active)
    output.classList.toggle('diffing', !!active)
    if (!active) { if (diffOn && on) diffInfo.textContent = 'Switch both panes to Body to see differences'; return }
    const left = bodyLines(a), right = bodyLines(b)
    if (left.length > MAX_LINES || right.length > MAX_LINES) { diffInfo.textContent = 'Too large to diff'; mainOut.classList.remove('diffing'); output.classList.remove('diffing'); return }
    const rows = diffRows(left, right)
    const fragA = document.createDocumentFragment(), fragB = document.createDocumentFragment()
    let changed = 0, inHunk = false
    rows.forEach((row, i) => {
      const different = row.type !== 'same'
      if (different) { changed++; if (!inHunk) hunks.push(i) }
      inHunk = different
      fragA.append(row.a === undefined ? lineNode('', 'gap') : lineNode(row.a, different ? 'del' : ''))
      fragB.append(row.b === undefined ? lineNode('', 'gap') : lineNode(row.b, different ? 'add' : ''))
    })
    mainOut.replaceChildren(fragA)
    output.replaceChildren(fragB)
    diffInfo.textContent = changed ? changed + (changed === 1 ? ' line differs' : ' lines differ') + ' · ' + hunks.length + (hunks.length === 1 ? ' change' : ' changes') : 'Responses are identical'
    $('compareNext').disabled = $('comparePrev').disabled = !hunks.length
  }

  function jump(step) {
    if (!hunks.length) return
    hunkAt = (hunkAt + step + hunks.length) % hunks.length
    const top = Math.max(0, hunks[hunkAt] * LINE - 3 * LINE)
    mainOut.scrollTop = top
    output.scrollTop = top
    diffInfo.textContent = diffInfo.textContent.replace(/^(Change \d+\/\d+ · )?/, `Change ${hunkAt + 1}/${hunks.length} · `)
  }

  for (const [from, to] of [[mainOut, output], [output, mainOut]]) {
    from.addEventListener('scroll', () => {
      if (!from.classList.contains('diffing') || syncing) return
      syncing = true
      to.scrollTop = from.scrollTop
      to.scrollLeft = from.scrollLeft
      syncing = false
    })
  }
  diffButton.onclick = () => {
    diffOn = !diffOn
    diffButton.setAttribute('aria-pressed', String(diffOn))
    if (!diffOn) redrawMain()
    refresh()
  }
  $('compareNext').onclick = () => jump(1)
  $('comparePrev').onclick = () => jump(-1)

  function set(value) {
    on = value
    pane.hidden = !on
    panes.classList.toggle('comparing', on)
    toggle.setAttribute('aria-pressed', String(on))
    if (!on) { mainOut.classList.remove('diffing'); redrawMain() }
    refresh()
  }

  toggle.onclick = () => set(!on)
  $('compareClose').onclick = () => { set(false); toggle.focus() }
  picker.onchange = () => { source = choices()[Number(picker.value)]?.ref ?? null; refresh() }
  viewButtons.onclick = event => {
    const b = event.target.closest('button')
    if (b) { view = b.dataset.view; refresh() }
  }
  $('comparePin').onclick = () => {
    const t = getCurrent()
    if (!t?.response) { toast('Send the current request first, then pin its response', 'info'); return }
    const label = nameOf(t) + ' · ' + new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'})
    pins.unshift({label, response: t.response})
    pins.length = Math.min(pins.length, MAX_PINS)
    source = pins[0]
    if (!on) set(true); else refresh()
    toast('Response pinned', 'info')
  }
  return {refresh, toggle: () => set(!on)}
}
