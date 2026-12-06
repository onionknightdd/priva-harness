import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import { after, test } from "node:test"
import { JSDOM } from "jsdom"

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost", pretendToBeVisual: true })
for (const key of ["window", "document", "navigator", "HTMLElement", "HTMLButtonElement", "Element", "Node", "Document", "DocumentFragment", "SVGElement", "MutationObserver", "getComputedStyle", "customElements", "CustomEvent", "Event", "KeyboardEvent", "ShadowRoot", "CSSStyleSheet"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key as keyof typeof dom.window] })
}
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
})
dom.window.matchMedia = (query) => ({ matches: query.includes("prefers-reduced-motion"), media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, onchange: null })
const hooks = registerHooks({ load(url, context, nextLoad) {
  if (url.endsWith(".css")) return { format: "module", source: "export default {}", shortCircuit: true }
  return nextLoad(url, context)
} })
after(() => { hooks.deregister(); dom.window.close() })

const React = await import("react")
const { act } = React
const { createRoot } = await import("react-dom/client")
const { default: i18n } = await import("../../../src/i18n/index.ts")
await i18n.changeLanguage("en")
const { AgentToRendererMessageSchema } = await import("@a2ui/web_core/v1_0")
const { A2uiVisual } = await import("../../../src/features/agent-message/a2ui/a2ui-visual.tsx")
const { buildDiagramHierarchy, computeDiagramEdgeRoutes } = await import("../../../src/features/agent-message/a2ui/diagram-layout.ts")

function fixture() {
  const data = JSON.parse(readFileSync(new URL("../../fixtures/a2ui/diagrams.json", import.meta.url), "utf8")) as { messages: unknown[] }
  return data.messages.map((message) => AgentToRendererMessageSchema.parse(message))
}

async function mount(node: React.ReactNode) {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const render = async (next: React.ReactNode) => { await act(async () => { root.render(next) }) }
  await render(node)
  return { host, render, async close() { await act(async () => root.unmount()); host.remove() } }
}

test("buildDiagramHierarchy partitions nested groups and cross-group edges into topological layers", () => {
  const layers = buildDiagramHierarchy(
    [
      { id: "workspace", label: "React Workspace", kind: "group" },
      { id: "chat", label: "Agent Chat", parent: "workspace" },
      { id: "office", label: "office-engine", parent: "workspace" },
      { id: "api", label: "Sandbox File API" },
      { id: "k8s", label: "K8s Sandbox" },
    ],
    [
      { from: "chat", to: "api" },
      { from: "office", to: "api", label: "GET / PUT" },
      { from: "api", to: "k8s" },
    ],
  )
  assert.deepEqual(
    layers.map((layer) => layer.map((item) => item.node.id)),
    [["workspace"], ["api"], ["k8s"]],
  )
  assert.deepEqual(
    layers[0]?.[0]?.layers.map((layer) => layer.map((item) => item.node.id)),
    [["chat", "office"]],
  )
})

test("computeDiagramEdgeRoutes generates orthogonal paths and labels in TB and LR directions", () => {
  const rects = new Map([
    ["chat", { x: 20, y: 20, width: 160, height: 100 }],
    ["office", { x: 220, y: 20, width: 200, height: 100 }],
    ["api", { x: 100, y: 180, width: 220, height: 64 }],
  ])
  const routes = computeDiagramEdgeRoutes(
    [
      { from: "chat", to: "api" },
      { from: "office", to: "api", label: "GET / PUT" },
    ],
    rects,
    "TB",
  )
  assert.equal(routes.length, 2)
  assert.match(routes[0]!.path, /^M 100 120 L 100 /u)
  assert.equal(routes[1]!.label, "GET / PUT")
  assert.ok(routes[1]!.labelX > 320)

  const lrRects = new Map([
    ["a", { x: 10, y: 20, width: 100, height: 50 }],
    ["b", { x: 180, y: 20, width: 100, height: 50 }],
  ])
  const lrRoutes = computeDiagramEdgeRoutes([{ from: "a", to: "b", label: "RPC" }], lrRects, "LR")
  assert.equal(lrRoutes.length, 1)
  assert.equal(lrRoutes[0]!.path, "M 110 45 L 180 45")
  assert.equal(lrRoutes[0]!.label, "RPC")
})

test("canonical diagrams fixture renders nested groups, badges, embedded Svg wireframes, standalone Svg, and lightbox", async () => {
  const view = await mount(<A2uiVisual messages={fixture()} />)
  try {
    assert.equal(view.host.querySelector('[role="alert"]'), null, view.host.textContent ?? "")

    // Diagram card with nested group and child nodes
    const group = view.host.querySelector<HTMLElement>('[data-diagram-node-id="workspace"]')
    assert.ok(group)
    assert.equal(group.getAttribute("data-diagram-kind"), "group")
    assert.ok(group.querySelector('[data-diagram-node-id="chat"]'))
    assert.ok(group.querySelector('[data-diagram-node-id="office"]'))

    // Badges on office-engine node
    const badges = Array.from(group.querySelectorAll(".a2ui-diagram-badge")).map((el) => el.textContent)
    assert.deepEqual(badges, ["DOCX", "XLSX", "PPTX"])

    // Bound dynamic title on Sandbox File API node
    const apiNode = view.host.querySelector<HTMLElement>('[data-diagram-node-id="api"]')
    assert.ok(apiNode)
    assert.equal(apiNode.getAttribute("data-diagram-tone"), "accent")
    assert.match(apiNode.textContent ?? "", /Sandbox File API/)

    // Embedded Svgs render frameless inside Diagram nodes (no nested expand button)
    const inlineSvgs = view.host.querySelectorAll(".a2ui-svg-inline svg.a2ui-svg-graphic")
    assert.equal(inlineSvgs.length, 2)
    assert.equal(inlineSvgs[0]?.getAttribute("role"), "img")
    assert.equal(inlineSvgs[0]?.getAttribute("aria-label"), "Minimal chat transcript wireframe with an edit report button")

    // Standalone Svg card with bound description and prefixed defs marker id
    const standaloneCard = view.host.querySelector(".a2ui-svg-card")
    assert.ok(standaloneCard)
    const standaloneSvg = standaloneCard.querySelector("svg.a2ui-svg-graphic")
    assert.ok(standaloneSvg)
    assert.equal(standaloneSvg.getAttribute("aria-label"), "Browser requests byte ranges from Sandbox File API")
    const marker = standaloneSvg.querySelector("marker")
    assert.ok(marker?.id.endsWith("-arr"))
    const line = standaloneSvg.querySelector("line")
    assert.equal(line?.getAttribute("marker-end"), `url(#${marker?.id})`)

    // Open and close lightbox on the Diagram card
    const expandButton = view.host.querySelector<HTMLButtonElement>(".a2ui-diagram-card .a2ui-visual-expand")
    assert.ok(expandButton)
    await act(async () => expandButton.click())
    const dialog = document.body.querySelector<HTMLElement>('[data-slot="a2ui-visual-lightbox"]')
    assert.ok(dialog)
    assert.equal(dialog.getAttribute("role"), "dialog")

    await act(async () => {
      window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" }))
    })
    assert.equal(document.body.querySelector('[data-slot="a2ui-visual-lightbox"]'), null)
  } finally {
    await view.close()
  }
})
