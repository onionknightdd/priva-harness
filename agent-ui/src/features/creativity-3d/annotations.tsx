import { Box3, Vector3 } from "three"
import { motion, useReducedMotion } from "motion/react"
import { EASE_OUT } from "@/lib/ease"
import { nodeKey, shortNumber, type Selection, type Source, type Triple } from "./api"
import { useLabels } from "./labels"
import type { Viewport } from "./viewport"

type Point = { x: number; y: number }

function Callout({ point, text, dx, dy, view }: { point: Point; text: string; dx: number; dy: number; view: Viewport }) {
  const { clientWidth: w, clientHeight: h } = view.host
  const reduced = useReducedMotion()
  const width = Math.min(w / 2, Math.max(76, Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 13 : 7), 28)))
  if (point.x < 0 || point.x > w || point.y < 0 || point.y > h || h < 180) return null
  const x = Math.max(12, Math.min(point.x + dx, w - width - 12))
  const y = Math.min(h - 52, Math.max(65, point.y + dy))
  const elbow = x + width / 2 > point.x ? x - 16 : x + width + 16
  const wrapped = text.length > 20 ? text.slice(0, 18) + "…" : text
  return <motion.g initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16, ease: EASE_OUT }} className="text-usage-series-1">
    <path d={`M${point.x} ${point.y} L${elbow} ${y} H${x + width / 2}`} stroke="currentColor" strokeWidth={1.35} fill="none" />
    <circle cx={point.x} cy={point.y} r={4} className="fill-background" stroke="currentColor" strokeWidth={1.8} />
    <rect x={x} y={y - 14} width={width} height={28} rx={8} fill="currentColor" />
    <text x={x + width / 2} y={y + 4} className="fill-white text-xs font-medium" textAnchor="middle">{wrapped}</text>
  </motion.g>
}

function Dimension({ from, to, y, text }: { from: Point; to: Point; y: number; text: string }) {
  const mid = (from.x + to.x) / 2
  const gap = text.length * 3.8 + 9
  if (Math.abs(to.x - from.x) < gap * 2 + 10) return null
  return <g className="text-foreground/70">
    <path d={`M${from.x} ${from.y} V${y} M${to.x} ${to.y} V${y}`} strokeDasharray="3 3" stroke="currentColor" fill="none" />
    <path d={`M${from.x} ${y} H${mid - gap} M${mid + gap} ${y} H${to.x} M${from.x - 4} ${y + 5} l8 -10 M${to.x - 4} ${y + 5} l8 -10`} stroke="currentColor" fill="none" />
    <text x={mid} y={y + 4} textAnchor="middle" className="fill-foreground text-xs font-medium tabular-nums">{text}</text>
  </g>
}

export function Annotations({ view, source, pick, dimensions, onPick }: {
  view: Viewport; source: Source; pick: Selection; dimensions: boolean; onPick: (pick: Selection) => void
}) {
  const { selected, title } = useLabels()
  if (!view.assembly || view.scene.presentation.quad || !view.assembly.nodes.get(source.id)?.visible) return null
  const design = source.design
  const w = view.host.clientWidth
  const h = view.host.clientHeight
  const delta = source.offset
  const position = (x: number, y: number, z = design?.height ?? 0) => view.projectMm([x + delta[0], y + delta[1], z + delta[2]])
  const feature = design?.holes.find(item => item.id === pick.featureId)
  const node = pick.objectId ? view.assembly.nodes.get(nodeKey(pick.sourceId, pick.objectId)) : undefined
  const anchor = pick.anchor?.position
  const tag = anchor ? view.project(new Vector3(...anchor).sub(view.scene.origin)) : node?.visible ? (() => {
    const box = new Box3().setFromObject(node)
    const center = box.getCenter(new Vector3())
    const span = box.getSize(new Vector3())
    center.x += span.x * 0.33
    center.y += span.y * 0.35
    center.z += span.z * 0.36
    return view.project(center)
  })() : undefined
  const front = view.scene.camera.getWorldDirection(new Vector3()).dot(new Vector3(0, -1, 0)) > 0.999 &&
    Math.abs(view.scene.camera.up.z + 1) < 0.001
  const holes = design?.holes ?? []
  const hole = feature && position(feature.x, feature.y)
  const [first, second] = [...holes].sort((a, b) => a.x - b.x)
  const bottom = position(0, 0)
  const top = position(0, design?.width ?? 0)
  const materialView = Boolean(node && !dimensions && view.scene.presentation.mode === "material")
  return <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-hidden">
    {materialView && tag && tag.z < 1 && <Callout key={pick.objectId} view={view} point={tag} text={selected(source, pick)} dx={Math.min(112, w * 0.14)} dy={-Math.min(115, h * 0.19)} />}
    {!materialView && !dimensions && tag && tag.z < 1 && <Callout view={view} point={tag} text={selected(source, pick)} dx={65} dy={-70} />}
    {dimensions && design && <>
      {front && w > 270 && h > 240 && <>
        <Dimension from={bottom} to={position(design.length, 0)} y={Math.min(h - 53, bottom.y + 46)} text={shortNumber(design.length) + " mm"} />
        {first && second && Math.abs(first.y - second.y) < 0.001 &&
          <Dimension from={position(first.x, first.y)} to={position(second.x, second.y)} y={Math.max(69, top.y - 45)} text={shortNumber(second.x - first.x) + " mm"} />}
      </>}
      {holes.map(item => {
        const p = position(item.x, item.y)
        const radius = Math.max(3, Math.abs(position(item.x + item.diameter / 2, item.y).x - p.x))
        const size = radius + 9
        return <g key={item.id} className={item === feature ? "text-usage-series-1" : "text-muted-foreground"}>
          {front && <>
            <path d={`M${p.x - size} ${p.y} h${size * 2} M${p.x} ${p.y - size} v${size * 2}`} fill="none" stroke="currentColor" strokeDasharray="5 2 1 2" />
            <circle cx={p.x} cy={p.y} r={radius} stroke="currentColor" strokeWidth={item === feature ? 2 : 1} fill="none" />
          </>}
          <circle data-feature={item.id} cx={p.x} cy={p.y} r={Math.max(15, radius)} className="pointer-events-auto cursor-pointer fill-transparent"
            onClick={() => onPick({ sourceId: source.id, featureId: item.id })}><title>{title(item.name)}</title></circle>
        </g>
      })}
      {feature && hole && <Callout key={feature.id} view={view} point={position(feature.x, feature.y - feature.diameter / 2)}
        text={"Ø " + shortNumber(feature.diameter) + " mm"} dx={hole.x > w * 0.55 ? -145 : 58} dy={Math.min(45, 0.13 * h)} />}
    </>}
  </svg>
}

export function Axes({ view }: { view: Viewport }) {
  const directions: [string, Triple, string][] = [["X", [1, 0, 0], "text-status-error"], ["Y", [0, 0, -1], "text-status-success"], ["Z", [0, 1, 0], "text-usage-series-1"]]
  const rotation = view.scene.camera.quaternion.clone().invert()
  return <svg aria-hidden viewBox="-40 -40 80 80" className="pointer-events-none absolute top-17 right-3 size-17">
    {directions.map(([name, axis, color]) => {
      const v = new Vector3(...axis).applyQuaternion(rotation).multiplyScalar(29)
      const length = Math.hypot(v.x, v.y)
      if (length < 7) return null
      v.multiplyScalar(29 / length)
      return <g key={name} className={color}>
        <path stroke="currentColor" d={`M0 0 L${v.x} ${-v.y}`} />
        <circle cx={v.x} cy={-v.y} r={8} className="fill-background" stroke="currentColor" />
        <text x={v.x} y={-v.y + 3} textAnchor="middle" className="fill-current text-[9px] font-medium">{name}</text>
      </g>
    })}
    <circle r={2.5} className="fill-muted-foreground" />
  </svg>
}
