export type DiagramTone = "neutral" | "accent" | "positive" | "warning" | "danger"

export interface DiagramBadge {
  text: string
  tone?: DiagramTone
}

export interface DiagramNodeInput {
  id: string
  label: string
  subtitle?: string
  kind?: "node" | "group"
  parent?: string
  tone?: DiagramTone
  icon?: string
  badges?: DiagramBadge[]
  child?: string
}

export interface DiagramEdgeInput {
  from: string
  to: string
  label?: string
  style?: "solid" | "dashed"
  arrow?: "forward" | "both" | "none"
}

export interface DiagramRect {
  x: number
  y: number
  width: number
  height: number
}

export interface DiagramEdgeRoute {
  key: string
  from: string
  to: string
  path: string
  label?: string
  labelX: number
  labelY: number
  labelAlign: "start" | "middle" | "end"
  style: "solid" | "dashed"
  arrow: "forward" | "both" | "none"
}

export interface DiagramTreeNode {
  node: DiagramNodeInput
  isGroup: boolean
  children: DiagramTreeNode[]
  layers: DiagramTreeNode[][]
}

/** Validate topology and partition each scope (root or group) into deterministic layers. */
export function buildDiagramHierarchy(
  nodes: readonly DiagramNodeInput[],
  edges: readonly DiagramEdgeInput[],
): DiagramTreeNode[][] {
  const byId = new Map<string, DiagramNodeInput>()
  for (const node of nodes) {
    if (byId.has(node.id)) throw new Error(`Diagram contains duplicate node id "${node.id}".`)
    byId.set(node.id, node)
  }

  for (const node of nodes) {
    let depth = 0
    let current = node.parent
    const seen = new Set<string>([node.id])
    while (current !== undefined) {
      if (seen.has(current)) throw new Error(`Diagram contains circular parent reference for "${node.id}".`)
      const parent = byId.get(current)
      if (!parent) throw new Error(`Diagram node "${node.id}" references missing parent "${current}".`)
      if (parent.kind !== "group") throw new Error(`Diagram parent "${current}" must have kind="group".`)
      depth += 1
      if (depth > 2) throw new Error(`Diagram node "${node.id}" exceeds maximum group nesting depth of 2.`)
      seen.add(current)
      current = parent.parent
    }
  }

  for (const edge of edges) {
    if (!byId.has(edge.from)) throw new Error(`Diagram edge references unknown node "${edge.from}".`)
    if (!byId.has(edge.to)) throw new Error(`Diagram edge references unknown node "${edge.to}".`)
    if (edge.from === edge.to) throw new Error(`Diagram self-loop edge on "${edge.from}" is not supported.`)
  }

  const childrenByParent = new Map<string | undefined, DiagramNodeInput[]>()
  for (const node of nodes) {
    const list = childrenByParent.get(node.parent) ?? []
    list.push(node)
    childrenByParent.set(node.parent, list)
  }

  // Resolve any descendant node id up to its direct child under `scopeParentId`.
  const scopeRepresentative = (id: string, scopeParentId: string | undefined): string | undefined => {
    let current = byId.get(id)
    while (current) {
      if (current.parent === scopeParentId) return current.id
      if (current.parent === undefined) return undefined
      current = byId.get(current.parent)
    }
    return undefined
  }

  const layerScope = (scopeParentId: string | undefined): DiagramTreeNode[][] => {
    const siblings = childrenByParent.get(scopeParentId) ?? []
    if (siblings.length === 0) return []
    const order = new Map<string, number>()
    siblings.forEach((item, index) => order.set(item.id, index))

    const outgoing = new Map<string, Set<string>>()
    const incoming = new Map<string, Set<string>>()
    for (const item of siblings) {
      outgoing.set(item.id, new Set())
      incoming.set(item.id, new Set())
    }

    for (const edge of edges) {
      const fromRep = scopeRepresentative(edge.from, scopeParentId)
      const toRep = scopeRepresentative(edge.to, scopeParentId)
      if (fromRep && toRep && fromRep !== toRep) {
        outgoing.get(fromRep)!.add(toRep)
        incoming.get(toRep)!.add(fromRep)
      }
    }

    // Kahn's topological layering; break cycles deterministically by declaration order.
    const indegree = new Map<string, number>()
    const rank = new Map<string, number>()
    for (const item of siblings) {
      indegree.set(item.id, incoming.get(item.id)!.size)
      rank.set(item.id, 0)
    }

    const remaining = new Set<string>(siblings.map((item) => item.id))
    while (remaining.size > 0) {
      const ready = [...remaining]
        .filter((id) => (indegree.get(id) ?? 0) === 0)
        .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))

      const pick = ready.length > 0
        ? ready
        : [[...remaining].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))[0]!]

      for (const id of pick) {
        remaining.delete(id)
        const baseRank = rank.get(id) ?? 0
        for (const next of outgoing.get(id) ?? []) {
          if (!remaining.has(next)) continue
          rank.set(next, Math.max(rank.get(next) ?? 0, baseRank + 1))
          indegree.set(next, Math.max(0, (indegree.get(next) ?? 1) - 1))
        }
      }
    }

    const grouped = new Map<number, DiagramTreeNode[]>()
    for (const item of siblings) {
      const layerIndex = rank.get(item.id) ?? 0
      const isGroup = item.kind === "group"
      const childLayers = isGroup ? layerScope(item.id) : []
      const treeNode: DiagramTreeNode = {
        node: item,
        isGroup,
        children: childLayers.flat(),
        layers: childLayers,
      }
      const bucket = grouped.get(layerIndex) ?? []
      bucket.push(treeNode)
      grouped.set(layerIndex, bucket)
    }

    return [...grouped.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, items]) => items)
  }

  return layerScope(undefined)
}

function round(value: number): number {
  return Math.round(value * 10) / 10
}

/** Compute orthogonal SVG paths and non-overlapping label positions from measured node boxes. */
export function computeDiagramEdgeRoutes(
  edges: readonly DiagramEdgeInput[],
  rects: ReadonlyMap<string, DiagramRect>,
  direction: "TB" | "LR",
): DiagramEdgeRoute[] {
  // Count shared fan-out / fan-in endpoints so parallel edges distribute cleanly along node sides.
  const outIndex = new Map<string, number>()
  const outTotal = new Map<string, number>()
  const inIndex = new Map<string, number>()
  const inTotal = new Map<string, number>()

  for (const edge of edges) {
    outTotal.set(edge.from, (outTotal.get(edge.from) ?? 0) + 1)
    inTotal.set(edge.to, (inTotal.get(edge.to) ?? 0) + 1)
  }

  // Group fan-in edges converging on the same target to align their shared horizontal/vertical bus.
  const routes: DiagramEdgeRoute[] = []

  edges.forEach((edge, index) => {
    const source = rects.get(edge.from)
    const target = rects.get(edge.to)
    if (!source || !target) return

    const oIdx = outIndex.get(edge.from) ?? 0
    outIndex.set(edge.from, oIdx + 1)
    const oCount = outTotal.get(edge.from) ?? 1

    const iIdx = inIndex.get(edge.to) ?? 0
    inIndex.set(edge.to, iIdx + 1)
    const iCount = inTotal.get(edge.to) ?? 1

    const sourceFrac = (oIdx + 1) / (oCount + 1)
    const targetFrac = (iIdx + 1) / (iCount + 1)

    const style = edge.style ?? "solid"
    const arrow = edge.arrow ?? "forward"
    const key = `${edge.from}->${edge.to}#${index}`

    if (direction === "TB") {
      const targetBelow = target.y >= source.y + source.height - 4
      const targetAbove = source.y >= target.y + target.height - 4

      if (targetBelow) {
        const sx = source.x + source.width * sourceFrac
        const sy = source.y + source.height
        const tx = target.x + target.width * (iCount > 1 ? 0.5 : targetFrac)
        const ty = target.y
        const midY = sy + (ty - sy) * 0.52
        const path = Math.abs(sx - tx) < 2
          ? `M ${round(sx)} ${round(sy)} L ${round(tx)} ${round(ty)}`
          : `M ${round(sx)} ${round(sy)} L ${round(sx)} ${round(midY)} L ${round(tx)} ${round(midY)} L ${round(tx)} ${round(ty)}`
        const hasLabel = Boolean(edge.label?.trim())
        const rightMost = Math.max(sx, tx)
        const labelX = iCount > 1
          ? rightMost + 10
          : Math.abs(sx - tx) < 2
            ? sx + 10
            : (sx + tx) / 2
        const labelY = iCount > 1 ? midY : (sy + ty) / 2
        const labelAlign = iCount > 1 || Math.abs(sx - tx) < 2 ? "start" : "middle"
        routes.push({
          key, from: edge.from, to: edge.to, path,
          ...(hasLabel ? { label: edge.label } : {}),
          labelX: round(labelX), labelY: round(labelY), labelAlign, style, arrow,
        })
        return
      }

      if (targetAbove) {
        const sx = source.x + source.width * sourceFrac
        const sy = source.y
        const tx = target.x + target.width * targetFrac
        const ty = target.y + target.height
        const midY = (sy + ty) / 2
        const path = Math.abs(sx - tx) < 2
          ? `M ${round(sx)} ${round(sy)} L ${round(tx)} ${round(ty)}`
          : `M ${round(sx)} ${round(sy)} L ${round(sx)} ${round(midY)} L ${round(tx)} ${round(midY)} L ${round(tx)} ${round(ty)}`
        routes.push({
          key, from: edge.from, to: edge.to, path,
          ...(edge.label?.trim() ? { label: edge.label } : {}),
          labelX: round(Math.abs(sx - tx) < 2 ? sx + 10 : (sx + tx) / 2),
          labelY: round(midY),
          labelAlign: Math.abs(sx - tx) < 2 ? "start" : "middle",
          style, arrow,
        })
        return
      }

      // Same-row horizontal connection in TB mode.
      const leftToRight = target.x >= source.x
      const sx = leftToRight ? source.x + source.width : source.x
      const sy = source.y + source.height * sourceFrac
      const tx = leftToRight ? target.x : target.x + target.width
      const ty = target.y + target.height * targetFrac
      const midX = (sx + tx) / 2
      const path = Math.abs(sy - ty) < 2
        ? `M ${round(sx)} ${round(sy)} L ${round(tx)} ${round(ty)}`
        : `M ${round(sx)} ${round(sy)} L ${round(midX)} ${round(sy)} L ${round(midX)} ${round(ty)} L ${round(tx)} ${round(ty)}`
      routes.push({
        key, from: edge.from, to: edge.to, path,
        ...(edge.label?.trim() ? { label: edge.label } : {}),
        labelX: round(midX),
        labelY: round((sy + ty) / 2 - 8),
        labelAlign: "middle",
        style, arrow,
      })
      return
    }

    // LR direction
    const targetRight = target.x >= source.x + source.width - 4
    const targetLeft = source.x >= target.x + target.width - 4

    if (targetRight || targetLeft) {
      const sx = targetRight ? source.x + source.width : source.x
      const sy = source.y + source.height * sourceFrac
      const tx = targetRight ? target.x : target.x + target.width
      const ty = target.y + target.height * (iCount > 1 ? 0.5 : targetFrac)
      const midX = sx + (tx - sx) * 0.52
      const path = Math.abs(sy - ty) < 2
        ? `M ${round(sx)} ${round(sy)} L ${round(tx)} ${round(ty)}`
        : `M ${round(sx)} ${round(sy)} L ${round(midX)} ${round(sy)} L ${round(midX)} ${round(ty)} L ${round(tx)} ${round(ty)}`
      routes.push({
        key, from: edge.from, to: edge.to, path,
        ...(edge.label?.trim() ? { label: edge.label } : {}),
        labelX: round(midX),
        labelY: round(Math.min(sy, ty) - 8),
        labelAlign: "middle",
        style, arrow,
      })
      return
    }

    // Same-column vertical connection in LR mode.
    const topToBottom = target.y >= source.y
    const sx = source.x + source.width * sourceFrac
    const sy = topToBottom ? source.y + source.height : source.y
    const tx = target.x + target.width * targetFrac
    const ty = topToBottom ? target.y : target.y + target.height
    const midY = (sy + ty) / 2
    const path = Math.abs(sx - tx) < 2
      ? `M ${round(sx)} ${round(sy)} L ${round(tx)} ${round(ty)}`
      : `M ${round(sx)} ${round(sy)} L ${round(sx)} ${round(midY)} L ${round(tx)} ${round(midY)} L ${round(tx)} ${round(ty)}`
    routes.push({
      key, from: edge.from, to: edge.to, path,
      ...(edge.label?.trim() ? { label: edge.label } : {}),
      labelX: round(Math.max(sx, tx) + 10),
      labelY: round(midY),
      labelAlign: "start",
      style, arrow,
    })
  })

  return routes
}
