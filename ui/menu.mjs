const menu = document.querySelector('#popupMenu')
let anchor

function close(restore = false) {
  if (menu.hidden) return
  menu.hidden = true
  if (anchor?.matches('button[aria-expanded]')) anchor.setAttribute('aria-expanded', 'false')
  if (restore && anchor?.isConnected) anchor.focus({preventScroll: true})
  anchor = null
}

export function openMenu(origin, items, {point, label, title, onError, filterable = false} = {}) {
  close()
  anchor = origin
  menu.replaceChildren()
  menu.setAttribute('aria-label', label ?? 'Actions')
  if (title) {
    const heading = document.createElement('div')
    heading.className = 'menu-title'
    heading.setAttribute('role', 'presentation')
    heading.textContent = title
    menu.append(heading)
  }
  let filter = null
  if (filterable) {
    filter = document.createElement('input')
    filter.type = 'search'
    filter.className = 'menu-filter'
    filter.placeholder = 'Filter…'
    filter.setAttribute('aria-label', 'Filter menu items')
    filter.autocomplete = 'off'
    filter.addEventListener('input', () => {
      const query = filter.value.trim().toLowerCase()
      for (const option of menu.querySelectorAll('button[data-label]')) {
        option.hidden = !option.dataset.keep && !!query && !option.dataset.label.includes(query)
      }
    })
    filter.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault()
        menu.querySelector('button[data-label]:not([hidden])')?.click()
      }
    })
    menu.append(filter)
  }
  for (const item of items) {
    const option = document.createElement('button')
    option.type = 'button'
    option.setAttribute('role', 'menuitem')
    option.textContent = item.label
    option.dataset.label = item.label.toLowerCase()
    if (item.keepAlways) option.dataset.keep = 'true'
    if (item.meta) {
      const meta = document.createElement('span')
      meta.className = 'menu-meta'
      meta.textContent = item.meta
      option.append(' ', meta)
    }
    option.classList.toggle('danger', !!item.danger)
    option.onclick = async () => {
      close(true)
      try { await item.run() }
      catch (error) { onError?.(error) }
    }
    menu.append(option)
  }
  const rect = origin.getBoundingClientRect()
  menu.hidden = false
  if (origin.matches('button[aria-expanded]')) origin.setAttribute('aria-expanded', 'true')
  const x = point?.x ?? rect.left
  const y = point?.y ?? rect.bottom + 4
  menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px'
  menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px'
  ;(filter ?? menu.querySelector('button'))?.focus({preventScroll: true})
}

menu.addEventListener('keydown', event => {
  const options = [...menu.querySelectorAll('button')].filter(option => !option.hidden)
  const index = options.indexOf(document.activeElement)
  const last = options.length - 1
  let next
  switch (event.key) {
    case 'ArrowUp': next = index <= 0 ? last : index - 1; break
    case 'ArrowDown': next = index === last ? 0 : index + 1; break
    case 'Home': next = 0; break
    case 'End': next = last; break
    case 'Escape': event.preventDefault(); close(true); return
    case 'Tab': close(true); return
    default: return
  }
  event.preventDefault()
  options[next]?.focus()
})
document.addEventListener('pointerdown', event => {
  if (!menu.contains(event.target)) close()
}, true)
document.addEventListener('focusin', () => {
  if (!menu.contains(document.activeElement)) close()
})
window.addEventListener('resize', () => close())
document.addEventListener('scroll', event => {
  if (!menu.contains(event.target)) close()
}, true)
