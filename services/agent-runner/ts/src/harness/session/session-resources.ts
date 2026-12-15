import { createHash, randomUUID } from 'node:crypto'
import { lstat, readdir, realpath, rename, rm, rmdir } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { SessionRef } from '../../core/contract/agent-provider.js'
import { SessionError } from '../../core/resource/session.js'
import { whiteboardSessionIdSchema } from '../../core/resource/whiteboard.js'
import { hasErrorCode } from '../../core/util/errors.js'
import type { ComputerActivity } from '../desktop-app/computer-activity.js'
import type { DesktopAppService } from '../desktop-app/desktop-app-service.js'
import type { CreativityService } from '../creativity-3d/creativity-service.js'
import { catalog, projectDirectory } from '../creativity-3d/project.js'
import type { MotionService } from '../motion/motion-service.js'
import { checkDirectory, motionDirectory, projectNames } from '../motion/workspace.js'
import { WhiteboardService } from '../whiteboard/whiteboard-service.js'

interface Scope {
  cwd: string
  video: string
  studio: string
  boards: string
}

async function scopeFor(ref: SessionRef, cwd: string | null): Promise<Scope | undefined> {
  if (!cwd || !whiteboardSessionIdSchema.safeParse(ref.id).success) return
  if (!isAbsolute(cwd)) throw new SessionError('invalid-request', 'Invalid session working directory')
  let root: string
  try { root = await realpath(cwd) }
  catch (error) { if (hasErrorCode(error, 'ENOENT')) return; throw error }
  return {
    cwd: root,
    studio: projectDirectory({ cwd: root, sessionId: ref.id, provider: ref.provider }, root),
    video: motionDirectory({ cwd: root, sessionId: ref.id, provider: ref.provider }, root),
    boards: join(root, '.whiteboard', ref.id),
  }
}

async function pruneEmpty(directory: string, root: string) {
  while (directory === root || directory.startsWith(root + sep)) {
    try { await rmdir(directory) }
    catch (error) {
      if (hasErrorCode(error, 'ENOTEMPTY') || hasErrorCode(error, 'ENOENT')) return
      throw error
    }
    directory = dirname(directory)
  }
}

export class SessionResources {
  readonly boards = new WhiteboardService()
  motion?: MotionService
  creativity?: CreativityService
  desktop?: DesktopAppService
  computer?: ComputerActivity
  private readonly deleting = new Set<string>()

  private checkDesktop(ref: SessionRef, retire = false) {
    const key = ref.provider + ':' + ref.id
    try {
      if (retire) this.desktop?.retire(key)
      else this.desktop?.checkIdle(key)
    }
    catch { throw new SessionError('session-busy', 'Close the desktop application before deleting this session') }
  }

  private async inventory(ref: SessionRef, scope: Scope | undefined, shared: () => Promise<boolean>) {
    const designs = scope ? await catalog(scope.cwd, scope.studio) : []
    const hasVideo = scope && await checkDirectory(scope.cwd, scope.video)
    const projects = hasVideo ? await projectNames(scope.video) : []
    const videoData = !!hasVideo && (projects.length > 0 || (await readdir(scope.video)).some(name => name !== 'projects.json'))
    const files = scope ? await this.boards.listSession(scope.cwd, ref.id) : []
    // Whiteboards predate provider-specific folders. Never remove a board
    // still addressable by a second provider with the very same native id.
    const sharedBoards = files.length > 0 && await shared()
    const boards = scope && !sharedBoards ? files.map(file => relative(scope.boards, file.path)) : []
    const revision = createHash('sha256').update(JSON.stringify([ref, scope?.cwd, projects, videoData, designs, boards, sharedBoards])).digest('hex')
    return { revision, projects, videoData, designs, boards, sharedBoards }
  }

  async preview(ref: SessionRef, cwd: string | null, shared: () => Promise<boolean>) {
    this.checkDesktop(ref)
    const scope = await scopeFor(ref, cwd)
    if (scope) this.motion?.checkIdle(scope.video)
    if (scope) this.creativity?.checkIdle(scope.studio)
    return await this.inventory(ref, scope, shared)
  }

  async remove(ref: SessionRef, cwd: string | null, shared: () => Promise<boolean>, confirmation: string | undefined, removeNative: () => Promise<void>) {
    const scope = await scopeFor(ref, cwd)
    const key = scope?.boards ?? JSON.stringify(ref)
    if (this.deleting.has(key)) throw new SessionError('session-busy', 'Deletion is in progress')
    this.checkDesktop(ref, true)
    this.deleting.add(key)
    try {
      const before = await this.inventory(ref, scope, shared)
      if ((before.designs.length > 0 || confirmation !== undefined) && before.revision !== confirmation) {
        throw new SessionError('session-busy', 'Session resources changed. Review them again before deleting.')
      }
      const remove = async () => {
        await removeNative()
        if (this.computer?.scope === ref.provider + ':' + ref.id) this.computer.close()
      }
      if (!scope) return await remove()
      this.creativity?.retire(scope.studio)
      this.boards.freeze(scope.boards)
      await this.motion?.retire(scope.video)
      const current = await this.inventory(ref, scope, shared)
      if (before.revision !== current.revision) throw new SessionError('session-busy', 'Session resources changed during deletion')
      const staged: { path: string; temporary: string }[] = []
      const stage = async (path: string) => {
        const temporary = join(dirname(path), '.deleting-' + randomUUID())
        await rename(path, temporary)
        staged.push({ path, temporary })
      }
      try {
        // Only move the private project roots and listed board files. Relative
        // names from a catalog or a browser are never used as delete targets.
        if (await checkDirectory(scope.cwd, scope.video)) await stage(scope.video)
        if (await checkDirectory(scope.cwd, scope.studio)) await stage(scope.studio)
        for (const name of current.boards) {
          const path = join(scope.boards, name)
          if (!await checkDirectory(scope.cwd, dirname(path)) || !(await lstat(path)).isFile()) {
            throw new SessionError('session-busy', 'Whiteboard changed during deletion')
          }
          await stage(path)
        }
        await remove()
      } catch (error) {
        for (const entry of staged.reverse()) await rename(entry.temporary, entry.path)
        throw error
      }
      for (const entry of staged) {
        await rm(entry.temporary, { recursive: entry.path === scope.video || entry.path === scope.studio, force: true, maxRetries: 3 })
        if (entry.path !== scope.video && entry.path !== scope.studio) {
          this.boards.forget(entry.path)
          await pruneEmpty(dirname(entry.path), scope.boards)
        }
      }
    } finally {
      this.deleting.delete(key)
      this.desktop?.release(ref.provider + ':' + ref.id)
      if (scope) {
        this.boards.unfreeze(scope.boards)
        this.motion?.release(scope.video)
        this.creativity?.release(scope.studio)
      }
    }
  }
}
