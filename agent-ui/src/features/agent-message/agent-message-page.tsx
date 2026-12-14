import { agentToolsForThread } from "./agent-tool-data"
import { useCallback, useEffect } from "react"
import { useActiveSession, useChatSessionActions, useChatThread } from "@/features/chat-session"
import { useHarness } from "@/features/sidebar/header/harness-context"
import { useWorkspaceWorkflow } from "@/features/workspace/use-workspace-workflow"
import { useOpenWorkspaceTab } from "@/features/workspace/workspace-files-context"
import { useCreativity } from "@/features/creativity-3d/context"
import { useWorkspaceMotion } from "@/features/workspace/workspace-motion-context"
import { useWhiteboardHistory, useWorkspaceWhiteboard, whiteboardScope } from "@/features/workspace/workspace-whiteboard-context"
import type { WhiteboardNavigation } from "./live-whiteboard-navigation"
import { useAgentMessage } from "./use-agent-message"
import { AgentMessage } from "./components/agent-message"
import { SessionTerminalView } from "./components/session-terminal-view"
import { harnessSupportsTerminal } from "./session-view"
import { useSessionView } from "./session-view-context"

export function AgentMessagePage() {
  const openWorkspaceTab = useOpenWorkspaceTab()
  const openComputer = useCallback(() => openWorkspaceTab("computer"), [openWorkspaceTab])
  const motion = useWorkspaceMotion()
  const creativity = useCreativity()
  const whiteboard = useWorkspaceWhiteboard()
  const { syncWorkflows, syncAgents } = useWorkspaceWorkflow()
  const { activeSession, runSessionId, runCwd } = useActiveSession()
  const { bindRunSession } = useChatSessionActions()
  const { runHarnessId } = useHarness()
  const { threadMessages } = useChatThread()
  const openWhiteboard = useCallback((activity: WhiteboardNavigation & { sessionId: string | null; cwd: string }) => {
    if (!runHarnessId) return
    whiteboard?.open(whiteboardScope(runHarnessId, activity.sessionId, activity.cwd), activity.path, activity.focus, activity.animateInitial)
  }, [whiteboard, runHarnessId])
  const agentMessage = useAgentMessage({ onDesignPreview: creativity?.open, onMotionPreview: motion?.open, onComputerToolStarted: openComputer, onWhiteboardToolActivity: openWhiteboard })
  useWhiteboardHistory(threadMessages, whiteboardScope(runHarnessId, runSessionId, runCwd), runCwd, runSessionId)
  const { view, terminalOpened, preserveViewForSession } = useSessionView()
  const viewedSessionId = activeSession?.sessionId ?? runSessionId
  const sourceKey = `${runHarnessId}:${viewedSessionId}`
  const terminalView = view === "terminal" && harnessSupportsTerminal(runHarnessId)
  const bindDesignComposer = creativity?.bindComposer
  const { creativityEnabled, appendDesignDraft } = agentMessage
  useEffect(() => {
    if (!bindDesignComposer || !creativityEnabled || terminalView) return
    bindDesignComposer({ sessionId: runSessionId, append: appendDesignDraft })
    return () => bindDesignComposer()
  }, [bindDesignComposer, runSessionId, creativityEnabled, terminalView, appendDesignDraft])
  const bindMotionComposer = motion?.bindComposer
  const { motionEnabled, appendDraft } = agentMessage
  useEffect(() => {
    if (!bindMotionComposer || !motionEnabled || terminalView) return
    bindMotionComposer({ sessionId: runSessionId, append: appendDraft })
    return () => bindMotionComposer()
  }, [bindMotionComposer, runSessionId, motionEnabled, terminalView, appendDraft])
  const rebindTerminalSession = useCallback((sessionId: string) => {
    preserveViewForSession(sessionId)
    bindRunSession(sessionId)
  }, [bindRunSession, preserveViewForSession])
  useEffect(() => {
    syncAgents(sourceKey, agentToolsForThread(agentMessage.messages))
    syncWorkflows(sourceKey, agentMessage.messages.flatMap((message) => message.workflows ?? []))
  }, [sourceKey, agentMessage.messages, syncWorkflows, syncAgents])

  return (
    <>
    {agentMessage.connectionError ? <div role="alert" className="mx-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{agentMessage.connectionError}</div> : null}
    {terminalOpened && viewedSessionId && runHarnessId && harnessSupportsTerminal(runHarnessId) ? (
      <SessionTerminalView
        harness={runHarnessId}
        cwd={runCwd}
        model={agentMessage.modelReference}
        effort={agentMessage.effort}
        contextWindow={agentMessage.contextWindow}
        enabledPluginIds={agentMessage.enabledPluginIds}
        sessionId={viewedSessionId}
        hidden={!terminalView}
        onSessionRebound={rebindTerminalSession}
      />
    ) : null}
    <AgentMessage
      hidden={terminalView}
      showContextCategories={runHarnessId !== "pi"}
      interactions={agentMessage.interactions}
      interactionConnected={agentMessage.isConnected}
      onInteractionResponse={agentMessage.respondPermission}
      attachments={agentMessage.composerAttachments.attachments}
      onFilesSelected={agentMessage.composerAttachments.add}
      onAttachmentRemove={agentMessage.composerAttachments.remove}
      onAttachmentRetry={agentMessage.composerAttachments.retry}
      draft={agentMessage.draft}
      promptSuggestion={agentMessage.promptSuggestion}
      onDismissPromptSuggestion={agentMessage.dismissPromptSuggestion}
      messages={agentMessage.messages}
      contextUsage={agentMessage.contextUsage}
      canSubmit={agentMessage.canSubmit}
      isStreaming={agentMessage.isStreaming}
      modelReady={agentMessage.modelReady}
      modelReference={agentMessage.modelReference}
      effort={agentMessage.effort}
      isPi={runHarnessId === "pi"}
      effortLevels={agentMessage.effortLevels}
      contextWindow={agentMessage.contextWindow}
      configurationPending={agentMessage.configurationPending}
      slashCommand={agentMessage.slashCommand}
      onDraftChange={agentMessage.setDraft}
      onSlashCommandChange={agentMessage.setSlashCommand}
      onModelReferenceChange={agentMessage.setModelReference}
      onEffortChange={agentMessage.setEffort}
      onContextWindowChange={agentMessage.setContextWindow}
      onSubmit={agentMessage.submit}
      onStop={agentMessage.stop}
      dashboardEnabled={agentMessage.dashboardEnabled}
      onDashboardEnabledChange={agentMessage.setDashboardEnabled}
      motionEnabled={agentMessage.motionEnabled}
      creativityEnabled={agentMessage.creativityEnabled}
      onMotionEnabledChange={agentMessage.setMotionEnabled}
      onCreativityEnabledChange={agentMessage.setCreativityEnabled}
      computerUseEnabled={agentMessage.computerUseEnabled}
      onComputerUseEnabledChange={agentMessage.setComputerUseEnabled}
      onContinue={agentMessage.sendFollowUp}
    />
    </>
  )
}
