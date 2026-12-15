const gitActions = {
  grep: "search", status: "gitStatus", diff: "diff", log: "history", add: "stage",
  commit: "commit", fetch: "fetch", pull: "pull", push: "push",
} as const
const scripts = { lint: "lint", typecheck: "types", test: "test", build: "build", dev: "dev" } as const

function knownAction<K extends string, V extends string>(actions: Record<K, V>, name: string) {
  return Object.hasOwn(actions, name) ? actions[name as K] : "command"
}

/** Describe one recognizable invocation. Never infer a step from arbitrary argument text. */
export function commandActivity(command: string) {
  const source = command.trim()
    .replace(/^cd[ \t]+(?:"[^"\n$`]*"|'[^'\n]*'|[\w./~-]+)[ \t]*&&[ \t]*/, "")
    .replace(/^(?:(?:command|env|sudo|\w+=[\w./+-]+)[ \t]+)+/, "")
  if (/[;&|`$\n\r<>]/.test(source)) return "command"
  const [binary, ...args] = source.split(/[ \t]+/)
  let name = binary.split("/").at(-1)
  if (name === "npx" || (["pnpm", "yarn", "bun"].includes(name ?? "") && args[0] === "exec")) {
    if (name !== "npx") args.shift()
    name = args.shift()
  }
  const [subcommand = "", option = ""] = args
  const flags = args.slice(0, args.includes("--") ? args.indexOf("--") : args.length)
  if (args.some((arg) => /^(?:--(?:dry-run|help|version|usage|preview)(?:=.*)?|-h)$/.test(arg))) return "command"

  switch (name) {
    case "ls": case "eza": case "exa": case "tree": case "dir": case "lsd": return "list"
    case "find": case "fd": case "fdfind": return "find"
    case "rg": return flags.includes("--files") ? "find" : "search"
    case "grep": case "egrep": case "fgrep": case "ag": case "ack": return "search"
    case "cat": case "bat": case "batcat": case "head": case "tail": return "read"
    case "curl": case "wget": case "wget2": case "http": case "https": case "xh": case "xhs": return "request"
    case "git": {
      const action = subcommand === "-C" ? args[2] : subcommand
      if (!action) return "command"
      if (["add", "commit", "fetch", "pull", "push"].includes(action) &&
        flags.some((arg) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(arg))) return "command"
      return knownAction(gitActions, action)
    }
    case "npm": case "pnpm": case "yarn": case "bun":
      if (["install", "i", "ci", "add"].includes(subcommand)) return "install"
      if (subcommand === "run" || subcommand === "run-script") return knownAction(scripts, option)
      if (name !== "npm" || subcommand === "test") return knownAction(scripts, subcommand)
      return "command"
    case "eslint": case "oxlint": return "lint"
    case "tsc": return flags.includes("--noEmit") && !flags.includes("false") ? "types" : "command"
    case "prettier":
      if (flags.includes("--write")) return "format"
      return flags.includes("--check") ? "checkFormat" : "command"
    case "pytest": case "jest": return "test"
    case "vitest": return !subcommand || subcommand === "run" ? "test" : "command"
    case "playwright": return subcommand === "test" ? "e2e" : "command"
    case "vite": return subcommand === "build" ? "build" : subcommand === "dev" ? "dev" : "command"
    default: return "command"
  }
}
