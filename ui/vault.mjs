// Versioned, authenticated encryption. Passphrases and derived keys stay in memory.
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', {fatal: true})
const iterations = 600_000
const format = 'rsman-vault-v1'
const b64 = bytes => {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}
const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0))
const random = n => crypto.getRandomValues(new Uint8Array(n))
export const isVault = value => value?.format === format
export const isEnvironmentMap = value => !!value && typeof value==='object' && !Array.isArray(value) && Object.values(value).every(v=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.values(v).every(x=>typeof x==='string'))
function subtle() {
  if (!globalThis.crypto?.subtle) throw Error('Secure encryption is unavailable in this WebView. Update rsman or your system WebView.')
  return crypto.subtle
}
async function derive(password, salt) {
  if (!password) throw Error('Enter the vault passphrase.')
  const api = subtle()
  const material = await api.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return api.deriveKey({name: 'PBKDF2', hash: 'SHA-256', salt, iterations}, material, {name: 'AES-GCM', length: 256}, false, ['encrypt','decrypt'])
}
const aad = encoder.encode(format)
export async function createVault(password) {
  if (password.length < 12) throw Error('Choose a passphrase of at least 12 characters.')
  const salt = random(16)
  return {key: await derive(password,salt), salt: b64(salt)}
}
export async function sealVault(session, data) {
  const iv = random(12)
  const ciphertext = await subtle().encrypt({name:'AES-GCM',iv,additionalData:aad},session.key,encoder.encode(JSON.stringify(data)))
  return {format, salt:session.salt, iv:b64(iv), ciphertext:b64(new Uint8Array(ciphertext))}
}
export async function unlockVault(envelope,password) {
  try {
    if (!isVault(envelope) || bytes(envelope.salt).length !== 16 || bytes(envelope.iv).length !== 12) throw Error()
    const session = {key:await derive(password,bytes(envelope.salt)),salt:envelope.salt}
    const plaintext = await subtle().decrypt({name:'AES-GCM',iv:bytes(envelope.iv),additionalData:aad},session.key,bytes(envelope.ciphertext))
    const data = JSON.parse(decoder.decode(plaintext))
    if (!isEnvironmentMap(data)) throw Error()
    return {session,data}
  } catch { throw Error('Could not unlock vault: incorrect passphrase or invalid vault data.') }
}
