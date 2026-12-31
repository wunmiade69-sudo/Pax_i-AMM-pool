import { haptic } from './ui.mjs'

const header = document.querySelector('header')
const toggle = header?.querySelector('.nav-toggle')
const nav = header?.querySelector('nav')

if (header && toggle && nav) {
  const root = document.documentElement
  let lockedScrollY = 0
  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true'

  const lockScroll = () => {
    if (root.classList.contains('menu-open')) return
    lockedScrollY = window.scrollY
    document.body.style.top = `-${lockedScrollY}px`
    root.classList.add('menu-open')
  }

  const unlockScroll = () => {
    if (!root.classList.contains('menu-open')) return
    root.classList.remove('menu-open')
    document.body.style.top = ''
    window.scrollTo(0, lockedScrollY)
  }

  const setOpen = open => {
    header.classList.toggle('nav-open', open)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu')
    if (open) {
      lockScroll()
      nav.scrollTop = 0
    } else {
      unlockScroll()
    }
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
