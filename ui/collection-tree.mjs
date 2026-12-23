// Sidebar-only view model. Collection data stays untouched; requests retain
// their original object identity for Save, move, rename, and context menus.
const normalize=value=>String(value??'').normalize('NFKC').toLowerCase()
// Opaque, stable expansion keys avoid storing collection names in preferences.
// Reordering unique names doesn't change a key; duplicate names get ordinals.
function token(value){
  let a=2166136261,b=2246822519
  for(let i=0;i<value.length;i++){
    const c=value.charCodeAt(i)
    a=Math.imul(a^c,16777619)
    b=Math.imul(b^c,3266489917)
  }
  return (a>>>0).toString(36)+'-'+(b>>>0).toString(36)
}
const rank=node=>node.item.pinned?0:node.item.favorite?1:2
export function indexCollections(items){
  const byItem=new WeakMap(),folders=[],pinned=[],favorites=[]
  let requests=0
  function visit(list,parent=null){
    const occurrence=new Map()
    const nodes=list.map(item=>{
      const folder=Array.isArray(item.items)
      const type=folder?'folder':'request'
      const name=String(item.name??'')
      const local=JSON.stringify([type,name])
      const ordinal=occurrence.get(local)??0
      occurrence.set(local,ordinal+1)
      const key=token(JSON.stringify([parent?.key??'root',local,ordinal]))
      const label=parent?parent.label+' / '+name:name
      const node={item,key,label,folder,parent,depth:parent?parent.depth+1:0}
      byItem.set(item,node)
      if(item.pinned)pinned.push(node)
      if(item.favorite)favorites.push(node)
      if(folder){
        folders.push(node)
        node.children=visit(item.items,node)
        node.requestCount=node.children.reduce((n,c)=>n+c.requestCount,0)
      }else{
        requests++
        node.requestCount=1
      }
      // The URL is searched in memory only, never rendered into a title or saved.
      node.search=normalize(label+' '+(item.request?.method??'')+' '+(item.request?.url??''))
      return node
    })
    return nodes.sort((a,b)=>rank(a)-rank(b))
  }
  const roots=visit(items)
  return {roots,byItem,folders,pinned,favorites,requests}
}

// The projection traverses every matching branch, but only visible rows are
// rendered. A search automatically exposes ancestor paths without modifying
// the user's saved expansion state. Empty folders can match by name.
export function projectCollections(index,query,expanded,searchClosed=new Set()){
  const words=normalize(query).trim().split(/\s+/).filter(Boolean)
  const searching=words.length>0
  let matches=0,folderMatches=0
  const visible=new Map()
  if(searching){
    function match(node){
      const own=words.every(word=>node.search.includes(word))
      let count=0,children=false
      if(node.folder){
        for(const child of node.children){
          const result=match(child)
          if(result){children=true;count+=result.count}
        }
        if(own)folderMatches++
      }else if(own){matches++;count=1}
      if(own||children){const result={count};visible.set(node,result);return result}
      return null
    }
    for(const root of index.roots)match(root)
  }
  const rows=[]
  function append(nodes){
    for(const node of nodes){
      const result=visible.get(node)
      if(searching&&!result)continue
      const open=node.folder&&(searching?!searchClosed.has(node.key):expanded.has(node.key))
      rows.push({node,open,count:searching?result.count:node.requestCount})
      if(open)append(node.children)
    }
  }
  append(index.roots)
  return {rows,searching,requests:searching?matches:index.requests,folders:searching?folderMatches:index.folders.length}
}
export function revealAncestors(node,expanded){
  for(let parent=node?.parent;parent;parent=parent.parent)expanded.add(parent.key)
}
export function readExpanded(storage){
  try{
    const keys=JSON.parse(storage?.getItem('rsman.collectionExpansion.v1')??'[]')
    return new Set(Array.isArray(keys)?keys.filter(key=>typeof key==='string'&&/^[a-z0-9]+-[a-z0-9]+$/.test(key)):[])
  }catch{return new Set()}
}
export function saveExpanded(storage,expanded){
  try{storage?.setItem('rsman.collectionExpansion.v1',JSON.stringify([...expanded]))}catch{}
}
export const COLLECTION_PAGE=120
