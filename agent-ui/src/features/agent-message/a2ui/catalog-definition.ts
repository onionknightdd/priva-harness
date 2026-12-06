import { Catalog, CommonSchemas } from "@a2ui/web_core/v1_0"
import { z } from "zod-v3"

import { DASHBOARD_ICON_NAMES } from "./icon-names"

/** Shared by the renderer and the generated agent catalog. No React or DOM imports. */
export const A2UI_CATALOG_ID = "https://priva.app/a2ui/catalog/v1"

const text = CommonSchemas.DynamicString
const children = CommonSchemas.ChildList
const tone = z.enum(["default", "muted", "positive", "negative"])
const diagramTone = z.enum(["neutral", "accent", "positive", "warning", "danger"])
const diagramNodeId = z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const chartProperties = {
  title: text.describe("A concise chart title."),
  labels: z.array(z.string()).min(1).max(60).describe("Category labels, in display order."),
  series: z.array(z.object({
    name: z.string(),
    values: z.array(z.number().finite()).min(1).max(60),
  }).strict()).min(1).max(6).describe("Each series must have exactly one value for every label."),
  description: text.optional(),
  format: z.enum(["number", "currency", "percent"]).optional(),
  unit: z.string().max(12).optional().describe("Optional displayed unit suffix, e.g. M for millions. Currency uses $."),
}

export const componentDefinitions = {
  Column: {
    name: "Column",
    schema: z.object({ children, gap: z.enum(["small", "medium", "large"]).optional() }).strict()
      .describe("Vertical section layout. Use as the root of a dashboard or form."),
  },
  Row: {
    name: "Row",
    schema: z.object({ children }).strict().describe("Wrapping horizontal action or filter row."),
  },
  Grid: {
    name: "Grid",
    schema: z.object({ children, columns: z.number().int().min(1).max(4).optional() }).strict()
      .describe("Equal columns, default 4. Automatically reduces to 2 and 1 on smaller screens."),
  },
  Tabs: {
    name: "Tabs",
    schema: z.object({
      tabs: z.array(z.object({
        title: z.string().min(1).max(80).regex(/\S/).describe("A short, nonblank literal tab title."),
        child: CommonSchemas.ComponentId,
      }).strict()).min(1).max(8),
    }).strict().describe("Local view switcher with one child component per tab. Starts on the first tab; switching preserves form values and does not send a message. Use a Column child to group content."),
  },
  Heading: {
    name: "Heading",
    schema: z.object({ text, subtitle: text.optional(), eyebrow: text.optional() }).strict()
      .describe("Main dashboard heading with optional eyebrow and explanatory subtitle."),
  },
  Text: {
    name: "Text",
    schema: z.object({ text, tone: tone.optional() }).strict().describe("Plain text. No HTML or Markdown."),
  },
  Image: {
    name: "Image",
    schema: z.object({
      url: text.describe("An existing image's HTTP(S) URL or sandbox:/absolute/path. No relative paths, data URLs or file URLs."),
      description: text.describe("Accessible text describing the image's content."),
      fit: z.enum(["contain", "cover"]).optional(),
    }).strict().describe("Responsive image within the conversation container. Defaults to contain without cropping; cover may crop. Use only images supplied by the user or verified in tool results."),
  },
  ImageGallery: {
    name: "ImageGallery",
    schema: z.object({
      images: z.array(z.object({
        url: text.describe("An existing image's HTTP(S) URL or sandbox:/absolute/path. No relative paths, data URLs or file URLs."),
        description: text.describe("Accessible text describing the image's content."),
        title: text.optional(),
      }).strict()).min(1).max(12),
      title: text.optional(),
    }).strict().describe("Local Coverflow image gallery with 1 to 12 known images. Starts on the first image, never autoplays or loops. Cropped previews open the original image in a lightbox; selection survives tab changes while mounted."),
  },
  Icon: {
    name: "Icon",
    schema: z.object({
      name: z.enum(DASHBOARD_ICON_NAMES),
      size: z.enum(["small", "medium", "large"]).optional(),
      tone: tone.optional(),
      label: text.optional().describe("Accessible label when the icon conveys meaning on its own. Omit for decoration beside text."),
    }).strict().describe("A static Lucide icon. Sizes small, medium (default) and large are 16, 20 and 32 pixels. No click action."),
  },
  Diagram: {
    name: "Diagram",
    schema: z.object({
      title: text.optional(),
      description: text.optional(),
      direction: z.enum(["TB", "LR"]).optional().describe("Layout flow direction: TB (top-to-bottom, default) or LR (left-to-right)."),
      nodes: z.array(z.object({
        id: diagramNodeId.describe("Unique node or group identifier within this diagram."),
        label: text,
        subtitle: text.optional(),
        kind: z.enum(["node", "group"]).optional().describe("Use group for a container holding child nodes via parent."),
        parent: diagramNodeId.optional().describe("Optional id of a group node containing this item. Max nesting depth is 2."),
        tone: diagramTone.optional().describe("Semantic emphasis: neutral (default), accent, positive, warning, or danger."),
        icon: z.enum(DASHBOARD_ICON_NAMES).optional(),
        badges: z.array(z.object({
          text,
          tone: diagramTone.optional(),
        }).strict()).max(6).optional().describe("Optional compact tags inside the node, e.g. DOCX, XLSX, PPTX."),
        child: CommonSchemas.ComponentId.optional(),
      }).strict()).min(1).max(30),
      edges: z.array(z.object({
        from: diagramNodeId,
        to: diagramNodeId,
        label: text.optional(),
        style: z.enum(["solid", "dashed"]).optional(),
        arrow: z.enum(["forward", "both", "none"]).optional(),
      }).strict()).max(40).optional(),
    }).strict().describe("Declarative architecture, workflow, or system diagram with automatic layered layout, nested groups, orthogonal connectors, and optional embedded Svg/component node bodies."),
  },
  Svg: {
    name: "Svg",
    schema: z.object({
      viewBox: z.string().min(1).max(64).describe("Explicit SVG viewBox with four finite numbers 'minX minY width height' (width and height > 0)."),
      description: text,
      markup: z.string().min(1).max(16_000).describe("Controlled inline SVG markup using geometric/text elements and theme variables (var(--a2ui-diagram-*)). No scripts, foreignObject, external URLs, or event attributes."),
      title: text.optional(),
      maxHeight: z.enum(["compact", "medium", "tall"]).optional().describe("Maximum displayed height: compact (160px), medium (320px, default), or tall (480px)."),
    }).strict().describe("Controlled inline vector graphic for UI wireframes, custom schematics, or non-DAG visuals. Can render standalone or inside a Diagram node via child."),
  },
  Stat: {
    name: "Stat",
    schema: z.object({
      label: text, value: text, delta: text.optional(), caption: text.optional(),
      trend: z.enum(["up", "down", "neutral"]).optional(),
    }).strict().describe("Raised KPI card with a prominent value, optional change badge and supporting caption."),
  },
  Card: {
    name: "Card",
    schema: z.object({ children, title: text.optional(), description: text.optional() }).strict()
      .describe("Raised content card. Charts and Stats already include their own card."),
  },
  Badge: {
    name: "Badge",
    schema: z.object({ text, tone: tone.optional() }).strict(),
  },
  Table: {
    name: "Table",
    schema: z.object({
      columns: z.array(z.string()).min(1).max(12),
      rows: z.array(z.array(z.union([z.string(), z.number().finite()])).max(12)).max(200),
      title: text.optional(),
    }).strict().describe("Data table. Every row must have one cell for each column."),
  },
  BarChart: { name: "BarChart", schema: z.object(chartProperties).strict().describe("Grouped bars for category comparisons.") },
  LineChart: { name: "LineChart", schema: z.object(chartProperties).strict().describe("Lines for changes over ordered categories or time.") },
  AreaChart: { name: "AreaChart", schema: z.object(chartProperties).strict().describe("Filled lines for trends and magnitudes over time.") },
  DonutChart: {
    name: "DonutChart",
    schema: z.object({
      title: text,
      labels: z.array(z.string()).min(1).max(12),
      values: z.array(z.number().finite().nonnegative()).min(1).max(12),
      description: text.optional(),
      format: z.enum(["number", "currency", "percent"]).optional(),
      unit: z.string().max(12).optional(),
    }).strict().describe("Part-to-whole breakdown. One non-negative value per label."),
  },
  Button: {
    name: "Button",
    schema: z.object({
      label: text, action: CommonSchemas.Action,
      variant: z.enum(["default", "outline", "secondary"]).optional(),
    }).strict().describe("An explicit user action. Use event.context for structured values or bound form values."),
  },
  TextField: {
    name: "TextField",
    schema: z.object({ label: text, value: text, placeholder: text.optional() }).strict()
      .describe("Labeled text input. Bind value to a data-model path for editable state and action context."),
  },
  Select: {
    name: "Select",
    schema: z.object({
      label: text, value: text,
      options: z.array(z.object({ label: z.string(), value: z.string() }).strict()).min(1).max(50),
    }).strict().describe("Labeled dropdown. Bind value to a data-model path and use that path in an action context."),
  },
} as const

export const a2uiCatalogDefinition = new Catalog(
  A2UI_CATALOG_ID,
  "1.0",
  Object.values(componentDefinitions),
  [],
  undefined,
  "Use one root. Use Column for a single view or Tabs for related views. Lead dashboards with Heading, a Grid of Stats, charts, then a Row of optional actions. " +
    "Keep titles short, supply full category names, and ensure chart values align with labels. " +
    "Use the provided components; do not emit raw HTML, CSS, JavaScript or unknown component types. Use Diagram for architecture/flow structures and Svg for controlled vector illustrations or embedded node wireframes. URLs are allowed only in Image.url or ImageGallery.images[].url as an existing HTTP(S) image or sandbox:/absolute/path. " +
    "All inputs must bind to initialized data-model paths; button event.context can reference those paths.",
).toJson()
