import { Uint8ArrayReader, ZipReader, type FileEntry } from "@zip.js/zip.js/index-native.js"
import { JPG } from "image-size/types/jpg"
import { PNG } from "image-size/types/png"
import { View } from "image-size/types/view"
import { SaxesParser, type SaxesTagNS } from "saxes"
import { MAX_MODEL_RESOURCES, MAX_THREE_MF_BYTES } from "./model-asset"

const MiB = 1024 * 1024
const MAX_EXPANDED_BYTES = 1024 * MiB
const MAX_ARCHIVE_ENTRIES = 4096
export const MAX_SETTINGS_XML = 16 * MiB
export const MAX_PROFILE_JSON = 4 * MiB
const MODEL = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"
const TEXTURE = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dtexture"

export function packagePath(target: string, owner = "") {
  const decoded = decodeURIComponent(target)
  if (!decoded || /[\\?#:]/.test(decoded) || decoded.includes("\0") || decoded.startsWith("//") || /%2f/i.test(target)) {
    throw new Error("3MF model must reference a file inside its package")
  }
  const parts = decoded.startsWith("/") ? [] : owner.split("/").slice(0, -1)
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") {
      if (!parts.length) throw new Error("3MF model path escapes its package")
      parts.pop()
    } else parts.push(part)
  }
  return parts.join("/")
}

export class InvalidThreeMfXml extends Error {}
type TagHandler = (tag: SaxesTagNS) => void

function xmlStream(path: string, open: TagHandler, close?: TagHandler) {
  const parser = new SaxesParser({ xmlns: true, position: false })
  let depth = 0
  parser.on("opentag", tag => {
    if (++depth > 128) throw new InvalidThreeMfXml(`3MF XML is nested too deeply: ${path}`)
    open(tag)
  })
  parser.on("closetag", tag => { depth--; close?.(tag) })
  parser.on("error", () => { throw new InvalidThreeMfXml(`Invalid XML in 3MF package: ${path}`) })
  parser.on("doctype", () => { throw new InvalidThreeMfXml(`Unexpected DOCTYPE in 3MF package: ${path}`) })
  const decoder = new TextDecoder()
  return {
    write(chunk: Uint8Array) { parser.write(decoder.decode(chunk, { stream: true })) },
    end() { parser.write(decoder.decode()).close() },
  }
}

/** Index the central directory without inflating attachments. The Worker owns
 * the compressed bytes and drains one entry at a time, with backpressure. */
export class ThreeMfPackage {
  private reader: ZipReader<Uint8Array>
  private entries = new Map<string, FileEntry>()
  private remaining = MAX_EXPANDED_BYTES
  private textureBytes = 0
  private texturePixels = 0
  private textures = 0

  constructor(data: ArrayBuffer) {
    if (data.byteLength > MAX_THREE_MF_BYTES) throw new Error("3MF exceeds the 256 MiB file limit")
    this.reader = new ZipReader(new Uint8ArrayReader(new Uint8Array(data)), {
      useWebWorkers: false, checkSignature: true, checkOverlappingEntry: true,
    })
  }

  async open() {
    let count = 0
    for await (const entry of this.reader.getEntriesGenerator()) {
      if (++count > MAX_ARCHIVE_ENTRIES) throw new Error("3MF package exceeds the 4096 entry preview budget")
      if (entry.directory) continue
      const path = entry.filename
      if (this.entries.has(path)) throw new Error(`Duplicate 3MF package entry: ${path}`)
      if (entry.compressionMethod === 0 && entry.compressedSize !== entry.uncompressedSize) throw new Error("3MF package contains an invalid stored ZIP entry")
      this.entries.set(path, entry)
    }
    const [path] = (await this.relationships("")).models
    if (!path?.endsWith(".model")) throw new Error("3MF package has no internal model relationship")
    return path
  }

  close() { return this.reader.close() }
  has(path: string) { return this.entries.has(path) }
  size(path: string) { return this.entries.get(path)?.uncompressedSize ?? 0 }

  private async stream(path: string, limit: number, consume: (chunk: Uint8Array) => void) {
    const entry = this.entries.get(path)
    if (!entry) throw new Error(`3MF package is missing ${path}`)
    const { uncompressedSize: size } = entry
    if (!Number.isSafeInteger(size) || size < 0 || size > this.remaining || size > limit) {
      throw new Error(`3MF preview budget exceeded by ${path} (1 GiB total, ${limit / MiB} MiB for this resource)`)
    }
    // Charge the entry before reading. A malformed optional settings file
    // still consumes the budget even if its XML parser stops early.
    this.remaining -= size
    let actual = 0
    await entry.getData(new WritableStream<Uint8Array>({
      write(chunk) {
        actual += chunk.byteLength
        if (actual > size) throw new Error(`3MF entry exceeds declared size: ${path}`)
        consume(chunk)
      },
    }))
    if (actual !== size) throw new Error(`3MF entry size mismatch: ${path}`)
  }

  async xml(path: string, open: TagHandler, close?: TagHandler, progress?: (bytes: number) => void) {
    const parser = xmlStream(path, open, close)
    await this.stream(path, path.endsWith(".model") ? MAX_EXPANDED_BYTES : MAX_SETTINGS_XML, chunk => {
      parser.write(chunk)
      progress?.(chunk.byteLength)
    })
    parser.end()
  }

  async bytes(path: string, texture = false) {
    // Only profile JSON and referenced textures need consecutive storage.
    const limit = texture ? 64 * MiB - this.textureBytes : MAX_PROFILE_JSON
    let value: Uint8Array | undefined
    let offset = 0
    await this.stream(path, limit, chunk => {
      value ??= new Uint8Array(this.size(path))
      value.set(chunk, offset)
      offset += chunk.byteLength
    })
    if (texture) this.textureBytes += offset
    return value ?? new Uint8Array()
  }

  // A small compressed image can still require a very large decoded surface.
  // Inspect only PNG/JPEG headers, before creating Blob URLs or GPU textures.
  checkTexture(path: string, type: string, bytes: Uint8Array) {
    const view = View.from(bytes)
    const format = type === "image/png" ? PNG : type === "image/jpeg" || type === "image/jpg" ? JPG : undefined
    let size
    try {
      if (format?.validate(view)) size = format.calculate(view)
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof TypeError)) throw error
    }
    if (!size?.width || !size.height) throw new Error(`3MF textures must be valid embedded PNG or JPEG images: ${path}`)
    this.texturePixels += size.width * size.height
    if (++this.textures > MAX_MODEL_RESOURCES || this.texturePixels > 32 * 1024 ** 2 || Math.max(size.width, size.height) > 8192) {
      throw new Error(`3MF texture preview budget exceeded by ${path} (${MAX_MODEL_RESOURCES} textures, 8192 px per side, 32 Mi pixels total)`)
    }
  }

  async relationships(owner: string) {
    const slash = owner.lastIndexOf("/") + 1
    const path = `${owner.slice(0, slash)}_rels/${owner.slice(slash)}.rels`
    const models = new Set<string>(), textures = new Set<string>()
    if (!owner || this.has(path)) await this.xml(path, ({ local, attributes: a }) => {
      if (local !== "Relationship" || (a.TargetMode && a.TargetMode.value !== "Internal")) return
      const type = a.Type?.value
      if (type === MODEL || type === TEXTURE) {
        const target = packagePath(a.Target?.value ?? "", owner)
        if (type === MODEL) models.add(target)
        else textures.add(target)
      }
    })
    return { models, textures }
  }
}
