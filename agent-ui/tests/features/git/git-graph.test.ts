import assert from "node:assert/strict"
import { test } from "node:test"
import { layoutGitGraph } from "../../../src/features/git/git-graph.ts"

test("a merge splits into distinct tracks and joins only at the shared parent", () => {
  const commits = [
    { id: "merge", parents: ["main", "feature"] },
    { id: "feature", parents: ["start"] },
    { id: "main", parents: ["start"] },
    { id: "start", parents: [] },
  ]
  const graph = layoutGitGraph(commits, "merge")
  assert.equal(graph.width, 2)
  assert.deepEqual(graph.rows, [
    { column: 0, through: [], incoming: [], outgoing: [0, 1] },
    { column: 1, through: [0], incoming: [1], outgoing: [1] },
    { column: 0, through: [1], incoming: [0], outgoing: [0] },
    { column: 0, through: [], incoming: [0, 1], outgoing: [] },
  ])
  assert.deepEqual(layoutGitGraph(commits.slice(0, 2), "merge").rows, graph.rows.slice(0, 2))
})

test("newer unmerged tips leave HEAD in the primary lane, including when HEAD is their ancestor", () => {
  const { rows } = layoutGitGraph([
    { id: "other", parents: ["base"] }, { id: "ahead", parents: ["head"] },
    { id: "head", parents: ["base"] }, { id: "base", parents: [] },
  ], "head")
  assert.deepEqual(rows.map((row) => row.column), [1, 2, 0, 0])
  assert.deepEqual(rows[2], { column: 0, through: [1], incoming: [2], outgoing: [0] })
  assert.deepEqual(rows[3].incoming, [0, 1])
})

test("octopus merges, separate roots and repositories without a HEAD have no phantom edges", () => {
  const { rows } = layoutGitGraph([
    { id: "merge", parents: ["first", "second", "third"] },
    { id: "second", parents: [] }, { id: "separate", parents: [] },
    { id: "first", parents: [] }, { id: "third", parents: [] },
  ], null)
  assert.deepEqual(rows[0].outgoing, [0, 1, 2])
  assert.deepEqual(rows[2], { column: 1, through: [0, 2], incoming: [], outgoing: [] })
  assert.deepEqual(rows[4].through, [])
})

test("appending history keeps earlier lanes and a reserved HEAD across pages", () => {
  const commits = [
    { id: "topic", parents: ["head"] }, { id: "other", parents: ["start"] },
    { id: "head", parents: ["main", "merged"] }, { id: "merged", parents: ["start"] },
    { id: "main", parents: ["start"] }, { id: "start", parents: [] },
  ]
  const first = layoutGitGraph(commits.slice(0, 2), "head")
  const second = layoutGitGraph(commits.slice(2, 4), "head", first)
  const full = layoutGitGraph(commits.slice(4), "head", second)
  assert.deepEqual(full, layoutGitGraph(commits, "head"))
  assert.deepEqual(first.pending.slice(1), ["head", "start"])
  assert.equal(full.rows[0], first.rows[0])
  assert.equal(full.rows[3], second.rows[3])
})

test("a thousand sibling tips share their common parent track without inventing ancestry", () => {
  const tips = Array.from({ length: 1000 }, (_, index) => ({ id: String(index), parents: ["base"] }))
  const graph = layoutGitGraph([...tips, { id: "base", parents: [] }], "base")
  assert.equal(graph.width, 3)
  assert.ok(graph.rows.slice(0, -1).every((row) => !row.incoming.length && row.outgoing[0] === 1))
  assert.deepEqual(graph.rows.at(-1), { column: 0, through: [], incoming: [1], outgoing: [] })
})
