# Priva 的本地视频工作台

2026-12-12 设计与选型记录。已确认每个 Priva 会话独立管理工程。首版用本地素材、内置模板和代码动画，支持人工剪辑与 MP4 导出。下文保留设计目标和验收计划，当前实现、运行限制与复测命令见[本地视频工作台](../architecture/openmotion.md)。

**Priva 管对话、模型和会话。OpenMotion 的本地代码负责编辑视频。** 用户能先让 Agent 起稿，自己拖动片段，接着让 Agent 只改片尾，再从同一个工程导出。用户不需要第二个账号或第二个对话窗口。

## 1. 从哪个版本开始

建议以[本地提交 74a3d1e](https://github.com/nexu-io/openmotion/tree/74a3d1e79d599673bc49e5e93aaa8707f1041804) 为源码基线。11 月 24 日的[云端迁移提交](https://github.com/nexu-io/openmotion/commit/aee63c56ac35fd09976b5763007d85c68f1f1f3f)删除了根目录的 `preview.ts`、`mcp.ts`、`workspace.ts` 和 `phase1.ts`。本次检查的[主分支快照](https://github.com/nexu-io/openmotion/tree/e71c2b6c21e99085bcd6e338b6f3af7a5b37a18c)仍保留 DSH 插件代码。两个版本的 DSH 服务入口和编辑页内容相同，直接从后者拷贝插件会缺少启动文件。

```text
上游 DSH
  DSH 宿主   -> preview.ts -> 本机服务 + Studio
  DSH Agent  -> mcp.ts     -> 同一 MOTION_DATA_DIR

Priva
  会话 + 插件  -> Claude / Pi -> stdio MCP -----+
                                              v
  Workspace   -> 视频标签 -> Studio 入口 -> Runner 会话服务
                                              |
                                      本地 Motion 进程
                                       /      |      \
                                Studio API   工程文件   快照导出
```

[DSH 服务入口](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/integrations/dsh/plugin/src/index.ts#L28-L67)负责发现本地服务、接入 stdio MCP 和注册卡片。[编辑页](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/integrations/dsh/plugin/src/editing.tsx#L9-L26)使用 `embed=1&hostChrome=1`，右栏、全屏、会话和输入框属于宿主。我们可以沿用这个分工。DSH 的 `ctx.slots`、`sidebarRight`、配置安装器和消息 API 均留在上游。

## 2. 用户看到的工作台

```text
桌面
+-----------+---------------------------+--------------------------------------+
| 会话      | Priva 对话                | Workspace 任务 文件 白板 电脑 [视频] |
|           |                           | [工程 v] [新建] [导入] [版本] [导出] |
| 会话 A    | 用户  做一条产品介绍      | +--------+----------------+--------+ |
| 会话 B    | Agent 已生成初稿 [打开]   | | 素材   |    画面预览    | 属性   | |
|           |                           | | 图层   |    播放/定位   | 字幕   | |
|           | 用户  片尾延长两秒        | +--------+----------------+--------+ |
|           |                           | | 时间轴   画面 / 字幕 / 音频      | |
|           | [+] 插件  [x] OpenMotion  | +----------------------------------+ |
|           | [输入消息           发送] | 已保存 v4   导出中 [取消]   [放大]   |
+-----------+---------------------------+--------------------------------------+

窄屏  沿用全宽 Workspace 抽屉
+--------------------------------+
| [回到对话] [工程 v] [导出]     |
|            画面预览            |
|          播放 / 定位           |
|            时间轴              |
| [素材] [属性] [字幕] [版本]    |
| 选中的面板从底部展开           |
+--------------------------------+

未建会话 -> 在对话中开始创作
空工程库 -> 新建空白工程 / 从内置模板创建
加载中   -> 编辑 -> 保存中 -> 已保存
                  -> 版本冲突 -> 保留本地修改，显示差异
导出中   -> 校验 -> 可播放 / 下载    失败 -> 查看原因 / 重试
```

- **启用插件**时，沿用 [Computer Use 的加号菜单](../../agent-ui/src/features/agent-message/components/composer-attach-menu.tsx)。开关只控制当前会话的 Agent 能否调用视频工具。手动进入视频标签、查看旧工程和下载成片独立于开关。勾选后的实际状态跟随服务端确认，在回答过程中调整开关，等本轮结束后生效。
- **打开**沿用[白板实时导航](../../agent-ui/src/features/agent-message/live-whiteboard-navigation.ts)的会话校验和去重。仅当 `openmotion_open_preview` 明确要求前台打开工程，且当前会话实时收到成功的 `tool.completed` 时自动展开。建空工程、连续保存、后台查询、重连补发和历史回放不抢焦点。历史卡片按工程 ID 手动打开，成片按导出任务 ID 播放。
- **继续创作**时，用户选模板可以直接建工程，或将模板和需求填进当前 Composer 草稿，保留已有输入，等用户发送。用户切换工程后，下一次“改这个视频”取当前会话的选中工程。已经开始的操作继续指向原工程。
- **切走前**暂停播放，等待编辑器确认待保存操作已写入。发生冲突时保留编辑现场。只有保存成功才能卸载编辑器，关闭侧栏不取消导出。窄屏编辑能力需要单独验证，不能从上游有嵌入模式推断手机端已适配。

Priva 的菜单、空状态、错误、工具卡和标签使用现有 shadcn/ui、主题、键盘和减弱动画规范。Studio 独立构建，在嵌入入口同步语言和主题，避免把其全局样式带到聊天页。布局实施前按[前端规范](../front-end-desgin.md#layout-approval)确认线框。

## 3. 复用边界

“直接复用”表示保留该实现和配套依赖，在固定版本上调用。带有 OpenMotion 产品行为的入口需要裁剪。该提交根目录的 [LICENSE](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/LICENSE) 是 Apache-2.0。引入时记录提交、修改和许可，单独核对模板、字体、品牌素材及打包依赖的分发条件。

| 能力 | 处理方式 | 源码依据与具体边界 |
|---|---|---|
| 预览、时间轴、图层、属性、字幕、撤销 | 复用编辑内核 | [StudioApp](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/src/App.tsx#L72-L108) 接受 `resolvedProjectId`。[Studio 模块出口](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/src/index.ts#L127-L208)提供时间轴编辑、历史、文件写入和保存等待。保留配套播放器、预览桥和样式。 |
| 顶栏和 Agent 入口 | 改宿主外壳 | 用 [StudioHost](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/src/motion/StudioHost.tsx) 接入项目名、版本、保存和导出。参考 [MotionStudioHost](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/src/motion/MotionStudioHost.tsx) 保留自动保存，移除账号、Agent 启动、模型设置和埋点。素材导入要从 [MediaGatewayProvider](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/src/motion/MediaGatewayContext.tsx#L24-L53) 拆出来保留。 |
| HTML 工程和素材 | 复用文件模型及导入逻辑 | [WorkspaceStore](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/workspace.ts#L82-L117) 支持独立目录和多工程。[素材导入](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/phase1.ts#L695-L744)包含探测、复制、哈希、去重、逐项错误。Priva 先限制文件来源，导入后由人或 Agent 排上时间轴。 |
| 版本、回滚、恢复 | 复用 | [ProjectVersions](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/phase1-versions.ts#L165-L260)校验基准版本，使用事务日志回滚，历史恢复生成新版本。保留 Studio 的 If-Match 和文件变更通知。 |
| 代码动画 | 复用本地工程规范 | [HyperFrames 0.9.7、GSAP 及锁定依赖](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/package.json#L50-L67)与本地版本一起构建。原生宿主会加载 HyperFrames 的[内部构建文件](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/shared/workspace-studio.ts#L25-L34)，升级需单独验收。 |
| 模板 | 复用内容和复制逻辑，替换目录 | 只列 [template-library](https://github.com/nexu-io/openmotion/tree/74a3d1e79d599673bc49e5e93aaa8707f1041804/template-library) 里的产品宣传、数据叙事、流程动画和欢迎片。四份 manifest 共 67 条文件记录，均能在对应目录找到。欢迎片还依赖[额外字体、品牌资源、Three.js](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/template-library.ts#L6-L17)，打包时补齐。保留第三方来源及许可文件。 |
| Agent 技能 | 改写后复用 | 从 [Production](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/skills/openmotion-production/SKILL.md)、模板改编和导演参考中保留镜头、排版、声音和验收方法。删除云连接、宿主专用操作、模型生成及外部模板下载指引。 |
| 工具和本地后端 | 复用契约与处理逻辑，重写启动和访问边界 | [本地工具入口](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/mcp.ts#L169-L199)已经把大部分业务转给 [Phase1Service](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/server.ts#L482-L523)。保留工具语义和输入校验，Priva 控制会话、工具白名单、路径、前台打开和进程生命周期。 |
| MP4 渲染 | 复用快照、渲染、取消和校验，统一入口 | [快照](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/workspace.ts#L570-L605)、[渲染](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/server.ts#L129-L215)和[校验](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/scripts/verify-export.ts)组成一条本地导出路径。Studio 原本另有[独立渲染记录](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/shared/workspace-studio.ts#L87-L155)，首版两个入口都调用同一快照导出。 |
| DSH、OpenMotion Cloud | 排除 | 无 DSH SDK、第二套聊天、OAuth、云 MCP、OpenDesign Gateway、托管目录、PostgreSQL、Redis 或 S3 依赖。Priva 的 Claude / Pi 推理仍走现有模型配置。 |

**手动剪辑与 Agent 剪辑的差异**

本地版 [edit_project](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/phase1.ts#L608-L651) 的核心是按版本提交工程文件、画布和元数据。新主分支的 [edit-core](https://github.com/nexu-io/openmotion/tree/e71c2b6c21e99085bcd6e338b6f3af7a5b37a18c/packages/edit-core) 属于另一套实现。首版用户可以拖动时间轴，Agent 通过读写原生工程调整时间。不要向 Agent 声明尚未接入的逐片段编辑命令。

## 4. Priva 插件如何接入

```text
services/agent-runner/ts/src/
  resources/plugins/openmotion/
    plugin.json
    .claude-plugin/plugin.json
    skills/openmotion/SKILL.md
    mcp/servers.json
  provider/motion/             stdio 适配
  infrastructure/motion/       本地进程、Studio 转发
  harness/motion/              会话归属、选中工程、导出协调
  transport/http/route/        工作台管理接口

agent-ui/src/features/
  settings/                    插件 ID 和偏好
  agent-message/               加号菜单、实时导航和历史卡片
  workspace/                   视频标签、工程选择和 Studio 容器
```

建议插件 ID 和 MCP 服务名都用 `openmotion`。沿用现有 [内置插件扫描](../../services/agent-runner/ts/src/core/plugin/builtin-plugins.ts) 和 [runnerModule](../../services/agent-runner/ts/src/core/plugin/plugin-mcp.ts)。后端扫描目录注册插件。前端还需更新 [PRODUCT_PLUGIN_IDS](../../agent-ui/src/features/settings/agent-preferences.ts)、[工作台模块](../../agent-ui/src/features/workspace/workspace-modules.ts)和[标签内容](../../agent-ui/src/features/workspace/workspace-tabs.tsx)，插件清单本身不会生成 UI。

```json
{
  "openmotion": {
    "runnerModule": "provider/motion/motion-mcp",
    "inheritEnv": ["PRIVA_PLUGIN_SESSION", "PRIVA_WHITEBOARD_ENDPOINT_FILE"]
  }
}
```

这是实际的 `servers.json`。每次启动时由 `enabledPluginMcpServers` 传入会话专属环境副本，通过 `inheritEnv` 声明读取会话 JSON 和本地 Runner 端点文件路径。全局 `process.env` 不写入当前会话。

```text
Claude SDK / Claude TUI / Pi SDK / Pi TUI
         | enabledPluginIds + Runner 绑定的会话上下文
         v
   openmotion stdio 适配器 ---- 私有调用 ----> Runner
                                               |
浏览器视频标签 ---- 当前会话打开请求 ------------+
                                               v
                    会话目录检查 -> 取得或按需启动本地进程
                                               |
                             +-----------------+------------------+
                             |                                    |
                     Studio 原生手工编辑                   Agent 工程操作
                             +--------------+---------------------+
                                            v
                                 共享工程文件 / 历史
```

- 给插件进程传一个由 Runner 管理的会话引用，作用域包含 `provider + sessionId + realpath(cwd)`。通过插件进程环境传递引用，Claude 原生终端每次调用时再读取当前会话状态。参考[白板的本地端点发现](../../services/agent-runner/ts/src/core/tool/whiteboard.ts)和 [Claude 原生工具读取会话状态](../../services/agent-runner/ts/src/provider/claude/tools/native-product-server.ts)。从 [Claude SDK](../../services/agent-runner/ts/src/provider/claude/claude-runtime.ts)、[Claude 终端](../../services/agent-runner/ts/src/provider/claude/terminal/claude-terminal-launch.ts) 和 [Pi 资源加载器](../../services/agent-runner/ts/src/provider/pi/pi-resource-loader.ts) 传入上下文，仅为声明需要会话的插件注入，避免按视频服务名分支。断线重连、原生会话重新绑定、插件关闭都要重新核对引用。未获得真实 ID 前不操作工程。
- 同一会话的 MCP 与工作台共享一个按需启动的服务。由 Runner 管理本地子进程，以 IPC 调用工程和导出模块，跳过 [startServer](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/server.ts#L826-L890)，首次打开工程才在回环地址启动原生 Studio。禁用上游自行派生的长期后台。[共享守护进程](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/editor-runtime.ts#L14)默认仅在 macOS 开启，不能用它保证 Debian 下的唯一性。并发首开合并启动，渲染中保活，闲置且无写入时回收。
- 运行包随 Runner 镜像构建，固定上游提交、依赖锁和本地改动。在独立目录构建 Studio，按平台装入运行包，保留来源和变更清单。参考 Computer Use 的打包方式，运行包和生成文件不提交到源码目录，避免将上游前端依赖装进 `agent-ui`。

### 会话目录和工具约束

```text
<cwd>/.motion/<provider>/<privaSessionId>/
  projects.json
  projects/<projectId>/
    index.html
    compositions/
    assets/
  history/
  phase1/
  jobs/<jobId>/job.json
  exports/<jobId>/<title>.mp4
```

每个会话独立设置 `MOTION_DATA_DIR` 和 `HYPERFRAMES_HISTORY_ROOT`。服务端校验目录分段并解析真实路径，避免越界。Priva 持有真实会话身份。上游工程目录中保留必要的内部索引关联，由适配器创建和查询，不能将 Priva 的会话 ID 直接传给只接受内部 ID 的接口。工程、版本、素材和任务的读写都要核对归属。会话切换不迁移工程，恢复同一会话可重新打开原文件。新会话启动时要裁掉[默认示例工程](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/workspace.ts#L107-L114)及[自动复制欢迎片](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/workspace.ts#L517-L532)的逻辑，首次创建再写索引。欢迎片仍可从模板打开。

1. 采用原有 `openmotion_` 前缀，首版从[上游工具定义](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/shared/phase1-tools.ts#L42-L68)里选 11 个。以下省略统一前缀。模板用 `list_templates`、`get_template`，工程用 `create_project`、`get_project`、`import_assets`、`edit_project`、`open_preview`，历史用 `list_versions`、`restore_version`，导出用 `export_request`、`export_cancel`。状态查询复用 `get_project(exportJobId)`。
2. 模板工具只读打包清单。创建时支持空白工程或已安装模板。工程列表附带当前选中 ID，具体修改、预览和导出必须携带目标 `projectId`。不向模型传入会话选择器、上游服务器地址、令牌、浏览器指令或完整媒体字节。工具发现和执行都使用同一允许列表，并裁剪可选参数。
3. 素材来自浏览器上传或当前工作目录内明确选择的文件。由 Runner 校验后转换成上游需要的本机路径，拒绝路径越界、符号链接逃逸及读取其他会话的私有目录。使用流式上传，避免把视频塞进聊天附件协议。模型通过工具提交版本化修改，不直接写工程文件。
4. 通过已有会话连接向 Runner 报告当前工程有无未保存修改。编辑器有待保存内容时，先等待保存。保存失败或无法确认时，对这个工程的覆盖、恢复和导出返回可重试错误。人工保存完成后，Agent 读取最新 `revision`、`currentVersionId` 再编辑。提交带 `requestId`、`expectedRevision`、`expectedVersionId`。过期写入返回冲突，重读后重新应用意图。首次预览可能给元素补 ID 并改变版本，后续操作用预览返回的新版本。导出用 `versionId` 和 `expectedRevision`，重试同一请求沿用原任务。

### 一次人机接力编辑

```text
Priva 对话              Runner + 本地服务                     视频工作台
   | 用产品宣传模板建工程 ---> v1                                 |
   | 导入素材、按脚本改编 ---> v2、v3                             |
   | 打开预览 --------------> 校验工程，返回实际版本 ------------> 打开时间轴
   |                          保存 v4 <------------------------- 手动裁短开头
   | 只改片尾 --------------> 读 v4，按版本提交 v5 -------------> 更新预览
   | 请求导出 --------------> 冻结 v5，返回 jobId -------------> 进度和取消
   | <----------------------- 校验通过，按 jobId 下载 ----------> 播放 MP4
```

如果 Agent 在用户改动之前已读过 v3，提交时发现 v4，应重读工程后只对片尾应用修改。禁止用旧文件覆盖用户的新剪辑。预览结果只传工程 ID、版本和打开意图，Workspace 自己向 Runner 换取访问地址。这样重开历史卡片时不依赖旧端口或过期凭据。

## 5. 在现有部署中嵌入 Studio

[当前开发环境](../development/debian-minikube.md)里，浏览器和 Vite 在 Mac，Runner 和工程在 Debian Pod。DSH 直接嵌入服务返回的 localhost 地址，在这里会指向 Mac。Studio 又使用[根路径静态资源](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/vite.config.ts)和[根路径 API](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/src/motion/useWorkspace.ts#L16-L22)，简单增加 URL 前缀会与 Priva 的 `/api` 冲突。

```text
Mac 浏览器                                  Debian Pod
  Priva UI -> /api/sandbox/motion/* ------> Runner 管理接口
      |                                      | 签发短期打开凭据
      +-> 独立来源的 Studio iframe --------> Studio 网关
          /editor-assets/*                    | 按会话和工程校验
          /api/projects/<projectId>/*        v
          /__hyperframes_config         仅对应的回环服务
```

- 建议开发环境增加一个固定的 Studio 转发入口，由 Runner 管理。每个打开实例绑定会话与工程，使用短期凭据。以实例独立的本地域名区分来源，避免多个标签抢占全局当前工程。生产环境沿用独立的内部 Studio 域名。第一步验证域名解析、转发、浏览器源检查与多标签隔离。
- 沿用 DSH 的嵌入分工，给本地 Studio 增加简化入口，直接挂载 `StudioApp` 和定制的 `StudioHost`。网关只放行需要的资源、预览、工程编辑、上传和媒体接口。按绑定的目标校验浏览器来源、工程及资源，再按[本地服务的来源限制](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/shared/workspace-studio.ts#L236-L259)转换 Host 和 Origin。过滤工程列表和本机路径。保留 SSE、Range、If-Match、上传流、断开和错误码。[上游代理](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/editor-server.ts#L43-L69)可作参考。原始 `/motion-api/phase1/call` 只允许内部调用。
- [Studio 需要访问预览 DOM](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/src/App.tsx#L359-L373)。把编辑器和工程预览放在同一个受限来源，和 Priva 主页面分开。该来源仅能操作当前工程，不能读取聊天、凭据和其他会话。宿主与嵌入页只交换已校验的就绪、修改、保存、暂停、主题及导出消息，检查来源、窗口和当前绑定。不要把 `iframe.onload` 等同于时间轴就绪。
- 本地服务启动时移除[账号预取、模型轮询和转写任务](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/server.ts#L877-L886)，关闭[默认遥测](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/shared/tracking.ts#L15-L39)，移除云端模板、登录、推广、在线字体、远程组件安装和自动更新入口。在构建阶段准备全部依赖，去掉运行期的[自动安装](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/hyperframes.ts#L73-L105)。对 Studio 和预览文档设置内容安全策略，渲染进程限制外网访问。模板和用户工程只使用本地资源，缺少依赖时报告具体文件。渲染进程仅接收必要环境变量和快照文件。Priva 自身的模型请求独立运行。

## 6. 导出与验收

```text
用户点击导出 ----+
                 +-> 确认已保存 -> 核对工程版本 -> 冻结快照 -> 渲染 MP4
Agent 请求导出 --+                                            |
                              下载 / 播放 <- 通过 <- 音视频校验
                                                     |
                                            失败返回阶段和原因
```

当前 [Runner 镜像](../../services/agent-runner/ts/Dockerfile)已有 Node 24、Chromium 和中文字体，需要显式安装 FFmpeg、FFprobe，并验证 HyperFrames 使用镜像中的浏览器。[开发 Pod](../../deploy/agent-runner/minikube.yaml)限制为 2 CPU、4 GiB 内存，持久卷 10 GiB。上游[导出占用检查](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/workspace.ts#L571-L578)只在单个数据目录内生效。首版建议由 Runner 统一限制所有会话同时只渲染一条，忙时给出明确提示。保留项目、历史和成片，完成或失败后清理临时快照，导出前检查可用空间。任务记录以本地运行时为准，Priva 展示状态和取消入口。Runner 重启后核对遗留任务，明确标记中断，不自动重复渲染。

| 阶段 | 验收场景 | 重点参考 |
|---|---|---|
| 1. 先验证本地运行包 | 在 Debian 上断开视频链路外网，用内置产品宣传模板导入本地带音轨的视频、修改字幕、导出 MP4，实际播放并校验音轨、时长和画面。检查启动、编辑、导出和浏览器请求均未访问 OpenMotion 云。 | [上游本地导出测试](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/tests/phase1-runtime.test.ts) |
| 2. 接入 Priva 插件 | Claude、Pi 的 SDK 和原生终端分别检查启停、重连、会话重新绑定。相同 cwd 下两会话同名工程和导出互不可见。手动改动后旧版本写入失败。 | [Computer Use 核查入口](../architecture/computer-use-migration.md)、[多工程测试](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/tests/multi-project.test.ts) |
| 3. 接入 Workspace | 用转发后的浏览器验证显式打开、人工拖动、Agent 续改、切换时保存、历史重开、窄屏和错误恢复。从两个入口导出都能在聊天和工作台查看同一任务，重试同一个请求只渲染一次。 | [编辑挂载测试](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/studio/src/hostMount.test.tsx)、[Studio 与 MCP 联动](https://github.com/nexu-io/openmotion/blob/74a3d1e79d599673bc49e5e93aaa8707f1041804/tests/integration.test.ts) |

以上是验收计划。本次只核对固定提交、源码、模板文件清单和现有 Priva 接口，未部署或运行渲染测试。会话目录与网关用于隔离插件操作。共享同一 OS 用户且拥有通用 shell 权限的 Agent 仍受 Priva 原有文件访问模型约束。
