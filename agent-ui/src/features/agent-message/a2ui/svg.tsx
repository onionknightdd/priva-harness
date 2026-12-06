import { createElement, useContext, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { Maximize2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { DiagramNodeSlotContext } from "./diagram-context"
import { parseControlledSvg, type SvgAstNode } from "./svg-sanitize"
import { VisualLightbox } from "./visual-lightbox"

const REACT_SVG_ATTRS: Record<string, string> = {
  "fill-opacity": "fillOpacity",
  "fill-rule": "fillRule",
  "stroke-width": "strokeWidth",
  "stroke-opacity": "strokeOpacity",
  "stroke-dasharray": "strokeDasharray",
  "stroke-dashoffset": "strokeDashoffset",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "stroke-miterlimit": "strokeMiterlimit",
  "paint-order": "paintOrder",
  "vector-effect": "vectorEffect",
  "font-size": "fontSize",
  "font-weight": "fontWeight",
  "font-family": "fontFamily",
  "font-style": "fontStyle",
  "letter-spacing": "letterSpacing",
  "text-anchor": "textAnchor",
  "dominant-baseline": "dominantBaseline",
  "alignment-baseline": "alignmentBaseline",
  "marker-start": "markerStart",
  "marker-mid": "markerMid",
  "marker-end": "markerEnd",
  "stop-color": "stopColor",
  "stop-opacity": "stopOpacity",
  "clip-path": "clipPath",
}

function toReactSvgProps(attrs: Record<string, string>): Record<string, string> {
  const props: Record<string, string> = {}
  for (const [name, value] of Object.entries(attrs)) {
    props[REACT_SVG_ATTRS[name] ?? name] = value
  }
  return props
}

function renderAstNodes(nodes: SvgAstNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`
    if (node.kind === "text") return node.value
    const children = node.children.length > 0 ? renderAstNodes(node.children, key) : undefined
    return createElement(node.tag, { key, ...toReactSvgProps(node.attrs) }, children)
  })
}

export type DashboardSvgProps = {
  viewBox: string
  description: string
  markup: string
  title?: string
  maxHeight?: "compact" | "medium" | "tall"
}

export function DashboardSvg({ viewBox, description, markup, title, maxHeight = "medium" }: DashboardSvgProps) {
  const { t } = useTranslation()
  const insideDiagramNode = useContext(DiagramNodeSlotContext)
  const rawId = useId()
  const idPrefix = `a2svg-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`
  const originRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  const parsed = useMemo(() => parseControlledSvg(viewBox, markup, idPrefix), [viewBox, markup, idPrefix])
  const lightboxParsed = useMemo(
    () => (open ? parseControlledSvg(viewBox, markup, `${idPrefix}-lb`) : null),
    [open, viewBox, markup, idPrefix],
  )
  const normalizedViewBox = `${parsed.viewBox.minX} ${parsed.viewBox.minY} ${parsed.viewBox.width} ${parsed.viewBox.height}`

  const renderSvg = (nodes: SvgAstNode[], className: string) => (
    <svg
      viewBox={normalizedViewBox}
      role="img"
      aria-label={description}
      preserveAspectRatio="xMidYMid meet"
      className={className}
    >
      {renderAstNodes(nodes, className)}
    </svg>
  )

  if (insideDiagramNode) {
    return (
      <div className="a2ui-svg-inline" data-max-height={maxHeight}>
        {renderSvg(parsed.children, "a2ui-svg-graphic")}
      </div>
    )
  }

  const label = title?.trim() || description
  return (
    <>
      <Card className="a2ui-card a2ui-svg-card" data-max-height={maxHeight}>
        {title ? (
          <CardHeader className="a2ui-visual-header">
            <CardTitle>{title}</CardTitle>
            <Button
              ref={originRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              className="a2ui-visual-expand"
              aria-label={t("agentMessage.dashboardExpandVisual", { name: label })}
              onClick={() => setOpen(true)}
            >
              <Maximize2Icon className="size-4" aria-hidden="true" />
            </Button>
          </CardHeader>
        ) : null}
        <CardContent className="a2ui-svg-content">
          {!title ? (
            <Button
              ref={originRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              className="a2ui-visual-expand a2ui-visual-expand-floating"
              aria-label={t("agentMessage.dashboardExpandVisual", { name: label })}
              onClick={() => setOpen(true)}
            >
              <Maximize2Icon className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
          <div className="a2ui-svg-stage">
            {renderSvg(parsed.children, "a2ui-svg-graphic")}
          </div>
        </CardContent>
      </Card>
      <VisualLightbox open={open} title={label} onClose={() => setOpen(false)} originRef={originRef}>
        {lightboxParsed ? (
          <div className="a2ui-svg-lightbox-stage">
            {renderSvg(lightboxParsed.children, "a2ui-svg-graphic a2ui-svg-graphic-lightbox")}
          </div>
        ) : null}
      </VisualLightbox>
    </>
  )
}
