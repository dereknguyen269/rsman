import {ChainVariables} from './chain.mjs'
import {captureNames,evaluate} from './checks.mjs'
import {resolve} from './workspace.mjs'
import {build} from './request.mjs'
import {readReply} from './response.mjs'
import {redactText,secretValues} from './privacy.mjs'

export function runnerRequests(items,trail=[]){
  return items.flatMap(item=>Array.isArray(item.items)?runnerRequests(item.items,[...trail,item.name]):item.request?[{path:[...trail,item.name],request:item.request}]:[])
}

// Each run gets its own transient capture scope. Never write response bodies,
// captured values or credentials to disk or the collection report.
export async function runCollection(entries,{environment={},send,signal,stopOnFailure=false,runScript,onResult=()=>{}}){
  const chains=new ChainVariables(),scope='',runs=[]
  for(const item of entries){
    if(signal?.aborted)break
    const env=chains.values(scope,environment)
    let resolved,run={path:item.path.map(n=>redactText(n,secretValues(item.request,env))),method:item.request.method,elapsed:0,results:[]}
    try{
      const {request,save}=chains.prepare(scope,environment,captureNames(item.request),values=>build(resolved=resolve(item.request,values)))
      if(request.bytes)request.bytes=Array.from(request.bytes)
      const response=await send(request)
      if(signal?.aborted)break
      run.elapsed=response.elapsed;run.status=String(Number(response.status.split(' ')[0]))
      const {results,values}=await evaluate(item.request,response,{runScript})
      if(signal?.aborted)break
      const code=Number(response.status.split(' ')[0])
      if(!(item.request.assertions??[]).some(check=>check.target==='status'))results.unshift({name:'HTTP response',state:code>=200&&code<400?'pass':'fail',detail:'HTTP '+response.status})
      // Test diagnostics may contain actual results/captured secrets. Only retain
      // redacted test names and outcomes, not raw diagnostic detail.
      const secrets=[...secretValues(resolved,env),...Object.values(env).filter(v=>typeof v==='string'&&v.length>=3)]
      const assertionCount=(item.request.assertions??[]).length
      const httpCount=(item.request.assertions??[]).some(a=>a.target==='status')?0:1
      const captureCount=(item.request.captures??[]).length
      run.results=results.map((result,index)=>({name:index>=assertionCount+httpCount&&index<results.length-captureCount?'JavaScript check '+(index-assertionCount-httpCount+1):redactText(result.name,secrets),state:result.state}))
      if(!results.some(result=>result.state==='fail'))save(values)
    }catch(error){
      if(signal?.aborted)break
      // Native errors may include an unrecognized token in a URL. Keep errors
      // generic in exported reports; request editor can inspect a single failure.
      run.results.push({name:'Request could not be sent or evaluated',state:'fail'})
    }
    run.ok=!run.results.some(r=>r.state==='fail')
    runs.push(run);onResult(run,runs.length)
    if(stopOnFailure&&!run.ok)break
  }
  return {runs,total:entries.length,stopped:!!signal?.aborted,ok:runs.length===entries.length&&runs.every(r=>r.ok)}
}

export function createCollectionRunner({invoke,folders,environment,envName,collectionOptions,toast,confirm}){
  const $=id=>document.getElementById(id)
  let entries=[],options=[],controller=null,requestId=null,report=null,sequence=0,page=0
  const PAGE=100
  const status=$('runnerStatus'),list=$('runnerResults'),select=$('runnerCollection')
  function setBusy(busy){
    for(const id of ['runnerCollection','runnerStopOnFailure','runnerScripts','runnerRun'])$(id).disabled=busy
    $('runnerRun').disabled=busy||!entries.length
    $('runnerCancel').hidden=!busy
    $('runnerExport').disabled=busy||!report?.runs.length
  }
  function choose(){
    const selected=select.value===''?null:options[Number(select.value)]
    entries=selected?runnerRequests(selected.item.items,selected.label.split(' / ')):runnerRequests(folders())
    $('runnerCount').textContent=entries.length.toLocaleString()+' requests · Environment: '+(envName()||'none')
    $('runnerRun').disabled=!entries.length
  }
  function draw(){
    list.replaceChildren()
    const rows=report?.runs??[],start=page*PAGE
    const frag=document.createDocumentFragment()
    for(const run of rows.slice(start,start+PAGE)){
      const row=document.createElement('div');row.className='runner-result'
      const badge=document.createElement('strong');badge.className=run.ok?'success':'failure';badge.textContent=run.ok?'PASS':'FAIL'
      const info=document.createElement('div');info.className='runner-result-info'
      const name=document.createElement('span');name.textContent=run.method+' · '+run.path.join(' / ')
      const details=document.createElement('small');details.textContent=(run.status??'No response')+' · '+run.elapsed+' ms · '+run.results.map(r=>r.state.toUpperCase()+' '+r.name).join(' · ')
      info.append(name,details);row.append(badge,info);frag.append(row)
    }
    list.append(frag)
    $('runnerPageInfo').textContent=rows.length?(start+1)+'–'+Math.min(start+PAGE,rows.length)+' of '+rows.length:'No results yet'
    $('runnerPrevious').disabled=page===0;$('runnerNext').disabled=start+PAGE>=rows.length
  }
  select.onchange=choose
  $('runnerPrevious').onclick=()=>{if(page>0){page--;draw()}}
  $('runnerNext').onclick=()=>{if((page+1)*PAGE<(report?.runs.length??0)){page++;draw()}}
  $('runnerRun').onclick=async()=>{
    if(controller||!entries.length)return
    const selected=structuredClone(entries),env={...environment()}
    if(!await confirm('Run '+selected.length.toLocaleString()+' requests sequentially? Requests may modify data on the selected environment.','',{title:'Run collection',confirmLabel:'Run'}))return
    controller=new AbortController()
    report={runs:[],total:selected.length};page=0;$('runnerProgress').max=selected.length;$('runnerProgress').value=0;setBusy(true);draw()
    let failed=0
    try{
      const script=$('runnerScripts').checked?(await import('./script-runtime.mjs')).runJavaScript:undefined
      report=await runCollection(selected,{environment:env,signal:controller.signal,stopOnFailure:$('runnerStopOnFailure').checked,runScript:script,
        send:async request=>{
          requestId='runner-'+Date.now()+'-'+(++sequence)
          const start=performance.now()
          try{return readReply(await invoke('send_request',{request,requestId}),Math.round(performance.now()-start))}
          finally{requestId=null}
        },
        onResult:run=>{
          report.runs.push(run);if(!run.ok)failed++
          const n=report.runs.length
          status.textContent=n+' / '+selected.length+' completed · '+(n-failed)+' passed · '+failed+' failed'
          $('runnerProgress').max=selected.length;$('runnerProgress').value=n
          if(n<=100||n%25===0)draw()
        }})
      status.textContent=(report.stopped?'Stopped':report.ok?'Passed':report.runs.length<selected.length?'Stopped on failure':'Completed with failures')+' · '+report.runs.length+' / '+selected.length+' · '+failed+' failed'
    }catch(e){status.textContent='Could not run collection';toast?.('Collection runner failed','error')}
    finally{controller=null;requestId=null;setBusy(false);draw()}
  }
  $('runnerCancel').onclick=async()=>{
    controller?.abort()
    if(requestId)try{await invoke('cancel_request',{requestId})}catch{}
  }
  $('runnerExport').onclick=async()=>{
    if(!report?.runs.length)return
    try{
      const path=await invoke('save_response',{filename:'rsman-collection-report.json',content:JSON.stringify(report,null,2),bytes:null,base64:null,size:null})
      if(path)toast?.('Report saved')
    }catch{toast?.('Could not save report','error')}
  }
  return {busy:()=>!!controller,open(){
    if(controller)return
    options=collectionOptions(folders())
    const previous=select.selectedOptions[0]?.textContent
    select.replaceChildren(new Option('Entire workspace',''),...options.map(({label},i)=>new Option(label,String(i))))
    // Blank value must not accidentally map to option zero.
    const match=options.findIndex(p=>p.label===previous)
    select.value=match<0?'':String(match)
    choose();setBusy(false);draw()
  }}
}
