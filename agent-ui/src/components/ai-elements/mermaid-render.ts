import { downloadBlob, downloadTextFile } from "@/features/files/preview/download-text-file"

export type Diagram = { svg: string; src: string; width: number; height: number }
export type DiagramFormat = "MMD" | "SVG" | "PNG"

const names: Record<string, string> = {
  graph: "flowchart", flowchart: "flowchart", sequenceDiagram: "sequence", classDiagram: "classDiagram",
  stateDiagram: "state", "stateDiagram-v2": "state", erDiagram: "er", mindmap: "mindmap",
  gantt: "gantt", pie: "pie", timeline: "timeline",
}

export function diagramHeading(code: string) {
  const frontMatter = code.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/)
  const title = frontMatter?.[1].match(/^title:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "")
  const kind = code.slice(frontMatter?.[0].length ?? 0).replace(/^\s*%%.*$/gm, "").trim().split(/\s|;/, 1)[0]
  return { title, kind: Object.hasOwn(names, kind) ? names[kind] : undefined }
}

// Mermaid derives related colors using hex arithmetic. Keep the two palettes
// together and embed them in the SVG so downloaded diagrams match the viewer.
function diagramTheme(dark: boolean) {
  const background = dark ? "#17191b" : "#ffffff"
  const primaryColor = dark ? "#25292d" : "#f7f9f9"
  const primaryTextColor = dark ? "#edf0f2" : "#24292e"
  const primaryBorderColor = dark ? "#677178" : "#b5c0c5"
  const lineColor = dark ? "#adb8c0" : "#697780"
  const accent = dark ? "#233848" : "#eaf4fa"
  return {
    darkMode: dark, background, primaryColor, primaryTextColor, primaryBorderColor, lineColor,
    textColor: primaryTextColor, nodeTextColor: primaryTextColor, edgeLabelBackground: background,
    secondaryColor: accent, secondaryTextColor: primaryTextColor, tertiaryColor: primaryColor,
    tertiaryTextColor: primaryTextColor, clusterBkg: background, clusterBorder: primaryBorderColor,
    actorBkg: primaryColor, actorBorder: primaryBorderColor, actorTextColor: primaryTextColor,
    actorLineColor: primaryBorderColor, signalColor: lineColor, signalTextColor: primaryTextColor,
    labelBoxBkgColor: accent, labelTextColor: primaryTextColor, loopTextColor: primaryTextColor,
    noteBkgColor: accent, noteTextColor: primaryTextColor, noteBorderColor: primaryBorderColor,
    fontSize: "15px",
  }
}

export async function renderDiagram(id: string, code: string, dark: boolean): Promise<Diagram> {
  const { mermaid } = await import("@streamdown/mermaid")
  const colors = diagramTheme(dark)
  const engine = mermaid.getMermaid({
    securityLevel: "strict", startOnLoad: false, suppressErrorRendering: true, htmlLabels: false,
    theme: "base", themeVariables: colors, fontFamily: "system-ui, sans-serif",
    flowchart: { curve: "basis", nodeSpacing: 36, rankSpacing: 42, padding: 14 },
    themeCSS: [
      ".node rect { rx: 9px; ry: 9px; }",
      ".node polygon { fill: " + colors.secondaryColor + "; }",
      ".edgeLabel text { paint-order: stroke; stroke: " + colors.background + "; stroke-width: 5px; stroke-linejoin: round; }",
    ].join(" "),
  })
  const rendered = await engine.render(id, code)
  // Treat the generated SVG as an image. Never inject diagram markup, event
  // handlers or styles into the application document.
  const root = new DOMParser().parseFromString(rendered.svg, "image/svg+xml").documentElement
  if (!(root instanceof SVGSVGElement)) throw new Error("Invalid Mermaid SVG")
  const bounds = root.viewBox.baseVal
  const width = Math.ceil(bounds.width || root.width.baseVal.value)
  const height = Math.ceil(bounds.height || root.height.baseVal.value)
  if (!(width > 0 && height > 0)) throw new Error("Invalid diagram dimensions")
  root.setAttribute("width", String(width))
  root.setAttribute("height", String(height))
  root.style.removeProperty("max-width")
  const svg = new XMLSerializer().serializeToString(root)
  return { svg, src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), width, height }
}

export async function saveDiagram(format: DiagramFormat, code: string, diagram?: Diagram) {
  if (format === "MMD") return downloadTextFile("diagram.mmd", code, "text/plain")
  if (!diagram) throw new Error("Diagram is not ready")
  if (format === "SVG") return downloadTextFile("diagram.svg", diagram.svg, "image/svg+xml")
  const image = new Image()
  image.src = diagram.src
  await image.decode()
  const canvas = document.createElement("canvas")
  const scale = Math.min(2, 8192 / Math.max(diagram.width, diagram.height))
  canvas.width = Math.ceil(diagram.width * scale)
  canvas.height = Math.ceil(diagram.height * scale)
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Canvas unavailable")
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve))
  if (!blob) throw new Error("PNG export failed")
  downloadBlob("diagram.png", blob)
}
