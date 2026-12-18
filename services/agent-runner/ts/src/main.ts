import { FileDraftStore } from './infrastructure/storage/file-draft-store.js'
import { randomUUID } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { readComputerConfig, streamOrigins } from './computer-config.js'

import { AgentApiService } from './harness/agent-api/agent-api-service.js'
import { AgentHarness } from './harness/agent-harness.js'
import { AgentProfileService } from './harness/config/agent-profile-service.js'
import { ConfigDistributor } from './harness/config/config-distributor.js'
import { ModelProfileService } from './harness/config/model-profile-service.js'
import { LiveRunRegistry } from './harness/run/live-run-registry.js'
import { SessionService } from './harness/session/session-service.js'
import { SessionTerminals } from './harness/terminal/session-terminals.js'
import { JsonAgentApiSessionRegistry } from './infrastructure/agent-api/json-agent-api-session-registry.js'
import { JsonlAgentApiEventStore } from './infrastructure/agent-api/jsonl-agent-api-event-store.js'
import { NodeAgentApiWorkspace } from './infrastructure/agent-api/node-agent-api-workspace.js'
import { WorkerDataRecorder } from './infrastructure/data/worker-data-recorder.js'
import { JsonSessionMetadataStore } from './infrastructure/session/json-session-metadata-store.js'
import { NodeModelAssets } from './infrastructure/filesystem/node-model-assets.js'
import { PointCloudConversions } from './infrastructure/filesystem/point-cloud-conversions.js'
import { NodeUserFileSystem } from './infrastructure/filesystem/node-user-file-system.js'
import { NodeGitStatusReader } from './infrastructure/git/node-git-status-reader.js'
import { NodeGitRepositoryService } from './infrastructure/git/node-git-repository-service.js'
import { LocalResourceService } from './infrastructure/resources/local-resource-service.js'
import { CompatibleModelEndpointClient } from './infrastructure/model-profile/compatible-model-endpoint-client.js'
import { JsonModelProfileStore } from './infrastructure/model-profile/json-model-profile-store.js'
import { JsonRuntimeSettingsStore } from './infrastructure/settings/json-runtime-settings-store.js'
import { TmuxTerminalService } from './infrastructure/terminal/tmux-terminal-service.js'
import { claudeGlobalConfigFilePath, claudeGlobalDir } from './provider/claude/claude-paths.js'
import { ClaudeConfigAdapter } from './provider/claude/config-adapter/claude-config-adapter.js'
import { ClaudeProvider } from './provider/claude/claude-provider.js'
import { ClaudeSessionStore } from './provider/claude/session/claude-session-store.js'
import { piGlobalDir, piSessionsRoot } from './provider/pi/pi-paths.js'
import { PiConfigAdapter } from './provider/pi/config-adapter/pi-config-adapter.js'
import { PiProvider } from './provider/pi/pi-provider.js'
import { resolvePiThinkingCapability } from './provider/pi/pi-thinking-levels.js'
import { PiSessionStore } from './provider/pi/pi-session-store.js'
import { CodingAgentSessionFactory } from './provider/pi/pi-session-factory.js'
import { defaultDataRetention, type DataRetention, type DataStoreLogger } from './core/usage/data-store.js'
import type { RuntimeSettingsStore } from './core/contract/runtime-settings.js'
import { productTools } from './core/tool/product-tools.js'
import { WHITEBOARD_ENDPOINT_ENV } from './core/tool/whiteboard.js'
import {
  createRuntimeConfig,
  resolveRuntimeHome,
  RUNTIME_HOME_ENV,
} from './runtime-config.js'
import { WorkerClient } from './infrastructure/creativity-3d/worker-client.js'
import { StudioGateway } from './infrastructure/motion/studio-gateway.js'
import { buildHttpServer } from './transport/http/server.js'
import { errorMessage } from './core/util/errors.js'

const DEFAULT_PORT = 8001

export async function startServer(): Promise<void> {
  const computer = readComputerConfig(process.env)
  const runtimeConfig = createRuntimeConfig(
    resolveRuntimeHome(process.env[RUNTIME_HOME_ENV]),
  )
  const whiteboardEndpointFile = join(runtimeConfig.runtimeHome, 'whiteboard-endpoint.json')
  process.env[WHITEBOARD_ENDPOINT_ENV] = whiteboardEndpointFile
  const claudeConfigDir = claudeGlobalDir()
  const piConfigDir = piGlobalDir()
  const initialDirectory = process.env['WORKSPACE_DIR'] ?? homedir()
  await Promise.all([
    mkdir(initialDirectory, { recursive: true }),
    mkdir(runtimeConfig.runtimeHome, { recursive: true, mode: 0o700 }),
    mkdir(claudeConfigDir, { recursive: true, mode: 0o700 }),
    mkdir(piConfigDir, { recursive: true, mode: 0o700 }),
    mkdir(piSessionsRoot(piConfigDir), { recursive: true, mode: 0o700 }),
  ])
  const fileSystem = new NodeUserFileSystem({
    initialDirectory,
  })
  const runtimeSettings = new JsonRuntimeSettingsStore({
    filePath: runtimeConfig.settingsFilePath,
  })
  const modelProfileService = new ModelProfileService(
    new JsonModelProfileStore({
      settings: runtimeSettings,
      runtimeHome: runtimeConfig.runtimeHome,
    }),
    new CompatibleModelEndpointClient(),
  )
  const agentProfileService = new AgentProfileService(runtimeSettings)
  const liveRuns = new LiveRunRegistry()
  const sessionMetadata = new JsonSessionMetadataStore({
    runtimeHome: runtimeConfig.runtimeHome,
  })
  const claudeProvider = new ClaudeProvider({
    globalConfigDir: claudeConfigDir,
    globalConfigFilePath: claudeGlobalConfigFilePath(),
    sessions: new ClaudeSessionStore({ globalConfigDir: claudeConfigDir }),
    tools: productTools,
  })
  const piProvider = new PiProvider(
    new CodingAgentSessionFactory(piConfigDir, productTools),
    new PiSessionStore({ agentDir: piConfigDir }),
    piConfigDir,
  )
  const providers = {
    claude: claudeProvider,
    pi: piProvider,
  }
  const sessionService = new SessionService({
    providers,
    metadata: sessionMetadata,
    liveRuns,
    modelProfiles: modelProfileService,
    activeCwd: initialDirectory,
  })
  // The recorder exists before the HTTP server so the harness can hold it;
  // its log output is redirected to the server logger once that exists.
  const dataLog = new ForwardingDataLogger()
  const dataRecorder = new WorkerDataRecorder({
    dbPath: runtimeConfig.dataFilePath,
    retention: await readDataRetention(runtimeSettings, dataLog),
    logger: dataLog,
  })
  const agentHarness = new AgentHarness({
    providers,
    cwd: initialDirectory,
    liveRuns,
    sessions: sessionService,
    recorder: dataRecorder,
  })
  const sessionTerminals = new SessionTerminals({
    providers,
    terminals: new TmuxTerminalService({ rootDir: runtimeConfig.terminalsDir, logger: dataLog }),
  })
  sessionService.bindWarmListing((harness) => agentHarness.listWarm(harness))
  sessionService.bindContextUsageReader((ref, spec) => agentHarness.readContextUsage(ref, spec))
  const agentApi = new AgentApiService({
    providers,
    harness: agentHarness,
    sessions: sessionService,
    registry: new JsonAgentApiSessionRegistry(runtimeConfig.agentApiSessionsDir),
    events: new JsonlAgentApiEventStore(runtimeConfig.agentApiSessionsDir),
    workspace: new NodeAgentApiWorkspace(fileSystem),
    modelProfiles: modelProfileService,
    agentProfiles: agentProfileService,
    reportError: (error) => { dataLog.error(`agent api: ${error instanceof Error ? error.stack ?? error.message : String(error)}`) },
  })
  const configDistributor = new ConfigDistributor([
    new ClaudeConfigAdapter(),
    new PiConfigAdapter(),
  ])
  const resourceService = new LocalResourceService({
    claudeDir: claudeConfigDir,
    claudeConfigFilePath: claudeGlobalConfigFilePath(),
    piDir: piConfigDir,
    activeCwd: initialDirectory,
    discoverProjects: async (provider) => (await providers[provider].sessions.list({}))
      .map((session) => session.cwd).filter((cwd): cwd is string => cwd !== null && cwd !== ''),
  })
  const modelAssets = new NodeModelAssets(fileSystem, resourceService)
  const pointClouds = new PointCloudConversions({
    cacheDirectory: join(runtimeConfig.runtimeHome, 'pointcloud-cache'), assets: modelAssets, files: fileSystem,
  })
  const server = buildHttpServer({
    streamOrigins: computer?.allowedOrigins ?? streamOrigins(process.env),
    desktopWorker: new WorkerClient(process.env['PRIVA_DESKTOP_APP_ROOT'] ?? '/run/priva-apps'),
    motion: new StudioGateway(),
    ...(computer === undefined ? {} : { computer }),
    resourceService,
    modelAssets,
    pointClouds,
    userFileSystem: fileSystem,
    drafts: new FileDraftStore(join(runtimeConfig.runtimeHome, 'drafts')),
    gitStatusReader: new NodeGitStatusReader(fileSystem.initialDirectory),
    gitRepositoryService: new NodeGitRepositoryService(fileSystem.initialDirectory),
    modelProfileService,
    piEffortLevels: (modelId) => resolvePiThinkingCapability(modelId).effortLevels,
    agentProfileService,
    agentHarness,
    agentApi,
    sessionTerminals,
    sessionService,
    configDistributor,
    recorder: dataRecorder,
    usageReader: dataRecorder,
    logger: true,
  })
  dataLog.target = server.log
  dataRecorder.start()
  const port = parsePort(process.env['PORT'])
  const host = process.env['HOST'] ?? '0.0.0.0'

  // Every step runs even when an earlier one fails, so a terminal error
  // cannot cost the usage records still buffered in the recorder.
  const close = async (): Promise<void> => {
    const failures: unknown[] = []
    for (const step of [
      () => agentApi.dispose(),
      () => agentHarness.disposePool(),
      () => sessionTerminals.dispose(),
      () => dataRecorder.close(),
      () => server.close(),
    ]) {
      try { await step() } catch (error) { failures.push(error) }
    }
    if (failures.length > 0) throw new AggregateError(failures, 'Shutdown did not complete cleanly')
  }
  // A second signal must not dispose everything again while the first runs.
  let closing: Promise<void> | undefined
  const shutdown = (signal: NodeJS.Signals): void => {
    closing ??= close().catch((error: unknown) => {
      server.log.error({ err: error }, `Shutdown after ${signal} failed`)
      process.exitCode = 1
    })
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)

  await server.listen({ host, port })
  const address = server.server.address()
  if (!address || typeof address === 'string') throw new Error('Runner did not bind a network address')
  const boundHost = address.address === '::' ? '::1' : address.address === '0.0.0.0' ? '127.0.0.1' : address.address
  const endpointHost = address.family === 'IPv6' ? `[${boundHost}]` : boundHost
  const temporaryEndpoint = `${whiteboardEndpointFile}.${randomUUID()}.tmp`
  await writeFile(temporaryEndpoint, JSON.stringify({ url: `http://${endpointHost}:${address.port}` }), { mode: 0o600, flag: 'wx' })
  await rename(temporaryEndpoint, whiteboardEndpointFile)
}

// Retention is read once at boot. A broken settings file must not keep the
// runner from starting, so the failure is logged and defaults apply.
async function readDataRetention(
  settings: RuntimeSettingsStore,
  log: { error(message: string): void },
): Promise<DataRetention> {
  try {
    return (await settings.read()).dataRetention
  } catch (error) {
    log.error(`data store: could not read dataRetention settings, using defaults: ${
      errorMessage(error)}`)
    return defaultDataRetention()
  }
}

class ForwardingDataLogger implements DataStoreLogger {
  target: DataStoreLogger = console

  info(message: string): void { this.target.info(message) }
  warn(message: string): void { this.target.warn(message) }
  error(message: string): void { this.target.error(message) }
}

function parsePort(rawPort: string | undefined): number {
  if (rawPort === undefined) return DEFAULT_PORT
  const port = Number(rawPort)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new TypeError(`Invalid PORT: ${rawPort}`)
  }
  return port
}

const entrypoint = process.argv[1]
if (entrypoint !== undefined && import.meta.url === pathToFileURL(entrypoint).href) {
  startServer().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
