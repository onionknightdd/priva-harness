import type { GitAction, GitCommit, GitCommitFile, GitCommitSummary, GitDiff, GitDiffArea, GitHistoryOptions, GitRepository, GitSummary } from '../resource/git-repository.js'

export interface GitRepositoryService {
  read(cwd: string, signal?: AbortSignal): Promise<GitRepository>
  summary(cwd: string, signal?: AbortSignal): Promise<GitSummary>
  history(cwd: string, options: GitHistoryOptions, signal?: AbortSignal): Promise<{ commits: GitCommitSummary[]; hasMore: boolean }>
  commit(cwd: string, commit: string, signal?: AbortSignal): Promise<{ commit: GitCommit; files: GitCommitFile[] }>
  diff(cwd: string, path: string, area: GitDiffArea, commit?: string, signal?: AbortSignal): Promise<GitDiff>
  action(input: GitAction): Promise<{ repository: GitRepository; message: string }>
}
