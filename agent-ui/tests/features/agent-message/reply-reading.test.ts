import assert from "node:assert/strict"
import { test } from "node:test"
import { fromMarkdown } from "mdast-util-from-markdown"

import { diagramHeading } from "../../../src/components/ai-elements/mermaid-render.ts"
import { remarkAlerts } from "../../../src/features/agent-message/markdown-alerts.ts"
import { replyFileLabels } from "../../../src/features/agent-message/reply-file-labels.ts"

test("file references add only the shortest unique parent suffix across answer blocks", () => {
  const labels = replyFileLabels([
    "[index.ts](sandbox:/workspace/api/src/index.ts)",
    "[index.ts](sandbox:/workspace/app/src/index.ts)",
    "`lib/notes.md` and `lib/notes.md`",
    "```ts\nconst example = `app/notes.md`\n```",
  ].join("\n\n"))
  assert.deepEqual([...labels], [
    ["/workspace/api/src/index.ts", "api/src/index.ts"],
    ["/workspace/app/src/index.ts", "app/src/index.ts"],
  ])
  assert.equal(replyFileLabels("`one/a.md` and `two/a.md`").get("one/a.md"), "one/a.md")
})

test("only recognized standalone alert markers change quote layout", () => {
  const tree = fromMarkdown("> [!TIP]\n> Save a copy.\n\n> [!NOTE] is part of this sentence.\n\n> [!CUSTOM]")
  remarkAlerts()(tree)
  assert.deepEqual(tree.children.map(node => node.data?.hName), ["reply-alert", undefined, undefined])
  assert.equal(tree.children[0].data?.hProperties?.kind, "tip")
  assert.equal(JSON.stringify(tree.children[0]).includes("Save a copy."), true)
})

test("diagram titles prefer author frontmatter and ignore Mermaid comments", () => {
  assert.deepEqual(diagramHeading("---\ntitle: 'Request path'\n---\n%% a comment\ngraph LR\n A-->B"), { title: "Request path", kind: "flowchart" })
  assert.equal(diagramHeading("%%{init: {}}%%\nsequenceDiagram\nA->>B: hello").kind, "sequence")
  assert.equal(diagramHeading("constructor").kind, undefined)
})
