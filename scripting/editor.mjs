import {basicSetup} from 'codemirror'
import {indentWithTab} from '@codemirror/commands'
import {javascript} from '@codemirror/lang-javascript'
import {HighlightStyle,indentUnit,syntaxHighlighting} from '@codemirror/language'
import {Compartment,EditorState,Prec} from '@codemirror/state'
import {EditorView,keymap,placeholder} from '@codemirror/view'
import {tags} from '@lezer/highlight'

const syntax=HighlightStyle.define([
  {tag:[tags.keyword,tags.operatorKeyword,tags.bool,tags.null],color:'var(--syntax-keyword)'},
  {tag:[tags.string,tags.special(tags.string),tags.regexp],color:'var(--syntax-string)'},
  {tag:[tags.number,tags.atom],color:'var(--syntax-number)'},
  {tag:[tags.comment,tags.lineComment,tags.blockComment],color:'var(--muted)',fontStyle:'italic'},
  {tag:[tags.propertyName,tags.function(tags.variableName),tags.function(tags.propertyName)],color:'var(--link)'},
  {tag:[tags.operator,tags.punctuation],color:'var(--subtle)'},
])
const theme=EditorView.theme({
  '&':{color:'var(--text)',backgroundColor:'var(--editor-bg)',fontSize:'12px',minHeight:'185px'},
  '&.cm-focused':{outline:'none'},
  '.cm-scroller':{fontFamily:'var(--mono)',lineHeight:'1.7',maxHeight:'56vh'},
  '.cm-content':{padding:'8px 0',caretColor:'var(--accent)'},
  '.cm-line':{paddingLeft:'8px',paddingRight:'8px'},
  '.cm-gutters':{color:'var(--muted)',backgroundColor:'var(--chrome)',borderRight:'1px solid var(--border)'},
  '.cm-lineNumbers .cm-gutterElement':{padding:'0 6px 0 8px'},
  '.cm-activeLineGutter, .cm-activeLine':{backgroundColor:'var(--selection-muted)'},
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection':{backgroundColor:'var(--selection)'},
  '.cm-cursor, .cm-dropCursor':{borderLeftColor:'var(--accent)'},
  '.cm-placeholder':{color:'var(--muted)'},
  '.cm-tooltip, .cm-panel':{backgroundColor:'var(--raised)',color:'var(--text)',borderColor:'var(--border)'},
  '.cm-panel input':{backgroundColor:'var(--editor-bg)'},
  '.cm-tooltip-autocomplete ul li[aria-selected]':{backgroundColor:'var(--selection)',color:'var(--text)'}
},{dark:true})

class ScriptEditor extends HTMLElement {
  connectedCallback(){
    if(this.view)return
    const mode=this.getAttribute('mode')||'js'
    const maxLength=Number(this.getAttribute('data-maxlength'))||32768
    const toolbar=document.createElement('div')
    toolbar.className='code-toolbar'
    const file=document.createElement('span')
    file.className='code-file'
    file.textContent=this.getAttribute('data-filename')||(mode==='json'?'body.json':mode==='raw'?'body.txt':'tests.js')
    const wrap=document.createElement('button')
    wrap.type='button'
    wrap.textContent='Wrap'
    wrap.setAttribute('aria-pressed','false')
    toolbar.append(file,wrap)
    if(mode==='json'){
      const format=document.createElement('button')
      format.type='button'
      format.textContent='Format'
      format.onclick=()=>this.onFormat?.()
      toolbar.append(format)
    }
    const editor=document.createElement('div')
    const status=document.createElement('div')
    status.className='code-status'
    const position=document.createElement('span')
    const hint=document.createElement('span')
    hint.textContent='Esc, then Tab to leave editor'
    status.append(position,hint)
    this.replaceChildren(toolbar,editor,status)

    const wrapMode=new Compartment()
    const cursor=(state)=>{
      const head=state.selection.main.head
      const line=state.doc.lineAt(head)
      position.textContent='Ln '+line.number+', Col '+(head-line.from+1)
    }
    this.view=new EditorView({
      doc:this.value??'',
      parent:editor,
      extensions:[
        Prec.high(keymap.of([{key:'Ctrl-Space',run:view=>{view.dom.dispatchEvent(new CustomEvent('restman-insert-variable',{bubbles:true}));return true}}])),
        basicSetup,...(mode==='raw'?[]:[javascript()]),theme,syntaxHighlighting(syntax),indentUnit.of('  '),keymap.of([indentWithTab]),
        wrapMode.of([]),
        EditorView.contentAttributes.of({'aria-label':this.getAttribute('data-label')||'JavaScript tests',spellcheck:'false'}),
        placeholder(this.getAttribute('data-placeholder')||(mode==='json'?'{\n  "key": "value"\n}':mode==='raw'?'':'test("Has an item", response.json?.data?.length > 0)')),
        EditorState.changeFilter.of(transaction=>!transaction.docChanged||transaction.newDoc.length<=maxLength),
        EditorView.updateListener.of(update=>{
          if(update.selectionSet||update.docChanged)cursor(update.state)
          if(update.docChanged)this.onEdit?.(update.state.doc.toString())
        })
      ]
    })
    cursor(this.view.state)
    wrap.onclick=()=>{
      const enabled=wrap.getAttribute('aria-pressed')!=='true'
      wrap.setAttribute('aria-pressed',String(enabled))
      this.view.dispatch({effects:wrapMode.reconfigure(enabled?EditorView.lineWrapping:[])})
      this.view.focus()
    }
  }
  disconnectedCallback(){
    this.view?.destroy()
    this.view=null
  }
}

customElements.define('restman-script-editor',ScriptEditor)
