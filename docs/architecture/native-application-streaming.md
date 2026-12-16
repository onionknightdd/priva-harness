# 桌面应用串流

2026-12-16 · [会话详情与应用窗口](../front-end-desgin.md#会话详情) · [3D 工程](creativity-3d.md) · [部署](../development/debian-minikube.md#desktop-app-worker)

## 常驻插件与应用选择

```text
Claude / Pi --> application_control_open --+--> Mousepad / Chrome ---+
                                         +--> Project binding -----+--> DesktopAppService
3D workbench / creativity_3d_open_preview ---> Blender / FreeCAD ---+           |
Agent ------> application_control_observe / act -------------------+           v
                                                                           worker.sock
Session sidebar <--- provider + active session IDs <--- /events
Session details
  +-- Computer (read only) -- click --> Workspace / Computer ----+--> shared Xfce :99
  |       +-- preview 512x288 or mirror of connected desktop ---+
  +-- App (read only) ------- click --> Workspace / Apps --------+--> private Xvfb :100
          +-- preview 512x320 or mirror of watch/input ---------+
```

[Application Control](../../services/agent-runner/ts/src/resources/plugins/application-control) 在 `plugin.json` 声明 `activation: "always"`。Claude SDK、Claude 原生终端与 Pi 在解析会话插件时自动加载技能和 MCP。可选列表和持久化的 `enabledPluginIds` 都排除常驻插件。加载插件不会启动应用。

[工具](../../services/agent-runner/ts/src/core/plugin/application-control-tools.ts)通过本机 `POST /api/sandbox/application-control/call` 调用 Runner。宿主通过 `PRIVA_PLUGIN_SESSION` 注入 provider、sessionId、cwd。工具参数无法指定其他会话、可执行文件、命令行、输入通道或强制丢弃。

| 工具 | 用途 |
| --- | --- |
| `application_control_list` | 读取 Worker [注册表](../../services/desktop-app-worker/src/apps.py)中已安装应用的 ID、用途、扩展名与类型。Agent 按用户要求和文件类型选择 |
| `application_control_open` | 指定 app，可附工作目录相对路径 file 和模型单位 unit。启动或复用匹配的应用。已有不匹配窗口时返回 BUSY |
| `application_control_status` | `active` 是本会话的单应用窗口及控制权，无窗口为 `null`。`computerActive` 表示本会话的本机 Computer Use 是否仍活跃。两者可以同时存在 |
| `application_control_observe` | 指定 id，返回当前窗口或弹窗的可访问性树 ax、窗口尺寸、控制方与 epoch。用户接管后仍可观察。传入 `screenshot: true` 时附带 JPEG |
| `application_control_act` | 指定 id、expectedEpoch 和 1 到 12 个 actions。成功时返回更新后的窗口状态，支持 `screenshot: true`。本轮取得控制权后必须先观察一次 |
| `application_control_close` | 指定 id。禁止越过用户的输入租约、未完成的检查点、未写回的文件或应用保存对话框 |

- [普通文件](../../services/agent-runner/ts/src/harness/desktop-app/file-binding.ts)使用经校验的私有副本。Mousepad 接受注册的常见文本扩展名，限 16 MiB，拒绝隐藏路径、链接和含 NUL 的文件。先在编辑器内按 Ctrl+S，再在应用窗口点「写回工作区」。Runner 核对原文件摘要后，用同目录的临时文件原子替换原文件。若原文件已改变，写回失败，副本仍保留在窗口中。不带 file 启动的是临时窗口。退出仅保留已写回的内容。
- 串流浏览器使用 `application_control_open({"app":"chrome"})`。Google Chrome 使用单独的临时 HOME 和浏览器配置，不接受工作区文件与启动参数。首次观察后，把 Ctrl+L、输入 HTTP 或 HTTPS 地址和回车放在同一次 act 中。同一会话再次打开会复用当前窗口，接管与交还不清除登录状态。关闭后删除 Cookie、缓存和下载文件。需要已有桌面标签或登录状态时，使用 Computer Use 操作桌面的 Chromium。
- [工程适配器](../../services/agent-runner/ts/src/harness/creativity-3d/desktop-binding.ts)负责模型来源、版本、草稿与校验。通用插件打开模型时先导入一个新工程，不覆盖原始文件。未提供模型时使用 Studio 或 CAD 起始工程。编辑已有工程优先用 `creativity_3d_open_preview` 指定 desktop 和来源。手动点击 3D 原生入口会切到「应用」，复用相同来源的 Live 进程。交还时按需生成草稿，保存版本时先验证再发布。
- [会话详情](../../agent-ui/src/features/agent-message/components/session-details.tsx)在 Git 信息下方分别显示「电脑」与「应用」预览。点击预览切换到对应的 Workspace 标签。单应用默认只读，用户显式接管后才允许输入。摘要画面始终只读。应用标题栏的「×」直接请求正常关闭（`DELETE /sessions/:id`，`discard: false`），不申请输入权限，也不切到工作区。若正常退出受阻，预览保留并提示用户进入工作区处理。仅摘要可见时请求服务端缩小的画面，同一目标的工作区已连接时直接复用该解码画面。[画面镜像](../../agent-ui/src/features/desktop-app/stream-surface.ts)在支持的浏览器按画面更新复制，每秒最多 10 帧。离开视口或隐藏页面时停止复制。可见的单应用预览意外断流时，按 1、2、4 秒间隔最多重试三次，隐藏或切到 Workspace 时取消。重试只申请只读画面。
- [Computer Use 观察器](../../services/agent-runner/ts/src/harness/desktop-app/computer-activity.ts)在本机 `cua_repl` 的 `js` 或 `js_reset` 调用开始时记录活动，包括浏览器操作、环境查询和原生应用操作。只匹配实时工具名，参数更新和历史回放不会重复激活。共享电脑只标记最近一次激活的会话。通用 `node_repl` 和登记的远程电脑不触发本机活动。仅配置[电脑只读端口](../development/debian-minikube.md#电脑接口与配置)时才发布电脑预览。
- 扩展应用时，在 Worker 镜像安装程序，在注册表添加用途、允许的扩展名和固定启动参数。只有需要业务保存语义的应用才引入专门的适配器。普通应用没有 3D 引擎请求文件或主线程桥接依赖。

## 复用当前窗口

```text
ComputerActivity.scope ---+                                    +--> Claude / Pi hook
                          +--> status (provider + sessionId) --+
DesktopAppService.active -+                                    +--> application_control_status
```

两个技能和 MCP 工具共用同一份会话状态。Agent 优先使用最近的上下文，仅在信息缺失或不明确时查询 `application_control_status`。读取状态不会激活桌面、启动应用或延长观看时间。仅勾选插件或打开电脑标签不会激活桌面偏好。

| 当前请求 | Agent 选择 |
| --- | --- |
| 当前串流能够完成，包括菜单、文件选择器或网页导航 | 即使桌面也活跃，仍在原应用实例内继续 |
| 本机桌面仍活跃，用户要打开浏览器等普通 GUI 任务 | 复用 Computer Use，可使用桌面 Chromium |
| 用户点名打开 Chrome | 复用或启动独立的 Google Chrome 串流，使用临时配置 |
| 明确需要独立窗口、已有 3D 工程的原生预览 | 使用单应用串流或对应插件的专用入口 |
| 既有桌面窗口、登录态、系统设置或跨应用操作 | 使用 Computer Use |

这些规则指导 Agent 选择工具，Runner 不根据桌面活动拦截开窗。目标不明确时先确认。用户接管、应用忙碌或调用失败时不得另开副本绕过限制。

## 画面和操作分开

```text
Application Control --> Runner (scope, id, epoch, lease)
      ^                    |
      |                    v
      +-- ax [+ JPEG] <-- worker.sock --> private CUA REPL --> Xvfb :100
                                          |                      ^
                                          +-- app.getAXState()   |
Workspace ---------> preview / watch / exclusive input -----------+
Computer Use ------> desktop CUA REPL -------------------> Xfce :99
```

Worker 和 Computer Use 使用同一套 Linux CUA 运行时。Worker 首次观察时为当前串流启动[独立的 REPL](../../services/desktop-app-worker/src/cua.py)，使用私有显示器的 Xauthority、D-Bus 和单独的临时目录。它通过 `cua.getApp` 绑定前台窗口，在同一实例中保留最近一次观察的控件索引。Agent 只能提交[限定的动作](../../services/agent-runner/ts/src/core/contract/desktop-app.ts)。Worker 选择窗口和 API，参数一律作为 JSON 数据传入。该路径不会激活电脑卡片。

- 首次调用 `observe` 后，根据 `ax` 中的编号执行 `click`、`type` 或 `scroll`。同一批次只提交能预先确定的步骤。Worker 逐步检查取消状态和活动窗口，批次结束时读回最新状态。下一步直接使用返回的编号和 epoch。超过 30,000 个字符的控件树保留首尾并提示截断。遇到新弹窗、异步页面加载或执行错误时重新判断。
- 画布、图标和缺少可访问性信息的区域可以按需取图。Worker 拿到 JPEG 后立即删除 Sky 在独立临时目录中留下的副本。坐标相对 CUA 观察到的窗口，弹窗尺寸可能小于整个串流。普通拖拽使用 `app.drag`。移动指针、CAD 中键、右键及组合键拖拽由同一私有显示器内的 xdotool 执行。
- 每次接管或交还都会使之前的 epoch 失效。批次失败或交还后先重新观察，禁止自动重放。下面的示例把选择全部、替换文字和保存放在一次调用中。

```json
{"id":"01134125-618d-4769-a745-40234e21107d","expectedEpoch":3,"actions":[{"type":"key","key":"a","modifiers":["ctrl"]},{"type":"type","text":"示例"},{"type":"key","key":"s","modifiers":["ctrl"]}]}
```

用户看到 Mousepad、Google Chrome、Blender 或 FreeCAD 及其菜单、偏好设置和文件对话框。每次原生会话创建独占的 1280 × 800 Xvfb、Xauthority、D-Bus 会话和 xfwm4，无桌面面板或文件管理器。只启动目标应用并最大化。采集整个私有显示器可以保留多个原生子窗口，避免裁切普通桌面或遗漏新的顶层窗口。多台应用同时平铺和广域网视频编码留待实测有需求后评估。

3D 对象查询、修改和保存能力由引擎桥接提供。Agent 发送受约束的业务操作，Blender 通过 `bpy.app.timers` 在主线程消费请求，FreeCAD 在 GUI 模式下通过 Qt 定时器执行。浏览器画面与用户键鼠走 RFB，Agent 的 GUI 操作走 Worker。浏览器不需要处理生成模型的 Python。精确几何来自原生引擎。

## 连接与接管

```text
browser                      Runner                           worker
   | POST /browser             |                                 |
   | signed cookie + tab       |                                 |
   | WS /events + scope ------>| snapshot + lifecycle events     |
   | POST /sessions (3D) ----->| check version + source -------->| open or reuse
   | POST /:id/claim --------->| bind browser to current app     |
   | POST /attachments ------->| issue preview or watch ticket   |
   | upgrade /stream =========>| consume + relay ===============>| preview or watch
   | POST /control (take) ---->| validate browser + epoch        |
   |                           | abort active GUI job ---------->| stop CUA group, release input
   |                           | <-------------------------------| cleanup done
   |                           | revoke watch, epoch++, lease    |
   | POST /attachments ------->| issue new input ticket          |
   | upgrade /stream =========>| consume + relay ===============>| input
   | renew every 10 s -------->| extend by 30 s                  |
   | release / save / lost --->| stop input + invalidate ticket  |
   |                           | release keys, checkpoint ------>| app main thread
   |                           | verify source, persist draft    |
   | attach as viewer <--------| or publish requested version    |
```

[HTTP 路由](../../services/agent-runner/ts/src/transport/http/route/native-applications.ts)挂在 `/api/sandbox/native-applications` 下。会话请求携带 `X-Priva-Tab` UUID，浏览器凭证为路径限定的 HttpOnly、SameSite=Strict 签名 Cookie。HTTPS Origin 使用 Secure。原生控制和升级检查 Origin 与允许列表，禁止查询参数并关闭 HTTP 缓存。需要保留 HTTP Origin、Cookie 和 WebSocket 子协议，日志不要记录这些凭证。

| 方法 | 资源 | 约束 |
| --- | --- | --- |
| POST | `/browser` | 为同源浏览器建立短期运行实例内可验证的身份。服务重启后签名失效 |
| WebSocket | `/events` | 首帧提供 provider 和可选的 sessionId。`streams` 只含该 provider 下活动的 application、computer 会话 ID，`app` 仅在当前会话匹配时包含窗口信息。无输入票据 |
| POST | `/sessions/:id/claim` | 把活跃应用绑定到当前会话的浏览器和标签。另一个标签正在观看或接管时拒绝 |
| POST | `/sessions` | 3D 手动入口核对工程、版本、草稿、来源与引擎，调用共用会话服务 |
| GET | `/sessions/:id` | 同一浏览器和标签获取最新状态 |
| POST | `/sessions/:id/attachments` | 提交 expectedEpoch 和 mode。服务器核对 preview、watch 或 input 是否匹配当前租约，签发 15 秒单次票据 |
| WebSocket | `/sessions/:id/stream` | `Sec-WebSocket-Protocol` 携带票据，升级前消费，重新连接必须换票 |
| POST | `/sessions/:id/control` | take、renew、release。每次使用新的 requestId 与当前 expectedEpoch |
| POST | `/sessions/:id/checkpoints` | 工程交还生成草稿，publish 为 true 时验证并保存版本或写回文件 |
| DELETE | `/sessions/:id` | 正常退出有修改时先创建检查点。显式确认放弃才使用 discard |

[原生会话服务](../../services/agent-runner/ts/src/harness/desktop-app/desktop-app-service.ts)与图形写操作共用串行入口，切换所有者先停旧连接并递增 epoch。一个 Runner 只允许一个原生进程会话和一路浏览器画面。三个 x11vnc 端点分别提供 `preview`（512 × 320，只读）、`watch`（1280 × 800，只读）与 `input`（1280 × 800，允许键盘、鼠标与按钮）。三路均使用私有 Unix socket，关闭 IPv4、IPv6 监听、远程控制指令和选区同步。

同一时刻只接受一个 GUI 批次，并发输入直接拒绝。有效的用户接管可以中断这次操作，旧请求收到 `CONTROL_HELD`。已送到应用的部分输入无法撤销。Worker 处理提前到达的取消请求。若批次正在运行，Worker 终止 REPL 和 Sky 进程组，放弃后续动作并释放按键，保留应用进程和文档。接管期间禁止 Agent 输入、关闭应用和覆盖 3D 工作副本。用户仍然可以通过只读摘要进入 Workspace。已开始的引擎重算、检查点和发布保留原子操作约束，忙碌时返回 `BUSY`。

[会话提示](../../services/agent-runner/ts/src/provider/application-control/application-control-client.ts)同时读取桌面活动和单应用控制状态，不截图、不计观看、不发起新对话。Claude SDK 和原生终端通过隐藏的 `application_control_context` 在 `UserPromptSubmit` 和 `PostToolBatch` 注入上下文。工具批次结束时仅在桌面活动、应用实例或控制状态变化时更新。Pi 在 `context` hook 中向下一次模型调用附加临时状态。用户接管时提示优先要求停止输入、保留当前窗口，交还后重新观察。权限检查由 Runner 独立执行，hook 延迟或失败不会恢复输入。

[共用转发器](../../services/agent-runner/ts/src/transport/websocket/desktop-stream.ts)使用双向流和背压，单次输入上限 8 MiB，连接超时 10 秒，心跳 30 秒，关闭超时 2 秒。[浏览器表面](../../agent-ui/src/features/workspace/rfb-surface.ts)配置本地等比缩放、固定远端尺寸和点击聚焦。[工作台控制条](../../agent-ui/src/features/desktop-app/application-view.tsx)管理接管、释放焦点、软键盘、中键、重连和返回预览。普通 Computer 模块保留原有连接目标与重试行为。

## 交还、断流与恢复

```text
CPU render / native writes -> exclusive queue -> publish

status / ticket -> pending handoff, detach or stop?
                          |               |
                         yes              no
                          v               |
                    await transition      |
                          +-------+-------+
                                  v
                     read current session state
```

状态和票据请求等待正在交还、断开或停止的会话完成状态切换。稳定会话上的查询与发票可以在 CPU 渲染期间完成。票据仍绑定当前浏览器、会话、模式与 epoch，接管、保存和释放仍串行执行。

```text
               open ----> watch -------- take --------> human
                            ^                              |
                            |                   release, loss or expiry
                            |                              |
                   verified checkpoint <---- revoke + reset keys
                            |                              |
                    idle -> close               failure -> retry or discard
```

- 用户持有输入租约时，AI 可以查询已保存的数据，不能覆盖工作副本。由浏览器每 10 秒续租，租约最长 30 秒。切出应用释放本地按键，工作台隐藏或掉线关闭转发。输入失联时服务立即撤销连接，随后释放远端修饰键与鼠标按键，并尝试生成检查点。重新连接从只读开始。
- [工作容器](../../services/desktop-app-worker/src/worker.py)给普通操作 60 秒，渲染 180 秒。超时或取消会清理对应任务。若原生对话框阻塞或检查点失败，检查错误提示，处理窗口后重试。未完成检查点时不能切换到其他工程写入。明确放弃才丢弃内存中的改动。
- 只要摘要或 Workspace 有人在看，即使没有键鼠操作也不会超时。最后一条画面连接断开后才开始计时。重新观看取消计时，从未有观众的串流从启动时计时。仅订阅侧栏、读取状态、申请票据、健康检查与心跳不算观看。新启动或复用窗口会刷新时间。
- 电脑连续 10 分钟无人观看后移除预览和会话指示，保留共享桌面和窗口。单应用由 Runner 每 5 秒检查一次，无人观看满 10 分钟尝试正常退出。未写回的副本、保存对话框和检查点失败会阻止自动退出，保留窗口供用户处理。Worker 对丢失 Runner 的原生会话设 10 分钟空闲上限。工作进程异常退出后从磁盘上的版本或已写入的草稿重新打开，无法恢复尚未形成检查点的内容。服务重启需要重新建立浏览器身份，旧票据无效。首版没有跨 Runner 故障转移。
- 一个工作容器只有一个活动原生会话。引擎队列繁忙时新接管请求直接返回 `BUSY`，避免稍后意外接管。计算任务可能延长首次进入、保存或交还所需时间。其他工程的独立文件操作可并行。不要根据本地实验推算公网帧率或响应时间。

## 运行与信任边界

```text
Personal Runner (uid 1000)              Worker (uid 1001)
 workspaces, settings      run/<job>    /tmp/<private work copy>
      read file ----------> input -----> allowed input file
      persist artifact <--- result <---- validated names
               \---------- worker.sock -> fixed handler + subprocess
```

- [WorkerClient](../../services/agent-runner/ts/src/infrastructure/desktop-app/worker-client.ts)通过 `/run/priva-apps/worker.sock` 发送 `/health`、`/run`、`/cancel`。服务用 SO_PEERCRED 检查 UID 1000。每次工作用随机目录、固定输入输出名和受限文件类型。拒绝软链接、多硬链接、非常规文件及超限输入。接收端检查结果结构和文件后再纳入工程。
- [部署清单](../../deploy/agent-runner/minikube.yaml)只向图形容器挂载临时卷。原生进程使用独立 HOME 和最小环境，Blender 禁用自动执行。[应用限制](../../services/desktop-app-worker/src/sandbox.py)使用 Landlock ABI 6 隔离抽象 socket、信号与文件范围，seccomp 限制跨进程操作，Mousepad、Blender 和 FreeCAD 只允许 Unix 套接字。缺少所需内核能力时工作容器启动失败。Pod 共享网络命名空间，生产部署不能宣称容器层完全断网。独立 Docker 探针另加 `--network none`。
- Chrome 直连容器网络。[浏览器策略](../../services/desktop-app-worker/chrome-policy.json)限制网页导航为 HTTP、HTTPS 及初始空白页。容器能访问的内网站点也可访问。Chrome 的子进程需要只读访问 Worker 的 `/proc`，因此部署时应保留独立的 PID 命名空间。当前 Pod 禁止提权和嵌套用户命名空间，与共享桌面的 Chromium 一样以 `--no-sandbox` 启动，依赖容器和 Worker 的文件、进程隔离。仅在受信的个人环境中使用。
- 适用边界为受信个人 Runner。工作区用户及其同 UID 终端具有 Runner 权限。应用本身有 Python 控制台和文件对话框。单应用会话只限定显示范围，服务器端只读只保护相应 RFB 通道。不能用它替代多用户身份认证、租户隔离或恶意文件隔离，切勿把个人 Runner API 直接暴露到公网。

## 验证入口

先看 [PoC 的实测与限制](../../experiments/native-app-streaming/README.md)，再按 [AGENTS.md](../../AGENTS.md)运行 [集成验证](../../services/desktop-app-worker/tests/probe.sh)。测试分别覆盖 Chrome 批量导航、按编号输入和提交表单、跨窗口 Cookie 清理、Mousepad 会话预览、CUA 控件树和按需截图、批次中断、多行中文输入、浏览器接管和拒绝旧操作、私有文件写回、真实引擎创建和重开、同进程 Live、只读握手、单次票据、键鼠接管、掉线、人工写锁、FreeCAD 原生保存和浏览器的结果检查。Claude 本地模型和 Pi 原生扩展分别验证接管提示和工具可见性。控制权过期、阻塞与竞争还由 [Runner 单元测试](../../services/agent-runner/ts/tests/unit/harness/desktop-app)覆盖。保留 [Computer 路由回归](../../services/agent-runner/ts/tests/integration/transport/websocket/computer-route.test.ts)。
