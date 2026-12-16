import { test } from "node:test"
import assert from "node:assert/strict"
import { classifyToolName } from "../../../src/features/agent-message/tool-activity"
import { skillIconKind, toolIconKind } from "../../../src/features/agent-message/tool-icon-kind"

test("shell icons follow the executable, not arguments, titles or subsequent pipeline steps", () => {
  for (const [expected, commands] of Object.entries({
    list: ["ls -lah", "cd 'repo path' && /bin/ls", "tree src | head", "eza -l"],
    search: ["rg -n code | head", "env LANG=C /usr/bin/grep -r word .", "git grep test", "find .", "fd page"],
    web: ["curl -s https://example.com", "wget -q file", "sudo /usr/bin/wget2 file", "http GET example.com"],
    read: ["cat SKILL.md", "head -n 1 foo"],
    bash: [undefined, "", "printf 'rg --files'", "echo curl", "lsfoo", "git status", "rg-test", "npm test && ls", "echo a | grep a"],
  })) {
    for (const command of commands) {
      assert.equal(toolIconKind("Bash", command), expected, command)
      assert.equal(toolIconKind("shell", command), expected, command)
    }
  }
  assert.equal(classifyToolName("Bash"), "bash")
})

test("matching native tools and MCP servers share icons without taking over unrelated MCP tool names", () => {
  for (const [name, kind] of Object.entries({
    Grep: "search", Glob: "search", find: "search", ls: "list", WebFetch: "web", web_search: "web",
    NotebookRead: "read", MultiEdit: "edit", ToolSearch: "other", Read: "read", Write: "write", Edit: "edit",
  })) assert.equal(toolIconKind(name), kind, name)
  for (const [serverName, kind] of Object.entries({
    creativity_3d: "creativity", application_control: "applicationControl", cua_repl: "desktop", registered_computers: "desktop",
    node_repl: "bash", cdp: "browser", memory: "memory",
  })) {
    assert.equal(toolIconKind(serverName), kind, serverName)
    assert.equal(toolIconKind({ serverName, toolName: "js" }), kind, serverName)
  }
  assert.equal(toolIconKind("creativity_3d_open_preview"), "creativity")
  assert.equal(toolIconKind("mcp__creativity_3d__creativity_3d_capture_view"), "creativity")
  for (const action of ["list", "open", "status", "close"]) {
    assert.equal(toolIconKind(`application_control_${action}`), "applicationControl")
    assert.equal(toolIconKind(`mcp__application_control__application_control_${action}`), "applicationControl")
  }
  for (const toolName of ["creativity_3d_open_preview", "application_control_open", "Read", "memory", "node_repl", "grep"]) {
    assert.equal(toolIconKind({ serverName: "other", toolName }), "mcp")
  }
})

test("built-in skills take priority over the generic page turn", () => {
  assert.equal(skillIconKind("agent-dashboard:agent-dashboard"), "dashboard")
  assert.equal(skillIconKind("creativity-3d"), "creativity")
  assert.equal(skillIconKind("creativity-3d:creativity-3d"), "creativity")
  assert.equal(skillIconKind("other:creativity-3d"), "skill")
  assert.equal(skillIconKind("application-control"), "applicationControl")
  assert.equal(skillIconKind("application-control:application-control"), "applicationControl")
  assert.equal(skillIconKind("other:application-control"), "skill")
  assert.equal(skillIconKind("openmotion"), "openmotion")
  assert.equal(skillIconKind("computer-use"), "computerUse")
  assert.equal(skillIconKind("computer-use:computer-use"), "computerUse")
  assert.equal(skillIconKind("other:computer-use"), "skill")
  assert.equal(skillIconKind("registered-computers"), "desktop")
  assert.equal(skillIconKind("computer-use:registered-computers"), "desktop")
  assert.equal(skillIconKind("other:openmotion"), "skill")
  assert.equal(skillIconKind(""), "skill")
})
