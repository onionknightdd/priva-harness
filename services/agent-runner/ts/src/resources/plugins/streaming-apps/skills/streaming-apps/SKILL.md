---
name: streaming-apps
description: Choose and stream a desktop app when the user wants to see or interact with a native GUI, open a workspace file in an app, or take over a native editor.
---

Use streaming_apps_list to discover installed apps. Match the user's explicit app, task and file type to that list. Choose the best unambiguous match yourself. Do not open an app for ordinary file operations that need no GUI.

Check streaming_apps_status first. Reuse a matching window. Call streaming_apps_open with its registered id and an optional workspace-relative file. For an existing 3D project use creativity_3d_open_preview with mode desktop when available to preserve its versions. Ask for units when the model format requires them and the user has not specified them. Never substitute a whole desktop or invent a command.

Opening shows a read-only preview below the session details. Tell the user to click it and choose Take control in Workspace. Do not claim control or send input. A text file is a private copy. Save in the editor first, then use Save to workspace. For a model use Save version. Do not close a window without the user's intent. If busy, ask the user to release or close the existing window.
