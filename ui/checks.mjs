const MISSING = Symbol('missing')
const LARGE_NUMBER = Symbol('large number')

function checkedJson(text) {
  return JSON.parse(text, (_key,value,context) =>
    typeof value==='number'&&Number.isInteger(value)&&!Number.isSafeInteger(value)
      ? {[LARGE_NUMBER]:context?.source??null} : value)
}

function largeNumber(value) {
  return value!==null&&typeof value==='object'&&Object.hasOwn(value,LARGE_NUMBER)
}

function exactNumber(value) {
  if (value[LARGE_NUMBER]===null) throw Error('Precision unavailable. Return this large number as a JSON string.')
  return value[LARGE_NUMBER]
}

export const targets = {
  status: {label:'HTTP status', operators:['equals','notEquals','lessThan','atMost','atLeast']},
  time: {label:'Response time (ms)', operators:['lessThan','atMost','atLeast','equals']},
  json: {label:'JSON field', operators:['exists','equals','notEquals','contains','lessThan','atMost','atLeast']}
}
export const operators = {
  exists:'exists', equals:'equals', notEquals:'does not equal', contains:'contains',
  lessThan:'is below', atMost:'is at most', atLeast:'is at least'
}

export function jsonField(root, pointer) {
  if (pointer === '') return root
  if (typeof pointer !== 'string' || !pointer.startsWith('/') || /~(?![01])/g.test(pointer)) {
    throw Error('Use a JSON pointer like /data/id.')
  }
  let value = root
  for (const part of pointer.slice(1).split('/')) {
    const key = part.replaceAll('~1','/').replaceAll('~0','~')
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value,key) ||
        (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key))) return MISSING
    value = value[key]
  }
  return value
}

function compare(left, right, operator) {
  if (operator === 'exists') return left !== MISSING
  if (left === MISSING) return false
  if (operator === 'equals' || operator === 'notEquals') {
    const equal = sameJson(left, right)
    return operator === 'equals' ? equal : !equal
  }
  if (operator === 'contains') {
    if (typeof left === 'string') return typeof right === 'string' && left.includes(right)
    return Array.isArray(left) && left.some(value => sameJson(value, right))
  }
  if (typeof left !== 'number' || typeof right !== 'number') return false
  if (operator === 'lessThan') return left < right
  if (operator === 'atMost') return left <= right
  if (operator === 'atLeast') return left >= right
  return false
}

function sameJson(a, b) {
  if (largeNumber(a)||largeNumber(b)) {
    if (!largeNumber(a)||!largeNumber(b)) return false
    return exactNumber(a)===exactNumber(b)
  }
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key=>Object.hasOwn(b,key)&&sameJson(a[key],b[key]))
}

function expectedValue(raw, numeric) {
  if (numeric) {
    if (String(raw).trim() === '' || !Number.isFinite(Number(raw))) throw Error('Enter a numeric expected value.')
    return Number(raw)
  }
  try { return checkedJson(raw) } catch { return raw }
}

function getHeader(headers, target) {
  for (const header of headers) {
    const at = header.indexOf(':')
    if (at > 0 && header.slice(0,at).toLowerCase() === target.toLowerCase()) return header.slice(at+1).trim()
  }
  return MISSING
}

function variableName(name) {
  if (typeof name !== 'string' || !name.trim() || /[{}]/.test(name)) throw Error('Enter a variable name without braces.')
  return name.trim()
}

export function captureNames(request) {
  return (request.captures ?? []).map(item=>item.name?.trim()).filter(Boolean)
}

export async function evaluate(request, response, {runScript} = {}) {
  const results = [], values = Object.create(null)
  const status = Number(response.status.split(' ')[0])
  let parsed, tried = false
  function bodyJson() {
    if (!tried) {
      tried = true
      try { parsed = checkedJson(response.body) } catch { parsed = MISSING }
    }
    if (parsed === MISSING) throw Error('Response body is not JSON.')
    return parsed
  }
  for (const assertion of request.assertions ?? []) {
    const kind = targets[assertion.target]
    const name = (kind?.label ?? 'Assertion') + (assertion.target === 'json' ? ' ' + (assertion.path || '(root)') : '') +
      ' ' + (operators[assertion.operator] ?? '')
    try {
      if (!Object.hasOwn(targets, assertion.target) || !kind.operators.includes(assertion.operator)) {
        throw Error('Unsupported assertion.')
      }
      const value = assertion.target === 'status' ? status : assertion.target === 'time' ? response.elapsed : jsonField(bodyJson(), assertion.path ?? '')
      const expected = assertion.operator === 'exists' ? undefined : expectedValue(assertion.expected ?? '', assertion.target !== 'json')
      const pass = compare(value, expected, assertion.operator)
      results.push({name, state: pass ? 'pass':'fail', detail: pass?'':value===MISSING?'Field is missing.':assertion.target==='json'?'Field did not match.':'Actual: '+value})
    } catch(error) { results.push({name, state:'fail', detail:error.message}) }
  }
  const script = request.testScript?.trim()
  if (script) {
    if (!runScript) results.push({name:'JavaScript', state:'skip', detail:'Scripts are disabled.'})
    else {
      try {
        let json = null
        try { json = JSON.parse(response.body) } catch {}
        const checks = await runScript(script,{status, timeMs:response.elapsed, headers:response.headers, body:response.body, json})
        results.push(...(checks.length ? checks : [{name:'JavaScript',state:'fail',detail:'Call test(name, check) to record a result.'}]))
      } catch(error) { results.push({name:'JavaScript',state:'fail',detail:error.message}) }
    }
  }
  const statusAccepted = status >= 200 && status < 400 || (request.assertions ?? []).some(check=>check.target==='status')
  for (const capture of request.captures ?? []) {
    const label = 'Capture ' + (capture.name || 'variable')
    if (!statusAccepted || results.some(result=>result.state==='fail')) {
      results.push({name:label,state:'skip',detail:'Captures need an accepted HTTP status and passing checks.'})
      continue
    }
    try {
      const name = variableName(capture.name)
      if (Object.hasOwn(values,name)) throw Error('Duplicate capture name.')
      let value
      if (capture.source === 'header') {
        if (!capture.path?.trim()) throw Error('Enter a response header name.')
        value = getHeader(response.headers,capture.path.trim())
      } else if (capture.source === 'json') value = jsonField(bodyJson(),capture.path ?? '')
      else throw Error('Unsupported capture source.')
      if (value === MISSING) throw Error('Value was not found.')
      if (largeNumber(value)) value=exactNumber(value)
      if (value === null || !['string','number','boolean'].includes(typeof value)) throw Error('Capture a string, number, or boolean.')
      if (typeof value === 'number' && !Number.isSafeInteger(value) && Number.isInteger(value)) throw Error('Capture this large ID as a JSON string to preserve it.')
      values[name] = String(value)
      results.push({name:label,state:'pass',detail:''})
    } catch(error) { results.push({name:label,state:'fail',detail:error.message}) }
  }
  return {results, values:results.some(result=>result.state==='fail')?{}:values}
}
