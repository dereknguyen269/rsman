"""Optional browser smoke test of the actual UI with synthetic Tauri workspace data.

Run from any directory after npm run build:script:
  python -m pip install playwright
  python -m playwright install chromium
  python scripts/test-sidebar-browser.py
Set CHROMIUM_PATH for a custom Chromium executable, and RSMAN_SCREENSHOT_DIR
to save light/dark screenshots. No real workspace or network requests are used.
"""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright
import os

root=Path(__file__).resolve().parents[1]
screenshot_dir=os.environ.get('RSMAN_SCREENSHOT_DIR')
if screenshot_dir: Path(screenshot_dir).mkdir(parents=True,exist_ok=True)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/'ui')))
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}/'
init=r"""
Object.defineProperty(navigator,'platform',{get:()=> 'MacIntel'});
if(!localStorage.getItem('rsman.theme'))localStorage.setItem('rsman.theme','light');
const req=(name,url,method='GET',flags={})=>({name,...flags,request:{method,url,headers:[],params:[],type:'None',body:'',form:[],multipart:[],auth:'None',key:'',secret:'',location:'Header'}});
const folders=[
 {name:'Public APIs Starter',items:[
   {name:'Testing',items:[req('JSONPlaceholder · List posts','https://jsonplaceholder.typicode.com/posts'),req('JSONPlaceholder · Create post','https://jsonplaceholder.typicode.com/posts','POST'),req('HTTPBin · Echo headers','https://httpbin.org/headers'),req('IPify · My IP','https://api.ipify.org/')]},
   {name:'Weather and Science',items:[req('Open-Meteo · Forecast','https://example.test/weather'),req('USGS · Recent earthquakes','https://example.test/earthquakes'),req('NASA · Picture of the day','https://example.test/nasa')]},
   {name:'Finance and Calendar',items:[req('Frankfurter · Exchange rates','https://example.test/rates'),req('CoinGecko · Market prices','https://example.test/coins'),req('Nager.Date · Public holidays','https://example.test/holidays')]},
   {name:'Books, Words and Art',items:[req('Open Library · Search books','https://example.test/books'),req('Free Dictionary · Define word','https://example.test/dictionary'),req('Art Institute · Collections','https://example.test/art'),req('Universities · Search by country','https://example.test/universities')]},
   {name:'Fun and Food',items:Array.from({length:24},(_,i)=>req(['Dog CEO · Random dog','Cat Facts · Random fact','PokéAPI · Pikachu','JokeAPI · Safe joke','Open Trivia · Quiz','Jikan · Search anime','TVMaze · Search shows','TheMealDB · Search recipe','TheCocktailDB · Search drink','Advice Slip'][i%10]+' '+(1+Math.floor(i/10)),'https://example.test/fun/'+i))},
 ]},
 {name:'Payments',items:[{name:'Sandbox',items:[req('Create subscription','https://example.test/subscriptions','POST',{pinned:true}),req('List customers','https://example.test/customers','GET',{favorite:true})]}]},
 ...Array.from({length:75},(_,i)=>({name:'Team workspace '+String(i+1).padStart(2,'0'),items:Array.from({length:2},(_,j)=>({name:'API group '+(j+1),items:Array.from({length:85},(_,k)=>req('Endpoint '+(k+1),'https://example.test/team/'+i+'/'+j+'/'+k))}))})),
 {name:'Production (demo)',items:[{name:'Diagnostics',items:[req('Special target 12750','https://example.test/special-target','POST')]}]}
];
let snapshot=JSON.stringify(folders),revision=1;
window.__TAURI__={core:{invoke:async (cmd,args)=>{
 if(cmd==='workspace'){
  if(args.op==='load')return JSON.stringify({content:snapshot,revision:String(revision)});
  if(args.op==='local')return '{}';
  if(args.op==='save'){snapshot=args.body;revision++;window.__lastSaved=JSON.parse(snapshot);return String(revision)}
  return '{}'
 }
 if(cmd==='send_request')return {text:'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":true}',base64:null,size:11};
 if(cmd==='k6_status')return {installed:false};
 return ''
}},event:{listen:async()=>()=>{}}};
"""
def rect(page,selector):
    return page.locator(selector).bounding_box()
def near(a,b):return abs(a-b)<1
with sync_playwright() as p:
  chromium=os.environ.get('CHROMIUM_PATH')
  args=['--disable-dev-shm-usage']
  if chromium: args+=['--no-sandbox','--single-process','--disable-gpu']
  browser=p.chromium.launch(executable_path=chromium,headless=True,args=args)
  ctx=browser.new_context(viewport={'width':1440,'height':840},reduced_motion='reduce')
  page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  page.add_init_script(init)
  page.goto(base,wait_until='networkidle')
  page.wait_for_function("document.querySelector('#collectionCount').textContent.includes('12,791')")
  print('initial count:',page.locator('#collectionCount').inner_text())
  assert page.locator('#tree .request-node').count()==0
  assert page.locator('#tree .folder-node').count()==78
  assert page.locator('#pinnedSection').is_visible()
  assert page.locator('#favoritesSection').is_visible()
  # All chrome stays fixed during scroll with more than twelve thousand requests.
  header=rect(page,'.top-bar'); toolbar=rect(page,'.library-header'); footer=rect(page,'footer'); importer=rect(page,'#postman')
  page.locator('#expandCollections').click()
  assert page.locator('#tree .collection-node').count()==120
  assert page.locator('#tree .collection-more').count()==1
  page.locator('#collectionScroll').evaluate('(e)=>e.scrollTop=e.scrollHeight')
  page.wait_for_timeout(100)
  assert page.locator('#collectionScroll').evaluate('(e)=>e.scrollTop')>100
  for old,sel in [(header,'.top-bar'),(toolbar,'.library-header'),(footer,'footer'),(importer,'#postman')]:
    new=rect(page,sel);assert near(old['y'],new['y']),(sel,old,new)
  assert page.evaluate("document.documentElement.scrollHeight===innerHeight")
  page.locator('#tree .collection-more').click()
  assert page.locator('#tree .collection-node').count()==240
  # Search across collapsed collections, preserve expansion settings.
  before=page.evaluate("localStorage.getItem('rsman.collectionExpansion.v1')")
  page.locator('#url').focus();page.keyboard.press('Meta+Shift+F')
  assert page.locator('#collectionSearch').evaluate('(e)=>e===document.activeElement')
  page.locator('#collectionSearch').fill('post special-target')
  page.wait_for_function("document.querySelector('#collectionCount').textContent.startsWith('1 request ·')")
  assert page.locator('#tree .request-node').count()==1
  assert page.locator('#tree .folder-node').count()==2
  assert page.evaluate("localStorage.getItem('rsman.collectionExpansion.v1')")==before
  assert not page.locator('#pinnedSection').is_visible()
  page.locator('#tree .request-node .request-row').click()
  assert page.locator('#url').input_value()=='https://example.test/special-target'
  assert page.locator('#tree .request-row[aria-current=true]').count()==1
  page.locator('#revealRequest').click()
  assert page.locator('#collectionSearch').input_value()==''
  assert page.locator('#tree .collection-node').count()<=120
  assert page.locator('#tree .request-row[aria-current=true]').is_visible()
  assert page.locator('#tree .collection-more').first.inner_text().startswith('Show')
  # Context menu still targets the actual saved object; rename and save.
  page.locator('#tree .request-row[aria-current=true]').locator('..').locator('.item-actions').click()
  page.locator('#popupMenu').get_by_text('Rename…',exact=True).click()
  page.locator('#itemName').fill('Renamed special target')
  page.locator('#collectionForm button[type=submit]').click()
  page.wait_for_function("window.__lastSaved !== undefined")
  assert page.evaluate("window.__lastSaved.at(-1).items[0].items[0].name")== 'Renamed special target'
  # Collapse, then expand one visible collection; state survives reload.
  page.locator('#collapseCollections').click()
  assert page.locator('#tree .request-node').count()==0
  page.locator('#tree .collection-folder').filter(has_text='Public APIs Starter').click()
  page.locator('#tree .collection-folder').filter(has_text='Testing').click()
  assert page.locator('#tree .request-node').count()==4
  page.locator('#tree .collection-folder').filter(has_text='Weather and Science').click()
  assert page.locator('#tree .request-node').count()==7
  page.locator('#tree .collection-folder').filter(has_text='Fun and Food').click()
  assert page.locator('#tree .request-node').count()==31
  # Width persists and names can be read without changing requests.
  handle=rect(page,'#resize');x=handle['x']+handle['width']/2;y=handle['y']+handle['height']/2
  previous=rect(page,'.sidebar')['width']
  page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+60,y,steps=6);page.mouse.up()
  assert abs(rect(page,'.sidebar')['width']-previous-60)<2
  page.locator('#resize').focus();page.keyboard.press('End')
  wide=rect(page,'.sidebar')['width'];assert wide>450,wide
  page.reload(wait_until='networkidle')
  page.wait_for_function("document.querySelector('#collectionCount').textContent.includes('12,791')")
  assert near(rect(page,'.sidebar')['width'],wide)
  assert page.locator('#tree .request-node').count()==31
  # Resize to practical default and capture actual rendered frontend.
  page.locator('#resize').focus();page.keyboard.press('Home')
  for _ in range(10): page.keyboard.press('ArrowRight')
  assert rect(page,'.sidebar')['width']>=300
  page.locator('#collectionScroll').evaluate('(e)=>e.scrollTop=380')
  page.locator('#collectionSearch').focus();page.locator('#collectionSearch').evaluate('(e)=>e.blur()')
  page.mouse.move(700,200)
  if screenshot_dir:page.screenshot(path=str(Path(screenshot_dir)/'rsman-sidebar-light.png'))
  # dark theme and narrower window still keep headers fixed.
  page.evaluate("localStorage.setItem('rsman.theme','dark')")
  page.set_viewport_size({'width':1000,'height':640});page.reload(wait_until='networkidle')
  page.wait_for_function("document.querySelector('#collectionCount').textContent.includes('12,791')")
  prev=rect(page,'.library-header')
  page.locator('#collectionScroll').evaluate('(e)=>e.scrollTop=300')
  assert near(rect(page,'.library-header')['y'],prev['y'])
  assert page.evaluate("document.documentElement.scrollHeight===innerHeight")
  assert page.locator('html').get_attribute('data-theme')=='dark'
  tabs=rect(page,'.tabs-bar');url_bar=rect(page,'.url-bar')
  assert tabs['y']+tabs['height']<=url_bar['y']+1,(tabs,url_bar)
  page.locator('.editors').evaluate('(e)=>e.scrollTop=e.scrollHeight')
  assert near(rect(page,'.tabs-bar')['y'],tabs['y'])
  page.locator('.editors').evaluate('(e)=>e.scrollTop=0')
  if screenshot_dir:page.screenshot(path=str(Path(screenshot_dir)/'rsman-sidebar-dark.png'))
  # Small desktop windows also retain the header, list, and import button.
  page.set_viewport_size({'width':680,'height':560})
  page.wait_for_timeout(50)
  bar=rect(page,'.library-header')
  page.locator('#collectionScroll').evaluate('(e)=>e.scrollTop=e.scrollHeight')
  assert near(rect(page,'.library-header')['y'],bar['y'])
  assert rect(page,'#postman')['y']+rect(page,'#postman')['height']<=560
  assert page.locator('#collectionScroll').evaluate('(e)=>e.scrollWidth<=e.clientWidth')
  # History header remains fixed in its own scrollable view.
  page.locator('#logRail').click()
  assert page.locator('#historyView').is_visible()
  assert not page.locator('#collectionView').is_visible()
  assert rect(page,'#postman')['y']<640
  assert not errors,errors
  print('browser checks passed; no page errors; large tree, search, reveal, rename, collapse, resize, reload, light/dark and fixed headers')
  browser.close()
server.shutdown()
