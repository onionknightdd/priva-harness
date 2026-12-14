import { strFromU8, unzipSync } from "fflate"
import type { AssetSignatures } from "./office-diff"

// For changes outside the element indexes (themes, styles, slide order), a
// general notice is preferable to guessing a region. Ignore ZIP timestamps,
// compression and metadata-only saves. Bound extra work on large workbooks.
export function packageContentChanged(before: ArrayBuffer, after: ArrayBuffer) {
  let remaining = 32 * 1024 * 1024
  const unpack = (input: ArrayBuffer) => unzipSync(new Uint8Array(input), {
    filter: entry => {
      if (entry.name.startsWith("docProps/") || entry.name.endsWith("/")) return false
      remaining -= entry.originalSize
      return remaining >= 0
    },
  })
  const a = unpack(before), b = unpack(after)
  return remaining < 0 || Object.keys(a).length !== Object.keys(b).length ||
    Object.keys(a).some(name => a[name].length !== b[name]?.length || a[name].some((value, i) => b[name][i] !== value))
}

// A picture or chart can change without any change to the XML referencing it.
export async function assetSignatures(data: ArrayBuffer): Promise<AssetSignatures> {
  const assets = new Map<string, string>()
  const bytes = new Uint8Array(data)
  const rels = unzipSync(bytes, { filter: file => file.name.endsWith(".rels") })
  const targets = new Map<string, string[]>()
  for (const [path, xml] of Object.entries(rels)) {
    const owner = path.replace(/(^|\/)_rels\//, "$1").slice(0, -5)
    for (const link of new DOMParser().parseFromString(strFromU8(xml), "application/xml").documentElement.children) {
      if (link.getAttribute("TargetMode") === "External" || !/\/(image|chart|chartEx)$/.test(link.getAttribute("Type") ?? "")) continue
      const target = link.getAttribute("Target")
      if (!target) continue
      const name = new URL(target, "https://office.local/" + owner).pathname.slice(1)
      const keys = targets.get(name) ?? []
      keys.push(owner + "#" + link.getAttribute("Id"))
      targets.set(name, keys)
    }
  }
  if (!targets.size) return assets
  let remaining = 64 * 1024 * 1024
  const media = unzipSync(bytes, { filter: file => {
    if (!targets.has(file.name) || file.originalSize > remaining) return false
    remaining -= file.originalSize
    return true
  } })
  for (const [name, file] of Object.entries(media)) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", file as Uint8Array<ArrayBuffer>))
    for (const key of targets.get(name) ?? []) assets.set(key, digest.join("."))
  }
  return assets
}
