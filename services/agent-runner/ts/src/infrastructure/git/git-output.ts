import type { GitBranch, GitChange, GitCommit, GitCommitFile, GitCommitSummary } from '../../core/resource/git-repository.js'

export function parseStatus(output: string) {
  const records = output.split('\0')
  const changes: GitChange[] = []
  let branch: string | null = null
  let commit: string | null = null
  let ahead = 0
  let behind = 0
  let upstream: string | null = null
  let hasUpstream = false
  for (let index = 0; index < records.length; index++) {
    const record = records[index]
    if (!record) continue
    if (record.startsWith('# ')) {
      const [, key, value, other] = record.split(' ')
      if (key === 'branch.oid' && value !== '(initial)') commit = value ?? null
      if (key === 'branch.head' && value !== '(detached)') branch = value ?? null
      if (key === 'branch.upstream') upstream = value ?? null
      if (key === 'branch.ab' && value !== '+?') {
        hasUpstream = true
        ahead = Number(value)
        behind = Math.abs(Number(other))
      }
      continue
    }
    if (record.startsWith('? ')) {
      changes.push({ path: record.slice(2), originalPath: null, indexStatus: '?', worktreeStatus: '?', conflicted: false })
      continue
    }
    const renamed = record.startsWith('2 ')
    const conflicted = record.startsWith('u ')
    const fields = renamed ? 9 : conflicted ? 10 : 8
    let pathStart = 0
    for (let field = 0; field < fields; field++) pathStart = record.indexOf(' ', pathStart) + 1
    changes.push({
      path: record.slice(pathStart), originalPath: renamed ? records[++index] ?? null : null,
      indexStatus: record[2] === '.' ? ' ' : record.charAt(2), worktreeStatus: record[3] === '.' ? ' ' : record.charAt(3),
      conflicted,
    })
  }
  return { changes, branch, commit, hasUpstream, upstream: hasUpstream ? upstream : null, ahead, behind }
}

export function parseBranches(output: string): GitBranch[] {
  return output.split('\n').filter(Boolean).flatMap((record) => {
    const [ref = '', head = '', upstream = '', symref = '', commit = ''] = record.split('\0')
    if (symref) return []
    const remote = ref.startsWith('refs/remotes/')
    return [{ name: ref.replace(/^refs\/(heads|remotes)\//u, ''), commit, current: head === '*', remote, upstream: upstream.replace(/^refs\/(heads|remotes)\//u, '') || null }]
  })
}

function commitSummary(fields: string[], offset: number): GitCommitSummary {
  const [id = '', shortId = '', parents = '', subject = '', authorName = '', authoredAt = ''] = fields.slice(offset, offset + 6)
  return { id, shortId, parents: parents ? parents.split(' ') : [], subject, authorName, authoredAt }
}

export function parseHistory(output: string): GitCommitSummary[] {
  const fields = output.split('\0')
  const commits: GitCommitSummary[] = []
  for (let index = 0; index + 5 < fields.length; index += 6) commits.push(commitSummary(fields, index))
  return commits
}

export function parseCommit(output: string): GitCommit | undefined {
  if (!output) return undefined
  const fields = output.split('\0')
  return { ...commitSummary(fields, 0), body: fields[6]?.trimEnd() ?? '' }
}

export function parseNumstat(numstat: string) {
  const stats = new Map<string, { additions: number | null; deletions: number | null }>()
  const counts = numstat.split('\0')
  for (let i = 0; i < counts.length; i++) {
    const record = counts[i]
    if (!record) continue
    const firstTab = record.indexOf('\t')
    const secondTab = record.indexOf('\t', firstTab + 1)
    const additions = record.slice(0, firstTab)
    const deletions = record.slice(firstTab + 1, secondTab)
    let path = record.slice(secondTab + 1)
    if (!path) { i += 2; path = counts[i] ?? '' }
    stats.set(path, { additions: additions === '-' ? null : Number(additions), deletions: deletions === '-' ? null : Number(deletions) })
  }
  return stats
}

export function parseCommitFiles(names: string, numstat: string): GitCommitFile[] {
  const stats = parseNumstat(numstat)
  const fields = names.split('\0')
  const files: GitCommitFile[] = []
  for (let i = 0; i < fields.length; i++) {
    const status = fields[i]
    if (!status) continue
    const firstPath = fields[++i] ?? ''
    const renamed = status.startsWith('R') || status.startsWith('C')
    const path = renamed ? fields[++i] ?? '' : firstPath
    files.push({ path, originalPath: renamed ? firstPath : null, status: status[0] ?? '', ...(stats.get(path) ?? { additions: null, deletions: null }) })
  }
  return files
}
