import {ms, pct} from './k6.mjs'

// Draws a load-test result onto a canvas (no DOM capture, so it works in any webview) and returns a PNG blob.
export function resultPng(summary, meta, title) {
  const css = getComputedStyle(document.documentElement), v = (n, d) => css.getPropertyValue(n).trim() || d
  const C = {bg: v('--bg', '#fff'), card: v('--surface', '#f6f7f9'), text: v('--text', '#111'), muted: v('--muted', '#666'), line: v('--border', '#ddd'), accent: v('--accent', '#2457d6'),
    pass: v('--green', '#16794c'), warn: v('--amber', '#b7791f'), fail: v('--red', '#c0262d')}
  const W = 960, P = 32, l = summary.latency, rows = summary.rows ?? []
  const H = P * 2 + 70 + summary.notes.length * 20 + 190 + (rows.length ? 40 + rows.length * 26 : 0) + 40 + 6 * 24
  const S = 2, canvas = document.createElement('canvas'); canvas.width = W * S; canvas.height = H * S
  const g = canvas.getContext('2d'); g.scale(S, S)
  const font = (size, w = 400, mono) => g.font = `${w} ${size}px ${mono ? 'ui-monospace,Menlo,monospace' : 'system-ui,-apple-system,Segoe UI,sans-serif'}`
  const text = (s, x, y, color, align = 'left') => { g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y) }
  const box = (x, y, w, h, fill = C.card) => { g.beginPath(); g.roundRect(x, y, w, h, 8); g.fillStyle = fill; g.fill(); g.strokeStyle = C.line; g.stroke() }
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H); g.textBaseline = 'alphabetic'
  let y = P + 16
  font(20, 700); text(title, P, y, C.text)
  font(12); text(new Date().toLocaleString(), W - P, y, C.muted, 'right')
  y += 26
  const label = {pass: 'Looks healthy', warn: 'Some requests failed', fail: 'Needs attention'}[summary.status]
  font(14, 700); text(label, P, y, C[summary.status]); const lw = g.measureText(label).width
  font(13); const target = meta.requests.length > 1 ? `${meta.requests.length} requests in parallel` : `${meta.requests[0].method} ${meta.requests[0].url}`
  text(target.length > 90 ? target.slice(0, 89) + '…' : target, P + lw + 14, y, C.muted); y += 12
  for (const n of summary.notes) { y += 20; font(13); text('• ' + n, P, y, C.text) }
  y += 22
  const tiles = [['requests', summary.requests.toLocaleString()], ['per second', summary.rps.toFixed(1)], ['failed', pct(summary.failed), summary.failed ? C.fail : C.pass],
    ['typical (median)', ms(l.med)], ['slow (95th pct)', ms(l.p95)], ['peak users', String(summary.vusMax)]], tw = (W - P * 2 - 16) / 3
  tiles.forEach(([name, val, color], i) => {
    const x = P + (i % 3) * (tw + 8), ty = y + Math.floor(i / 3) * 78
    box(x, ty, tw, 70); font(24, 700); text(val, x + 14, ty + 34, color ?? C.text); font(12); text(name, x + 14, ty + 56, C.muted)
  })
  y += 170
  if (rows.length) {
    font(14, 700); text('By request', P, y, C.text); y += 12
    const cols = [P, 470, 560, 650, 750, 850]
    font(12, 600); ['Request', 'Requests', 'Per sec', 'Median', 'p95', 'Failed'].forEach((h, i) => text(h, cols[i], y + 14, C.muted)); y += 20
    for (const r of rows) {
      y += 26; font(12); text(r.name.length > 52 ? r.name.slice(0, 51) + '…' : r.name, cols[0], y - 8, C.text)
      ;[r.requests.toLocaleString(), r.rps.toFixed(1), ms(r.latency.med), ms(r.latency.p95)].forEach((s, i) => text(s, cols[i + 1], y - 8, C.text))
      text(pct(r.failed), cols[5], y - 8, r.failed ? C.fail : C.pass)
    }
    y += 24
  }
  font(14, 700); text('Response time' + (rows.length ? ' (all requests)' : ''), P, y, C.text); y += 8
  const scale = Math.max(l.p95 * 1.25, l.med, 0.001), bx = P + 90, bw = W - P * 2 - 90 - 80
  for (const [name, key] of [['Fastest', 'min'], ['Average', 'avg'], ['Median', 'med'], ['90th pct', 'p90'], ['95th pct', 'p95'], ['Slowest', 'max']]) {
    y += 24; font(12); text(name, P, y, C.text)
    g.fillStyle = C.card; g.fillRect(bx, y - 10, bw, 10)
    g.fillStyle = C.accent; g.fillRect(bx, y - 10, Math.min(1, Math.max(0.01, l[key] / scale)) * bw, 10)
    font(12, 400, true); text(ms(l[key]), W - P, y, C.text, 'right')
  }
  return new Promise((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(Error('Could not render image')), 'image/png'))
}
