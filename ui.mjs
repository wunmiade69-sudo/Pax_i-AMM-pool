export const $ = id => document.getElementById(id)

export function short(value, head = 6, tail = 4) {
  if (!value) return ''
  const text = String(value)
  return text.length > head + tail + 1 ? `${text.slice(0, head)}…${text.slice(-tail)}` : text
}

export function errorText(error) {
  return error?.shortMessage || error?.message || 'Request failed. Please try again.'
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
