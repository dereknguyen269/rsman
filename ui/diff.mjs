// Line diff that returns aligned rows: {a, b, type} with type same | del (only in A) | add (only in B) | chg.
const MAX_CELLS = 16_000_000

// Lines are matched by their JSON key (text before the colon), so a changed value pairs with its old value instead of scattering.
const keyOf = line => { const i = line.indexOf('":'); return (i >= 0 ? line.slice(0, i + 1) : line).trim() }
const sameLine = (x, y) => x.trim().replace(/,$/, '') === y.trim().replace(/,$/, '')
export function diffRows(a, b) {
  const ka = a.map(keyOf), kb = b.map(keyOf)
  let start = 0
  while (start < a.length && start < b.length && ka[start] === kb[start]) start++
  let endA = a.length, endB = b.length
  while (endA > start && endB > start && ka[endA - 1] === kb[endB - 1]) { endA--; endB-- }
  const both = (x, y) => ({a: x, b: y, type: sameLine(x, y) ? 'same' : 'chg'})
  const rows = []
  for (let i = 0; i < start; i++) rows.push(both(a[i], b[i]))
  let dels = [], adds = []
  const flush = () => {
    const pairs = Math.min(dels.length, adds.length)
    for (let i = 0; i < pairs; i++) rows.push({a: dels[i], b: adds[i], type: 'chg'})
    for (const line of dels.slice(pairs)) rows.push({a: line, type: 'del'})
    for (const line of adds.slice(pairs)) rows.push({b: line, type: 'add'})
    dels = []; adds = []
  }
  const n = endA - start, m = endB - start
  if ((n + 1) * (m + 1) > MAX_CELLS) { // shortcut: too big for LCS, so the middle is shown as one changed block
    dels = a.slice(start, endA); adds = b.slice(start, endB); flush()
  } else {
    const w = m + 1
    const lcs = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      lcs[i * w + j] = ka[start + i] === kb[start + j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1])
    let i = 0, j = 0
    while (i < n || j < m) {
      if (i < n && j < m && ka[start + i] === kb[start + j]) { flush(); rows.push(both(a[start + i], b[start + j])); i++; j++ }
      else if (j >= m || (i < n && lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) dels.push(a[start + i++])
      else adds.push(b[start + j++])
    }
    flush()
  }
  for (let i = endA, j = endB; i < a.length; i++, j++) rows.push(both(a[i], b[j]))
  return rows
}
