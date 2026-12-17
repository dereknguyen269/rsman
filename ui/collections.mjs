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
