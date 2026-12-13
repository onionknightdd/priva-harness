# OpenMotion 本地视频工作台

Priva 管理会话、模型、工具开关和工作台。OpenMotion 提供本地工程、编辑器和渲染器。
运行时无需 OpenMotion 账号、云服务或 DSH。Priva 对话仍使用用户为 Claude 或 Pi 配置的模型。

```text
Priva 会话
  +-- Claude / Pi -> openmotion stdio MCP --+
  +-- 视频标签 -> 工程、版本、导出 ----------+--> MotionService
  |                                            |  按实际视频工作区分配
  |                                            v
  |                                       本地 Node 子进程
  |                                      /        |         \
  +-- 独立来源 iframe -> Studio 网关 -> Studio    工程和历史    快照渲染
                                          |         ^         |
                                          +---------+         v
                  播放 / 下载 <------- Runner Range 接口 <--- MP4
```

## 使用

1. 在 Workspace 打开「视频」。已有会话默认使用会话工程，空白聊天从「新建工程」选择工程目录独立保存。可以从空白工程、本地素材或四个带预览图和时长的模板开始。点工程名可新建、切换、重命名或删除工程，点导入可继续添加素材。时间轴支持拆分、裁剪、移动片段和添加字幕。与对话并排时可切换素材和属性侧栏，窄屏从底部打开面板，关闭后回到时间轴。见[工作台线框和尺寸](../front-end-desgin.md#会话视频工作台)。
2. 需要 Agent 协作时，在输入框加号菜单的插件中勾选 OpenMotion。可以直接描述要求，也可以从新建工程窗口把模板和工程名填入当前草稿。插件确认启用且没有待导入文件时提供草稿按钮。关闭插件仍可手动编辑。
3. 例如输入「用流程动画模板制作一个三步入门视频，最后一幕延长两秒。先打开预览，我检查后再导出」。Agent 通过版本化文件操作修改 HTML、CSS 和 GSAP 时间线。历史消息里的打开按钮始终请求新的编辑地址。
4. 在版本历史中选择旧版本可生成一个新的恢复版本。点击「导出 MP4」生成成片，渲染期间可在底部取消。点击导出按钮旁的箭头打开记录，可播放、下载或在失败后重新导出当前版本。关闭标签不取消进行中的任务。一个 Runner 同时渲染一个视频。

## 独立工程和对话引用

```text
空白聊天 -> 新建工程 + 选择目录 -> <目录>/.motion/standalone/
已有会话 -> 会话工程             -> <cwd>/.motion/<provider>/<sessionId>/
        -> 打开目录             -> 所选目录的独立工作区
                                   |
                           引用到对话 -> 草稿中的工程 Badge -> 移除后保留正文
                                           |
                                      用户发送消息 -> 保留当前独立工程和播放位置
                                           v
会话元数据 motionReferences <- 校验独立目录、工程 ID 和工程索引
         |
         +-> get_project({}) 的 references
         +-> 带已引用 projectId 的工具和预览 -> 原独立工程
```

- 打开空白聊天的视频标签只读取本地模板清单和封面，无需模型、会话、工作进程或预先建立空工程。
  新建时必须手动选目录。通过「打开目录」重新打开上次选中的独立工程，同一目录可保存多个工程。
  目录选择器使用 Runner 所在机器的文件系统，独立工程不能嵌套在 `.motion` 或 `.whiteboard` 下。
- 在聊天中启用 OpenMotion，打开独立工程的工程菜单，选「引用到对话」。工作台先完成保存，
  再在草稿末尾添加可移除的工程 Badge。悬停或聚焦可查看工程名和完整目录。发送后，消息里保留只读 Badge。
  编辑器用 `[OpenMotion]` 开头的单行 JSON 序列化引用。用户发送时，Harness 用
  `projectId`、`title`、`directory` 登记引用。移除草稿卡片不会撤销此前已经发送的引用。
  草稿、切换工程、同目录的其他工程和工具输出均不会让 Agent 自动接入。
- 首次发送取得会话 ID 时，工作台更新「会话工程」的入口，已打开的独立目录继续沿用原编辑器。
  如果尚未打开独立目录，则加载会话工程。
- 引用随当前对话持久化。后续工具按工程 ID 访问原独立工程，媒体导入的来源仍限于对话自身的工作目录。
  Agent 编辑直接写入独立工程，保留版本和冲突保护。工程改名后以 ID 定位，移动目录后需从新位置重新引用。
  无工程 ID 的列表单独返回 `references`。新建工程工具仍创建会话工程。
  删除会话只清除引用，独立工程由用户在其工作台单独删除。

## 工作台恢复

```text
Studio 播放 / 暂停 / 定位 -> 父页面校验来源及工程 ID -> 当前标签页 sessionStorage
切回会话 -----------------------------------------+
刷新可见的视频页 -> 校验 Harness、会话及工作目录 ----+-> 读取该会话的上次工程
                                                    -> 校验工程、重新获取编辑器地址
                                                    -> 时间轴加载时定位并保持暂停
```

- 每个会话只保存最近的工程 ID、工作目录、独立工程所在目录（如有）和播放秒数。
  播放过程中最多每 250 毫秒上报一次，暂停时立即记录。定位复用 Studio 的 `#project/<id>?v=1&t=<秒>`，
  工程变短时按当前时长限位。恢复不保存编辑器访问凭证或素材，不写入会话引用，也不会开始新的 Agent 轮次。
- 只有刷新时才自动重开原本可见的会话视频页。若会话已删除、归档或目录不匹配，则保留空白聊天。
  切换会话只更新视频页内容。明确的工程预览请求优先于上次记录。
- 重新打开独立目录前通过 `POST /api/sandbox/motion/exists` 只读检查工程目录、索引和入口文件。
  工程不存在时回到会话工程。工作台删除工程或会话后清除对应记录，关闭浏览器标签页后也不再保留。

## 删除会话

```text
侧栏 / 会话标题菜单 -> 检查会话归属、读取视频索引和白板文件名
                     -> 确认清单及 revision
                     -> 再检查清单、运行中任务和保存状态
                     -> 停止对应 Studio，暂移专属视频目录及白板文件
                        +-- 删除原生会话失败 -> 还原暂移文件
                        +-- 成功 -> 删除暂移文件、关闭白板连接、移除会话元数据
```

Web 工作台使用 `GET /api/sandbox/agent/sessions/:id/deletion-preview?harness=pi`
（或 `claude`）获取视频工程、白板、保留的独立引用和清单摘要。用户确认后提交
`DELETE /api/sandbox/agent/sessions/:id?harness=pi&confirmation=<revision>`。
后端重新从会话记录确定目录，不接收浏览器指定的删除路径。资源变化或保存、导入、导出及会话运行未结束时返回 409，
需要重新检查。读取清单不打开素材和成片。回收范围为会话的私有视频目录和
`.whiteboard/<sessionId>/` 中的 `.board.json` 文件。若同目录另一运行器仍有同 ID 会话，
共享的白板由最后一个会话清理。目录中的其他文件、独立视频工程、工作目录素材、用户下载和共享的
`.canvas`、`.priva-attachments` 文件均保留。归档不会执行清理。

## Agent 剪辑光标

仅在同一工作区内打开的目标工程中显示，含用户已引用的独立工程。Agent 直接改文件，光标指向实际变更的目标。目标之间的移动由界面补间。

```text
Claude / Pi -> openmotion MCP -> Runner (source=mcp) -> session worker
                                                             |
                       edit_project / import_assets / restore_version
                                                             |
                                                     Studio IPC
                                                             v
  手动编辑 ----> file-change ----> 同一工程的 /api/events <---- agent-activity
                                      |                 |
                                    刷新工程          临时光标
```

MCP 入口在工具参数外标注来源，供界面区分操作。读取、重复请求和手动编辑不触发光标。
写入时按操作 ID 发送开始和结束，失败时取消。新操作覆盖旧操作，断流后光标会自行过期。
工作台隐藏时清除光标，重新打开或重连时不回放。事件只携带工程和操作 ID、阶段及目标描述，
不传提示词、文件正文或媒体内容。光标绘制在编辑器内，工程、历史版本和成片均不包含光标。

对 `edit_project`，[目标识别](../../services/agent-runner/ts/openmotion/agent-targets.ts)只比较
事务中实际改写的 HTML，前后内容合计最多 256 KiB，每次最多标记四处。优先使用唯一的
`id` 或 `data-hf-id` 定位。调整时长指向片段尾端，修改可见文字指向预览中的元素。
目标不可见时尝试其所属片段，无法确定时标记相关区域。导入素材标记素材区，恢复版本标记预览区。

## 安装和更新

视频工作台以私有 npm 工作区 [@priva/openmotion](../../services/agent-runner/ts/openmotion/package.json)
随 Runner 源码交付。Runner 的 `file:openmotion` 依赖和所有 npm 包共用一份 `package-lock.json`。

```text
Runner npm ci
  +-- file:openmotion -> worker / 模板 / 字体 / Studio 源码
  +-- npm 缓存或仓库 -> HyperFrames / React / GSAP 等
                            |
Runner build:motion --------+--> openmotion/studio/build/
Runner 运行时 -----------------> worker -> 本机 Chromium / FFmpeg / FFprobe
```

在 `services/agent-runner/ts/` 使用项目的 Node 24 和 npm。准备好 FFmpeg、FFprobe 和本地 Chromium。
macOS 默认寻找应用程序目录中的 Google Chrome，Linux 默认使用 `/usr/bin/chromium`。
使用其他安装位置时，启动 Runner 前将 `HYPERFRAMES_BROWSER_PATH` 指向浏览器可执行文件。

```sh
npm ci
npm run dev
```

首次安装需要可用的 npm 仓库或目标平台的完整缓存。缓存齐备时可用
`npm ci --offline --no-audit --no-fund`。构建、预览和导出都无需拉取 OpenMotion 仓库或运行官方安装器。
`npm run dev` 和 `npm run build` 会先构建 Studio。修改编辑器源码后可单独运行 `npm run build:motion`。
部署时保留 `openmotion/` 工作区、构建后的 Studio 和 npm 依赖。更新工作区或依赖后按
[minikube 文档](../development/debian-minikube.md)重建并部署 Debian 镜像。

默认本机运行时，Studio 网关按需在回环地址分配 TCP 端口。minikube 固定设置
`PRIVA_STUDIO_PORT=8002` 和 `PRIVA_STUDIO_PUBLIC_PORT=18002`，本机将 18002 转发到 Pod 的 8002。
浏览器需要能访问 `http://<随机标识>.localhost:<端口>`。当前配置适合本机和本机端口转发，
不提供远程公网入口。切勿把 Runner、Studio 端口或工程地址暴露到公网。

## 会话边界

```text
<realpath(cwd)>/.motion/<claude|pi>/<sessionId>/
  projects.json                       工程索引及选中项
  projects/<projectId>/               源文件和导入素材
  history/  phase1/                   编辑记录和版本快照
  jobs/<jobId>/                       任务状态、日志和渲染临时文件
  exports/<jobId>/<title>.mp4         验证通过的输出
```

- [插件声明](../../services/agent-runner/ts/src/resources/plugins/openmotion/mcp/servers.json)只为启用的进程注入
  `PRIVA_PLUGIN_SESSION`。它包含启动时的 provider、sessionId、cwd。Claude 原生终端还带有终端工作目录，
  每次调用重读最新会话状态。适配器借用白板的 Runner 端点发现文件，只向回环地址发起请求。
- [工具清单](../../services/agent-runner/ts/src/core/plugin/motion-tools.ts)统一定义 15 个接口及参数。
  MCP 工具名加 `openmotion_` 前缀。模板用 `list_templates` 和 `get_template`。
  工程用 `create_project`、`get_project`、`import_assets`、`edit_project` 和 `open_preview`。
  历史用 `list_versions` 和 `restore_version`。导出用 `export_request` 和 `export_cancel`，
  仅用 `projectId` 和 `exportJobId` 调用 `get_project` 只返回工程 ID 和该任务的 `exportJob`。
  检查用 `validate`、`snapshot`、`review` 和 `diagnose`。工具参数不能指定其他会话。
- 工作台调用 `/api/sandbox/motion/` 下的 `call`、`open`、`seat`、`output` 及[工程管理接口](#工作台工程管理)。
  `GET /api/sandbox/motion/templates/:templateId/poster` 从本地 npm 工作区读取内置模板的 JPEG 封面，
  仅接受模板目录中已登记的 ID。`GET /api/sandbox/motion/templates` 和封面无需启动会话进程。
  工作台独立模式使用 `{provider:"standalone",cwd}`，会话模式使用 `{provider,sessionId,cwd}`。
  `POST /api/sandbox/motion/references` 供会话预览按 ID 找回独立工程。MCP 入口只接受原生会话上下文。
  浏览器上传经 Studio 流式传输。Agent 文件导入仅限 cwd 内可见的普通文件，解析符号链接后检查。
  切换工程、恢复和导出前请求编辑器完成保存。Agent 写入基于版本号和工程摘要，冲突后需要重读。
- Studio 地址按实例、工程和父页面来源绑定，30 秒续期，120 秒过期。关闭页面后释放或自然过期。
  [网关](../../services/agent-runner/ts/src/infrastructure/motion/studio-gateway.ts)检查来源、项目和接口，
  仅允许编辑所需的本地接口。预览与编辑器共用来源，与聊天分离。
  退出视频标签后，已保存且没有操作、弹窗或错误的编辑器隐藏 60 秒后卸载。
  Runner 每分钟回收空闲超过 120 秒的会话进程，跳过有请求或正在导出的进程。
- 这与白板一样属于可信本机工作区内的会话隔离。拥有工作区 shell 权限的进程仍然可以直接访问本机文件。
  预览和渲染会执行工程脚本，只使用可信工程。浏览器内容策略、渲染参数和子进程环境限制不能代替操作系统沙箱。
  [本地资源策略](../../services/agent-runner/ts/openmotion/offline.mjs)仅注入视频工作进程及其 Node 子进程，
  阻止预览编译和导出时的外部 fetch。字幕使用工程内或系统已安装的字体，缺字时请导入本地字体。
  素材、历史和成片持久保存，占用工作区磁盘。导出检查快照空间，临时编码文件和最终视频还需要额外空间。

## 工作台工程管理

`POST /api/sandbox/motion/rename` 和 `POST /api/sandbox/motion/delete` 只供工作台使用。
两者都要求传入 `session`、当前编辑器凭证 `key`、`projectId` 和用户看到的 `expectedTitle`。
工程名称已变化时返回 409，需重新读取工程并确认。MCP 工具列表和嵌入编辑器均不开放这两个操作。

```text
工作台 -> Runner 校验会话、凭证和工程 ID -> 会话内串行操作
                                          +-- rename + title -> 更新工程索引
                                          +-- delete + confirmed=true
                                                |
                               检查保存、导出和文件归属
                                                |
                               标记待清理 -> 关闭该工程的监听和历史
                                                |
                               清理工程数据 -> 更新选中项 -> 撤销该工程凭证
```

- 重命名使用与新建相同的名称校验，去掉两端空白后长度为 1 到 100。工程 ID、版本、时间轴和已导出的文件保持不变，新导出使用新名称。
- 删除为永久操作，只在用户二次确认后提交 `confirmed: true`。保存、上传或导出还在进行时应等待完成，导出也可先取消。
  [清理逻辑](../../services/agent-runner/ts/openmotion/project-management.ts)按工程归属删除导入副本、原生历史、版本索引、请求记录、渲染快照、日志和工作台内的成片。
  其他工程仍引用的历史素材、工作区中的原始文件和用户另存的文件会保留。清理被中断时，工作进程在下一次处理工程请求前继续清理。
- 成功后返回 `selectedProjectId`。删除选中项时优先使用最近打开的其他工程，没有可用工程则返回 `null`。
  删除会撤销该工程的所有编辑凭证。编辑器卸载时可重复释放已撤销的凭证，但无法再凭它访问工程或续期。

## 预览元素引用

```text
Studio 批注模式 -> 点选并暂停 -> 宿主保存并定位元素
                                      |
                   评论 + ↑ / Enter -> 按工程临时编号
                                      |
                      底栏「添加到聊天」 -> 校验版本 -> 草稿卡片和评论
                                                      |
                                                 用户发送消息
                                                      |
                                Harness 校验工程、版本和元素唯一性
                                  |                         |
                     会话工程 -> 限当前会话        独立工程 -> 登记工程引用
                                  |                         |
                                  +---------> Agent <-------+
                                                |
                       get_project({projectId, element, expectedRevision})
                                                |
                                  源码片段 + 命中字节偏移
```

- [选区入口](../../services/agent-runner/ts/openmotion/studio/src/motion/ElementReference.tsx)复用 Studio 的元素拾取与源码定位。
  批注期间独立的交互层接管点选，退出后恢复画面编辑。Studio 将元素名称、播放秒数、源码定位和画面相对坐标
  交给宿主。宿主检查消息来源、编辑器和工程，保存后取得版本。位置和视口信息仅用于本地标记。
  点击编号可改写评论，使用底栏或列表定位会暂停并跳转到原时间点。整批加入聊天时校验同一工程版本，
  每条评论保留独立引用，用户可继续编辑或撤销。切换工程或退出批注会丢弃未加入聊天的临时批次。
  每张卡片的 `[OpenMotion]` 引用包含 `projectId`、`title` 和 `element: {target, seconds, label, revision}`。
  只有独立工程包含 `directory`。草稿中没有截图、DOM 树或工程源码。
- 发送时逐张校验。会话工程按当前 Harness、会话 ID 和工作目录查找，不能凭卡片跨会话访问。
  独立工程按原有规则登记工程引用，元素和时间点只随消息保存。任一引用失效时需重新选择，整批校验通过后才登记。
- Agent 将 `element.target` 和 `element.revision` 分别传给 `get_project` 的 `element` 和 `expectedRevision`。
  [定位器](../../services/agent-runner/ts/openmotion/source-context.ts)在目标 HTML 文件（最大 8 MiB）中按
  `id`、`data-hf-id` 匹配起始标签，两者都有时须同时匹配。缺少这两个标识时可使用唯一的类名。
  匹配必须唯一，不按文案或画面坐标推断。返回最多 4096 字节的 UTF-8 源码片段和 `matchOffset`，
  可按 `element.seconds` 定点取帧或检查修改效果。

## Agent 读取与审片

```text
会话工程 / 已发送的独立工程引用
    |
    +-> get_project -> 摘要 / 单页清单 / 定位源码
    |                     |
    |                edit_project -> 版本事务
    |
    +-> 已保存版本 -> validate -> lint 或浏览器采样结果
    |             -> snapshot / review -> HyperFrames -> JPEG
    |
    +-> 指定导出任务 -> diagnose -> 阶段和技术检查
                     -> 已完成的 MP4 -> FFmpeg 定点解码 -> JPEG
```

工具输入保留结构化参数和校验。工作台的完整工程接口保持原有格式。
[MCP 输出](../../services/agent-runner/ts/src/provider/motion/motion-context.ts)只传下一步用得到的数据。
写入和预览回执给出 `revision`、`currentVersionId` 等定位信息。读取源码时跳过素材命名、历史可恢复性检查和导出目录遍历。

- `get_project({projectId})` 返回画布、根片段、工程要求摘要和文件提示。根片段来自入口 HTML 静态标记，动态 JS 与子合成需要按需读源码。
  `view` 可选 `timeline`、`files`、`assets`、`exports`。每页最多 24 行，字段名只写一次，使用 `nextStart` 作为下一页 `start`。
- `file: {path, find, offset, length}` 首行是版本和字节范围，随后是未转义的原文。默认 4096 字节，最多 16384 字节，保留 UTF-8 边界。
  `find` 从 `offset` 起按字面匹配，搜索上限 8 MiB。连续阅读用 `nextOffset`，并沿用相同的 `expectedRevision`。
  `edit_project` 的每个文件选择完整 `content` 或有序 `replacements: [{oldText,newText}]`。每次替换要求唯一命中，整批共用原有的版本检查和事务。
- `validate` 默认使用本地 HyperFrames check 检查静态、运行时、布局和对比度等项目，按严重性返回最多十条问题，标注实际检查项、时间和截断状态。
  `mode:"lint"` 可只做静态检查。未采集到画面时不会宣称已通过布局检查。抽样通过不能保证整段视频没有问题。
- `snapshot` 传 `seconds`。`review` 和完整校验可传 1 至 9 个 `times`，默认选六处，短片相同帧会合并。时间从零起，不能等于时长。
  默认检查保存的源码，前后比对 revision。传 `exportJobId` 时只允许提取本工程已完成的 MP4。图片作为单个 MCP image 块返回，文字给出来源、时间、行列与版本。
  源码检查不导出、不切换预览。导出、截帧及校验在 Runner 中互斥。图像按顺序缩放，合成图不超过 1440 × 1080，JPEG 上限 1,500,000 字节。临时帧在操作结束时清理。
- `diagnose` 读取任务记录，输出阶段、耗时、规格、技术核验和下一步建议。它不启动渲染，不把日志或本地文件路径作为排障入口。
  只有文本输入的模型对源码使用 `validate`，对已有成片使用 `diagnose`。音轨存在、技术验证通过和实际听过音频分别说明。

## 大素材和内存

```text
浏览器上传 -> Studio 网关 -> 分块写入同卷临时文件 -> 校验和重名检查
                                                       |
工程素材 <---------------------------------------------+
  +-- 预览 -> 206 Range -> 播放器
  +-- 波形 -> FFmpeg -> 临时单声道 PCM -> 4,000 个峰值
  +-- 导出 -> 工程快照 -> 单路渲染 -> MP4
                             ^
导出记录 -- 按任务 ID 轮询 ---+
```

- 工作台单次上传请求最多 500,000,000 字节，包含 multipart 边界和文件头。没有
  Content-Length 时也累计检查。临时文件放在工程目录外，通过校验后用硬链接写入，
  请求完成、失败或断开时清理暂存目录。每个工程的订阅者共享文件监听和分块 SHA-256 计算。
  版本恢复在本机比较文件，仅复制发生变化的内容。
- 预览按需传输，视频无结束位置的 Range 请求单次最多 4 MiB。时间轴缩略图解码和代理转码
  各限制为一路。生成合成缩略图的独立 Chrome 在连续空闲 10 秒后关闭。
  打开字体选择器时才扫描系统字体，顺序读取时复用一个缓冲区。
- 工程音轨按需生成波形，同一工作进程串行解码，合并同一文件版本的重复请求。
  临时 PCM 约占 16,000 字节/秒，1 小时约 55 MiB，生成后清理。解码失败时编辑器不再下载
  整个工程音频重试。进程内仅保留最近 16 份峰值结果。
- 导出启用 HyperFrames 低内存模式，用单个浏览器工作进程采集，libx264 最多使用 4 个线程。
  高核数机器的导出耗时可能增加。限制并发不能限制单帧本身的开销，多层高分辨率视频仍需足够内存。

## 复用与验证

[源码与授权说明](../../services/agent-runner/ts/openmotion/NOTICE.md)记录了 OpenMotion 源码基线、模板来源和本地修改。
欢迎片包含原示例的背景图、品牌图形和音轨，使用前请查看[素材说明](../../services/agent-runner/ts/openmotion/template-library/openmotion-welcome/NOTICE.md)。
StudioHost 嵌入编辑器，worker 调用 WorkspaceStore、Phase1Service 和导出模块。Priva 负责会话和工具调度。
[Studio 服务](../../services/agent-runner/ts/openmotion/shared/workspace-studio.ts)使用 HyperFrames 的
`createStudioApi` 和核心包接口，媒体、文件监听、缩略图和波形由工作区代码处理。导出使用锁定版本的本地 CLI。
升级时在 Runner 更新 npm 锁文件并运行下方验证，无需搜索或修改依赖中编译后的 JS。

[OpenMotion Skill](../../services/agent-runner/ts/src/resources/plugins/openmotion/skills/openmotion/SKILL.md)
按任务加载分镜、编辑和交付指南。默认优先使用插件，用户明确指定其他方式、确有能力缺口或遇到可复现故障时，说明原因与范围后可在已有权限内补充使用通用工具。工程修改仍走插件事务。
MCP 探针用随附的四秒示例检查定点取帧、审片、越界定位、版本冲突、工程重命名和删除。渲染探针同时验证真实成片、诊断、审片图、导出期间的删除保护及删除后原始文件和下载副本的保留。

后端命令见 [AGENTS.md](../../AGENTS.md)，浏览器命令见
[前端验证说明](../front-end-desgin.md#会话视频工作台)。各探针创建临时工作区，无需真实模型。
在已构建的 Runner 镜像中可用以下命令离线复测，镜像标签按实际构建结果替换。

```sh
docker run --rm --network none --memory 4g --cpus 2 --entrypoint bash \
  priva-harness/agent-runner:debian13-dev -c \
  'MOTION_PROBE_RENDER=1 TMPDIR=/tmp node --import tsx tests/fixtures/motion/native-motion-probe.ts dist/provider/motion/motion-mcp.js && TMPDIR=/tmp node --import tsx tests/fixtures/motion/pi-motion-probe.ts'
```
