// Decorative celebrations, based on the device's local civil date (not days off).
// Vietnam's lunar calendar can differ from China's: use explicit Tết dates.
// Sources: https://www.timeanddate.com/holidays/vietnam/tet-new-year
// https://vietnamesecalgary.ca/en/festivals/vietnamese-lunar-calendar/
const tetDates = Object.freeze({
  2026: [2, 17], 2027: [2, 6], 2028: [1, 26], 2029: [2, 13],
  2030: [2, 2], 2031: [1, 23],
})

export const celebrations = Object.freeze({
  christmas: { label: 'Merry Christmas', symbol: '❄', particles: ['❄', '❅', '❄', '❆', '•'] },
  newyear: { label: 'Happy New Year', symbol: '✦', particles: ['✦', '·', '✧', '▪'] },
  tet: { label: 'Chúc mừng năm mới', symbol: '✿', particles: ['✿', '·', '❀', '✦'] },
  valentine: { label: 'Happy Valentine’s Day', symbol: '♥', particles: ['♥', '·', '♡', '·'] },
  vietnamApril: { label: 'Happy April 30 & May 1', symbol: '★', particles: ['★', '·', '✦', '▪'] },
  vietnamSeptember: { label: 'Happy Vietnam National Day', symbol: '★', particles: ['★', '·', '✦', '▪'] },
  halloween: { label: 'Happy Halloween', symbol: '☾', particles: ['☾', '·', '✧', '·'] },
})

const dayNumber = (year, month, day) => Date.UTC(year, month - 1, day) / 86400000

// Inclusive recurring festive windows; a start/end can span multiple months
// or cross Dec 31. These are decoration windows, not statutory leave dates.
const recurringWindows = Object.freeze([
  ['christmas', 12, 20, 12, 26], // a full week
  ['newyear', 12, 30, 1, 2],
  ['valentine', 2, 14, 2, 14],
  ['vietnamApril', 4, 29, 5, 2],
  ['vietnamSeptember', 9, 1, 9, 3],
  ['halloween', 10, 30, 10, 31],
])

function inRecurringWindow(month, day, startMonth, startDay, endMonth, endDay) {
  const current = month*100+day, start = startMonth*100+startDay, end = endMonth*100+endDay
  return start <= end ? current >= start && current <= end : current >= start || current <= end
}

export function holidayForDate(date = new Date()) {
  if (!Number.isFinite(date.getTime())) return null
  const year = date.getFullYear(), month = date.getMonth()+1, day = date.getDate()
  const tet = tetDates[year]
  if (tet) {
    const difference = dayNumber(year, month, day) - dayNumber(year, ...tet)
    if (difference >= -2 && difference <= 4) return 'tet' // a full week
  }
  for (const [id, ...range] of recurringWindows) {
    if (inRecurringWindow(month, day, ...range)) return id
  }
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

const PREVIEW_DURATION = 12000
const ANIMATION_DURATION = 8500

// All decoration lives inside the title bar: no canvas, network, animation loop,
// changes to request state, or event interception.
export function createHolidayEffects({
  header, layer, badge, symbol, label, storage, window: win, document: doc,
  now = () => new Date(),
}) {
  let enabled = readHolidayPreference(storage)
  let active = null, preview = null, lastDate = null, refreshTimer, previewTimer, animationTimer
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
    // Stagger a single, bounded pass across the title bar, with extra snow at Christmas.
    const count = id === 'christmas' ? 28 : 18
    for (let i=0; i<count; i++) {
      const particle = doc.createElement('span')
      particle.className = 'holiday-particle'
      particle.textContent = holiday.particles[i % holiday.particles.length]
      particle.style.setProperty('--x', `${2 + 96*i/count}%`)
      particle.style.setProperty('--delay', `${(i*11 % count)*80}ms`)
      particle.style.setProperty('--drift', `${(i%2 ? -1 : 1)*(10+i%7*3)}px`)
      layer.append(particle)
    }
    animationTimer = win.setTimeout(stopParticles, ANIMATION_DURATION)
  }
  function refresh() {
    win.clearTimeout(refreshTimer)
    const date = now()
    const next = enabled ? (preview ?? holidayForDate(date)) : null
    const dateKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
    // Preserve the static decoration throughout the holiday. If the app stays
    // open overnight, replay the brief animation once on the new civil day.
    if (next !== active || (next && preview === null && dateKey !== lastDate)) render(next)
    lastDate = dateKey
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
