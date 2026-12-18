import type { DraftStore } from '../../core/contract/draft-store.js'
import { draftRoutes } from './route/drafts.js'
import { ComputerActivity } from '../../harness/desktop-app/computer-activity.js'
import type { DesktopWorker } from '../../core/contract/desktop-app.js'
import type { CreativityEngine } from '../../core/contract/creativity-3d.js'
import { desktopRoutes } from './route/application-control.js'
import type { MotionRuntime } from '../../core/contract/motion.js'
import { motionRoutes } from './route/motion.js'
import { WhiteboardService } from '../../harness/whiteboard/whiteboard-service.js'
import { whiteboardRoutes } from './route/whiteboards.js'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify'

import type { ModelAssets, PointClouds } from '../../core/contract/model-assets.js'
import { modelAssetRoutes } from './route/model-assets.js'
import type { DataRecorder } from '../../core/contract/data-recorder.js'
import type { EffortLevel } from '../../core/contract/agent-provider.js'
import type { ComputerConfig } from '../../computer-config.js'
import type { GitStatusReader } from '../../core/contract/git-status-reader.js'
import type { GitRepositoryService } from '../../core/contract/git-repository-service.js'
import type { UsageReader } from '../../core/contract/usage-reader.js'
import type { UserFileSystem } from '../../core/contract/user-file-system.js'
import type { ResourceService } from '../../core/contract/resource-service.js'
import { ResourceError } from '../../core/resource/resource-catalog.js'
import { GitStatusError } from '../../core/resource/git-status.js'
import { GitRepositoryError } from '../../core/resource/git-repository.js'
import {
  ModelProfileError,
  type ModelProfileErrorKind,
} from '../../core/resource/model-profile.js'
import {
  RuntimeSettingsError,
  type RuntimeSettingsErrorKind,
} from '../../core/resource/runtime-settings.js'
import { SessionError, type SessionErrorKind } from '../../core/resource/session.js'
import { UserFileError, type UserFileErrorKind } from '../../core/resource/user-file.js'
import type { AgentApiService } from '../../harness/agent-api/agent-api-service.js'
import type { AgentHarness } from '../../harness/agent-harness.js'
import type { AgentProfileService } from '../../harness/config/agent-profile-service.js'
import type { ConfigDistributor } from '../../harness/config/config-distributor.js'
import type { ModelProfileService } from '../../harness/config/model-profile-service.js'
import type { SessionService } from '../../harness/session/session-service.js'
import type { SessionTerminals } from '../../harness/terminal/session-terminals.js'
import { agentApiRoutes, SANDBOX_AGENT_API_PREFIX } from '../agent-api/agent-api-routes.js'
import { runWebsocketRoutes } from '../websocket/run-route.js'
import { officePreviewRoute } from '../websocket/office-preview-route.js'
import { computerRoutes } from '../websocket/computer-route.js'
import { terminalWebsocketRoutes } from '../websocket/terminal-route.js'
import { agentProfileRoutes } from './route/agent-profile.js'
import { gitStatusRoutes } from './route/git-status.js'
import { gitRepositoryRoutes } from './route/git-repository.js'
import { modelProfileRoutes } from './route/model-profiles.js'
import { sessionRoutes } from './route/sessions.js'
import { slashCommandRoutes } from './route/slash-commands.js'
import { usageRoutes } from './route/usage.js'
import { userFileRoutes } from './route/user-files.js'
import { resourceRoutes } from './route/resources.js'
import { subagentTestRoutes } from './route/subagent-test.js'
import { terminalEventRoutes } from './route/terminal-events.js'
import { a2uiRoutes } from './route/a2ui.js'

// Covers the largest accepted client frame (queued input and desktop input are
// both capped at 8 MiB) with headroom for its JSON envelope.
const MAX_WEBSOCKET_FRAME_BYTES = 16 * 1024 * 1024

export interface BuildHttpServerOptions {
  readonly desktopWorker?: CreativityEngine & DesktopWorker
  readonly streamOrigins?: readonly string[]
  readonly motion?: MotionRuntime
  readonly computer?: ComputerConfig
  readonly modelAssets?: ModelAssets
  readonly pointClouds?: PointClouds
  readonly userFileSystem: UserFileSystem
  readonly drafts?: DraftStore
  readonly gitStatusReader?: GitStatusReader
  readonly gitRepositoryService?: GitRepositoryService
  readonly modelProfileService: ModelProfileService
  readonly piEffortLevels?: (modelId: string) => readonly EffortLevel[]
  readonly agentProfileService: AgentProfileService
  readonly agentHarness?: AgentHarness
  readonly agentApi?: AgentApiService
  readonly sessionTerminals?: SessionTerminals
  readonly sessionService?: SessionService
  readonly configDistributor?: ConfigDistributor
  readonly resourceService?: ResourceService
  readonly recorder?: DataRecorder
  readonly usageReader?: UsageReader
  readonly logger?: FastifyServerOptions['logger']
}

export function buildHttpServer(options: BuildHttpServerOptions): FastifyInstance {
  const server = Fastify({
    forceCloseConnections: 'idle',
    logger: options.logger ?? false,
  })

  server.setErrorHandler((error, request, reply) => {
    if (error instanceof GitStatusError || error instanceof GitRepositoryError) {
      if (error.statusCode >= 500) request.log.error({ err: error }, 'Git status request failed')
      void reply.code(error.statusCode).send({ detail: error.message })
      return
    }
    if (error instanceof ResourceError) {
      void reply.code(error.statusCode).send({ detail: error.message })
      return
    }
    if (error instanceof UserFileError) {
      void reply.code(statusForUserFileError(error.kind)).send({ detail: error.message })
      return
    }

    if (error instanceof ModelProfileError) {
      const status = statusForModelProfileError(error.kind)
      if (status >= 500) request.log.error({ err: error }, 'Model profile request failed')
      void reply.code(status).send({
        detail: status === 500
          ? 'Internal server error'
          : error.message,
      })
      return
    }

    if (error instanceof RuntimeSettingsError) {
      const status = statusForRuntimeSettingsError(error.kind)
      if (status >= 500) request.log.error({ err: error }, 'Runtime settings request failed')
      void reply.code(status).send({
        detail: status === 500
          ? 'Internal server error'
          : error.message,
      })
      return
    }

    if (error instanceof SessionError) {
      void reply.code(statusForSessionError(error.kind)).send({ detail: error.message })
      return
    }

    if (isValidationError(error)) {
      void reply.code(422).send({ detail: error.message })
      return
    }

    // Malformed bodies, unsupported media types and exceeded limits are
    // rejected by Fastify and its plugins with their own client status.
    if (isClientError(error)) {
      void reply.code(error.statusCode).send({ detail: error.message })
      return
    }

    request.log.error({ err: error }, 'Unhandled HTTP request error')
    void reply.code(500).send({ detail: 'Internal server error' })
  })

  void server.register(multipart, {
    limits: {
      fieldSize: 16 * 1024,
      fields: 16,
      fileSize: options.userFileSystem.maxUploadBytes,
      files: 1,
      parts: 17,
    },
  })
  if (options.drafts) void server.register(draftRoutes, { store: options.drafts, limit: options.userFileSystem.maxUploadBytes })
  void server.register(userFileRoutes, { fileSystem: options.userFileSystem })
  void server.register(a2uiRoutes)
  if (options.modelAssets !== undefined) {
    void server.register(modelAssetRoutes, { assets: options.modelAssets,
      ...(options.pointClouds === undefined ? {} : { pointClouds: options.pointClouds }) })
  }
  if (options.gitStatusReader !== undefined) {
    void server.register(gitStatusRoutes, { reader: options.gitStatusReader })
  }
  if (options.gitRepositoryService !== undefined) {
    void server.register(gitRepositoryRoutes, { service: options.gitRepositoryService })
  }
  const recorder = options.recorder
  void server.register(websocket, { options: { maxPayload: MAX_WEBSOCKET_FRAME_BYTES } })
  void server.register(officePreviewRoute, { fileSystem: options.userFileSystem })
  const computerActivity = new ComputerActivity()
  void server.register(desktopRoutes, {
    computerActivity, computerPreview: !!options.computer?.previewPort,
    ...(options.desktopWorker && { worker: options.desktopWorker }), ...(options.sessionService && { sessions: options.sessionService }),
    allowedOrigins: options.streamOrigins ?? [],
  })
  if (options.motion) void server.register(motionRoutes, {
    runtime: options.motion, ...(options.sessionService && { sessions: options.sessionService }),
  })
  void server.register(whiteboardRoutes, { service: options.sessionService?.resources.boards ?? new WhiteboardService() })
  void server.register(computerRoutes, options.computer === undefined ? {} : { computer: options.computer, computerActivity })
  void server.register(modelProfileRoutes, { service: options.modelProfileService,
    ...(options.piEffortLevels ? { piEffortLevels: options.piEffortLevels } : {}),
    ...(recorder === undefined ? {} : { recorder }) })
  void server.register(agentProfileRoutes, { service: options.agentProfileService, ...(recorder === undefined ? {} : { recorder }) })
  if (options.resourceService !== undefined) {
    void server.register(resourceRoutes, {
      service: options.resourceService,
      onChanged: async () => { await options.agentHarness?.invalidateResources() },
      ...(recorder === undefined ? {} : { recorder }),
    })
    if (options.agentHarness !== undefined) void server.register(subagentTestRoutes, {
      service: options.resourceService, harness: options.agentHarness, models: options.modelProfileService,
      profile: options.agentProfileService, cwd: options.userFileSystem.initialDirectory,
    })
  }
  if (options.sessionService !== undefined) {
    void server.register(sessionRoutes, { sessionService: options.sessionService, ...(recorder === undefined ? {} : { recorder }) })
  }
  if (options.usageReader !== undefined) {
    void server.register(usageRoutes, { reader: options.usageReader })
  }
  if (options.agentApi !== undefined) {
    void server.register(agentApiRoutes, { service: options.agentApi, prefix: SANDBOX_AGENT_API_PREFIX })
  }
  if (options.agentHarness !== undefined) {
    void server.register(runWebsocketRoutes, {
      fileSystem: options.userFileSystem,
      harness: options.agentHarness,
      modelProfileService: options.modelProfileService,
      agentProfileService: options.agentProfileService,
      cwd: options.userFileSystem.initialDirectory,
    })
    void server.register(slashCommandRoutes, {
      harness: options.agentHarness,
      modelProfileService: options.modelProfileService,
      cwd: options.userFileSystem.initialDirectory,
    })
    if (options.sessionTerminals !== undefined) {
      options.agentHarness.configureTerminalChats(options.sessionTerminals, (ref) => {
        const address = server.server.address()
        if (!address || typeof address === 'string') throw new Error('The terminal hook server is not listening')
        const host = address.family === 'IPv6' ? '[::1]' : '127.0.0.1'
        return `http://${host}:${address.port}/api/sandbox/agent/terminal/${ref.provider}/events`
      })
      void server.register(terminalEventRoutes, { harness: options.agentHarness })
      void server.register(terminalWebsocketRoutes, {
        harness: options.agentHarness,
        terminals: options.sessionTerminals,
        modelProfileService: options.modelProfileService,
        agentProfileService: options.agentProfileService,
      })
    }
  }

  return server
}

function isClientError(error: unknown): error is Error & { statusCode: number } {
  if (!(error instanceof Error) || !('statusCode' in error)) return false
  const status = error.statusCode
  return typeof status === 'number' && status >= 400 && status < 500
}

function isValidationError(error: unknown): error is Error & { validation: unknown } {
  return error instanceof Error && 'validation' in error && error.validation !== undefined
}

function statusForSessionError(kind: SessionErrorKind): number {
  switch (kind) {
    case 'session-not-found': return 404
    case 'session-busy':
    case 'run-mode-conflict': return 409
    case 'invalid-request': return 400
    case 'io-failure': return 500
  }
}

function statusForUserFileError(kind: UserFileErrorKind): number {
  switch (kind) {
    case 'access-denied': return 403
    case 'already-exists': return 409
    case 'file-not-found': return 404
    case 'missing-field': return 422
    case 'revision-mismatch': return 412
    case 'unsupported-format': return 415
    case 'upload-too-large': return 413
    case 'invalid-path-segment':
    case 'invalid-request':
    case 'io-failure':
    case 'not-directory':
      return 400
  }
}

function statusForRuntimeSettingsError(kind: RuntimeSettingsErrorKind): number {
  switch (kind) {
    case 'invalid-queue-behavior':
    case 'invalid-data-retention':
      return 422
    case 'io-failure':
    case 'store-corrupt':
      return 500
  }
}

function statusForModelProfileError(kind: ModelProfileErrorKind): number {
  switch (kind) {
    case 'profile-not-found': return 404
    case 'profile-id-exists':
    case 'profile-not-ready':
      return 409
    case 'default-profile-missing':
    case 'invalid-model-reference':
      return 400
    case 'auth-token-required':
    case 'invalid-base-url':
    case 'invalid-label':
    case 'invalid-model-id':
    case 'invalid-profile-id':
      return 422
    case 'upstream-auth-failed': return 400
    case 'upstream-timeout': return 504
    case 'upstream-invalid-response':
    case 'upstream-unavailable':
      return 502
    case 'io-failure':
    case 'store-corrupt':
      return 500
  }
}
