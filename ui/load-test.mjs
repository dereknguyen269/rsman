import {redactUrl,secretValues,redactText} from './privacy.mjs'
import {TEMPLATES, k6Script, summarize, compareRuns, runSignature, ms, pct} from './k6.mjs'
import {icon} from './icons.mjs'
import {resultPng} from './load-export.mjs'

const KEY = 'rsman.loadRuns.v2', MAX_RUNS = 30
const $ = s => document.querySelector(s)
function el(tag, text = '', cls = '', parent) {
  const e = document.createElement(tag)
  if (text) e.textContent = text
  if (cls) e.className = cls
  parent?.append(e)
  return e
}
const number = input => input.value.trim() === '' ? null : +input.value

// invoke: Tauri invoke; targets(): [{name,meta,request}] that can be picked (first one is preselected);
// build(request): resolved {method,url,headers,body}. History keeps only unresolved name/method/url, so no secrets.
export function createLoadTest({invoke, targets, build, envName, storage=localStorage}) {
const loadRuns = () => { try { return JSON.parse(storage.getItem(KEY)) ?? [] } catch { return [] } }
const saveRuns = runs => { try { storage.setItem(KEY, JSON.stringify(runs.slice(0, MAX_RUNS))) } catch {} }

  const view = $('#loadView'), status = $('#loadStatus'), result = $('#loadResult'), running = $('#loadRunning'), runningDetail = $('#loadRunningDetail')
  let list = [], picked = new Set([0]), template = 'load', stages = structuredClone(TEMPLATES.load.stages), runId = null

  $('#loadP95').value = TEMPLATES.load.p95; $('#loadErr').value = 5

  function state({text, setup = false, install = false, run = false, stop = false}) {
    status.textContent = text
    $('#loadSetup').hidden = !setup; $('#loadSetup').inert = stop; // locked, not hidden, while running so the page does not jump
    $('#loadInstall').hidden = !install; $('#loadRun').hidden = !run; $('#loadCancel').hidden = !stop
  }
  function pick(key) {
    template = key
    if (TEMPLATES[key]) { stages = structuredClone(TEMPLATES[key].stages); $('#loadP95').value = TEMPLATES[key].p95; $('#loadErr').value = 5 }
    drawSetup()
  }
  // targets: [{name, method, group, request}]; rows are updated in place so scroll and focus survive a click
  let boxes = new Map(), groupBoxes = [], targetPage=0
  const TARGET_PAGE=100
  const visible = () => {
    const words = $('#loadFilter').value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return list.map((t, i) => i).filter(i => words.every(word=>[list[i].name,list[i].group,list[i].method,list[i].request.url].join(' ').toLowerCase().includes(word)))
  }
  function syncTargets() {
    for (const [i, c] of boxes) { c.checked = picked.has(i); c.closest('.load-target').classList.toggle('on', c.checked) }
    for (const {box, idxs} of groupBoxes) {
      const n = idxs.filter(i => picked.has(i)).length
      box.checked = n === idxs.length; box.indeterminate = n > 0 && n < idxs.length
    }
    $('#loadCount').textContent = `${picked.size} of ${list.length} selected`
  }
  function change(idxs, on) { for (const i of idxs) on ? picked.add(i) : picked.delete(i); syncTargets(); drawScenarioSummary() }
  function drawTargets() {
    const box = $('#loadTargetList'); box.replaceChildren(); boxes = new Map(); groupBoxes = []
    $('#loadFilter').hidden = list.length <= 6
    const matches=visible(), groups = new Map()
    for (const i of matches) { const g = list[i].group; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i) }
    const ordered=[...groups.values()].flat()
    targetPage=Math.max(0,Math.min(targetPage,Math.ceil(ordered.length/TARGET_PAGE)-1))
    const start=targetPage*TARGET_PAGE, pageIds=new Set(ordered.slice(start,start+TARGET_PAGE))
    for (const [group, idxs] of groups) {
      const pageRows=idxs.filter(i=>pageIds.has(i));if(!pageRows.length)continue
      if (group || groups.size > 1) {
        const head = el('label', '', 'load-group', box), c = el('input', '', '', head); c.type = 'checkbox'
        c.setAttribute('aria-label', 'Select all matching in ' + (group || 'ungrouped'))
        c.onchange = () => change(idxs, c.checked)
        el('span', group || 'Ungrouped', '', head); el('small', String(idxs.length), '', head)
        groupBoxes.push({box: c, idxs})
      }
      for (const i of pageRows) {
        const row = el('label', '', 'load-target', box), c = el('input', '', '', row); c.type = 'checkbox'
        c.onchange = () => change([i], c.checked)
        el('code', list[i].method, 'method', row).dataset.method = list[i].method
        el('span', list[i].name, 'grow', row).title = list[i].name
        boxes.set(i, c)
      }
    }
    if (!groups.size) el('p', 'No requests match.', 'empty-hint', box)
    $('#loadTargetPages').hidden=matches.length<=TARGET_PAGE
    $('#loadPageInfo').textContent=matches.length?(start+1)+'–'+Math.min(start+TARGET_PAGE,matches.length)+' of '+matches.length.toLocaleString()+' matching':'0 matching'
    $('#loadPrevious').disabled=targetPage===0;$('#loadNext').disabled=start+TARGET_PAGE>=matches.length
    box.scrollTop=0
    $('#loadTargets').hidden = !list.length
    syncTargets()
  }
  $('#loadFilter').oninput = ()=>{targetPage=0;drawTargets()}
  $('#loadPrevious').onclick=()=>{targetPage--;drawTargets()}
  $('#loadNext').onclick=()=>{targetPage++;drawTargets()}
  $('#loadAll').onclick = () => change(visible(), true)
  $('#loadNone').onclick = () => change(visible(), false)
  // users-over-time sketch of the stages, with a one-line summary
  function drawRamp() {
    const box = $('#loadRamp'); box.replaceChildren()
    const ok = stages.every(s => s.seconds >= 1 && s.target >= 0)
    if (!ok) return
    const total = stages.reduce((n, s) => n + s.seconds, 0), peak = Math.max(1, ...stages.map(s => s.target)), n = Math.max(1, picked.size)
    let t = 0
    const pts = [[0, 1], ...stages.map(s => [t += s.seconds, s.target])].map(([x, y]) => `${(x / total * 300).toFixed(1)},${(60 - y / peak * 54).toFixed(1)}`)
    box.innerHTML = `<svg viewBox="0 0 300 64" preserveAspectRatio="none" role="img" aria-label="Users over time"><polygon points="0,60 ${pts.join(' ')} 300,60"/><polyline points="${pts.join(' ')}"/></svg>`
    const dur = total >= 120 ? Math.round(total / 60) + ' min' : total + ' s'
    el('p', `${dur} total · peak ${peak} user${peak === 1 ? '' : 's'}` + (n > 1 ? ` × ${n} requests = ${peak * n} users` : ''), 'empty-hint', box)
  }
  const usersNote = () => picked.size > 1 ? `Users are per request: ${picked.size} requests run in parallel, each with the users below.` : ''
  function drawTemplates() {
    const box = $('#loadTemplates'); box.replaceChildren()
    for (const [key, t] of Object.entries({...TEMPLATES, custom: {label: 'Custom'}})) {
      const b = el('button', t.label, '', box); b.type = 'button'; b.setAttribute('aria-pressed', key === template); if (key === template) b.classList.add('active')
      b.onclick = () => key === 'custom' ? (template = 'custom', drawSetup()) : pick(key)
    }
    $('#loadHint').textContent = TEMPLATES[template]?.hint ?? 'Edit the stages below: each stage moves the number of virtual users to its target over its duration.'
  }
  function drawScenarioSummary(){
    $('#loadStagesNote').textContent = usersNote()
    const label=$('#loadStages .head span:nth-child(3)')
    if(label)label.textContent='Users at end of stage'+(picked.size>1?' (per request)':'')
    drawRamp()
  }
  function drawSetup() {
    drawTemplates()
    const rows = $('#loadStages'); rows.replaceChildren()
    if (stages.length) { const h = el('div', '', 'load-stage head', rows); el('span', '', '', h); el('span', 'Duration (seconds)', '', h); el('span', 'Users at end of stage' + (picked.size > 1 ? ' (per request)' : ''), '', h) }
    stages.forEach((s, i) => {
      const row = el('div', '', 'load-stage', rows)
      el('span', 'Stage ' + (i + 1), '', row)
      for (const [key, name, max] of [['seconds', 'Duration (s)', 3600], ['target', 'Target users', 1000]]) {
        const input = el('input', '', '', row); input.type = 'number'; input.min = key === 'seconds' ? 1 : 0; input.max = max; input.value = Number.isFinite(s[key]) ? s[key] : ''; input.setAttribute('aria-label', `Stage ${i + 1} ${name}`)
        input.oninput = () => { s[key] = input.value === '' ? NaN : +input.value; if (template !== 'custom' && TEMPLATES[template]) { template = 'custom'; drawTemplates() } drawRamp() }
      }
      const x = el('button', '', 'icon-btn', row); x.type = 'button'; x.setAttribute('aria-label', 'Remove stage ' + (i + 1)); x.innerHTML = icon('x', 14); x.disabled = stages.length === 1
      x.onclick = () => { stages.splice(i, 1); template = 'custom'; drawSetup() }
    })
    drawScenarioSummary()
  }
  $('#loadAddStage').onclick = () => { stages.push({seconds: 10, target: stages.at(-1)?.target ?? 10}); template = 'custom'; drawSetup() }

  let shown = null
  // while a run is in flight the result pane shows a spinner instead of the empty hint or a stale result;
  // hideRunning() puts back whichever was there if the run is stopped or fails
  function showRunning() {
    runningDetail.textContent = 'Results will appear here when it finishes.'
    result.hidden = true; $('#loadEmpty').hidden = true; running.hidden = false
  }
  function hideRunning() {
    running.hidden = true
    result.hidden = !shown; $('#loadEmpty').hidden = !!shown
  }
  async function exportResult(kind) {
    if (!shown) return
    const {summary, meta} = shown, name = 'load-test-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
    try {
      let path = ''
      if (kind === 'json') {
        const text = JSON.stringify({exportedAt: new Date().toISOString(), requests: meta.requests, summary}, null, 2)
        path = await save(name + '.json', text, new Blob([text], {type: 'application/json'}))
      } else {
        const blob = await resultPng(summary, meta, 'Load test · ' + (meta.requests.length > 1 ? meta.requests.length + ' requests' : meta.requests[0].name))
        path = await save(name + '.png', '', blob, new Uint8Array(await blob.arrayBuffer()))
      }
      if (path) status.textContent = 'Saved ' + path
    } catch (e) { status.textContent = 'Export failed: ' + (e.message ?? e) }
  }
  async function save(filename, content, blob, bytes) {
    if (invoke) return invoke('save_response', {filename, content, bytes: bytes ? Array.from(bytes) : null})
    const a = el('a', '', '', document.body); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000); return 'to downloads'
  }
  function stat(parent, name, value, tone = '') { const c = el('div', '', 'load-stat ' + tone, parent); el('strong', value, '', c); el('span', name, '', c) }
  function showResult(summary, meta) {
    running.hidden = true
    result.replaceChildren(); result.hidden = false; $('#loadEmpty').hidden = true
    shown = {summary, meta}
    const bar = el('div', '', 'load-export', result)
    for (const [label, kind] of [['Export JSON', 'json'], ['Export image', 'png']]) {
      const b = el('button', label, 'with-icon', bar); b.type = 'button'; b.insertAdjacentHTML('afterbegin', icon('download', 14)); b.onclick = () => exportResult(kind)
    }
    const head = el('div', '', 'load-verdict ' + summary.status, result)
    el('span', {pass: '✓', warn: '!', fail: '✕'}[summary.status], 'verdict-icon', head)
    const info = el('div', '', 'verdict-text', head)
    el('strong', {pass: 'Looks healthy', warn: 'Some requests failed', fail: 'Needs attention'}[summary.status], '', info)
    el('small', meta.requests.length > 1 ? `${meta.requests.length} requests in parallel` : `${meta.requests[0].method} ${meta.requests[0].url}`, '', info)
    if (meta.previous) {
      const diff = compareRuns(meta.previous, summary), line = el('p', '', 'load-delta', result)
      line.append('vs previous run: ')
      if (!diff.length) line.append('about the same')
      diff.forEach((d, i) => { if (i) line.append(' · '); el('span', d.text, d.bad ? 'bad' : 'good', line) })
    }
    const notes = el('ul', '', 'load-notes', result); for (const n of summary.notes) el('li', n, '', notes)
    const grid = el('div', '', 'load-stats', result), l = summary.latency
    stat(grid, 'requests', summary.requests.toLocaleString())
    stat(grid, 'per second', summary.rps.toFixed(1))
    stat(grid, 'failed', pct(summary.failed), summary.failed ? 'bad' : 'good')
    stat(grid, 'typical (median)', ms(l.med))
    stat(grid, 'slow (95th pct)', ms(l.p95))
    stat(grid, 'peak users', String(summary.vusMax))
    if (summary.rows.length) {
      const card = el('section', '', 'load-card', result); el('h3', 'By request', '', card)
      const t = el('table', '', 'load-table', card), hr = el('tr', '', '', el('thead', '', '', t))
      for (const h of ['Request', 'Requests', 'Per sec', 'Median', 'p95', 'Failed']) el('th', h, '', hr)
      const body = el('tbody', '', '', t)
      for (const x of summary.rows) {
        const tr = el('tr', '', '', body); el('td', x.name, '', tr)
        for (const v of [x.requests.toLocaleString(), x.rps.toFixed(1), ms(x.latency.med), ms(x.latency.p95)]) el('td', v, '', tr)
        el('td', pct(x.failed), x.failed ? 'bad' : 'good', tr)
      }
    }
    const card = el('section', '', 'load-card', result); el('h3', summary.rows.length ? 'Response time (all requests)' : 'Response time', '', card)
    const bars = el('div', '', 'load-bars', card), scale = Math.max(l.p95 * 1.25, l.med, 0.001) // so one outlier cannot flatten every other bar
    for (const [name, key, hint] of [['Fastest', 'min'], ['Average', 'avg'], ['Median', 'med', '50% of requests were faster'], ['90th pct', 'p90', '90% of requests were faster'], ['95th pct', 'p95', '95% of requests were faster'], ['Slowest', 'max']]) {
      const row = el('div', '', 'load-bar' + (key === 'p95' ? ' key' : ''), bars); row.title = hint ?? ''
      el('span', name, '', row)
      const track = el('div', '', 'track', row), fill = el('div', '', 'fill', track); fill.style.width = Math.min(100, Math.max(1, l[key] / (scale || 1) * 100)) + '%'; if (l[key] > scale) { fill.classList.add('over'); fill.title = 'Longer than the chart scale (striped bar is cut off)' }
      el('span', ms(l[key]), '', row)
    }
  }

  // runs saved before multi-request support carry name/method/url directly
  const runRequests = run => run.requests ?? [{name: run.name, method: run.method, url: run.url}]
  // most recent older run of the same requests and stages, used for the "vs previous run" line
  const previousOf = (reqs, {stages, pause}, before = Infinity) => loadRuns().find(r => r.at < before && runSignature(runRequests(r), r.scenario.stages, r.scenario.pause) === runSignature(reqs, stages, pause))?.summary
  function drawHistory() {
    const runs = loadRuns(), box = $('#loadRuns'); box.replaceChildren()
    $('#loadHistory').hidden = !runs.length
    for (const run of runs) {
      const row = el('div', '', 'load-run-row', box), b = el('button', '', 'load-run', row); b.type = 'button'
      el('span', run.summary.status === 'pass' ? '✓' : run.summary.status === 'warn' ? '!' : '✕', 'badge ' + run.summary.status, b)
      el('span', new Date(run.at).toLocaleString([], {dateStyle: 'short', timeStyle: 'short'}), '', b)
      el('span', `${runRequests(run).length > 1 ? runRequests(run).length + ' requests' : runRequests(run)[0].name} · ${TEMPLATES[run.template]?.label ?? 'Custom'}`, 'grow', b)
      el('span', `p95 ${ms(run.summary.latency.p95)} · ${run.summary.rps.toFixed(0)}/s`, '', b)
      b.onclick = () => {
        showResult(run.summary, {requests: runRequests(run), previous: previousOf(runRequests(run), run.scenario, run.at)})
        template = run.template; stages = structuredClone(run.scenario.stages)
        $('#loadP95').value = run.scenario.p95 ?? ''; $('#loadErr').value = run.scenario.errorRate ?? ''
        drawSetup(); status.textContent = 'Past run from ' + new Date(run.at).toLocaleString() + '. Settings restored; press Run to repeat.'
      }
      const x = el('button', '', 'icon-btn', row); x.type = 'button'; x.innerHTML = icon('trash', 14)
      x.setAttribute('aria-label', 'Delete this run'); x.title = 'Delete this run'
      x.onclick = () => { saveRuns(loadRuns().filter(r => r.id !== run.id)); drawHistory() }
    }
  }
  $('#loadClear').onclick = () => { saveRuns([]); drawHistory() }

  async function ready(version) {
    if (version) { state({text: version, setup: true, run: true}); drawTargets(); drawSetup() }
    else state({text: 'k6 was not found on this machine.', install: true})
    drawHistory()
  }
  $('#loadInstall').onclick = async () => {
    state({text: 'Installing k6 (Homebrew or winget)… this can take a minute.'})
    try { await ready(await invoke('k6_install')) } catch (e) { state({text: 'Install failed: ' + (e.message ?? e), install: true}) }
  }
  $('#loadCancel').onclick = () => invoke('cancel_request', {requestId: runId})
  $('#loadRun').onclick = async () => {
    const chosen = [...picked].sort((x, y) => x - y).map(i => list[i])
    const scenario = {stages: stages.map(s => ({...s})), p95: number($('#loadP95')), errorRate: number($('#loadErr')), pause: TEMPLATES[template]?.pause}
    let script
    try {
      if (!chosen.length) throw Error('Pick at least one request')
      script = k6Script(chosen.map(t => { try { return build(t.request) } catch (e) { throw Error(`${t.name}: ${e.message}`) } }), scenario)
    } catch (e) { status.textContent = e.message; return }
    runId = 'k6-' + Date.now()
    const total = stages.reduce((n, s) => n + s.seconds, 0)
    state({text: 'Running. Stop ends it early and discards the result.', setup: true, stop: true})
    showRunning()
    const bar = $('#loadProgress'), began = Date.now()
    bar.max = total; bar.hidden = false
    const tick = setInterval(() => {
      const t = (Date.now() - began) / 1000
      bar.value = Math.min(t, total)
      status.textContent = t < total ? `Running… ${Math.floor(t)} s of ${total} s. Stop ends it early and discards the result.` : 'Finishing… letting in-flight requests complete.'
      runningDetail.textContent = t < total ? `${Math.floor(t)} s of ${total} s — results will appear here when it finishes.` : 'Finishing… letting in-flight requests complete.'
    }, 250)
    let text = ''
    try {
      const summary = summarize(await invoke('k6_run', {script, requestId: runId}), chosen.map(t => redactText(t.name,secretValues(t.request))))
      const meta = {requests: chosen.map(t => ({name: redactText(t.name,secretValues(t.request)), method: t.request.method, url: redactUrl(t.request.url,secretValues(t.request))}))}
      const previous = previousOf(meta.requests, scenario)
      saveRuns([{id: runId, at: Date.now(), ...meta, template, scenario, summary}, ...loadRuns()])
      showResult(summary, {...meta, previous}); text = 'Finished.'
    } catch (e) { text = String(e.message ?? e).includes('CANCELLED') ? 'Stopped.' : 'k6 failed: ' + (e.message ?? e) }
    finally { clearInterval(tick); bar.hidden = true; runId = null; hideRunning(); state({text, setup: true, run: true}); drawHistory() }
  }

  return {
    busy:()=>!!runId,
    // Called whenever the page is shown; a run in progress keeps its own state
    async open() {
      if (runId) return
      try {
        if (!invoke) throw Error('Open rsman from its desktop executable.')
        list = targets(); picked = new Set(list.length ? [0] : []); targetPage=0; $('#loadFilter').value=''
        $('#loadEnv').textContent = 'Environment: ' + (envName() || 'none selected (variables like {{name}} will not resolve)')
        let note = list.length ? '' : 'No requests yet. Enter a URL in a request tab or save one first.'
        state({text: 'Checking for k6…'})
        await ready(await invoke('k6_status'))
        if (note) status.textContent += ' · ' + note
      } catch (e) { state({text: 'Could not open load testing: ' + (e.message ?? e)}) }
    }
  }
}
