// Pure helpers for k6 load tests: scenario templates, script generation, result summary
export const TEMPLATES = {
  smoke: {label: 'Smoke', hint: '1 user for 10 s, pausing 1 s between requests. Checks the endpoint works under minimal load.', pause: 1, stages: [{seconds: 10, target: 1}], p95: 1000},
  load: {label: 'Load', hint: 'Ramp to 10 users, hold, ramp down. Typical day-to-day traffic.', stages: [{seconds: 10, target: 10}, {seconds: 40, target: 10}, {seconds: 10, target: 0}], p95: 800},
  stress: {label: 'Stress', hint: 'Keep adding users up to 100 to find where the API starts to struggle.', stages: [{seconds: 20, target: 20}, {seconds: 20, target: 50}, {seconds: 20, target: 100}, {seconds: 10, target: 0}], p95: 2000},
  spike: {label: 'Spike', hint: 'Sudden jump from 5 to 100 users, then back. Tests recovery from a burst.', stages: [{seconds: 10, target: 5}, {seconds: 5, target: 100}, {seconds: 20, target: 100}, {seconds: 5, target: 5}, {seconds: 20, target: 5}], p95: 2000},
  soak: {label: 'Soak', hint: '20 users for 5 minutes. Finds slowdowns and leaks over time.', stages: [{seconds: 30, target: 20}, {seconds: 240, target: 20}, {seconds: 30, target: 0}], p95: 800}
}

// stages: [{seconds,target}] apply to EACH request; p95 (ms) and errorRate (%) are optional pass/fail limits
export function validate({stages, p95, errorRate}, count = 1) {
  if (!Array.isArray(stages) || !stages.length || stages.length > 12) throw Error('Add 1–12 stages')
  if (!(count >= 1)) throw Error('Pick at least one request')
  let total = 0, peak = 0
  for (const {seconds, target} of stages) {
    if (!Number.isInteger(seconds) || seconds < 1) throw Error('Each stage needs a duration of at least 1 second')
    if (!Number.isInteger(target) || target < 0 || target > 1000) throw Error('Users per stage must be 0–1000')
    total += seconds; peak = Math.max(peak, target)
  }
  if (peak === 0) throw Error('At least one stage must have a user')
  if (total > 3600) throw Error('Total duration is limited to 1 hour')
  if (peak * count > 1000) throw Error(`${count} requests × ${peak} users is ${peak * count}; keep the total at 1000 or less`)
  if (p95 != null && !(Number.isFinite(p95) && p95 > 0)) throw Error('Slow limit must be above 0 ms')
  if (errorRate != null && !(Number.isFinite(errorRate) && errorRate >= 0 && errorRate <= 100)) throw Error('Error limit must be 0–100%')
}

// k6 takes one value per header name, so repeated headers are combined instead of keeping only the last
function joinHeaders(headers) {
  const joined = new Map()
  for (const [name, value] of headers) {
    const key = name.toLowerCase(), seen = joined.get(key)
    if (seen) seen[1] += (key === 'cookie' ? '; ' : ', ') + value
    else joined.set(key, [name, value])
  }
  return Object.fromEntries(joined.values())
}

// Two runs are comparable only when they sent the same requests through the same stages.
export const runSignature = (requests, stages, pause) => JSON.stringify([requests.map(q => [q.method, q.url]), stages.map(s => [s.seconds, s.target]), ...(pause ? [pause] : [])])

// requests: resolved [{method,url,headers,body}]. Each runs as its own k6 scenario, all at the same time.
export function k6Script(requests, scenario) {
  if (!Array.isArray(requests)) requests = [requests]
  validate(scenario, requests.length)
  if(requests.some(r=>r.bytes))throw Error('Multipart load tests are not supported yet. Send multipart requests in the request editor.')
  const {stages, p95, errorRate, pause} = scenario, many = requests.length > 1, thresholds = {}
  const ids = requests.map((_, i) => 'r' + (i + 1))
  if (!many) {
    if (p95 != null) thresholds.http_req_duration = [`p(95)<${p95}`]
    if (errorRate != null) thresholds.http_req_failed = [`rate<=${errorRate / 100}`]
  } else for (const id of ids) { // a threshold is what makes k6 export the per-request sub-metrics
    thresholds[`http_req_duration{req:${id}}`] = [p95 != null ? `p(95)<${p95}` : 'max>=0']
    thresholds[`http_req_failed{req:${id}}`] = [errorRate != null ? `rate<=${errorRate / 100}` : 'rate>=0']
    thresholds[`http_reqs{req:${id}}`] = ['count>=0']
  }
  const steps = stages.map(({seconds, target}) => ({duration: seconds + 's', target}))
  const scenarios = Object.fromEntries(ids.map(id => [id, {executor: 'ramping-vus', startVUs: 1, stages: steps, exec: id}]))
  const list = requests.map(({method, url, headers, body}) => ({method, url, body, headers: joinHeaders(headers)}))
  return `import http from 'k6/http'
import {check${pause ? ',sleep' : ''}} from 'k6'
export const options=${JSON.stringify({scenarios, thresholds})}
const R=${JSON.stringify(list)}
function run(i){
  const q=R[i],tags={req:'r'+(i+1)}
  const r=http.request(q.method,q.url,q.body,{headers:q.headers,tags,redirects:0})
  check(r,{'status < 400':r=>r.status<400},tags)${pause ? `\n  sleep(${Number(pause)})` : ''}
}
${ids.map((id, i) => `export function ${id}(){run(${i})}`).join('\n')}
`
}

// Turns k6's --summary-export JSON into plain numbers, a verdict and short findings.
// names: labels of the requests in order; when more than one, rows has one entry per request.
export function summarize(json, names = []) {
  const data = typeof json === 'string' ? JSON.parse(json) : json
  // Legacy --summary-export uses flat metrics with boolean "true" meaning
  // crossed; handleSummary/newer summaries may use values and {ok:boolean}.
  const m = Object.fromEntries(Object.entries(data.metrics??{}).map(([key,metric])=>[key,{...metric,...(metric.values??{})}]))
  const latencyOf = d => ({min: d?.min ?? 0, avg: d?.avg ?? 0, med: d?.med ?? 0, p90: d?.['p(90)'] ?? 0, p95: d?.['p(95)'] ?? 0, max: d?.max ?? 0})
  const requests = m.http_reqs?.count ?? 0
  const failed = (m.http_req_failed?.value ?? m.http_req_failed?.rate ?? 0) * 100
  const checks = m.checks ? (m.checks.value ?? m.checks.rate ?? 0) * 100 : null
  const label = metric => { const id = /\{req:(r\d+)\}/.exec(metric)?.[1]; return id && names.length > 1 ? names[+id.slice(1) - 1] : '' }
  const crossed = Object.entries(m).flatMap(([metric, v]) => Object.entries(v.thresholds ?? {}).filter(([, outcome]) => outcome === true || outcome?.ok === false).map(([name]) => (label(metric) ? label(metric) + ': ' : '') + name))
  const latency = latencyOf(m.http_req_duration)
  const rows = names.length > 1 ? names.map((name, i) => {
    const id = `{req:r${i + 1}}`, c = m['http_reqs' + id]
    return {name, requests: c?.count ?? 0, rps: c?.rate ?? 0, failed: (m['http_req_failed' + id]?.value ?? m['http_req_failed' + id]?.rate ?? 0) * 100, latency: latencyOf(m['http_req_duration' + id])}
  }) : []
  const notes = []
  if (!requests) notes.push('No requests completed.')
  else {
    notes.push(`Half of the requests finished within ${ms(latency.med)}; 95% within ${ms(latency.p95)}.`)
    notes.push(failed ? `${pct(failed)} of requests failed (connection error or HTTP 4xx/5xx).` : 'No failed requests.')
    if (latency.max > latency.p95 * 3 && latency.max > 100) notes.push(`The slowest request took ${ms(latency.max)}, far above the typical case.`)
    const slow = rows.filter(x => x.requests).sort((a, b) => b.latency.p95 - a.latency.p95)[0]
    if (slow) notes.push(`Slowest request: ${slow.name} (95% within ${ms(slow.latency.p95)}).`)
    for (const x of rows) if (x.failed) notes.push(`${x.name}: ${pct(x.failed)} failed.`)
  }
  for (const name of crossed) notes.push(`Limit broken: ${name}.`)
  if(data.thresholdFailed && !crossed.length)notes.push('k6 reported a failed threshold.')
  const status = !requests || rows.some(row=>!row.requests) || crossed.length || data.thresholdFailed ? 'fail' : failed > 0 ? 'warn' : 'pass'
  return {status, requests, rps: m.http_reqs?.rate ?? 0, failed, checks, iterations: m.iterations?.count ?? 0, vusMax: m.vus_max?.value ?? 0, latency, rows, notes}
}
// Change from a previous summary to this one; bad = got worse (slower, less throughput, more failures)
export function compareRuns(prev, cur) {
  const change = (a, b) => a ? (b - a) / a * 100 : 0
  const out = [], p95 = change(prev.latency.p95, cur.latency.p95), rps = change(prev.rps, cur.rps)
  const say = v => (v > 0 ? '+' : '') + Math.round(v) + '%'
  if (Math.abs(p95) >= 5) out.push({text: `p95 ${say(p95)}`, bad: p95 > 0})
  if (Math.abs(rps) >= 5) out.push({text: `throughput ${say(rps)}`, bad: rps < 0})
  if (Math.abs(cur.failed - prev.failed) >= 0.5) out.push({text: `failed ${cur.failed > prev.failed ? 'up' : 'down'} from ${pct(prev.failed)} to ${pct(cur.failed)}`, bad: cur.failed > prev.failed})
  return out
}
// 0 stays 0; tiny non-zero rates must not round to a misleading 0.0%
export const pct = v => v === 0 ? '0%' : v < 0.01 ? '<0.01%' : v < 1 ? v.toFixed(2) + '%' : v.toFixed(1) + '%'
export const ms = v => v >= 1000 ? (v / 1000).toFixed(2) + ' s' : v >= 10 ? Math.round(v) + ' ms' : v.toFixed(1) + ' ms'
