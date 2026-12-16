import tempfile,subprocess,time,os,sys,http.client,json,threading
from pathlib import Path
from http.server import HTTPServer,BaseHTTPRequestHandler
class Echo(BaseHTTPRequestHandler):
 def do_POST(self):
  self.send_response(201)
  self.end_headers()
  self.wfile.write(self.headers['X-Test'].encode()+self.rfile.read(int(self.headers['Content-Length'])))
server=HTTPServer(('127.0.0.1',0),Echo)
threading.Thread(target=server.serve_forever,daemon=True).start()
exe=Path(sys.argv[1] if len(sys.argv)>1 else './restman').resolve()
print('bytes',exe.stat().st_size)
assert exe.stat().st_size<10000000
with tempfile.TemporaryDirectory() as d:
 for i in range(3):
  start=time.perf_counter()
  p=subprocess.Popen([exe,'--no-open'],cwd=d,stdout=subprocess.PIPE,env=dict(os.environ,no_proxy='127.0.0.1'))
  try:
   link=p.stdout.readline().decode().strip()
   base,key=link.split('/#')
   def call(path,body='',auth=key):
    h=http.client.HTTPConnection('127.0.0.1',int(base.split(':')[-1]),timeout=5)
    h.request('GET' if '.' in path or path=='/' else 'POST',path,body.encode(),{'Origin':base,'X-RESTman':auth})
    resp=h.getresponse()
    return resp.status,resp.read().decode()
   assert 'RESTman' in call('/')[1]
   print('launch to HTML ms',round((time.perf_counter()-start)*1000,2))
   for f in ['request','editor','workspace']:assert call('/'+f+'.mjs')[1]==Path(f+'.mjs').read_text()
   assert call('/load',auth='wrong')[0]==403
   assert call('/local')[0]==200
   sample='[{"name":"Demo","items":[]}]'
   if i:assert call('/load')==(200,sample)
   assert call('/save',sample)[0]==200
   assert call('/prefs','{"Dev":{"token":"dummy"}}')[0]==200
   assert 'dummy' not in call('/load')[1]
   assert call('/send','GET\nfile:///test\n\n')[0]==400
   status,text=call('/send',f'POST\nhttp://127.0.0.1:{server.server_port}/\nX-Test: yes\n\nhello')
   assert status==200 and '201' in text and text.endswith('yeshello'),text
   if '--ui' in sys.argv:
    from playwright.sync_api import sync_playwright
    with sync_playwright() as w:
     b=w.chromium.launch()
     page=b.new_page()
     page.set_default_timeout(5000)
     page.goto(link)
     page.click('#imp')
     page.fill('dialog[open] textarea',f"curl '{base}/?q=yes' -H 'X-Test: demo'")
     page.click('#apply')
     page.locator('main input[type=checkbox]').first.uncheck()
     assert page.input_value('#url')==base+'/'
     page.click('#send')
     page.wait_for_selector('pre:has-text("200 OK")')
     page.click('#exp')
     assert 'X-Test: demo' in page.input_value('dialog[open] textarea')
     page.click('#cancel')
     page.click('#postman')
     export={'info':{'name':'Example','schema':'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'},'item':[{'name':'Read','request':{'url':base+'/'}}]}
     page.set_input_files('#file',{'name':'example.json','mimeType':'application/json','buffer':json.dumps(export).encode()})
     page.click('#confirmImport')
     page.wait_for_selector('#status:has-text("Imported Example")')
     page.reload()
     page.get_by_role('button',name='GET Read').click()
     page.click('#send')
     page.wait_for_selector('pre:has-text("200 OK")')
     page.click('#postman')
     page.fill('#pasted',json.dumps({'name':'Local','_postman_variable_scope':'environment','values':[{'key':'id','value':'123'}]}))
     page.click('#preview')
     page.click('#confirmImport')
     page.wait_for_selector('#status:has-text("Imported Local")')
     assert page.input_value('#env')=='Local'
     assert call('/save',sample)[0]==200
     b.close()
   time.sleep(.2)
   if sys.platform=='linux':
    print(next(x for x in Path(f'/proc/{p.pid}/status').read_text().splitlines() if x.startswith('VmRSS')))
  finally:
   p.terminate();p.wait()
