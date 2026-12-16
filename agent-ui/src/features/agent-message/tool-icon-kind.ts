import type { McpToolName } from "./mcp-tool-data"
import { classifyToolName, isBashTool } from "./tool-activity"

function commandIconKind(command: string) {
  const source = command.trimStart()
    .replace(/^cd[ \t]+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|"']+)[ \t]*(?:&&|;|\n)\s*/, "")
    .replace(/^(?:(?:command|env|sudo|[\w]+=[^\s;&|]+)\s+)+/, "")
  const executable = source.match(/^[\w./+-]+(?=$|[\s;&|<>])/)?.[0]
  const name = executable?.split("/").at(-1)
  if (name === "git" && /^\s+grep(?:\s|$)/.test(source.slice(executable?.length))) return "search"
  if (!name) return "bash"
  if (["ls", "eza", "exa", "tree", "dir", "lsd"].includes(name)) return "list"
  if (["rg", "grep", "egrep", "fgrep", "ag", "ack", "find", "fd", "fdfind"].includes(name)) return "search"
  if (["curl", "wget", "wget2", "http", "https", "xh", "xhs"].includes(name)) return "web"
  if (["cat", "bat", "batcat", "head", "tail"].includes(name)) return "read"
  return "bash"
}

export function toolIconKind(tool: string | McpToolName, command = "") {
  const name = (typeof tool === "string" ? tool : tool.serverName).trim().toLowerCase()
  if (name === "cua_repl" || name === "registered_computers") return "desktop"
  if (name === "cdp" || name === "cdp_repl" || name === "chrome-devtools") return "browser"
  if (name === "node_repl") return "bash"
  if (name === "memory") return "memory"
  if (name === "creativity_3d") return "creativity"
  if (name === "application_control") return "applicationControl"
  if (typeof tool !== "string") return "mcp"
  if (/^(?:mcp__creativity_3d__)?creativity_3d_/.test(name)) return "creativity"
  if (/^(?:mcp__application_control__)?application_control_/.test(name)) return "applicationControl"
  if (isBashTool(name) || name === "powershell") return commandIconKind(command)
  if (name === "ls") return "list"
  if (["grep", "glob", "find", "rg"].includes(name)) return "search"
  if (["webfetch", "web_fetch", "websearch", "web_search"].includes(name)) return "web"
  if (name === "notebookread") return "read"
  if (name === "multiedit" || name === "notebookedit") return "edit"
  return classifyToolName(name)
}

export function skillIconKind(skill: string) {
  const name = skill.trim().toLowerCase()
  if (name === "agent-dashboard" || name === "agent-dashboard:agent-dashboard") return "dashboard"
  if (name === "creativity-3d" || name === "creativity-3d:creativity-3d") return "creativity"
  if (name === "application-control" || name === "application-control:application-control") return "applicationControl"
  if (name === "openmotion" || name === "openmotion:openmotion") return "openmotion"
  if (name === "computer-use" || name === "computer-use:computer-use") return "computerUse"
  if (name === "registered-computers" || name === "computer-use:registered-computers") return "desktop"
  return "skill"
}
