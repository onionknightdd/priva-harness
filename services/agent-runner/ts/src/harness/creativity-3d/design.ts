import { randomUUID } from 'node:crypto'
import type { Args, Plate, SceneEdit } from '../../core/plugin/creativity-3d-tools.js'
import { hash, type Source } from './project.js'

export function mountingPlate(): Plate {
  return { length: 80, width: 30, height: 5, holes: [15, 65].map((x, i) => ({
    id: randomUUID(), name: i === 0 ? 'Left hole' : 'Right hole', x, y: 15, diameter: 4.2, group: 'Mounting pair',
  })) }
}

export function features(input: Args<'edit_features'>['design'], source?: Source): Plate {
  if (source && !source.design) throw new Error('This solid has no supported feature history. Use native FreeCAD for direct editing.')
  const seen = new Set<string>()
  return { ...input, holes: input.holes.map(hole => {
    const original = source?.design?.holes.find(h => h.id === hole.id)
    if (hole.id && (!original || seen.has(hole.id))) {
      throw new Error('Only existing unique feature IDs are accepted. Omit id on new holes.')
    }
    if (original && (hole.diameter !== original.diameter || hole.group !== undefined && hole.group !== original.group)) {
      throw new Error('Use inspect_design and set_parameters with explicit scope to change an existing diameter or link')
    }
    const id = hole.id ?? randomUUID()
    seen.add(id)
    return { ...hole, id, group: hole.group ?? original?.group ?? id }
  }) }
}

export function dependencies(item: Source, featureId: string) {
  const feature = item.design?.holes.find(h => h.id === featureId)
  if (!item.design || !feature) throw new Error('NOT_FOUND: No editable hole at this selection')
  const affected = item.design.holes.filter(h => h.group === feature.group)
  const impactHash = hash(JSON.stringify([item.source.digest, feature, affected]))
  return { feature, affected, impactHash }
}

export function changeDiameter(source: Source, args: Args<'set_parameters'>): Plate {
  const design = source.design
  const { feature, affected, impactHash } = dependencies(source, args.featureId)
  if (!design || impactHash !== args.impactHash) throw new Error('VERSION_CONFLICT: Inspect the diameter and linked holes again')
  const individual = args.scope === 'detach_selected' && affected.length > 1
  return { ...design, holes: design.holes.map(h => {
    if (individual ? h.id !== feature.id : h.group !== feature.group) return h
    return { ...h, group: individual ? randomUUID() : h.group, diameter: args.values.diameter.value }
  }) }
}

export function changes(previous: Source | undefined, next: Source) {
  if (!previous) return [next.title]
  const result: string[] = []
  if (next.design) {
    for (const axis of ['length', 'width', 'height'] as const) {
      if (previous.design?.[axis] !== next.design[axis]) result.push(axis + ' ' + String(next.design[axis]) + ' mm')
    }
    for (const h of next.design.holes) {
      const old = previous.design?.holes.find(o => o.id === h.id)
      if (old?.diameter !== h.diameter || old.x !== h.x || old.y !== h.y || old.group !== h.group) {
        result.push(h.name + ' Ø' + String(h.diameter) + ' mm')
      }
    }
    for (const h of previous.design?.holes ?? []) if (!next.design.holes.some(o => o.id === h.id)) result.push('− ' + h.name)
  }
  for (const obj of next.objects ?? []) {
    const old = previous.objects?.find(o => o.id === obj.id)
    if (JSON.stringify(old) !== JSON.stringify(obj)) result.push(obj.name)
  }
  for (const old of previous.objects ?? []) if (!next.objects?.some(o => o.id === old.id)) result.push('− ' + old.name)
  return result.length ? result : [next.title]
}

export function starterScene(camera: boolean): SceneEdit[] {
  if (!camera) return [{ op: 'add', name: 'Body', shape: 'box', dimensions: [60, 42, 36], bevel: 6,
    material: { color: '#E0D9CB', roughness: 0.42, metallic: 0.24 } }]
  const ink = '#31343A'
  const orange = '#F87530'
  const parts: SceneEdit[] = []
  const box = (name: string, position: [number, number, number], dimensions: [number, number, number], bevel: number, color: string) => {
    parts.push({ op: 'add', name, shape: 'box', position, dimensions, bevel, material: { color, roughness: 0.4, metallic: 0.14 } })
  }
  box('Body', [0, 0, 0], [111, 35.4, 69], 8.1, '#F1E8D7')
  box('Grip', [-36.9, -12.6, 0], [28.2, 17.1, 64.2], 4.8, ink)
  box('Shutter', [-37.2, 0, 35.4], [15.6, 16.5, 5.4], 2.45, orange)
  box('Finder', [27.6, -18.15, 23.1], [25.5, 3.9, 11.7], 1.72, '#22262D')
  const lens = (name: string, y: number, diameter: number, color: string, roughness: number, metallic: number) => {
    parts.push({ op: 'add', name, shape: 'cylinder', position: [8.4, y, -4.2], dimensions: [diameter, diameter, 7.2],
      rotation: [90, 0, 0], bevel: 1.2, material: { color, roughness, metallic } })
  }
  lens('Mount', -18.6, 54, '#464749', 0.36, 0.7)
  lens('Lens ring', -24, 47.4, orange, 0.62, 0.18)
  lens('Barrel', -29.7, 43.2, '#222327', 0.28, 0.72)
  lens('Glass', -33.9, 32.4, '#285472', 0.21, 0.46)
  for (let i = 0; i < 15; i++) {
    box('Rib ' + String(i + 1), [-46.2 + 1.32 * i, -21.21, 0], [0.78, 0.6, 53.4], 0.26, '#414249')
  }
  for (const d of [15, 19, 25, 32]) {
    parts.push({ op: 'add', name: 'Optic ' + String(d), shape: 'torus', position: [8.4, -37.5, -4.2],
      dimensions: [d, d, 0.86], rotation: [90, 0, 0], material: { color: '#233C4F', roughness: 0.23, metallic: 0.68 } })
  }
  return parts
}
