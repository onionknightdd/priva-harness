# Claude Code TUI 作为 UI 聊天驾驭方式

状态：Claude 原生 UI 驱动、产品 MCP、配置与交互镜像、转录用量和工具审计已接通；原生接口边界见 §5
范围：`services/agent-runner/ts` 与 `agent-ui/`  
相关基线：[agent-runner-ts-implementation.md](agent-runner-ts-implementation.md)

## 1. 目标

UI 的输入核心交互是：用户既可以在消息气泡区的 ChatComposer 中输入，也可以在
完全同步的 Claude Code 原生 TUI 镜像（浏览器内嵌终端）中发送消息，并且可以随时
切换。两侧看到的是同一个 Claude Code 进程和同一份转录。

现有 Agent SDK `query()` 路径保留，继续服务 `AgentHarness.run/launch` 程序化调用，
包括 HTTP subagent 测试入口；Claude UI 的 `/ws/session` 不再调用 SDK。

```
 用户浏览器（远端）                        后台主机（单机单进程 runner）
 ┌──────────────────────┐   WS /ws/session    ┌──────────────────────────────────────┐
 │ ChatComposer ────────┼────────────────────►│ AgentHarness ── TerminalChatSessions   │
 │ 消息气泡  ◄──────────┼── AgentEvent ───────│        │  paste/Enter    ▲ hooks(HTTP)  │
 │                      │                     │        ▼                │ + jsonl tail │
 │ xterm.js  ◄──────────┼── WS /ws/terminal ──┼──► tmux pane: claude TUI ─────────────│
 │ (TUI mirror)         │   二进制 PTY 帧      │        │                              │
 └──────────────────────┘                     │        ▼ ~/.claude/projects/**.jsonl  │
                                              │   (程序化 SDK 调用也使用原生转录)     │
                                              └──────────────────────────────────────┘
```

## 2. 已确认的决策

| # | 决策 | 结论 |
|---|---|---|
| Q1 | 轮次生命周期的权威信号 | 服务端 `session.state(running/idle)`；终端发起的轮次由服务端合成 `runId`；`run.start` 退化为"请求注入一条消息" |
| Q2 | 权限模式 | 默认 `bypassPermissions`；镜像 `AskUserQuestion`，用户在 TUI 改权限模式后出现的普通工具审批也走同一 coordinator；MCP 基础表单复用问答卡片 |
| Q3 | 凭证暴露 | 单用户产品，token 直接注入 pane 环境变量 |
| Q4 | `claude` 可执行文件 | 复用 `@anthropic-ai/claude-agent-sdk` 依赖的原生二进制，两种驾驭方式永远同版本 |
| Q5 | pane 生命周期 | 懒启动；空闲且无查看者时回收；runner 重启后按会话键重新认领 |
| Q6 | SDK 与 TUI 对同一会话 | 会话级 driver 租约，冲突方返回明确错误 |
| Q7 | 用户 SSH 后本地 `tmux attach` | 不在范围，socket 路径为内部实现 |
| Q8 | 多标签尺寸 | 最近一次 resize 的查看者决定窗口大小（`window-size manual` + `resize-window`） |
| Q9 | 租户模型 | 单用户 |
| Q10 | 功能对等 | 产品工具走 stdio MCP；context / 模型 / effort 走 statusLine；delta 走 MessageDisplay；fork 用原生参数；用量从转录汇总。原生任务卡片打开 `/tasks`，不冒充 SDK 的按 ID 停止。promptSuggestions 设置应用于 CLI，气泡建议列表仍需结构化事件 |
| Q11 | 队列仲裁 | 队列由服务端持有，`Stop` hook 到达时先 flush 再置 idle |
| Q12 | 线协议 | 可演进，不保留旧帧兼容 |
| Q13 | 首次启动对话框 | runner 预写 `~/.claude.json`（项目信任、onboarding、bypass 确认、自定义 API key 批准） |
| — | Pi TUI | 已接入原生结构化 Host，见 [Pi 原生共享会话](pi-native-session.md) |

## 3. 分层

```
L1  终端基础设施（本文档 §4，已落地）
    TerminalService 端口 + tmux 实现 + WS /ws/terminal + Claude TUI 启动描述
L2  TerminalChatSessions 最小闭环（已落地）
    UI 首条消息启动 TUI；hooks HTTP 接收；转录 watch/replay；排队注入 + 等 Stop
L3  交互能力补齐（本轮已落地）
    AskUserQuestion 双向镜像；MessageDisplay 增量；/clear 轮转；模型 / effort 切换
L4  Claude 产品能力（已落地）
    产品 stdio MCP；配置与上下文回传；事件审计 / 用量；资源刷新 / 附件 / 后台任务入口
Pi 的结构化 Host 复用上述终端设施，详见 pi-native-session.md。
```

## 4. L1：终端基础设施

### 4.1 组件

```
transport/websocket/terminal-route.ts   WS /api/sandbox/agent/ws/terminal
        │  buildRunSpec(run-spec.ts，与 /ws/session 共用)
        ▼
harness/terminal/session-terminals.ts   SessionTerminals：{provider,id} → 终端键
        │  provider.terminalLaunch(target, spec, {scratchDir, cols, rows})
        ▼                                            ▲
core/contract/terminal-service.ts       TerminalService 端口   provider/claude/
        ▲                                                       terminal/claude-terminal-launch.ts
        │                                                       claude-executable.ts
infrastructure/terminal/                                        claude-project-trust.ts
  tmux-terminal-service.ts   一会话一 tmux server（私有 socket）
  tmux-control-client.ts     `tmux -C attach` 控制模式客户端（无需 PTY 原生模块）
  tmux-control-protocol.ts   %begin/%end/%output 编解码（纯函数）
  tmux-screen-snapshot.ts    画面、备用屏幕与终端模式恢复（纯函数）
```

依赖方向不变：`core` 只含端口；`harness` 依赖端口；tmux 实现在
`infrastructure`；Claude 启动细节只在 `provider/claude`。

### 4.2 终端键与持久化

终端键为 `${provider}:${sessionId}`，socket 位于
`$RUNTIME_HOME/terminals/<terminalId>/tmux.sock`。`terminalId` 是稳定的 24 位十六进制目录名，
最初由会话键计算；目录已被 /clear 后的新会话占用时，打开旧转录会分配不同目录。
`terminals/bindings.json` 保存会话键到目录的映射；更新串行执行，以独立临时文件原子替换。
runner 重启后读取映射并通过 `has-session` 认领 pane。同目录保存启动配置和 hooks 文件。
文件权限为 0600、目录 0700；凭证留在运行目录内，不进入 argv。

启动环境变量（含模型端点凭证）同样不经过任何进程的参数表：`TmuxTerminalService`
把 launch 的变量写成同目录下 0600 的 `launch-env.sh`，pane 以
`/bin/sh -c '. "$1" && shift && exec "$@"' sh <launch-env.sh> <program> <args…>`
启动，shell 读入变量后 `exec` 成目标程序。首次启动与 `respawn-pane` 重启走同一条路径；
变量不写入 tmux 的 session / global environment，因此也不会被 `show-environment` 读到。

```text
ensure / restart
   +-- write  <terminalDir>/launch-env.sh   (0600, export NAME='value' ...)
   +-- tmux new-session | respawn-pane -- /bin/sh -c '. "$1" && shift && exec "$@"' sh launch-env.sh claude ...
                                              |
                                              +-- exec claude   (env 已就位，argv 中只有文件路径)
```

新会话在启动前分配 UUID 并通过 `--session-id` 交给 Claude，因此 `SessionRef` 与
转录文件名一致。fork 预分配独立 UUID，并使用 `--resume <source> --fork-session
--session-id <new>` 创建原生分支。程序化 SDK 可以在 TUI 退出后 resume 同一转录，
会话级互斥阻止两种 driver 同时写入。

### 4.3 pane 环境

tmux server 与 pane 继承的是经 `paneEnvironment` 清洗过的 runner 环境：去掉描述 runner
自身（往往是非交互）终端的变量 `NO_COLOR`、`FORCE_COLOR`、`CI`、`TERM`、`TERM_PROGRAM*`、
`TMUX*`，固定 `COLORTERM=truecolor`，缺少 UTF-8 locale 时补 `LANG=C.UTF-8`；pane 的
`TERM` 由 `default-terminal screen-256color` 决定，并在创建首个 pane 之前通过
`start-server ; set-option` 生效。provider 从进程环境复制过来的同名变量在 `-e` 传递时
再过滤一次。否则一个由 systemd / CI 启动的 runner 会让 Claude Code 判定"不支持颜色"，
浏览器里的 TUI 变成纯黑白。

私有 tmux 的全部选项在 `new-session` 前应用，包括 `mouse on`、`focus-events on`、
`extended-keys on`、`extended-keys-format csi-u`、历史容量和窗口尺寸策略。
Claude / Pi 启动时即可检测到所需支持，避免原生 tmux 配置提示。
键盘两项在 attach 和 respawn 前也应用，使旧私有 server 不必被杀掉重建；
attach 只更新选项，不重启 TUI。已经输出的启动警告仍留在旧画面中。
这些设置只作用于私有 server，无需修改用户的 `~/.tmux.conf`。其余启动配置仍保留原值；
升级后需在 TUI 中执行 `/exit` 并重新打开，让新进程使用新配置，刷新浏览器不会替换后台进程。

```text
start-server -> set-option (mouse/focus/extended-keys/terminal/...) -> new-session -> Claude / Pi TUI
existing server -> extended-keys on + csi-u -> attach / respawn
```

Debian 13 开发镜像固定使用 tmux 3.7c。发行版自带的 3.5a 在无窗口时设置
`window-size manual` 会退出，并且缺少完整屏幕快照所需的 `bracket_paste_flag`。
容器构建从上游固定版本源码安装并校验 SHA-256；部署探针必须通过真实
`TmuxTerminalService.ensure/attach` 验证启动和快照。见
[Debian / minikube 开发环境](../development/debian-minikube.md)。

### 4.4 tmux 控制模式

查看者不通过伪终端 attach，而是起一个 `tmux -S <sock> -C attach` 子进程：

- 输出：stdout 按原始字节分行，`%output %<pane> <octal-escaped>` 只还原八进制
  转义，随后转发为 WebSocket 二进制帧；中文 / emoji 的 UTF-8 字节可能跨多条
  `%output`，必须留给 xterm 的流式解码器拼接，不能先对控制流做 UTF-8 解码；
- 输入：浏览器键击以 `send-keys -H <hex...>` 写入，每条命令最多 2048 字节；
- 尺寸：`refresh-client -C WxH` + `resize-window`，`window-size manual`；
- 快照：attach 接收查看者的 `cols/rows`，在同一组同步 tmux 命令中先设置尺寸，再
  读取光标与模式、当前画面、备用屏幕保存的普通画面，以及 `capture-pane -P -C`
  返回的未完成 ANSI 指令。画面用 `capture-pane -p -e -N -S -2000` 保留颜色和行尾
  单元格；恢复普通 / 备用屏幕、滚动区域、原点 / 换行 / 插入模式、光标位置与显隐、
  键盘模式、鼠标追踪与 SGR 坐标、括号粘贴，再接上未完成指令和实时输出。

```text
tmux: [resize ; state ; active screen ; saved screen ; pending ANSI] -> %end
       |                                                                   |
       +-- preceding output is included in the snapshot                    +-- later output is buffered

viewer: restore snapshot at cols/rows -> subscribe -> buffered output -> live output
```

快照边界在最后一条回复的 `%end` 被解析时同步标记，不能等 Promise 的 `await`
续体才丢弃输出，否则同一个 stdout 分片中紧随快照的输出会丢失。调用方先写入
`attachment.screen`，再注册 `onOutput`；注册时按序交付快照之后缓存的所有字节。

tmux 的 `capture-pane -P` 不暴露其未完成的 UTF-8 字符。若快照后的首字节是 UTF-8
续字节，暂停交付增量输出并重新捕获 tmux 已更新的画面，随后继续按相同边界同步，
避免在首次接入恰好切中一个中文字符时遗漏该字符。

命令回复按 FIFO 匹配，仅匹配 `fromClient` 标志为 1 的 `%begin/%end`；回复体只由
对应序号的 `%end/%error` 终止，其中 `%output`、`%exit` 等文字均视为画面内容。
同组命令出错时移除 tmux 跳过的剩余回复，避免错配下一组命令。

### 4.5 WS 线协议

`GET /api/sandbox/agent/ws/terminal?harness=claude&cwd=…&model=…[&sessionId=…][&effort=…][&contextWindow=200000|1000000][&cols=…&rows=…][&theme=light|dark]`

| 方向 | 帧 | 内容 |
|---|---|---|
| 服务端 → 客户端 | 文本 | `{type:'ready', harness, sessionId, adopted, cols, rows}` |
| 服务端 → 客户端 | 二进制 | 终端输出（先快照，再实时） |
| 服务端 → 客户端 | 文本 | `{type:'rebound', sessionId}`（/clear 轮转；现有字节连接保留） |
| 服务端 → 客户端 | 文本 | `{type:'exit', reason}`、`{type:'error', kind, message}` |
| 客户端 → 服务端 | 二进制 | 键击 |
| 客户端 → 服务端 | 文本 | `{type:'resize', cols, rows}` |

终端 query 和聊天 `run.start` 均支持可选 `runMode=agent|code`；仅 Claude 支持。
新会话省略时默认 Agent，恢复时省略则继承已绑定模式，显式冲突返回错误。

未带 `sessionId` 时创建新会话终端并在 `ready` 中返回 id；带 `sessionId` 时
`--resume`。同一会话第二个查看者收到 `adopted: true`，不会重复启动。
终端 WebSocket 使用 `view` 打开意图，认领已有进程时保留实际提示词和工具配置；
客户端待确认的 `enabledPluginIds` 不触发重启，也不因当前回答运行中而拒绝查看者。
不可变的 Agent / Code 模式仍进行冲突校验。`run.start` 和明确的 `session.configure`
继续负责应用配置，后者等待当前回答结束；前端切换 Dashboard 插件 不重建查看者连接。

```text
/ws/terminal -> open(view) -> 认领实际配置 -> attach
run.start    -> open(run)  -> 检查 / 应用配置
session.configure         -> 排队 -> 当前回答结束 -> 应用 / 确认
```

首次启动尚未完成时，并发查看者等待同一个预检 / 启动任务；启动失败会通知所有
等待者并释放任务，后续重连可重新启动。

### 4.6 Claude TUI 启动

`ClaudeProvider.terminalLaunch` 与 `resolveClaudeQueryOptions` 保持同一套配置来源：

- 二进制：`@anthropic-ai/claude-agent-sdk-<platform>-<arch>/claude`；
- 模式：由 harness 在启动前锁定，Agent 用 `--system-prompt`，Code 用
  `--append-system-prompt` 保留原生提示；两种驱动共用工具策略，详见
  [Claude Agent / Code 模式](claude-agent-code-mode.md)。
- 参数：`--session-id|--resume`、`--model`、`--permission-mode bypassPermissions`、
  `--settings <scratch>/claude-settings.json`（`resolveClaudeQuerySettings` +
  `skipDangerousModePermissionPrompt`）、`--disallowedTools`、`--effort`；
- 环境：`resolveClaudeQueryEnv` + `DISABLE_AUTOUPDATER=1`；
- 预置 `~/.claude.json`：`hasCompletedOnboarding`、`bypassPermissionsModeAccepted`、
  `projects[cwd].hasTrustDialogAccepted`、`customApiKeyResponses.approved`
  （API key 末 20 位指纹）；查看者带 `theme` 时同步写入 Claude Code 的 `theme`
  （`light` / `dark`），只在实际启动时生效，认领已运行的终端不改主题。

SDK 与原生终端启动时异步解析[指令文件优先级](subagents-memory-migration.md#memory)。
默认逐层优先使用 `AGENTS.md`，只排除同层冲突的项目 `CLAUDE.md`。保留用户明确选择的
原生模式、插件禁用和托管配置。会话级设置不写到项目或用户的 settings 文件。

```text
当前目录及上级 + 工作目录下的 AGENTS.md 路径
  -> 逐层确认冲突 -> resolveClaudeQuerySettings
                        +-> SDK options.settings
                        +-> TUI --settings
                              -> 读取子目录文件时由 Claude 动态加载指令
```

启动和恢复时只检索子目录文件名，不预读指令正文，不跟随目录软链接，跳过
`.git`、`node_modules` 和 Claude 全局配置目录。文件系统根目录不递归扫描。
Claude 在进程启动时确定排除清单。记忆页面保存后沿用 §4.18 的资源刷新机制重算清单。
在会话外新增或移除冲突文件后需重新启动或恢复原生进程才能重算。

共享的 `resolveClaudeQuerySettings` 设置 `enableAllProjectMcpServers: true`，
SDK 与 TUI 均自动批准项目 `.mcp.json` 中的 MCP 服务，避免首次启动或资源刷新时
停在原生启用确认框。该配置仅随会话注入，不写入用户或项目 settings；原生
`disabledMcpjsonServers` 的显式禁用和服务自身的 OAuth 认证仍然生效。

```text
resolveClaudeQuerySettings -> enableAllProjectMcpServers: true
  +-> SDK options.settings
  +-> TUI --settings <scratch>/claude-settings.json
       -> 自动批准项目 MCP -> 正常接收气泡输入
```

资源页的服务启停写入原生 `deniedMcpServers`（按 `serverName` 精确匹配），单工具启停
写入 `permissions.deny` 中的 `mcp__<server>__<tool>` 精确规则。全局项写
`$CLAUDE_CONFIG_DIR/settings.json`（默认 `~/.claude/settings.json`）；项目项写
`<cwd>/.claude/settings.json`，local 项写 `<cwd>/.claude/settings.local.json`。
连接定义仍在原来的全局 `.claude.json`、项目 `.mcp.json` 或 local 配置中。
启用仅移除当前作用域的精确禁用；更广的规则、其他作用域规则和只读来源显示限制原因。
项目服务同时识别 `disabledMcpjsonServers`，以及 `.claude.json.projects[cwd]` 的
`disabledMcpServers`；重新启用时清除该项目可编辑的相应记录，保留其他服务和项目。
无项目上下文的全局列表表示全局设置，不混入某个项目的局部禁用；实际连接和工具测试
仍以所选来源目录或 Runner 工作目录重新检查有效策略。

```text
MCP 服务 / 工具 Switch
  -> PATCH resource/mcp/:id [ /tools ]
  -> 原生配置 + 审计（仅名称、enabled）
  -> invalidateResources
     +-> TUI：空闲、无草稿 / 对话框 / 后台任务时 --resume 重启
     +-> SDK：空闲实例回收；忙实例结束后回收

capabilities -> 完整工具清单 + 各工具有效启停状态
tool test    -> 检查服务与工具状态 -> MCP callTool
```

服务关闭会停止后续连接探测，工具选择保留；工具关闭不影响服务的其他工具、提示词和
资源。所有工具关闭不等于关闭服务。运行中的调用不通过开关强行中断。
Pi 使用原生 `enabled`、`exposure` 与 `toolExposure`；旧 adapter 字段明确报重配错误。
具体配置来源、项目可信规则和工具调用方式见 [Pi 原生共享会话](pi-native-session.md)。
原生 TUI 回归 `terminal-mcp-enablement.test.ts` 通过模拟模型请求中的真实工具清单验证
单工具禁用、服务禁用及恢复后的选择保留，不调用真实模型 API。

模型配置由 `core/resource/provider-run-env.ts` 同时写入进程环境与会话级的
`settings.env`。启动时 `ANTHROPIC_MODEL` 和
`ANTHROPIC_DEFAULT_OPUS_MODEL`、`ANTHROPIC_DEFAULT_SONNET_MODEL`、
`ANTHROPIC_DEFAULT_HAIKU_MODEL`、`ANTHROPIC_DEFAULT_FABLE_MODEL` 均设为所选模型，
覆盖继承的同名变量。SDK 暖会话使用 `applyFlagSettings` 同时更新 `model` 与
`env`，因此显式使用这四个家族别名的子代理也跟随当前选择；自定义子代理明确
指定的具体模型 ID 保留原生优先级。

Composer 的模型选择在启动或配置终端时同步保存到用户级
`$CLAUDE_CONFIG_DIR/settings.json`（默认 `~/.claude/settings.json`）的 `model`
和 `env.ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU,FABLE}_MODEL`。不改写项目的
`.claude/settings.json` / `.claude/settings.local.json`，也不把 profile 凭证复制到用户配置。
Docker 部署中该文件为 `/data/home/.claude/settings.json`。不同会话共用用户默认值，
最后一次保存生效；已运行会话的环境及会话级 settings 保留各自选中的映射。
更新按文件串行、原子替换，保留其他设置及环境变量；无变化时不重写，损坏的设置返回错误。

```text
Composer model -> user settings.json: model + env.ANTHROPIC_DEFAULT_*_MODEL
               -> process env + session settings.env
                  ANTHROPIC_MODEL = ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU,FABLE}_MODEL
TUI model switch -> respawn --resume -> same session, updated aliases
SDK model switch -> applyFlagSettings({ model, env }) -> same process, updated aliases
```

Claude 的 Explore、Plan、general-purpose 默认继承当前会话模型，
自定义子代理未指定模型时也继承，明确指定时保留：
`CLAUDE_CODE_SUBAGENT_MODEL=inherit`、`CLAUDE_CODE_SUBAGENT_MODEL_FORCE=0`，并设置
`CLAUDE_CODE_DISABLE_EXPLORE_INHERIT_CAP=1`。最后一项是当前捆绑 CLI 的原生开关，
用于关闭内置 Explore 对模型继承的 Opus 上限；2.1.301 中不含 haiku / sonnet / opus
的自定义模型 ID 也会触发该上限。原生 SDK / TUI 集成测试覆盖这项行为，升级依赖时必须通过。
显式关闭强制继承，避免 runner 环境或用户设置中的同名变量覆盖自定义 agent 的
`model`。Agent 调用明确传入的模型仍遵循 Claude 原生优先级。
使用 `inherit` 而非启动时的模型 ID，使 SDK `applyFlagSettings`、气泡选择器和
终端 `/model` 切换后创建的子代理立即跟随当前模型；已经运行的子代理不会被重新选型。
Pi 的对应策略见 [Subagents / Memory](subagents-memory-migration.md#subagent-model-selection)。

```text
provider-run-env.ts -> process env + flag settings.env -> Claude SDK / TUI
                                                              |
Agent model selection ----------------------------------------+
  +-- explicit model ------------------------> native model resolution
  +-- default / omitted / inherit -----------> current session model
                                                  ^
                                 SDK applyFlagSettings / TUI /model
```

同一 runner 内的预置操作按配置文件路径串行执行完整的读 / 改 / 写，避免并发首次
连接丢失项目信任或 API key 批准记录。每次写入使用独立临时文件并原子重命名，结束
后清理临时文件；失败保留错误并释放队列，不阻塞后续重试。

```text
Concurrent preflights -> per-file queue -> read latest -> update -> atomic rename
```

### 4.7 回收

`TmuxTerminalService.sweepIdle` 每分钟扫描：无 attach 客户端且
`window_activity` 距今超过 30 分钟的终端 `kill-server` 并删除目录；已死的目录
直接清理。

### 4.8 验证

在 `services/agent-runner/ts` 运行 `TMPDIR=/tmp npm test`；tmux 缺失时以下用例自动跳过：

- `tests/integration/infrastructure/terminal/tmux-terminal-service.test.ts`
- `tests/integration/transport/websocket/terminal-route.test.ts`

纯协议编解码与 Claude 启动描述的单测不依赖 tmux。

终端回归用 `@xterm/headless`（仅开发依赖）解析实际 tmux 快照与实时字节，并比较屏幕
单元格；覆盖中文 / emoji 跨消息分片、备用屏幕及普通画面恢复、滚动区域、输入模式、
快照前后的半条 ANSI / UTF-8 字符、延后订阅、不同查看者尺寸和同一 stdout 分片的
快照边界。它验证终端状态和数据，不覆盖浏览器 WebGL 绘制。

macOS 默认临时目录较长，可能超过 Unix socket 路径限制；从
`services/agent-runner/ts/` 使用 `TMPDIR=/tmp npm test`。

### 4.9 前端视图

页头 Chat / Terminal 分段控件、xterm.js 终端镜像、视图状态与重置规则、主题/字体/尺寸
同步的实现细节维护在
[front-end-desgin.md](../front-end-desgin.md#会话视图切换与-claude-code-终端镜像)。
前端只依赖 §4.5 的线协议；`harnessSupportsTerminal` 列表须与实现了 `terminalLaunch`
的 provider 保持一致。

### 4.10 TUI 消息回显到聊天气泡

气泡订阅、终端连接或活动轮次通过 `AgentHarness.observeTerminalHistory` 为该会话共享一个
`TerminalHistoryMirror`。Claude 的 session store 以 250ms 间隔观察转录文件元数据，
文件发生变化时才读取并沿用现有 replay / fold 解析；同时观察所属 subagents/*.jsonl，
支持首次消息后创建文件和原子替换。
最新记录更新现有 `SessionStream` 并广播带递增游标的 `session.snapshot`，因此已打开的
气泡订阅及后续重连都能收到 TUI 用户消息和回复。新建 TUI 会话拿到 id 后即可订阅，
无需等待 HTTP 历史加载。

```text
TUI -> native JSONL -> provider watch/replay -> TerminalHistoryMirror
                                               |
                                               v
                             SessionStream -> /ws/session -> message bubbles
```

原生会话自身、查看者和活动轮次共享观察器。关闭终端查看者后，会话仍持有观察器，
以接收后台子代理的转录；进程退出或 runner 关闭后释放。最后一个持有者释放时补读一次并停止观察。读取期间的再次
变化会排队补读；真正的读取错误通过会话错误帧报告，已有消息保留。SDK 有活动轮次时
不以落盘历史覆盖实时响应。TUI 实时文本同时通过 MessageDisplay 推送，随后与转录对齐，
细节见 §4.12；气泡输入见下一节。

### 4.11 Claude UI 从首条消息起由 TUI 驱动

`/ws/session` 的 Claude `run.start` 总是先通过 `TerminalChatSessions.open` 创建、
恢复或 fork 原生会话，再排队注入消息。新对话仍懒创建：首条气泡发送时才启动 TUI，
新对话在收到服务端确认的 session id 前禁用 Terminal 标签，不挂载终端或建立终端连接；
只能从气泡发起。拿到 id 后才允许切换，后续切换视图仅附加查看者。新进程使用首条请求的模型、effort 和主题；气泡启动的默认尺寸为 120×40，
终端查看者接入后按实际尺寸调整。

进程已退出时，下次发送从同一转录重新启动 TUI。终端不可用或启动失败会明确报错，
不会切换到 SDK。首次打开旧 SDK 会话前释放空闲 SDK runtime；SDK 尚有活动轮次或
后台任务时返回 busy。程序化 `AgentHarness.run/launch` 保留 SDK，但不能同时写入
已由 TUI 控制的会话。Pi UI 也使用原生终端 Host；其结构化控制与事件通道见
[Pi 原生共享会话](pi-native-session.md)。

```text
New Chat -> ChatComposer (Terminal disabled)
Claude UI run.start -> open/resume/fork TUI -> confirm session id -> enable Terminal
                                          -> queue -> ready composer -> paste + Enter
Terminal view       -> attach viewer --------------------------------> same process
Programmatic call   -> AgentHarness.run/launch -> SDK (session exclusion)

Claude hooks -> local HTTP -> run.started / session.state / run.completed
native JSONL -> shared watch -> session.snapshot -> both connected chat viewers
```

注入前等待带边框的原生输入框出现，用原生 stash 保存并腾空已有草稿，粘贴后等待真实输入内容显示并提交。
输入检测使用 `capture-pane -p -e -J`：保留 SGR 样式，并合并终端软换行。
`ClaudeProvider.parseTerminalComposer` 按 faint 属性区分可编辑文字与灰色建议，颜色不参与判定，
因此浅色 / 深色主题均适用。RGB / 索引色参数中的数字不会被当成字体属性。
只有真实草稿触发 Ctrl+S；暂存后出现建议仍算空输入，建议也不能充当粘贴完成的确认。
不会向启动对话框、历史搜索或尚未就绪的画面盲发 Enter；超时提示用户打开 Terminal
处理。`UserPromptSubmit` 仍是 Claude 接收消息的权威确认。

Claude 启动配置增加 `SessionStart`、`UserPromptSubmit`、`Stop`、`StopFailure`、
`SessionEnd` command hooks。小型 Node relay 先原子保存生命周期状态，再 POST 到
runner 的本机 HTTP 路由；[官方 hooks 参考](https://code.claude.com/docs/en/hooks)
明确 SessionStart 不支持直接 HTTP hook，因此统一使用 command relay。
状态文件位于终端私有 scratch 目录，runner 重启后可认领原进程及 running / idle 状态。
每次启动有独立 `instanceId`；relay、读取器和 HTTP 接收处校验它，丢弃旧进程迟到的事件。
服务端每秒检查存活状态及落盘 hook 状态，因此纯气泡会话也能发现进程退出和遗漏的回调。
旧终端连接关闭时会复核当前进程是否仍存活，避免误结束刚恢复的进程。这些文件属于
运行产物，不进入 Git。

气泡请求使用客户端 runId；原生 TUI 输入由服务端生成 runId。`UserPromptSubmit`
确认注入被 Claude 接收；提交后 15 秒内没有确认时报告失败且不自动重发。Stop / StopFailure
先补读历史再发送完成 / 错误事件。StopFailure 的气泡正文优先用 Claude 交给 hook 的
`last_assistant_message`（终端里看到的那句），没有时再用 `error_details` 和错误码。
转录里已经有这句说明时，后续的纯错误码不会把它盖掉。异常气泡只认 JSONL 上的
`isApiErrorMessage`。SDK 历史副本没有这个字段，合并时从转录补回，实时快照和历史重读都据此折成异常气泡，正文仍是这句说明。Claude 在用户中断时不发送 Stop，因此气泡停止键和
终端单独的 Escape / Ctrl+C 同步持久化 idle 并结束轮次；方向键不视为中断。
排队消息和活动消息在终端退出时分别收到请求错误和轮次失败。

终端 `run.started` 带 `driver: terminal`，允许原生快照更新活动轮次，并让前端释放
对应乐观气泡，避免客户端 ID 与原生转录 UUID 形成重复消息。纯气泡查看者也保持
历史观察器，因此 Stop 回调后稍晚写入的最终回复仍会回显。断线重连时，已收到
`run.started` 的请求可由权威 idle 快照结清，不要求原生消息 UUID 等于客户端 runId；
尚未获确认的请求不会自动重发。

Claude Code 2.1.301 把终端括号粘贴作为普通提示文本交给模型，不再用
`<pasted_content id="四位十六进制">` 包装，`tengu_virtual_pancake` 也不再打开这层包装。
provider 的 `terminalPromptText` 与历史回放仍共用同一解包函数，只处理完整且 id 匹配的旧转录
格式；保留正文、多段粘贴之间的手输文字及普通 XML，不递归解析粘贴正文。原生转录文件
和模型收到的内容保持不变。发送确认与原生文本投影忽略两端空白和 CRLF / LF 差别，避免
CLI 去掉粘贴尾部换行后无法关联同一轮次。重复发送相同正文仍按时间与转录 id 保留独立消息。

实时投影给关联后的用户消息和助手回复附加 `renderId`，值分别为原临时用户消息 ID 与
runId。原生 `id` / `transcriptUuid` 保持不变。前端按显式 renderId 接续原气泡的组件身份，
后续轮次和重连快照中继续保留已建立的身份，不按正文猜测关联。因此确认发送只更新数据，
不会重新触发消息入场、长列表准备或滚动锚点初始化。

```text
Claude native prompt -> provider.terminalPromptText -> acknowledge / native turn
Claude transcript    -> same paste decoder          -> user history
                                                         |
optimistic user + native user ----------------------> one user + assistant
                  renderId ------------------------> retain mounted components
                  native id -----------------------> native message references
```

`terminal-pasted-content.test.ts` 在隔离的 CLI 配置中显式开启原生粘贴包装，验证生成中、
完成后及 WebSocket 重连的消息一致性，并确认发给模型的原生包装仍然保留。

升级前已经运行的 TUI 没有当前 hooks / instanceId。需在该终端执行 `/exit` 并重新打开一次，
继续使用原会话记录；仅刷新浏览器不会替换后台进程。不会为了升级强行关闭活动终端。
运行中模型、交互同步与统一的 TUI 用量归集见以下各节。

真实 Claude TUI 回归使用隔离的 `CLAUDE_CONFIG_DIR`、临时项目和本地模拟模型端点，
覆盖首条气泡创建、随后附加终端、中文 / 多行输入、双向交替、断线重连、进程退出后
恢复和原生 fork；断言全过程未调用 SDK。独立单测确认程序化调用仍走 SDK。不访问真实模型：

```sh
TMPDIR=/tmp npm test -- --run tests/integration/transport/websocket/terminal-chat.test.ts
```

### 4.12 原生增量文本

MessageDisplay 是原生渲染 hook，按新完成的行分批输出，最后一次可携带不完整行或空文本。
它不是模型的逐 token 协议；单行长回复可能到该行结束才回显，工具与思考过程仍来自转录。
[官方 MessageDisplay 说明](https://code.claude.com/docs/en/hooks#messagedisplay)定义了这一边界。

```text
MessageDisplay -> 快速追加 JSONL -> 80ms 读取新增完整记录 -> assistant.delta / snapshot
native transcript -----------------> 文本前缀按顺序对齐 ----> SessionStream
                                                            -> 气泡 / 重连
```

每个 UserPromptSubmit 清空当前轮次的临时增量日志，随后发布 prompt 状态。热路径只运行
shell 追加，不等待网络，也不启动 Node relay；读端只提交完整 UTF-8 JSON 行的字节游标。

遥测与增量文本对每个已打开的终端按 80ms 轮询，终端多数时间是安静的。日志没有新字节时
只比较文件大小，不打开文件。instance、run-spec、status 这些小文件经
`core/util/polled-files.ts` 读取：文件没有被替换或改写就复用上一次解析的结果，
最近 1 秒内改过的文件仍然重读，避免时间戳粒度不足时漏掉一次改写。Pi 的 state、
status、control 文件和事件日志采用同样的方式。

```text
80ms 轮询 -> 日志大小 == 游标 且 小文件未变 -> 只做 stat，返回空批次
          -> 日志有新字节               -> 读取新增的完整记录
          -> 小文件被替换 / 改写         -> 重新读取并解析这一个文件
```
消息按 message_id / index 去重并等待连续片段。Display ID 与转录 ID 不同，不能直接
按 ID 合并：`TerminalTextProjection` 在当前用户轮次内按文本顺序消费已落盘前缀，
保留未落盘的尾部。历史刷新、空 final、工具后的第二段回答、断线快照均走同一投影。
Stop 先等待在途读取并补读最后一批，随后补读转录，再完成轮次。

`UserPromptSubmit` 也会接收后台任务通知，且当前原生版本可能省略 `source`。原生 hook
只启动运行状态，不用其 prompt 创建临时用户气泡；气泡输入已经由用户明确提交，仍保留
乐观消息。原生转录确认真实用户消息或 `task_notification` 后，投影才选择续答位置。
通知续答只消费该通知之后的已落盘文本，保留卡片之前的启动说明与旧通知回复。
卡片尚未落盘时暂存增量；历史刷新和重连复用同一投影，因此不会短暂显示 XML 用户气泡
或重复续答。用户实际粘贴的 XML 按原生用户记录正常显示。

```text
native prompt hook -> run.started (no provisional user) -> buffer display chunks
native transcript  -> user input -> user bubble + assistant text
                   -> task delivery -> notification card + continuation
history / reconnect -------------------------------> same projected messages
```

隔离的真实终端通知回归（本地模拟模型，覆盖后台任务、增量、落盘与重连）：

```sh
TMPDIR=/tmp npm test -- tests/integration/transport/websocket/terminal-notifications.test.ts
```

### 4.13 气泡模型与 effort

已有 Claude 会话的 Composer 手动选择通过 `session.configure` 立即入队；空闲时马上应用，
生成中等待当前轮次结束。配置与聊天输入共用串行队列，但配置不创建 run、不发送用户消息，
通常不调用模型；缩小窗口且已用上下文超过目标时先执行原生 `/compact`。
新会话尚无 sessionId 时保留本地选择，首次发送时初始化原生进程。
模型变化时重新生成启动环境和会话 settings，重启同一 pane 并恢复同一会话。
effort 单独变化仍提交原生 `/effort <level>`；映射未变但原生当前模型偏离时，
用 `/model <id>` 恢复选择。只自动确认这两个命令的明确确认对话框。
statusLine 写入当前 instanceId 的 model / effort 后，
回传带 requestId 的 `session.config` 确认。超时或不支持的值返回同 requestId 的错误。
发送聊天前仍核对实际配置，避免用旧模型执行消息。

```text
Composer 手动选择 -> session.configure -> 空闲 / 等当前轮次完成
                    +-> model / 环境变化 -> 保存映射 -> 原 pane respawn --resume
                    |                                  -> 新实例 ready + statusLine -> 确认
                    +-> effort -> /effort -> statusLine -> session.config(requestId)
原生 /model -> caveat + command + stdout -> modelChange -> Web UI 卡片
原生 /effort -> caveat + command + stdout -> effortChange -> Web UI 卡片
```

原生终端的家族选项使用默认模型别名，不读取产品的 profile 模型目录；四个别名均映射到
Composer 选择的实际模型，终端仍支持手动 `/model <完整ID>`。后者遵循原生行为，
修改当前主模型及用户 `model`，本次 Composer 设置的四个别名保持映射；再次通过 Composer
选择实际模型时统一重映射。
CLI 启动时固定 `--settings` 的内容，运行中只改文件或执行 `/model` 都不能刷新其中的映射。
因此切换模型、服务地址、凭证、图片模型、建议设置或上下文窗口时，
在轮次空闲且没有后台任务后重启同一 pane，resume 同一转录。查看者连接保留。
窗口选择独立于模型名，默认 200000；1000000 为 Claude 模型追加 `[1m]`。
200K 设置 `CLAUDE_CODE_DISABLE_1M_CONTEXT=1`，1M 设置为 `0`；两档均显式设置
`CLAUDE_CODE_MAX_CONTEXT_TOKENS` 和 `CLAUDE_CODE_AUTO_COMPACT_WINDOW`，覆盖继承的环境值。
这是必要的，因为部分 Claude 模型默认拥有 1M，仅删除模型后缀不能限制为 200K。
重启后等待新实例 ready 与 statusLine 的实际窗口确认，再返回 requestId；失败恢复先前配置。
会话元数据保存已确认窗口，重连快照恢复；不修改全局 profile 的默认模型。
`terminal-model.test.ts` 用真实 CLI 和本地模拟端点覆盖四种显式子代理别名的实际请求、
切换后的重映射、选择后立即保存用户配置、项目配置保留以及同一会话 / 查看者连接的恢复。

```text
Composer 200K / 1M -> contextWindow -> 验证 200000 / 1000000
  Claude -> [1m] + 显式窗口环境 -> 必要时 /compact -> 原 pane respawn --resume -> statusLine 确认
  Pi     -> 空闲 Host 结构化 configure -> 必要时 compact -> registry.refresh + setModel
           -> session.config(requestId) -> 保存会话选择 / 恢复上下文环
```

statusLine 同时回传 model / effort / cwd / context，`session.config` 和重连快照更新气泡选择器、
工作目录及上下文环。配置请求未确认时保留最后一次手动选择，避免较早的回包覆盖它；
收到对应确认才采用原生实际模型名。失败时显示错误并恢复最后已知原生选择。
上下文频繁刷新不触发配置命令；模型元数据按原生确认结果保存。

转录中的 `/model` 和 `/effort` 命令通过原生 `isMeta` caveat、promptId 和 parentUuid 链识别，
命令与 stdout 合并为同 UUID 的 modelChange / effortChange 卡片；未收到结果时显示切换中，
成功后展示原生确认的模型名或思考强度（含 auto）。不使用命令参数推断成功，查询、失败、
取消、策略限幅或环境覆盖的输出保留为可读文本。用户粘贴的 XML 不赋予命令标记。
HTTP 历史和 WebSocket 快照都携带此结构，重新打开会话仍显示同一卡片。

选择器的模型与 effort 直接受 `useAgentMessage` 控制，经页面和 Composer 向下传递；
组件不再另存一份选择值。原生 `/model` 与 `/effort` 更新、问答后输入框重新挂载、
profile 目录延迟加载时均保留同一会话状态。原生回传只更新当前选择，不改写 profile 默认模型。

```text
statusLine -> session.config -> useAgentMessage -> ComposerModelSelector (controlled values)
                                      ^                  |
                                      +--- user choice --+
                                      |
                                   run.start
```

### 4.14 AskUserQuestion 镜像

PermissionRequest command hook 接收原生工具审批及 AskUserQuestion。relay 挂起本机 HTTP 请求，
`InteractionCoordinator` 把问题投影为已有问答卡片。气泡回答使用同一请求的 updatedInput
返回原生工具；多选和自定义答案复用既有校验。重复回答幂等，等待最多 600 秒。

```text
Claude AskUserQuestion -> PermissionRequest -> coordinator -> 气泡问答卡片
          |                                      ^               |
          | 原生 TUI 回答                         +---- 答案 ------+
          v                                      |
取消等待的 hook / HTTP ----> 收起卡片，审计暂存取消  allow(updatedInput) -> Claude 继续
native tool_result ------> 关联原请求、去重 ------> 两侧历史 + 结构化审计
```

浏览器断开不会取消原生问答；重新订阅从 session.snapshot 恢复待答卡片。在 TUI 回答时，
Claude 取消等待中的 hook；HTTP 关闭只撤销等待，不立即按用户取消记账。
最终答案以原生 PostToolUse / tool_result 为准，关联原 requestId、toolUseId 后只记录一次。
停止、终端退出和 /clear 撤销挂起请求，不遗留无法提交的卡片。

普通工具审批只返回 allow / deny，不允许气泡修改原生工具输入。子代理的权限与问答使用
同一通道。`Elicitation` 的 string / number / integer / boolean 表单复用既有问答 UI，
枚举与可选字段提供选项；提交时按 MCP JSON Schema 验证，错误保留请求以便修改后重试。
URL 认证或复杂表单通过 `terminal.focus` 打开同一终端，由原生界面处理。
`ElicitationResult` 补充原生表单最终 action / content，转换为同一问答审计。
普通工具执行失败不等于用户拒绝：PostToolUseFailure 仍确认审批为 allow；手动拒绝从
转录的原生拒绝 metadata 确认，并结束没有 Stop hook 的中断轮次。

### 4.15 /clear 重绑定

SessionEnd(reason=clear/resume/fork) 不作为终端退出；SessionStart(source=clear/resume/fork) 带来新的原生
sessionId。稳定 terminalId 的 hook 地址不包含旧 sessionId；服务端更新 bindings 后
继续复用 socket 与启动文件，旧转录保留。并发的 HTTP 回调与状态轮询共享重绑定操作。

```text
旧 session A -- /clear --> 原生 session B（同一 pane）
terminalId -- bindings --> B
stream A -- session.rebound(B) --> 气泡连接订阅 B / 清空旧投影
viewer A -- rebound(B) --------> 更新地址，保留 xterm、连接和当前视图
```

当前 /clear 请求结束，其余排队请求转移到 B。终端内直接 clear 会中止 A 的活动轮次。
两个 WebSocket 都切换到 B 的历史观察器；前端重置旧游标、问题和上下文状态，后续发送、
重连与终端重新打开使用 B。用户主动打开 A 的历史时仍能单独 resume A。

回归在隔离目录中启动真实 Claude / tmux 与本地模拟模型，检查中间增量、重连去重、模型 /
effort / profile、气泡及 TUI 回答、连续双向 /clear；不使用真实模型服务：

```sh
TMPDIR=/tmp npm test -- --run tests/integration/transport/websocket/terminal-chat.test.ts tests/integration/transport/websocket/terminal-streaming.test.ts tests/integration/transport/websocket/terminal-model.test.ts tests/integration/transport/websocket/terminal-interactions.test.ts tests/integration/transport/websocket/terminal-clear.test.ts
```

### 4.16 产品工具与配置注入

`ClaudeProvider.terminalLaunch` 将现有 `productTools` 编译为私有 stdio MCP 配置，
通过 `--mcp-config product-mcp.json` 加入原生 CLI。`visualize`、`canvas`、
`image_gen`、`image_read`、`image_edit` 复用现有实现；没有另开 SDK 对话。
Agent dashboard 通过 `--plugin-dir` 加载随源码分发的 Skill，开关只改变 `enabledPluginIds`，
不改写系统提示、不切换产品 MCP 工具。变更等待当前回答结束后重建并 resume CLI；
查看者连接保持挂载。`render_ui` 已删除，不迁移旧工具历史。
模型输出同消息 Markdown 引用与 Express 代码块；前端经普通 HTTP 编译后绘制。
按钮动作沿现有用户消息通道回传，不新增 MCP callback 服务。

```text
Dashboard Switch -> enabledPluginIds -> --plugin-dir -> Skill + 示例
                                            |
                     Markdown 引用 + 同消息源码 -> HTTP 编译 -> 内联看板
```

```text
UI 模型 / effort / 图片模型 / 建议设置 -> buildRunSpec -> ClaudeProvider.terminalLaunch
UI MCP / skills / memory / subagents -> 原生文件 -------> CLI 自身加载
                                               |
     argv (--model, --effort, --settings, --mcp-config) + pane env
                                               |
                                          tmux -> Claude
                                               |
                             stdio MCP agentWorkshop -> 现有 productTools
                                               |
                           原生 tool_result -> replay -> JSX / 图片 / Canvas 卡片
```

settings、run spec、产品工具 profile 文件均以 0600 写入 scratchDir，凭证不放在 argv。
MCP 配置只引用私有文件路径；stdio 服务的 cwd / session 每次调用从当前 lifecycle state
读取，跟随 /clear、/resume、/fork、/cd，而非固定为进程启动时的值。图片模型设置在
profile 变化后随原生进程重启加载。CLI 取消 MCP 调用或关闭进程时，工具 AbortSignal 同步取消。

TUI 中 JSX 只显示工具结果文本；切到气泡后，相同转录的 MCP 别名由既有 JSX sandbox 渲染。
实时 PostToolUse 和历史回放共用输出归一化，避免把 MCP 的 content 包装对象当成 JSX。

### 4.17 事件、上下文和用量

```text
Pre/PostToolUse / Failure / ElicitationResult / SubagentStart/Stop / Pre/PostCompact
                     -> instanceId 隔离的事件日志 -> SessionStream + RunLedger
statusLine           -> session.config / context  -> 气泡选择器与上下文环
完成 / 失败 / 中断 -> 主转录 + 已归属子代理 -> API message.id 去重差值
                  -> 同实例 statusLine 费用差值 -> run.finished -> SQLite
```

`PreToolUse` 维护 runningToolIds，快照恢复后“等待工具结束再插入”仍有依据。
子代理工具按父工具转录归属展示，不把单独 agent_id 当成父工具地址。Stop 的 background_tasks
刷新任务成员状态，旧转录重读不会把较新的 unknown 状态恢复成 running。进程运行 / 空闲状态
同时接入 running / warm 列表和历史接口的 liveRunId。

context 使用最新请求的 input + cache_read + cache_creation，排除输出与累计 token。
每轮账本按 API message.id 合并分块的 usage，再计算本轮增量和 byModel；忽略 synthetic
消息。UserPromptSubmit 在 API 调用前采集费用基线；Stop hook 先返回，等最终 statusLine
刷新后计算同一实例的费用 / API 时长差值，最多等待 2 秒。拿不到新状态时费用保持未知，
不能把旧状态的差值 0 当成免费调用。转录同步失败也会结清气泡为失败，避免永远 running。
气泡停止、TUI Escape / Ctrl+C 和原生手动拒绝工具也走同一结算，保留 aborted 状态。
中断后 statusLine 可能不再刷新：已在本轮上报的正数费用 / API 时长差值仍计入，未知部分不估算。
中断的同步错误显式上报，同时保留 aborted；下一轮基线排除已结算的 token 与费用。

### 4.18 资源、原生附件与命令

```text
资源文件保存 -> invalidateResources -> 标记原生会话待刷新
                    |
     无活动轮次 / 后台任务 + 空输入框 -> 同一 pane respawn --resume
                    |
                下一条消息使用新资源

TUI 粘贴图片 -> 原生 base64 image -> 按内容哈希的 0600 附件文件 -> 气泡缩略图
WebUI 拖入且模型支持图片 -> 上传后的绝对路径单独 bracketed paste -> REPL 收成 [Image #N]
模型不支持图片 -> 与普通文件相同，只粘贴 AgentAttachments 清单
气泡对账与 UserPromptSubmit 确认都先去掉 [Image #N]，再和已提交文本比较
/context -> 原生本地命令输出 -> 完成气泡请求
/compact -> Pre/PostCompact -> 压缩状态；原生拒绝 -> 明确失败
```

原生输入框有草稿或对话框时不自动刷新；灰色输入建议不阻止资源刷新。启动与资源重启共享按会话的进行中任务，刷新期间
发送气泡不会误报“旧终端缺少桥接”，也不会启动两个进程。气泡接管非空输入时使用原生
stash，保留整份多行草稿，避免 Ctrl+A/K 只删除最后一行而拼接错消息。
[原生快捷键说明](https://code.claude.com/docs/en/interactive-mode#general-controls)定义了 Ctrl+S 的暂存语义。

原生图片从转录提取成可重复生成的附件投影，只支持内嵌 base64 图片，不自动下载 URL。
图片独立成条时也保留用户气泡。资源刷新不关闭仍运行的后台任务；卡片的“终端管理”
打开同一会话 `/tasks`，由用户在原生列表中选择并停止任务。

#### 会话压缩状态与边界

`/compact` 提交后等待服务端执行时显示 `queued`；收到 `run.started` 或
`session.compacting` 后进入 `compacting`。`session.compacted`、`session.compaction_failed` 和
`session.compaction_cancelled` 分别结清为 `compacted`、`failed` 和 `cancelled`，
摘要是可选字段，缺少摘要不阻止完成。自动压缩的失败或取消只结束该次压缩，原轮次仍可
继续回复；手动命令的轮次失败或中断也会结清尚未完成的 marker。

`SessionCompaction` 为每次压缩保留独立消息身份和发生位置。自动压缩在当时最后一条
可见消息后建立 marker，后续回复位于 marker 下方；不会回写之前的 `/compact`。
事件携带 `compactMessage` 与可选 `compactAfterMessageId`，快照保存同一状态。
原生历史落盘前保留实时边界；原生消息到达后认领其身份并保留 `renderId`，已完成状态
不会被较旧历史覆盖为等待或压缩中。没有原生压缩记录的失败尝试不能认领后续成功记录。

Claude 的普通 `/compact` 文本与原生 command envelope 按命令及参数匹配，避免产生
两个 marker。历史保留 `compact_boundary` 和 continuation summary；摘要出现在命令
之前或之后都归属当前压缩，普通用户消息或可见回复会终止这段关联。
Runner 重新接管 Claude 终端时，已完成的压缩位置由原生转录决定。首次读取事件日志
（游标 `-1`）分批还原当前实例各会话中尚未完成的工具、子代理及压缩，并保留最新的
后台任务快照。恢复正在响应的会话时，先建立轮次再交付这些事件。后续从最后一条完整
记录末尾继续读取，不能把历史的 PreCompact / PostCompact 再追加到最终回答后。

```text
native transcript -> original compact boundaries ---------> thread
adopt hooks (-1)  -> pending starts + latest task snapshot -> current run
next poll         -> events after the recovered cursor ---> live updates
```

MessageDisplay 投影先使用包含实时压缩边界的历史，跨边界消费已落盘的文本前缀，
新增文本只进入边界后的回复片段；该片段有独立的消息和渲染身份。实时增量先于
磁盘快照到达时，边界前的片段先标记为完成，但当前 run 继续。每次发布当前 run 的
原生快照时，后续工具事件都以最后一个流式助手片段为目标，避免写回压缩前的消息。

```text
manual /compact -> queued -> compacting -> compacted / failed / cancelled
automatic       -> latest visible message -> compact marker -> continued answer

live event -> SessionCompaction -> marker identity + position -> snapshot
native history -----------------> reconcile marker ----------> text projection
                                  preserve terminal state       |
                                                  before answer | marker | after answer
```

`session-compaction.test.ts`、`session-compaction-review.test.ts` 与
`terminal-text-projection.test.ts` 覆盖状态结清、连续压缩、历史延迟、原生 ID 替换及
压缩后的续答；`fold-thread.test.ts` 与 Claude transcript/replay 单测覆盖历史边界和摘要归属。

真实 CLI 集成回归增加 `terminal-capabilities.test.ts`、`terminal-elicitation.test.ts`、
`terminal-resources.test.ts`、`terminal-interruption-usage.test.ts`、`terminal-permission-audit.test.ts`：
本地模拟模型验证产品 MCP / JSX、typed 表单、中断结算 / 下一轮去重、TUI 审批审计、用量 / 工具账本、
草稿保护、MCP 资源刷新、/context 本地完成，以及空会话 /compact 拒绝与短对话 /compact 成功。
项目 MCP 回归不预写批准配置，直接验证首次启动和资源刷新均自动启用服务。
压缩回归逐轮校验 compacting、compacted（含摘要）、completed 的顺序，避免前一轮事件掩盖失败。
构建后验证生产 stdio 入口：

```sh
node --import tsx tests/fixtures/terminal/native-product-probe.ts dist/provider/claude/tools/native-product-server.js
```

### 4.19 原生输入建议

终端启动 / 认领后及空闲轮询时读取 provider 的 composer 状态（间隔 1 秒）。建议变化才发布
`suggestion.prompts`，清除时发送空数组；真实草稿、对话框、新轮次和进程退出会清除旧建议。
`SessionStream` 将建议保存在 `session.snapshot.prompts` 中，重连无需再生成建议；
会话重绑定清除旧流状态。读取完成后复核会话、实例和活动轮次，丢弃跨状态变化的结果。
输入检测和资源刷新共用同一 composer 解析器，harness 不识别 Claude 的字符布局。

```text
tmux styled capture -> Claude composer { text, suggestion }
                         |                    |
                    stash / paste       idle poll (1s)
                                              |
                          suggestion.prompts + snapshot.prompts
                                              |
                          ChatComposer gray hint -> accept -> draft -> send
```

WebUI 只在当前会话已连接、空闲且输入框为空时显示建议，遵循“输入建议”偏好。
输入或 Esc 会隐藏当前建议，重复快照不使它重新出现；新的建议或新轮次可再次显示。
具体布局与键盘行为见前端规范的“Composer 原生输入建议”。

## 5. 已知限制

- 下列 Claude CLI 信号限制不适用于 Pi；Pi 使用公开 SDK 的结构化事件，见 [Pi 原生共享会话](pi-native-session.md)。
- MessageDisplay 按原生行 / 片段推送，不提供严格逐 token、thinking 或工具参数增量。
- 原生输入建议从当前 TUI 画面读取；CLI 没有向这个交互式桥接提供 SDK 的结构化建议事件。
  UI 镜像当前可见建议，不额外请求模型；原生没有生成建议时不补造内容。
- statusLine 仅给出上下文总占用和窗口上限；分类计数未知时保留 null，不伪造为 0。
- 后台任务的直接键盘取消不一定写入转录。任务卡片进入原生管理后标为 unknown，
  只有后续原生通知才确认为完成 / 取消；不能可靠绑定单个任务的自动停止。
- 用量是转录可见的轮次统计，不等同供应商账单：未进入转录的辅助请求、主轮次结束后继续
  产生的后台用量，以及中断时尚未落盘的 usage，无法完整归属。工具内部的图片服务费用
  也不计入 Claude statusLine。工具的最终结果可镜像，图片理解的内部进度没有独立气泡增量。
- `CLAUDE_DISALLOWED_TOOLS` 中的 `RefreshMcpTools` 在交互模式会打印一条
  "matches no known tool" 提示，与 SDK 模式传入的清单一致，仅为噪音。
- 模型 profile 同时设置 `ANTHROPIC_API_KEY` 与 `ANTHROPIC_AUTH_TOKEN`，TUI 会显示
  一条"both set"提示；行为与 SDK 模式一致。
- 终端 WebSocket 与 `/ws/session` 一样没有额外鉴权层（单用户前提）。
