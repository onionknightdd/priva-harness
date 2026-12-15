# Priva 会话详情卡片

设计与实现 · 2026-12-15 · 示例中的数字、分支和模型仅用于说明布局。

**从别的会话切回来，先看到项目、工作进度和仓库状态。** 点当前步骤就地看计划，点文件、后台任务或变更，直接到工作区对应的位置。沿用截图里的右上角入口、紧凑行和分隔线。聊天和终端仍由原来的分段控件切换。

## 1. 用户会看到什么

### 桌面宽屏

```text
+----------+----------------------------------------------------------------------------+
| [会话栏] | 调整文件预览 [复制] [更多]                     [详情] [聊天|终端] [工作区] |
|          |                                             +----------------------------+ |
| > 当前   |       你  帮我修复预览跳动                  | priva-harness       [文件] | |
|          |                                             | [品牌图标]          Sonnet | |
|          |   Agent  已定位到滚动容器                   +----------------------------+ |
|          |          的高度计算问题。                   | 运行回归测试       2/4 [v] | |
|          |                                             | 后台任务      1 个运行中 > | |
|          |                                             +----------------------------+ |
|          |                                             | main -> origin/main 领先 2 | |
|          |          正在执行命令                       | 未提交变更  5 文件 +128 −32 > | |
|          |                                             +----------------------------+ |
|          |                                                                            |
|          |   [继续追问...                 模型  发送]                                 |
|          |    priva-harness   main           上下文                                   |
+----------+----------------------------------------------------------------------------+
```

- 「详情」使用 Lucide `LayoutList` 图标和「会话详情」提示，选中时保持浅底。右边依次是聊天／终端、工作区。卡片固定于聊天区右上角，用浅阴影与正文分层，切换已展开的会话时保留卡片。
- 每组默认最多两行。目录和当前步骤靠左，模型、进度和文件数靠右。只给能打开下一层的行加箭头。长路径保留末尾，长步骤保留开头，鼠标悬停和键盘聚焦能读全称。
- 常驻时在卡内展开计划，收起聊天底部重复的任务计划浮钮。详情收起后恢复原浮钮。保留输入框下方的目录、分支和上下文环，方便发送前核对目标。

### 工作区展开或桌面宽度不足

```text
[标题] [更多]                 [详情] [聊天|终端] | 工作区      [放大] [关闭]
                    +-------------------------+ | [文件] [Git]
  对话正文          | 项目 / 当前模型         | | [变更] [历史]
                    | 当前步骤 / 后台任务     | |
                    | 分支 / 未提交变更     > | | 暂存区和工作树
                    +-------------------------+ |
           点击变更 -> 关闭弹层 -> 定位同一仓库的 Git 变更列表
```

详情默认折叠，点击按钮向下弹出，右对齐。按 Esc 或点外部关闭。打开工作区时不自动弹出详情，关闭工作区后恢复之前的常驻偏好。终端视图也用按需弹层，给终端保留原来的列宽。

### 手机

```text
+-------------------------------+    +-------------------------------+
| [菜单] 标题 [更多] [工作区]   |    | [菜单] 标题 [更多] [工作区]   |
|              +--------------+ |    |   对话正文                    |
|              | 会话详情   > | |    |                               |
|              | 复制会话 ID  | |    +-------------------------------+
|              | ...          | |    | 会话详情               [关闭] |
|              +--------------+ |    | priva-harness          [文件] |
|                               |    | [品牌图标]             Sonnet |
|   对话正文                    |    | 运行回归测试          2/4 [v] |
|                               |    | 后台任务         1 个运行中 > |
|                               |    | main -> origin/main    领先 2 |
| [输入框              发送]    |    | 未提交变更 5 文件 +128 −32 > |
+-------------------------------+    +-------------------------------+
```

菜单收起后打开底部面板。跳到文件或任务前先关闭详情，避免两层抽屉同时占用焦点。返回时保留聊天滚动位置。桌面页头极窄时，也将入口收到已有「更多」菜单中。

### 同一张卡的两种状态

```text
普通目录，有任务计划              Git 仓库，无活动任务
+----------------------------+    +----------------------------+
| 调研报告            [文件] |    | priva-harness       [文件] |
| [品牌图标]          Sonnet |    | [品牌图标]          Sonnet |
+----------------------------+    +----------------------------+
| 核对三份报价       1/3 [v] |    | a1b2c3d        HEAD 已分离 |
+----------------------------+    | 工作树干净                 |
                                  +----------------------------+
```

空白页和未发送的草稿保留选目录和模型入口，隐藏详情。首条消息发出后，宽屏聊天立即展开详情，窄屏和手机保留手动入口。收到会话 ID 时沿用当前开合状态。没有任务时整组消失。非仓库隐藏 Git 组，读取失败显示「重试获取 Git 状态」。初次加载保留紧凑占位，避免闪现「工作树干净」。

## 2. 首版内容和点击去向

| Before（现有入口） | After（详情卡） | Why（用途） |
| --- | --- | --- |
| 输入框下方的工作目录 | 项目目录名，尾部文件夹按钮定位到会话目录 | 即使文件浏览器已浏览到别处，也能回到当前项目 |
| 侧栏的运行环境和输入框的模型 | 左侧只显示品牌图标，模型名靠右。悬停提示和读屏标签保留运行环境名称 | 收起侧栏后仍能确认由哪个 Agent 和模型处理下一条消息 |
| 聊天下方的任务进度浮钮 | 当前步骤 + 已完成数/总数，点开完整计划 | 用户无需先打开清单才能知道进行到哪一步 |
| 工作区的「任务和活动」 | 有活跃任务时显示数量和状态，点击进入本会话的后台任务列表 | 主回复结束后仍能找到在跑的工作 |
| 输入框下方的本地分支 | 本地分支、实际跟踪的上游、非零领先或落后数 | 可以看出本地和上游的关系，避免暗示自动同步 |
| 文件浏览器中的 Git 变更页 | 「未提交变更 · 5 个文件 · +128 −32」，点击直达变更列表。冲突时优先提示「5 个文件，1 个冲突」 | 让摘要和打开后的列表有相同的统计范围 |

任务计划取第一项进行中的步骤，其次是第一项待办。计划完成时显示「任务已完成 4/4」。后台任务按状态单独计数，例如「1 个运行中 1 个已暂停」。子 Agent 如果同时也是后台任务，只按后台任务 ID 计一次。每个来源没有数据时直接省略，不让模型额外生成摘要。

**Git 数字的含义要写清。** 例如打开会话前已有 3 个文件改动，Agent 又改了另外 2 个，卡片显示「未提交变更 · 5 个文件」。这 5 个文件属于整个工作树。切到同一工作树里的另一会话，列表应一致。已暂存又继续修改的同一路径在两个分组中出现，摘要只计一次。无上游时省掉箭头和领先数，分离 HEAD 用短提交号，尚无提交的仓库保留分支名。

## 3. T3 Code 的实现依据

本次阅读的 [T3 Code 源码快照](https://github.com/pingdotgg/t3code/tree/a4eb11a6a2d85af7295838f3bbadacd1de7293c7) 为 `a4eb11a`。截图用于比对视觉和操作，下面的组件行为来自 T3 Code。

```text
PanelLayoutControls   [Thread details]  [Terminal]  [Right panel]
                            |
                            v
ThreadDetailsPanel --> ThreadDetailsCard <-- ChatCanvas 测量可用空间
                            |
                       ThreadDetailsBlocks
                            +-- 环境、目录、编辑器、项目脚本
                            +-- 分支、PR、Git 操作、变更
                            +-- 服务、自动化、关联对话
                            +-- 可选的任务、用量、上下文、机器负载
```

| 设计依据 | 源码 |
| --- | --- |
| 三个开关可以独立使用。每个会话分别保存常驻和弹层的打开状态，默认常驻开、弹层关 | [PanelLayoutControls](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/components/chat/PanelLayoutControls.tsx#L67-L167)、[rightPanelStore](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/rightPanelStore.ts#L335-L338) |
| 卡宽为 17.5rem。根据剩余宽度、可用高度和预览遮挡选择位置，高度紧张时分三级精简内容 | [样式](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/index.css#L143-L145)、[布局计算](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/components/chat/threadDetailsCardLayout.ts#L4-L54)、[卡片](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/components/chat/ThreadDetailsCard.tsx#L42-L76) |
| 环境与 Git 能力决定哪些行显示。可自定义显隐和顺序，任务、用量、上下文与机器负载默认关 | [可见性与默认值](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/components/chat/threadDetailsItems.ts#L5-L39)、[内容组合](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/components/chat/ThreadDetailsPanel.tsx#L189-L342)、[用户指南](https://t3.codes/docs/thread-sidebar#usage-limits-subagents-and-thread-details) |
| 当前步骤和完成数可以在一行内读完，点开才看完整清单 | [ThreadDetailsTasks](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/components/chat/ThreadDetailsTasks.tsx#L27-L98) |
| 增删行数优先采用差异页所选基准的文件统计，也能显示相对 HEAD 的未提交变更。上游分支和比较基准含义不同 | [变更预览](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/components/GitActionsControl.tsx#L1075-L1109)、[统计逻辑](https://github.com/pingdotgg/t3code/blob/a4eb11a6a2d85af7295838f3bbadacd1de7293c7/apps/web/src/components/GitActionsControl.logic.ts#L682-L735) |

## 4. 接入 Priva

```text
AgentChatHeader [详情] -> 显示状态 -> 同一份详情内容 -> 常驻 / Popover / Sheet
                                          ^
ActiveSession + Harness + 模型 ------------+
会话计划 + 后台任务 ------------------------+
会话 cwd -> GitSummary --------------------+

项目文件   -> 工作区 / 文件 -> 会话 cwd
后台任务   -> 工作区 / 任务和活动 -> 本会话列表
未提交变更 -> 工作区 / 文件 -> 会话 cwd -> Git / 变更
```

### 布局与交互

- 在 [AgentChatHeader](../../agent-ui/src/features/agent-message/components/agent-chat-header.tsx) 加入口，复用现有 [Popover](../../agent-ui/src/components/ui/popover.tsx)、[Sheet](../../agent-ui/src/components/ui/sheet.tsx) 和折叠控件。沿用共享颜色、圆角、焦点环和弹层动效。桌面行高 33px，手机行高至少 44px。数字等宽，状态有文字，减少动态效果时立即切换。
- 以扣除左右栏后的可用宽度判断。以 16px 根字号估算，左侧刻度余量 64 + 正文 768 + 间距 32 + 卡片 280 + 右边距 16 = 1160px。按根字号与容器测量，足够容纳整列才默认常驻。正文与输入框共用同一条中心线，空间足够时保持原位。卡片高度受聊天可用高度限制，展开长计划只在卡内滚动。
- 常驻开关按会话记忆，临时弹层切换会话即关闭。关闭返回触发器，跳转时将焦点交给目标列表。切换模式或刷新数据不抢输入焦点、不触发跟随滚动。

### 数据与导航

1. [AgentMessagePage](../../agent-ui/src/features/agent-message/agent-message-page.tsx) 已有会话目录、运行环境、模型引用与消息。复用输入框的模型名称规则，未解析出模型时只显示运行环境。只向详情传必要状态，避免让整个页头订阅流式消息。
2. [任务计划](../../agent-ui/src/features/agent-message/task-plan.ts) 与[现有浮钮](../../agent-ui/src/features/agent-message/components/task-plan-popover.tsx)共用一次计算。按运行环境和会话 ID 读[后台任务](../../agent-ui/src/features/agent-message/background-task-store.ts)。在[任务导航](../../agent-ui/src/features/workspace/workspace-workflow-context.tsx)中回到列表时，清掉旧的 Agent 或工作流详情目标。
3. [工作树摘要](../architecture/project-git-status.md#会话详情的工作树摘要)提供上游、领先落后、文件数、冲突数和增删行数。展开卡片时与输入框共享一次请求，收起后恢复轻量分支读取。行数统计相对 HEAD 的净变更，首次提交前与空树比较。二进制文件只计文件数，部分未跟踪文件超出统计上限时用星号提示。
4. [工作区](../../agent-ui/src/features/workspace/workspace-files-context.tsx)现有打开文件操作会预览具体文件。目录和 Git 变更的跳转由会话详情发起，交给[文件浏览器](../../agent-ui/src/features/file-browser/file-browser-page.tsx)处理。先定位到会话目录，确认仓库匹配，再将 [Git 面板](../../agent-ui/src/features/file-browser/components/file-git-workspace.tsx)切到变更列表。即使上次停在历史、另一仓库或窄屏预览，也要落回正确列表。保留已打开的文件标签。

## 5. 哪些内容值得后续加入

优先考虑**最近产物**。写文档、做视频或建模时，用户可以从详情直接回到上次编辑的文件。只显示能确认归属且能重新打开的产物。可以先从已有会话关联的[白板](../../agent-ui/src/features/workspace/workspace-whiteboard-context.tsx)和[视频工程](../../agent-ui/src/features/workspace/workspace-motion-context.ts)开始。

```text
[最近产物]  路演初稿.pptx  >  -> 文件预览
            片头动画       >  -> 视频工程
            展台布局       >  -> 白板 / 3D 对应工程
```

- **项目脚本和在编辑器打开**。等有项目级脚本配置和执行入口、能确定目标机器及本地路径映射后再提供。浏览器连接远端 Runner 时，不能用访问页面的电脑名代替运行环境。
- **提交和推送**。按[现有 Git 交互约定](../front-end-desgin.md#文件--git-双视图)，继续由终端处理。分支切换、暂存和查看差异沿用 Git 页面。
- **上下文、用量和工具日志**。输入框已有上下文环，消息区已有运行状态和工具过程。先保留这些入口，等内容增多再考虑 T3 的自定义显隐与拖动排序。

## 6. 实施后的验收场景

```text
空白草稿 -> 首次发送 -> 宽屏立即展开 -> 手动收起 -> 绑定会话 ID 后保持收起
同目录会话 A -> 会话 B -> 保留卡片和 Git 数字 -> 原位刷新
宽屏常驻 -> 点变更 -> 工作区打开 -> 关工作区 -> 恢复原偏好
计划更新 -> 主回复完成 -> 后台任务仍可见 -> 点开任务列表
仓库 A 加载中 -> 切到普通目录 B -> A 的结果迟到 -> B 仍无 Git 组
手机更多 -> 会话详情 -> 项目目录 -> 返回对话 -> 保留阅读位置
```

另检查中文与英文、深浅色、键盘和减少动态效果。覆盖部分暂存、重命名、冲突、无上游、分离 HEAD、初始仓库、读取失败重试以及工作区拖动跨越临界宽度。验证方式见[前端规范](../front-end-desgin.md#会话详情)。
