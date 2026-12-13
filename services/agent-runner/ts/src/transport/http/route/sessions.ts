import type { FastifyPluginCallback } from 'fastify'

import type { ProviderId } from '../../../core/contract/agent-provider.js'
import { SessionError } from '../../../core/resource/session.js'
import type { SessionService, SessionView } from '../../../harness/session/session-service.js'
import type { ThreadMessage } from '../../../core/thread/thread.js'
import {
  addDirsSchema,
  archiveSessionSchema,
  deleteSessionSchema,
  deletionPreviewSchema,
  forkSessionSchema,
  listRunningSessionsSchema,
  listSessionsSchema,
  pinSessionSchema,
  renameSessionSchema,
  sessionMessagesSchema,
  sessionContextUsageSchema,
  sessionRecapSchema,
  sessionThreadSchema,
  tagSessionSchema,
  workflowAgentSchema,
} from '../schema/session-schema.js'

import type { DataRecorder } from '../../../core/contract/data-recorder.js'
import { auditRoute } from '../route-audit.js'

const SESSION_ROUTE_PREFIX = '/api/sandbox/agent/sessions'

export interface SessionRoutesOptions {
  readonly sessionService: SessionService
  readonly recorder?: DataRecorder
}

interface HarnessQuery {
  readonly harness: ProviderId
  readonly cwd?: string
  readonly archived?: string
  readonly limit?: string
  readonly offset?: string
}

interface SessionParams {
  readonly session_id: string
}

export const sessionRoutes: FastifyPluginCallback<SessionRoutesOptions> = (
  fastify,
  options,
  done,
) => {
  const { sessionService, recorder } = options

  fastify.get<{ Querystring: HarnessQuery }>(
    SESSION_ROUTE_PREFIX,
    { schema: listSessionsSchema },
    async (request) => {
      const limit = parseOptionalInt(request.query.limit)
      const offset = parseOptionalInt(request.query.offset)
      const result = await sessionService.list({
        harness: request.query.harness,
        archived: request.query.archived === 'true',
        ...(request.query.cwd === undefined ? {} : { cwd: request.query.cwd }),
        ...(limit === undefined ? {} : { limit }),
        ...(offset === undefined ? {} : { offset }),
      })
      if (result.kind === 'grouped') {
        return {
          groups: result.groups.map((group) => ({
            cwd: group.cwd,
            pinned: group.pinned,
            sessions: group.sessions.map(toSessionInfoResponse),
            has_more: group.hasMore,
          })),
          active_cwd: result.activeCwd,
        }
      }
      if (result.kind === 'flat') {
        return {
          cwd: result.cwd,
          sessions: result.sessions.map(toSessionInfoResponse),
          total: result.total,
          limit: result.limit,
          offset: result.offset,
        }
      }
      return {
        sessions: result.sessions.map(toSessionInfoResponse),
      }
    },
  )

  fastify.get<{ Querystring: HarnessQuery }>(
    `${SESSION_ROUTE_PREFIX}/running`,
    { schema: listRunningSessionsSchema },
    async (request) => ({
      running: (await sessionService.listRunning(request.query.harness)).map((item) => ({
        session_id: item.sessionId,
        run_id: item.runId,
        status: item.status,
        started_at: item.startedAt,
        last_seq: item.lastSeq,
        first_seq: item.firstSeq,
        first_user_uuid: item.firstUserUuid,
        pending_permission: item.pendingPermission,
        run_mode: item.runMode,
        harness: item.harness,
      })),
      background: sessionService.listBackground(request.query.harness),
      warm: sessionService.listWarm(request.query.harness).map((item) => ({
        session_id: item.sessionId,
        status: item.status,
        harness: item.harness,
      })),
    }),
  )

  fastify.get<{
    Params: SessionParams & { workflow_id: string; agent_id: string }
    Querystring: HarnessQuery
  }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/workflows/:workflow_id/agents/:agent_id`,
    { schema: workflowAgentSchema },
    async (request) => sessionService.workflowAgent(request.query.harness,
      request.params.session_id, request.params.workflow_id, request.params.agent_id),
  )

  fastify.get<{ Params: SessionParams; Querystring: HarnessQuery }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/messages`,
    { schema: sessionMessagesSchema },
    async (request) => {
      const limit = parseOptionalInt(request.query.limit)
      const offset = parseOptionalInt(request.query.offset)
      const result = await sessionService.messages(
        request.query.harness,
        request.params.session_id,
        {
          ...(limit === undefined ? {} : { limit }),
          ...(offset === undefined ? {} : { offset }),
        },
      )
      return {
        messages: result.messages.map((message) => ({
          type: message.type,
          uuid: message.uuid,
          session_id: message.sessionId,
          message: message.message,
          parent_tool_use_id: message.parentToolUseId,
          metadata: message.metadata,
          ...(message.origin ? { origin: message.origin } : {}),
          timestamp: message.timestamp,
        })),
        add_dirs: result.addDirs,
        run_mode: result.runMode,
        live_run_id: result.liveRunId,
        live_seq: result.liveSeq,
        live_first_seq: result.liveFirstSeq,
      }
    },
  )

  fastify.get<{ Params: SessionParams; Querystring: HarnessQuery }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/thread`,
    { schema: sessionThreadSchema },
    async (request) => {
      const limit = parseOptionalInt(request.query.limit)
      const offset = parseOptionalInt(request.query.offset)
      const result = await sessionService.thread(
        request.query.harness,
        request.params.session_id,
        {
          ...(limit === undefined ? {} : { limit }),
          ...(offset === undefined ? {} : { offset }),
        },
      )
      return {
        messages: result.messages.map(toThreadMessageResponse),
        add_dirs: result.addDirs,
        run_mode: result.runMode,
        live_run_id: result.liveRunId,
      }
    },
  )

  fastify.get<{ Params: SessionParams; Querystring: HarnessQuery }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/context-usage`,
    { schema: sessionContextUsageSchema },
    async (request) => sessionService.contextUsage(
      request.query.harness,
      request.params.session_id,
    ),
  )

  fastify.get<{ Params: SessionParams; Querystring: HarnessQuery }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/recap`,
    { schema: sessionRecapSchema },
    async (request) => await sessionService.recap(
      request.query.harness,
      request.params.session_id,
    ),
  )

  fastify.get<{ Params: SessionParams; Querystring: HarnessQuery }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/deletion-preview`,
    { schema: deletionPreviewSchema },
    async request => await sessionService.deletionPreview(request.query.harness, request.params.session_id),
  )

  fastify.delete<{ Params: SessionParams; Querystring: HarnessQuery & { confirmation: string } }>(
    `${SESSION_ROUTE_PREFIX}/:session_id`,
    { schema: deleteSessionSchema },
    async (request) => {
      await sessionService.delete(request.query.harness, request.params.session_id, request.query.confirmation)
      auditRoute(recorder, 'session.deleted', { sessionId: request.params.session_id, details: { harness: request.query.harness } })
      return { status: 'ok' }
    },
  )

  fastify.patch<{ Params: SessionParams; Querystring: HarnessQuery; Body: { title: string } }>(
    `${SESSION_ROUTE_PREFIX}/:session_id`,
    { schema: renameSessionSchema },
    async (request) => {
      await sessionService.rename(
        request.query.harness,
        request.params.session_id,
        request.body.title,
      )
      auditRoute(recorder, 'session.renamed', {
        sessionId: request.params.session_id, details: { harness: request.query.harness, title: request.body.title },
      })
      return { status: 'ok' }
    },
  )

  fastify.post<{
    Params: SessionParams
    Querystring: HarnessQuery
    Body: { stem: string; up_to_message_id?: string }
  }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/fork`,
    { schema: forkSessionSchema },
    async (request) => {
      const forked = await sessionService.fork(
        request.query.harness,
        request.params.session_id,
        {
          stem: request.body.stem,
          ...(request.body.up_to_message_id === undefined
            ? {}
            : { upToMessageId: request.body.up_to_message_id }),
        },
      )
      auditRoute(recorder, 'session.forked', {
        sessionId: request.params.session_id, target: forked.sessionId,
        details: {
          harness: request.query.harness, stem: request.body.stem,
          ...(request.body.up_to_message_id === undefined ? {} : { upToMessageId: request.body.up_to_message_id }),
        },
      })
      return toSessionInfoResponse(forked)
    },
  )

  fastify.put<{
    Params: SessionParams
    Querystring: HarnessQuery
    Body: { tags?: string[]; tag?: string }
  }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/tag`,
    { schema: tagSessionSchema },
    async (request) => {
      const raw = request.body.tags ?? request.body.tag ?? []
      const result = await sessionService.setTags(
        request.query.harness,
        request.params.session_id,
        raw,
      )
      auditRoute(recorder, 'session.tagged', {
        sessionId: request.params.session_id, details: { harness: request.query.harness, tags: result.tags },
      })
      return {
        status: 'ok',
        tags: result.tags,
        tag_colors: result.tagColors,
      }
    },
  )

  fastify.put<{
    Params: SessionParams
    Querystring: HarnessQuery
    Body: { add_dirs: string[] }
  }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/add_dirs`,
    { schema: addDirsSchema },
    async (request) => {
      const addDirs = await sessionService.setAddDirs(
        request.query.harness,
        request.params.session_id,
        request.body.add_dirs,
      )
      auditRoute(recorder, 'session.add_dirs_set', {
        sessionId: request.params.session_id, details: { harness: request.query.harness, addDirs },
      })
      return { status: 'ok', add_dirs: addDirs }
    },
  )

  fastify.put<{
    Params: SessionParams
    Querystring: HarnessQuery
    Body: { pinned: boolean }
  }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/pin`,
    { schema: pinSessionSchema },
    async (request) => {
      const flags = await sessionService.setPinned(
        request.query.harness,
        request.params.session_id,
        request.body.pinned,
      )
      auditRoute(recorder, 'session.pinned', {
        sessionId: request.params.session_id, details: { harness: request.query.harness, pinned: flags.pinned },
      })
      return { status: 'ok', pinned: flags.pinned, archived: flags.archived }
    },
  )

  fastify.put<{
    Params: SessionParams
    Querystring: HarnessQuery
    Body: { archived: boolean }
  }>(
    `${SESSION_ROUTE_PREFIX}/:session_id/archive`,
    { schema: archiveSessionSchema },
    async (request) => {
      const flags = await sessionService.setArchived(
        request.query.harness,
        request.params.session_id,
        request.body.archived,
      )
      auditRoute(recorder, 'session.archived', {
        sessionId: request.params.session_id, details: { harness: request.query.harness, archived: flags.archived },
      })
      return { status: 'ok', pinned: flags.pinned, archived: flags.archived }
    },
  )

  done()
}

function toThreadMessageResponse(message: ThreadMessage): Record<string, unknown> {
  return {
    id: message.id,
    ...(message.renderId === undefined ? {} : { render_id: message.renderId }),
    role: message.role,
    content: message.content,
    ...(message.modelChange === undefined ? {} : { model_change: message.modelChange }),
    ...(message.effortChange === undefined ? {} : { effort_change: message.effortChange }),
    ...(message.interactions === undefined ? {} : { interactions: message.interactions }),
    ...(message.attachments === undefined ? {} : { attachments: message.attachments }),
    created_at: message.createdAt,
    status: message.status,
    transcript_uuid: message.transcriptUuid ?? null,
    ...(message.blocks === undefined ? {} : { blocks: message.blocks }),
    ...(message.nestedAgents === undefined
      ? {}
      : {
          nested_agents: message.nestedAgents.map((agent) => ({
            parent_tool_use_id: agent.parentToolUseId,
            ...(agent.agentId === undefined ? {} : { agent_id: agent.agentId }),
            ...(agent.name === undefined ? {} : { name: agent.name }),
            status: agent.status,
            blocks: agent.blocks,
            inbox: agent.inbox.map((item) => ({
              body: item.body,
              source: item.source,
              ...(item.deliveryId === undefined ? {} : { delivery_id: item.deliveryId }),
              ...(item.afterBlockCount === undefined ? {} : { after_block_count: item.afterBlockCount }),
              ...(item.senderName === undefined ? {} : { sender_name: item.senderName }),
            })),
          })),
        }),
    ...(message.workflows === undefined
      ? {}
      : {
          workflows: message.workflows,
        }),
    ...(message.compact === undefined
      ? {}
      : {
          compact: {
            phase: message.compact.phase,
            ...(message.compact.summary === undefined ? {} : { summary: message.compact.summary }),
            ...(message.compact.message === undefined ? {} : { message: message.compact.message }),
          },
        }),
  }
}

export function toSessionInfoResponse(session: SessionView): Record<string, unknown> {
  return {
    session_id: session.sessionId,
    summary: session.summary,
    last_modified: session.lastModified,
    file_size: session.fileSize,
    custom_title: session.customTitle,
    first_prompt: session.firstPrompt,
    git_branch: session.gitBranch,
    cwd: session.cwd,
    session_source: session.sessionSource,
    tag: session.tag,
    tags: session.tags,
    tag_colors: session.tagColors,
    pinned: session.pinned,
    archived: session.archived,
    parent_session_id: session.parentSessionId,
    parent_message_uuid: session.parentMessageUuid,
    fork_count: session.forkCount,
    origin: session.origin,
    scheduler_job_name: session.schedulerJobName,
    last_response_model: session.lastResponseModel === null
      ? null
      : {
        profile_id: session.lastResponseModel.profileId ?? '',
        model: {
          id: session.lastResponseModel.model.id,
          capabilities: {
            context: session.lastResponseModel.model.capabilities.context,
          },
        },
        observed_at: session.lastResponseModel.observedAt,
      },
    run_mode: session.runMode,
  }
}

function parseOptionalInt(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new SessionError('invalid-request', 'limit and offset must be non-negative integers')
  }
  return parsed
}
