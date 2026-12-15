---
name: creativity-3d
description: Use for 3D model inspection, Blender scene creation, materials, CPU rendering, FreeCAD parametric parts, dimensions, STEP, STL and 3MF in the Priva workspace.
---

Use the creativity_3d tools. Start with get_project to discover available engines and the current project. Resolve a sent [3D Creativity] selection with inspect_selection. Do not infer object IDs or dimensions from names or screenshots.

- To inspect, import or navigate, see [Viewer](references/viewer.md).
- To model, transform, finish or render a mesh, see [Studio](references/blender.md).
- For precise solids, holes, measurements and manufacturing exports, see [CAD](references/freecad.md).

Use a fresh requestId per change. Obtain expectedRevision and expectedVersionId from the saved project. Reuse the ID only to retry the same operation. Inspect the draft, report what changed and apply_draft with its ID and impactHash when authorized. Keep an uncertain choice as a draft. If the user has the controls, wait for handoff. Never overwrite a newer version or a pending draft. Use get_job for queued work. Use open_preview to show a result. In desktop mode it publishes the running app to the conversation’s read-only preview. For GUI work use application_control_observe and application_control_act on this same instance. The user may take control in Workspace at any time. Stop GUI input and project edits on takeover and observe again after handoff. Reuse this project and source instead of starting a second copy with application_control_open. Never use scripts, shell commands or the generic desktop to bypass project controls.

Deliver the saved version, changed items, units, measured values and remaining checks. Export when requested. No printer is connected through this plugin.
