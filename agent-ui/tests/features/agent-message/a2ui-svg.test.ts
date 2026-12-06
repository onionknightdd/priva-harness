import assert from "node:assert/strict"
import { test } from "node:test"

import { parseControlledSvg, parseSvgViewBox } from "../../../src/features/agent-message/a2ui/svg-sanitize.ts"

test("parseSvgViewBox accepts four finite numbers with positive dimensions", () => {
  assert.deepEqual(parseSvgViewBox("0 0 420 110"), { minX: 0, minY: 0, width: 420, height: 110 })
  assert.deepEqual(parseSvgViewBox("-10, -20, 200.5, 80"), { minX: -10, minY: -20, width: 200.5, height: 80 })
  assert.throws(() => parseSvgViewBox("0 0 100"), /four numbers/)
  assert.throws(() => parseSvgViewBox("0 0 0 100"), /positive numbers/)
  assert.throws(() => parseSvgViewBox("0 0 100 -5"), /positive numbers/)
  assert.throws(() => parseSvgViewBox("0 0 NaN 100"), /finite/)
})

test("parseControlledSvg builds a sanitized AST, unwraps outer svg, and prefixes local defs ids", () => {
  const parsed = parseControlledSvg(
    "0 0 200 100",
    "<svg viewBox='0 0 200 100'><defs><marker id='arr' viewBox='0 0 10 10' refX='8' refY='5' markerWidth='6' markerHeight='6' orient='auto'><path d='M 0 0 L 10 5 L 0 10 z' fill='var(--a2ui-diagram-edge)'/></marker></defs><line x1='10' y1='50' x2='180' y2='50' stroke='var(--a2ui-diagram-accent)' marker-end='url(#arr)'/><text x='95' y='30' text-anchor='middle'>GET &amp; PUT</text></svg>",
    "scope1",
  )
  assert.equal(parsed.children.length, 3)
  const defs = parsed.children[0]
  assert.equal(defs?.kind, "element")
  if (defs?.kind === "element") {
    const marker = defs.children[0]
    assert.equal(marker?.kind, "element")
    if (marker?.kind === "element") {
      assert.equal(marker.attrs.id, "scope1-arr")
    }
  }
  const line = parsed.children[1]
  assert.equal(line?.kind, "element")
  if (line?.kind === "element") {
    assert.equal(line.attrs["marker-end"], "url(#scope1-arr)")
  }
  const text = parsed.children[2]
  assert.equal(text?.kind, "element")
  if (text?.kind === "element") {
    assert.deepEqual(text.children, [{ kind: "text", value: "GET & PUT" }])
  }
})

test("parseControlledSvg rejects unsafe tags, attributes, external URLs, and malformed nesting", () => {
  const cases: [string, RegExp][] = [
    ["<script>alert(1)</script>", /<script> is not allowed/],
    ["<foreignObject width='10' height='10'/>", /<foreignObject> is not allowed/],
    ["<image href='https://evil.test/x.png'/>", /<image> is not allowed/],
    ["<use href='#x'/>", /<use> is not allowed/],
    ["<rect x='0' y='0' width='10' height='10' onclick='alert(1)'/>", /onclick/],
    ["<rect x='0' y='0' width='10' height='10' style='fill:red'/>", /style/],
    ["<rect x='0' y='0' width='10' height='10' fill='url(https://evil.test/#a)'/>", /forbidden URL/],
    ["<rect x='0' y='0' width='10' height='10' fill='url(#missing)'/>", /undefined local id/],
    ["<g><svg viewBox='0 0 10 10'><rect width='5' height='5'/></svg></g>", /Nested <svg>/],
    ["<!DOCTYPE svg><rect width='10' height='10'/>", /DOCTYPE/],
    ["<rect width='10' height='10'></g>", /Mismatched closing tag/],
    ["<g><rect width='10' height='10'/>", /Unclosed SVG element/],
  ]
  for (const [markup, pattern] of cases) {
    assert.throws(() => parseControlledSvg("0 0 100 100", markup), pattern, `Expected failure for ${markup}`)
  }
})
