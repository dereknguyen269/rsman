"""Optional browser smoke test of the actual UI with synthetic Tauri workspace data.

Run from any directory after npm run build:script:
  python -m pip install playwright
  python -m playwright install chromium
  python scripts/test-sidebar-browser.py
Set RSMAN_UI_DIR=ui-dist to test staged production assets.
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
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root/os.environ.get('RSMAN_UI_DIR','ui'))))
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
const active=()=>sessionStorage.getItem('mock.workspace')||'default';
const info=()=>({active:active(),projects:[{id:'default',name:'Local workspace',root:'/mock/.pmlite'},{id:'project-b',name:'Project B',root:'/mock/project-b/.pmlite'}]});
let snapshot=active()==='default'?JSON.stringify(folders):sessionStorage.getItem('mock.projectB')||JSON.stringify([{name:'Project B APIs',items:[req('First','https://example.test/first'),req('Second','https://example.test/second')]}]),revision=1;
window.__sent=[];
window.__TAURI__={core:{invoke:async (cmd,args)=>{
 if(cmd==='workspace_info')return info();
 if(cmd==='workspace_select'||cmd==='workspace_pick'){sessionStorage.setItem('mock.workspace',cmd==='workspace_pick'?'project-b':args.id);return info();}
 if(cmd==='workspace'){
  if(args.workspaceId!==active())throw Error('wrong workspace');
  if(args.op==='load')return JSON.stringify({content:snapshot,revision:String(revision)});
  if(args.op==='local')return '{}';
  if(args.op==='save'){snapshot=args.body;revision++;window.__lastSaved=JSON.parse(snapshot);if(active()==='project-b')sessionStorage.setItem('mock.projectB',snapshot);return String(revision)}
  return '{}'
 }
 if(cmd==='save_response'){window.__report=JSON.parse(args.content);return '/mock/report.json'}
 if(cmd==='send_request'){window.__sent.push(args.request.url);return {text:'HTTP/1.1 200 OK\nContent-Type: application/json\n\n'+JSON.stringify({ok:true,items:Array.from({length:50},(_,i)=>({id:i,name:'Example '+i}))}),base64:null,size:1600};}
 if(cmd==='k6_status')return 'k6 (mock)';
 if(cmd==='k6_run')throw Error('Browser test must not run real load tests');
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
  # Review regressions: actual available space, not global viewport width.
  page.locator('#apiRail').click()
  page.set_viewport_size({'width':1100,'height':650})
  page.locator('#resize').focus();page.keyboard.press('End')
  page.wait_for_timeout(100)
  assert page.locator('.editors').evaluate("(e)=>e.classList.contains('narrow')")
  assert page.locator('#url').evaluate("(e)=>e.clientWidth-parseFloat(getComputedStyle(e).paddingLeft)-parseFloat(getComputedStyle(e).paddingRight)")>200
  # Switching focus modes, then sending a mock request, gives the whole response pane to the result.
  # Before any response, the unavailable Table tab is skipped.
  page.locator('#paneLayout [data-layout=response]').click()
  if page.locator('#response-tab-Table').is_hidden():
    page.locator('#response-tab-Body').focus();page.keyboard.press('ArrowRight')
    assert page.locator('#response-tab-Raw').evaluate('(e)=>e===document.activeElement')
  page.locator('#paneLayout [data-layout=request]').click()
  assert not page.locator('.response-pane').is_visible()
  page.locator('#url').fill('https://example.test/mock')
  page.locator('#send').click()
  page.wait_for_function("document.querySelector('#responseStatus').textContent.includes('200')")
  assert page.locator('.response-pane').is_visible()
  assert not page.locator('.request-pane').is_visible()
  page.locator('#findResponse').click()
  assert page.locator('#responseFindInput').evaluate("(e)=>e.clientWidth-parseFloat(getComputedStyle(e).paddingLeft)-parseFloat(getComputedStyle(e).paddingRight)")>200
  page.locator('#responseFindInput').fill('Example')
  page.locator('#responseFindClose').click()
  # The hidden Table tab must not trap keyboard navigation.
  page.locator('#response-tab-Body').focus();page.keyboard.press('ArrowRight')
  assert page.locator('#responseTabs [aria-selected=true]').count()==1
  assert page.locator('#responseTabs [aria-selected=true]').evaluate('(e)=>e===document.activeElement')
  # The real scroller is the pane region; both header rows stay fixed.
  page.locator('#paneLayout [data-layout=auto]').click()
  header_y=rect(page,'.top-bar')['y'];tabs_y=rect(page,'.tabs-bar')['y'];layout_y=rect(page,'.pane-layout-bar')['y']
  page.locator('.panes').evaluate('(e)=>e.scrollTop=e.scrollHeight')
  assert page.locator('.panes').evaluate('(e)=>e.scrollTop')>0
  assert near(rect(page,'.top-bar')['y'],header_y) and near(rect(page,'.tabs-bar')['y'],tabs_y) and near(rect(page,'.pane-layout-bar')['y'],layout_y)
  page.locator('.panes').evaluate('(e)=>e.scrollTop=0')
  for width in [960,1100,1280,1440,1600]:
    page.set_viewport_size({'width':width,'height':650 if width<=1100 else 840})
    page.wait_for_timeout(80)
    assert page.locator('#url').evaluate("(e)=>e.clientWidth-parseFloat(getComputedStyle(e).paddingLeft)-parseFloat(getComputedStyle(e).paddingRight)")>=200, width
    assert page.evaluate("document.documentElement.scrollWidth===innerWidth"),width
    assert page.locator('#requestTabs').evaluate('(e)=>e.scrollWidth>=e.clientWidth')
    if screenshot_dir:page.screenshot(path=str(Path(screenshot_dir)/f'rsman-editor-{width}.png'))
  # Wide comparison and split resizing should always retain usable pane width.
  page.set_viewport_size({'width':1600,'height':840})
  page.locator('#paneLayout [data-layout=auto]').click()
  page.wait_for_timeout(100)
  page.locator('#paneResize').focus()
  for _ in range(7):page.keyboard.press('ArrowLeft')
  assert rect(page,'.request-pane')['width']>=419
  assert rect(page,'.response-pane')['width']>=419
  page.locator('#compareToggle').click()
  assert not page.locator('.request-pane').is_visible()
  assert rect(page,'.response-pane')['width']>=419
  assert rect(page,'.compare-pane')['width']>=419
  if screenshot_dir:page.screenshot(path=str(Path(screenshot_dir)/'rsman-compare-1600.png'))
  page.locator('#compareClose').click()
  page.set_viewport_size({'width':1100,'height':650})
  page.locator('#manage').click()
  page.locator('#newEnvironment').click()
  page.locator('#environmentName').fill('Test environment')
  page.locator('#newVariable').click()
  page.locator('#environmentRows input').first.fill('example')
  page.locator('#environmentFilter').fill('example')
  assert page.locator('#settings').evaluate("(e)=>e.classList.contains('compact')")
  assert page.locator('#environmentFilter').evaluate("(e)=>e.clientWidth")>100
  assert page.locator('#environmentRows input').first.evaluate('(e)=>e.clientWidth')>70
  if screenshot_dir:page.screenshot(path=str(Path(screenshot_dir)/'rsman-environment-1100.png'))
  page.locator('#back').click()
  # Bounded list rendering, full search, all matching selections and continued focus.
  page.locator('#loadRail').click()
  page.locator('#loadTargetList .load-target').first.wait_for()
  assert page.locator('#loadTargetList .load-target').count()==100
  page.locator('#loadNext').click()
  assert page.locator('#loadPageInfo').inner_text().startswith('101–200')
  page.locator('#loadFilter').fill('special-target')
  assert page.locator('#loadTargetList .load-target').count()==1
  page.locator('#loadAll').click()
  assert page.locator('#loadTargetList .load-target input').is_checked()
  page.locator('#loadFilter').fill('')
  assert page.locator('#loadTargetList .load-target').count()==100
  page.locator('#loadFilter').fill('special-target')
  assert page.locator('#loadTargetList .load-target input').is_checked()
  page.locator('#loadNone').click()
  assert not page.locator('#loadTargetList .load-target input').is_checked()
  stage=page.get_by_label('Stage 1 Duration (s)',exact=True)
  stage.focus();page.keyboard.press('Control+A');page.keyboard.type('125',delay=35)
  assert stage.input_value()=='125'
  assert stage.evaluate('(e)=>e===document.activeElement')
  assert page.locator('#loadTemplates [aria-pressed=true]').inner_text()=='Custom'
  target=page.get_by_label('Stage 1 Target users',exact=True)
  target.focus();page.keyboard.press('Control+A');page.keyboard.type('42',delay=35)
  assert target.input_value()=='42' and target.evaluate('(e)=>e===document.activeElement')
  if screenshot_dir:page.screenshot(path=str(Path(screenshot_dir)/'rsman-load-1100.png'))
  # Palette matches all requests without mounting them all.
  page.locator('#apiRail').click()
  page.keyboard.press('Meta+K')
  assert page.locator('#searchResults .palette-entry').count()==100
  page.keyboard.press('ArrowUp')
  assert page.locator('#paletteNext').is_disabled()
  page.keyboard.press('ArrowDown')
  assert page.locator('#palettePrevious').is_disabled()
  page.locator('#paletteNext').click()
  assert page.locator('#palettePageInfo').inner_text().startswith('101–200')
  page.locator('#searchInput').fill('Endpoint 7')
  assert page.locator('#searchResults .palette-label').first.inner_text()=='Endpoint 7'
  assert page.locator('#searchResults .palette-entry').count()==100
  page.locator('#searchInput').fill('special-target')
  assert page.locator('#searchResults .palette-entry').count()==1
  page.keyboard.press('Enter')
  page.wait_for_function("document.querySelector('#url').value.includes('special-target')")
  # Save in a collapsed folder reveals its row, with folder context.
  page.locator('#collapseCollections').click()
  page.locator('#newRequest').click()
  page.locator('#url').fill('https://example.test/new')
  page.locator('#save').click()
  page.locator('#itemName').fill('UI regression request')
  page.locator('#parentCollection').select_option(label='Team workspace 75 / API group 2')
  page.locator('#collectionForm button[type=submit]').click()
  page.wait_for_function("document.querySelector('#tree .request-row[aria-current=true]')?.textContent.includes('UI regression request')")
  assert page.locator('#collectionPath').inner_text()=='Team workspace 75 / API group 2'
  # Restore position after a temporary search, and move selection with arrow keys.
  page.locator('#expandCollections').click()
  page.locator('#collectionScroll').evaluate('(e)=>e.scrollTop=1200')
  original=page.locator('#collectionScroll').evaluate('(e)=>e.scrollTop')
  page.locator('#collectionSearch').fill('NASA')
  page.wait_for_function("document.querySelector('#collectionCount').textContent.includes('matched')")
  page.locator('#clearCollectionSearch').click()
  assert near(page.locator('#collectionScroll').evaluate('(e)=>e.scrollTop'),original)
  page.locator('#collectionSearch').focus();page.keyboard.press('ArrowDown')
  first=page.locator('#tree .collection-node > button').first.get_attribute('data-library-control')
  page.keyboard.press('ArrowDown')
  assert page.evaluate("document.activeElement.dataset.libraryControl")!=first
  print('responsive editor/compare/env, paginated load targets and palette, stage editing, saved-request reveal, search position and keyboard regressions passed')
  # v0.3 workspace/session: isolate saved tabs and restore them across project switches.
  page.set_viewport_size({'width':1440,'height':840})
  page.locator('#collectionSearch').fill('NASA')
  page.wait_for_function("document.querySelector('#collectionCount').textContent.includes('1 request')")
  page.locator('#tree .request-node .request-row').click()
  page.locator('#workspaceSwitch').click()
  page.locator('#workspacePick').click()
  if page.locator('#confirmDialog').is_visible():page.locator('#confirmOk').click()
  page.wait_for_function("document.querySelector('#workspaceSwitch').textContent.includes('Project B')")
  page.wait_for_function("document.querySelector('#collectionCount').textContent.includes('2 requests')")
  assert page.locator('#tabs .open-tab').count()==1
  assert page.locator('#url').input_value()==''
  page.locator('#collectionSearch').fill('First')
  page.wait_for_function("document.querySelector('#tree .request-node .request-row')!==null")
  page.locator('#tree .request-node .request-row').click()
  assert page.locator('#url').input_value()=='https://example.test/first'
  # OpenAPI: local YAML preview + generated requests; no network traffic.
  page.locator('#postman').click()
  page.locator('#pasted').fill("""openapi: 3.0.3
info:
  title: Demo specification
servers:
  - url: https://example.test
paths:
  /health:
    get:
      summary: Health check
      tags: [Status]
  /items:
    post:
      summary: New item
      tags: [Items]
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                qty:
                  type: integer
""")
  page.locator('#preview').click()
  page.wait_for_function("!document.querySelector('#confirmImport').disabled")
  assert '2 requests' in page.locator('#summary').inner_text()
  page.locator('#confirmImport').click()
  page.wait_for_function("window.__lastSaved?.at(-1)?.name==='Demo specification'")
  assert page.evaluate("window.__sent.length")==0
  # Collection runner: mock transport, ordered requests and redacted report.
  page.locator('#runnerRail').click()
  page.locator('#runnerCollection').select_option(label='Project B APIs')
  assert page.locator('#runnerCount').inner_text().startswith('2 requests')
  page.locator('#runnerRun').click()
  page.locator('#confirmOk').click()
  page.wait_for_function("document.querySelector('#runnerStatus').textContent.startsWith('Passed')")
  assert page.evaluate("window.__sent")==['https://example.test/first','https://example.test/second']
  assert page.locator('#runnerResults .runner-result').count()==2
  page.locator('#runnerExport').click()
  page.wait_for_function("window.__report?.runs?.length===2")
  assert page.evaluate("window.__report.ok")
  # Return to original project and restore the active NASA tab.
  page.locator('#workspaceSwitch').click()
  page.locator('#workspaceList button').filter(has_text='Local workspace').click()
  page.wait_for_function("document.querySelector('#workspaceSwitch').textContent.includes('Local workspace')")
  page.wait_for_function("document.querySelector('#url').value.includes('/nasa')")
  assert page.locator('#collectionCount').inner_text().startswith('235 collections')
  # Switch back and clean saved project tab and imported collection survive.
  page.locator('#workspaceSwitch').click()
  page.locator('#workspaceList button').filter(has_text='Project B').click()
  if page.locator('#confirmDialog').is_visible():page.locator('#confirmOk').click()
  page.wait_for_function("document.querySelector('#workspaceSwitch').textContent.includes('Project B')")
  page.wait_for_function("document.querySelector('#url').value.includes('/first')")
  page.wait_for_function("document.querySelector('#collectionCount').textContent.includes('4 requests')")
  print('workspace switching, session restore, YAML import and sequential runner passed')
  assert not errors,errors
  print('browser checks passed; no page errors; large tree, search, reveal, rename, collapse, resize, reload, light/dark and fixed headers')
  browser.close()
server.shutdown()
