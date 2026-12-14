import type { GitCommit } from "@/lib/api/git-repository"

export type GraphRow = {
  column: number
  through: number[]
  incoming: number[]
  outgoing: number[]
}

type GraphLayout = {
  rows: GraphRow[]
  width: number
  pending: (string | null)[]
  reserveHead: boolean
}

export function layoutGitGraph(commits: readonly Pick<GitCommit, "id" | "parents">[], head: string | null, previous?: GraphLayout | null): GraphLayout {
  const pending = previous?.pending.slice() ?? []
  let reserveHead = previous?.reserveHead ?? Boolean(head)

  function freeColumn() {
    const first = reserveHead ? 1 : 0
    const free = pending.findIndex((target, index) => index >= first && !target)
    return free < 0 ? Math.max(first, pending.length) : free
  }

  const rows = commits.map(({ id, parents }): GraphRow => {
    const through: number[] = []
    const incoming: number[] = []
    pending.forEach((target, column) => {
      if (target === id) {
        incoming.push(column)
        pending[column] = null
      } else if (target) through.push(column)
    })
    if (id === head) reserveHead = false
    const column = id === head ? 0 : incoming[0] ?? freeColumn()
    const outgoing = parents.map((parent, index) => {
      if (index === 0 && id !== head && !incoming.length) {
        const shared = pending.indexOf(parent)
        if (shared >= 0) return shared
      }
      const lane = index === 0 ? column : freeColumn()
      pending[lane] = parent
      return lane
    })
    return { column, through, incoming, outgoing }
  })
  const width = rows.reduce((count, row) => Math.max(count, row.column + 1), Math.max(previous?.width ?? 0, pending.length))
  return { rows: previous ? previous.rows.concat(rows) : rows, width, pending, reserveHead }
}
