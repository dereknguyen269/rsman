// Copy only the changed branch so open tabs can retain their saved request references.
export function replaceItem(items, target, replacement) {
  const index = items.indexOf(target)
  if (index >= 0) {
    const changed = items.slice()
    changed.splice(index, 1, ...(replacement ? [replacement] : []))
    return changed
  }
  for (const [index, item] of items.entries()) {
    if (!item.items) continue
    const children = replaceItem(item.items, target, replacement)
    if (children !== item.items) {
      const changed = items.slice()
      changed[index] = {...item, items: children}
      return changed
    }
  }
  return items
}

export function collectionOptions(items, path = []) {
  return items.flatMap(item => item.items
    ? [{item, label: [...path, item.name].join(' / ')}, ...collectionOptions(item.items, [...path, item.name])]
    : [])
}

export function containsItem(item, target) {
  return item === target || !!item.items?.some(child => containsItem(child, target))
}

function siblingsOf(items, target) {
  if (items.includes(target)) return items
  for (const item of items) {
    if (!item.items) continue
    const siblings = siblingsOf(item.items, target)
    if (siblings) return siblings
  }
  return null
}

// `pinned` floats an item to the top of its sibling list; `favorite` collects
// it in the sidebar Favorites section. Both live on the item as optional
// booleans, so absent means neither and old collections.json files need no
// migration. The key is deleted (not set false) when cleared, keeping files clean.
export function withFlag(item, flag, on) {
  const next = {...item}
  if (on) next[flag] = true
  else delete next[flag]
  return next
}

export function sortItems(items) {
  const rank = item => item.pinned ? 0 : item.favorite ? 1 : 2
  return [...items].sort((a, b) => rank(a) - rank(b)) // Array.sort is stable: file order wins ties
}

export function flaggedItems(items, flag, path = []) {
  const found = []
  for (const item of items) {
    const itemPath = [...path, item.name]
    if (item[flag]) found.push({item, path: itemPath, label: itemPath.join(' / ')})
    if (item.items) found.push(...flaggedItems(item.items, flag, itemPath))
  }
  return found
}

export function nextCopyName(name, names) {
  const used = new Set(names)
  const base = name + ' copy'
  let label = base
  for (let i = 2; used.has(label); i++) label = base + ' ' + i
  return label
}

export function moveItem(items, target, destination) {
  const source = siblingsOf(items, target)
  if (!source) throw Error('This item is no longer in the collection.')
  if (destination && (containsItem(target, destination) || !siblingsOf(items, destination))) {
    throw Error('Choose a destination outside the item being moved.')
  }
  if (source === (destination?.items ?? items)) return items
  function transform(list) {
    const result = []
    let changed = false
    for (const item of list) {
      if (item === target) {
        changed = true
        continue
      }
      if (item.items) {
        const children = transform(item.items)
        if (children !== item.items) {
          changed = true
          result.push({...item, items: children})
          continue
        }
      }
      result.push(item)
    }
    if (list === (destination?.items ?? items)) {
      changed = true
      result.push(target)
    }
    return changed ? result : list
  }
  return transform(items)
}

export function duplicateItem(items, target) {
  const siblings = siblingsOf(items, target)
  if (!siblings) throw Error('This item is no longer in the collection.')
  const copy = structuredClone(target)
  // A duplicate is a new item, not a second entry in the Pinned/Favorites quick lists.
  ;(function clearFlags(node) {
    delete node.pinned
    delete node.favorite
    node.items?.forEach(clearFlags)
  })(copy)
  copy.name = nextCopyName(target.name, siblings.map(item => item.name))
  // Inserting alongside the original keeps any open tab linked to the original object.
  const index = siblings.indexOf(target)
  const copySiblings = [...siblings.slice(0, index + 1), copy, ...siblings.slice(index + 1)]
  if (siblings === items) return copySiblings
  const parent = collectionOptions(items).find(({item}) => item.items === siblings).item
  return replaceItem(items, parent, {...parent, items: copySiblings})
}
