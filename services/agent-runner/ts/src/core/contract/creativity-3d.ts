import type { Socket } from 'node:net'
import { z } from 'zod'
import { finish, plate, xyz, type Plate, type SceneEdit } from '../plugin/creativity-3d-tools.js'

export const sceneObject = z.object({
  id: z.uuid(), name: z.string().max(256), position: xyz, rotation: xyz, scale: xyz, dimensions: xyz,
  bevel: z.number(), material: finish,
})
export const geometry = z.object({
  solids: z.int().positive(), volume: z.number().positive(), faces: z.int().positive(), bounds: z.tuple([xyz, xyz]),
  cylinders: z.array(z.object({ center: xyz, diameter: z.number().positive(), axis: xyz })).max(500),
})
export const meshReport = z.object({ bounds: z.tuple([xyz, xyz]), triangles: z.int().positive(),
  degenerate: z.int().nonnegative(), openEdges: z.int().nonnegative(), windingErrors: z.int().nonnegative() })
export const engineResult = z.object({
  engineVersion: z.string().max(100).optional(), objects: z.array(sceneObject).max(1000).optional(),
  design: plate.nullish(), checks: z.union([geometry, meshReport]).optional(), pid: z.int().positive().optional(),
  dirty: z.boolean().optional(), mode: z.string().optional(),
})
export type Engine = 'freecad' | 'blender'
export type MeshTarget = 'check' | 'stl' | '3mf' | 'bundle'
export type EngineRequest = {
  engine: Engine
  session?: string
  unitScale?: number
  edits?: SceneEdit[]
  design?: Plate | null
  width?: number
  height?: number
  samples?: number
  frameAll?: boolean
} & ({ action: 'manufacture'; target: MeshTarget } |
  { action: 'build' | 'import' | 'edit' | 'render' | 'verify' | 'open' | 'close' | 'status' | 'ping' | 'release' | 'checkpoint' })
export interface CreativityEngine {
  available(): Promise<boolean>
  run(command: EngineRequest, files: { input?: string; output?: string }, signal?: AbortSignal): Promise<z.infer<typeof engineResult>>
  connect(session: string, endpoint: 'watch' | 'input'): Socket
}
export const max3DBytes = 128 * 1024 * 1024
export const max3MFBytes = 256 * 1024 * 1024

// Only the Viewer can consume a large 3MF package without passing it to a
// native engine. Its original is also the byte-for-byte preview asset.
export function importByteLimit(name: string, target: string) {
  return target === 'viewer' && /\.3mf$/iu.test(name) ? max3MFBytes : max3DBytes
}

export function assetByteLimit(name: string) {
  return name === 'original.3mf' ? max3MFBytes : max3DBytes
}
