# Architecture diagrams and controlled SVG schematics

Combine `Diagram` and `Svg` to explain system architecture, data flows, and UI-to-backend boundaries inline in conversation replies:

- Use `Diagram(direction="TB" | "LR", nodes=[...], edges=[...])` for layered structures, nested groups (`kind="group"` + `parent="groupId"` up to 2 levels deep), semantic tones (`neutral`, `accent`, `positive`, `warning`, `danger`), compact badges, and orthogonal connectors with optional labels.
- Use `Svg(viewBox="0 0 W H", description="...", markup="...", title?, maxHeight?)` for compact UI wireframes inside a `Diagram` node (`child=wireframeId`) or standalone vector schematics (geometry, protocols, custom timelines).
- Keep `Svg.markup` to geometric/text SVG tags (`g`, `defs`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `path`, `text`, `tspan`, `marker`, `linearGradient`, `radialGradient`, `stop`, `clipPath`, `title`, `desc`). Never emit `script`, `foreignObject`, `image`, `use`, `style`, `on*` handlers, or external URLs.
- Prefer theme CSS variables so graphics stay legible in both light and dark modes: `var(--a2ui-diagram-surface)`, `var(--a2ui-diagram-subtle)`, `var(--a2ui-diagram-border)`, `var(--a2ui-diagram-edge)`, `var(--a2ui-diagram-ink)`, `var(--a2ui-diagram-muted)`, `var(--a2ui-diagram-accent)`, `var(--a2ui-diagram-accent-bg)`, `var(--a2ui-diagram-positive-bg)`, `var(--a2ui-diagram-warning-bg)`.

## Layered architecture with embedded SVG wireframes

![Sandbox workspace architecture](a2ui:sandbox-architecture)

```a2ui id=sandbox-architecture
root = Diagram(title="K8s Agent Sandbox architecture", description="Browser workspace talking to Sandbox File API and K8s PVC", direction="TB", nodes=[{id:"workspace",label:"React Workspace",kind:"group"},{id:"chat",label:"Agent Chat",parent:"workspace",child:chatWireframe},{id:"office",label:"office-engine",parent:"workspace",badges:[{text:"DOCX",tone:"accent"},{text:"XLSX",tone:"positive"},{text:"PPTX",tone:"warning"}],child:docWireframe},{id:"api",label:"Sandbox File API",subtitle:"Auth · ETag · HTTP Range",tone:"accent"},{id:"k8s",label:"K8s Sandbox",subtitle:"Agent Runtime + PVC",tone:"neutral"}], edges=[{from:"chat",to:"api"},{from:"office",to:"api",label:"GET / PUT"},{from:"api",to:"k8s",arrow:"none"}])
chatWireframe = Svg(viewBox="0 0 180 76", description="Minimal chat transcript wireframe with an edit report button", maxHeight="compact", markup="<rect x='8' y='10' width='120' height='8' rx='4' fill='var(--a2ui-diagram-border)'/><rect x='8' y='24' width='92' height='8' rx='4' fill='var(--a2ui-diagram-border)'/><rect x='26' y='44' width='128' height='24' rx='6' fill='var(--a2ui-diagram-accent-bg)' stroke='var(--a2ui-diagram-accent)' stroke-width='1'/><text x='90' y='60' text-anchor='middle' font-size='11' font-weight='600' fill='var(--a2ui-diagram-ink)'>Edit report</text>")
docWireframe = Svg(viewBox="0 0 180 64", description="Minimal document preview wireframe", maxHeight="compact", markup="<rect x='14' y='6' width='152' height='52' rx='6' fill='var(--a2ui-diagram-surface)' stroke='var(--a2ui-diagram-border)' stroke-width='1.5'/><rect x='28' y='18' width='124' height='6' rx='3' fill='var(--a2ui-diagram-border)'/><rect x='28' y='30' width='112' height='6' rx='3' fill='var(--a2ui-diagram-border)'/><rect x='28' y='42' width='88' height='6' rx='3' fill='var(--a2ui-diagram-border)'/>")
```

## Standalone controlled SVG schematic

![Request lifecycle](a2ui:request-lifecycle)

```a2ui id=request-lifecycle
root = Svg(title="HTTP Range read flow", viewBox="0 0 420 110", description="Browser requests byte ranges from Sandbox File API and verifies ETag", maxHeight="compact", markup="<defs><marker id='arr' viewBox='0 0 10 10' refX='8' refY='5' markerWidth='6' markerHeight='6' orient='auto'><path d='M 1 1.5 L 8.5 5 L 1 8.5 z' fill='var(--a2ui-diagram-edge)'/></marker></defs><rect x='16' y='28' width='112' height='54' rx='10' fill='var(--a2ui-diagram-subtle)' stroke='var(--a2ui-diagram-border)' stroke-width='1.5'/><text x='72' y='52' text-anchor='middle' font-size='13' font-weight='600' fill='var(--a2ui-diagram-ink)'>Browser</text><text x='72' y='69' text-anchor='middle' font-size='11' fill='var(--a2ui-diagram-muted)'>Range client</text><line x1='128' y1='46' x2='286' y2='46' stroke='var(--a2ui-diagram-edge)' stroke-width='1.5' marker-end='url(#arr)'/><text x='207' y='38' text-anchor='middle' font-size='11' fill='var(--a2ui-diagram-muted)'>GET Range + If-Match</text><line x1='292' y1='66' x2='134' y2='66' stroke='var(--a2ui-diagram-accent)' stroke-width='1.5' stroke-dasharray='4 3' marker-end='url(#arr)'/><text x='207' y='83' text-anchor='middle' font-size='11' fill='var(--a2ui-diagram-accent)'>206 Partial + ETag</text><rect x='292' y='28' width='112' height='54' rx='10' fill='var(--a2ui-diagram-accent-bg)' stroke='var(--a2ui-diagram-accent)' stroke-width='1.5'/><text x='348' y='52' text-anchor='middle' font-size='13' font-weight='600' fill='var(--a2ui-diagram-ink)'>File API</text><text x='348' y='69' text-anchor='middle' font-size='11' fill='var(--a2ui-diagram-muted)'>PVC storage</text>")
```
