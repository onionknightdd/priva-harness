import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Maximize2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  buildDiagramHierarchy,
  computeDiagramEdgeRoutes,
  type DiagramEdgeInput,
  type DiagramEdgeRoute,
  type DiagramNodeInput,
  type DiagramRect,
  type DiagramTreeNode,
} from "./diagram-layout"
import type { DashboardIconName } from "./icon-names"
import { DashboardIcon } from "./icons"
import { DiagramNodeSlotContext } from "./diagram-context"
import { VisualLightbox } from "./visual-lightbox"

export type DashboardDiagramProps = {
  title?: string
  description?: string
  direction?: "TB" | "LR"
  nodes: DiagramNodeInput[]
  edges?: DiagramEdgeInput[]
  buildChild: (id: string) => ReactNode
}

function DiagramCanvas({
  direction,
  layers,
  edges,
  buildChild,
  ariaLabel,
  inLightbox = false,
}: {
  direction: "TB" | "LR"
  layers: DiagramTreeNode[][]
  edges: readonly DiagramEdgeInput[]
  buildChild: (id: string) => ReactNode
  ariaLabel: string
  inLightbox?: boolean
}) {
  const rawId = useId()
  const markerBase = `a2diag-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`
  const canvasRef = useRef<HTMLDivElement>(null)
  const [measurement, setMeasurement] = useState<{
    width: number
    height: number
    routes: DiagramEdgeRoute[]
  }>({ width: 0, height: 0, routes: [] })

  const measure = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const canvasRect = canvas.getBoundingClientRect()
    const width = Math.max(0, Math.round(canvasRect.width))
    const height = Math.max(0, Math.round(canvasRect.height))
    const rects = new Map<string, DiagramRect>()
    for (const element of canvas.querySelectorAll<HTMLElement>("[data-diagram-node-id]")) {
      const id = element.dataset.diagramNodeId
      if (!id) continue
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) continue
      rects.set(id, {
        x: rect.left - canvasRect.left,
        y: rect.top - canvasRect.top,
        width: rect.width,
        height: rect.height,
      })
    }
    const routes = computeDiagramEdgeRoutes(edges, rects, direction)
    setMeasurement({ width, height, routes })
  }, [edges, direction])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    measure()
    const observer = new ResizeObserver(() => measure())
    observer.observe(canvas)
    for (const element of canvas.querySelectorAll<HTMLElement>("[data-diagram-node-id]")) {
      observer.observe(element)
    }
    return () => observer.disconnect()
  }, [measure, layers])

  const renderTreeNode = (item: DiagramTreeNode): ReactNode => {
    const { node, isGroup, layers: childLayers } = item
    const tone = node.tone ?? "neutral"

    if (isGroup) {
      return (
        <section
          key={node.id}
          data-diagram-node-id={node.id}
          data-diagram-kind="group"
          data-diagram-tone={tone}
          className="a2ui-diagram-group"
        >
          <header className="a2ui-diagram-group-header">
            {node.icon ? <DashboardIcon name={node.icon as DashboardIconName} size="small" /> : null}
            <div className="a2ui-diagram-heading-text">
              <p className="a2ui-diagram-group-title">{node.label}</p>
              {node.subtitle ? <p className="a2ui-diagram-node-subtitle">{node.subtitle}</p> : null}
            </div>
          </header>
          {node.badges && node.badges.length > 0 ? (
            <div className="a2ui-diagram-badges">
              {node.badges.map((badge, idx) => (
                <span key={idx} className="a2ui-diagram-badge" data-diagram-tone={badge.tone ?? "neutral"}>
                  {badge.text}
                </span>
              ))}
            </div>
          ) : null}
          {childLayers.length > 0 ? (
            <div className="a2ui-diagram-layers a2ui-diagram-group-layers" data-direction={direction}>
              {childLayers.map((layer, layerIdx) => (
                <div key={layerIdx} className="a2ui-diagram-layer" data-count={layer.length}>
                  {layer.map(renderTreeNode)}
                </div>
              ))}
            </div>
          ) : null}
          {node.child ? (
            <div className="a2ui-diagram-node-child">
              <DiagramNodeSlotContext value={true}>{buildChild(node.child)}</DiagramNodeSlotContext>
            </div>
          ) : null}
        </section>
      )
    }

    return (
      <div
        key={node.id}
        data-diagram-node-id={node.id}
        data-diagram-kind="node"
        data-diagram-tone={tone}
        className="a2ui-diagram-node"
      >
        <div className="a2ui-diagram-node-header">
          {node.icon ? <DashboardIcon name={node.icon as DashboardIconName} size="small" /> : null}
          <p className="a2ui-diagram-node-title">{node.label}</p>
        </div>
        {node.subtitle ? <p className="a2ui-diagram-node-subtitle">{node.subtitle}</p> : null}
        {node.badges && node.badges.length > 0 ? (
          <div className="a2ui-diagram-badges">
            {node.badges.map((badge, idx) => (
              <span key={idx} className="a2ui-diagram-badge" data-diagram-tone={badge.tone ?? "neutral"}>
                {badge.text}
              </span>
            ))}
          </div>
        ) : null}
        {node.child ? (
          <div className="a2ui-diagram-node-child">
            <DiagramNodeSlotContext value={true}>{buildChild(node.child)}</DiagramNodeSlotContext>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div
      className={inLightbox ? "a2ui-diagram-scroll a2ui-diagram-scroll-lightbox" : "a2ui-diagram-scroll"}
      data-direction={direction}
    >
      <div
        ref={canvasRef}
        role="img"
        aria-label={ariaLabel}
        className="a2ui-diagram-canvas"
        data-direction={direction}
      >
        {measurement.routes.length > 0 && measurement.width > 0 && measurement.height > 0 ? (
          <svg
            aria-hidden="true"
            className="a2ui-diagram-edges"
            width={measurement.width}
            height={measurement.height}
            viewBox={`0 0 ${measurement.width} ${measurement.height}`}
          >
            <defs>
              <marker
                id={`${markerBase}-end`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--a2ui-diagram-edge)" />
              </marker>
              <marker
                id={`${markerBase}-start`}
                viewBox="0 0 10 10"
                refX="1.5"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 9 1.5 L 1.5 5 L 9 8.5 z" fill="var(--a2ui-diagram-edge)" />
              </marker>
            </defs>
            {measurement.routes.map((route) => (
              <g key={route.key} data-edge-from={route.from} data-edge-to={route.to}>
                <path
                  d={route.path}
                  fill="none"
                  stroke="var(--a2ui-diagram-edge)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={route.style === "dashed" ? "5 4" : undefined}
                  markerEnd={route.arrow === "forward" || route.arrow === "both" ? `url(#${markerBase}-end)` : undefined}
                  markerStart={route.arrow === "both" ? `url(#${markerBase}-start)` : undefined}
                />
                {route.label ? (
                  <text
                    x={route.labelX}
                    y={route.labelY}
                    textAnchor={route.labelAlign}
                    dominantBaseline="central"
                    className="a2ui-diagram-edge-label"
                  >
                    {route.label}
                  </text>
                ) : null}
              </g>
            ))}
          </svg>
        ) : null}
        <div className="a2ui-diagram-layers" data-direction={direction}>
          {layers.map((layer, layerIdx) => (
            <div key={layerIdx} className="a2ui-diagram-layer" data-count={layer.length}>
              {layer.map(renderTreeNode)}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function DashboardDiagram({
  title,
  description,
  direction = "TB",
  nodes,
  edges = [],
  buildChild,
}: DashboardDiagramProps) {
  const { t } = useTranslation()
  const originRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const layers = useMemo(() => buildDiagramHierarchy(nodes, edges), [nodes, edges])
  const ariaLabel = title?.trim() || description?.trim() || "Architecture diagram"

  return (
    <>
      <Card className="a2ui-card a2ui-diagram-card">
        {title || description ? (
          <CardHeader className="a2ui-visual-header">
            <div className="a2ui-chart-heading">
              {title ? <CardTitle>{title}</CardTitle> : null}
              {description ? <CardDescription>{description}</CardDescription> : null}
            </div>
            <Button
              ref={originRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              className="a2ui-visual-expand"
              aria-label={t("agentMessage.dashboardExpandVisual", { name: ariaLabel })}
              onClick={() => setOpen(true)}
            >
              <Maximize2Icon className="size-4" aria-hidden="true" />
            </Button>
          </CardHeader>
        ) : null}
        <CardContent className="a2ui-diagram-content">
          {!title && !description ? (
            <Button
              ref={originRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              className="a2ui-visual-expand a2ui-visual-expand-floating"
              aria-label={t("agentMessage.dashboardExpandVisual", { name: ariaLabel })}
              onClick={() => setOpen(true)}
            >
              <Maximize2Icon className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
          <DiagramCanvas
            direction={direction}
            layers={layers}
            edges={edges}
            buildChild={buildChild}
            ariaLabel={ariaLabel}
          />
        </CardContent>
      </Card>
      <VisualLightbox open={open} title={ariaLabel} onClose={() => setOpen(false)} originRef={originRef}>
        <DiagramCanvas
          direction={direction}
          layers={layers}
          edges={edges}
          buildChild={buildChild}
          ariaLabel={ariaLabel}
          inLightbox
        />
      </VisualLightbox>
    </>
  )
}
