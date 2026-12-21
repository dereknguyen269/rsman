const LIMIT = 16 * 1024 * 1024
const enc = new TextEncoder()
const quoted = value => {
  if (/[\r\n\0]/.test(value)) throw Error('Multipart names cannot contain line breaks or NUL.')
  return String(value).replaceAll('\\','\\\\').replaceAll('"','%22')
}
export function multipartBody(parts, boundary = 'rsman-'+crypto.randomUUID()) {
  if (!/^[a-zA-Z0-9-]+$/.test(boundary)) throw Error('Invalid multipart boundary.')
  const chunks = []
  let size = 0
  const add = value => {
    const chunk = typeof value === 'string' ? enc.encode(value) : value
    size += chunk.byteLength
    if (size > LIMIT) throw Error('Multipart request exceeds 16 MiB.')
    chunks.push(chunk)
  }
  for (const row of parts ?? []) {
    if (!row.on || !row.key) continue
    add('--'+boundary+'\r\nContent-Disposition: form-data; name="'+quoted(row.key)+'"')
    if (row.kind === 'file') {
      if (!(row.content instanceof Uint8Array) || !row.filename) throw Error('Choose a local file for '+row.key+'. Files are session-only.')
      const mime = /^[\w.+-]+\/[\w.+-]+$/.test(row.mime??'') ? row.mime : 'application/octet-stream'
      add('; filename="'+quoted(row.filename)+'"\r\nContent-Type: '+mime+'\r\n\r\n')
      add(row.content)
    } else add('\r\n\r\n'+String(row.value??''))
    add('\r\n')
  }
  add('--'+boundary+'--\r\n')
  const result = new Uint8Array(size)
  let offset=0
  for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.byteLength}
  return {bytes:result,contentType:'multipart/form-data; boundary='+boundary}
}
