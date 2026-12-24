import test from 'node:test'
import assert from 'node:assert/strict'
import {indexCollections,projectCollections,revealAncestors,readExpanded,saveExpanded,COLLECTION_PAGE} from './ui/collection-tree.mjs'

const request=(name,method='GET',url='https://example.test/'+name)=>({name,request:{method,url}})
const folder=(name,items,flags={})=>({name,items,...flags})

test('large workspace initially renders root items only, with recursive counts',()=>{
  const items=Array.from({length:52},(_,i)=>folder('Collection '+i,
    Array.from({length:5},(_,j)=>folder('Group '+j,Array.from({length:60},(_,k)=>request('Request '+k))))))
  const index=indexCollections(items)
  assert.equal(index.requests,15600)
  const projection=projectCollections(index,'',new Set())
  assert.equal(projection.rows.length,52)
  assert.equal(projection.rows[0].count,300)
  assert.equal(projection.rows[0].open,false)
  const all=new Set(index.folders.map(n=>n.key))
  assert.equal(projectCollections(index,'',all).rows.length,15912)
  assert.equal(COLLECTION_PAGE,120)
})

test('filter searches across collapsed folders by path, method, and URL without changing expansion',()=>{
  const match=request('Invoices','POST','https://api.example.test/billing/v2')
  const sibling=request('Orders','GET','https://api.example.test/billing/v2')
  const child=folder('Payments',[match,sibling])
  const root=folder('Operations',[child,folder('Reports',[request('Totals')])])
  const index=indexCollections([root])
  const expanded=new Set([index.byItem.get(root).key])
  const before=[...expanded]
  const result=projectCollections(index,'operations post billing',expanded)
  assert.deepEqual(result.rows.map(x=>x.node.item),[root,child,match])
  assert.equal(result.requests,1)
  assert.equal(result.rows[0].count,1)
  assert.deepEqual([...expanded],before)
  assert.deepEqual(projectCollections(index,'',expanded).rows.map(x=>x.node.item),[root,child,root.items[1]])
  assert.equal(projectCollections(index,'not-found',expanded).rows.length,0)
})

test('folder name matches descendants, empty collection matches, and filter collapse is temporary',()=>{
  const empty=folder('Weather empty',[])
  const root=folder('Weather',[request('Forecast'),folder('History',[request('Archive')])])
  const index=indexCollections([root,empty])
  const state=new Set()
  const result=projectCollections(index,'weather',state)
  assert.equal(result.requests,2)
  assert.equal(result.folders,3)
  assert.equal(result.rows.length,5)
  const closed=new Set([index.byItem.get(root).key])
  const hidden=projectCollections(index,'weather',state,closed)
  assert.equal(hidden.rows.length,2)
  assert.equal(hidden.requests,2)
  assert.equal(state.size,0)
})

test('pins and favorites are stable and duplicate folder names have independent keys',()=>{
  const a=folder('Duplicate',[request('One')])
  const b=folder('Duplicate',[request('Two')],{favorite:true})
  const c=folder('Pinned',[request('Three')],{pinned:true})
  const index=indexCollections([a,b,c])
  assert.deepEqual(index.roots.map(n=>n.item),[c,b,a])
  assert.notEqual(index.byItem.get(a).key,index.byItem.get(b).key)
  const expanded=new Set([index.byItem.get(a).key])
  assert.deepEqual(projectCollections(index,'',expanded).rows.map(x=>x.node.item),[c,b,a,a.items[0]])
  assert.deepEqual(index.pinned.map(x=>x.item),[c])
  assert.deepEqual(index.favorites.map(x=>x.item),[b])
})

test('reveal expands ancestors, keeps item identity, and only stores opaque folder keys',()=>{
  const target=request('token-sensitive-request')
  const root=folder('secret-workspace',[folder('Nested',[target])])
  const index=indexCollections([root])
  const state=new Set()
  revealAncestors(index.byItem.get(target),state)
  assert.equal(state.size,2)
  assert.deepEqual(projectCollections(index,'',state).rows.map(x=>x.node.item),[root,root.items[0],target])
  let raw
  const storage={setItem:(_key,value)=>raw=value,getItem:()=>raw}
  saveExpanded(storage,state)
  assert.ok(!raw.includes('secret-workspace'))
  assert.ok(!raw.includes('token-sensitive-request'))
  assert.deepEqual(readExpanded(storage),state)
  assert.deepEqual(readExpanded({getItem(){throw Error('disabled')}}),new Set())
  assert.deepEqual(readExpanded({getItem:()=>JSON.stringify(['valid-1','in valid',123])}),new Set(['valid-1']))
})

test('expansion keys survive reordering unique folders and request edits',()=>{
  const a=folder('A',[request('Old')]),b=folder('B',[])
  const first=indexCollections([a,b])
  const renamedRequest={...a,items:[request('New')]}
  const second=indexCollections([b,renamedRequest])
  assert.equal(first.byItem.get(a).key,second.byItem.get(renamedRequest).key)
  assert.equal(first.byItem.get(b).key,second.byItem.get(b).key)
})
