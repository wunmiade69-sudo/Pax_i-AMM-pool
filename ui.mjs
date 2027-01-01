export const $ = id => document.getElementById(id)

export function short(value, head = 6, tail = 4) {
  if (!value) return ''
  const text = String(value)
  return text.length > head + tail + 1 ? `${text.slice(0, head)}…${text.slice(-tail)}` : text
}

const friendlyErrors = {
  'Unsupported asset': 'That payment token is not available. Choose USDC or USDT.',
  'Eligibility required': 'This wallet does not have active approval for this batch.',
  'Batch closed': 'This batch is closed. Refresh to see the current batch.',
  'Wallet limit': 'This purchase would exceed the 1% wallet limit for this batch.',
  'Exceeds remaining batch': 'That amount is more than what remains in this batch.',
  'Invalid purchase': 'Enter a valid purchase amount.',
  'Treasury only': 'This action is limited to the Goke treasury.',
  'BSC only': 'Switch to BNB Smart Chain to continue.',
  'Invalid lock': 'Enter a valid LP amount and lock term.',
  'Minimum lock is 30 days': 'The minimum lock term is 30 days.',
  'Not lock owner': 'Only the wallet that created this lock can withdraw it.',
  'Lock active': 'This lock has not reached its unlock date yet.'
}

export function errorText(error) {
  const code = error?.code || error?.info?.error?.code
  const reason = typeof error?.reason === 'string' ? error.reason : ''
  const short = typeof error?.shortMessage === 'string' ? error.shortMessage : ''
  const raw = typeof error?.message === 'string' ? error.message : ''
  const revert = `${short} ${raw}`.match(/execution reverted:?\s*(.+)$/i)?.[1]?.replace(/^["']|["']$/g, '') || ''
  const candidates = [reason, revert, short, raw, ...`${short} ${raw}`.split(/[:\n]/).map(text => text.trim())]
    .flatMap(text => [text, text.replace(/^["']|["']$/g, '')])
  for (const candidate of candidates) {
    if (candidate && friendlyErrors[candidate]) return friendlyErrors[candidate]
  }
  if (code === 'ACTION_REJECTED' || error?.info?.error?.code === 4001 || /user (rejected|canceled|cancelled)|rejected the request|cancelled by user/i.test(`${raw} ${short}`)) {
    return 'The request was cancelled in your wallet.'
  }
  if (code === 'INSUFFICIENT_FUNDS' || /insufficient funds/i.test(`${raw} ${short}`)) {
    return 'Not enough BNB to cover the network fee.'
  }
  if (['NETWORK_ERROR', 'TIMEOUT'].includes(code) || /network error|timeout|failed to fetch|econnrefused/i.test(`${raw} ${short}`)) {
    return 'The network did not respond. Check your connection and try again.'
  }
  if (code === 'CALL_EXCEPTION' || /execution reverted|missing revert data|unknown error|could not coalesce/i.test(`${raw} ${short}`)) {
    return 'The transaction could not be completed. Please review the details and try again.'
  }
  if (code && ['REPLACEMENT_UNDERPRICED', 'NONCE_EXPIRED', 'UNPREDICTABLE_GAS_LIMIT'].includes(code)) return 'The network is busy with another transaction. Please wait a moment and try again.'
  if (raw && !code && !/\b(CALL_EXCEPTION|BAD_DATA|SERVER_ERROR|NETWORK_ERROR|INVALID_ARGUMENT|ethers|could not decode|missing revert|execution reverted|TypeError)\b/i.test(raw)) return raw
  return 'Something went wrong. Please try again.'
}

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = String(value)
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value)
    else if (key === 'dataset') Object.assign(node.dataset, value)
    else if (value === true) node.setAttribute(key, '')
    else node.setAttribute(key, String(value))
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return node
}

export function field(labelText, control) {
  const id = control.id || `field-${Math.random().toString(36).slice(2, 10)}`
  if (!control.id) control.id = id
  return el('div', { class: 'field' }, el('label', { for: id, text: labelText }), control)
}

export function row(label, value) {
  const output = el('output', {}, value)
  return el('div', { class: 'row' }, el('b', { text: label }), output)
}

export function utcTime(ms) {
  return new Date(Number(ms)).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

// Short vibration on supported devices. Does nothing on desktop or with reduced motion.
export function haptic(pattern = 12) {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return false
    return navigator.vibrate(pattern)
  } catch {
    return false
  }
}

export function notice(message, tone = '') {
  const node = el('p', { class: `notice${tone ? ' ' + tone : ''}`, role: 'status', text: message })
  return node
}
