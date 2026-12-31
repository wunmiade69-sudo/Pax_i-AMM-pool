import { haptic } from './ui.mjs'

const header = document.querySelector('header')
const toggle = header?.querySelector('.nav-toggle')
const nav = header?.querySelector('nav')

if (header && toggle && nav) {
  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true'
  const setOpen = open => {
    header.classList.toggle('nav-open', open)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu')
  }
  const close = () => setOpen(false)

  toggle.addEventListener('click', () => {
    haptic(8)
    setOpen(!isOpen())
  })
  nav.addEventListener('click', event => {
    if (event.target.closest('a')) close()
  })
  document.addEventListener('click', event => {
    if (isOpen() && !header.contains(event.target)) close()
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isOpen()) {
      close()
      toggle.focus()
    }
  })
  window.addEventListener('resize', () => {
    if (window.matchMedia('(min-width: 921px)').matches) close()
  })
}
