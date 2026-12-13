// Transient Studio events. Never send source, user prompts, local media or absolute paths.
export type AgentAction = 'import' | 'restore' | 'edit' | 'add' | 'remove' | 'duration' | 'move' | 'text' | 'caption'
export interface AgentTarget {
  action: AgentAction
  file?: string
  elementId?: string
  hfId?: string
  timeline?: boolean
}
export type AgentActivity = { projectId: string; operationId: string } & (
  | { phase: 'start'; targets: AgentTarget[] }
  | { phase: 'finish' | 'cancel' }
)
export type ShowAgentTargets = (targets: AgentTarget[]) => void
