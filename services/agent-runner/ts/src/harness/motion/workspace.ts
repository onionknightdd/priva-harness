import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { z } from 'zod'
import { motionElementReference, motionReference, type MotionElementReference, type MotionReference, type MotionSession } from '../../core/plugin/motion-tools.js'
import { hasErrorCode } from '../../core/util/errors.js'

export async function workspaceRoot(cwd: string) {
  if (!isAbsolute(cwd)) throw new Error('An absolute working directory is required')
  const root = await realpath(cwd)
  if (root.split(sep).some(name => ['.motion', '.whiteboard', '.creativity-3d'].includes(name.toLowerCase()))) {
    throw new Error('Choose a working directory outside application data folders')
  }
  return root
}

export function motionDirectory(session: MotionSession, root: string) {
  return session.provider === 'standalone'
    ? join(root, '.motion', 'standalone')
    : join(root, '.motion', session.provider, session.sessionId)
}

// Validate each parent before making the next directory. Inspection and late
// heartbeats must never create a workspace or follow an intermediate link.
export async function checkDirectory(root: string, directory: string, create = false) {
  let current = root
  for (const segment of directory.slice(root.length).split(sep).filter(Boolean)) {
    current = join(current, segment)
    if (create) await mkdir(current, { recursive: true, mode: 0o700 })
    try {
      const info = await lstat(current)
      if (!info.isDirectory() || info.isSymbolicLink() || await realpath(current) !== current) {
        throw new Error('Symbolic links are not allowed in application data directories')
      }
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT') && !create) return false
      throw error
    }
  }
  return true
}

const catalog = z.object({ projects: z.array(z.object({ id: z.string(), title: z.string() })) })

export async function projectNames(directory: string) {
  const path = join(directory, 'projects.json')
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error('Invalid video project catalog')
    const { projects } = catalog.parse(JSON.parse(await readFile(path, 'utf8')))
    return projects.filter(project => project.id !== 'project')
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) return []
    throw error
  }
}

// A browser bookmark can outlive a moved folder. Inspect it without starting
// a worker or recreating any of the original directories.
export async function motionProjectExists(session: MotionSession, projectId: string) {
  try {
    const root = await workspaceRoot(session.cwd)
    const directory = motionDirectory(session, root)
    const project = join(directory, 'projects', projectId)
    if (!await checkDirectory(root, project)) return false
    if (!(await lstat(join(project, 'index.html'))).isFile()) return false
    return (await projectNames(directory)).some(item => item.id === projectId)
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT') || hasErrorCode(error, 'ENOTDIR')) return false
    throw error
  }
}

// Only a marker in an actual user turn grants a reference. A directory opened
// in the editor, an unsent draft or a tool result grants nothing.
export async function sentMotionReferences(text: string, checkElement: (selection: MotionElementReference) => Promise<void>): Promise<MotionReference[]> {
  const references: MotionReference[] = []
  if (!text.includes('[OpenMotion] ')) return references
  for (const line of text.split(/\r?\n/u)) {
    if (!line.startsWith('[OpenMotion] {')) continue
    let value: unknown
    try { value = JSON.parse(line.slice('[OpenMotion] '.length)) }
    catch (error) { if (error instanceof SyntaxError) continue; throw error }
    const selected = motionElementReference.safeParse(value)
    const ref = selected.success ? selected.data : motionReference.safeParse(value).data
    if (!ref?.directory) {
      if (selected.success) await checkElement(selected.data)
      continue
    }
    const { directory, projectId } = ref
    const root = await workspaceRoot(directory)
    const workspace = motionDirectory({ provider: 'standalone', cwd: root }, root)
    const projects = await checkDirectory(root, workspace) ? await projectNames(workspace) : []
    const project = projects.find(item => item.id === projectId)
    if (!project) throw new Error('Standalone video project not found. Open the project and attach it again.')
    if (selected.success) await checkElement({ ...selected.data, directory: root })
    references.push({ projectId, directory: root, title: project.title })
  }
  return references
}
