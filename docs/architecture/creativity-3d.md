# 3D Creativity 工程与插件

2026-12-13 · [工作台布局](../front-end-desgin.md#creativity-3d-workbench) · [原生应用串流](native-application-streaming.md) · [开发环境](../development/debian-minikube.md#desktop-app-worker) · [独立实验](../../experiments/native-app-streaming/README.md)

## 从选中部件到交付

```text
File preview ---- copy ----+
Workspace ------ create ---+-> Project ------ Viewer (Three.js)
Chat + plugin -- request --+      |        /        |
                                  +------ Studio    +-- select + reference --> chat
                                  |        |        |
                                  +------ CAD ------+
                                           |
                         inspect -> edit -> draft -> apply -> version -> export
                                              |          |
                                           discard    restore as new
```

进入 Workspace 的「3D」标签，选择工作目录后打开 Pocket 01。相机外观来自 Blender，安装板来自 FreeCAD。两者共用工程、历史和对话上下文，源文件独立保存。普通文件查看不启动图形应用。「在 3D 中编辑」将可导入的原文件复制到工程，不覆盖原件。

| 工作区 | 当前能力 | 边界 |
| --- | --- | --- |
| Viewer | 复用 Three.js 加载、测量、剖切、四视图、点云和相机交互，支持工程树、隐藏、隔离、截图、版本对比和选区引用 | 自包含 GLB、glTF、OBJ、STL、3MF、PLY、PCD、STEP 和 IGES。大型点云、COPC、外部依赖与普通文件标注保留在文件预览。 |
| Studio | Blender 创建与修改网格、局部变换、倒角、PBR 材质，导出 GLB、源文件和 CPU 渲染图。浏览器即时预览材质与变换 | 导入 BLEND、GLB、glTF、OBJ、STL、PLY。结构化新建支持长方体、圆柱、圆锥、圆环、球。更多专业操作可接管 Blender。 |
| CAD | FreeCAD 创建矩形板与至多 64 个通孔，修改长宽厚、位置、孔径和参数关联，查询实体、面、体积、圆柱和边界 | 导入 FCStd、STEP、IGES 并验证几何。仅对能识别并复核的参数化板件开放特征编辑。任意 STEP 不推断设计历史。 |

拓竹 3MF 作为 Viewer 来源导入，源文件和预览保留原包。单来源工程在「显示」菜单查看打印配置和切换打印盘。预览使用打印摆位，不修改切片配置，不执行 G-code 或发送打印任务。跨文件实例、耗材上色和解压限制见[模型预览说明](../front-end-desgin.md#three-mf-preview)。

Viewer 导入 3MF 时单文件上限为 256 MiB，其他输入为 128 MiB。单视图右下角的缩放条只调整相机，点击百分比恢复基准倍率。OBJ、STL、PLY、PCD 无自带比例时需要选择单位才能与其他来源合并。未知单位的工程只提供模型单位读数。设计值为 mm，Z 向上，Studio 旋转为 XYZ 度，缩放为绝对比例。视口将 GLB 的米和 Three.js 的 Y 向上坐标转换到工程坐标。对齐由来源的偏移量表示。网格测量有离散误差，精确尺寸从同版本 FreeCAD 实体读取。

## 用 Pocket 01 走一遍

```text
Workspace > 3D > Pocket 01
  +-- Viewer > Lens ring > chat > Studio draft > apply
  +-- CAD > Left hole > detach > preview > apply > manufacturing ZIP
  +-- Studio / CAD > Native > watch > take control > save version
```

1. 先按[开发环境说明](../development/debian-minikube.md#desktop-app-worker)启动两个容器。在空目录选「查看示例 · Pocket 01」。打开现有工程时可用左上角的工程菜单切换。
2. 在输入框的「添加」菜单启用 3D Creativity。选中镜头环后引用到对话，试着发送「把这个镜头环改成蓝色 #457599，保留粗糙度和金属度。先让我看草稿。」核对选区和材质，再决定应用或放弃。也可以直接在 Studio 改基础色，然后在工作台确认。
3. 在 CAD 中选左安装孔，输入 5.2 mm。两孔原本共用直径，选择只改这一个并检查草稿。对应的对话示例是「把选中的孔改到 5.2 mm，右孔保持 4.2 mm。告诉我孔距和这次修改会影响的特征。」确认后导出安装板的制造包。
4. 需要专业工具时点「Blender 原生」或「FreeCAD 原生」，进入 Workspace 的「应用」标签，只读查看。点「接管」后可操作，完成后保存版本。选择「返回 3D」继续浏览，核对版本历史。

以上对话供手动体验。自动验收使用本地模型夹具测试工具调用，不对远程模型的回复或工具选择作保证。

## 插件与工作台

```text
Claude / Pi --> creativity_3d stdio MCP --+
                                         v
Browser ------ HTTP + WebSocket --> CreativityService ---> ProjectStore
                                         |
                                     WorkQueue
                                         |
           NativeApplicationService <----+----> WorkerClient (Unix socket)
                                                     |
                                         Blender / FreeCAD adapters
```

在对话输入框的插件菜单启用 `3D Creativity`。浏览、独立工程和原生接管无需模型。内置插件 ID 为 `creativity-3d`，MCP 服务名为 `creativity_3d`。Claude 与 Pi 共用 [插件与技能](../../services/agent-runner/ts/src/resources/plugins/creativity-3d)、[22 个工具的参数约束](../../services/agent-runner/ts/src/core/plugin/creativity-3d-tools.ts)和 [stdio 入口](../../services/agent-runner/ts/src/provider/creativity-3d/creativity-mcp.ts)。宿主注入 `PRIVA_PLUGIN_SESSION` 和 `PRIVA_WHITEBOARD_ENDPOINT_FILE`。工具不能指定会话身份、图形进程、socket 或待执行脚本。

| 工具名，省略 `creativity_3d_` 前缀 | 用法 |
| --- | --- |
| `create_project`、`get_project`、`import_asset`、`open_preview` | 建空工程、场景、板件或相机示例，列出引擎和工程，复制工作目录的单文件，定位工作区或请求原生观察 |
| `inspect_selection`、`set_view`、`capture_view` | 重解析已发送的选区，在可见且版本匹配的视口切换相机或获取 PNG。无在线视口时返回不可用 |
| `inspect_scene`、`edit_scene`、`render_scene` | 读取对象、生成受控编辑草稿，或排队渲染已保存的场景 |
| `inspect_design`、`edit_features`、`set_parameters`、`query_geometry` | 检查参数影响、定义完整板件、调整孔径、读取经验证的几何 |
| `apply_draft`、`discard_draft`、`list_versions`、`restore_version` | 确认或放弃指定草稿、列出历史、恢复为新版本 |
| `validate_model`、`export_asset`、`get_job`、`cancel_job` | 复核文件和网格、导出指定版本、查询和取消任务 |

[浏览器接口](../../services/agent-runner/ts/src/transport/http/route/creativity-3d.ts)使用 `/api/sandbox/creativity-3d` 前缀。POST `/call` 接收 `{session, name, args, background?}`。POST `/import` 上传先 metadata 后单文件的 multipart 表单。POST `/references` 读取已绑定的独立工程。GET `/assets/:id` 要求工作区、工程、版本和 kind，预览与源文件使用来源 ID，输出使用产物 ID。WebSocket `/events` 在握手后用首帧订阅工程，收到变更或重连后重新读取快照。视角和截图走该双向通道，原生画面另用独立连接。

首次订阅时，`ready` 附带当前版本、草稿、输出数量、末项 ID 和原生状态。与已有快照一致时省去第二次详情请求。握手读取期间发生发布时省略提示，客户端重新取数。重连也重新取数。异步任务可由自身的发布事件提前唤醒，保留 320 ms 轮询以覆盖失败、取消及事件丢失。AI 截图的 PNG 上限为 4.5 MiB，超限仅让当次请求失败，原图下载使用独立路径。

```text
Three.js hit -> source + object / feature + version + digest
                  |                              |
              Composer chip -- user sends --> session binding
                                                |
              inspect_selection <---------------+
                    |
          inspect_design -> affected holes -> set_parameters -> verify draft
```

- 普通文件沿用 `file_annotation`。工作台的引用写入现有 Composer，用户可以删除。仅发送并通过 Runner 核验后，会话才记录独立工程目录和 ID。新会话不继承未发送的选区。删除会话会清理所拥有的工程并解除引用，独立工程仍在原目录。
- 引用包含 `projectId, versionId, revision, previewDigest, sourceId` 和可选的对象、特征、节点路径、三角形、实例、命中点。对象名仅供显示。Blender 把持久 ID 写入 GLB extras，视口用来源 ID 与对象 ID 一起定位，允许同一个源文件导入多次。FreeCAD 预览按当前 STEP 的面范围、轴向高度和孔壁半径匹配已知通孔。匹配不唯一时只保留来源选择。重新生成后旧的三角形编号失效。
- 例子中两个直径 4.2 mm 的通孔共用参数，中心距 50 mm。`inspect_design` 给出选中特征、关联孔和 `impactHash`。`set_parameters` 需携带原工程版本、该摘要和 `values.diameter = {value: 5.2, unit: "mm"}`。`scope = detach_selected` 为左孔创建独立直径，`shared` 同时改两个。范围不清时先让用户选择。应用前再核对新草稿的 ID 和摘要。

## 版本、任务和检查点

```text
<working directory>/.creativity-3d/
    standalone/<projectId>/                 <- independent
    <provider>/<sessionId>/<projectId>/     <- session
        manifest.json                       head + draft + history + outputs + receipts
        versions/<versionId>.json            saved version + source references
        artifacts/<uuid>/                    original, source, preview or output

expected head + requestId -> per-project writer queue
                                      |
                       +--------------+--------------+
                       v                             v
              independent file slot       engine slot + native lock
                       |                             |
                       +--------------+--------------+
                                      v
                check receipt, owner, version and draft -> replay
                                      |
                         work copy -> validate
                                      |
                 recheck manifest -> atomic publication
                                      |
                     project event -> refresh changed sources
```

[工程仓库](../../services/agent-runner/ts/src/harness/creativity-3d/project.ts)为每份产物记录 SHA-256、字节数和受限文件名。服务校验目录、文件种类、别名与摘要。已有版本不可覆盖。恢复历史、撤销和重做都会创建新版本。一个工程最多保存 40 个来源，每个 Blender 场景最多 1,000 个索引对象。保留历史会增加磁盘占用。

- 新建可用 `blank`、`studio`、`cad`、`camera` 模板。写入已有来源需提供 `expectedVersionId`、`expectedRevision`、`requestId`，续改还要提供最新 `draftId`。同一个请求号仅用于原样重试。清单保留最近 500 份回执，跨进程重试后可用 `get_project` 查询新状态。
- [变更服务](../../services/agent-runner/ts/src/harness/creativity-3d/mutations.ts)先产生工作副本。应用草稿时根据 ID 和摘要核验来源，重开 Blender 核对对象 ID，重开 FreeCAD 核对实体与体积，再写不可变版本和原子替换清单。正常交还时先撤销输入、释放按键。只有引擎能确认文档未变时才跳过草稿。断流、租约到期、检查失败均执行完整检查点。原生「保存版本」直接检查并提交当前工程。清单发布成功后，仅清理被替换且不再被工程、版本历史或产物引用的桌面草稿文件。删除前检查文件名、目录与摘要，保留其他内容。失败保留最后一次成功的清单。未形成检查点的内存修改可能在进程崩溃时丢失。
- 同一工程的写入和打开原生应用按序执行。每个 Runner 同时最多执行一个引擎任务和一个独立文件任务。空工程、Viewer 导入、已有文件导出及放弃草稿可使用文件通道，涉及当前原生会话时仍与接管和保存串行。原生直接保存时由发布步骤统一重开验证，交还为草稿时在写草稿前验证。跨事务再应用仍需验证。
- 队列和任务状态留在内存，状态包括 `queued`、`running`、`validating`、`publishing` 和三个终态。异步调用返回 `jobId`，发布前允许取消。浏览器在重算时继续展示上一个有效结果。冲突后刷新、比较，再以新版本发起操作。
- [上传](../../services/agent-runner/ts/src/harness/creativity-3d/uploads.ts)按流写入私有临时目录并计算 SHA-256。Viewer 的 3MF 上传上限为 256 MiB，其他文件为 128 MiB。工作区在途上限 256 MiB，Runner 合计 512 MiB。按表单长度预留至多一个文件的上限，长度未知时按对应文件上限预留，接收完成按实际大小结算。已排队文件在复制完成、取消、重复提交或失败时回收。预算只约束待处理上传，工程历史另计。
- [文件快照](../../services/agent-runner/ts/src/harness/creativity-3d/regular-file.ts)先核验打开的普通文件。以路径、设备、inode、大小、链接数及纳秒级创建、变更、修改时间识别同一内容。首次分块校验并复查文件状态，并发命中合并计算。HTTP 通过已核验的文件描述符提供 GET、HEAD、条件请求和 Range。摘要与工程目录摘要各自设条数上限，清单和历史版本缓存分别按源 JSON 大小限制为 16 MiB。缓存仅读且不跨进程，写入前再次比较原工程快照。

## Blender Runtime 与 FreeCAD

```text
AI reads source, requirements and ownership
   +-- inspect / compare / capture -----------> Viewer
   +-- dimensions / solid / holes ------------> FreeCADCmd
   +-- appearance / art / mesh --------------> Blender Runtime
          |                                      |
          +-- one-off or batch ----------------> Headless
          +-- iterative, same source ----------> Live <----+
          +-- native interaction needed -------> Desktop --+ same process
```

AI 通过 [Skill](../../services/agent-runner/ts/src/resources/plugins/creativity-3d/skills/creativity-3d/SKILL.md)判断意图，Runner 把控制权、来源和资源条件作为执行约束。

| 模式 | 调用方式 | 执行 |
| --- | --- | --- |
| Headless | 无现有会话时 `edit_scene` 默认选用，也可指定 `mode: "headless"` 并解释理由 | 单独进程读取快照，批量建模、验证和导出。CPU Cycles 每张最多 2,073,600 像素、32 样本 |
| Live | `edit_scene` 指定 `mode: "live"`、已有源和理由。默认 auto 也会复用已有同源进程 | 原生进程保持运行，通过主线程桥接接收受控修改，无需串流。批次失败时关闭不再可信的工作副本 |
| Desktop | 用户点击原生入口，或 AI 调用 `open_preview` 并指定 `mode: "desktop"`、`sourceId`、`space` 与 `reason` | [工程适配器](../../services/agent-runner/ts/src/harness/creativity-3d/desktop-binding.ts)在通用串流服务内复用同源 Live 进程。Agent 发起时只更新会话摘要，点击缩略图进入 Workspace 的应用标签。用户持有输入时拒绝 AI 写入。禁止自动确认原生对话框 |

FreeCAD 的结构化重算使用无界面进程，原生接管复用同一串流服务。重新导入工作台导出的 FCStd 时，从文档特征和约束重新识别板件、孔的 ID 和直径关联。修改后的板件只有在能复核特征和表达式时才保留参数编辑能力。不能识别的实体保留原生编辑、查询和导出路径。没有工作容器时仍可读取项目、使用 Viewer，下载缓存的源、预览与已有产物。

FreeCAD 板件没有通孔时直接保留基体，一个孔时用该圆柱切除，多孔时将各自独立的圆柱组成 `Part::Compound`，再执行一次 `Part::Cut`。每个圆柱保留标签、`FeatureId`、位置和直径表达式。重开时还要核对切除对象、组合成员及顺序、变换和表达式。特征不匹配时保留实体，停止提供未经验证的参数修改。
多个孔可以同名，工作台通过 `FeatureId` 区分。设置圆柱标签期间暂时允许 FreeCAD 使用重复标签，完成后恢复原设置。

## 制造包与后续打印

```text
Saved version -> reopen -> tessellate -> check -+-> report only
                                                +-> STL or 3MF
                                                +-> STL + 3MF --+
                                                                v
source + preview + manifest --------------------------------> bundle
                                                                |
Future only                    slicer -> review -> device confirmation
```

Runner 与工作容器的内部 `manufacture` 请求必须指定 `target`，可选 `check`、`stl`、`3mf`、`bundle`。两端一起更新。网格检查和打包共用一遍 STL 扫描，仅 3MF 和制造包保留索引并写入模型 XML。Runner 以流方式生成 ZIP，并逐项核对写入的字节数与 SHA-256。三角面上限、单位、顶点精度与检查标准不变。

从导出面板明确选择已保存版本与来源。制造包按一个来源生成，包含可编辑源、GLB 或 STEP 预览、毫米制 STL、3MF 和清单。清单记录工程、来源、版本、引擎、偏移、轴向、离散设置、文件摘要与实际检查。它是几何交付件，未包含拓竹设备配置或 G-code。网格检查覆盖边界、退化三角形、开放边与绕向。自交、壁厚、配合、公差、受力、材料、支撑、切片和设备兼容仍需单独检查。后续拓竹接口可消费已确认的版本与文件摘要，切片预览与发起打印应各自有明确操作。本次没有连接打印机。

真实引擎验收入口为 [probe.sh](../../services/desktop-app-worker/tests/probe.sh)。Pocket 01 使用 Blender 的 27 个对象和 80 × 30 × 5 mm 的 FreeCAD 板件。回归检查修改镜头环后其他 26 个对象保持不变，非法孔径不能改变已保存版本，解除左孔关联后，左右孔分别为 5.2 mm 和 4.2 mm。[原生插件探针](../../services/agent-runner/ts/tests/fixtures/creativity-3d/native-probe.ts)核对清单中四个文件的大小和 SHA-256，再从导出的 FCStd 复用原特征 ID，把左孔改到 5.4 mm，复核右孔和原始版本保持不变。重新导入的 STEP 应为一个带有两种孔径的实体，不含原生特征历史。测试使用临时工程、真实图形进程、浏览器和本地模型夹具，不调用远程模型。
