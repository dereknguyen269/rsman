const encoder = new TextEncoder()

export function readResponse(raw, elapsed) {
  const boundary = raw.indexOf('\n\n')
  const head = boundary < 0 ? raw : raw.slice(0, boundary)
  const body = boundary < 0 ? '' : raw.slice(boundary + 2)
  const [statusLine, ...headers] = head.split('\n')
  const status = statusLine.replace(/^HTTP\/\S+\s+/, '')
  return {status, statusLine, headers, body, elapsed, bytes: encoder.encode(body).length}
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

function renderBody(target, response) {
  const isJson = response.headers.some(line => /^content-type:.*(?:\/|\+)json\b/i.test(line))
  if (!isJson || response.body.length > 1_000_000) {
    target.textContent = response.body || 'Empty response body.'
    return
  }
  let json
  try { json = formatJson(response.body) }
  catch { target.textContent = response.body; return }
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
  target.append(fragment)
}

export function responseView(tab) {
  const output = document.querySelector('#responseOutput')
  const status = document.querySelector('#responseStatus')
  const label = document.querySelector('#responseLabel')
  const meta = document.querySelector('#responseMeta')
  const send = document.querySelector('#send')
  const {response, busy, responseError, responseTab = 'Body'} = tab
  const keys = send.querySelector('kbd')
  send.firstChild.textContent = busy ? 'Sending… ' : 'Send '
  keys.hidden = !!busy
  send.disabled = !!busy
  for (const button of document.querySelectorAll('#responseTabs button')) {
    button.setAttribute('aria-pressed', button.dataset.view === responseTab)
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
    output.textContent = busy ? 'Waiting for the server…' : responseError || 'Send a request to see its response.'
    return
  }
  const code = Number(response.status.split(' ')[0])
  status.textContent = response.status
  status.className = code >= 400 ? 'failure' : code >= 300 ? 'warning' : 'success'
  const size = response.bytes < 1024 ? response.bytes + ' B' : (response.bytes / 1024).toFixed(1) + ' KB'
  meta.textContent = response.elapsed + ' ms · ' + size
  output.replaceChildren()
  if (responseTab === 'Headers') output.textContent = [response.statusLine, ...response.headers].join('\n')
  else if (responseTab === 'Raw') output.textContent = response.body
  else if (responseTab === 'Tests') output.textContent = tab.testResults?.length
    ? tab.testResults.map(result=>result.state.toUpperCase()+'  '+result.name+(result.detail?'\n      '+result.detail:'')).join('\n')
    : 'Add assertions or captures in the request’s Tests tab.'
  else if (responseTab === 'Timeline') output.textContent = 'Total request time  ' + response.elapsed + ' ms\nResponse body       ' + size
  else renderBody(output, response)
}
