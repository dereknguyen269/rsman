// Decorative celebrations, based on the device's local civil date (not days off).
// Vietnam's lunar calendar can differ from China's: use explicit Tết dates.
// Sources: https://www.timeanddate.com/holidays/vietnam/tet-new-year
// https://vietnamesecalgary.ca/en/festivals/vietnamese-lunar-calendar/
const tetDates = Object.freeze({
  2026: [2, 17], 2027: [2, 6], 2028: [1, 26], 2029: [2, 13],
  2030: [2, 2], 2031: [1, 23],
})

export const celebrations = Object.freeze({
  christmas: { label: 'Merry Christmas', symbol: '❄', particles: ['❄', '·', '❅', '·'] },
  newyear: { label: 'Happy New Year', symbol: '✦', particles: ['✦', '·', '✧', '▪'] },
  tet: { label: 'Chúc mừng năm mới', symbol: '✿', particles: ['✿', '·', '❀', '✦'] },
  valentine: { label: 'Happy Valentine’s Day', symbol: '♥', particles: ['♥', '·', '♡', '·'] },
  vietnamApril: { label: 'Happy April 30 & May 1', symbol: '★', particles: ['★', '·', '✦', '▪'] },
  vietnamSeptember: { label: 'Happy Vietnam National Day', symbol: '★', particles: ['★', '·', '✦', '▪'] },
  halloween: { label: 'Happy Halloween', symbol: '☾', particles: ['☾', '·', '✧', '·'] },
})

const dayNumber = (year, month, day) => Date.UTC(year, month - 1, day) / 86400000

export function holidayForDate(date = new Date()) {
  if (!Number.isFinite(date.getTime())) return null
  const year = date.getFullYear(), month = date.getMonth()+1, day = date.getDate()
  const tet = tetDates[year]
  if (tet) {
    const difference = dayNumber(year, month, day) - dayNumber(year, ...tet)
    if (difference >= -1 && difference <= 2) return 'tet'
  }
  if (month === 12 && day >= 23 && day <= 26) return 'christmas'
  if ((month === 12 && day === 31) || (month === 1 && day === 1)) return 'newyear'
  if (month === 2 && day === 14) return 'valentine'
  if ((month === 4 && day === 30) || (month === 5 && day === 1)) return 'vietnamApril'
  if (month === 9 && day === 2) return 'vietnamSeptember'
  if (month === 10 && day === 31) return 'halloween'
  return null
}

export const holidayPreferenceKey = 'rsman.holidayEffects'
export function readHolidayPreference(storage) {
  try { return storage.getItem(holidayPreferenceKey) !== 'off' } catch { return true }
}

export function millisecondsUntilRefresh(date) {
  const next = new Date(date.getTime())
  next.setHours(24, 0, 0, 50)
  // The hourly cap also handles system-clock changes while an app stays open.
  return Math.max(50, Math.min(3600000, next.getTime() - date.getTime()))
}

const PREVIEW_DURATION = 8000
const ANIMATION_DURATION = 3400

// All decoration lives inside the title bar: no canvas, network, animation loop,
// changes to request state, or event interception.
export function createHolidayEffects({
  header, layer, badge, symbol, label, storage, window: win, document: doc,
  now = () => new Date(),
}) {
  let enabled = readHolidayPreference(storage)
  let active = null, preview = null, refreshTimer, previewTimer, animationTimer
  const motion = win.matchMedia('(prefers-reduced-motion: reduce)')
  const stopParticles = () => {
    win.clearTimeout(animationTimer)
    layer.replaceChildren()
  }
  function render(id, animate = true) {
    if (id === active && !animate) return
    stopParticles()
    active = id
    badge.hidden = !id
    if (!id) {
      delete header.dataset.holiday
      symbol.textContent = ''
      label.textContent = ''
      badge.removeAttribute('title')
      return
    }
    const holiday = celebrations[id]
    header.dataset.holiday = id
    symbol.textContent = holiday.symbol
    label.textContent = holiday.label
    badge.title = holiday.label
    if (!animate || motion.matches || doc.hidden) return
    // Deterministic, subtle particles; bounded to ten elements and a single pass.
    for (let i=0; i<10; i++) {
      const particle = doc.createElement('span')
      particle.className = 'holiday-particle'
      particle.textContent = holiday.particles[i % holiday.particles.length]
      particle.style.setProperty('--x', `${7 + i*9}%`)
      particle.style.setProperty('--delay', `${i*75}ms`)
      particle.style.setProperty('--drift', `${(i%2 ? -1 : 1)*(8+i*2)}px`)
      layer.append(particle)
    }
    animationTimer = win.setTimeout(stopParticles, ANIMATION_DURATION)
  }
  function refresh() {
    win.clearTimeout(refreshTimer)
    const date = now()
    const next = enabled ? (preview ?? holidayForDate(date)) : null
    if (next !== active) render(next)
    refreshTimer = win.setTimeout(refresh, millisecondsUntilRefresh(date))
  }
  function cancelPreview() {
    win.clearTimeout(previewTimer)
    preview = null
  }
  function setEnabled(value) {
    enabled = Boolean(value)
    try { storage.setItem(holidayPreferenceKey, enabled ? 'on' : 'off') } catch {}
    if (!enabled) cancelPreview()
    refresh()
  }
  function showPreview(id) {
    if (!enabled || !Object.hasOwn(celebrations, id)) return false
    cancelPreview()
    preview = id
    render(id)
    previewTimer = win.setTimeout(() => {
      preview = null
      refresh()
    }, PREVIEW_DURATION)
    return true
  }
  function onVisibility() {
    if (doc.hidden) stopParticles()
    else refresh()
  }
  function onMotion(event) { if (event.matches) stopParticles() }
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('focus', refresh)
  motion.addEventListener('change', onMotion)
  refresh()
  return {
    get enabled() { return enabled },
    setEnabled, showPreview, refresh,
    destroy() {
      cancelPreview()
      win.clearTimeout(refreshTimer)
      stopParticles()
      doc.removeEventListener('visibilitychange', onVisibility)
      win.removeEventListener('focus', refresh)
      motion.removeEventListener('change', onMotion)
      render(null, false)
    }
  }
}
