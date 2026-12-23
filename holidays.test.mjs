import test from 'node:test'
import assert from 'node:assert/strict'
import {
  holidayForDate, holidayPreferenceKey, readHolidayPreference,
  millisecondsUntilRefresh, createHolidayEffects,
} from './ui/holidays.mjs'

const civil = (year, month, day, hours=12, minutes=0) => new Date(year, month-1, day, hours, minutes)

test('holiday boundaries use local civil dates, including new year crossover', () => {
  const cases = [
    [2026,12,19,null], [2026,12,20,'christmas'], [2026,12,23,'christmas'], [2026,12,26,'christmas'], [2026,12,27,null],
    [2026,12,29,null], [2026,12,30,'newyear'], [2026,12,31,'newyear'], [2027,1,1,'newyear'], [2027,1,2,'newyear'], [2027,1,3,null],
    [2027,2,14,'valentine'], [2027,2,15,null], [2027,4,28,null], [2027,4,29,'vietnamApril'], [2027,4,30,'vietnamApril'], [2027,5,1,'vietnamApril'],
    [2027,5,2,'vietnamApril'], [2027,5,3,null], [2027,8,31,null], [2027,9,1,'vietnamSeptember'], [2027,9,2,'vietnamSeptember'], [2027,9,3,'vietnamSeptember'], [2027,9,4,null], [2027,10,29,null], [2027,10,30,'halloween'], [2027,10,31,'halloween'],
    [2027,11,1,null], [2027,6,15,null],
  ]
  for (const [y,m,d,expected] of cases) assert.equal(holidayForDate(civil(y,m,d)),expected,`${y}-${m}-${d}`)
  assert.equal(holidayForDate(new Date(NaN)),null)
})

test('Tết spans a seven-day festive window, with explicit Vietnam dates', () => {
  for (const [y,m,d] of [[2026,2,17],[2027,2,6],[2028,1,26],[2029,2,13],[2030,2,2],[2031,1,23]]) {
    for (const delta of [-2,-1,0,1,2,3,4]) assert.equal(holidayForDate(civil(y,m,d+delta)),'tet')
    assert.notEqual(holidayForDate(civil(y,m,d-3)),'tet')
    assert.notEqual(holidayForDate(civil(y,m,d+5)),'tet')
  }
  assert.equal(holidayForDate(civil(2026,2,14)),'valentine')
  assert.equal(holidayForDate(civil(2029,2,14)),'tet') // Tết takes precedence
  assert.equal(holidayForDate(civil(2032,2,10)),null) // do not guess unsupported years
})

test('preferences are enabled by default and tolerate unavailable storage', () => {
  assert.equal(readHolidayPreference({getItem:()=>null}),true)
  assert.equal(readHolidayPreference({getItem:()=> 'off'}),false)
  assert.equal(readHolidayPreference(null),true)
  assert.equal(readHolidayPreference({getItem:()=>{throw Error('blocked')}}),true)
  assert.equal(millisecondsUntilRefresh(civil(2026,12,23)),3600000)
  assert.equal(millisecondsUntilRefresh(civil(2026,12,23,23,59)),60050)
})

function fixture({date = civil(2026,12,23), reduced = false, initial = null} = {}) {
  const makeElement=()=>({
    dataset:{},children:[],hidden:false,textContent:'',title:'',
    style:{setProperty(){}},
    append(el){this.children.push(el)},replaceChildren(){this.children=[]},
    removeAttribute(name){delete this[name]},
  })
  let current=date,seq=0
  const events=new Map(),timers=new Map(),data=new Map()
  if (initial!==null) data.set(holidayPreferenceKey,initial)
  const emitter=()=>({
    addEventListener(name,fn){events.set(name,fn)},
    removeEventListener(name){events.delete(name)},
  })
  const motion={...emitter(),matches:reduced}
  const win={...emitter(),matchMedia:()=>motion,setTimeout(fn,ms){const id=++seq;timers.set(id,{fn,ms});return id},clearTimeout(id){timers.delete(id)}}
  const doc={...emitter(),hidden:false,createElement:makeElement}
  const header=makeElement(),layer=makeElement(),badge=makeElement(),symbol=makeElement(),label=makeElement()
  badge.hidden=true
  const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)}
  const controller=createHolidayEffects({header,layer,badge,symbol,label,storage,window:win,document:doc,now:()=>current})
  return {
    controller,header,layer,badge,symbol,label,data,timers,motion,doc,events,
    setDate(value){current=value},
    fire(ms){const entry=[...timers].find(([,timer])=>timer.ms===ms);assert.ok(entry);timers.delete(entry[0]);entry[1].fn()},
  }
}

test('title bar animation is bounded, preference persists, and ordinary days clear the decoration', () => {
  const f=fixture()
  assert.equal(f.header.dataset.holiday,'christmas')
  assert.equal(f.layer.children.length,28)
  assert.ok(f.layer.children.filter(p=>p.textContent.startsWith('❄')).length >= 10)
  assert.equal(f.badge.hidden,false)
  f.fire(8500)
  assert.equal(f.layer.children.length,0)
  f.controller.refresh()
  assert.equal(f.layer.children.length,0)
  f.controller.setEnabled(false)
  assert.equal(f.data.get(holidayPreferenceKey),'off')
  assert.equal(f.badge.hidden,true)
  assert.equal(f.controller.showPreview('tet'),false)
  f.controller.setEnabled(true)
  assert.equal(f.header.dataset.holiday,'christmas')
  f.setDate(civil(2026,12,27));f.events.get('focus')()
  assert.equal(f.header.dataset.holiday,undefined)
  assert.equal(f.layer.children.length,0)
  f.controller.destroy()
  assert.equal(f.timers.size,0)
  assert.equal(f.events.size,0)
})

test('reduced motion, preview expiry, and disabling an active preview', () => {
  const f=fixture({date:civil(2027,6,1),reduced:true})
  assert.equal(f.header.dataset.holiday,undefined)
  assert.equal(f.controller.showPreview('tet'),true)
  assert.equal(f.header.dataset.holiday,'tet')
  assert.equal(f.layer.children.length,0)
  f.fire(12000)
  assert.equal(f.header.dataset.holiday,undefined)
  assert.equal(f.controller.showPreview('not-a-holiday'),false)
  f.controller.showPreview('halloween')
  f.controller.setEnabled(false)
  assert.equal(f.badge.hidden,true)
  assert.ok(![...f.timers.values()].some(timer=>timer.ms===12000))
  f.controller.destroy()
})

test('turning on reduced motion or hiding the window removes particles immediately', () => {
  const f=fixture()
  f.motion.matches=true
  f.events.get('change')({matches:true})
  assert.equal(f.layer.children.length,0)
  f.motion.matches=false
  f.controller.showPreview('newyear')
  assert.equal(f.layer.children.length,18)
  f.doc.hidden=true
  f.events.get('visibilitychange')()
  assert.equal(f.layer.children.length,0)
  f.controller.destroy()
})

test('disabled preference prevents decorations from being added on launch', () => {
  const f=fixture({initial:'off'})
  assert.equal(f.controller.enabled,false)
  assert.equal(f.badge.hidden,true)
  assert.equal(f.layer.children.length,0)
  f.controller.destroy()
})

test('a week-long holiday keeps its accent and animates only once per new day', () => {
  const f = fixture({date:civil(2027,2,4,23,59)})
  assert.equal(f.header.dataset.holiday,'tet')
  f.fire(8500)
  f.controller.refresh()
  assert.equal(f.layer.children.length,0)
  f.setDate(civil(2027,2,5,0,1))
  f.controller.refresh()
  assert.equal(f.header.dataset.holiday,'tet')
  assert.equal(f.layer.children.length,18)
  f.fire(8500)
  f.controller.refresh()
  assert.equal(f.layer.children.length,0)
  f.setDate(civil(2027,2,10))
  f.controller.refresh()
  assert.equal(f.header.dataset.holiday,'tet')
  f.setDate(civil(2027,2,11))
  f.controller.refresh()
  assert.equal(f.header.dataset.holiday,undefined)
  assert.equal(f.layer.children.length,0)
  f.controller.destroy()
})
