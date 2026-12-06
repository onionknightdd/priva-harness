/**
 * Strict, DOM-free controlled SVG parser and validator shared by the A2UI renderer.
 * Produces an explicit AST so callers render React elements without innerHTML.
 */

export const MAX_SVG_MARKUP_LENGTH = 16_000
export const MAX_SVG_ELEMENTS = 200
export const MAX_SVG_DEPTH = 12

export interface SvgViewBox {
  minX: number
  minY: number
  width: number
  height: number
}

export interface SvgElementNode {
  kind: "element"
  tag: string
  attrs: Record<string, string>
  children: SvgAstNode[]
}

export interface SvgTextNode {
  kind: "text"
  value: string
}

export type SvgAstNode = SvgElementNode | SvgTextNode

export interface ParsedControlledSvg {
  viewBox: SvgViewBox
  children: SvgAstNode[]
}

const ALLOWED_TAGS = new Set([
  "svg", "g", "defs", "title", "desc",
  "rect", "circle", "ellipse", "line", "polyline", "polygon", "path",
  "text", "tspan",
  "marker", "linearGradient", "radialGradient", "stop", "clipPath",
])

const TEXT_CONTAINERS = new Set(["text", "tspan", "title", "desc"])

const ALLOWED_ATTRS = new Set([
  // Structure & geometry
  "id", "viewBox", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
  "width", "height", "d", "points", "dx", "dy", "transform",
  // Paint & stroke
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
  "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin",
  "stroke-miterlimit", "opacity", "paint-order", "vector-effect",
  // Typography
  "font-size", "font-weight", "font-family", "font-style", "letter-spacing",
  "text-anchor", "dominant-baseline", "alignment-baseline",
  // Markers, gradients & clips
  "marker-start", "marker-mid", "marker-end",
  "markerWidth", "markerHeight", "refX", "refY", "orient", "markerUnits",
  "gradientUnits", "gradientTransform", "spreadMethod",
  "offset", "stop-color", "stop-opacity",
  "clip-path", "clipPathUnits",
  "preserveAspectRatio",
  // Accessibility
  "role", "aria-label", "aria-hidden",
])

const URL_REFERENCE_ATTRS = new Set([
  "fill", "stroke", "clip-path", "marker-start", "marker-mid", "marker-end",
])

const FORBIDDEN_VALUE_PATTERN = /javascript:|vbscript:|data:|http:|https:|expression\s*\(|@import|&#/iu
const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u
const LOCAL_URL_PATTERN = /^url\(\s*#([A-Za-z_][A-Za-z0-9_-]{0,63})\s*\)$/u
const SAFE_COLOR_OR_TOKEN = /^(?:none|transparent|currentColor|inherit|#[0-9a-fA-F]{3,8}|(?:rgb|rgba|hsl|hsla|oklch)\([^()]+\)|var\(--[a-zA-Z0-9_-]+(?:\s*,\s*[^()]+)?\)|[a-zA-Z]{3,24})$/u
const SAFE_TRANSFORM = /^(?:\s*(?:translate|scale|rotate|skewX|skewY|matrix)\(\s*[-+0-9.,\s]+?\s*\)\s*)+$/u

function decodeEntities(raw: string): string {
  return raw.replace(/&(lt|gt|amp|quot|apos|#(\d+)|#x([0-9a-fA-F]+));/gu, (full, named: string, dec?: string, hex?: string) => {
    if (named === "lt") return "<"
    if (named === "gt") return ">"
    if (named === "amp") return "&"
    if (named === "quot") return '"'
    if (named === "apos") return "'"
    const code = dec !== undefined ? Number.parseInt(dec, 10) : hex !== undefined ? Number.parseInt(hex, 16) : Number.NaN
    if (!Number.isFinite(code) || code < 0x20 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      throw new Error(`Unsupported XML character reference "${full}" in SVG markup.`)
    }
    return String.fromCodePoint(code)
  })
}

export function parseSvgViewBox(raw: string): SvgViewBox {
  const parts = raw.trim().split(/[\s,]+/u).filter(Boolean)
  if (parts.length !== 4) {
    throw new Error("Svg viewBox must contain exactly four numbers: 'minX minY width height'.")
  }
  const nums = parts.map((part) => Number(part))
  if (nums.some((value) => !Number.isFinite(value))) {
    throw new Error("Svg viewBox values must be finite numbers.")
  }
  const [minX, minY, width, height] = nums as [number, number, number, number]
  if (width <= 0 || height <= 0 || width > 10_000 || height > 10_000) {
    throw new Error("Svg viewBox width and height must be positive numbers up to 10000.")
  }
  return { minX, minY, width, height }
}

function validateAttribute(tag: string, name: string, rawValue: string, definedIds: Set<string>, referencedIds: Set<string>): string {
  const value = decodeEntities(rawValue).trim()
  if (name.toLowerCase().startsWith("on") || name === "style" || name === "href" || name.endsWith(":href")) {
    throw new Error(`Attribute "${name}" is not allowed on SVG <${tag}>.`)
  }
  if (!ALLOWED_ATTRS.has(name)) {
    throw new Error(`Attribute "${name}" is not allowed on SVG <${tag}>.`)
  }
  if (/\p{Cc}/u.test(value.replace(/[\t\n\r]/gu, ""))) {
    throw new Error(`Attribute "${name}" on SVG <${tag}> contains control characters.`)
  }
  if (FORBIDDEN_VALUE_PATTERN.test(value)) {
    throw new Error(`Attribute "${name}" on SVG <${tag}> contains a forbidden URL or script expression.`)
  }
  if (name === "id") {
    if (!ID_PATTERN.test(value)) {
      throw new Error(`Invalid SVG id "${value}". Use letters, numbers, '-' or '_'.`)
    }
    if (definedIds.has(value)) {
      throw new Error(`Duplicate SVG id "${value}".`)
    }
    definedIds.add(value)
    return value
  }
  if (name === "transform") {
    if (value !== "" && !SAFE_TRANSFORM.test(value)) {
      throw new Error(`Unsupported transform "${value}" on SVG <${tag}>.`)
    }
    return value
  }
  if (URL_REFERENCE_ATTRS.has(name)) {
    if (/url\s*\(/iu.test(value)) {
      const match = LOCAL_URL_PATTERN.exec(value)
      if (!match?.[1]) {
        throw new Error(`Attribute "${name}" on SVG <${tag}> may only reference a local defs id via url(#id).`)
      }
      referencedIds.add(match[1])
      return value
    }
    if (name === "fill" || name === "stroke") {
      if (!SAFE_COLOR_OR_TOKEN.test(value)) {
        throw new Error(`Unsupported ${name} value "${value}" on SVG <${tag}>.`)
      }
    } else if (value !== "none") {
      throw new Error(`Attribute "${name}" on SVG <${tag}> must be "none" or url(#id).`)
    }
    return value
  }
  if (name === "stop-color" && !SAFE_COLOR_OR_TOKEN.test(value)) {
    throw new Error(`Unsupported stop-color "${value}" on SVG <${tag}>.`)
  }
  if (name === "viewBox") {
    parseSvgViewBox(value)
  }
  return value
}

function parseAttributes(
  source: string,
  start: number,
  tag: string,
  definedIds: Set<string>,
  referencedIds: Set<string>,
): { attrs: Record<string, string>; nextIndex: number; selfClosing: boolean } {
  const attrs: Record<string, string> = {}
  let i = start
  const len = source.length

  while (i < len) {
    while (i < len && /\s/u.test(source[i]!)) i += 1
    if (i >= len) throw new Error(`Unclosed SVG <${tag}> tag.`)
    if (source[i] === ">") return { attrs, nextIndex: i + 1, selfClosing: false }
    if (source[i] === "/" && source[i + 1] === ">") return { attrs, nextIndex: i + 2, selfClosing: true }

    const nameStart = i
    while (i < len && /[A-Za-z0-9:_-]/u.test(source[i]!)) i += 1
    const name = source.slice(nameStart, i)
    if (!name) throw new Error(`Malformed attribute in SVG <${tag}> tag.`)

    while (i < len && /\s/u.test(source[i]!)) i += 1
    if (source[i] !== "=") throw new Error(`Attribute "${name}" on SVG <${tag}> must have a quoted value.`)
    i += 1
    while (i < len && /\s/u.test(source[i]!)) i += 1

    const quote = source[i]
    if (quote !== '"' && quote !== "'") {
      throw new Error(`Attribute "${name}" on SVG <${tag}> must be quoted.`)
    }
    i += 1
    const valueStart = i
    while (i < len && source[i] !== quote) i += 1
    if (i >= len) throw new Error(`Unterminated attribute "${name}" on SVG <${tag}>.`)
    const rawValue = source.slice(valueStart, i)
    i += 1

    if (name in attrs) {
      throw new Error(`Duplicate attribute "${name}" on SVG <${tag}>.`)
    }
    attrs[name] = validateAttribute(tag, name, rawValue, definedIds, referencedIds)
  }

  throw new Error(`Unclosed SVG <${tag}> tag.`)
}

function prefixSvgIds(nodes: SvgAstNode[], prefix: string): SvgAstNode[] {
  return nodes.map((node) => {
    if (node.kind === "text") return node
    const attrs: Record<string, string> = {}
    for (const [key, value] of Object.entries(node.attrs)) {
      if (key === "id") {
        attrs[key] = `${prefix}-${value}`
      } else if (URL_REFERENCE_ATTRS.has(key)) {
        const match = LOCAL_URL_PATTERN.exec(value)
        attrs[key] = match?.[1] ? `url(#${prefix}-${match[1]})` : value
      } else {
        attrs[key] = value
      }
    }
    return {
      kind: "element",
      tag: node.tag,
      attrs,
      children: prefixSvgIds(node.children, prefix),
    }
  })
}

export function parseControlledSvg(viewBoxRaw: string, markupRaw: string, idPrefix?: string): ParsedControlledSvg {
  const viewBox = parseSvgViewBox(viewBoxRaw)
  if (markupRaw.length > MAX_SVG_MARKUP_LENGTH) {
    throw new Error(`Svg markup exceeds ${MAX_SVG_MARKUP_LENGTH} characters.`)
  }
  const source = markupRaw.trim()
  if (source === "") {
    throw new Error("Svg markup must not be empty.")
  }
  if (/<!(?:DOCTYPE|ENTITY|\[CDATA\[)|<\?/iu.test(source)) {
    throw new Error("SVG DOCTYPE, entity, CDATA, and XML processing instructions are not allowed.")
  }

  const definedIds = new Set<string>()
  const referencedIds = new Set<string>()
  const rootChildren: SvgAstNode[] = []
  const stack: SvgElementNode[] = []
  let elementCount = 0
  let i = 0
  const len = source.length

  while (i < len) {
    const nextTag = source.indexOf("<", i)
    if (nextTag === -1) {
      const trailing = source.slice(i)
      if (trailing.trim() !== "") {
        const parent = stack[stack.length - 1]
        if (!parent || !TEXT_CONTAINERS.has(parent.tag)) {
          throw new Error("Unexpected text outside SVG <text>, <tspan>, <title>, or <desc>.")
        }
        parent.children.push({ kind: "text", value: decodeEntities(trailing) })
      }
      break
    }

    if (nextTag > i) {
      const chunk = source.slice(i, nextTag)
      if (chunk.trim() !== "") {
        const parent = stack[stack.length - 1]
        if (!parent || !TEXT_CONTAINERS.has(parent.tag)) {
          throw new Error("Unexpected text outside SVG <text>, <tspan>, <title>, or <desc>.")
        }
        parent.children.push({ kind: "text", value: decodeEntities(chunk) })
      }
      i = nextTag
    }

    if (source.startsWith("<!--", i)) {
      const endComment = source.indexOf("-->", i + 4)
      if (endComment === -1) throw new Error("Unterminated XML comment in SVG markup.")
      i = endComment + 3
      continue
    }

    if (source.startsWith("</", i)) {
      i += 2
      const closeStart = i
      while (i < len && /[A-Za-z0-9:_-]/u.test(source[i]!)) i += 1
      const closeTag = source.slice(closeStart, i)
      while (i < len && /\s/u.test(source[i]!)) i += 1
      if (source[i] !== ">") throw new Error(`Malformed closing tag </${closeTag}> in SVG markup.`)
      i += 1
      const popped = stack.pop()
      if (!popped || popped.tag !== closeTag) {
        throw new Error(`Mismatched closing tag </${closeTag}> in SVG markup.`)
      }
      continue
    }

    i += 1
    const tagStart = i
    while (i < len && /[A-Za-z0-9:_-]/u.test(source[i]!)) i += 1
    const tag = source.slice(tagStart, i)
    if (!tag || !ALLOWED_TAGS.has(tag)) {
      throw new Error(`SVG element <${tag || "?"}> is not allowed.`)
    }
    elementCount += 1
    if (elementCount > MAX_SVG_ELEMENTS) {
      throw new Error(`Svg markup exceeds ${MAX_SVG_ELEMENTS} elements.`)
    }
    if (stack.length + 1 > MAX_SVG_DEPTH) {
      throw new Error(`Svg nesting depth exceeds ${MAX_SVG_DEPTH}.`)
    }

    const { attrs, nextIndex, selfClosing } = parseAttributes(source, i, tag, definedIds, referencedIds)
    i = nextIndex

    const node: SvgElementNode = { kind: "element", tag, attrs, children: [] }
    const parent = stack[stack.length - 1]
    if (parent) parent.children.push(node)
    else rootChildren.push(node)

    if (!selfClosing) stack.push(node)
  }

  if (stack.length > 0) {
    throw new Error(`Unclosed SVG element <${stack[stack.length - 1]!.tag}>.`)
  }
  for (const ref of referencedIds) {
    if (!definedIds.has(ref)) {
      throw new Error(`SVG references undefined local id "#${ref}". Define it in <defs>.`)
    }
  }

  // If the author wrapped everything in a single outer <svg>...</svg>, unwrap its children
  // while prohibiting nested <svg> elements inside.
  let normalized = rootChildren
  if (normalized.length === 1 && normalized[0]?.kind === "element" && normalized[0].tag === "svg") {
    normalized = normalized[0].children
  }
  const checkNoInnerSvg = (nodes: SvgAstNode[]): void => {
    for (const node of nodes) {
      if (node.kind === "element") {
        if (node.tag === "svg") {
          throw new Error("Nested <svg> elements are not allowed inside Svg markup.")
        }
        checkNoInnerSvg(node.children)
      }
    }
  }
  checkNoInnerSvg(normalized)

  if (normalized.length === 0) {
    throw new Error("Svg markup must contain at least one visible SVG element.")
  }

  return {
    viewBox,
    children: idPrefix ? prefixSvgIds(normalized, idPrefix) : normalized,
  }
}
