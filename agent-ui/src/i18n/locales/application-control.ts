export const applicationControlZh = {
  active: "会话正在串流", busy: "应用正在处理任务，请稍后重试接管。",
  tab: "应用", title: "应用串流", open: "在工作区打开 {{name}}", empty: "当前会话没有正在串流的应用",
  hint: "告诉 Agent 想打开的应用或文件。", watch: "只读", control: "已接管", take: "接管", return: "交还",
  connecting: "连接中", connected: "已连接", disconnected: "连接已断开", reconnect: "重新连接",
  close: "关闭应用", back: "返回 3D", discardNative: "放弃未保存的更改并关闭应用", save: "保存版本", saveFile: "写回工作区",
  closing: "正在关闭应用", closeFailed: "应用未关闭。点击预览，在工作区检查未保存的更改或弹窗。",
  fileHint: "请先在应用内按 Ctrl+S 保存副本，再写回工作区。", saved: "已写回工作区", scratch: "临时窗口，关闭后不会保留文件。",
  more: "更多", fit: "适应窗口", scale: "原始大小", middle: "模拟鼠标中键", keyboard: "键盘", releaseFocus: "释放键盘焦点",
}
export const applicationControlEn: Record<keyof typeof applicationControlZh, string> = {
  active: "Session is streaming", busy: "The app is busy. Try taking control again in a moment.",
  tab: "Apps", title: "App stream", open: "Open {{name}} in Workspace", empty: "No app is streaming in this conversation",
  hint: "Tell the agent which app or file to open.", watch: "Read only", control: "In control", take: "Take control", return: "Release",
  connecting: "Connecting", connected: "Connected", disconnected: "Disconnected", reconnect: "Reconnect",
  close: "Close app", back: "Back to 3D", discardNative: "Discard unsaved changes and close the app", save: "Save version", saveFile: "Save to workspace",
  closing: "Closing app", closeFailed: "The app is still open. Click the preview to check for unsaved changes or dialogs in Workspace.",
  fileHint: "Press Ctrl+S in the editor first, then save the copy to the workspace.", saved: "Saved to workspace", scratch: "Temporary window. Files are removed when it closes.",
  more: "More", fit: "Fit to window", scale: "Actual size", middle: "Simulate middle button", keyboard: "Keyboard", releaseFocus: "Release keyboard focus",
}
