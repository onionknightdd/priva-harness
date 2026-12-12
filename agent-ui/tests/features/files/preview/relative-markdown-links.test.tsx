import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { after, test } from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { defaultRemarkPlugins, Streamdown } from "streamdown"

import {
  relativeMarkdownLink,
  remarkRelativeFileLinks,
  resolveRelativeMarkdownPath,
} from "../../../../src/features/files/preview/renderers/relative-markdown-links.ts"

const hooks = registerHooks({
  load: (url, context, nextLoad) =>
    url.endsWith(".css") ? { format: "module", source: "export default {}", shortCircuit: true } : nextLoad(url, context),
})
after(() => hooks.deregister())

const { MarkdownRenderer } = await import("../../../../src/features/files/preview/renderers/markdown-renderer.tsx")

test("relativeMarkdownLink accepts relative file paths and rejects schemes, fragments, and unsafe prefixes", () => {
  for (const url of [
    "agent-runner-test-flakiness-under-load.md",
    "docs/front-end-desgin.md",
    "docs/front-end-desgin.md#layout-approval",
    "./notes/api.md",
    "../MEMORY.md",
    "/docs/guide.md",
    "topics/a:b.md",
  ]) {
    assert.equal(relativeMarkdownLink(url), url, url)
  }

  for (const url of [
    undefined,
    null,
    123,
    "",
    "   ",
    "#section",
    "?query=1",
    "//evil.com/path",
    "\\\\server\\share\\file.md",
    "/\\evil.com/path",
    "https://example.com/file.md",
    "http://localhost:5173/file.md",
    "mailto:user@example.com",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "vbscript:msgbox(1)",
    "C:/workspace/file.md",
    "foo\nbar.md",
    "foo\u0000bar.md",
  ]) {
    assert.equal(relativeMarkdownLink(url), null, String(url))
  }
})

test("resolveRelativeMarkdownPath resolves sibling, nested, parent, percent-encoded, and hash paths", () => {
  assert.equal(
    resolveRelativeMarkdownPath("/home/u/.claude/projects/repo/memory/MEMORY.md", "agent-runner-test-flakiness-under-load.md"),
    "/home/u/.claude/projects/repo/memory/agent-runner-test-flakiness-under-load.md",
  )
  assert.equal(
    resolveRelativeMarkdownPath("/home/u/.claude/projects/repo/memory/MEMORY.md", "./topics/my%20note.md#heading"),
    "/home/u/.claude/projects/repo/memory/topics/my note.md",
  )
  assert.equal(
    resolveRelativeMarkdownPath("/home/u/.claude/projects/repo/memory/topics/api.md", "../MEMORY.md?raw=1"),
    "/home/u/.claude/projects/repo/memory/MEMORY.md",
  )
  assert.equal(
    resolveRelativeMarkdownPath("/work/app/AGENTS.md", "/work/other/CLAUDE.md"),
    "/work/other/CLAUDE.md",
  )
  assert.equal(resolveRelativeMarkdownPath("/work/app/AGENTS.md", "%2F%2Fevil.com/x.md"), null)
  assert.equal(resolveRelativeMarkdownPath("/work/app/AGENTS.md", "javascript:alert(1)"), null)
})

test("MarkdownRenderer renders relative links without [blocked] while keeping dangerous schemes blocked", () => {
  const markdown = [
    "- [Flakiness note](agent-runner-test-flakiness-under-load.md)",
    "- [`docs/front-end-desgin.md`](docs/front-end-desgin.md#layout-approval)",
    "- [Ref guide][guide]",
    "- [External](https://example.com/docs)",
    "- [Unsafe js](javascript:alert(1))",
    "- [Unsafe data](data:text/html,hi)",
    "- [Unsafe file](file:///etc/passwd)",
    "",
    "`[literal](foo.md)`",
    "",
    "[guide]: ./guide.md",
    "",
    '<relative-link target="javascript:alert(1)">raw-html</relative-link>',
  ].join("\n")

  const html = renderToStaticMarkup(createElement(MarkdownRenderer, {
    content: markdown,
    resolveRelativeLink: (target) =>
      target === "agent-runner-test-flakiness-under-load.md"
        ? { label: "/memory/agent-runner-test-flakiness-under-load.md", onNavigate: () => {} }
        : null,
  }))

  // Resolvable relative link becomes an interactive button with no [blocked]
  assert.match(html, /<button[^>]*data-relative-link="agent-runner-test-flakiness-under-load\.md"[^>]*>Flakiness note<\/button>/u)
  // Unresolved relative links preserve inline formatting and path title, without [blocked] or <a href>
  assert.match(html, /<span[^>]*title="docs\/front-end-desgin\.md#layout-approval"[^>]*data-relative-link="docs\/front-end-desgin\.md#layout-approval"[^>]*>.*<code[^>]*>docs\/front-end-desgin\.md<\/code>.*<\/span>/u)
  assert.match(html, /<span[^>]*title="\.\/guide\.md"[^>]*data-relative-link="\.\/guide\.md"[^>]*>Ref guide<\/span>/u)
  // Inline code stays literal
  assert.ok(html.includes("[literal](foo.md)"))
  // Raw HTML with dangerous target does not receive data-relative-link or button behavior
  assert.match(html, /<span class="wrap-anywhere">raw-html<\/span>/u)
  // Dangerous schemes remain blocked by rehype-harden (and only those 3)
  assert.equal((html.match(/\[blocked\]/gu) ?? []).length, 3)
  assert.ok(!html.includes("javascript:alert(1)"))

  // Verify the remark plugin directly stays harmless inside static Streamdown
  const staticHtml = renderToStaticMarkup(createElement(Streamdown, {
    mode: "static",
    remarkPlugins: [...Object.values(defaultRemarkPlugins), remarkRelativeFileLinks],
    allowedTags: { "relative-link": ["target", "title"] },
  }, "- [Item](item.md)"))
  assert.ok(!staticHtml.includes("[blocked]"))
  assert.ok(staticHtml.includes("<relative-link"))
})
