import assert from "node:assert/strict"
import { test } from "node:test"
import { JSDOM } from "jsdom"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { CreativityIcon } from "../../../src/features/creativity-3d/creativity-icon"
import { getWorkspaceModule } from "../../../src/features/workspace/workspace-modules"

test("workspace and project icons keep distinct paint references when both are visible", () => {
  const TabIcon = getWorkspaceModule("creativity-3d").icon
  const html = renderToStaticMarkup(createElement("div", null,
    createElement(TabIcon), createElement(CreativityIcon, { size: 36 }),
  ))
  const icons = JSDOM.fragment(html).querySelectorAll("svg.lucide-box-dashed")
  assert.equal(icons.length, 2)
  const ids = new Set<string>()
  for (const icon of icons) {
    const gradient = icon.querySelector("linearGradient")
    assert.ok(gradient?.id)
    assert.equal(icon.getAttribute("stroke"), `url(#${gradient.id})`)
    assert.equal(icon.getAttribute("aria-hidden"), "true")
    assert.equal(new Set(Array.from(gradient.querySelectorAll("stop"), stop => stop.getAttribute("stop-color"))).size, 3)
    ids.add(gradient.id)
  }
  assert.equal(ids.size, icons.length)
})
