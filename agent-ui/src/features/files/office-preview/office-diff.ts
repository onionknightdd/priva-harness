import { diffArrays } from "diff"
import type { OfficeElementBox, OfficeElementLocator } from "../office-assist/office-assist.types"
import type { SavedFileSelection } from "../element-assist/file-assist-provider"
import { emptyChanges, type PageItem } from "./office-view"

// Pair replacements within each changed run. Limit the edit search on large
// rewrites, where comparing by position is cheaper than finding a long edit script.
export function align<T>(before: T[], after: T[], equal: (a: T, b: T) => boolean, visit: (a?: T, b?: T) => void) {
  const parts = diffArrays(before, after, { comparator: equal, maxEditLength: 512 })
  let i = 0, j = 0, removed = 0, added = 0
  const pair = (end: number, next: number) => {
    while (i < end || j < next) visit(i < end ? before[i++] : undefined, j < next ? after[j++] : undefined)
  }
  for (const part of parts ?? []) {
    if (part.removed) removed += part.count
    else if (part.added) added += part.count
    else {
      pair(i + removed, j + added)
      removed = added = 0
      pair(i + part.count, j + part.count)
    }
  }
  pair(before.length, after.length)
}

function related(original: OfficeElementLocator, target: OfficeElementLocator) {
  if (original.part !== target.part) return false
  if (original.shapeId) return original.shapeId === target.shapeId &&
    (original.row === undefined || (original.row === target.row && original.column === target.column))
  if (original.paragraphId && target.paragraphId) return original.paragraphId === target.paragraphId
  return !!original.xpath && !!target.xpath && (original.xpath === target.xpath ||
    original.xpath.startsWith(target.xpath + "/") || target.xpath.startsWith(original.xpath + "/"))
}

export type AssetSignatures = Map<string, string>

function signature(node: Element, part: string, assets: AssetSignatures): unknown[] {
  const attributes = Array.from(node.attributes)
    .filter(attr => !/^(rsid.*|paraId|textId|xmlns)$/.test(attr.localName) && attr.prefix !== "xmlns")
    .filter(attr => !(node.localName === "cNvPr" && attr.localName === "id"))
    .map(attr => {
      const value = attr.namespaceURI?.endsWith("/relationships") ? assets.get(part + "#" + attr.value) : null
      return [attr.localName, value ?? attr.value]
    }).sort()
  const children = Array.from(node.children)
    .filter(child => !["proofErr", "lastRenderedPageBreak"].includes(child.localName))
  return [node.localName, attributes, children.length
    ? children.map(child => signature(child, part, assets)) : node.textContent]
}

function indexed(items: PageItem[], assets: AssetSignatures) {
  return items.map(item => ({ ...item, signature: JSON.stringify(signature(item.node, item.locator.part, assets)) }))
}

export function comparePages(before: PageItem[], after: PageItem[], annotations: SavedFileSelection[],
  oldAssets: AssetSignatures = new Map(), newAssets: AssetSignatures = new Map()) {
  const changes = emptyChanges()
  const matches = new Map<OfficeElementBox, OfficeElementBox>()
  const a = indexed(before, oldAssets)
  const b = indexed(after, newAssets)
  type Item = typeof a[number]
  const compare = (old?: Item, next?: Item) => {
    if (old && next) {
      if (old.group !== next.group || old.type !== next.type) {
        compare(old)
        compare(undefined, next)
        return
      }
      old.boxes.forEach((box, index) => {
        const destination = next.boxes[index] ?? next.boxes[0]
        if (destination) matches.set(box, destination)
      })
      if (old.signature === next.signature) return
    }
    const item = next ?? old
    if (!item) return
    const annotation = old && annotations.find(({ annotation }) =>
      (annotation.kind === "document" || annotation.kind === "presentation") && related(annotation.locator, old.locator))?.annotation.index
    changes.count++
    for (const box of item.boxes) changes.regions.push({ box, annotation, removed: !next })
  }
  // Match surviving IDs within their own story/slide. Some writers regenerate
  // IDs on every save, so align the remaining elements by their actual content.
  const key = (item: Item) => JSON.stringify([item.group, item.type, item.id])
  const identified = new Map(a.filter(item => item.id).map(item => [key(item), item]))
  const matched = new Set<Item>()
  for (const item of b) {
    if (!item.id) continue
    const old = identified.get(key(item))
    if (!old) continue
    compare(old, item)
    matched.add(old)
    matched.add(item)
    identified.delete(key(item))
  }
  align(a.filter(item => !matched.has(item)), b.filter(item => !matched.has(item)),
    (left, right) => left.group === right.group && left.type === right.type && left.signature === right.signature,
    compare)
  return { changes, matches }
}
