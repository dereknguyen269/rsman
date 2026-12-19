import {operators,targets} from './checks.mjs'

function add(parent, tag, text) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  parent.append(node)
  return node
}

function control(parent, label, options, value, change) {
  const field = add(parent,'label')
  add(field,'span',label)
  const input = add(field,options?'select':'input')
  if (options) for (const [key,text] of options) input.add(new Option(text,key))
  else input.autocomplete='off'
  input.value=value??''
  input.oninput=()=>{change(input.value);parent.dispatchEvent(new Event('restman-state-change',{bubbles:true}))}
  return input
}

function button(parent,label,action) {
  const node=add(parent,'button',label)
  node.type='button'
  node.onclick=action
  return node
}

export function renderTests(parent,request,scriptAccess) {
  const testItems = request.assertions ?? []
  const captureItems = request.captures ?? []
  function redraw(focusLabel) {
    parent.replaceChildren()
    renderTests(parent,request,scriptAccess)
    if(focusLabel)parent.querySelector(focusLabel)?.focus()
    parent.dispatchEvent(new Event('restman-state-change',{bubbles:true}))
  }
  const form = add(parent,'div')
  form.className='test-editor'
  const assertions=add(form,'fieldset')
  add(assertions,'legend','Assertions')
  for(const item of testItems){
    const row=add(assertions,'div')
    row.className='test-rule'
    control(row,'Check',Object.entries(targets).map(([key,target])=>[key,target.label]),item.target,kind=>{
      item.target=kind
      item.operator=targets[kind].operators[0]
      redraw()
    })
    if(item.target==='json') {
      const path=control(row,'JSON pointer',null,item.path,value=>{item.path=value})
      path.placeholder='/data/id'
    }
    const choices=targets[item.target]?.operators??[]
    control(row,'Condition',choices.map(key=>[key,operators[key]]),item.operator,operator=>{
      item.operator=operator
      redraw()
    })
    if(item.operator!=='exists'){
      const expected=control(row,'Expected',null,item.expected,value=>{item.expected=value})
      expected.placeholder=item.target==='status'?'200':item.target==='time'?'500':'Value or JSON literal'
    }
    const remove=button(row,'Remove',()=>{testItems.splice(testItems.indexOf(item),1);redraw('#addAssertion')})
    remove.setAttribute('aria-label','Remove assertion')
  }
  const addAssertion=button(assertions,'＋ Assertion',()=>{
    request.assertions=testItems
    testItems.push({target:'status',operator:'equals',expected:'200'})
    redraw()
    parent.querySelector('fieldset:first-of-type .test-rule:last-of-type select')?.focus()
  })
  addAssertion.id='addAssertion'

  const captures=add(form,'fieldset')
  add(captures,'legend','Capture variables')
  add(captures,'p','Use captured values as {{name}} in later requests.')
  for(const item of captureItems){
    const row=add(captures,'div')
    row.className='test-rule'
    control(row,'Variable name',null,item.name,value=>{item.name=value}).placeholder='token'
    control(row,'Source',[['json','JSON field'],['header','Response header']],item.source,source=>{
      item.source=source
      item.path=''
      redraw()
    })
    const path=control(row,item.source==='json'?'JSON pointer':'Header name',null,item.path,value=>{item.path=value})
    path.placeholder=item.source==='json'?'/data/token':'X-Request-ID'
    const remove=button(row,'Remove',()=>{captureItems.splice(captureItems.indexOf(item),1);redraw('#addCapture')})
    remove.setAttribute('aria-label','Remove capture')
  }
  const addCapture=button(captures,'＋ Capture',()=>{
    request.captures=captureItems
    captureItems.push({name:'',source:'json',path:''})
    redraw()
    parent.querySelector('fieldset:nth-of-type(2) .test-rule:last-of-type input')?.focus()
  })
  addCapture.id='addCapture'

  const advanced=add(form,'details')
  advanced.open=!!request.testScript
  add(advanced,'summary','JavaScript')
  const note=add(advanced,'p','Read response.status, response.json, response.headers, response.body or response.timeMs. Record checks with test(name, condition).')
  note.className='test-note'
  const label=add(advanced,'label')
  const enabled=add(label,'input')
  enabled.type='checkbox'
  enabled.checked=scriptAccess.enabled()
  enabled.onchange=()=>{scriptAccess.set(enabled.checked);parent.dispatchEvent(new Event('restman-state-change',{bubbles:true}))}
  label.append(' Enable JavaScript for this session')
  const code=add(advanced,'textarea')
  code.setAttribute('aria-label','JavaScript tests')
  code.spellcheck=false
  code.maxLength=32_768
  code.placeholder='test("Has an item", response.json?.data?.length > 0)'
  code.value=request.testScript??''
  code.oninput=()=>{request.testScript=code.value;parent.dispatchEvent(new Event('restman-state-change',{bubbles:true}))}
  let upgrading=false
  async function upgrade(){
    if(!advanced.open||!code.isConnected||upgrading)return
    upgrading=true
    try{
      await import('./code-editor.mjs')
      if(!code.isConnected)return
      const editor=document.createElement('restman-script-editor')
      editor.value=code.value
      editor.onEdit=value=>{request.testScript=value;parent.dispatchEvent(new Event('restman-state-change',{bubbles:true}))}
      const hadFocus=document.activeElement===code
      code.replaceWith(editor)
      if(hadFocus)editor.view.focus()
    }catch{
      // The plain textarea remains usable when the enhancement cannot load.
      upgrading=false
    }
  }
  advanced.addEventListener('toggle',upgrade)
  if(advanced.open)upgrade()
}
