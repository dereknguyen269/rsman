// JSON numbers that a JavaScript number cannot hold (large IDs, long decimals, 1e999) keep their source text.
// This works from the text itself, so it needs neither JSON.rawJSON nor JSON.parse source access,
// which older system WebViews do not have.
export class ExactNumber { constructor(text) { this.text = text } }

// Random, so text in a response cannot be mistaken for a marked number.
const MARK = 'exact-' + crypto.randomUUID() + ':'
const TOKEN = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
const marked = new RegExp('"' + MARK + '([^"]*)"', 'g')

function isRounded(text) {
  const number = Number(text)
  if (!Number.isFinite(number)) return true
  if (Number.isInteger(number) && !Number.isSafeInteger(number)) return true
  const digits = text.replace(/[eE].*$/, '').replace(/\D/g, '').replace(/^0+/, '')
  return digits.length > 15 && String(number) !== text
}

export function parseExact(text) {
  const data = JSON.parse(text) // reject invalid JSON before rewriting any of it
  if (!/[\d.]{16}|\d[eE]/.test(text)) return data
  return JSON.parse(text.replace(TOKEN, token => token[0] !== '"' && isRounded(token) ? `"${MARK}${token}"` : token),
    (_key, value) => typeof value === 'string' && value.startsWith(MARK) ? new ExactNumber(value.slice(MARK.length)) : value)
}

export function stringifyExact(value, indent) {
  return JSON.stringify(value, (_key, item) => item instanceof ExactNumber ? MARK + item.text : item, indent).replace(marked, '$1')
}
