# 前端组件与设计规范

本文件是前端规范、组件查找入口和开发验证命令的统一维护位置，由根目录
[AGENTS.md](../AGENTS.md) 强制引用。文件名沿用项目约定的 `front-end-desgin.md`。

盘点日期：2026-09-08。范围为当前工作区的 `agent-ui/src/`，包含尚未提交的
Resources / 上传相关实现。结论来自组件源码、业务调用点、主入口的导入关系、
依赖和 registry 配置；没有进行逐屏浏览器视觉验收。

“现行规范”保留从 `AGENTS.md` 迁入的要求；“现状”描述代码；“建议”是后续
收敛方向。已经实施的选型单列记录，优先于初次盘点时的建议。

- [现行前端规范](#frontend-implementation)
- [布局沟通与审批](#layout-approval)
- [现有风格与组件来源](#current-baseline)
- [按组件类型查找](#component-catalog)
- [统一选型建议](#recommendations)
- [开发与验证命令](#development-and-verification)

## Frontend implementation

以下条款从根目录 `AGENTS.md` 原样迁入，继续生效。

- All frontend work must use a consistent `shadcn/ui` visual language and
  component style across every screen and feature.
- Reuse and compose `shadcn/ui` components and primitives before creating
  custom equivalents. Extend them only when the product requirement cannot be
  met through composition.
- Define colors, typography, spacing, radii, and other visual decisions through
  shared theme tokens. Do not introduce isolated styles that diverge from the
  established design system.
- Use shadcn/ui for foundational UI components and visual structure.
- Prefer Animate UI for ready-made animated components that satisfy the product
  requirement.
- Use Motion for custom React interactions, gestures, and component-level state
  transitions.
- Reserve GSAP for the small number of complex scroll-driven or timeline-based
  animations that Motion does not express clearly.
- Every user-facing frontend implementation must include purposeful motion.
  Motion should clarify hierarchy, state changes, or user feedback rather than
  serve as decoration alone.
- Keep animation behavior consistent and reusable. Scope animation timelines
  and contexts to component lifecycles and clean them up when components
  unmount.
- Respect `prefers-reduced-motion` and provide a usable reduced-motion or
  no-motion experience without removing access to content or functionality.
- Preserve responsive behavior, keyboard navigation, visible focus states, and
  semantic accessibility while styling and animating interfaces.

### 已实施的组件选型

2026-10-16：按用户指定，所有现有布尔开关改为
[BeUI Switch](../agent-ui/src/components/motion/switch.tsx)。单独使用时轨道 48 × 28px、
滑块 20px。和 20px 图标按钮或 `text-sm` 并排时用 `size="sm"`（34 × 20px 轨道、
14px 滑块）。开启轨道使用 BeUI 原色 `#0285f7`，浅色和深色相同，不读取项目
`primary`。关闭轨道读取 `muted-foreground/60`，滑块读取 `background`。拇指使用重弹簧（stiffness 800、damping 80、mass 4），按下时缩放到
0.9；减少动态效果时动画时长为 0，并关闭按压缩放和禁用抖动。组件始终受控，画面以
调用方的 `checked` 为准，服务端保存完成前不提前翻转。

```text
输入建议 / Skill / MCP 服务 / MCP 工具 / 工具表单布尔项
                    |
                    v
components/motion/switch.tsx -> BeUI + Motion
```

本地在上游之外保留可选 `id`、`aria-invalid`、`aria-describedby`、`onBlur` 和
`onFocus`，让设置项标签和 MCP 工具表单继续关联到同一个按钮。`className` 仍加在外层，
资源页保存中的开关通过它保持按钮不淡化、指针不变。旧 Animate UI Switch 和
`toggle-active` token 已移除，不建立兼容转发入口。

模型设置里的默认 profile 不使用 Switch。左侧 profile 列表用
[BeUI Radio](../agent-ui/src/components/motion/radio.tsx) 的无描述样式选择默认项：
圆点与名称同一行，圆点为 14px，与 `text-sm` 字号一致，不传 `description`。点圆点只更新默认项，不重载编辑区；点名称只打开编辑。
选中圆点和边框使用 BeUI 原色 `#0285f7`。正在编辑的 profile 若是默认项，详情标题右侧显示「默认」Badge。

```text
Profiles                         |  Profile B  [默认]
( ) icon  Profile A              |
(•) icon  Profile B              |
```

文件预览的 Tabs 表达多项模式选择，主题、语言和工作区按钮也有各自用途；
它们不属于布尔开关。新建同类布尔开关使用上述入口。

安装命令（在 `agent-ui/`）：

```sh
npx shadcn add @beui/switch
```

上游说明见 [BeUI Switch](https://beui.dev/components/motion/switch)。安装时保留现有
`lib/utils.ts`。再次安装或升级时须审阅差异，保留上述本地字段，并运行下面的 Switch
浏览器检查。

2026-10-16：过程状态里的计数按片段更新。状态行、diff 的 `+N` / `−N`、workflow 和 Agent 卡片上的阶段、Agent、百分比、token、工具次数和尝试次数，只让变化的数字或新出现的文字走 [TextCascade](../agent-ui/src/components/motion/text-cascade.tsx)。同一句里没变的字保持不动。思考耗时和 workflow 耗时仍是普通文本，不级联。第一次画出来的数字不播放进入动画；所在区域已经显示之后新出现的片段才级联进入。状态行的 shimmer 加在整句上。执行中前缀是「已运行 Xm Ys」，结束后和重放是「用时 Xm Ys」；运行时钟本身不级联。

2026-10-17：状态短语替换时，`StableText` 通过 `AnimatePresence` 保留退出片段，
以共享 `SPRING_SWAP` 淡出，与新文字的级联进入重叠，避免「正在读取 → 已读取」
中间闪空。退出片段脱离布局；同一片段的改词始终复用 `TextCascade`，不再先渲染
空字符串。未变化的片段和计时保持原位。辅助技术只读取一份当前完整文案，
减少动态效果时立即更新，不保留旧文案。

```text
旧短语可见 -> 旧短语淡出 + 新短语级联进入 -> 仅新短语
```

主聊天的 `TurnClock` 和过程摘要的 `ProcessElapsedText` 各自独立更新时钟。隐藏过程标题时
不创建摘要计时器。统计仅在工具名称、状态或后台任务状态变化时重算。正文和工具输出
流式更新不触发统计渲染，统计计数不再排序。`TextCascade` 静止时保留普通文本，
切换时临时拆成字符，由浏览器执行位移、透明度和模糊动画，结束后释放字符节点。
保持原有弹簧、错峰时间和新旧文字重叠；连续更新不重启已退出中的文字，恢复动态
效果也不重新隐藏当前文字。

```text
时钟变化 -> 仅更新计时文字
工具状态变化 -> 更新统计 -> 变化片段播放 Text Cascade
静止文字 -> 普通文本节点
切换结束 -> 清理临时动画节点
```

在开发服务器打开 `/tests/features/agent-message/status-line-browser.html`，点击
**Run status line checks**，逐帧检查运行到完成、数字变化、新增类别、混合工具、
连续更新、旧文字清理及可访问文案。追加 `?zh&dark&reduced-motion` 检查中文深色和
减少动态效果；页面包含窄容器样例，不连接实际模型或修改用户会话。

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/process-status.test.ts agent-ui/tests/features/agent-message/process-status-text.test.tsx agent-ui/tests/features/agent-message/stable-text.test.tsx
```

### 层级、明度与菜单滑动高亮（2026-11-12）

一轮只改共享 token 和基础组件的精修，不改任何页面布局。

**层级阴影。** `shadow-2xs … shadow-xl` 由 [index.css](../agent-ui/src/index.css) 的
`--elevation-*` 提供，浅色和深色各一套；每一级是「贴边的接触阴影 + 大范围环境阴影」
叠加。组件只选级别，不写自定义阴影：

```text
xs  控件（输入框、outline / 实心按钮）
sm  凸起的小块（Tabs 滑块、标尺卡片）
md  锚定弹层（菜单、Popover、Select、Combobox、HoverCard）
lg  子菜单、Sheet、悬浮面板
xl  脱离锚点的浮层
modal  Dialog / AlertDialog（现为默认，调用方不再单独传 shadow-modal）
```

遮罩使用 `bg-scrim`：浅色 14%，深色 48%（原先两种主题都是 10%，深色下几乎看不出层次）。

**明度方向。** 悬停和按下总是朝「离开所在表面」的方向变化。深色主题里 popover 是最亮
的一层，不透明的 `accent` 会让悬停行变暗，所以 `.dark .bg-popover` 内 `--accent` 改为
`oklch(1 0 0 / 9%)`，悬停行变亮。Button 各 variant 增加 `active:` 明度一档（悬停一档、
按下再一档），实心按钮加 `shadow-xs` 和 1px 顶部高光；Input / Textarea / SelectTrigger
悬停时边框加深到 `foreground/25`，聚焦和错误态不受影响。

**菜单滑动高亮。** `ui/dropdown-menu`、`ui/context-menu`、`ui/select`、`ui/combobox`
共用 [useMenuGlide](../agent-ui/src/components/motion/menu-glide.ts)：Base UI 用
`data-highlighted` 标记当前行，hook 用 MutationObserver 把该行的盒子写进容器的
`--menu-glide-*` 变量，`[data-menu-glide]::before` 负责绘制和过渡。只在高亮行变化时
执行，不触发 React 渲染，也没有逐帧循环。

```text
指针 / 键盘 -> Base UI 设置 data-highlighted
            -> MutationObserver -> --menu-glide-top/left/width/height
            -> ::before 140ms 滑到新行（首行直接落位并淡入）
无高亮 90ms 后 -> idle，淡出（跨过分隔线和行间空隙时不闪）
destructive 行 -> 保留自己的红色底，不显示滑块
prefers-reduced-motion -> 规则不生效，行保持静态 accent 底色
```

行的静态底色改读 `--menu-item-highlight`（滑块生效时为透明，否则回落到 `accent`）。
调用方自己覆盖 `focus:bg-*` 的行不受影响。不是「一行一项」的列表用
`<ComboboxList glide={false}>` 关闭（会话标签筛选的 chip 列表）。附件菜单
（Animate UI Menu）的外框同步改为 `ring-1 ring-foreground/10`，与通用菜单一致。

曾尝试纯 CSS anchor positioning（`anchor-name` 跟随高亮行）：位置能解析，但锚点换到
另一个元素时 Chrome 不会为 `anchor()` 的结果启动过渡，因此没有采用。

**视图切换。** 用量、Skills、MCP 在主列里互相替换时，外层按视图加 key 的
容器播放一次 `view-enter`（上移 6px + 淡入，260ms）。Chat 有自己的 composer 停靠动画，
不参与。

**全局细节。** `body` 使用 `antialiased`；滚动条统一为细条并读取 `foreground` 22%
（macOS 仍是覆盖式滚动条）；按钮、链接、tab、菜单项设 `touch-action: manipulation`，
触屏点击不再等待双击缩放判定；Badge、Progress 的 `transition-all` 收窄到实际变化的属性。

**Tabs 与悬浮控件。** 三套 Tabs（`assistant-ui/tabs`、Animate UI Radix Tabs、
`motion/tabs` 的 segment）的触发器统一为 `transition-[color,scale]` 200ms，按下缩放到
0.97，与 Button 的按压语言一致；资源 Tabs 补上悬停变色。回到最新消息的按钮悬浮在内容
之上，加 `shadow-sm`、背景色过渡和按下缩放（原先自带的 transition 覆盖了 Button 的
反馈）。InputGroup 悬停时边框与 Input 一样加深。ChatComposer 外壳按 2026-09-12 的约定
保持不变：聚焦时不改边框和阴影。

回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/components/motion/menu-glide.test.tsx
```

### 动效分层与公共入口（2026-11-12）

GSAP 原先用于 15 个模块，逐一核对后全部是一次性的补间（淡入上移、图标回弹、旋转一圈、
拖动指示线加粗），没有一处用到 timeline 或滚动驱动，因此全部迁出并移除了 `gsap` 依赖。
上面「Reserve GSAP for…」的规则不变：出现真正的复杂时间线或滚动场景时再装回。

选哪一层，按「动效由什么驱动」判断：

```text
状态 / 属性变化（hover、open、active、data-*）
  -> CSS transition              popup-motion.ts、surfaces.tsx、index.css
一次性反馈（挂载后入场、点击确认、内容切换后重播）
  -> lib/motion-effects.ts       playEnter / playControlPop / playMotion（WAAPI）
跨元素共享布局、手势、弹簧、进出场编排（AnimatePresence、layoutId）
  -> Motion                      ease.ts 的 SPRING_* 与 EASE_*
复杂时间线 / 滚动驱动
  -> GSAP                        当前无此场景，未安装
```

公共入口：

| 入口 | 负责 | 使用方 |
| --- | --- | --- |
| [lib/ease.ts](../agent-ui/src/lib/ease.ts) | 缓动曲线与弹簧参数 | 所有 Motion 组件；`EASE_OUT_CSS` 供 CSS / WAAPI |
| [lib/popup-motion.ts](../agent-ui/src/lib/popup-motion.ts) | Base UI 弹层的进出场 class | 菜单、Popover、Select、Combobox、Dialog、Sheet、Tooltip |
| [lib/surfaces.tsx](../agent-ui/src/lib/surfaces.tsx) | 按压、焦点环、图标 / 文案交换、折叠面板 class | 自定义可交互表面 |
| [lib/motion-effects.ts](../agent-ui/src/lib/motion-effects.ts) | 一次性补间；自带 reduced-motion 判断，返回取消函数，可直接作为 effect 的清理 | 入场、点击回弹、刷新旋转、错误提示滑入 |
| [motion/menu-glide.ts](../agent-ui/src/components/motion/menu-glide.ts) | Base UI 菜单 / 列表的行间滑动高亮 | dropdown-menu、context-menu、select、combobox |
| [motion/menu-highlight-transition.ts](../agent-ui/src/components/motion/menu-highlight-transition.ts) | Motion 滑动高亮的弹簧 | 侧栏、文件树、Slash 菜单 |

`motion-effects` 直接用 Web Animations API 而不是 Motion 的 `animate()`：这些补间只动
`opacity` / `translate` / `scale` / `rotate`，由合成器线程执行，结束后不在元素上留下
内联样式（Motion 的 `animate()` 会留下终值，GSAP 需要 `clearProps`），因此不会盖住
Tailwind 的 hover / group 状态类。四个文件里各自复制的 `animateControl` 合并为
`playControlPop`。

```text
迁移前（GSAP）                         迁移后
侧栏页脚淡入 / Harness logo            playEnter / playMotion
Harness 菜单项逐个入场                 playEnter（stagger 45ms）
语言按钮文字回弹                       playMotion
文件浏览器地址栏切换                   Motion opacity（160ms）
文件树显隐                             分栏联动 240ms / 浮层平移 200ms
文件树并排与悬浮切换                   树宽、预览左缘与阴影同步过渡 240ms
路径菜单、模型菜单搜索结果             playEnter（stagger 15ms）
表单错误提示                           playEnter
文件树刷新                             请求期间旋转，减少动态效果时静止
侧栏拖动指示线加粗                     CSS transition（scale）
```

主题按钮改用 `ui/button` 的 `buttonVariants`（`icon-sm`，32px），与旁边的语言按钮同一套
尺寸、焦点环和按压反馈。Animate UI 的 `components/buttons/icon.tsx`、
`primitives/buttons/button.tsx`、`primitives/effects/particles.tsx` 不再有引用，已删除。
文件浏览器整页、预览正文及文件标签关闭时直接切换，保持阅读位置稳定。

回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/lib/motion-effects.test.ts
```

### 手机宽度下的 Chat 与用量页（2026-11-12 已确认）

按用户确认的线框实现，桌面布局不变。

```text
A. Chat 输入框外壳宽度 < 540px 时固定两行，手机和分栏使用同一条件
+----------------------------------+
| 继续追问…                        |
| +             模型 v    停止  发送 |
+----------------------------------+

B. 用量概览（< md）：首张卡片独占一行，日期区间占满宽度
[日期区间                ]
[总 Token（整行）         ]
[命中率     ][会话       ]
[单日最高   ][最长连续   ]

C. Chat 页头（手机）：复制会话 ID 收进「更多」菜单
[≡] 标题…   ⋯   [💬|⌨] [▯]
            └─ 复制会话 ID / 置顶 / 归档 / 删除
```

A 按 composer 外壳自身的宽度判断（`COMPOSER_SINGLE_LINE_MIN_WIDTH`），不是视口宽度，
所以 768px 平板在侧栏展开时同样走两行。C 的菜单项点击后不关闭菜单，原位显示「已复制」
或失败文案；按钮与菜单项共用 `useSessionIdCopy`。另外，手机上在侧栏选择会话后侧栏会
自动收起（此前只有导航项会收起）。

在 390px 视口检查：会话页 composer 为两行且占位文字完整；页头「更多」菜单首项为复制
会话 ID；用量页首卡整行、日期选择器与卡片同宽；1440px 下 composer 仍为单行、复制按钮
仍在页头。

### Tab 与侧栏底色

2026-09-09：按用户确认，以下背景色仅用于浅色主题。Tab 修改整组标签栏的底色；
通用 Tabs 的所有变体和 Skill 预览 Tabs 共用 `tabs-background`。
主侧栏和工作区侧栏统一底色，选中项使用 `sidebar-active`，悬浮使用 `sidebar-accent`。
深色主题保留各组件原有配色。

2026-09-10：Workspace 标签栏在浅色和深色主题下均使用透明背景。

```text
TabsList / Animate UI TabsList
  -> tabs-background: rgb(229, 229, 229)  #E5E5E5
Workspace tab bar
  -> transparent
Main sidebar / Workspace sidebar
  -> sidebar: rgb(245, 245, 245)          #F5F5F5
  -> sidebar-active: rgb(229, 229, 229)   #E5E5E5
  -> sidebar-accent: rgb(239, 240, 240)   #EFF0F0
```

### 侧栏品牌与 harness 标识

品牌标题右侧显示 `(Beta)`，使用 `text-xs`（12px）、正常字重和
`text-muted-foreground/60` 三级文本色，与标题基线对齐。
下方显示 `Powered by: {图标 + harness 名称}`，整行使用三级文本色，字号从
`text-sm`（14px）降为 `text-xs`（12px）。中英文界面均保留上述英文标识。
品牌名称在空间不足时单行截断。harness 标识按 `Powered by:` 后的实际剩余宽度显示：
能放下完整图标、间距和名称时显示 `icon + name`，不足时仅显示图标，名称不使用省略号。
拖动侧栏、切换 harness、语言或字体变化时重新测量；隐藏的完整标识始终参与测量，
避免名称收起后反复展开。Tooltip 与按钮的可访问名称保留完整 harness 名称。
名称收放与 ChatComposer model selector 共用
`components/motion/collapsing-inline.tsx`：网格宽度和透明度使用 280ms / `EASE_OUT` 过渡，
可反向中断，减少动态效果时立即切换。切换 harness 本身沿用原有的 180ms 淡入 / 位移动效。

主 Sidebar 的默认展开宽度按所有可选 harness 中最宽的完整标识计算，包含 `Powered by:`、
图标、名称和间距，并加上品牌图标、内边距、边框与收起按钮所需的实际宽度；切换 harness
不会改变默认宽度。测量随字体或语言变化更新，并遵循现有 180–384px 展开范围。
仅未手动设置宽度时使用此默认值，已保存和本次拖动的宽度优先；自动测量不写入宽度 cookie。
拖动、折叠和展开过渡期间暂停默认宽度测量。移动端保持现有抽屉宽度；设置页与 Workspace
继续使用各自的尺寸设置。

收起时隐藏品牌标题与 harness 文本，品牌 logo 使用不收缩的 32px 容器；按钮内部
取消图文间距并水平居中，与菜单图标保持同一条中心线。

Harness 选择菜单仅保留 Pi 和 Claude Agent SDK，移除 DeepSeek Harness 占位项。
默认 harness 为 Claude；偏好缺失或无有效最近使用记录时也使用 Claude。
有效的已保存偏好仍优先。
菜单 Item 上下内边距各增加 4px。原有 `xs` 菜单样式中的 `p-0` 覆盖了 `py-2`，
浏览器实际上下内边距为 0px；此处用菜单内的 `p-1 px-3` 覆盖，将上下内边距设为
4px、左右保持 12px。普通、悬停与选中态共用这一尺寸，悬停时保持列表位置稳定。

```text
[品牌图标] Agent Workshop (Beta)    [收起]
           Powered by: [图标] 名称
窄宽度     Powered by: [图标]
           点击 -> harness 选择菜单
                   +--------------------------------+
                   | Pi / Claude Agent SDK          |
                   | 每项上下内边距 4px（各 +4px）  |
                   +--------------------------------+

收起       [品牌图标]
           [菜单图标]
           [菜单图标]
              ^ 同一水平中心位置
```

### Claude Agent / Code 模式（2026-09-23）

侧栏现有模式 Tabs 绑定会话状态，仅 Claude 显示，Pi 隐藏 Tabs 和问号。
新会话默认 Agent，发送首条消息后即锁定；尚未建立会话的启动失败恢复可选状态。
既有会话、分支、原生换绑和重连采用服务端模式。要切换模式需新建对话。
问号使用共享 Dialog，点击展示 Agent / Code 对比表，锁定状态仍可查看帮助。
2026-09-24：锁定时 Agent / Code 两项文字与图标均置灰，并停止鼠标交互；共享
`TabsTrigger` 使用 Base UI 的 `data-disabled` 状态匹配禁用样式。保留当前模式指示，
首次启动失败或新建对话后恢复正常外观。

```text
Claude 侧栏                         Dialog
[ Agent | Code ] [?] ------------> 对比项 | Agent | Code
                                   任务 / 指引 / 工具 / 能力 / 权限
Pi：整行隐藏                       会话模式固定说明       [关闭]
会话锁定 -> [ Agent disabled | Code disabled ] [? 可用]
```

Tabs 沿用共享滑块和激活图标动效；窄侧栏压缩 Tabs 宽度并隐藏装饰图标，保留完整
模式文字及问号；图标折叠栏隐藏整行。Dialog 使用共享弹层动效、主题和焦点管理，
桌面最大 560px，移动端保留两侧 16px，三列表格换行，超出高度内部滚动。
键盘 Enter 打开、Escape 关闭后返回问号，减少动态效果沿用共享组件规则。

### 焦点框与用户消息底色

2026-09-10：应用焦点框统一使用 `ring-inset`，包括共享 `focusRing`、基础组件、
组合输入框的 `focus-within` / `has-focus-visible` 容器，以及独立可聚焦区域。
焦点框不再叠加向外的 ring offset 或 outline；保留现有宽度、颜色和过渡。
可视化沙箱内置按钮用等效的 inset box-shadow 绘制焦点框。

2026-09-12：按用户要求，ChatComposer 输入区域不显示焦点环，聚焦时保持普通边框
和阴影。附件、模型选择、发送等按钮仍保留各自的键盘焦点反馈；此调整只作用于
`AgentMessageComposer` 外壳，不修改共享 InputGroup。

用户消息气泡读取 `user-message` token：浅色为 `rgb(234, 243, 253)`（`#EAF3FD`），
深色为 `rgb(34, 61, 114)`（`#223D72`）。深色弹出菜单共用 `popover` token，
统一为 `rgb(53, 53, 53)`（`#353535`），覆盖下拉 / 右键 / 选择菜单、Popover、
附件菜单与 Slash 命令菜单。

```text
Keyboard focus -> ring-inset
User MessageContent -> user-message -> light: #EAF3FD
                                   -> dark: #223D72
Dark popup menus -> popover -> #353535
```

用户消息正文超过实际排版的 5 行时，默认只显示前 5 行。第 5 行覆盖向气泡底色
渐变的遮罩，“展开”按钮右对齐并使用二级文本颜色；点击才展示完整正文。展开后整个气泡最高为
可见视口的一半，正文在内部滚动，底部保留“收起”。滚动区域使用稳定 gutter，正文
右侧另留 12px，兼顾常驻和浮动滚动条。附件仍显示在正文前，行内选区引用保持完整。
宽度变化时重新测量换行，各消息独立保存展开状态，展开时沿用线程的顶部定位逻辑。
高度和箭头使用共享 `EASE_OUT`（展开 180ms、收起 120ms）；键盘触发和减少动态效果
直接切换状态。

```text
折叠                          展开（整个气泡 <= 半屏）
+------------------------+    +------------------------+
| 正文第 1–4 行          |    | 完整正文            |  |
| 第5行渐变遮罩 [展开 v] | -> | ...       12px 留白 |# |
+------------------------+    |               [收起 ^] |
                              +------------------------+
```

### Agent 页头会话名称与输出落点

2026-09-14：页头会话名称按文本实际宽度显示，最大为 160px；超过上限时使用“……”
作为后缀，短名称保持完整，旁边的操作按钮随名称宽度收紧。Tooltip 和可访问名称保留
完整标题，双击后仍使用原来的重命名输入框。截断始终使用 160px 上限测量，切换到长
名称时不会受上一条短名称的宽度限制。
按实际字体宽度测量完整名称与带后缀的候选文本，只在完整字素边界截断；中文、组合字符
和 emoji 不会显示半截。名称或字体尺寸变化后重新测量，隐藏测量文本不参与布局。

消息列表由 `FollowLatestMessage` 自动跟随滚动至末尾，`ThreadEndSpacer` 预留
扣除页头后有效阅读区域高度的 50%。内容足够高时，最新消息容器底边位于该区域中线。
内容较短时仍从顶部排列，底边可能更靠上。该区域位于页头下、输入框上，输入框高度
变化也会改变落点。用户上滚后暂停跟随，回到滚动底部或点击向下按钮恢复。从
ChatComposer 发出一条用户消息时重新跟随，并定位到这次发送后的最新消息。跟随用
sine in-out 滑过去，大约 480–860ms，起止都放慢；滚动中的内容长高会纳入同一次滑动。
减少动态效果、打开会话和用户滚轮或触摸时立即停止。

2026-10-17：自动跟随与「回到底部」按钮统一由
[`FollowLatestMessage`](../agent-ui/src/features/agent-message/components/follow-latest-message.tsx)
控制，继续使用上述平滑曲线。消息列表关闭组件库的 `autoScroll`，turn 不再设置
`scrollAnchor`，避免组件库先跳到底或重定位新 turn，下一帧又被动画拉回。
首次挂载时直接定位。历史向上补齐、图表异步变高时，保持最新回复贴近原来的阅读位置。
补入历史时滚动容器会自动增大 `scrollTop`，它可能早于同一帧的尺寸通知。此时仍保持
跟随。若正在平滑滚动，动画起点随容器同步移动，保留原有进度和曲线。上滚、
选择正文或展开详情暂停跟随，展开时保留触发位置。
暂停时下箭头用于定位，收到新输出才增加「有新内容」。鼠标和触屏点击平滑返回，
键盘激活直接返回。发送新消息后恢复跟随。StickyFreeze 的吸附布局独立于滚动锚点。

```text
内容增长 / 新用户消息 / 点击回到底部
                  |
                  v
       FollowLatestMessage -> 同一次平滑滚动
                  ^
            上滚 / 选区 / 展开 -> 暂停 -> 新输出 -> 有新内容
键盘回到底部 -> 立即定位 -> 恢复跟随
```

滚动回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/follow-latest-message.test.tsx agent-ui/tests/features/agent-message/expand-down-anchor.test.ts
```

在开发服务器打开 `/tests/features/agent-message/scroll-follow-browser.html`，点击
**Run scroll follow checks**，逐帧检查内容增长、连续增长、新用户消息和回到底部按钮
不会反向跳动，并检查手动上滚暂停跟随及首次定位。追加 `?reduced-motion&dark`
检查减少动态效果和深色；使用隔离消息，不请求模型或修改用户会话。

过程里的工具卡片默认收起，包括正在运行的读取、编辑、命令和其它工具。思考过程在
流式期间仍可展开。

```text
Header  [短名称] [复制] [更多]
        [完整字符前缀……] [复制] [更多]
              <= 160px
+------------------------------+
| 消息滚动区域                 |
| 实时输出                     |
| 最新消息底边 ------ 约 70%    |
| 滚动区域高度 30% 的留白      |
+------------------------------+
| 输入框                       |
+------------------------------+
```

### 打开会话时的重渲染范围

2026-09-12：从首页打开一个会话曾经触发三轮全 App 重渲染（点击、`useEffect`
重复清空、数据到达），每轮都带着整个侧栏（每行 4 个 Tooltip + Popover +
DropdownMenu）、Composer 和所有工具卡，实测 6 条消息的会话点击帧 73–90ms、
数据帧 47–72ms、另有 23–29ms 的多余一帧。原因是 `ChatSessionContext` 把会话
列表、当前会话、线程消息和全部回调放在一个 value 里，18 处消费者只取一两个
字段却随任何变化重渲染。

现在 `chat-session-context.tsx` 按变化频率拆成四个 context，按需订阅：

```text
ChatSessionProvider
├─ useChatSessionActions()  openSession / closeSession / startNewChat / setDraftCwd /
│                           forkFrom / bindRunSession / reloadThread   —— 身份稳定，永不变
├─ useSessionList()         groups / status / refresh / setTags / rename / remove …
│                           —— 列表刷新时变（侧栏、SessionMenuItems、header 重命名）
├─ useActiveSession()       activeSession / runCwd / runSessionId / highlightedSessionId /
│                           canFork / forking / forkError —— 打开、关闭、fork 时变
└─ useChatThread()          threadMessages / messagesStatus / transcriptEpoch
                            —— 每次流式更新都变，只有 useAgentMessage 订阅
```

回调通过一个在 `useLayoutEffect` 里同步的 `latest` ref 读取最新状态，因此
`AppSidebar`（只需要 `openSession`）不再因为任何会话状态重渲染。配套规则：

- `ProjectSessionItem`、`AgentMessageItem`、`ThreadTurnItem` 都是 `React.memo`；
  传给它们的回调必须稳定（`AppSidebar.selectSession`、`NavProjects.renameSession`、
  `AgentMessageThread.renderMessage` / `forkFromMessage` 均为 `useCallback`）。
- `reuseThreadTurns` 在流式更新时复用未变化的 turn 对象，只有最后一个 turn 重渲染。
- 相对时间由 `AgentMessageRelativeTime` 自己订阅 `TickingNowProvider`，15s 一次的
  tick 只更新时间文字；`relative-time.ts` 按 locale 缓存 Intl 格式化器。
- 打开会话的 `useEffect` 用函数式 `setState` 避免重复写入 `[]` / `"loading"`。

实测（dev 构建，同一会话，热态）：点击帧 73–90ms → 44–47ms，数据帧 47–72ms
→ 45–52ms，中间多余的一帧消失，long task 从 1–2 个降为 0；React 工作量
174ms → 96ms。剩余成本是线程本体的首次挂载（每个工具卡一个 ContextMenu +
TooltipHint、FilePathLink 的 Tooltip 等 Base UI 原语）。

### 长会话：弹层根节点懒挂载与文件存在性批量查询

2026-09-12：用 90 条消息 / 166 个工具卡 / 242 个行内文件引用的会话
（`de14fd09…`，由脚本补入合成数据）复测。两项改动：

- **弹层根节点按需挂载。** 侧栏每行的 `SessionTagPopover` 与「更多」`DropdownMenu`
  在指针进入或焦点进入该行前只渲染同样式、同 `aria-label` 的普通按钮
  （`ProjectSessionItem` 的 `armed`）；行内文件引用的 `ContextMenu` 由所在消息通过
  `PopupsArmedContext` 控制，`AgentMessageItem` 在 `onPointerEnter` / `onFocusCapture`
  时置为已挂载。两者的触发时机都早于点击 / 右键 / 长按 / Shift+F10，键盘进入时
  `AssistantFileReference` 会把焦点放回重挂后的同一个按钮。消息之外（如
  Workspace agent 视图、测试页）保持立即挂载。
- **文件存在性批量查询。** `checkFileExists` 在同一微任务内收集路径，调用新的
  `POST /api/sandbox/files/exists`（每次最多 500 条，后端只做 `stat`，EACCES 视为存在，
  与原来 `previewFile` 的 403 语义一致），并分片（40 条 / 任务）交付结果，避免一次
  把几百个链接同时切换成按钮。之前是每个链接各发一个 `/preview` 请求并下载文件内容。

```text
mount transcript ──► useFileExists ×N ──► checkFileExists (queueMicrotask 合并)
                                             └─► POST /files/exists {paths}
                                                   └─► 分片 40 条/任务 resolve ──► 链接逐批变为按钮
hover / focus 进入消息 ──► PopupsArmedContext=true ──► ContextMenu 根节点挂载
hover / focus 进入侧栏行 ──► 占位按钮 → Popover / DropdownMenu
```

实测（dev 构建，长会话）：热态数据帧 350ms → 280–300ms，后续帧 88–110ms → 64–80ms，
切换合计 710ms → 570ms；冷态首次打开从 177 个 `/preview` 请求变为 1 个 `/exists`
请求，慢帧合计 1417ms → 约 960ms。仍然剩下的两块不在本次范围内：数据帧本体
（约 6000 个 DOM 节点、158 个 Tooltip 根、`ThreadTurnItem` 的 `syncHeight` 强制布局
约 45ms）和冷态 Shiki 首次高亮约 40 个代码块的 ~250ms 一帧。

### 长会话：Tooltip 延迟挂载与连接后的整线程重渲染

2026-09-13：继续在同一会话上复测。数据帧里线程共有 461 个 Base UI Tooltip 根
（242 个行内文件引用、90 个消息操作、45 个相对时间、80 个代码块按钮）；打开后
约 2s 还有一帧 50–64ms，是 WebSocket 连上后的整线程重渲染。改动：

- **Tooltip 随消息一起延迟挂载。** `PopupsArmedContext` 移到
  `components/ui/popups-armed-context.ts`，`Tooltip` / `TooltipTrigger` /
  `TooltipContent` / `TooltipHint` 在未 armed 的子树里只用 `useRender` 渲染触发元素
  本身（保留 `render` 合成、`className`、`data-slot`），不挂 Root、Content；消息
  armed 后重挂，`Tooltip` 通过 `HeldFocusContext` 记住触发元素是否持有焦点并把焦点
  放回去。消息之外默认值为 `true`，行为不变。`Root.children` 为 payload 渲染函数时
  不延迟。
- 用户提问的吸顶摘要为固定高度。历史 turn 无需逐个测量气泡或调度状态更新。
- **fork 可用性改为 context。** `runSessionId` 在连接后才有值，之前它改变了
  `renderMessage` / 每条消息的 `forkDisabledReason` prop，整个线程重渲染；现在
  `ForkContext`（`fork-context.ts`）只让 45 个 fork 按钮更新。
- **`session.snapshot` 复用已有消息对象。** `mergeSnapshotMessages` 用 `dequal`
  比较快照里每条消息与当前对象，完全一致时保留原对象。消息成员和顺序也相同时复用
  原数组，跳过重复的轮次分组和提问索引计算。
- **稳定线程下的 context 值。** `AgentMessage.onSelectionAction` 用 `latest` ref 变为
  稳定回调（242 个文件引用订阅它）；`AgentMessageThread` 的 `MotionConfig`
  `transition` 用 `useMemo`；线程与空态之间的 `AnimatePresence` 设
  `presenceAffectsLayout={false}`——两者都绝对定位，不会推挤兄弟，而默认值会在
  `AgentMessage` 每次渲染时给线程里每个 motion 元素一个新的 presence context。

```text
WebSocket session.snapshot ──► mergeSnapshotMessages (dequal) ──► 同对象 ──► memo 命中
runSessionId 变化 ──► ForkContext ──► 只有 45 个 fork 按钮重渲染
AgentMessage 重渲染 ──► onSelectionAction / MotionConfig / PresenceContext 值不变 ──► 线程不动
hover / focus 进入消息 ──► PopupsArmedContext=true ──► Tooltip 根 + ContextMenu 根挂载
```

实测（dev 构建，长会话，热态）：数据帧 300–312ms → 234–264ms，连接后的一帧
56–64ms → 消失，后续帧 60–70ms → 40–44ms，切换合计 663–722ms → 444–462ms；
Tooltip 根 523 → 66（仅侧栏与页头）。

两项未做并说明原因：把 `layout="position"` 限制到最后一个 turn 会取消问答摘要
折叠时下方消息的位移动画，且 profile 里归到 motion 的 ~20ms 只是首个读取者承担的
一次强制布局；冷态仍有一帧 ~180–250ms 的 Shiki 高亮，实测是一段 3 行 tsx 代码
——在页面空闲时预热同语言的样例只需 2ms，但大规模挂载后的 GC 会刷掉 V8 已编译的
正则，首次分词要重新编译 TypeScript 语法的正则（后一项已在下文“Shiki 改用
Oniguruma 引擎”中解决）。回归页 `tooltip-browser.html` 新增
`#deferred` 区块（未 armed 无 Tooltip 根、点击保留、arming 后焦点回位、hover 打开）。

### 长会话：分片挂载 turn

2026-09-13：数据帧剩下的 ~240ms 是纯 React 挂载（45 个 turn、约 6000 个 DOM 节点），
只能分片。`thread-turns.ts` 的 `RevealWindow` 记录 `firstTurnId / turnCount / from`：

- 一次到达超过 `INITIAL_REVEALED_TURNS`（6）个 turn，或首个 turn 的 id 变化（切换会话），
  视为整批到达，只挂最后 6 个 turn；视口本来就钉在底部，首帧内容不变。
- 每次通过 `startTransition` 向前补 `REVEAL_BATCH_TURNS`（8）轮。距已挂载范围顶部
  不到一屏时下一帧就补，更早的内容用 `requestIdleCallback` 调度，每批最多等 120ms
  再发起。不支持该接口时按帧调度。即使用户没有上滚，也一直补到 `from === 0`，
  保留全文查找、跨轮选区和复制。
- 同一线程内的流式更新（turn 数不变或 +1）不进入这条路径，窗口原样保留；线程变短时
  至少保留最新 6 轮，短会话直接显示全部。窗口在渲染期间派生（`setState` during render），整批到达
  与它的第一片在同一次提交里落地。
- 向上补挂的 turn 由 `@shadcn/react/message-scroller` 的 `preserveScrollOnPrepend`
  处理：钉底时继续钉底，用户已经上滚时保持原可见项位置（跨片时可能有一次 ~30px 的
  位移，来自 `content-visibility:auto` 项首次布局，与分片无关）。

```text
messages 到达 ──► turns(45) ──► nextRevealWindow ──► from=39 ──► 首帧挂 6 个 turn（钉底）
                                    │ 近屏 rAF / 远处 idle + startTransition
                                    └─► from=31 → 23 → 15 → 7 → 0，每片 8 个，prepend 到上方
streaming +1 turn ──► 窗口不变（无分片）
```

实测（dev 构建，长会话，热态）：数据帧 234–264ms → 49–52ms，之后每片 21–29ms
共 5 片（约 600ms 内全部挂完），切换慢帧合计 444–462ms → 252–284ms；打开后视口
仍在底部，最终 DOM 节点数不变。冷态剩下的一帧仍是 Shiki（~236ms）。

### 用户消息刻度

2026-10-17：从第二条用户气泡起，消息区左侧使用
[BeUI Preview Rail](https://beui.dev/components/motion/preview-rail)。一条刻度对应一条
画成用户气泡的消息。悬停卡片沿用 Preview Rail 原卡片：用户文本单行，助手回复为
`text-xs`、`text-muted-foreground` 的三级文本，最多两行，超出以 `......` 结尾，
卡片使用原组件的 `bg-card`，不再单独铺用户气泡底色。点击把该轮滚到顶栏下方。

```text
foldCommandSurfaces -> groupThreadTurns（消息区只分组一次）-> 用户气泡
  -> 左侧刻度（线长 6 → 8 → 10.67 → 14.22px，每级 × 4/3，行高为铺满时的一半）
  -> 悬停：摘要卡在刻度右侧
  -> 点击：解除跟随最新，必要时先挂载目标轮，再滚到顶栏下
滚动停下后 -> 按轮次静态锚点点亮当前刻度
```

刻度放在阅读列左侧的空白里，最短保留 6px，向当前刻度每级增长前一级的 1/3。
压缩标记、会话重置、模型或力度变更不进入刻度。行高在 24px 到 4px 之间按可用高度
压缩，使刻度落在顶栏下沿和「跳到最新消息」按钮上沿之间。聊天容器内容宽度小于
864px 时隐藏刻度，通过「更多 → 历史提问」跳到同一位置。刻度绝对定位，第二轮
出现时正文和输入框保持对齐。顶栏剩余宽度小于 260px 时，已建立会话的 Chat /
Terminal 切换也收进「更多」。Workspace 按钮预留独立空间，取消额外边距动画。安装入口是
`npx shadcn add @beui/preview-rail`；本地 `src/lib/ease.ts` 保留现有弹簧参数。

悬停切换复用一张卡片，正文立即更新，位置与刻度通过共享弹簧追随；切换不重挂载，
也不重新播放模糊进入动画。位置由刻度索引和行高直接计算，不使用共享布局测量。
回复使用 CSS 两行裁切，尾部遮盖在内容未溢出时隐藏六点后缀，避免在悬停期间
反复写入文字并读取高度。浮层独立限制布局影响，减少动态效果时立即更新位置。

```text
刻度索引 -> 同一卡片更新内容 + transform 追随
回复文本 -> CSS 两行裁切 -> 溢出时显示 ......
```

刻度索引直接复用消息区的已分组轮次，只存用户标签、回复引用及完整轮次下标；
仅当前打开的预览提取回复文本。未变化的轮次沿用 replies 引用，其他回复流式更新
不会重算当前历史预览。composer 是否留出刻度空间只检查前两条有效用户气泡。

跳转与当前刻度使用同一个静态锚点：轮次容器的布局偏移加用户条现有上边距，
不读取吸顶气泡或 Motion 位移动画的视觉位置。跳转前解除自动跟随和展开位置锁，
目标未挂载时先同步挂载，再在 prepend 恢复之后定位；查询限定在当前消息区。

鼠标悬停、键盘焦点、触摸预览共用一个带来源的状态，最新操作取得控制权，不恢复
旧预览。Escape 和外点关闭所有来源；移出轨道只关闭当前 hover，包括按住鼠标拖出。
触摸按钮首次点击即选择，带预览的链接保留首次预览、再次打开；取消或键盘操作清除
未完成的按压记录。交互留在 PreviewRail 内部，不保留未使用的通用手势工具。

```text
已分组 turns ─┬─ 轻量索引 → 当前项摘要 → 同一张卡片
              └─ 静态锚点 → 当前刻度 / 历史跳转
hover / focus / tap → 当前预览来源 → Escape / 对应离开 / 外点关闭
```

在开发服务器打开 `/tests/features/agent-message/user-message-rail-browser.html`，点击
**Run rail checks**，验证 48 次连续切换复用同一卡片且不读取回复高度，以及短文、
两行全文、英文长文、中文/emoji 和连续字符的裁切、横纵定位、选择及移出关闭，
以及历史吸顶气泡、不同用户条间距和布局动画中跳转的最终落点。
追加 `?dark&reduced-motion` 验证深色和减少动态效果。页面只使用固定数据，不连接模型。

### Shiki 改用 Oniguruma 引擎

2026-09-13：两处高亮器（消息里的 `agent-shiki.tsx`、文件预览的
`shiki-highlighter.ts`）都从 `shiki/engine/javascript` 改为
`shiki/engine/oniguruma`，由 `lib/shiki-engine.ts` 的 `getShikiEngine()` 提供同一个
engine promise；`loadWasm` 只实例化一次 WASM。JS 引擎把语法正则翻译成 `RegExp`
交给 V8，V8 在首次执行时编译，且大规模挂载后的 GC 会刷掉已编译的正则代码，导致
冷态打开长会话时一段 3 行 tsx 要付 ~180–250ms 重新编译整套 TypeScript 语法；WASM
里的正则编译一次常驻，不受 V8 GC 影响，也没有 JS 正则的回溯风险。

```text
TextMate 语法 ─► engine/javascript ─► RegExp → V8 编译（首次/GC 后重来）
             └► engine/oniguruma  ─► onig.wasm 内编译一次常驻（+622KB 内联 wasm 模块，gzip 232KB）
```

代价是首次高亮前多加载一个约 232KB（gzip）的模块；构建产物里这个 wasm 模块本来就
存在两份（`shiki` 全量 bundle 的默认引擎与 `@streamdown/code` 自带的 shiki 副本各
引用一份），本次没有新增 chunk，只是其中一份开始真正被加载。

实测（dev 构建，长会话，冷态）：Shiki 那一帧 ~236ms 消失，冷态最大帧 92ms（数据帧），
慢帧合计 900ms → 602ms；代码块回归页 24/24，文件预览 JSON 高亮正常。

### Composer 停靠动画走合成器线程

2026-09-13：从空态打开会话时 composer 由居中滑到底部，原实现是 motion 逐帧改一个
spacer 的 `flexGrow`（每帧 JS + 重排，全在主线程）。打开长会话时线程挂载的几帧
（数据帧 ~50–90ms、每片 ~25ms）正好落在这 400ms 里，动画被卡住再跳：实测 composer
`top` 轨迹 752 → (78ms 空档) → 972，1069 → (73ms) → 1070。

现在 spacer 直接切到最终布局（`flexGrow` 0/1 不再动画），`AgentMessage` 用
ResizeObserver 记住 composer 列上一次绘制的 `top`（RO 在布局后回调，不触发强制重排；
列上正在跑停靠动画时不记录），`isEmpty` 翻转时在 `useLayoutEffect` 里量新位置，用
WAAPI `element.animate` 做 `translateY(旧 − 新 → 0)` 的 FLIP，时长和缓动仍取
`composerDockTransition`。transform 动画由合成器线程驱动，主线程挂载线程时也不中断；
`prefers-reduced-motion` 与位移小于 1px 时不动画。新建对话会重挂 `AgentMessagePage`，
和之前一样不做反向滑动。

```text
isEmpty: true ──► spacer flexGrow=1（居中）      RO 记录 top₀
      │ 打开会话
isEmpty: false ─► spacer flexGrow=0（贴底，瞬时）  useLayoutEffect 量 top₁
                  composer 列 animate(translateY(top₀−top₁) → 0, 220ms, [0.16,1,0.3,1])
                  └─ 合成器线程跑，主线程同时挂载 turn 分片
```

**分片挂载后的“抖动很多下”。** 停靠改到合成器线程后，冷态打开长会话仍有多次抖动，
逐帧比对发现不是动画而是内容回流：新挂上的 turn 里，行内文件引用先按“未解析”渲染成
`<code>` 芯片（可换行、上下各 2px 内边距），`/exists` 结果到达后换成带图标、单行截断的
按钮，每条引用矮 4px 且不再换行，一片 turn 一起收缩 60–100px；视口钉底，收缩发生在
可见区上方就把内容推下去，再被钉底逻辑拉回——每片一次。两处修正：

- `useFileExists` 改为三态（`undefined` 待定 / `true` / `false`），`FilePathLink`
  在待定时用与按钮相同的盒子（`inline-flex` + 图标 + 单行截断）渲染成不可点击的
  `<span>`，解析后只换颜色和交互；文件不存在时才换成 `<code>` 芯片。
- 首片正文随消息一起挂载。`collectThreadFilePaths` 收集行内路径、用户文件批注和工具的
  文件参数，与已挂载链接的 `checkFileExists` 请求合并。文件检查耗时不影响正文显示，
  同一会话的重复快照不会重新等待文件检查。

```text
messages -> 最新 6 轮 + 完整提问索引 -> 近屏优先 -> 空闲补齐全文
         -> 文件批量检查 -> 返回后启用可打开的文件链接
```

回复里的代码在离屏时保留源码和行号。整条回复接近聊天视口时，一次启用其中所有代码块
的高亮，图片和 PDF 导出可包含同一回复里上方的代码。流式代码直接高亮。查找或复制
选区涉及某个代码块时，等选区移开再替换该块的文本节点，避免清空选区。Shiki 共享缓存
最多保留 32 项，累计源码长度不超过 131072 个 UTF-16 码元。淘汰不影响仍在显示的代码。
完整看板定义出现时再并行加载 A2UI 编译客户端和视图模块，沿用现有的加载和错误提示。

早期分片方案的实测（dev 构建，冷态打开长会话）逐帧监测了 45 个 turn 的高度与末项底边，改动前每片
有 6–13px×N 的高度变化、底边最多偏移 107px 再回弹；改动后高度变化 0、底边偏移 0，
热态同样为 0。`project-directory-browser.html` 的 fixtures 补了 `POST /api/sandbox/files/exists`
的模拟（行内文件引用批量探测存在性）。该页里「existing project plus starts a clean
draft」一项在本次改动前的分支上同样失败：`settle()` 恰好 300ms，与 WebSocket 关闭后
300ms 的自动重连竞争，第二个 socket 先于断言创建；属于既有的计时竞态，未在本次处理。

### 悬浮高亮的跟手速度

2026-09-12：侧栏菜单、文件树和 Slash 菜单的滑动悬浮高亮共用
`components/motion/menu-highlight-transition.ts`。原弹簧（stiffness 350 /
damping 35）从相邻行移到下一行要 ~290ms 才停稳，100ms 时只走了一半，
明显滞后于指针。按用户两轮试用后定为 stiffness 2800 / damping 106（临界
阻尼、无回弹）：90% 位移约 85–90ms，相邻行 ~130ms 停稳，大跨度跳转 ~200ms；
保留弹簧是为了指针快速掠过多行时速度可以连续，不会像 tween 那样每次从零
重启。减少动态效果时仍为 0 时长。

```text
pointermove -> active row -> highlight spring (2800 / 106, no overshoot)
                              ~88ms reach 90%  ->  ~130ms settle (adjacent row)
```

### Skills 搜索与预览 Tab

2026-09-10：按最新调整，Skills 移除项目范围筛选及对应的 Combobox / Command 组件。
标题右侧的搜索图标参照侧栏项目区，点击后在标题右侧展开输入框，标题、刷新和上传保持可见，占位文本为“搜索技能”
（英文为“Search skills”），支持自动聚焦和 Esc 清空收起。
搜索位于刷新、上传之前；与项目搜索共用 `header-search-motion.ts` 和
`SPRING_HEADER_SEARCH`，同步弹簧展开和搜索图标位移。键盘操作和减少动态效果时，
Skill 搜索立即切换。分组折叠图标位于标题文字右侧、分割线之前。
右栏模式使用 `@animate-ui/components-radix-tabs`，按用户指定采用 Radix + Motion。
这项选择作用于 Skill 预览和 MCP 详情，其他功能的 Tabs 沿用各自入口。
左栏“技能”标题使用 18px，右栏 Skill 名称使用 16px，描述使用 12px / 20px 行高。文件工具栏高 36px，Tab 组高
24px；高亮容器和按钮撑满内部高度，以 flex 垂直居中文字并保留原有指示器动效。
左栏标题和说明随应用语言切换：中文标题为“技能”，说明为“技能是用于扩展 Agent
能力的指令。”，说明使用 12px 二级文本并在搜索展开时保留。Skill、Workspace 与
“数据与用量 → 文件浏览器”的文件树统一采用上下内边距各 3px、行间距 1px、行高和
嵌套吸顶步长 26px；`compact` 属性仍只控制元数据列。Skill 条目之间另加 2px 间距，
不影响条目内部的文件树间距。Markdown 源文件保留原始内容、frontmatter 和行号，
并启用共享 Shiki 的 Markdown 语法高亮；其他源文件仍使用带行号的纯文本。
Skill 启停开关使用 BeUI Switch 的 `size="sm"`（34 × 20px 轨道、14px 滑块），与旁边 20px 图标按钮等高、与 14px 图标同大。保存期间保持透明度，
并沿用普通指针，避免临时 `disabled` 状态触发禁止指针的闪烁；仍阻止重复操作。
真正不可切换的 Skill 保留禁止指针和禁用透明度。

```text
技能标题 | 搜索图标 / 展开的输入框 | 刷新 | 上传
                          └─ 本地过滤资源
工具栏左侧路径 / 右侧复制按钮
文件模式 -> Animate UI Radix Tabs -> 源文件 / 预览
                                    └─ 复用 files/preview 渲染器
```

安装命令（在 `agent-ui/`）：

```sh
npx shadcn@latest add @animate-ui/components-radix-tabs
```

保留已有共享组件，安装后的 Radix Tabs 原语须使用 `asChild`，不能使用 CLI 在
Base UI 工程中转换出的 `render`。文件正文不做高度布局动画或模糊过渡；仅 Tab 指示器
做短时状态切换，减少动态效果时立即更新。Skill 分组复用 `ui/collapsible` 与现有
`collapsePanel` 动效样式。

### 数据与用量 → 用量

2026-09-12：按用户要求逐步拼装用量页，第一步只在面包屑下方显示热力图。
侧栏「数据与用量 → 用量」进入 `activeView: "usage"`，面包屑为「数据与用量 / 用量」，
右侧 Workspace 与其他侧栏内容视图一样关闭。页面入口为
[UsagePage](../agent-ui/src/features/usage/usage-page.tsx)，数据来自
`GET /api/sandbox/usage/overview?tz=<IANA>&days=365`，`tz` 取
`Intl.DateTimeFormat().resolvedOptions().timeZone`，由后端按本地日折算。

```text
数据与用量 / 用量
概览  … 五张卡片（见下节「用量概览卡片」）

[◔ Token 活动 | 模型活动]                              每日  每周  累计
周一 [][][][][][][][][][][][][][][][][][][][][][][][][][][][][][][][]
周二 [][][][][][][][][][][][][][][][][][][][][][][][][][][][][][][][]
 ...  7 行 × 53 周，单元 12px、间距 4px、圆角 3px，一条连续的滚动年
周日 [][][][][][][][][][][][][][][][][][][][][][][][][][][][][][][][]
     10月  11月  12月  1月  2月  3月  4月  5月  6月  7月  8月     9月

[Token 活动 | ▥ 模型活动]
      ▄▄        每月一根堆叠柱，最多 5 个模型 + 其他，无图例
  ▄▄  ██  ▄▄    hover 显示该月各模型处理 token；系列名见下方模型表
 10月 11月 12月 ...
窄屏：热力图容器横向滚动，柱状图随宽度收缩。
```

2026-09-12：按用户要求，整块放入与侧栏 Agent / Code 相同样式的 Tabs
（`assistant-ui/tabs` `default` 变体、`size="sm"`、`TabsTriggerContent` 激活图标弹入），
两个面板为「Token 活动」（Lucide `Gauge`）和「模型活动」（`ChartColumnStacked`）。右侧「每日 / 每周 / 累计」只属于热力图面板：
使用共享 Tabs 的 `text` 变体——2026-09-13 按用户要求定义为：列表无底色、无悬浮滑块，
只有选中项带 8% 前景色的圆角滑块（悬浮仅改文字颜色）；切到模型面板时随面板一起移除，
切回时和面板同样淡入。概览的 7 天 / 30 天 / 1 年 用同一变体。

面板切换不做交叉淡出（会让两块内容在列中
叠一帧并推动布局），只让进入的面板做 200ms 透明度淡入。两个面板固定为二者中较高的一个
（模型活动 168px；热力图 138px 在其中垂直居中，`TabsContent` 需 `flex-none` 才能让高度生效），
切换 tab 时下方的模型表不会移动。

热力图左侧显示星期：中文「周一 … 周日」，英文「MON … SUN」，周一起始，字号 10px
（月份标签保持 12px，通过 `CalendarHeatmapBody` 的 `weekdayLabelFontSize`）；
月份标签位于网格下方。当前月份始终显示：上游会在月末剩余不足 3 列时丢掉末尾标签，本地改为保留并
右对齐到网格右缘（相邻月份标签至少相隔 4 列，不会重叠）；首月标签沿用上游规则。
整块宽度固定为年网格宽度（`USAGE_HEATMAP_WIDTH` = 星期标签 40px + 53 列 × 16px −
4px + 描边留白 6px = 890px），在页面中居中；面板 Tabs 左缘对齐星期标签左缘，
末个模式 Tab 的文字右缘对齐网格右缘（标题行右侧内缩 3px 抵消 SVG 描边留白，
Tab 列表 `-mr-2` 抵消末项内边距）。三种模式都由同一份 `heatmap` 数据在前端换算：
每日为当日处理 token，每周为周一至周日合计并在整列重复，累计为窗口内的滚动总和；
单元 `aria-label` 随模式切换措辞。切换模式时单元填充做 200ms `ease-out` 过渡，
减少动态效果时立即变色。

悬浮单元显示共享 Tooltip：第一行日期（「2026年9月12日 / Sep 12, 2026」），第二行按模式
显示「26,349 tokens / 本周 … / 累计 …」。整张网格只用一个受控 Tooltip，以事件委托读取
`rect[data-date]` 并把该 rect 作为 `TooltipContent` 的 `anchor`（共享 Tooltip 为此
透出 Positioner 的 `anchor`），不为 365 个单元各建触发器，也不经过全局悬浮延迟；
越过 4px 间隙时延后 80ms 再关闭，避免闪烁。网格用 `useMemo` 固定，悬浮只重渲染 Tooltip。

数据到达时的揭示动效参考旧项目 `TokenHeatmap`：每个单元从中心 `scale(0.62)`、透明度 0
到 1，200ms、共享 `EASE_OUT`；延时按对角线（列 + 行）× 8ms 递增，从左上角向右下角
扫过，整体在 0.7s 内结束。列 / 行由 rect 的 `x` / `y` 反推，不依赖 DOM 顺序（首周可能是
不满的列）。使用原生 WAAPI（`element.animate`，`fill: "backwards"`），365 个动画不占
主线程、结束后不留内联样式；`transform-box: fill-box` 让 SVG rect 围绕自身中心缩放。
减少动态效果时直接显示；切换模式只重着色，不重放。

### 用量概览卡片

2026-09-13：按用户确认，在活动块（热力图 / 模型活动）上方放「概览」：五张 `ui/card`（`size="sm"`、间距 12px、
无阴影）依次为总 Token、缓存命中率、会话、单日最高、最长连续；标签 12px 二级文本，
数值 20px 半粗 tabular，副行 11px（成本与「N 轮无成本」、缓存读取 / 写入量、「活跃 a 天 · 共 b 个项目」、
峰值日期、连续起止）。项目数与对话轮数都不单独成卡：轮数跟在会话数后、同一样式、
用逗号相连（「173，共计 519 轮」/ "173, 519 turns"，分隔符随语言），项目数进会话卡副行。
五张卡等宽等高：桌面 5 列，≤ 1024px 3 列，手机 2 列；整块与热力图同宽（890px）居中，
卡片内边距 12px（用内联 `--card-spacing` 覆盖 Card 的 `size="sm"`，class 覆盖会被变体压掉）。
文本按分隔符分段，每段是 `inline-block`，分隔符本身留在段外：换行只落在分隔符处，数字和
单位不拆开；单段宽于卡片时才在段内换行。副行的分隔符是「 · 」「 – 」；数值行的分隔符是
连接两组数字的逗号（千分位逗号后无空格，不算），所以会话卡数值在 148px 内容宽度里
固定折成「173，」/「共计 519 轮」两行，20px 字号下第二行到五位数都放得下（「共计 N 轮对话」
三位数就已 150px，放不下，故不用）。副行 `mt-auto` 贴底，五张卡的副行始终同一基线，
数值多出的一行由中间空间吸收。

```text
概览                        7 天  30 天  1 年  自定义区间  [2025年9月14日 – 2026年9月13日]
+----------+----------+----------+----------+----------+
| 总 Token | 缓存命中率| 会话     | 单日最高 | 最长连续 |
| 10.1M    | 70%      | 174，    | 163.9K   | 10 天    |
|          |          | 共计 520 轮|         |          |
| $15.15 · | 读取 7M ·| 活跃 173 天 ·| 2026年 | 5月26日 –|
| 52 轮无成本| 写入 1M | 共 6 个项目 | 8月31日 | 6月4日   |
+----------+----------+----------+----------+----------+
```

缓存命中率在前端由区间汇总的原始分量算得：`cacheRead / (input + cacheRead + cacheWrite)`，
分母是模型读入的全部提示 token（输出不可缓存，不计入）；分母为 0 时显示「—」，
副行给出缓存读取与写入的 token 量。

区间由 `GET /api/sandbox/usage/range?tz&from&to` 单独请求，默认「1 年」（今天及之前 364 天），
7 / 30 / 1 年是三组 from / to 预设，其后是「自定义区间」，用 `text` 变体 Tabs 切换；右侧日期区间
选择器显示当前区间的起止，预设选中后同样更新。高亮由日期推导：所选区间若不再与任何预设
吻合，自动切到「自定义区间」；直接点「自定义区间」则保留当前日期、只移动高亮、不重新请求，
用户从当前区间开始编辑。之后再选预设则回到预设。可选日期不晚于
今天，起止日期按先后顺序排列。「项目」= 不同工作目录（后端 `run_fact.cwd`），「最长连续」按所选
区间内计算。切换时保留上一组数字并降到 60% 透明度，新值到达后逐个 150ms 淡入（按文本 key），
不做数字滚动；reduced-motion 直接替换。区间只作用于卡片，热力图与模型活动不变。

2026-10-08：日期选择器按用户指定改为 [BeUI Date Range Picker](https://beui.dev/components/motion/date-range-picker)：

```sh
npx shadcn add @beui/date-range-picker
```

使用 `components/motion/date-range-picker.tsx` 的 `DateRangePickerDropdown`，
数据、键盘导航及日期工具位于同名子目录；弹层使用随 registry 安装的
`popover-morph.tsx` 和 `popover-position.ts`，悬停能力由 `lib/hooks/use-hover-capable.ts` 提供。
安装时保留现有 `lib/ease.ts` 与 `lib/utils.ts`，复用共享动效参数和主题 token。
旧 `datetime-picker.tsx`、仅供它使用的 `ui/scroll-area.tsx` 和 `react-day-picker` 依赖已移除。

页面使用一个区间按钮，弹层显示起止摘要、月份 / 年份跳转、32px 日格、所选天数与清除操作。
首次选日建立草稿，再次选日完成区间并自动关闭；仅完整区间才请求概览。
清除或只选起点不会清空统计，中途关闭后恢复已应用区间，再打开从已应用日期开始。
日期以 `YYYY-MM-DD` 传递，`max` 为本地今天，`locale` 为 `zh-CN` / `en-US`。
可见文案、键盘说明与读屏播报接入 `dateRangePicker` 翻译；焦点环统一为 `ring-inset`，
这些本地适配在重装后需保留。弹层沿用 BeUI 展开 / 收起与月份切换动效，减少动态效果时移除位移和缩放。
窄屏工具栏自动换行，日历最大宽度为视口减 24px。

```text
概览 [7 天 | 30 天 | 1 年 | 自定义区间] [开始日期 – 结束日期]
                                         |
                                         v
                               BeUI DateRangePickerDropdown
                               起止摘要 / 月份年份 / 日历
                               选起点 -> 选终点 -> 更新概览
                               中途关闭 -> 保留已应用区间
```

### 模型表

2026-09-13：活动块下方增加「模型」表，回答"总共用了多少、花了多少"（柱状图回答"什么时候用了
什么"）。近一年窗口，按处理 token 排序，前 5 个模型 + 「其他」合计，与堆叠柱共用
`usage-series` 色板与顺序（`usage-series-colors.ts`）；列为 模型（色块 + 名称）、份额
（4px 进度条 + 百分比）、Token、成本、轮次。行高 26px、表头 12px 二级文本、数字右对齐
tabular，与 Skills / MCP 列表一致。成本为部分已知时显示 `$x.xx+` 并以共享 Tooltip 说明
「N 轮无成本」；无报价显示 —。份额条出现时从左侧以 `scaleX` 生长 300ms（份额通过
`--share` 变量传入，`@starting-style` 才能覆盖），reduced-motion 直接显示。
无任何模型记录时显示「暂无模型用量记录。」。

```text
模型
近一年，按处理 token 排序；前 5 个模型与其余合计。
模型                    份额              Token      成本     轮次
■ claude-sonnet-4.5   ████████░░  38%     3.8M    $11.40+    201
■ …
■ 其他                 █░░░░░░░░░   9%   866.3K       —       22
```

模型活动使用 shadcn 堆叠柱状图（`ui/chart` + Recharts `BarChart`），不套 Card：
X 轴为窗口内的每个月（无用量的月份保留空柱位），按处理 token 从高到低取前 5 个模型，
其余合并为「其他」；系列颜色读取共享 `usage-series-1…6` token（五档蓝色由深到浅，
第 6 档为「其他」的灰蓝）。
2026-09-13：按用户选择不画图例——下方「模型」表按同一顺序、同一色板列出这 5 行，
单行图例在模型 id 很长时会溢出块外，折行又会压缩绘图区。悬浮提示复用
`ChartTooltipContent`，标题为「2026年9月 / Sep 2026」；共享 `ChartTooltipContent` 的
名称与数值行加了 `gap-4`，名称紧贴数值的情况不再出现。模型 id 可能含 `.` 和 `/`，图表内部按位置命名系列
（`series1…`），只在图例中显示模型名。柱条出现时从基线生长 320ms `ease-out`
（Recharts 默认 1.5s 过慢），减少动态效果时关闭。
无任何模型记录时显示「暂无模型用量记录。」。

热力图组件通过 shadcn CLI 从 `@heatmap` registry 安装
（[rutopio/shadcn-heatmap](https://github.com/rutopio/shadcn-heatmap)）：

```sh
npx shadcn@latest add @heatmap/calendar-heatmap
```

本地在上游基础上保留 / 增加了以下内容，重新安装后必须审阅差异并恢复：焦点框使用
`ring-inset`；`ref` 类型为 `Ref<SVGRectElement>`；新增 `monthLabelPosition="bottom"`
把月份标签画在网格下方；新增 `splitYears={false}` 让跨年的滚动窗口保持一条连续的
网格，而不是在元旦处拆成两行；末尾月份标签不再按剩余列数过滤，列数不足时以
`text-anchor: end` 右对齐到网格右缘。CLI 同时会向 `index.css` 注入 registry 自带的
`--secondary` / `--chart-1` / `--muted-foreground`，这些必须丢弃，继续使用项目 token。

单元颜色读取共享 `heatmap` token（浅色 / 深色均为 `rgb(78, 130, 239)`），空日读取
`muted`；全部为 0 时仍渲染空网格，网格本身即“尚无记录”状态。加载中显示同高的
Skeleton，失败显示 `role="alert"` 的错误文本与重试按钮。数据到达时仅做 200ms
透明度淡入（`@starting-style`），减少动态效果时立即显示；单元悬浮沿用组件的
透明度反馈。Profile 对话框中的 mock 热力图仍传固定蓝色，后续收敛到同一 token。

### 侧栏账户菜单

2026-09-13：按用户要求，侧栏底部的头像 / 用户名不再打开个人资料弹窗，而是打开右侧的
账户菜单（与旁边的 ⇅ 按钮同一个菜单）。两处都是 Base UI `Menu.Trigger`，弹层通过
`DropdownMenuContent` 的 `anchor` 固定挂在整行上，因此无论按哪一个，菜单都出现在同一位置
（桌面在侧栏右侧、底端对齐；手机在下方），并用 `w-auto min-w-56` 避开随锚点变宽的默认。
头像行按下时与悬浮同色。2026-09-23：按用户要求，菜单只保留「设置」，移除个人资料、
API 文档、简介、系统信息和反馈入口；个人资料弹窗不再由侧栏加载。折叠侧栏时只剩
头像按钮，行为不变。

```text
[A admin        ]  ZH  ☀  ⏻  ⇅      ┌──────────────┐
  admin@localhost                   │ 设置          │
   ▲ 点击 → 打开菜单 ───────────────►│               │
                                    └──────────────┘
```

### 暂未开放的导航入口

2026-09-23：自动化、Hook、SubAgent 和「活动和轨迹」，以及设置内的 DM、个性化配置、
高级、调试和已归档，保留原位置并禁用（2026-12-12：「记忆」已开放并接入资源管理视图）。中英文均在名称后显示 `(coming soon)`，
复用现有菜单的禁用样式；窄栏优先保留状态提示，名称可截断但可访问文本保持完整。
禁用项不响应点击或键盘激活，也不参与悬浮高亮。移动端设置下拉菜单应用相同规则，
弹层宽度随内容自适应，名称和状态提示保持单行。
Agent Workspace 的「终端」和「产出」同样禁用，首页按钮和顶部标签栏共用模块定义中的
`disabled` 状态。首页显示 `(coming soon)`，图标标签的 Tooltip 与可访问名称保留相同提示；
按钮置灰，不响应点击或键盘激活。
设置移除「账户」，默认打开「模型」，只允许切换「模型」和「Agent」。

```text
Sidebar
  Automation                                         [disabled]
  Plugins / Customize -> Agent Skill / MCP / Memory  [enabled]
                      -> Hook / SubAgent             [disabled]
  Data and Usage      -> Activity & Traces           [disabled]
  Footer              -> Settings
Agent Workspace (home / tabs)
  Terminal / Artifacts                               [disabled]
Settings (desktop sidebar / mobile dropdown)
  Models (default) / Agent                           [enabled]
  DM / Personalization / Advanced / Debug / Archived [disabled]
Disabled label -> name + (coming soon)
```

### 插件/自定义 → 记忆（2026-12-12 已确认）

侧栏「插件/自定义 → 记忆」进入 `activeView: "memory"`，面包屑为「插件 / 记忆」，右侧 Workspace
与其他侧栏内容视图一致保持关闭。入口为 [MemoryPage](../agent-ui/src/features/resources/memory-page.tsx)
和 [MemoryDetailPane](../agent-ui/src/features/resources/memory-detail.tsx)，复用
`ResizablePanelGroup` 左右可调分栏（桌面 1/3 + 2/3，移动端列表/详情单栏切换）、
`ResourceListHeader`（展开搜索与刷新，无新增按钮）、`ResourceSection` 折叠分组、
BeUI `Switch`（`size="sm"`，受控不提前翻转）、`@animate-ui/components/radix/tabs`（24px 标签栏）、
`SourcePreview`（Shiki Markdown 高亮）与 `MarkdownRenderer`。

```text
桌面端
 记忆                      [🔍] [↻] | AGENTS.md [指令][项目]      [✎] [🗑]
 管理指令文件、项目自动记忆与…       | 来源说明 / 保存提示
------------------------------------+-------------------------------------
 全局记忆 v ──────────────────────  | /repo/AGENTS.md · 1.2 KB [📋][源|预]
   📄 AGENTS.md / rules / 全局 Agent |-------------------------------------
 项目 · <name> v ─────────────────  | 查看态：Markdown 预览 / Shiki 源文件
   📄 项目 / 本地指令               | 未创建指令：提示 + [创建并编辑]
   ✨ 自动记忆              [●━━━]  | 编辑态：全高 monospace Textarea (⌘S)
      📄 MEMORY.md …                |         + 实时预览 Tab；409 提供 [重新加载]
   🤖 Agent · <name>                | 未保存离开 / 删除：AlertDialog 确认
 上级目录 · <name> > ─────────────  | 移动端：列表 ↔ 详情（← 返回列表）
 ▸ 发现诊断 (N)                     |
```

全局和项目的「未创建」条目均只显示 `AGENTS.md`，保存时由后端确定实际路径。
已有独立的 `CLAUDE.md` 仍可查看和编辑。同层有生效的 `AGENTS.md` 时，默认将项目
`CLAUDE.md` 标为「未生效」。同一文件的软链接只列出一次，详见[记忆来源规则](architecture/subagents-memory-migration.md#memory)。

回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/resources/memory-api.test.ts agent-ui/tests/features/resources/memory-page.test.tsx
```

### Agent 回复中的图表与阅读操作

回复保留原有阅读列、上下留白、运行文字扫光和工具折叠规则。正文为 15/24 px，
二级、三级和四级标题依次为 18/26、16/24 和 15/24 px。任务项只展示勾选状态。
普通引用用细竖线，单独占首行的 `[!NOTE]`、`[!TIP]`、`[!IMPORTANT]`、`[!WARNING]`
和 `[!CAUTION]` 使用本地化标题。行内文件引用保留类型图标和完整路径操作。

```text
+------------------  回复阅读列  ------------------+
| 图名或图种           [图形 | 源码] [复制] [放大] [更多] |
|    A -> B -> C                                        |
+-------------------------------------------------------+
| 文件名或语言          行数 [换行] [复制] [展开]        |
|  1   const result = ...                               |
+-------------------------------------------------------+
  窄栏图表    [图名]                  [放大] [更多]
  更多        -> 源码 / 复制源码 / SVG / PNG / MMD
  放大        -> 拖动 / 双指缩放 / 适合窗口 / 100%
  Esc         -> 原图位置与焦点
```

Mermaid 使用严格模式，生成的 SVG 作为图片显示。内嵌图按原尺寸居中，超宽时
只在图内横滚。纵向触摸留给聊天。容器小于 430 px 时，将源码切换和复制收到更多菜单。
鼠标可拖动八个边角，键盘只进入一个调整点。方向键每次调整 8 px，按住 Shift
每次调整 32 px，Home 和更多菜单可恢复自动尺寸。

未闭合的流式围栏保留上一次成功的图，尚无结果时显示绘图占位。语法错误在生成结束后
显示简短提示、可展开的原始错误和源码操作。模块加载失败由局部错误边界显示源码和重试。

代码块默认保留原始行号和换行设置，发生溢出时提供行数和展开操作。Markdown 表格保留
显式列对齐、格式复制和下载，局部横滚时提示列数。长表固定表头，独立公式支持横滚和复制
LaTeX。图片和消息中的图片附件复用 Lightbox，加载失败可单独重试。

整条回复的 Markdown 下载保留原文。PNG 和 PDF 使用独立的导出副本，去掉操作控件、
展开长代码和滚动区域，并按表格、公式及图形需要的宽度布局。PDF 在副本上按内容分页。
导出期间保留聊天中的换行、滚动位置与工具状态。

```text
回答 -> Markdown 原文
     -> 离屏副本 -> 展开并测量 -> PNG
                             -> 按内容分页 -> PDF
```

看板整体在原位淡入 180 ms，标签栏保持静止。切换标签时沿用内容区的方向滑动。
交互可视化通过「进入交互」让沙箱接收输入。「退出交互」或沙箱中的 Esc 恢复聊天滚动，
沿用既有的 iframe 隔离、来源核对和资源访问范围。

开发环境的依赖缓存按端口隔离为 `node_modules/.vite-<port>`，例如 `5173` 与 `15173`
不会再覆盖彼此的优化依赖。Vite 配置钩子在合并 CLI 端口后选择缓存；明确配置的
fixture `cacheDir` 优先保留。默认 `strictPort: true`，避免端口自动递增却仍复用原端口
缓存；生产构建维持 Vite 默认缓存。白板使用的 React Flow 与 Animate UI Slot / motion
在启动时预优化，减少第一次打开预览时的依赖重建。已打开的旧页面遇到
`504 Outdated Optimize Dep` 时刷新页面获取当前模块地址；需要强制重建时使用
`npm run dev -- --force`。优先复用已经运行的开发服务。

```text
Vite :5173  -> node_modules/.vite-5173
Vite :15173 -> node_modules/.vite-15173
显式 fixture cacheDir -> 保留指定目录
```

配置回归使用真实 Vite `resolveConfig` 验证端口合并、缓存隔离、显式覆盖与生产路径：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/vite-config.test.ts
```

### 工作状态加载动效

2026-12-13 更新。消息列表 `WorkingStatusLine` 使用
[Be UI Agent Progress](https://beui.dev/components/agents/loading-states/agent-progress)
的 3 × 3 方格。共享入口为 `components/ui/loading-state.tsx`，图案大小 16 × 16px，
继承状态行文字颜色。九格依次间隔 140ms，缩放与透明度的循环时长为 1550ms。
图案置于文字滚动动画之外，回复结束时随状态行一同移除。系统或 MotionConfig
要求减少动态效果时，九宫格与文字均保持静态。
`ThinkingItem` 思考详情标题保持纯文字。

2026-12-15 更新。运行中使用 `current-activity.ts` 选择前台动作。同类并行沿用短语，
混合并行显示前台调用数。排除后台任务、子工具和任务面板更新。`command-activity.ts`
使用程序和明确子命令识别测试、构建、Git 等，未知或复合命令显示「正在运行命令」。
短语变化沿用文字扫光与级联过渡，合并 120ms 内的短暂变化。计时靠右，随本轮持续更新。

```text
提问 -> 当前动作 + 本轮计时 -> 用时和累计过程摘要 -> 回答及操作
                |-> 问题 / 审批 -> 等待你的回复 / 等待授权 -> 恢复当前动作
                |-> 停止 -> 正在停止 -> 已停止
                +-> 失败 -> 保留输出 + 原因 -> 复制错误 / 编辑后继续
追问 -> 排队和发送策略 -> run.started -> 开始本轮计时
```

有待发送的草稿时，停止和发送同时可见。发送提示沿用现有队列偏好，停止只作用于
已分发的本轮，草稿和附件不变。编辑后继续把原提问文字追加到草稿，等待用户发送。
上下文用量达到 70% 后在环旁显示百分比，90% 时使用警示色。

原始提问留在正常文档流。提问滚出后，同一位置用 36px 高的单行摘要吸顶，超长省略。
吸顶前后保持气泡底色和文字颜色，发送失败时沿用错误配色。摘要和原文弹层复用
`MessageSelectionContent` 及 `UserMessageAttachments`，保留文件批注、选文引用、
3D 与 OpenMotion 徽标。摘要中的图片附件显示为文件芯片，展开原文时可查看图片。
点击正文或箭头切换原文弹层，文件链接可直接在 Workspace 中打开。首次打开时，
待文件浏览器完成初始目录定位再处理文件请求，避免目录定位取消预览。
只有当前吸顶的轮次挂载摘要内容。下一轮进入视口后撤下旧摘要。运行状态吸附在摘要下方。

重新加载会话时，`ThreadGlass` 在消息挂载和滚动位置恢复后、首帧绘制前读取
原生吸附位置，让玻璃与渐变遮罩同时出现。未吸附时，背景只覆盖 Header。

2026-09-16：用户消息吸附背景采用
[Glassmorphism Navbar](https://www.shadcn.io/blocks/navbar-glassmorphism) 的材质：
`bg-background/60` 和 `backdrop-blur-[20px]`（20px）。玻璃层各边均不画边框或阴影，
原气泡尺寸不变，工作状态条紧接吸顶摘要的下沿。
用户气泡保留 `user-message` 底色，毛玻璃覆盖聊天面板整行宽度，包含正文左右留白。
滚动视口与 turn 使用全宽，线程视口向外覆盖 `AgentMessage` 的水平内边距。
正文、吸顶条、Trace、回到底部按钮和输入框共用居中的 `max-w-3xl` 阅读列。
桌面右侧 Workspace 停靠时，阅读列最小左边距为 24px，关闭后或手机上为 16px。
最小右边距始终为 20px。宽度足够时维持原来的居中位置，背景始终覆盖聊天面板全宽。
Header 与吸附消息共用 `ThreadGlass` 的一块背景，避免相邻的两层背景模糊在
Header 下沿形成色差。滚动视口向上覆盖 35px Header，`StickyFreeze` 与跳转定位
共用 `AGENT_CHAT_HEADER_HEIGHT` 偏移。未滚动时的正文起点和输入框位置保持原样，
自动跟随时以扣除 Header 后的阅读区域计算落点。Header 只绘制前景，不再独立画背景。
`StickyFreeze` 只负责原生吸附。`ThreadGlass` 按气泡实际位置判断吸附，避免
哨兵与气泡之间的布局间距导致背景提前出现；后续只测量视口内的吸附条，
背景下沿跟随最下面一条；流式状态也共用同一材质。被下一轮消息顶走的旧气泡
在 Header 下沿裁切，避免盖住标题。滚动位置、高度和侧栏宽度变化会同步更新背景。
背景向下延伸 32px，该层自身的 alpha 遮罩让底色与模糊一起渐隐；前景保持清晰，
整个区域只保留一条下沿渐变，不叠加实色边框、阴影或第二块玻璃。
材质直接跟随原生滚动；消息展开、收起仍沿用现有 Motion 动效和减少动态效果设置。
不支持背景模糊、要求减少透明度或提高对比度时使用实色背景，保留下沿渐隐。
消息视口不使用 `scroll-fade-b` 的 `mask-image`：它会让浏览器中的后代背景模糊
失效，表现为文字只变淡、仍清晰可读。输入框上方的渐隐由 `MessageScroller` 内
独立的 `message-scroller-fade` 覆盖层绘制，高度仍为 `min(12%, 40px)`，
不参与布局、不拦截指针，跳到最新消息按钮位于它上方。

```text
Chat panel, including both side gutters
  +---------------------------------------+
  | Header foreground                     |
  |                     [opaque bubble]   | <- ONE background/60 + blur(20px)
  | Working... (while stuck)               |
  | 32px alpha fade of both fill and blur  |
  +---------------------------------------+
  -> assistant content scrolls behind the glass
Scroller bottom -> separate background gradient -> composer
```

```text
Mount history -> restore scroll in layout effects -> pre-paint geometry read
                                                          |
                                                   message + mask
```

```text
[User message background]
            | exact measured height (including fractional pixels)
            v
[pixel grid] Working...
Thinking  2.3s  v
  Thinking content
```

浏览器验证入口为 `/tests/agent-preview.html`，工作状态预览可切换开始 / 结束、
减少动效及深色模式。

### Agent Trace 连续分组（2026-12-13 已确认）

主聊天和 Workspace 子 Agent 的「执行过程」共用 `groupTraceBlocks` 和
`TraceGroupView`，Workflow 详情沿用原来的展示。正文由 `assistantPieces`
一次划分。过程中的相邻文本按块逐条显示，最后的回答在总 Trace 外。流式运行时
当前动作吸顶，完成后累计摘要带有常显箭头，默认收起，有在途后台任务时沿用原来的展开规则。

```text
WorkingStatusLine
  Skill
  Text
  Tools (expanded)
  | Read
  | Bash
  |   output
  | MCP
  Text
  Images (expanded)
  | [wide][tall][wide] ...
  Compact
  Agent / Workflow
Answer
```

- 每次明确的 Skill 调用独立展示。读取 SKILL.md 属于普通 Read。思考、文本、
  图片块、子 Agent 来信、任务通知、压缩和专用卡片会中断分组。Codemode 的子工具
  留在父卡片内。任务计划和 StructuredOutput 不占行。
- 相邻普通工具与外部 MCP 组合。首个调用直接展示，第二个到来时默认折叠为组。
  手动打开的单个工具保留展开状态。组展开后，整段内容共用一条左侧竖线，
  跨越行间距和工具详情，到组末结束。组内各工具保持自己的折叠和复制行为。
- 折叠运行组参考 [Be UI Reasoning Text 的 Swap](https://beui.dev/components/agents/loading-states/reasoning-text)。
  图标和文字沿半径为一行高的圆弧自下向上滚动。等角反向旋转抵消文字倾斜，
  让标签始终朝前，透视和纵向缩放表现远近。上一项在渐变区保留约三分之一行，
  下次切换时沿弧线淡出。按调用 ID 触发 `SPRING_SWAP`，减少动效时直接替换。
  并发调用完成时不倒退。
  流式回复末尾的组在两次调用间保留滚轮，当前图标在调用完成后继续播放，
  文字高亮随执行结束而停止。上方上一项和正在退出的项使用静止图标。
  组内调用结束且出现后续内容、回复结束或历史回放时显示调用总数和失败数。
  组计数与整条消息的分类统计独立。
- Read 读取图片、image_read 及其 MCP 别名连续出现时默认展开图片组。单次读取
  使用原工具行，展开后与图片组共用同一预览。缩略图高 80px，宽度随原图比例变化，边框覆盖在图像边缘，
  不裁切、不加内边距。图片可横向滚动，点击或按 Enter 打开共享 Lightbox。
  普通 Read 的信息按钮在图下显示路径。image_read 的信息按钮在图上显示输入，
  在图下显示模型输出。生成及编辑图片继续使用各自的卡片。

### Agent 工具图标

主聊天与 Workspace 子 Agent 的工具行、折叠滚轮共用
[ToolIcon](../agent-ui/src/features/agent-message/components/tool-icon.tsx)。它只负责左侧工具图标，
不处理右侧状态、组摘要或详情。工具行通过 `ToolIconScope` 传递当前项标记，
滚轮和 Codemode 模型调用直接给 `ToolIcon` 传入 `current`。默认使用静止图标。

独立行、滚轮当前项、展开行及 Agent / Workflow 卡片的左侧工具图标统一使用
`size-(--text-ui)`（默认 15 × 15px）。工具组和图片组的左侧图标也使用相同尺寸。
调用方只设置间距和颜色，避免父级字号或嵌套 SVG 的样式改变图标大小。
Bash 和 `node_repl` 共用终端 SVG 的 `viewBox` 补偿内部留白。右侧状态图标、
展开箭头和滚轮上一项的透视缩放保持原样。

```text
工具行 / 滚轮 -> 按调用名、命令或服务名选 kind -> ToolIcon
  +-- 只有静态组件                   -> 原图标
  +-- 历史 / 非当前项 / 减少动态效果 -> 静止图标
  +-- 本轮末尾工具且支持动效         -> Motion 共享可视区监听
        +-- 屏幕内                   -> 局部 SVG、帧带或组件动效
        +-- 屏幕外或已折叠           -> 仅保留同尺寸的图标位置
```

[图标识别](../agent-ui/src/features/agent-message/tool-icon-kind.ts) 与工具统计、标题和分组分开。
Bash / shell 只检查首个执行文件，允许常见的 `cd … &&`、环境变量和命令路径前缀；
不执行命令，不从描述、参数或管道后续命令推断图标。未识别的命令保留 Qingicon 终端动效。

| 调用 | 当前项动效 | 静止 |
| --- | --- | --- |
| Read 文本、`cat` / `head` / `tail` | 文件内扫描 | Codex 书本（与 Memory 共用） |
| Write / Edit | 写入行 / 笔尖移动 | FilePlusCorner / FilePenLine |
| `ls` / `tree`、原生 ls | 逐行列出 | 文件夹 |
| `rg` / `grep` / `git grep` / `fd`、原生 Grep / Glob / find | 文件外框固定，内容行复用 Bash 的分段上卷动效 | SearchCode |
| `curl` / `wget` / HTTPie、WebFetch / WebSearch | 旋转地球 | 地球 |
| 3D Creativity 技能、原生工具和 MCP（含打开项目） | 三色虚线立方体绕竖轴匀速旋转，每圈 3 秒 | 原版三色 `BoxDashed` |
| Application Control 技能、`application_control_*` 和对应 MCP 调用 | 青绿信号弧由内向外依次亮起，每轮 1.5 秒 | 蓝色屏幕、青绿信号和橙色源点的 Lucide `Cast` |
| Computer Use 技能（`computer-use`、`computer-use:computer-use`） | 右上角薄荷绿圆点轻微放大，向外扩散一圈后淡出，每轮 1.8 秒 | 紫色屏幕、靛色支架和薄荷绿实心点的 Lucide `MonitorDot`，与「＋」插件菜单共用 |
| 其他 Skill | Dashboard 星光、OpenMotion 场记板、`registered-computers` 指针，其余技能快速翻页 | 专属图标或与 Memory 共用书本 |
| memory | 慢速翻页 | 书本 |
| Read 单图、`image_read` | AnalyzingImage 扫描 | Codex 图片（imageView） |
| `image_gen` / `image_edit` | 共用图片生成动效 | Image / Images |
| `cua_repl` / `registered_computers` / `cdp` | 指针移动、点击 | 显示器 / 显示器 / 云浏览器 |
| 其他 Bash / shell、`node_repl` | 终端光标闪烁与输出上卷 | QiRectangleTerminalAi |

显式 Skill 和 memory 按调用识别；Read 读取 `SKILL.md`、`MEMORY.md` 仍是文本文件。
每个正在回复的 Trace 最多播放一个工具图标。末项为独立工具时播放该工具，
末项为工具组时只播放组内最后一个工具，展开与折叠使用同一规则。
该工具完成后保持播放，直到下一项出现（包括文本、思考、压缩、最终回答）或本轮结束。
之前的并发调用即使仍在运行也保持静止。历史 Trace 重新展开时所有图标均静止。
执行状态仍由标题、运行提示及错误标记表达。当前图标滚出可视区后暂停，其他项不接替。
滚轮只保留当前行、上一行及最多一条正在退场的旧行，调用 ID 决定行的复用。
可见的运行中标题沿用原来的深浅色扫光，移出视口后停止。系统「减少动态效果」
在运行中切换时立即更新当前图标和滚轮。图片扫描和 Write 使用位移与固定裁剪，
吸顶摘要的遮罩和文字等距反向移动，整句扫光不复制文字。

普通工具组按未变化的 block 引用跳过重复渲染。收起已打开的分组会保留详情状态，
隐藏区域的运行指示器停止旋转。Read 按工具和输出复用分类，标准文本输出只在首次
打开详情时解码，输出替换后重新判断。图片路径、缩略图和灯箱沿用原来的显示规则。

```text
流式更新 -> 变化的工具行 -> 保留其余详情
Read     -> 输出分类     -> 展开时读取正文
滚轮     -> 退场行 (0..1) + 上一行 + 当前行
```

静态图标直接在映射表中引用已有组件。帧带取自本机 Codex 26.1209.22210 的图标资源，
按原节奏采样为每秒 60 帧的 32px 单行 WebP 遮罩；`tool-icon.css` 中 `--frames` 是宽高比。
`still.webp` 从左到右为目录、网页、图片、书本、桌面、浏览器、会话压缩。不为别名复制资源，
运行时不依赖本机安装 Codex。

Agent、Workflow、Canvas、白板、Visualize、Codemode 外层及未匹配的 MCP 保留静态图标和原有状态提示。
Codemode 内部按显示顺序只允许最后一项播放，模型调用排在子工具之后。
`generateImages` 复用图片生成动效，分类调用仍用静态图标。

### 权限审批与回答问题

2026-09-11：按用户指定，问题使用 Beautiful UI ApprovalCard，工具审批使用
BE UI ToolApproval。两者直接替换 Chat composer，共用原有 `w-full max-w-3xl` 容器；
请求队列一次显示一张卡片，最后一张完成后恢复输入框、未发送文字及附件。

```text
Chat / message list
  |
  +-- composer slot (same width)
       +-- pending question -> ApprovalCard
       +-- pending tool     -> ToolApproval
       +-- no requests      -> Chat composer + preserved draft
```

入口为 `components/primitives/ApprovalCard.tsx`、`GlideMenu.tsx`、
`components/agents/tool-approval.tsx`；业务组合和结果摘要位于
`features/agent-message/components/interaction-card.tsx`。它们复用本地 Button、Input、
AgentCode、Collapsible 和主题 token；上游演示用 Button / foundation 全局样式不纳入应用。

问答支持单选、多选、自定义文本、前后翻题和整组跳过。末题明确提交，提交错误保留
答案，断线禁用操作；服务端确认后才移除卡片。工具显示原始参数，允许本次或跳过。
所有文案支持中英文。卡片出现和问题切换使用 150–160 ms 透明度 / 小幅位移，悬浮层
150 ms；键盘翻题与 reduced-motion 立即更新。正文限高并内部滚动，窄屏按钮可换行。
2026-09-12：问答卡片的选项行间距为 2px，每行上下内边距各 6px；正文上下内边距
减半为各 8px（sm 及以上各 10px），底部操作栏上下内边距减半为各 6px。标题、
说明字号及自定义输入框保留原样。GlideMenu 继续测量实际选项位置，让悬浮高亮
与紧凑后的行高对齐。
协议和 provider 差异见 [权限审批与问答](agent-interactions.md)。

问答摘要在收起和展开时均与 Trace 工具行左边缘对齐，块内文字左对齐，保留原有
展开 / 收起入口。外层使用透明底色、`border-border` 细框、共享圆角和 `px-3 py-2`
内边距。使用 `w-max min-w-0 max-w-full` 让宽度由最长一行内容加边距决定，
并限制在消息区内；超长文本自动换行。
已回答标题使用 Lucide `message-circle-question-mark`，轮廓填充共享 `status-success`
绿色，保留清晰的问号；跳过、取消等未回答状态使用 `triangle-alert` 和 `status-warning`
黄色（含浅色 / 深色主题）。取消显示“已取消”，右侧箭头随展开 / 收起更新方向。
每个问题逐行添加 Markdown 的 `> ` 引用语法，复用 `MessageResponse` 静态渲染；
回答保留原始文本和换行，用 CSS `::before` 生成装饰性 `>`，不写入回答内容。
问题和回答正文使用 `text-sm`（14px），多个问题之间仅保留空白间距。
2026-09-12：历史记录通过原生工具的结构化 metadata 恢复问答结果，Claude 的
`toolUseResult.questions/answers` 和 Pi 的 `details.questions/answers` 统一进入
现有 `InteractionResolution`。回放合并必须保留问答 resolution，并按 toolUseId 归属
到对应消息；不能把英文工具回执反向解析成答案。原始答案保留标点、空白和换行。
摘要出现时做 150 ms 淡入。
展开 / 收起复用 Base UI Collapsible 的按钮语义，由 Motion 驱动：外框使用布局
transform 过渡；正文通过带 20% 柔边的斜向 alpha 遮罩显隐，从左上的收起区域向
右下展开，收起时反向推进。外框、遮罩、箭头和后续消息共用
`questionSummaryTransition`：展开 180 ms、收起 120 ms，使用共享 `EASE_OUT`，
同时开始和结束。卡片自身持续 `overflow-hidden`，使正文在所有中间帧都裁剪在
当前外框内；标题栏保持可见，不逐帧动画宽高、不缩放正文文字，连续点击可反向。
正文使用 `AnimatePresence mode="popLayout"` 并向左锚定，退出时立即释放布局占位；
退出节点自身同时保留 `absolute`，防止临时样式清理后重新占位并触发末尾回弹。
外框从左上角缩放，按钮的命中区域同步缩放；标题和箭头分别做位置补偿，保持文字
与图标尺寸，箭头保持右侧锚定，避免点击区域提前缩窄导致指针变化。
正文遮罩、外框收起及后续内容移动同时开始、同时结束。退出中的正文立即设为
`inert` 和 `aria-hidden`，完成淡出后卸载；键盘与辅助技术触发、
减少动态效果模式下立即切换。保留由最长文本决定的宽度和现有状态图标。
问题摘要与同一消息流共用 Motion `LayoutGroup`；后续工具行、正文、操作栏和后续
消息只做位置过渡，与卡片采用相同的 180 / 120 ms 节奏。滚动容器通过 `layoutScroll`
参与测量，滚动校正优先锚定 `data-layout-scroll-anchor` 标记的外层工具行，避免将
按钮的动画位移当成实际滚动。被动位置节点使用固定 `layoutDependency`，由卡片
展开状态及正文退出触发布局测量，流式文本更新不主动触发布局动画。正文容器允许
位移内容溢出，执行过程的 AgentDisclosure 通过 `overflowWhenOpen` 在自身展开完成后
释放裁剪，收起时恢复裁剪，避免嵌套卡片切换时截断移动中的内容；键盘、辅助技术
和减少动态效果分支仍立即更新。

```text
Message area
                        +----------------------------+
                        | (?) Answered             ^ |
                        | | Markdown question        |
                        | > A longer answer text     |
                        |                            |
                        | | Next question            |
                        | > Answer text              |
                        +----------------------------+
                        +----------------------------+
                        | (!) Skipped / Cancelled  v |
                        +----------------------------+

(?) green filled question icon; (!) yellow warning icon
```

安装命令（在 `agent-ui/`）：

```sh
npx shadcn add https://www.beautifului.dev/r/approval-card.json
npx shadcn add @beui/tool-approval
```

再次安装时保留已有 AgentCode、AgentDisclosure 和共享 ease，审阅本地协议接入、
错误 / 跳过 / 自定义文本处理和主题适配，不能直接覆盖为上游演示逻辑。

2026-10-09：待处理问答和工具审批均支持整体折叠，默认展开，标题右侧使用共享
Button / CollapsibleTrigger 的箭头入口。按钮使用常驻 `outline` 描边和 `text-foreground`，
箭头为 16px、2.5px 描边，保持 24px 按钮尺寸，展开与收起时均清晰可见。
问答标题保留当前题号及问题，展开时完整
换行、超长问题内部滚动，收起时单行截断；工具标题保留请求标题、工具名和审批状态。
正文与底部操作栏一起收起，卡片继续占用 composer 插槽。断线和提交错误提示始终
位于折叠区域之外；提交中仍可折叠，并保留标题状态。每个新请求默认展开。

```text
Composer slot
  +-- expanded  [question + progress / tool + status] [^]
  |            [options + input / reason + parameters]
  |            [navigation]             [skip] [submit]
  +-- collapsed [question + progress / tool + status] [v]
               [connection / submission error, if any]
```

两类卡片复用 Base UI Collapsible 和共享 `collapsePanel`，正文使用 `keepMounted`
保留答案、当前题号及已渲染参数；收起时立即设为 `inert` / `aria-hidden`，隐藏操作
不可聚焦。收起问答会取消尚未执行的鼠标单选自动翻题计时器。ToolApproval 的
`open/defaultOpen/onOpenChange` 现在控制整张卡片的正文及操作栏，移除独立“查看详情”
入口，提交状态变化不再自动收起。面板高度和箭头共用 200ms / `EASE_OUT` 过渡，
键盘触发及减少动态效果模式下即时切换。桌面和窄屏使用相同结构。

### Workspace 初始状态

2026-09-22：首次进入页面时，右侧 Agent Workspace 默认收起。`WorkspaceShell`
显式传入 `defaultOpen={false}`；右上角开关、文件链接和 Agent / 任务详情入口仍可
展开面板，宽度与已有展开 / 收起动效沿用现有实现。

```text
Page mount -> Workspace closed
Toggle / open file / open agent detail -> Workspace open
```

### Workspace Agent 详情标签

2026-09-10：Workspace 的“提示词 / 执行过程 / 输出”按用户指定，复用 sidebar
Agent / Code 切换的 `TabsList` default 变体；按最新尺寸调整使用 `size="sm"`：
32px 高圆角底座、选中块滑动，激活项显示对应图标。图标与文字的弹入由共享
`components/assistant-ui/tabs-trigger-content.tsx` 实现，两处沿用同一组弹簧参数。
标签文字统一为 12px，图标为 14px，宽栏左右内边距各 8px，窄栏各 4px，避免截断选项。
减少动态效果时，激活图标和文字直接显示；面板沿用原有内容与滚动逻辑。

```text
Agent information
  +---------------------------------------+
  | Prompt | [icon Execution] | Output    |
  +---------------------------------------+
  Current panel content
```

### Workspace 电脑桌面

2026-10-12：按用户确认的简化首版，Workspace 首页与标签栏增加「电脑」，点击后直接
显示 Debian 13 开发容器的完整桌面，并可使用鼠标、滚轮、键盘与 noVNC 触摸手势。
复用现有 Workspace 调宽 / 放大控件；窄屏电脑标签将 Workspace 展开到整个视口宽度，
画面铺满其内容区域，其他标签仍沿用原有抽屉宽度。
不增加 Agent 控制、接管或交还工具栏。

```text
Desktop: sidebar | chat | Workspace [tasks] [files] [computer] [expand]
                        | Debian desktop fills the remaining panel    |
Mobile:  full-width Workspace tabs / close
         Debian desktop fills the remaining Workspace area
State:   connecting -> desktop / unavailable / disconnected [Reconnect]
         network error / disconnected -> wait 3s -> connecting

Computer tab + visible Workspace -> GET /api/sandbox/computer
  available:true -> lazy noVNC RFB -> /api/sandbox/computer/stream (WS/WSS)
  close / tab switch / page hidden -> release keyboard and disconnect
  reopen / page visible           -> connect to the same persistent desktop
```

使用 `@novnc/novnc` 的公开 RFB API；`scaleViewport=true` 将固定分辨率桌面缩放到面板，
`resizeSession=false`，面板尺寸变化不修改共享桌面分辨率。画面由二进制 RFB WebSocket
传送，不通过聊天消息或截图轮询。连接前读取 `{ available: boolean }`；无桌面、HTTP 错误、
握手失败和断线均给出中英文状态及重连按钮，每次连接最多等待 15 秒。
网络错误、5xx/408/429、连接超时或桌面断线时，释放旧连接与输入，3 秒后自动新建连接；
认证/安全握手失败、其他 4xx、非法状态响应和未配置桌面不自动重试。
关闭 Workspace、切换标签或页面隐藏时同时取消重连计时器，恢复可见后才重新连接。
状态切换使用 150ms 淡入，减少动态效果时立即切换并关闭 spinner 旋转。

noVNC 在预览或 Workspace 首次需要连接时加载；此面板不使用 `keepMounted`。隐藏整个 Workspace
或浏览器页面也会断开连接，避免隐藏画布继续处理键盘输入；不会关闭服务端桌面进程。
画布可通过 Tab 聚焦，Control + Alt + Escape 将焦点退回面板，之后可用 Shift+Tab 返回
标签栏。鼠标与触摸使用 noVNC 原生处理；本首版没有另设手机软件键盘或剪贴板工具栏。

本机 Computer Use 开始调用时，右上角会话详情显示「电脑」只读预览，侧栏同步显示串流图标。
浏览器操作、环境查询、原生应用操作、对已有变量的后续调用和重置会话都适用。
当前 Workspace 标签保持原位。点击预览才打开电脑标签，桌面端沿用侧栏，移动端使用全宽抽屉。
摘要使用独立的只读连接，已打开电脑标签时复用其画面。预览和工作区都不可见时停止接收画面。

```text
Live cua_repl.js / js_reset ---> Session details / Computer (read only) + sidebar
                                                     |
                                               click v
                                            Workspace / Computer
History, replay, node_repl, registered_computers ---> no activation
```

[Runner](../services/agent-runner/ts/src/harness/desktop-app/computer-activity.ts) 依据实时 `tool.started`
的工具名 `mcp__cua_repl__js` 或 `mcp__cua_repl__js_reset` 触发预览，无需等待代码参数。
参数更新、历史回放、通用 JS 与登记的远程设备均不触发本机预览。
切换会话或重连时读取 Runner 当前活动状态。最近一次激活的会话显示共享桌面的预览。

入口：[WorkspaceComputerView](../agent-ui/src/features/workspace/views/workspace-computer-view.tsx)、
[computer-connection](../agent-ui/src/features/workspace/computer-connection.ts)。
`@types/novnc__novnc` 的声明仍指向旧 `lib/rfb` 路径，`src/types/novnc.d.ts` 仅将该类型
映射到 1.7 的包根 ESM 入口；运行时只导入公开包入口。

### Workspace 标签切换性能

2026-11-15：Workspace 顶部模块的内容切换采用
[Animate UI Page Transition 的 zoom](https://animate-ui.com/docs/primitives/animate-ui/page-transition)：
旧内容在 200ms 内放大到 1.04 并淡出，新内容从 0.94 在 400ms 内缩放、淡入，
直接复用 Animate UI 的 `ease.leave` / `ease.out`。本地
`components/animate-ui/primitives/animate-ui/page-transition.tsx` 使用浏览器
View Transition API，适用于项目当前 React 19.2；上游路由组件要求 React 19.3。
仅内容区域生成快照，按现有圆角裁剪，标签栏继续原有展开弹簧。首次显示不播放；
快速切换取消旧过渡并显示最后选项；键盘操作、隐藏面板和不支持该 API 的浏览器直接切换，
减少动态效果时只淡入淡出。文件面板保留原 DOM、编辑和滚动状态；电脑、白板在内容
切换提交时立即卸载，退出动画由快照完成。

```text
Tab -> capture old panel -> commit new panel -> zoom old/new snapshots
                            Files stays mounted; Computer / Whiteboard unmount
Tab bar / chat -> live UI outside the snapshots
```

浏览器回归：打开 `/tests/components/motion/workspace-tabs-browser.html`，点击
**Run workspace tab checks**。验证缩放关键帧、文件输入保留、电脑卸载、连续切换和圆角裁剪；
追加 `?dark&narrow&reduced-motion` 检查深色、窄容器和减少动态效果。

2026-09-12：「任务和活动」与「文件」互切时，保留挂载的文件浏览器不得随
tab 切换或 Shell 重渲染而重新执行。`WorkspaceTabs` 用 `useMemo` 固定
`ExpandableTabs` 的 `items`，让 `keepMounted` 面板的 content element 保持引用；
`WorkspaceSidebar` 只根据顶栏模块切换器确定最小宽度。文件浏览器根据自身内容宽度
选择分栏或浮层，忽略隐藏时的零宽度，工具栏不再推宽 Workspace。
`workspace-files-context.tsx` 拆成 `useWorkspaceTab`（activeTabId，仅 Workspace
内部使用）和 `useOptionalWorkspaceFiles`（打开文件请求，供聊天与文件浏览器使用），
切 tab 不再重渲染聊天区的文件链接和任务卡。
实测（dev 构建，128 行文件树 + 一个源码预览）：切换 long task 从 51–55ms 降为 0，
点击到第二帧从 101–118ms 降为 43–64ms，动画期间文件树不再出现在 CPU profile 中。
标签栏按图标、计数、内边距和展开后文字的宽度计算最小宽度。ResizeObserver 观察
固定部分和文字测量节点，避免标签弹簧逐帧改变 Shell 宽度。桌面 Workspace 从折叠
状态展开时，右侧面板按最终宽度平移，聊天区同步让位。聊天区隔离侧栏宽度变量，
列样式只匹配受影响的元素。已展开时保留宽度过渡，拖拽和减少动态效果时直接调整。

2026-09-10：按用户确认的桌面 / 移动端布局，保留主侧栏、聊天区和 Workspace，
项目标题的加号与空白对话的目录标签共用
[DirectoryPickerDialog](../agent-ui/src/features/project-directory/directory-picker-dialog.tsx)。
弹窗使用现有 Dialog、Input、Button、FileBrowserTree 的 compact 变体与
CreateFolderDialog；目录行沿用共享文件树高度，仅显示文件夹。桌面工具栏单行，移动端新建
文件夹按钮换行，底部已选路径位于取消 / 使用按钮上方。弹窗与树沿用共享动效、
键盘操作和 reduced-motion。

目录滚动区直接沿用 FileTreePane 的 `card` 底色、底部留白、稳定滚动条槽、
inline-size 容器与 overscroll 设置；树外不加顶部或侧边留白，吸顶边界与文件浏览器一致。
吸附底色只用于有子项的展开目录实际停驻的区间；折叠目录、空目录经过遮挡区，或展开目录
被自身子树末端推离吸附位置时，保持普通底色。真实选中状态单独保留。

```text
Project [+] -----------+                    Existing project [+]
Empty chat cwd chip --+-> Working directory          |
                          | browse / type path       |
                          | create child -> select   |
                          v                          v
                       Use directory ----------> Local draft (cwd)
                                                   |
                                             First message
                                                   |
                             WS init(cwd, harness, model, text)
                                                   |
                                    sessionId -> Sidebar project group
```

目录读取与新建直接使用 `GET /api/sandbox/files/list`、
`POST /api/sandbox/files/mkdir`；使用前重新验证目录，关闭弹窗会取消读请求。
新建文件夹后自动选中，点击使用才进入草稿。目录本身不产生空项目分组，首条消息经
`/api/sandbox/agent/ws/session` 创建会话，收到 `sessionId` 后加入按 cwd 聚合的侧栏。
已有项目的加号直接以该 cwd 开新草稿。空白对话更改目录不重置输入文字或附件，
已完成与进行中的上传保留绝对路径；之后新增的附件上传到新 cwd。发出首条消息后，
目录标签只读。

默认目录由后端启动时的 `WORKSPACE_DIR` 决定；未设置时使用后端进程用户的
`homedir()`。会话列表接口返回 `active_cwd`，前端用它初始化默认项目和新对话。
项目标题加号从该目录打开选择器，空白对话的目录标签则从当前草稿的 cwd 打开。
选择目录只改变该草稿，不修改服务端默认目录。

2026-09-18：侧栏组内 session 先 pinned，再按 `lastModified` 降序。项目按该工作目录
里最新一条 session 的时间排，不把进程 `active_cwd` 钉在顶部；`active_cwd` 仍只用于
空列表默认目录和新对话。旧的 pinned session 不会把整个项目顶上去或沉下去。

```text
Sidebar
  /recent  (max lastModified)
    session-old (pinned)
    session-new
  /older
    session-mid
```

2026-10-24：侧栏会话行尾按 `Tag / Pin / 更多` 排列，复用现有 20px 图标按钮样式；
标题为三个按钮预留宽度。已置顶的 Pin 填充并常显，未置顶时跟随行悬停或焦点显示，
不再在标题左侧重复显示置顶图标。侧栏更多菜单仅保留归档和删除，聊天页头更多菜单
仍保留 Pin。点击 Pin 不打开会话，状态与持久化沿用 `useSessionList.setPinned`。

每个项目使用 `@animate-ui/react/primitives/pinned-list` 的独立布局组，
`PinnedListItem asChild + customTrigger` 组合现有 `SidebarMenuSubItem`，保持 `ul / li`
结构与按钮、标签弹层、菜单的基础实现。沿用库的弹簧（stiffness 320、damping 25、
mass 0.8），置顶或取消置顶时整行移动，其他行同步让位；移动中可反向切换。
侧栏实际滚动容器通过业务层 `motion.create(SidebarContent)` 启用 `layoutScroll`。
取消置顶后移出当前前 5 条时，`AnimatePresence popLayout` 保留旧行，下移一行并以
180ms / 共享 `EASE_OUT` 淡出，结束后卸载；退出行立即 inert 并从辅助技术隐藏。
仍可见的行保留原按钮焦点；聚焦行移出分页时，焦点接续到同项目同位置的替代行 Pin。
减少动态效果时立即重排、退出，不执行位移或缩放。

同一项目当前筛选结果里存在置顶会话时，显示「置顶 / 未置顶」两个分区标题；
没有置顶会话时恢复无分区标题的列表。标题使用 `text-xs`、正常字重和
`text-muted-foreground/60` 三级文本色，与会话文字左侧对齐。标题与首条会话、
置顶末条与未置顶标题之间均为 8px。两个分区仍合计默认显示前 5 条，标题不计入
分页；即使当前可见会话全部置顶，也保留「未置顶」标题及原有「更多」入口。
标题和会话是同一 `ul / AnimatePresence` 中的同级稳定节点，跨分区移动不重挂载
会话。首次置顶时标题淡入，取消最后一个置顶后标题淡出；减少动态效果时立即切换。

```text
Project
  置顶                       (tertiary, 12px)
     | 8px
  Session A     [Tag][Pin][More]
     | 8px
  未置顶                     (tertiary, 12px)
     | 8px
  Session B     [Tag][Pin][More]
  More
```

```text
[Session title......] [Tag] [Pin] [More]
                              |
                              v
                 setPinned -> same-project sort
                    |                   |
              still visible         outside first 5
              spring + make room    slide/fade -> unmount
                                    focus -> replacement Pin
```

2026-09-11：工作目录选择器与新建文件夹弹窗使用共享 `shadow-modal` token，
由 2px / 8px 的轻柔边缘阴影和 16px / 48px 的扩散阴影组成；浅色透明度为
6% / 14%，深色为 20% / 36%，突出嵌套弹窗层次。保留原有细边框和共享弹窗动效。
共享 Dialog 的遮罩使用 Base UI `forceRender`，嵌套弹窗同样显示现有的
`backdrop-blur-xs` 模糊和 10% 黑色遮罩。新建文件夹打开时，后面的工作目录弹窗
一同模糊；关闭后恢复清晰，焦点回到新建文件夹按钮。遮罩沿用透明度过渡及 reduced-motion。

```text
DirectoryPickerDialog / CreateFolderDialog
  -> shadow-modal -> soft edge + diffuse shadow
                  -> light / dark theme values

Page (blurred) -> Directory picker (blurred while child is open)
                -> Create folder (sharp + shadow)
```

### 文件浏览范围

2026-09-10：工作目录选择器、Workspace 文件浏览器和“数据与用量 → 文件浏览器”
固定以 `WORKSPACE_DIR` 为树根，沿用未配置时的 `homedir()` 默认值。目录列表接口
返回规范化的 `root`；根目录的 `parent` 为 `null`，前端据此截断树和面包屑。
跳转深层目录只补载根目录以内的祖先，子目录仍在展开时按需读取，不递归扫描整棵树。

```text
DirectoryPicker / Workspace / FileBrowserPage
                    |
                    v
             GET files/list
                    |
              root = WORKSPACE_DIR
              +-- project-a
              |     +-- src (load on expand)
              +-- project-b
```

后端解析真实路径后校验范围，拒绝上一级、其他绝对目录以及通向外部目录的符号链接；
列表不包含指向工作区外的文件或目录链接。手动输入越界路径会显示错误，保留当前树根。
选择器先读取工作区根目录，再定位草稿 cwd；旧草稿 cwd 越界时仍可从根目录重新选择。
消息中的外部文件仍可单独预览，但不会加载其父目录到树中。

此范围适用于 `files/list` 驱动的文件浏览；Skills 使用独立的资源接口，继续按技能
自身路径展示资源树。文件预览、上传、新建、删除及 Agent 执行的路径规则保持原有职责。

### 文件浏览器布局与文件树

2026-12-15，Agent Workspace 的「文件」与「数据与用量 → 文件浏览器」使用相同的两行布局。
第一行管理目录，第二行高 44px，横跨整个文件区。树、分隔线和正文从第二行下沿开始。

```text
Wide
+------------------------------------------------------------------+
| [Folder] workspace > repo > src      [Go] [Files|Git] [New] [Up] |
| [README.md x] [app.ts x]                  [Mode] [Bot] [Copy] ... |
+-----------------------------+------------------------------------+
| [Filter...] [Locate] [Sync] | Preview                            |
| v src                       |                                    |
|   app.ts                    |                                    |
+-----------------------------+------------------------------------+

Narrow / mobile
+----------------------------------------+
| [Folder] ... > src [Go] [Files|Git] ... |
| [app.ts v] [x]      [Mode v] [Bot] ... |
+-----------------------------+----------+
| [Filter...] [Locate] [Sync] |          |
| v src      floating tree    | Preview  |
|   app.ts                    |          |
+-----------------------------+----------+
```

- 面包屑只显示目录。点击空白或「前往目录」会原位编辑并选中当前路径。Enter 提交，
  Esc 取消并还原焦点。面包屑和输入框以 160ms 交叉淡入淡出，两侧图标各自原地显隐。
  退出中的控件标记为 `inert`，右侧仓库和目录操作保持原位。
- 面包屑的文件夹按钮是唯一的树开关，使用实例独立的 `aria-controls` 和 `aria-expanded`。
  收树后内容保留挂载，树退出焦点顺序。Workspace 顶栏的整体最大化仍然可用。
- 桌面文件区内容宽度达到 603px 时，树和预览各保留至少 240px 和 360px，分隔线占 1px，
  外框两侧各占 1px。拖动过分隔线后，长文件名不再触发自动扩宽。树变窄时先隐藏时间，
  再隐藏大小。分栏开合通过面板尺寸联动 240ms，可从中途反向，树中文字保持原有宽度。
- 在手机或不足 603px 的文件区，树覆盖在预览左侧，宽度最多 280px，右侧至少留 64px。
  200ms 过渡只平移树。选文件、切 Tab 或点击预览都保留树，正文宽度和顶部位置保持不变。
  键盘和减少动态效果模式直接切换。窄栏的文件列表、查看模式和次要操作使用下拉菜单。
- 已展开的树在并排与悬浮之间切换时，树左缘和预览右缘贴住容器。树宽、预览左缘与
  浮层阴影用同一条缓动曲线过渡 240ms，拖动反向时从当前帧接续。筛选焦点和文件预览
  保持不变。首次测量、树已收起或启用减少动态效果时直接套用目标布局。
- 「筛选文件」只匹配已加载的文件名和目录名，显示匹配数、命中项和祖先路径。
  输入时不发请求。清除或 Esc 恢复浏览时的展开状态，刷新图标跟随实际请求。
- 筛选框右侧的「在文件树中定位当前文件」取活动 Tab 的路径。仅补载缺失的父级目录，
  只在目标被遮挡或位于视口外时滚动，指针触发时短暂高亮，键盘触发时聚焦该行。
  定位保留预览和批注，不重新请求文件内容。无文件或文件在工作区外时，提示不可用原因。

```text
Active tab -> Locate -> load missing ancestors -> reveal row
                     -> excluded by filter -> keep query -> Back to filter results
```

### 文件预览模式 Tabs

2026-10-14：按用户指定，“源码 / 预览 / 批注”统一使用 `@beui/tabs`，入口为
`components/motion/tabs.tsx`。共享 `FilePreviewToolbar` 使用独立受控 Tabs，
以 `source / render / edit` 切换模式；外层文件标签继续按文件 ID 管理。
Agent UI 文件浏览器与 Agent Workspace 文件浏览器共用此实现。
文件标签在文件名前复用 `FileTypeIcon`，按文件名、扩展名与路径匹配文件树同款图标，
并跟随浅色 / 深色主题。图标固定 16px，标签按名称分配宽度，长文件名静态截断并保留扩展名，
同名文件附带父目录。悬停或聚焦可查看完整路径。关闭普通标签立即生效，未保存的 Office
文件保留确认。关闭最后一个文件后保留当前目录，焦点回到文件夹按钮。关闭全部放在更多菜单内。
文件标签也使用 BeUI `underline`，底部轨道与选中下划线均为 2px。
轨道仅覆盖实际文件标签的宽度，不延伸到空白区域；无文件时不渲染轨道。
使用 BeUI 内置横向滚动、选中项定位与键盘操作；文件 Tab 和内容面板通过独立实例 ID
关联 `aria-controls` / `aria-labelledby`。正文切换不重播入场动效，指针操作保留下划线滑动。
“批注”（英文 `Annotate`）沿用内部 `edit` 模式；HTML、DOCX 和 PPTX 均使用元素选取与批量提问。
工具栏只在有多个可用模式时显示模式切换。源码、表格和 PDF 的批注按钮使用 Lucide
`BotMessageSquare`，在当前视图中打开批注底栏。

```text
FileBrowserPage (full / compact)
  -> RichFilePreview
     -> FilePreviewToolbar
        +-- BeUI file tabs: file ID / underline / 2px track
        +-- BeUI mode tabs: source / render / office / edit
             office: edit and save a workspace DOCX / XLSX / PPTX
             edit enabled: loaded HTML / DOCX / PPTX
             edit renderer: HTML finder picker / Office element picker
        +-- FileAssistToggle: source / spreadsheet / PDF
```

模式使用 BeUI `segment` 样式，列表高 28px，标签高 24px，水平内边距各 6px，文字使用 11px 正常字重、16px 行高。
工具栏底部分隔线用内阴影绘制，让模式列表在 44px 的工具栏中上下各留 8px。
选中背景通过 `indicatorClassName="inset-0.5"` 四周再内缩各 2px，高度为 20px，
与列表外框的上下左右留白统一为 4px。文件标签、工具栏和窄栏模式菜单保持原尺寸。
底色读取 `tabs-background`，圆角分段选中指示器读取 `primary`。
支持方向键 / Home / End 切换，列表仅保留一个 Tab 焦点入口，焦点框在内部。
模式指示器移动使用共享 `SPRING_LAYOUT`（stiffness 360、damping 32、mass 0.6），
比 BeUI 默认弹簧更快收敛；通过 Tabs 的 `transition` 属性仅覆盖此模式列表，
工作表标签保留原有默认速度。键盘操作和减少动态效果时立即切换。

XLSX / CSV 底部工作表标签也使用同一 BeUI Tabs，选择 `underline` 样式。
列表与标签高 32px，文字使用 12px 正常字重；保留受控工作表切换与底部固定位置，
长标签通过 BeUI 自带的横向滚动与边缘按钮浏览。

```text
Preview toolbar: [Source | Preview | Annotate] -> BeUI segment
Workbook footer: Sheet1  Sheet2            -> BeUI underline
                 ------
```

安装命令（在 `agent-ui/`）：

```sh
npx shadcn add @beui/tabs
```

安装时保留现有 `lib/ease.ts` 和 `lib/utils.ts`，避免覆盖项目共享配置；
本地 Tabs 补充键盘导航、禁用外观和可见焦点，升级时保留这些行为。

### 视频文件预览

Agent Workspace 的「文件」、「数据与用量 → 文件浏览器」和 Skill 只读预览按需加载同一播放器。
Skill 保留原有文件栏。文件树仍由地址栏的文件夹按钮控制。

```text
Wide                                        Narrow / mobile
[Folder] workspace > videos      [Go]       [Folder] ... > videos
[demo.mp4 x]          [Download] [...]       [demo.mp4 v]      [...]
+------+-----------------------------+      +----------------------+
| Tree |       Video (contain)       |      |    Video (contain)   |
|      | [>] 00:12 --o-- 02:30 Vol F |      | [>] 00:12 ---o---- F |
+------+-----------------------------+      +----------------------+

Workspace / File Browser -> files/preview -> files/download ---+
Skill file tree -------------------------> skills/{id}/asset -+-> Range -> <video>
```

- 视频等比居中，初始暂停。点击画面或播放按钮切换播放状态。控件按预览区宽度适配，
  400px 起显示总时长与静音，500px 起显示音量滑块。浏览器支持全屏时提供全屏按钮。
- 焦点在播放器按钮上时，K 切换播放，左右方向键跳转 5 秒，M 静音，F 切换全屏。
  滑块保留键盘步进。启用减少动态效果时，中央播放图标直接切换。
- 切换文件或收起面板自动暂停。手机在文件页收起 Workspace 时保留已打开的标签。
  在同一预览内切回文件时恢复播放位置并保持暂停。关闭文件标签或文件版本变化后重置位置。
- MP4、WebM、MOV 等由浏览器直接解码。预加载元数据，媒体请求支持 HTTP Range。
  文件损坏、编码不受支持或网络异常时显示原因和原文件下载入口。
  TypeScript 的 `.ts` 和 `.mts` 继续显示源码。

### PDF 阅读与页面索引

Agent Workspace 与数据与用量的文件浏览器共用 PDF 阅读工具。宽屏时把工具放入
44px 文件标签栏，窄栏时在正文上方另留 40px。Skill 保留原文件栏，阅读工具独占一行。
缩放、查找和页码来自同一份 EmbedPDF 文档。换栏和切换主题不重新打开 PDF。

```text
Wide
[Address / Tree]                                      [Files | Git]
[report.pdf x] [other]    [< 1 / 4 >] [- 100% v +] [Find] [Tools] [Bot] [Download]
+--------------+---------------------------------------------------------------+
| File tree    | --  +--------------------------+                              |
|              | -   | PDF                      |                              |
|              | -   +--------------------------+                              |
+--------------+---------------------------------------------------------------+

Narrow / mobile
[Address / Tree]                  [Files | Git]
[report.pdf v] [x]                   [Bot] [...]
[< 1 / 4 >]     [- 60% v +]      [Find] [Tools]
| --  | PDF                                   |
| -   |                                       |
| [Page previews                           x] |
| [1]     [2]     [3]     [4]                 |

Tick -> preview at requested page -> choose thumbnail -> jump and close
                                  -> Esc / outside   -> keep reading position
Find -> [query  1 / 3] [Previous] [Next] [x] -> restore controls
```

默认按宽度阅读，纸张宽度上限约 960px。缩放菜单提供整页和固定比例。
输入页码后按 Enter 跳转。阅读区内的 Ctrl / Cmd + F 原位打开查找，Enter 和
Shift + Enter 在匹配项之间移动。更多阅读工具保留缩略图、目录、旋转、页面排列、
滚动方向、拖动和框选放大。文件浏览器允许对可提取的 PDF 文字添加 Agent 批注。
Skill 预览只保留阅读和复制。批注不会修改 PDF。

```text
Wide    [File tabs] [Page / Zoom / Find / Tools] [Bot] [Download]
Narrow  [File tabs]                              [Bot] [...]
        [Page / Zoom / Find / Tools]

PDF text -> [Copy | Annotate] -> [Comment... ^] -> #1 ... #n
    [Bot] -> select text ---------^                 |
             [Locate | Hide | List | Clear | Add to chat | x]
                                             |
                              Composer draft -> manual send
Message reference -> check revision -> restore glyphs -> verify text -> reveal
```

支持跨页选文。触屏可双击选词或从文字上横向拖选，纵向滑动继续翻阅。
选取完成后再从 EmbedPDF 读取文字，遵守文档复制权限。每行矩形只在当前预览中保留，
跟随滚动、缩放、旋转和页面排列更新。PDF 的 `file_annotation` JSON 使用 `kind: "pdf"`，
保存文件路径、可用的文件版本、选区 ID、编号、完整原文及 `start` / `end`。
端点的 `page_num` 从 1 开始，`glyph_index` 从 0 开始并包含结束字形。
点击聊天引用时核对版本和原文，恢复选区并定位到起始页。文件已变更时提示重新选取。

多页文档在左侧使用 BeUI Preview Rail。短文档每页一格，长文档按可用高度抽样，
保留首尾和当前页。点击刻度打开对应页的缩略图，选中缩略图才跳页并收起浮层。

| PDF 阅读区宽度 | 长文档刻度间距 | 缩略图浮层 | 缩略图按钮 |
| --- | --- | --- | --- |
| ≥ 600px | 9px | 左侧纵向，宽 144px | 每行高 132px |
| < 600px | 22px，保留触摸间距 | 底部横向，列表高 128px | 每项宽 92px |

方向键及 Home / End 可切换焦点。缩略图列表使用 TanStack Virtual，仅挂载可见项及
两端各 2 项，行卸载时释放图片对象 URL。

### 文件树虚拟化（2026-11-11）

按用户确认的方案，共享的 `FileBrowserTree`（Workspace 文件树、工作目录选择器、
Skill 资源树）从嵌套的折叠面板改为扁平的虚拟列表，窗口计算使用
`@tanstack/react-virtual`。行高 26px、行距 1px 不变；只挂载视口上下各 12 行以内的行，
以及当前键盘焦点所在的行。细节和验证方式见
[file-tree-performance.md](file-tree-performance.md)。

```text
滚动容器 [data-file-tree-scroll]
└─ Tree（role=tree）
   └─ 列表容器  height = 行数 × 27 − 1
      ├─ 钉住的祖先文件夹   position: sticky，top = level × 26，按层级排在最前
      └─ 窗口内的行         position: absolute，top = 行号 × 27
```

- 展开 / 收起保留 200ms、ease-out 的推开动效，并在折叠方向上带渐变：子行在移动的
  边缘处被揭开或盖住，靠近边缘的部分沿竖直方向渐隐（遮罩渐变，不是整行透明度）；
  渐变带在收起状态下约一行高，随展开收窄，完全展开时变为硬边。下方的行贴着这条
  边缘移动。行本身始终在最终位置，由列表容器上的 `--file-tree-reveal`（长度）和
  `--file-tree-reveal-progress`（0–1）两个已注册的 CSS 变量驱动遮罩和位移，
  动画期间不产生 React 渲染。收起时离开的行多保留 200ms（`inert`、`aria-hidden`）。
  减少动态效果时直接切换。只有“一整块连续的行出现或消失”才触发动效，搜索和刷新
  不触发；滚动进入窗口的行不做动画。
- 祖先文件夹的钉住位置由滚动偏移计算；钉住和释放只改变同一个元素的定位方式，
  不重新挂载，焦点和悬浮状态保留。`data-stuck` 的含义不变。
- 收起或滚出窗口的行会卸载；已加载的目录数据仍在模型里，不会重新请求。
- 缩进竖线由每一行按祖先层级各画一条。

实测（dev 构建，无头 Chrome，816 行文件树，Workspace 分隔条 2 秒内移动约 470px）：
页面元素约 21900 → 约 3000，挂载的树行 816 → 约 50；无文件打开时超过 50ms 的帧
42 → 0，主线程 3577ms → 约 1050ms；XLSX 激活时超过 50ms 的帧 41 → 0，主线程
约 4070ms → 约 1000–1100ms。剩余耗时来自聊天区图表和预览工具栏，与文件树行数无关。

### DOCX 预览的首屏与标签切换（2026-11-11）

`document-renderer.tsx` 以 `progressiveLayout` 加载 DOCX，加载返回后立即创建查看器，
页面随排版进度出现。批注的元素拾取索引需要完整排版，改为在查看器之后建立；
索引就绪前悬停不产生候选，就绪后行为不变。`FilePreviewPanel` 对已显示过的 DOCX
渲染视图保持挂载，切到其他文件标签时仅隐藏，切回不再重新下载、解析和排版；关闭
标签或切到源码时卸载。工作区 DOCX 内容变化时先准备新版本，恢复阅读位置后切换。
PPTX 和其他类型的标签挂载规则不变。

```text
打开 DOCX -> 读取 -> load(progressiveLayout) -> 查看器（首屏）
                                              -> 排版完成 -> 拾取索引 -> 批注可选取
切到其他标签 -> DOCX 面板隐藏并保持挂载 -> 切回直接显示
```

实测（同上环境，255KB / 多页 DOCX）：点击到首屏 950ms → 约 590ms，切回标签
625ms → 约 55ms。解析和排版仍在主线程（约 370ms，已分片）；拾取补丁要求
`mode: "main"`，改用 worker 需另行设计。

### 3D 文件预览与工程工具（2026-12-12）

Workspace 文件树、聊天文件引用与 Skill 资源共用
`features/files/preview/model/model-renderer.tsx`。文件分类仍由轻量扩展名识别，新增
`renderKind: "model"`；Three.js、CAD Worker 和 Giro3D 在打开相应模型时加载。
模型默认进入渲染视图，不经过源码预览的 3 MiB 限制。普通文本的限制保持原有语义。

```text
文件树 / 聊天文件引用 / Skill 资源
                 |
        现有预览入口 -> model renderer
                       +-- GLB/glTF/OBJ/STL -> Three.js loaders
                       +-- 3MF -> Worker 流式解压与解析 -> Three.js
                       +-- PLY/PCD -> float64 局部原点 -> Three.js
                       +-- STEP/STP/IGES/IGS -> OCCT Worker -> Three.js
                       +-- 大点云/LAS/LAZ -> COPC -> Giro3D + Range

选择 / 测量 / 相机 / 剖切 -> file_annotation -> 现有 Composer
截图 File -> 现有附件上传队列 -> imagePaths
```

沿用已确认的文件与模式 Tabs。工具位于画布上方。容器宽度不足 720px 时收起为
「工具」菜单，不足 640px 时设置面板从右侧移到画布下方。复用共享 Button、
DropdownMenu、Select、Switch 与 Base UI Slider，状态使用主题 tokens。设置面板
和四视图标签支持减少动态效果。动画模型只有显式播放才连续渲染。

STEP / STP、IGES / IGS、STL 和 3MF 首次打开使用工程显示和正交投影，其他网格
使用材质显示和透视投影。两项可独立调整。点云保持透视投影，沿用点大小、颜色
与点数预算工具。文件预览与 3D 工作台共用网格查看器，聊天里的交互沙箱保持原有接口。

```text
网格 / CAD -> ModelScene -> 单视图相机 / 四个正交视口 -> 同一个 WebGL 画布
                           |
                           +-- 材质 -> 源材质、灯光、按需生成环境贴图
                           +-- 工程 -> 漫反射、法线和深度 -> 特征边、轮廓、环境光遮蔽
                           +-- 线框 -> 三角网格
可见部件 -> 四个正交方向的边缘 -> SVG 路径
         +-> 变换后的顶点范围 -> 外形尺寸及当前显示单位
```

工程模式保留基础色、顶点色和贴图。屏幕空间着色器比较相邻面法线（夹角阈值
22°）和深度，叠加轮廓与局部环境光遮蔽（SSAO）。只为当前画面生成法线和深度，
四个视口复用同一缓冲区。打印网格的主光与补光跟随相机，适应 Z 向上和深色耗材。
工程模式减弱细小折痕和遮蔽的叠加。STL / 3MF 线框只显示可见表面的网格线，
在三角形密集到无法分辨的地方逐渐淡出，局部放大后显示完整三角边。
切换显示方式保留源几何、材质和测量坐标，不改变 SVG 工程图的边缘提取。

模型、CAD 和点云使用 Three.js `TrackballControls` 自由旋转，可跨过上下极点并保留
翻转后的方向。左键或单指拖拽旋转，右键或 Ctrl / Command / Shift + 左键拖拽平移，
触屏双指平移和捏合缩放。视角菜单与 Home 恢复标准方向。旋转只改变相机，
源几何、测量和剖切仍使用原始坐标。标注和文件切换保存并恢复相机的朝上方向。
`model-navigation.ts` 统一滚轮、触控板滚动和捏合的输入单位，按帧平滑接近目标倍率。
开启「减少动态效果」时直接应用目标倍率。拖拽松手即停，空闲时停止绘制。
禁用控制器的全局字母模式快捷键，隐藏或取消拖拽时清理指针，避免影响聊天输入或恢复时跳动。

文件预览和 3D 工作台在单视图右下角共用独立缩放条。滑块按对数刻度覆盖
6.25% 至 1600%，中点为 100%。加减按钮分别乘以或除以 1.25。点击百分比恢复
基准倍率并保留当前朝向和中心。缩放条只控制相机，不编辑零件或改动测量单位。
四视图保持独立取景，隐藏单相机缩放条。

```text
文件预览 / 工作台单视图
+---------------------------------------------------+
|                    3D 画布                        |
|  [测量结果]                    [- ---o--- + 100%] |
+---------------------------------------------------+
滚轮 / 触控板 / 缩放条 / +/- -> 目标倍率 -> 相机 -> 画面与百分比
```

```text
画布拖拽 / 触屏 -> TrackballControls -> 相机 position / target / up
                                       +-> 按需绘制
                                       +-> 视角缓存 / 标注恢复
视角菜单 / Home -> 文件默认朝上方向 -> 适应窗口
```

```text
Desktop
+----------------------------------------------------------------+
| 文件标签 / 渲染                                                |
| [视角 v] [显示 v] 选择 距离 角度 剖切       [播放] [截图] [提问] |
+------------------------+-----------------------+---------------+
| 正视                   | 右视                  | 工具设置      |
|                        |                       | 单视图按需    |
+------------------------+-----------------------+ 展开          |
| 俯视                   | 轴测                  |               |
+------------------------+-----------------------+---------------+
| 操作提示 / 导出状态                                 数量・单位 |
+----------------------------------------------------------------+
Narrow
+-----------------------------------+
| 文件标签 / 渲染                    |
| [视角] [显示] [工具] [截图] [提问] |
+-----------------+-----------------+
| 正视            | 右视            |
+-----------------+-----------------+
| 俯视            | 轴测            |
+-----------------+-----------------+
| 工具设置（单视图按需展开）         |
| 提示 / 数量・单位                  |
+-----------------------------------+

视角 -> 适应窗口 / 正视 / 右视 / 俯视 / 轴测
     -> 透视 / 正交 / 四视图 / 导出带尺寸 SVG
显示 -> 材质 / 工程 / 线框
四视图 -> 选择一格 -> 该方向的正交单视图
       -> Esc / 单视图 -> 此前的相机和投影
```

四视图用于对照。旋转、测量、剖切设置和加入提问在单视图可用。标准视角会随
容器尺寸调整取景，手动旋转、平移或缩放后保留用户的视角。标注记录单视图相机、
投影和网格显示方式，打开标注时退出四视图。文件间切换另存四视图状态。

「导出带尺寸 SVG」暂停动画，使用当前帧的可见网格，忽略剖切、选中框和测量标记。
正视、右视、俯视标注各自的宽高，轴测图用于对照。尺寸来自可见网格顶点沿源坐标轴
的范围，按测量工具的显示单位换算。单位未知时标为「模型单位」。每格从 1000 × 600
的边缘图提取、简化为 SVG 路径，细小特征受分辨率和网格精度限制。图示不按比例，
不提供精确 CAD 曲线、孔径、公差或加工尺寸。PNG 截图仍保存当前画布。

加载态提供阶段、取消与下载；错误提供具体原因、重试和下载。`active` 从工作区可见性
传到 renderer，隐藏时暂停绘制。关闭/切换模型终止 fetch/Worker，释放几何、材质、纹理、
环境贴图和 WebGL context。相机与单位只在当前打开文件集合中缓存，文件关闭后移除；
Skill 使用自己的组件缓存。显式刷新递增 `previewGeneration`，即使主文件未变也重新读取
贴图、MTL、bin 等依赖。重新打开标注时校验依赖版本，变化则提示过期。

网格使用表面命中；点云使用实际顶点，不能用射线最近投影代替原坐标。点云和 CAD
先以 double 精度减去局部原点，再生成 GPU Float32 数据；标注保存加回原点的坐标。
glTF 与 CAD 解析结果有明确单位，其他格式未知时显示「模型单位」，用户声明后再换算。
距离和角度基于显示几何。剖切保留与切平面重合的面，不生成 CAD 封口或截面几何。
静态网格完全位于保留侧时跳过裁剪。其余网格按模型和视角尺度为绘制和拾取设置
浮点容差，滑块与标注仍使用原始剖切位置。COPC 选择来自当前显示
的 LOD，标注保留 nodeId 与节点内索引，不宣称全分辨率测绘精度。
动画模型进入选择/测量时暂停，标注记录动画时间，恢复时保持相同姿态。

主文件与附属资源走 `/api/sandbox/models/inspect`、`/models/asset`，后端校验真实目录。
Skill 使用自己的 source context，不借普通文件接口绕过 Skill 范围。模型数据仅允许
相对资源与内嵌资源；Draco、Basis/KTX2、OCCT、laz-perf 使用安装时复制的本地资源。
`scripts/copy-model-codecs.mjs` 在 postinstall/predev/prebuild 运行，生成目录
`public/model-codecs/` 已加入忽略规则。

STL 颜色读取支持 Magics 与 VisCAM/SolidView 两种二进制扩展。优先采用 Three.js
解析的 Magics 颜色；没有 Magics 颜色时，按 VisCAM 的有效位及 RGB 顺序读取面颜色，
无有效颜色的面沿用默认灰色。无颜色的普通 STL 仍显示灰色。带顶点色的网格使用白色
基础材质，避免将默认灰色与原色相乘。STL 没有统一的颜色规范，缺失格式标记或使用
其他自定义属性编码的文件不保证能自动判断。

模型解码和命中检测保留原始几何、面序和坐标精度。
解码 Worker 在原始文件缓冲区上计算 SHA-256，随解码结果一同返回。文件版本仍由主文件和全部依赖的摘要确定。STL 在解码时预计算包围盒和包围球。

```text
3MF         -> Worker (zip.js + saxes) -+
STL >= 1MiB -> Worker (STLLoader) ------+-> transfer buffers -> Three.js
STEP / IGES -> Worker (OCCT) -----------+                       |
STL < 1MiB  -> STLLoader --------------------------------------+
```

<a id="three-mf-preview"></a>

浏览器下载完整 3MF 后将压缩包转交 Worker。zip.js 先索引中央目录，根据关系和
构建引用逐项解压主模型、所需子模型、配置与贴图。跳过缩略图、G-code 和未引用的附件。
每项检查声明长度、实际字节数和 CRC。XML 经过带背压的流分块解码并直接送入 saxes，
无需同时保留完整解压包、XML 文本和 DOM。文件预览依次提示文件读取、几何解析和交互预览准备。
Production 扩展按命名空间 URI 识别，前缀可变。主模型中的 `p:path` 必须指向其
`.rels` 声明的包内模型。各模型独立解析对象和材质 ID，重复实例共享网格。
主线程按 `build` 和 `component` 的变换放置实例，不叠加切片器的 `assemble` 或零件 `matrix`。

```text
_rels/.rels -> root.model / build -> (part path, object ID) -> shared mesh
                    |                         ^
                    +-> _rels/root.model.rels -+
model_settings.config   -> (object_id, instance_id) -> plate
project_settings.config -> filament_colour + paint_color -> material
```

拓竹工程可选读取 `Metadata/model_settings.config` 中的名称、耗材分配与打印盘，
以及 `Metadata/project_settings.config` 中的机型、喷嘴直径、层高与耗材。打印盘按
同一根对象在 `build` 中的出现顺序匹配实例。普通文件预览和单来源工作台在「显示」
菜单提供配置摘要和多盘切换。标准 3MF 材质、顶点色和贴图优先。带有效耗材色表的
无材质网格支持拓竹 `paint_color` 整面和细分上色，拾取结果映射回源三角面。
无色表时保留原始索引网格。可选配置解析失败时给出警告，保留可读取的几何。

主模型与子模型须使用同一单位（缺省为毫米），保留源坐标，测量按该单位换算。相机按
3MF 的 Z-up 设置初始和标准视角，自由拖拽可改变朝向，不旋转源几何。
缺失模型或材质资源、无效模型 XML、未知单位和不支持的必需扩展明确报错。
贴图就绪后才完成加载，取消和关闭时释放贴图 Blob URL。

| 单个 3MF 的预算 | 上限 |
| --- | --- |
| 压缩文件与 ZIP 目录 | 256 MiB，4096 项 |
| 实际读取的条目解压总量 | 1 GiB。关系文件和配置 XML 每项 16 MiB，配置 JSON 4 MiB，贴图文件合计 64 MiB |
| 贴图解码 | PNG / JPEG，单边不超过 8192 像素，至多 256 张、合计 33,554,432 像素。相同路径和采样设置只计算一次 |
| 源网格 | 800 万顶点，1600 万三角面 |
| 几何缓冲区 | 256 MiB，计入索引、颜色、贴图坐标和细分上色，实例共用的数据只计算一次 |
| 实例展开 | 2400 万三角面，组件树深度 64，节点数 32768 |

这些上限分别约束输入、解压量、贴图、网格与绘制成本。临时缓冲、解码后的图像、WebGL
资源和多个来源会额外占用内存。超过限制时提示具体原因，不截断模型。

```text
Worker -> 完整网格 + 交互索引 -> 相机移动时快速预览 -> 停稳后分批绘制完整网格
                  |                 ^                            |
                  |                 +---- 可复用的正交画面 <-----+
                  +-> 原始面拾取 / 测量 / 截图 / SVG
```

达到 15 万三角面的 3MF 在 Worker 内为合适的网格生成交互索引，上色部分按耗材分组。
单视图正交缩放时由浏览器缩放已绘制的画布，输入和拾取保持使用原视口尺寸。
视角改变、需要补画视野外的内容或场景更新时重新绘制。停止交互 140 毫秒后开始
恢复完整细节。适用的单视图按帧分批绘制，新输入会打断尚未完成的批次。
分批绘制的离屏缓冲区上限为 8 × 1024² 像素。
选中轮廓、测量标记和剖切等场景保留完整的直接绘制路径。

CAD 在 Worker 中减去双精度原点并合并可共用一次绘制的面，保留各面的三角形范围。
大网格拾取先按原始顺序筛选可能相交的三角形块，再进行精确命中检测。

交互式 `visualize` 使用已有 iframe 沙箱中的本地 `THREE`、`OrbitControls` 和
`createThreeScene`。生成完成后才执行代码，主题通过消息更新；资源必须列在工具参数
`assets` 中，再用 `assets.read(path)` / `assets.url(path)` 读取。iframe 继续保持
opaque origin 与受限 CSP，实例管理按需渲染、动画可见性和 dispose。

3D 回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/files/preview/model/*.test.ts agent-ui/tests/features/files/preview/model-measurement.test.ts agent-ui/tests/features/agent-message/model-annotation.test.ts agent-ui/tests/features/agent-message/visualize-assets.test.ts agent-ui/tests/features/workspace/workspace-attachments.test.tsx
```

浏览器样例 `/tests/features/files/preview/model-browser.html` 检查显示与投影切换、
四视图、测量、剖切、PNG 和 SVG 下载、窄屏与标签页恢复。追加 `?colored&dark`
加载深色主题下的彩色二进制 STL，浏览器回归会检查红、绿、蓝面实际像素，以及
X 轴正反向剖切在滑块两端是否完整保留共面表面。
打开 `/tests/features/files/preview/model/model-runtime-browser.html` 并点击
`Run 3MF, CAD and COPC checks`，检查大 STL 包围体、文件版本、解析取消、自由旋转、视角恢复、
3MF 贴图、跨文件实例、拓竹打印盘切换与细分上色像素、单位换算、Z-up、窗口缩放、
触控板和缩放条、密集网格三种显示模式的中断恢复、拾取与空闲停绘、
OCCT Worker、CAD 四视图实际像素与 COPC。
`/tests/features/agent-message/visualize-three-browser.html?auto` 检查交互沙箱生命周期。
样例使用隔离文件与网络，不调用真实模型。Playwright 不加入生产依赖；已有本地安装时：

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs CHROME_PATH=/absolute/path/to/chrome TEST_URL=http://127.0.0.1:5176/tests/features/files/preview/model-browser.html node agent-ui/tests/features/files/preview/model-browser.mjs
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs CHROME_PATH=/absolute/path/to/chrome TEST_URL='http://127.0.0.1:5176/tests/features/files/preview/model-browser.html?colored&dark' REDUCED_MOTION=1 node agent-ui/tests/features/files/preview/model-browser.mjs
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs CHROME_PATH=/absolute/path/to/chrome node agent-ui/tests/features/agent-message/visualize-three-browser.mjs
```

<a id="creativity-3d-workbench"></a>

### 3D Creativity 工作台（2026-12-13 已确认）

插件入口、工作台项目名、对话中的项目引用与静态工具行共用 [CreativityIcon](../agent-ui/src/features/creativity-3d/creativity-icon.tsx)。它使用 Lucide `BoxDashed`，左、中、右三组描边分别使用蓝、紫、青绿，浅色与深色主题的色值由 `src/index.css` 统一定义。Trace 当前项的旋转立方体沿用这三种颜色，播放条件见[工具图标](#agent-工具图标)。视角、部件和显示模式保留各自的功能图标。

工作台入口位于 Workspace 的「3D」标签，界面按下图布局实现。详见[工程与插件设计](architecture/creativity-3d.md)与[单应用串流](architecture/native-application-streaming.md)。图中的 Pocket 01 为同一工程，版本号与对话为示意。入口代码见 [Workbench](../agent-ui/src/features/creativity-3d/workbench.tsx)。

```text
Wide Workspace / 3D
+-----------------------+--------------------------------------------------------------------+
| Priva / 桌面相机设计  |                任务 文件 白板 电脑 视频 [3D]   放大  侧栏  关闭   |
+-----------------------+--------------------------------------------------------------------+
| 设计对话              | Pocket 01 v  v12 已保存   [Viewer | Studio | CAD]  撤销 历史 [导出] |
|                       +-----------------------------------------------+--------------------+
| 把镜头环换成哑光橙    | 透视 v  显示 v                   [Blender 原生]| 场景       搜索  +  |
|                       |                                          Z    |   机身             |
| 已在选中部件上预览    |                         [镜头环]        Y + X  | v 镜头组件         |
| [查看变化]            |                        /                      |   > 镜头环         |
|                       |          +------------o--------+              |     镜片           |
|                       |          |      (    O    )    |              |   安装板     CAD   |
|                       |          +---------------------+              +--------------------+
|                       |                                               | 表面材质           |
| +-------------------+ |                                               | 基础色    #F87530  |
| | [镜头环 x]        | |                                               | 粗糙度      0.62   |
| | 继续修改...       | |        [选择 移动 旋转 缩放 材质 截图 聚焦]   | 金属度      0.18   |
| | +    Agent   发送 | | 透视 / 材质               [- ---o--- + 100%]  | [应用到镜头环]     |
| +-------------------+ |                                               |                    |
+-----------------------+-----------------------------------------------+--------------------+

Viewer                          Studio                           CAD
+---------------------------+   +----------------------------+   +-----------------------------+
| 部件树          镜头环    |   | 场景树           镜头环    |   | 特征树            左安装孔  |
| 来源 Blender / Ring       |   | 色板  粗糙度  金属度       |   | 直径 [5.2] mm   原值 4.2    |
| [在 Studio 中编辑]        |   | [应用到镜头环]             |   | 孔距 50 mm   两孔共用直径   |
| [引用到对话]              |   | [Blender 原生] 在画布右上  |   | [解除关联，只改左孔]        |
|                           |   |                            |   | [两个孔一起改]              |
+---------------------------+   +----------------------------+   +-----------------------------+
```

- 入口在 `workspace-modules.ts` 注册，`workspace-tabs.tsx` 沿用现有展开标签。一个工程一块画布。普通文件继续使用原查看器，选择「在 3D 中编辑」后复制为工程输入。空状态提供「导入模型」「新建场景」「新建零件」，可用 Pocket 01 载入由真实引擎生成的示例。在现有 Composer 的插件菜单启用 3D Creativity 后，可以从描述开始。工作台不重复放置一个聊天框。
- 顶部工程栏约 64px。左侧工程菜单、版本和状态，中间固定三个工作区，右侧撤销、重做、历史、检查器和导出。历史在原检查器内显示版本、改动摘要、比较和恢复入口。比较默认同一相机切换前后两版，恢复创建新版本。导出前列出确切版本、部件、格式和单位，存在草稿时要求选择已保存版本或先应用。
- 在可用宽度至少 1012px 时，右侧约 268px 的检查器上半展示层级，下半展示选中内容。检查器独立滚动，标题可折叠，底部操作持续可见。视口左上切换视角和显示方式，右上按来源显示原生入口和坐标轴。场景默认占据可用视口约七成，保持轮廓与标注可读。模型色彩属于内容，选中高亮和尺寸引线使用相同主题强调色。
- 画布底部居中放一条小型工具栏。Viewer 为选择、平移、测量、剖切、截图、引用、聚焦。Studio 为选择、平移对象、旋转、缩放、材质、截图、聚焦。CAD 为选择、尺寸、孔、测量、剖切、引用、聚焦。低频项收进「显示」或「工具」。原有文件查看器保留四视图、点云、投影及文件标注。工作台支持 PLY / PCD，LAS / LAZ、COPC 和外部依赖的文件仍从普通预览查看。缺少能力的操作给出具体原因。
- 右下角的相机缩放条与底部工具栏独立，窄屏时上下错开。Studio 工具栏中的「缩放」仍然编辑对象变换。
- 切换工作区保留视角、选择、隐藏和剖切。明确进入特征定位时可对齐正视图，返回时恢复原相机。拖动材质与变换先更新浏览器，顶部标记「本地预览」。点「应用到…」交给 Blender 生成工程草稿，检查影响后点「应用草稿」保存版本。还原预览只清除本地修改。共享参数的影响范围用同一组按钮决定，Composer 仅指向该选项。不能按回车默认扩大影响范围。重算后显示实际改变的部件和尺寸。

- 在同一工作区和工程内复用画布、渲染器与 CAD 解码器。按来源 ID、预览文件名与摘要复用模型，重新组装时应用新单位、位置与特征。每批最多加载 4 份来源，按传输大小合计 64 MiB 分批。超过 64 MiB 的单个文件、3MF 与 CAD 各自独占一批。切换工程或关闭时释放资源。
- 对象树保留原生搜索、键盘和多选。复用未变化的行，推迟屏外行的布局与绘制。连续调色复用当前材质和选中轮廓，画布尺寸未变时保持绘图缓冲区。
- 工程事件连接就绪后核对版本、草稿、导出记录和原生会话，状态变化时补读详情。AI 截图优先发送原 PNG，超过 4.5 MiB 时从原图等比缩小，最多尝试 4 次。失败只结束当前请求。手动下载保留完整画布分辨率。

```text
Narrow Workspace / 790px                    Mobile / 392px
+-----------------------------------------+ +---------------------------------+
| Pocket 01 v   Viewer [Studio] CAD   导出 | | <  Pocket 01 v        导出  ... |
| 显示  工具               [Blender 原生] | |       Viewer  Studio  [CAD]     |
|                                         | | 正视图  工具           引用     |
|              3D viewport                | |         50 mm                   |
|                      [- ---o--- + 100%] | |     (o)--------(o)              |
|       [选择 移动 旋转 缩放 ...]         | |       `-- 5.2 mm                |
| ! 圆角超出零件尺寸          [修改参数]  | +--------------- -- -------------+
| 当前显示 v12，已保留草稿                | | 左安装孔       v12       关闭   |
+-----------------------------------------+ | 直径 [5.2] mm   两孔共用直径    |
                                            | [解除关联，只改左孔]            |
                                            | [两个孔一起改]                  |
                                            +---------------------------------+

Workspace / Apps                              Apps / phone
+--------------------------------------------+ +------------------------------+
| ...  电脑  [应用]  动画  3D  ...           | | <  Blender    只读   [接管]  |
| < 返回 3D  Blender  已接管  交还  保存版本 | |                              |
|       +----------------------------+       | |     [scaled app window]      |
|       | Blender or FreeCAD         |       | |                              |
|       |      +-- dialog --+        |       | | [适应] [缩放] [键盘] [更多] |
|       +----------------------------+       | +------------------------------+
+--------------------------------------------+
```

- 宽度按 Workspace 容器计算。640 至 1011px 默认隐藏检查器，点属性或树打开同一侧栏，空间不足时使用单层覆盖。小于 720px 收起工具栏为「工具」。小于 640px 把工作区切换放在第二行，属性、部件、任务和历史共用一层下方面板，面板可关闭或扩展。键盘弹出时正在编辑的字段和主操作始终可见。引用后打开已有对话，返回时保留选择。主要触控按钮使用 44px。
- 3D 原生按钮复用 Workspace 的「应用」窗口。保留对话与工作区宽度偏好，等比居中原生画面。先只读，点「接管」后可操作，点「交还」或「保存版本」回到观察状态。「返回 3D」正常关闭并返回工程。手机上保留返回、接管或交还、适应与缩放，更多中放保存与释放焦点。接管后可打开键盘和中键模拟。断流停止输入，重新连接从只读开始。
- 初次加载只在画布显示进度。重算中保留上个有效版本，在不遮挡选择的位置提供进度和取消。失败时在画布下缘显示原因、可见版本与「修改参数」。版本冲突提示核对选区，从历史比较，刷新后可基于新版重新修改。引擎不可用时保留缓存预览、来源和已保存产物。无选区时展示工程概要和单位。多选时显示数量、公共属性、作用范围及无法一起修改的原因。
- 使用共享 shadcn/ui、主题色、圆角、字重与 Lucide 图标。平整表面、细分隔线、低对比度点阵，避免在模型上叠大块控件。暗色主题保持同一信息层级。尺寸和版本用等宽数字。选中有描边、树定位和文字三种反馈。短过渡只用于工具切换、面板展开与选区定位。减少动态效果时直接更新。键盘可通过树完成选择、引用和编辑，保留焦点环与屏幕阅读器状态提示。
- 首次进入时延迟载入 3D 模块。标签隐藏后停动画、停止串流和释放输入，保留轻量工程状态。关闭工程时释放 GPU 资源、Worker 和订阅。验收需覆盖宽屏、790px、392px、深色、键盘、触摸、减少动态效果、断流与重算失败，并回归上节的文件预览验证。

### 草稿恢复与角标

```text
Bound    [session      3] -- hover --> [session 3 tag pin ...]
           -> [FileClock / Session details 3] -> [Files 3] -> [a.pdf 2] [b.xlsx 1]
Unbound  empty    [Workspace 3] -> [Files (2 notes) (1 edit)] -> [Files 3]
         in chat  [Data and Usage 3] -> [File Browser 3] -> [a.pdf 2] [b.xlsx 1]
File     [b.xlsx 3] -- hover / mobile menu --> (2 notes) (1 edit)

Annotation -> IndexedDB input -> merge by selection ID -+
Office edit -> one Worker snapshot per changed version -+-> pending -> PUT (max 2)
                                                                        |
GET index -> active file -> GET draft by revision <-------------- sandbox index
                         -> HEAD Office original (ETag)
```

- 从会话里编辑时，按 Harness、会话 ID 和文件路径隔离。空状态和独立文件浏览器
  共用未绑定区域。打开聊天或选择其他会话不会把未绑定的内容并入当前会话。
- 会话项的合计数在最右侧，悬停或键盘聚焦时向左让出标签、置顶和更多操作区。
  选中会话后由详情中的 Lucide `FileClock` 提示承接，收起详情时回到详情按钮，
  手机上由「更多」进入。点提示恢复本会话的文件。关闭面板只转移提示，保留草稿。
- 未绑定的合计数在空状态从 Workspace 开关转到首页「文件」的两个 Token，
  进入模块后由文件 Tab 右上角显示合计。展开与收起可重复操作。进入会话后，
  未绑定的合计随「数据与用量」菜单展开转到「文件浏览器」，会话 Workspace
  始终限定在当前会话。角标位置过渡 220ms，数字淡入 140ms，减少动态效果时直接切换。
- 打开文件时并行读取目录、视图和加载预览模块。视图返回后立即读取当前文件和批注，
  目录返回后才确认编辑权限。从摘要展开桌面 Workspace 时，面板平移结束后再首次
  挂载文件预览和文件树。已挂载的编辑器保持原状。没有平移动画时无需等待。
  其余文件切换到该标签时才读正文。上次激活的文件已处理完时，优先显示最近
  修改的待处理文件。树的缺失目录在后台加载，并发上限为 2。再次点文件 Tab
  可找回已关闭的草稿。
- 每份未保存的 Office 文件或白板文字编辑计一次，每条未发出的文件批注计一次。
  已开始输入的评论恢复到批注列表，确认后才能加入聊天。每个文件标签显示该文件的
  批注和修改合计。采用 [Astryx Token](https://astryx.atmeta.com/components/Token)
  的小号只读标签样式，用共享 Badge 展示「x处暂存批注」「y暂存修改」，零值隐藏。
  工作区首页显示未绑定汇总，悬停文件标签或打开窄栏文件菜单显示各文件分项。
  切换、关页、恢复和加入聊天都保留待处理项。保存成功、明确放弃、
  删除批注或聊天服务接受对应引用后才清理。超过 99 时显示 `99+`。
- 文件批注保存原始选区、编号、评论、文件版本和定位信息。源码保留行列位置，
  PDF 保留页面、缩放、文字范围和批注框，表格保留工作表和单元格。HTML 跨文档
  恢复要求定位和快照校验通过。原件变化时保留旧评论供核对，禁止把旧定位直接发给
  Agent。Office 编辑副本保存原 ETag，写回继续使用 `If-Match`。
- 输入框文字、斜杠命令、已上传附件、问题回答、会话名称与标签输入、记忆文件、
  模型与 MCP 的安全字段、视频项目和 3D 工程中的部分编辑状态在对应入口恢复。
  工程自动保存和原生应用各自的存档机制继续使用。恢复后不自动发送消息或运行操作。
  密钥、认证头、环境变量、原始配置、命令参数和本机文件选择器对象不写入草稿。
- 复用每个用户的持久化沙箱。首屏只读索引，打开对应内容时才请求正文。本机
  IndexedDB 只记录尚待确认的写入，按沙箱标识隔离。批注输入期间只记录变更项，
  每 400ms 合并一次，确认、切换文件或页面隐藏时提前合并。旧正文尚未返回时，
  新批注单独记录，等原件版本和预览模式匹配后才按选区 ID 合并、重新编号。
  加入发送队列时只读取被引用文件的对应草稿。收到回执后按目标会话、选区 ID
  和评论内容核对，不清理排队后新增或改写的条目。
- Office 恢复并行请求草稿和原件 `HEAD /api/sandbox/files/content`。ETag 与
  GET 的 SHA-256 一致。草稿正文始终与同一 revision 的原始 ETag 配对，索引变更时
  重新读取。使用 Worker 串行生成快照，优先处理活跃编辑器。已暂存的内容切换时
  不重复打包，页码和工作表变化独立存为 `office-view`。通常保留最近两个编辑器，
  更早的编辑器及 32 MiB 起的大文件在后台且对应版本已同步时释放。再次打开从快照
  恢复内容和阅读位置，释放后无法保留引擎内的撤销记录。强制退出仍可能丢失
  最后一次采集后的 Office 输入。
- `/api/sandbox/drafts` 索引返回单文件上限 `limit`、草稿字节数 `bytes` 和合计
  `usedBytes`。Office 快照可另带 4 字节长度与至多 64 KiB 的位置、单元格输入信息。
  服务端流式收发正文，写入临时文件后锁定索引并校验上一版 revision。只有成功提交
  后才回收旧正文。客户端最多同时同步两项，网络失败按 5 至 60 秒退避重试。
  冲突、超限、空间不足或请求被拒时暂停该版本的自动上传，保留本机副本并提供下载。
  另一设备只能看到已同步的版本。

### 文件选区操作

视频预览、文本源码、PDF、HTML、DOCX、PPTX、XLSX 和 CSV 共用
[`AnnotationBar` 和 `AnnotationPin`](../agent-ui/src/features/annotations/annotation-bar.tsx)。
每个文件或工程有独立的临时批次。HTML 和 Office 文档使用「批注」Tab，
视频、源码、PDF 和表格从预览工具栏的批注按钮进入。源码、PDF 和表格也可以先选中内容，再点「添加批注」。
带元素批注 Tab 的文件和 CSV 不提供源码批注。表格初始 A1 不触发批注。

```text
+--------------------------------------------------------------+
| 当前文件 / 视频工程                                  [批注]  |
|     #1 已保存的选区                                          |
|                         #2 当前选区                          |
|                      ( 添加评论…         [↑] )               |
|                                                              |
| [拖动 | 正在批注 · 1 | 定位 | 隐藏 | 列表 | 删除 | 添加到聊天 | x] |
+--------------------------------------------------------------+
窄屏  [批注 · 1 | 定位 | 隐藏 | 更多 | 添加到聊天 | x]

选中 -> 写评论 -> ↑ / Enter -> 本地编号 -> 继续选中
                                  |
                       点击编号或列表 -> 修改 / 定位 / 删除
                                  |
                        添加到聊天 -> Composer -> 用户手动发送
```

选区旁显示一个 288px 宽、受视口限制的输入胶囊，右侧为蓝色圆形上箭头。
点击箭头或按 Enter 只保存一条，允许仅保存选区。中文输入法组词时 Enter 不触发保存。
文件和消息复用 `SelectionActionsPopover`、`SelectionActions`、`shadow-selection-actions` 和
`lib/selection-actions-position.ts`。胶囊优先放在目标下方，空间不足时翻转到上方。
源码锚定原生文字选区的焦点终点，选区以换行结束时锚定当前行末尾。
XLSX / CSV 锚定最后选择的单元格或行列目标，支持反向拖选。

底栏显示已确认数量，定位按钮循环跳到下一条。点击编号可直接编辑该条评论。
隐藏标记保留已确认项，清空将下一个编号重置为 1。窄屏通过「更多」打开列表并清空，
极窄时可点列表内的目标名称定位。宽屏底栏支持从左侧手柄在预览内拖动。
底栏避开工作表标签和窄屏视频面板入口。画布在悬停和键盘聚焦时保持透明。
「添加到聊天」按编号一次插入所有已确认项，保留已有草稿，支持整批撤销、重做。
从独立文件浏览器返回聊天时，等待输入框挂载后再整批插入。已有输入框拒绝插入时保留已确认项。
退出批注、切换文件或工程、隐藏或卸载预览只释放当前视图的选区和标记。
已写入的评论及已加入输入框的引用按上方的恢复规则保留。文件批次由 `FileAssistProvider` 管理，
视频的时间点和画面坐标由 `MotionAnnotations` 管理。

源码选区保存为克隆的 DOM Range，浮层获焦后恢复浏览器原生选区。
原文选区只在首次进入输入框、聚焦操作按钮时恢复，输入期间不写回全局 Selection，
避免打断输入框的全选、局部选字或光标移动。仅在输入框内操作导致原生正文选区消失时，
使用 CSS Highlight 保留原来代码文字范围的高亮。文字范围按文本节点保存，排除
`user-select: none` 的行号；颜色沿用原 `::selection` 的显式设置，未设置时使用系统
`Highlight` 与 `HighlightText`，不改变原生选区样式，也不抢回全局 Selection。
Escape 返回操作按钮时恢复保存的原文选区；关闭浮层、重新选择或卸载时清理范围和高亮。

```text
input caret / text selection -> native source selection disappears
  -> CSS Highlight over saved code text (line numbers excluded)
  -> input keeps its own selection and caret
```

Tab 可进入浮层；输入状态保留原生文本选择、方向键与 Home / End，Escape 返回
“添加批注”并恢复按钮焦点，中文输入法组合期间不退出。输入框内部横向滚动不关闭浮层。
拖动输入框空白边缘可移动浮层，文字区域保留原生选字。拖动位置限制在视口四周 8px 内。
关闭后重新出现时锚定新选区。已保存的源码批注用 CSS Highlight 标记正文，
表格用查看器的单元格坐标重投影。浏览器范围对象和临时显示坐标不写入消息。

源码、XLSX / CSV 的操作按钮状态下，Escape、外部滚动、缩放、切表、切换文件或隐藏预览时关闭。
XLSX / CSV 使用库的公开 `getCellViewportRect` 获取最后目标的可见框，
用户拖选期间隐藏浮层，结束后显示；保留原有选区与公式栏逻辑。

文件引用使用 `file_annotation` 围栏。纯文本记录 `file_path`、原文件行号范围
`line_num`（`Ln-Lm`）和完整 `selected_text`；XLSX / CSV 记录 `file_path`、
`sheet`（当前工作表名称）与 `cell`。新增 `sheet` 字段保留现有 `cell` 内容：
XLSX 单元格范围包含工作表名称，CSV 只保留单元格地址范围。
选中文本中的空白、换行和代码完整保留；单行字段中的反斜杠、CR、LF 分别转义，
选区含反引号围栏时自动加长外层围栏。解析与消息选区引用共用顶层 Markdown 分块，
无效、不完整或代码示例中的标记仍显示为普通正文。

````text
```file_annotation
file_path: /workspace/main.ts
line_num: L2-L4
selected_text: 选中的完整文本
```
解释这段逻辑

```file_annotation
file_path: /workspace/report.xlsx
sheet: Sales 2026
cell: 'Sales 2026'!A1:C4
```
解释这组数据
````

Composer 和 user message 通过共享 `FileAnnotationReference` 显示行内
「文件类型图标 + 文件名 + 选区范围」，复用 assistant 文件引用的显示与打开逻辑。
新增 `sheet` 元数据不改变行内显示，文件名与选区范围仍按原有方式渲染。
Composer 中的文件引用是不可拆分的 inline 节点，可删除、撤销和重做；发送、复制、
粘贴及历史恢复保留完整协议字段。用户消息只读，消息存在性预检查包含文件注释中的路径。

```text
source range / spreadsheet range + question
  -> save comment -> numbered batch -> Add to chat -> Composer
  -> user sends -> file_annotation + question -> Agent
  -> user message -> FileAnnotationReference (same inline rendering)
```

### DOCX / PPTX 元素选区与批量询问

DOCX / PPTX 的「批注」在已有预览上叠加元素选取层。普通预览保留原生文字拖选。
进入批注后，悬停定位内容元素，点击候选或「添加批注」固定外框并聚焦输入。
放开 Alt 后点选仍保留整表目标。外框左上角 ×、外点或窗口失焦取消当前未确认项。
输入框内按 Escape 先退回操作按钮，再按一次取消。删除一条后保留其他编号，
相同元素可以保存多个问题，重叠角标错开。列表中的每条记录都可以改写或移除。

```text
[预览 | 编辑 | 批注] -> 悬停目标 -> 点击 -> 固定外框 + 评论
                                            |          |
                                      取消 / 外点     保存
                                            |          v
                                            |    已确认批次 +1
                                            +----> 继续选取
```

“清空”只处理当前文件的批次与未确认草稿，清除外框、编号、浮层和错误，下一条编号
重置为 1，继续处于悬停阶段。已插入 Composer 的引用不受预览清空影响。
“添加到聊天”只处理已确认项，取消未确认草稿，按编号顺序一次性插入 Composer 当前
光标位置，保留已有内容并聚焦 Composer，不直接调用 Agent。插入成功后清空批次，
失败保留已确认项。切换文件、预览模式或工作区 Tab，隐藏或卸载文件浏览器时，
清空所有已确认批次及未确认草稿，移除外框、编号和浮层；重新进入后从 1 开始。
关闭文件或重新加载页面也清除对应选区。工作区 Office 文件自动更新时，有草稿或已确认
批注就保留原版本，等用户处理后再切换。工作区文件视图根据当前 Tab 与
侧栏可见状态传递 `active`，独立文件预览默认处于激活状态；清空交互状态不丢弃已知文件版本。
滚动、缩放与单个虚拟页面卸载不清空批次，保存的文档坐标不变，页面挂载后重新投影外框。

DOCX 默认优先命中图片 / 图表 / 形状，其次是段落；单元格内边距和空区域可命中单元格。
表格外沿可选整表，按住 Alt 悬停可选择最近的父表格。段落、整表和单元格框来自同一个
真实排版树及其坐标变换、裁切、合并归属和分页结果，包含空单元格及其内边距，
不使用内部文字矩形的并集代替表格框。跨页表格 / 单元格按同一源元素保存多个页面框，
纵向合并的后续页归到原始拥有者。PPTX 使用原生对象命中与边框，结合 OOXML 表格网格
和实际渲染的单元格边界定位单元格，保存旋转 / 翻转信息；Alt 悬停选择整张表格。

Office 继续使用 `file_annotation` 围栏，内部用结构化 JSON 表达 `document` /
`presentation` 注解；原有源码与表格字段格式保持不变。各条元数据独立携带：

| 字段 | 含义 |
| --- | --- |
| `file_path`、`file_revision` | 文件路径和原始文件字节的 SHA-256，定位绑定到该文件版本 |
| `selection_id`、`index` | 不变的选区身份与界面显示编号，删除不依靠编号匹配 |
| `element_type`、`selected_text` | 元素类型和内容；图片或空单元格允许空文本 |
| `coordinate_space`、`boxes` | DOCX 页面点或 PPTX 原始幻灯片像素；每个框含一基 `page_num` / `slide_num`、x、y、宽、高及可选旋转 |
| `locator.part`、`locator.xpath` | 实际 OOXML ZIP 部件与源 XML 元素位置；源定位负责找对象，几何用于展示和校验 |
| DOCX locator | `story`、`story_instance`、`path`、实际存在的 `paragraph_id`，以及单元格行列等 |
| PPTX locator | `shape_id`、`origin`（slide / layout / master）、元素索引及单元格行列等 |

内部页面 / 幻灯片、源路径及行列仍用零基索引；序列化的 `page_num` / `slide_num`
转换为一基，避免把页面编号与屏幕 CSS 像素混用。DOCX 从原始包解析 source 到实际部件
与 XPath，PPTX 按原始幻灯片关系、版式 / 母版来源和 shape ID 找到源对象。
DOCX 段落匹配保留原生独立换行 run、XML `w:br` / `w:cr` 和制表符，
避免多行段落匹配失败或被误映射到后续文字相近的段落。
不把屏幕坐标作为唯一定位依据，缺少可定位源元素的合成布局对象不创建精确引用。

Composer 与用户消息继续复用 `FileAnnotationReference` 行内节点，显示文件图标、文件名、
页码 / 幻灯片编号及选区编号；问题作为可编辑普通文本插入。复制、粘贴、撤销 / 重做、
发送和历史恢复保留完整协议。点击 Office 引用打开文件并滚动、高亮对应选区；文件版本
不一致时显示变更提示，不直接套用旧坐标。

```text
original Office bytes ----> SHA-256 file revision
         |
         +-> OOXML source index -> actual part / XPath / native identifiers
         +-> retained layout   -> page or slide boxes
                                  |
                     saved selection + question
                                  |
                     file_annotation inline node
                                  |
                     Composer -> user message -> Agent
```

### HTML 元素选区与批量询问

2026-11-04：按用户确认的 finder 方案，HTML / HTM / XHTML 的批注复用上述
Office 的悬停、点选、提问、编号、单项删除、清空和批量加入聊天流程。
文件批次位于 `features/files/element-assist/`，工具栏位于 `features/annotations/`；DOCX / PPTX 保留各自排版拾取器。
移除 GrapesJS、块插件及其 React 包装、编辑草稿和另存为路径。

```text
HTML original text -> SHA-256 revision
        |
        v
opaque iframe (allow-scripts, original CSP)
  DOM hit / open ShadowRoot -> hover rectangle
  click -> finder selector path + node identity + bounded context
        |
        | nonce + source checked postMessage
        v
shared FileAssistProvider -> SelectionActionsPopover -> numbered batch
        | confirm / add to chat: revalidate live targets
        v
file_annotation(kind=html) -> Composer -> user sends manually
```

预览与批注共用同一个 iframe，切换模式不重新加载 HTML。普通预览保留页面交互。
HTML 批注模式跳过内容区的入场位移，避免切换文件后首次点击落在 iframe 外层。
批注模式在 iframe 内捕获输入，点选不触发网页自身的链接或按钮。
默认选择鼠标下的实际元素，开放 Shadow DOM 深入内部；仅跳过无子元素、无文本、
无语义交互标记的全屏透明装饰层，保留按钮、role、tabindex 等可交互遮罩。
Alt 选择父级，表格内优先选择整表；点击使用已显示的候选，放开 Alt 不改变已选目标。
高亮、selector、HTML 和文本始终来自同一个元素，不暗中把 locator 提升到父节点。

picker 通过 Vite/esbuild 的虚拟模块内联到 srcdoc，先于页面脚本安装，不放宽
`allow-scripts`、`connect-src 'none'` 或 `frame-src 'none'`。消息校验来源窗口、
每次加载的 nonce、类型、字段、长度与坐标。文件路径和 SHA-256 由父应用的真实预览内容
生成，不接受 iframe 覆盖。矩形使用 iframe 视口 CSS 像素，滚动、缩放、布局变化后更新。
悬停只执行命中与几何读取，点击后才调用 finder。

HTML 注解保留文件路径、原始文本 UTF-8 SHA-256、序号、选区身份、根路径数组
`locator.selectors`、标签、DOM 实例身份及快照指纹。每个路径片段在对应 Document /
ShadowRoot 内唯一定位；跨 shadow root 不伪装成普通 CSS selector。
附带最多 4,000 字符文本、8,000 字符 HTML、8 层祖先语义，以及显式截断标记；
它们是 DOM 上下文，不声称包含 HTML 源码行号。单批最多保存 200 个选区，超限时保留
当前未确认目标并提示先处理已有批次。

确认问题和加入聊天前校验 live DOM 身份、快照及 locator 回放。元素移除、替换、内容变化
或 selector 漂移时使对应选区失效，提示重新选择。文件或模式切换、隐藏、卸载等沿用
Office 批次清理规则。点击聊天引用前先检查文件版本；同一次文档加载以节点身份定位，
跨加载仅在 selector 和快照均唯一时回放，无法唯一定位时显示提示，不套用旧屏幕坐标。

### 预览光标与表格悬浮外框

2026-10-24：DOCX / PPTX 的批注内容区，以及 XLSX / CSV 的表格视口，
使用 `@animate-ui/react/primitives/cursor` 的局部 Cursor；依赖为
`@animate-ui/react@2` 与 `motion@14`，入口为 `features/files/preview/preview-cursor.tsx`。
光标使用带对比描边的主题色箭头，不显示跟随文字；直接跟随指针，仅以 100ms 透明度
进入和退出，减少动态效果时立即显示。普通 DOCX / PPTX 预览、工具栏、公式输入框、
询问浮层、按钮、链接、行列 resize handle 与滚动条继续使用原生指针；触摸设备不挂载。
CursorContainer 放在非滚动视口中，卸载 Cursor 时由库恢复原生指针。

DOCX / PPTX 批注的悬浮框在同一页内复用 Motion 节点，以 120ms 平滑平移、伸缩，
旋转在内层独立过渡，避免和布局变换相互覆盖。多框按页面与页内序号配对，跨页只淡入淡出。
滚动、缩放、键盘操作和减少动态效果时立即对齐；点击锁定时切换至独立草稿框，
立即贴合真实目标，保持输入、确认、编号和发送交互。

XLSX / CSV 悬浮框采用 1px 淡主色描边、极浅高光和背景色隔离线；空单元格同样命中，
合并单元格框住整个合并区域。已选范围沿用库的 SVG 几何与 2px 主色边框，
在原生 SVG 内增加 1px 背景隔离线及约 4px 柔和外晕。宽高都达到 48px 时，
只在真实边缘交点添加 6px 短角线，冻结分界和裁剪边缘不生成假角。
询问输入打开后略微增强外晕。悬浮框复用同一 Motion 节点，以 120ms transform 平移和伸缩；
鼠标点击改变已选范围时，原生描边、隔离线、外晕和短角线同步以 WAAPI transform 过渡，
连续切换从当前显示位置接续。拖选、滚动、缩放、换表、键盘选取和减少动态效果时立即对齐；
冻结分片拓扑变化时立即更新，以保持真实边缘。外晕强度以 120ms 透明度切换。
同一目标的悬浮框与选中框合并显示；移至其他格时保留已选框并显示较淡的悬浮框。
使用库的 `getCellAt`、`getCellViewportRect` 与
`getViewportOffset` 定位，冻结窗格按行列分片裁剪，并支持 RTL。
外框不接收指针事件，不调用 `setSelection`，不改变公式栏或选区元数据。
拖选期间隐藏悬浮框，松开后恢复；选中后及询问浮层打开时仍可悬浮其他单元格，
但不改变已选范围、公式栏或询问对象，浮层继续锚定已选目标。按键选取、滚动、缩放、
换表、隐藏和卸载时清除，下一次指针移动重新定位。
行号 / 列标继续使用原有选行列逻辑，不新增表头悬浮框。

```text
DOCX / PPTX Annotate ------+-> PreviewCursor -> local Animate UI Cursor
XLSX / CSV grid -----------+
        |
        +-> pointermove -> cell / merged range -> visible pane rectangles
                                                |
                                      pointer-events-none frame
        +-> click / drag -> existing selection -> Ask Agent -> Composer
```

### Office 预览自动更新与变更标记

文件浏览器只订阅当前可见、工作区内的 DOCX、PPTX、XLSX。Runner 每 750 ms
检查一次路径和文件元数据，首次连接和版本变化时通过
`/api/sandbox/files/office-stream?path=…` 发送 `revision` 与 `size`。
这也能发现 Agent、终端或外部程序通过临时文件替换原件的保存。隐藏页面时断开，
再次可见、窗口获焦或断线重连后重新核对版本。连续写入合并处理，下载时用
`officeRevision` 校验版本，过期返回 412。预览按实际文件字节的 SHA-256 去重。

```text
可见文件 -> 版本通知 -> 有未保存编辑 / 批注草稿 / 已确认或发送中的批注
                         | 有 -> 保留当前视图与输入 -> 处理完成后检查最新版本
                         | 无                         |
                         v                            v
                        读取文件并核对 SHA-256 <-------+
                         | 相同 -> 保留当前视图
                         | 不同 -> 准备新预览 -> 比较内容 -> 恢复阅读位置与缩放
                                       | 失败                 | 成功
                                       v                      v
                                  保留原预览与提示       切换版本并短暂标记
```

新版本需要完整读取和解析，准备期间原预览保持可用。DOCX 按段落、表格单元格及图形
定位，重排后尽量对齐原来读到的段落。PPTX 按幻灯片内的对象及表格单元格定位。
XLSX 对比工作表中的值、公式和样式索引，保留同名工作表、选区、滚动偏移和缩放。
原定位对象消失时尽量保留原滚动位置，工作表被删除时选取原序号范围内的邻近表。
每张表最多记录 2,000 个单元格标记，统计仍包含其余变化。

XLSX 按表名识别工作表增删，每张表计一次变更。同名表换序不触发增删高亮，改名按删除旧名、
新增新名处理。新增表在底部标签上显示蓝色渐变，删除表在原序号短暂显示带删除线的表名和
红色虚线渐变，不能点击或聚焦，淡出后其余标签收拢。单元格和标签同时变化时，先标记可见
单元格，再从左到右标记标签。更新提示同步显示增删的表名或多表增删数量，标签在可视区外
也能看到提示，预览不会自动跳到新表。

桌面和窄屏都在预览内显示更新提示与局部高亮，约 4 秒后消失。新增和修改使用蓝框，
删除在原位置用虚线提示，无法可靠定位的主题、结构等变化仅显示更新提示。
每处高亮用 500ms 从左上角向右下角渐变展开，正文和批注编号保持原位。多处可见变更
按从上到下、同一行从左到右的顺序依次开始，间隔最多 60ms，最后一处在 300ms 内开始。
不跳转到变化位置，不提供变更导航。减少动态效果时直接显示和隐藏。
若上次添加到聊天的批注对应旧版文件的 SHA-256 和同一对象，可在标记上显示批注编号。
该编号只说明位置关联，不能判断 Agent 是否采纳了批注。编辑器仍由独立会话持有草稿，
保存时沿用强 ETag 冲突校验。

### Office 文件预览

工作区和独立文件浏览器共用「编辑」模式。打开已存在的 `.docx`、`.xlsx`、`.pptx`
后，点击「编辑」才加载 `@p10node/office-engine@0.20.0` 和浏览器 Worker。
通过编辑器内的「保存」或 Ctrl/⌘+S 写回原路径。切到其他文件或预览模式会保留未保存的
编辑内容。相同会话或未绑定区域中，重新打开同一路径即可继续编辑。
关闭带有未保存标记的文件标签时可选择继续编辑、保留草稿并关闭或放弃修改。保存后，预览和批注
按新版本读取文件；历史选区继续使用原始字节的 SHA-256 判断能否定位。

```text
工作区文件 -> 编辑 -> GET /api/sandbox/files/content?path=… -> 文件字节 + 强 ETag
                     保存 -> PUT 同一地址，If-Match 携带该 ETag
                             +-- 204 + 新 ETag -> 可继续编辑和保存
                             +-- 412 -> 保留草稿，可下载修改副本
```

Runner 在工作区内按实际路径串行写入，以同目录临时文件替换原件。编辑上限沿用
Runner 的上传大小限制。终端和 Agent 直接修改磁盘文件时，保存前会重新读取原件核对版本。
多人实时编辑、旧版 Office 格式转换不在此模式内。

2026-10-13：当前支持的 DOCX / DOTX、XLSX 系列、PPTX 系列和 CSV 预览统一使用
`@silurus/ooxml@0.88.0`。XLSX / CSV 共用顶部公式栏、底部工作表标签，以及单元格 /
行列 / 全表选区、拖选、Shift 扩选、方向键、Tab、Escape 和复制；DOCX / PPTX
保留连续滚动和原生文本选区。CSV 直接使用库的原生 CSV Worker 导入，按文本保留字段，
识别 UTF-8 / UTF-16 BOM、引号内逗号和换行。旧 DocxEditor、CSV 虚拟表格与解析 Worker
已移除；SheetJS 仅作为测试样例 ZIP 构造工具保留在 devDependencies。

```text
RichFilePreview
  +-- spreadsheet -> CSV  -> native CSV load --+
  |               -> XLSX -> XlsxWorkbook ----+-> XlsxSheetViewer
  |                  CSV  -> d3-dsv values --------> active-cell formula bar
  +-- presentation -> PPTX -> PptxScrollViewer
  +-- document     -> DOCX -> DocxScrollViewer
                                  |
               preview selection bridge
               +-- sheet ranges (zero-based)
               +-- slide text / shapes / pixel boxes
               +-- document text / source runs / page-point boxes
```

渲染器按格式懒加载；OOXML 的 Worker / WASM 由 Vite 打包为本地资源，关闭 Google Fonts
自动请求。切换文件或卸载时销毁查看器和工作簿。应用外框沿用项目组件与 token，文档
内容保留自身格式。XLSX / CSV 不再受旧表格 500 行 / 40 列预览上限约束。
选区文本仍限制为 2,000 个单元格，坐标协议保持零基索引；CSV 行列选区沿用原生
Excel 全网格范围。CSV 原生加载成功后使用 `d3-dsv` 解析只读文本值，公式栏按活动单元格
坐标独立取值，不受选区上下文截断影响，也不改动当前选区。字段保持文本，包括公式外观
的字符串。XLSX / CSV 公式栏保持单行高度，右侧箭头在下方打开等宽 Popover 浮层，
浮层高度随换行后的内容自适应，上限为 160px 或剩余可用高度，超出后才纵向滚动。
公式栏文本被当前宽度截断或包含换行时，点击文本自动展开；短文本保留原生选字操作。
点击外部或按 Escape 收起，不改变工作表位置。
浮层复用共享组件和 reduced-motion 动效。底部工作表栏固定在预览区域内、左对齐且不压缩标签，
窄栏溢出时横向滚动，首个工作表始终可滚回。
PPTX 返回原始幻灯片像素坐标及 shape 标识。DOCX 将 CSS 像素按缩放和 96/72 比例
转回页面点坐标，返回实际段落 / run / source 定位及截断状态；旧编辑器的语义范围与表格
内部 ID 字段已移除。所有格式保持只读预览。

DOCX 元素选区依赖本地维护的固定版本公共 API 扩展：
[`patch-ooxml-docx-regions.mjs`](../agent-ui/scripts/patch-ooxml-docx-regions.mjs)
为 `DocxDocument` 增加 `getPageElementRegions(pageIndex)`，返回真实排版的段落、
表格、单元格与非文本区域。补丁在库内部复用既有布局遍历，应用只调用公共 API，
不探测私有字段，也不从 DOM 文字范围反推表格框。渲染与拾取共用
`DocxDocument.load(..., { mode: "main" })` 创建的文档，查看器通过
`DocxScrollViewer.fromDocument()` 借用；销毁时先销毁查看器，再销毁文档。

安装依赖必须保留生命周期脚本：`agent-ui/package.json` 的 `postinstall` 自动执行
该补丁，`npm ci` / `npm install` 后即可使用。若环境使用 `--ignore-scripts`，必须在
启动开发、类型检查或构建之前显式运行下列命令，不能跳过补丁继续发布：

```sh
cd agent-ui
node scripts/patch-ooxml-docx-regions.mjs
```

`@silurus/ooxml` 固定为精确版本 `0.88.0`。脚本校验包版本与唯一源码标记，并在
准备好全部变更后才写入；重复执行不重复打补丁。上游版本或构建 chunk 变化时失败，
不得放宽断言、静默忽略或改成运行时私有访问。升级必须先检查上游是否已提供同等的
完整布局区域 API；若已提供则移除补丁和 `postinstall` 并迁移调用，否则重新审阅、
更新补丁及下面的 DOCX 布局定位回归。

```text
npm ci / npm install
        |
     postinstall
        v
exact package version + unique source markers
        +-- match -> public getPageElementRegions -> application picker
        +-- mismatch -> fail installation -> review upstream API / patch
```

表格索引栏的 `--ooxml-xlsx-chrome-surface`、`surface-muted`、`selection-background`
与文字颜色同步映射到项目主题 token，覆盖普通 / 选中行列及左上角，避免深色白字叠在默认
浅底上。库监听主题变更并重绘 Canvas；工作表正文保持文件原有配色。

### 文件预览大小限制

2026-09-10：`GET /api/sandbox/files/preview` 的文本内容上限为 3 MiB
（3 × 1024 × 1024 字节），恰好等于上限时仍返回完整内容。已知文本类型和通过
内容检测识别的文本共用此限制，按 UTF-8 字节数判断。

超限时保留文件元数据，返回 HTTP 200、`content: null`、`is_binary: false` 和
`preview_error: "too-large"`；其他成功响应的 `preview_error` 为 `null`。
前端复用现有预览错误区域，显示“内容过大，无法预览”和 3 MiB 上限说明，保留下载
入口；超限文件链接仍按文件存在处理。图片、PDF 和视频通过下载地址预览，不受文本上限约束。
Skill 资源接口保留独立的大小限制。

```text
Text file -> preview size check
             +-- <= 3 MiB -> content -> source / renderer
             +-- >  3 MiB -> preview_error: too-large
                                      -> 内容过大，无法预览 / 下载
```

### MCP 页面精修

2026-09-10：MCP 按 Skills 已确认的视觉细节统一，用户确认移除项目选择器。
列表标题使用 18px，说明使用 12px / 20px 行高；中英文文案分别为 MCP 服务 / MCP servers。
Skills 与 MCP 共用 [ResourceListHeader](../agent-ui/src/features/resources/resource-list-header.tsx)，
搜索在标题右侧展开，搜索、刷新、新增依次排列，保留说明和动作按钮。
图标沿用 `ResourceIconButton` 的 14px 样式、共享 Tooltip、按压反馈和 inset 焦点框。

桌面初始分栏为 1:2；MCP 分组初始仅展开全局，项目标题使用 CSS 圆点分隔，
折叠箭头位于标题右侧。服务行高 26px，行间距 2px，禁用标签高 16px。
详情移除大图标与来源元信息，16px 服务名旁显示 10px 脉冲状态点。
标题下依次显示连接类型、服务端版本和地址 / 启动命令 pill，统一为 20px 高、12px 文本；
版本来自 MCP 握手，服务未返回版本时不显示版本 pill。地址单行显示，溢出时仅悬停跑马灯。
保留只读与禁用状态、编辑和删除动作。服务名称右侧增加与 Skill 相同的 BeUI
Switch，工具列表每行在测试按钮前增加同款 Switch；工具 Tab 显示“已启用 / 总数”。

```text
MCP 服务 | 搜索 | 刷新 | 新增  | 服务名称 ●      [ON]  编辑 删除
12px 说明                     | [HTTP] [1.2.3] [服务地址 / 启动命令]
全局 MCP v ------------------ |
  服务名称 [已禁用]           |----------------------------------
项目 · 名称 > --------------- | 配置路径 复制 [工具 提示词 资源 配置]
                              | read_file              [ON]  测试
                              | write_file [已禁用]    [OFF] 测试灰

手机：列表 -> 服务详情 -> 返回列表
窄详情栏：配置路径独占一行，复制与 Tabs 在下一行。
```

MCP 工具栏采用同一 Animate UI Radix Tabs 入口：工具栏高 36px、Tab 组高 24px，
文字垂直居中；外框、选中项和动效高亮共用 `--mcp-tab-radius`，读取 `radius-md`。
窄栏按上图换行。路径为二级文本，复制按钮复制当前 Tab 内容。
已访问的 Tab 保留 DOM 与滚动位置，未访问的 Tab 按需挂载。
两类资源最多保留三个最近详情；刷新或配置保存会使旧详情失效。
进入详情及配置修改后立即检测；详情可见时每次检测结束 30 秒后再次检测。
文档隐藏或 React Activity 隐藏详情时暂停，恢复可见后立即检测；请求不重叠，旧响应不覆盖新服务。
后台重测和失败都保留上次能力与滚动位置；失败显示明确错误，成功恢复后清除。
状态点区分检查中、在线、离线和禁用，带可访问名称及忙碌状态；减少动态效果时停止脉冲。
详情不再提供手动连接测试按钮。
项目 MCP 的编辑、连接与工具测试使用所选服务的 `source.cwd`，全局服务沿用默认范围。

服务和工具启停沿用 Skill 的受控开关与局部缓存更新：保存期间阻止重复操作，开关保持
原有透明度和指针；保存失败保留旧值并显示错误，不重建详情、Tab、列表分组或滚动区域。
服务停用暂停探测并保留最近一次能力列表，工具开关灰显但保留各自选择；重新启用后
立即探测。工具停用保留管理列表条目，禁用测试按钮；后端同样拒绝已禁用项的测试。
所有工具停用不自动关闭服务，提示词和资源不受单工具开关影响；新发现工具默认启用，
除非原生过滤规则已限制它。原生配置限制和只读来源会显示原因。

服务开关保存 `PATCH /mcp/:id { enabled }`，工具开关保存
`PATCH /mcp/:id/tools { name, enabled }`；能力响应保留完整 `tools` 清单，并以 `toolStates`
返回各工具的 `enabled`、`canToggle`、`disabledReason`。界面显示“已保存”及会话空闲刷新
说明，不把保存响应当作运行中调用已停止。配置路径与作用范围见
[Claude TUI 配置](architecture/claude-tui-chat-mode.md)。

### 资源表单

Skill 上传和 MCP 新增统一使用“生效范围”，复用设置页 Model Selector 的分组
`Combobox` 输入框、可搜索选项和弹层动效。下拉分为“全局生效”和“指定项目”：
前者包含“所有项目”，后者列出资源列表 `projects` 中的项目，以及“其他项目…”入口。
项目名称为目录的最后一段，名称后使用 12px `text-muted-foreground/60` 三级文本显示
完整路径，支持按名称或路径搜索。同名项目按完整路径区分；选中后也显示名称与路径。
路径始终单行，溢出时复用 `OverflowMarquee`，仅鼠标悬停触发，移开后复位；
短路径、触屏和减少动态效果时保持静止，完整值仍由 Tooltip 和可访问文本提供。
已有项目直接选择；“其他项目…”显示可选择或输入路径的 Combobox，保留自定义目录。
全局新增提交 `scope=global` 且不带 `cwd`；指定项目提交 `scope=project` 和完整 `cwd`，
使用对应 harness 的原生设置来源。MCP 编辑仍修改服务原有来源，连接方式使用同款 Combobox。
Skill 上传弹窗的归档说明使用 12px `text-muted-foreground`，比原来的 14px 缩小 2px。
拖放文案为“将skill的压缩包拖到这里”。

MCP 请求头使用 Key / Value 输入行，支持添加和删除。提交时省略完全空白的行，
保留值中的空白和服务商变量，缺少 Key 或 Key 重复（不区分大小写）时给出错误。
完整 JSON 配置与行编辑双向转换；不能转换成字符串键值对的请求头继续留在 JSON
模式，并显示错误，避免丢失配置。编辑请求头或切换生效范围 / 连接方式会清除旧测试结果。

MCP 新增 / 编辑弹窗使用 `McpProbeResult`。测试成功提示沿用模型 Probe
的绿色勾选图标、12px 文本与 160ms 淡入，减少动态效果时直接显示。中文文案为
“MCP服务测试成功，发现：工具（N）、提示词（N）、资源（N）”，只显示分类数量，
不显示工具名称。提示保持单行，溢出时仅悬停跑马灯；空类别显示 0。
编辑草稿会清除成功提示，测试期间的编辑也会使旧响应失效。

```text
Skill 上传                      MCP 新增 / 编辑
生效范围 [app /team/app v]       生效范围（新增）/ 连接方式 [Combobox v]
12px 二级说明 + 归档上传         请求头 [Key] [Value] [删除]
取消 / 上传                     [+ 添加请求头]
                                [✓] MCP服务测试成功，发现：工具（2）、提示词（1）、资源（1）
                                测试 / 取消 / 保存

生效范围下拉
+--------------------------------------+
| 全局生效                             |
|   所有项目                           |
| 指定项目                             |
|   app  /workspace/team/app            |
|   app  /workspace/client/app          |
|   其他项目…                          |
+--------------------------------------+
         完整路径为三级文本，单行、溢出时仅悬停滚动
```

工具测试 Drawer 按 `inputSchema` 的类型、说明、必填项和默认值生成表单，移除原始
参数结构和 JSON 参数编辑器。Schema 解析及校验使用 `@rjsf/core`、`@rjsf/utils`
与 `@rjsf/validator-ajv8`，控件复用本地 Input、Switch、Combobox、Badge 和 Button。
支持嵌套对象、数组、引用及枚举；不因 `minItems` 自动填充空列表项。
普通字符串列表使用类似 [BEUI Multi-select](https://beui.dev/r/multi-select.json)
的多标签输入，回车添加、按钮删除，保留原值空白；仅 `uniqueItems` 禁止重复。
输入法确认不会添加标签；尚未添加的输入阻止执行，避免漏传参数。
执行前校验并保留数字、布尔和数组类型，运行时禁用表单；只有用户提交才调用工具。
整个 Drawer 按需加载，避免 Schema 表单依赖进入资源页首屏包。
模板扩展遵循 [RJSF Custom Themes](https://rjsf-team.github.io/react-jsonschema-form/docs/advanced-customization/custom-themes/)。

```text
工具名称 / 说明
query      [文本输入                  ]
packages   [react ×] [vite ×] [输入... ]  Enter 添加
enabled    [开关]       limit [数字输入]
config     [按结构嵌套的字段           ]
[执行工具] -> 校验通过 -> 提交类型正确的参数 -> 结果 / 错误
```

### 外部 MCP 工具卡片

外部 MCP 调用复用 `ToolResult` 的状态、折叠、滚动和复制行为，未匹配专用图标时读取现有
`@lobehub/icons-static-svg/icons/mcp.svg`，用 mask 继承工具行的文本颜色。标题显示
`服务器名:工具名`：服务器名取第一个与第二个 `__` 之间的部分，工具名取最后一个
`__` 之后的部分，保留大小写。仅匹配完整的 `mcp__服务器__工具` 名称，普通工具与
已有内置工具展示保持原入口，包括图片、Canvas 和 Visualize 的 MCP 别名。
展开后按实际内容显示输入、结构化结果与输出。各项分别复制，多项结果保留整组复制。
JSON 输入格式化显示，未完成的流式 JSON 与错误输出保留原文。标题过长沿用工具卡的单行展示与悬停跑马灯，减少动态效果沿用共享组件设置。

```text
mcp__github__list_issues
  -> [MCP] github:list_issues [状态] [展开]
       输入 { ... }
       输出 ...
```

2026-11-21：Computer Use 插件的工具卡沿用通用 MCP 卡片。`mcp__cua_repl__js`、
`mcp__registered_computers__js` 和 `mcp__node_repl__js` 从完整输入读取模型填写的 `title`
作为标题；输入尚未完整或没有标题时保留 `服务名:工具名`。操作桌面的两个服务（`cua_repl`、
`registered_computers`）和 CDP 执行时显示移动指针，`node_repl` 复用 Bash 终端。
图标继承工具行尺寸和文本颜色并设置 `aria-hidden`。调用原名和输入输出保持原值。

```text
mcp__cua_repl__js + 完整输入里的 title
  -> computer-tool-data -> 卡片标题
  -> [移动指针] 正在打开计算器 [状态] [展开]
       输入 { ... }
       输出 ...
```

主聊天和 Workspace Agent 过程视图共用既有工具卡入口，状态、折叠、输入输出、复制、
标题跑马灯及减少动态效果沿用 `ToolResult`。旧 Cua Driver 的 `mcp__computer__*` 工具及其
逐个翻译的动作标题已随该驱动删除。

### 图片工具卡片

2026-09-11：`image_gen`（含 MCP 别名）使用独立卡片。输入显示 `prompt` 与 `size`；
未传尺寸时显示服务端当前默认值 `1024x1024`。输出通过文件下载接口加载图片，
点击缩略图或按 Enter 打开现有 Lightbox，支持缩放、Esc 关闭和焦点恢复。

```text
[Image] 创建图片 / 状态                     v
  prompt
  图片描述
  size  1024x1024
  +---------------------------------------+
  | 输出图片缩略图 -> 点击 / Enter -> 灯箱 |
  +---------------------------------------+
  生成中：占位；工具失败：错误内容
  文件加载失败：错误提示 + 重新加载图片
```

桌面和手机保持相同顺序；图片使用 contain 保留完整内容，文本换行。
卡片保留展开内容，整体过程区域沿用既有折叠行为。图像渐显尊重减少动态效果。
复用 [ImageToolPreview](../agent-ui/src/features/agent-message/components/image-tool-preview.tsx)
与 [Lightbox](../agent-ui/src/components/interior/lightbox.tsx)，不渲染原始路径作为生成结果。

2026-09-14：消息内的灯箱预览入口按实际图片宽度收紧，最大不超过消息内容区域；
Edit 并排模式各自受所在列宽度约束。图片按现有预览高度等比缩小，小图不放大，
加载中和失败时保留占位区域。

```text
Agent message 内容区域
+--------------------------------------+
| prompt                               |
| +------------+                       |
| | 图片预览   |  随图片宽度收紧        |
| +------------+  最大不超过消息区域    |
+--------------------------------------+
```

2026-09-12：`image_read` 的工具行接入用户指定的
[Loading UI AnalyzingImage](../agent-ui/src/components/loading-ui/analyzing-image.tsx)，
执行中显示扫描，成功 / 失败及减少动态效果时使用 Codex 静态图片图标。普通 Read 单图共用此规则。
图片生成与编辑共用运行帧，静止图标分别使用 Image 与 Images。均覆盖 MCP 别名，
图标复用工具行尺寸并作为装饰元素隐藏于辅助技术。
中文名称固定为“查看图片 / 编辑图片 / 创建图片”，执行状态由旁边的状态图标表示。
展开单个查看图片工具后先显示缩略图。单图和图片组均复用
[TraceImageStrip](../agent-ui/src/features/agent-message/components/trace-image-strip.tsx)。
点击信息按钮后，在整排图片上方展示当前图片路径和输入提示词，下方展示模型输出或错误。
同一组同时只展示一张图的详情，点击其他信息按钮切换，再点当前按钮收起。
相对图片路径按当前会话工作目录解析。执行中可查看流式内容，结束后保留展开状态。
历史记录中的单个工具默认折叠。普通 Read 的内联图片按工具实例和输出内容复用解析结果，
切换信息按钮时保留缩略图和横向滚动位置。

```text
Read (image) / image_read / MCP alias -> running: AnalyzingImage / settled: Codex imageView
image_gen / image_edit / MCP alias -> running: generate / settled: Image / Images

[AnalyzingImage] 查看图片 / 状态           v
  输入                       (i 展开时)
  文件路径、用户输入的指令
  [缩略图 i] -> 点击 / Enter -> 灯箱
  模型输出                   (i 展开时)
  模型内容 / 原始报错

已查看 N 张图像                             v
  | 输入、路径和提示词       (选中 image_read)
  | [图 i] [图 i] [图 i] ...
  | 模型输出 / 原始报错      (选中 image_read)
  | 或文件路径               (选中 Read)
```

AnalyzingImage 通过 `agent-ui/components.json` 的 registry 安装：
`npx shadcn@latest add @loading-ui/analyzing-image`。
本地补充 `active` 和减少动态效果控制，更新上游组件时须保留这些行为。

2026-09-14：`image_edit`（含 MCP 别名）接入独立图片编辑卡片，首行直接显示输入
prompt，随后是「并排 / 对比」切换；默认并排展示原图和结果。模式文案跟随界面语言。
多张输入图片按工具参数的逗号 / 换行顺序提供原图选择，相对路径根据会话目录解析。
并排模式在图片上方的「原图」「结果」后各显示文件名，复用 `FilePathLink`；点击在 Workspace
打开对应文件，悬停可查看完整路径，长文件名按现有链接方式收缩与悬停滚动。
结果成功返回后才显示结果文件链接，不再单独展示底部路径行。

```text
[Images] 编辑图片 / 状态                         v
  输入 prompt
  [并排 | 对比]
  [原图 1] [原图 2] ... （多张输入时）
  原图 [source.png]      结果 [result.png]
  +--------------------+------------------------+
  | 原图               | 结果                   |
  | 并排预览                                    |
  +--------------------+------------------------+
```

对比模式只显示占比超过 50% 的一侧标签：「原图 + 文件名」或「修改后 + 文件名」。
各占一半时两者都隐藏，并保留顶部 20px 行高。标签贴着分隔线放在占比较大的一侧，
沿手柄同步移动。标签按内容自适应宽度，最大为分隔线到当前一侧图片边缘的可用空间；
空间足够时完整显示文件名，仅在实际放不下时省略。定位与宽度约束直接跟随滑杆值。
标签仅对 opacity 做 160ms / `EASE_OUT` 明度淡入淡出，快速反向拖动可从当前明度继续
切换；减少动态效果时缩短至 100ms，键盘调整立即切换。隐藏 / 淡出的链接设为 inert
并从可访问性树移除，不能继续点击或聚焦。长文件名在可用空间内省略，悬停可查看完整路径。

```text
原图占 70%                  修改后占 70%
       原图 [source.png]         修改后 [result.png]
+----------------------|---+  +---|----------------------+
|       原图           |结果|  |原图|       修改后         |
+----------------------|---+  +---|----------------------+
                       ^          ^
                    handle      handle
```

并排预览复用 `ImageToolPreview`，点击原图或结果均可打开灯箱；对比使用现有
Base UI Slider，支持拖动、方向键、Home / End。两张图片使用相同画布并保持 contain
比例，只裁切原图显示区域，不拉伸图像。按两张图片在当前预览高度内完整显示所需的
较大宽度收紧画布，宽度候选值不超过各自原始宽度，最终不超过消息内容区域；上方
文件标题行与画布同宽。桌面和手机保持相同顺序；鼠标切换模式时
使用 160ms / `EASE_OUT` 淡入，键盘和减少动态效果时立即切换。滑杆步进为 0.1%，
分隔线与裁切区域同步直接跟随输入，避免整百分比跳格；方向键微调 0.1%，
Shift + 方向键或 Page Up / Down 调整 10%，Home / End 到达两端。
对比与 shadcn `ResizableHandle withHandle` 共用 `ResizableHandleGrip`：
4×24px 圆角竖条、1px 分隔线，使用 `border` 色彩 token；实际拖动命中区宽 44px，
键盘聚焦时在手柄内显示焦点环。
执行中保留原图和结果占位，失败保留原始报错；结果可用前禁用对比，图片加载
失败可重新加载。执行完成保留展开状态，历史完成项默认折叠。

图片工具执行失败时展示原始输出文本，保留换行与 JSON 内容；生成结果不符合图片路径
格式时也展示返回的原文。服务端同时识别 HTTP 错误、HTTP 200 中的 JSON / SSE 错误，
不再因一般的 404 / 400 盲目重试而覆盖首个错误。只有明确不支持流式响应时才尝试非流式请求。
Pi 适配层通过抛出原始文本通知运行时失败。上游 HTTP 响应体为空时保留 HTTP 状态提示；
历史记录中未保存的响应内容不能从前端恢复。

```text
HTTP / JSON / SSE 原始错误
  -> 图片工具 { ok: false, text: 原始报错 }
  -> Claude/MCP 错误结果 / Pi 抛错
  -> 工具卡片显示原始报错
```

### Agent 工具步骤的长输入

2026-09-12：工具标题的输入摘要按可用宽度收缩，状态和展开按钮保留空间，
长输入不再撑出 Agent 执行过程的水平滚动。ToolResult、文件读取和文件修改标题
均使用可收缩的内容层；工具文件链接在可打开时支持悬停跑马灯。
`AgentDisclosure` 的 Grid 列使用 `minmax(0, 1fr)`，子项设置 `min-w-0`，
避免主聊天展开过程后由内容最小宽度撑开列；只约束文字视口，不裁掉状态或展开入口。

```text
Agent 执行过程（固定可用宽度）
  [图标] [工具名] [超长输入……] [状态] [展开]
                    |
                    +-- 鼠标悬停：只在摘要区域内来回滚动
                    +-- 鼠标移出：回到开头并省略
```

复用 [OverflowMarquee](../agent-ui/src/components/motion/overflow-marquee.tsx)，
短文本保留自然宽度并保持静止。未传 `active` 时由鼠标悬停控制，已有传入 `active`
的调用仍由外部控制。移动使用 transform，触摸和减少动态效果时保留静态摘要；
完整文本保留在可访问名称及工具的展开内容中。

Bash 和 shell 的工具详情中，命令按实际折行预览两行，超出时显示省略号。
单击命令可展开原文，最多显示五行，较长命令在输入区内滚动。再次单击回到开头两行。
输入、输出各自提供右上角复制按钮，悬停或键盘聚焦时只显示相应操作，触屏常显。
复制命令不带提示符，复制输出保留原始空白。两个操作均复制完整内容，且不改变展开状态。

```text
$ command ...  [复制命令]   ->  $ command           [复制命令]
  options ...                    options   (最多五行，可滚动)
output         [复制输出]       output              [复制输出]
```
inline 文件链接使用正常行高；单行省略容器不能使用 `leading-none`，否则字体的
下伸部分（如 `g`、`p`、`y`）可能超出行框并被 `truncate` 裁切。

助手正文中识别为文件路径的 inline code 默认用 `fileNameFromPath` 提取文件名。
同一段回答完成后，重名文件补充足以区分的最短目录后缀。自定义 Markdown 链接标题保留原文。
点击打开时仍使用相对会话 cwd 解析后的完整路径。
文件类型图标使用 `1em`，与相邻文件名同号；inline code 路径和
`[标题](sandbox:/路径)` 都经过共享 `FilePathLink`。
悬停提示直接显示文件的绝对路径，在文件存在性检查完成前也可查看。
`FilePathLink` 将提示绑定到固定的 span；检查结果只切换内部文本 / 按钮，避免
替换触发节点后丢失 Base UI 的原生悬停监听，也保留检查期间的提示计时。
右键菜单复用文件树的 `ContextMenu`，菜单文字为 12px，依次提供“打开”“复制文件路径”
“在对话中引用”。打开复用 `openFileInWorkspace`，桌面进入右侧 Files，窄屏进入现有
Workspace 抽屉；复制使用绝对路径，失败保留菜单并显示错误。引用把完整路径追加为
Markdown 引用并聚焦输入框；未能解析为绝对路径时不执行文件操作。

2026-09-14：助手正文中的 `[测试文件](sandbox:/绝对路径)` 复用
`AssistantFileReference`，显示 Markdown 指定的标题，提示、打开、复制和引用使用完整路径。
支持中文、空格等 URL 编码路径；URI 解码一次，只接受本地绝对路径，
拒绝网络地址、相对路径、控制字符和无效编码。文件存在性检查沿用共享批处理，
文件不存在时保留标题且不能打开。普通链接保留 Streamdown 的清理与外链确认，
代码示例中的 Markdown 不转换为链接。
生成文件链接应使用直接形式 `[标题](sandbox:/路径)`，兼容历史与流式消息；
引用式链接 `[标题][id]` 沿用 Streamdown 的定义解析，流式分块不会跨段解析定义。
正文中的 sandbox 文件引用使用可折行的行内布局，标题可以利用当前行的剩余空间，
宽度不足时随正文继续折行。文本、提示触发器和右键触发器都不能使用原子化的
`inline-flex` 或 `nowrap` 包住整段标题。共享 `FilePathLink` 的 `wrap` 选项使用
Base UI Button 的非原生按钮模式渲染 inline span，保留按钮语义、Tab / Enter / Space
和焦点恢复；点击反馈使用透明度，避免依赖不能应用于普通 inline 元素的缩放。

```text
正文文字 [文件链接] 后续说明
              +-- 宽度不足时按文字自然折行
[测试文件](sandbox:/workspace/test.md)
  -> remark: 校验 sandbox URI -> 内部文件引用节点
  -> AssistantFileReference: 测试文件
  -> 点击 / 右键打开 -> Workspace / Files: /workspace/test.md
普通 URL -> 原有 URL 清理 -> 外链确认
```

消息文本选区操作采用 [Beautiful UI Selection Actions](https://www.beautifului.dev/r/selection-actions.json)
的胶囊与圆角按钮外观，提取为本地
`components/primitives/SelectionActions.tsx`，复用 Button、Lucide 与主题 token。
2026-09-13：只提供 12px 的“在对话中引用”，支持 assistant / user 消息并记录来源角色。
工具条外层内边距从 4px 减半为 2px，高度 32px；按钮保留 28px 高度，左右内边距从
10px 减半为 5px，使用可点击指针。操作将选区插入 composer 当前光标位置，由用户发送。
工具条优先显示在选区下方，底部空间不足时向上翻转，
水平位置按实际宽度限制在视口内。Tab 进入工具条，左右方向键 / Home / End 移动，
Esc、滚动及右键菜单打开时关闭。进入 160ms、退出 100ms，复用 `EASE_OUT`；
键盘和减少动态效果立即切换。退出中的按钮设为 inert，取消未执行的定位帧。

```text
src/components/example.tsx -> [example.tsx] --click / Open--> Workspace / Files
                                          |-- Hover ----> absolute path
                                          |-- Copy path --> absolute path
                                          +-- Quote ----> composer draft
Assistant / User selection -> ( Quote in chat ) -> composer caret
Composer: text [message-circle-code "preview……"] text
                              | hover -> original text / icon becomes delete
                              v
                         user sends -> readonly inline reference
```

Composer 使用 ProseMirror 的扁平 inline 文档：普通文本、换行和不可拆分的选区引用。
引用沿正常文字排列，图标为 `message-circle-code`，文本加双引号，使用现有文件链接的
浅蓝色（`sky-600` / 深色 `sky-400`）及可点击指针。预览最多保留 40 个可见字符
（不拆 Emoji）；超过长度或遇到第一个换行后统一追加中文省略号 `……`。
共享 Tooltip 按全局 1s 延迟显示完整原文，保留换行和空格。
只有 composer 提供删除：悬停 / 键盘聚焦时图标在固定位置淡入切换成删除按钮
（120ms，减少动态效果立即切换）；触屏始终显示删除图标。点击删除或紧邻引用的
Backspace / Delete 删除整条节点，支持撤销与重做。Shift+Enter 换行，IME 确认键不发送；
发送后清空编辑历史，权限卡替换输入框期间仍保留串行化草稿。

发送、复制与粘贴使用 `message_select_action` 围栏，内容为来源角色和完整选区；预览
截断不修改协议内容。围栏前后各两个换行用于协议分隔，渲染时去掉这部分换行并保留
普通文本自身的空白。选区中存在反引号围栏时，外层围栏自动加长。历史消息将有效的
顶层标记还原为相同的只读行内引用；无效、不完整、嵌在代码示例中的标记保留为正文。
文件右键引用仍追加绝对路径的 Markdown `>` 引用。

````text
```message_select_action
message_role: assistant
selected_text: 选中的完整内容
可包含换行
```
````

```text
native selection + source role -> ProseMirror inline atom
        -> message_select_action -> run.start.text -> Claude / Pi
        -> transcript -> MessageSelectionContent -> readonly inline preview
```

### Composer 当前 Git 分支

2026-09-22：Composer 下方的工作目录右侧显示当前 Git 分支；detached HEAD 显示短
commit，未提交的初始仓库仍显示分支，非 Git 工作树不显示。新草稿与收起详情的会话使用
`GET /api/sandbox/git/status?cwd=...`，展开详情时共用一次 `git/summary` 请求。

```text
+------------------------------------------------------+
| Composer                                   [Send]    |
+------------------------------------------------------+
  [Project directory] [branch / short commit] [Context]
```

桌面和窄屏均保持同一行；目录与分支允许截断，分支最多占左侧区域的 45%，上下文环
不收缩。分支使用与目录一致的次级文本、Lucide 图标和 24px 高度；Tooltip 与键盘焦点
保留完整分支 / 仓库路径。状态出现或变化时使用共享 `EASE_OUT` 的 150ms 透明度过渡，
reduced-motion 下立即更新。读取失败显示可点击的重试状态。

打开会话、切换目录、运行开始 / 结束、窗口重新聚焦和页面恢复可见时刷新；隐藏的
Chat 视图只在终端弹出详情时请求。切目录立即移除旧标签并取消过期请求，不做持续轮询。
接口与边界状态见 [当前项目 Git 状态](architecture/project-git-status.md)。

### Composer @ 文件选择

2026-09-16：ChatComposer 输入 `@` 打开与 Slash 命令同一套建议菜单，列出**当前项目工作目录**（会话 `cwd`）的一级文件夹和文件。Tab / Enter / 点击补全当前项；选中目录则写入 `@dir/` 并列出下一级，选中文件则写入 `@path` 并关闭菜单。只按需读取当前层，不递归扫描。`/` 命令菜单打开时不显示 `@` 菜单。切换项目目录后，下次打开 `@` 从新的 cwd 重新列出。

```text
Composer
+--------------------------------------+
| see @src/                  [send]  |
+--------------------------------------+
          ^
+--------------------------------------+
| 文件夹                               |
|   [icon] lib                         |
| 文件                                 |
|   [icon] index.ts                    |
|--------------------------------------|
| 输入以搜索，按 Tab 补全              |
+--------------------------------------+

@           -> 当前项目 cwd 的一级目录 / 文件
@src + Tab  -> @src/ 并列出 src 下一级
@src/in Tab -> @src/index.ts 并关闭
```

附件发送格式：上传成功后，`messageTextWithAttachments` 将 `AgentAttachments` 围栏追加到
原始用户文本后；`run.start` 通过 `text` 发送这份清单，文件字节不嵌入文本，也不发送独立
attachments 数组。每个条目使用 name、path、MIME、size 四个字段；path 是上传返回的
绝对路径，size 是字节数。多个条目用空行分开，字段内的反斜杠、CR、LF 分别转义为
`\\`、`\r`、`\n`。历史回放将完整有效的标记还原为附件卡片；不完整或无效标记保留为正文。
附件清单与选区引用标记可出现在同一条消息中，分别解析。
HTTP 历史、`session.snapshot` 和 `run.started.userMessage` 共用
`restoreUserMessageAttachments`，先恢复附件再合并进消息状态，保留原生 ID、renderId
及其他卡片字段。清单与原生图片附件按路径合并，同一路径优先使用服务端结构化元数据；
已经解析的消息、助手消息和无效清单保持原样，避免确认回包或重连把附件变回正文。

````text
用户正文

```AgentAttachments
- name: 销售.csv
  path: /workspace/.priva-attachments/file-a/销售.csv
  MIME: text/csv
  size: 12 bytes
```
````

```text
upload -> absolute file path -> AgentAttachments -> run.start.text
图片且当前模型在 imageUnderstanding 中 -> 同一上传路径，但 run.start.imagePaths
    -> Claude 单独粘贴该路径（REPL 收成 [Image #N]）/ Pi prompt images
不支持图片的模型仍只走 AgentAttachments。气泡去掉 [Image #N]，图片附件显示缩略图。
HTTP history / session.snapshot / run.started.userMessage
    -> restoreUserMessageAttachments -> body + merged attachment cards
```

### Composer 图片粘贴

2026-10-09：ChatComposer 支持通过 Cmd+V / Ctrl+V 粘贴剪贴板图片（包括截图与
复制的图片文件），同一次粘贴的多张图片一起加入现有附件队列。按 `image/*` MIME
类型识别图片，复用附件缩略图、上传进度、失败重试、删除及减少动态效果；上传完成后
才能发送，图片路径继续按当前模型能力发送。

剪贴板包含图片文件时优先添加图片，忽略同次粘贴附带的 HTML / URL / 文字和非图片
文件，保留现有草稿、行内引用、光标与文本选区。没有图片文件时沿用原有文本与引用
粘贴逻辑；仅有图片 URL 或 HTML 的内容不自动下载为附件。

```text
Clipboard image files -> ComposerEditor -> existing attachment queue
                                             -> preview / upload / retry / remove
                                             -> send uploaded paths
Clipboard text        -> existing text / message_select_action paste
```

### Composer 原生输入建议

2026-09-23：按用户确认，Claude Code TUI 的灰色输入建议同步到 ChatComposer。
复用现有输入框位置、Button、主题文字色与模型 / 发送操作。空闲、已连接、无草稿、
无附件、无 Slash 命令时显示；关闭“输入建议”偏好后隐藏。

```text
Chat / Terminal
+------------------------------------------------+
| 消息记录                                       |
+------------------------------------------------+
| [+] 灰色输入建议              [Tab] [模型] [↑]  |
+------------------------------------------------+
      Tab / 右箭头 / 点击 -> 可编辑草稿 -> 发送
窄屏：保留灰字与点击入口，隐藏 Tab 标签；长建议单行截断。
```

建议本身不进入 ProseMirror 文档，不能直接发送、不会启用发送按钮，也不改变输入框高度。
Tab / 右方向键或点击建议只填入草稿并将光标放到末尾；Enter 沿用正常发送逻辑。
Shift+Tab 保留焦点导航，IME 组合输入不接受建议。开始输入、Esc、新轮次、切换会话或
原生 /clear 等重绑定清除旧建议；断线隐藏，重连从快照恢复。已有草稿始终优先。
重复快照不复活用户已隐藏的同一建议。Button 和输入框通过中英文可访问说明解释接受操作。
建议出现时为 150ms 淡入，开始输入时立即移除；减少动态效果时立即显示。

服务端使用 `suggestion.prompts` 与 `session.snapshot.prompts`，按会话同步原生建议，
不单独调用模型。后端输入识别和时序见
[claude-tui-chat-mode.md](architecture/claude-tui-chat-mode.md#419-原生输入建议)。

### 会话视图切换与 Claude Code 终端镜像

2026-09-21：会话页头新增 Chat / Terminal 分段控件（`SessionViewToggle`，复用
`assistant-ui/tabs` 的 `default` 变体与 Motion 指示条，样式与侧栏 Agent / Code 一致），只对后端提供终端驾驭方式的
harness 显示（目前 `claude`，判定在 `session-view.ts` 的 `harnessSupportsTerminal`）。
两个触发器只显示图标（对话为 `messages-square`），名称放在 `aria-label`
（`agentMessage.view.chat` / `agentMessage.view.terminal`）。Workspace 关闭时控件在
展开/关闭按钮左侧，间距 8px（大于按钮组的 4px）；打开时留在分隔线左侧，右边距 16px，
与按钮的 `right-4` 一致。
Terminal 视图用 xterm.js（`@xterm/xterm` + `addon-fit` + `addon-webgl`，WebGL 不可用时
回退 DOM 渲染）把 runner 在 tmux 中托管的真实 Claude Code TUI 镜像到消息区；composer
在该视图下隐藏，输入直接进入 TUI。设计决策与后端见
[claude-tui-chat-mode.md](architecture/claude-tui-chat-mode.md)。

```text
┌ 会话标题 ✎ ⧉ ⋯              [ 💬 │ >_ ] · [▣]               ┐  关闭
┌ 会话标题 ✎ ⧉ ⋯        [ 💬 │ >_ ] │ workspace … [⤢][▣]      ┐  打开
├─────────────────────────────────────────────────────────────────┤
│ Chat：现有消息线程 + ChatComposer                                 │
│ Terminal：xterm.js 填满消息区（圆角边框，bg-background）          │
│           覆盖层：Starting Claude Code…(spinner) / 已退出 [重新打开] │
│                   / 连接已断开 [重新连接] / 该 harness 没有终端模式   │
├─────────────────────────────────────────────────────────────────┤
│ ● Connected · 120×40            (移动端) [Esc][Tab][↑][↓][Ctrl+C] │
└─────────────────────────────────────────────────────────────────┘
```

- 视图状态由 `SessionViewProvider`（挂在 `AgentLayout`，包住页头与页面）持有；切换只改
  变可见区域，`SessionTerminalView` 首次打开后保持挂载，xterm 实例与 WebSocket 不因切回
  Chat 而断开。
- 重置规则（`shouldResetSessionView`）：新建聊天或切到另一个已有会话时回到 Chat；一个
  新会话获得首个 session id（null → id）不算切换，仍停留在 Chat。
- 新对话只能从 ChatComposer 发起。没有服务端确认的 session id 时，Terminal 标签禁用，
  视图状态也拒绝切换，页面不挂载终端或建立终端 WebSocket。首条消息启动 Claude 并收到
  session id 后才解锁 Terminal，解锁本身不自动切换或挂载终端。
- 点击“新对话”或关闭当前会话会清除 `terminalOpened`，即使旧终端正在显示，也不会把它
  带到空白对话。只有明确的原生 /clear、/resume、/fork 重绑定保留现有终端视图。
- 主题：xterm 配色跟随 `next-themes` 的 `resolvedTheme`。背景/前景对应 index.css 的
  neutral token（浅色 `#ffffff/#0a0a0a`，深色 `#0a0a0a/#fafafa`）；16 个 ANSI 色位分别
  使用完整的浅色 / 深色终端调色板（GitHub Light / GitHub Dark 终端方案），因为 xterm 内置
  默认值只适合深色背景，黄色、青色与亮色在白底上不可读。连接时把当前配色以 `theme`
  查询参数告知 runner，Claude Code 自身的主题在启动时与之对齐（运行中的 TUI 不随页面
  切换而变）。字体读取 `--font-code`，并在 `document.fonts.ready` 后清空 WebGL 字形缓存，
  避免回退字体的度量被缓存。
- 尺寸：`ResizeObserver` + `FitAddon`，每次 `onResize` 通过 `{type:'resize'}` 文本帧同步到
  runner；隐藏期间的尺寸变化在重新显示时补一次 fit。runner 首次接入时先应用连接参数
  中的尺寸，再捕获画面与终端模式，避免按旧窗口尺寸生成的快照在新窗口中错误换行。
- 状态点复用 `status-running / status-warm / status-idle` token；所有文案在
  `agentMessage.view.*` 与 `agentMessage.terminalView.*`。
- 线协议客户端在 `terminal-session.ts`，与 React 无关：二进制帧 = 终端字节，文本帧 =
  `ready | rebound | exit | error`，输入以 UTF-8 二进制帧发送。

终端退出 / 错误提示的按钮必须位于 xterm 的所有内部画布之上。终端宿主用 `isolate`
建立独立层叠上下文，避免透明的 WebGL 链接层截获覆盖层按钮的鼠标点击。替换或关闭
WebSocket 后，客户端丢弃该连接迟到的控制帧和输出，以免覆盖新连接状态。

`/exit` 和 `/config` 指令不显示在聊天消息区。纯文本命令和原生 `command-name` / `command-message`
XML 共用 `userMessageSurface` 的隐藏规则，实时消息及历史回放均在轮次分组前过滤。
Terminal 继续显示原有的“已退出 / 重新打开”提示，原始转录保留命令记录。
`/config` 仍在 Terminal 中打开原生设置界面；聊天消息区不额外显示命令气泡。

```text
/exit or /config text / native command XML -> hidden from Chat
terminal exit event                       -> exited overlay + reopen action
/config in Terminal                       -> native settings UI
```

首条气泡启动原生会话并取得 id 后建立聊天订阅；切换回对话沿用已收到的 `session.snapshot`，
无需重新打开会话或刷新页面。转录写入后的消息回显见
[终端架构文档](architecture/claude-tui-chat-mode.md#410-tui-消息回显到聊天气泡)。

2026-09-23：TUI 切回 Chat 时，已收到的助手文本立即完整显示。隐藏区域恢复显示会
重启 Streamdown 留在 DOM 上的文字 CSS 动画，因此 `AgentMessage` 在显示前的
layout effect 中结束这些已有动画；消息组件保持挂载，代码块换行等局部状态不变。
后续新收到的文本仍正常流式展示，完成事件晚于文本到达时也不重放已有内容。

```text
Terminal host (isolated canvases) < Exit/error overlay + reconnect button
Chat first message -> native session id -> enable Terminal tab
native transcript snapshots -> bubble subscription -> messages
TUI -> Chat -> finish retained text animations before paint -> show received text
new text after return -> normal streaming animation
```

2026-09-22：Claude UI 会话从首条气泡发送起统一由 TUI 驱动；前端继续使用
相同的 `/ws/session`，首条请求携带当前主题。服务端在收到首条气泡后创建原生
会话；切换到 Terminal 只附加查看者，进程退出后再次发送会从同一转录恢复。
收到带 `driver: terminal` 的
`run.started` 后释放该请求的乐观消息保护，后续原生 UUID 快照原地更新对应占位消息的数据。
这样切换视图和连续发送不会把同一条用户消息展示两次。Pi 仍保持原有乐观消息规则。
原生快照用 `renderId` 关联已经显示的临时用户消息与回复，业务 `id` / `transcriptUuid`
仍采用原生值。前端快照合并保留已有 renderId；消息组件、轮次、回复分段和滚动锚点
都使用该标识，确认回包不重新挂载气泡、不重放入场动画，也不重置首条消息的展示窗口。
后续快照不再携带临时关联时仍保留已建立的渲染标识；相同正文的不同发送保持独立。
HTTP 线程响应同样传递 renderId、已完成问答 interactions，以及子 Agent 收件箱的
deliveryId / afterBlockCount；客户端映射保留 failed / cancelled 状态，历史恢复时
不丢问答卡片、不把失败任务变成运行中，也不把收件箱消息统一移到过程末尾。
工具卡片同时保留尚未完成的 `inputRaw`，使历史加载后接续的输入增量仍能完整解析。
完成和停止沿用 run 事件；活动 TUI 的历史快照保留 `activeRunId`，避免提前恢复 idle。
已获 `run.started` 确认的请求在断线后可由权威 idle 快照结清，原生 UUID 无需匹配
客户端 runId；不自动重发未确认的消息。程序化 SDK 路径在后端保留。

```text
ChatComposer -> run.start -> open/resume/fork native TUI -> paste + Enter
Terminal tab -------------------------------------------------> attach viewer
                         <- run.started(driver: terminal) -> release optimistic IDs
                         <- native snapshot + activeRunId -> render native messages
optimistic message ID -> snapshot.renderId -> same mounted bubble / reply / scroll anchor
                        snapshot.id       -> native references and fork operations
```

原生能力绑定沿用现有布局：`session.config` / snapshot.config 更新模型、effort、cwd 与上下文环；
仅原生模型选择变化时覆盖选择器，普通 context 刷新不覆盖待确认的手动选择。
模型与 effort 由 `useAgentMessage` 持有，选择器通过受控 props 显示并回报用户选择，
不保存独立副本。profile 加载中不清空已到达的原生状态；问答完成后重新挂载选择器时
沿用会话当前值。原生回传不触发保存 profile 默认模型。
已有 Claude / Pi 会话中，手动选择模型、effort 或上下文窗口立即发送 `session.configure`；空闲时应用，
生成中在本轮结束后执行，不需要再发送聊天消息。默认值初始化和原生回传不触发配置请求。
连续选择时保留最新选择，直到对应 requestId 获得原生确认；失败显示现有连接错误并恢复
已知原生选择。尚未创建的新会话在首次发送时应用选择。

2026-10-09：仅会话输入框的 Model selector 在「思考强度」下新增「上下文窗口」子菜单。
所有模型均提供 200K / 1M，新会话默认 200K，恢复会话读取已保存的选择。
选择 1M 后保持子菜单打开，并在 1M 选项下方自动显示共享 Tooltip：
「若当前模型不支持 1M 上下文窗口，使用该配置可能导致请求报错。」
切回 200K 或关闭子菜单时隐藏，选择 1M 后也可再次悬停或键盘聚焦查看。
菜单与 Tooltip 沿用共享弹层和主题，菜单在窄屏按可用空间翻转。
会话选择器的主菜单及所有子菜单使用 160ms 进入 / 退出过渡，指针悬停底色使用
125ms 过渡；Tooltip 使用 160ms 进入 / 125ms 退出，连续切换上下文时也保留过渡。
「思考强度」右侧的 low / medium / high / xhigh / max，以及「上下文窗口」右侧的 200K / 1M 使用
[BeUI Text Cascade](https://beui.dev/components/motion/text-animation) 逐字滚动切换；
采用官方 `text-cascade` 入口，复用现有 `ActionSwapText` 的 cascade 模式和共享弹簧，
保持固定占位、右对齐及完整的可访问文本。选中勾继续使用 160ms 淡入淡出。
过渡可中途反向，键盘焦点即时反馈，减少动态效果时立即切换。
上下文窗口独立于模型 ID；`useAgentMessage` 持有状态，`run.start`、`session.configure`
与终端连接参数携带数值 `contextWindow`（200000 / 1000000）。切换时界面不显示加载，
`session.configure` 仍立即发送，帧内容可在开发者工具的网络面板查看；失败时的连接错误
同样留在界面上。等待配置确认期间暂停发送新消息，停止当前回复仍可用。配置确认同时更新上下文环。
设置页的默认模型与多模态模型选择器不增加该选项。
200K 时触发器不为 `1M` 预留宽度。选中 1M 后，模型名称向左让出这段宽度，
在名称与下拉箭头之间显示 `1M`，使用 `text-muted-foreground/60` 三级文本色。
宽度与透明度一起用 160ms / `--ease-out` 过渡，可中途反向；名称已达到触发器
最大宽度时，由名称继续收缩并沿用右侧淡出，箭头保持在名称组右侧。
减少动态效果时立即切换，图标模式随模型名称收起，Tooltip 和可访问名称保留 `1M`。

```text
200K：[模型图标] 模型名称 ▾
1M： [模型图标] 模型名称左移 1M ▾
已达最大宽度时，名称右侧继续淡出，把空出的宽度交给 1M
会话输入框 Model selector
  模型配置          >
  思考强度 medium   >
  上下文窗口 200K   >  (o) 200K
                        ( ) 1M
                             +-> 选择后在下方显示不支持窗口的风险提示

contextWindow -> 菜单不显示加载
              -> WebSocket session.configure（开发者工具网络面板可见）
              -> run.start / 终端连接参数
              -> Claude env + [1m] / Pi models.json
              <- session.config(requestId)    <- 实际运行时确认
              -> 会话保存 / 恢复；失败恢复已确认的选择
```

原生 `/model` 的命令 XML 和 stdout 合并为一张 `ModelChangeCard`，复用 Card 与 Cpu 图标，
使用现有语义颜色、150ms 淡入及 reduced-motion；窄屏自然换行。卡片由后端 modelChange
元数据驱动，显示“已切换为 {模型}”，确认前显示“正在切换模型…”，非成功结果保留原生
可读输出，不显示 XML。2026-09-24 已确认布局：

```text
桌面：侧栏 | 消息区                                | Workspace
           | [模型图标] 已切换为 Haiku 4.5         |
           | [Composer …… Haiku 4.5 ▼  ↑]         |
窄屏：     | [模型图标] 已切换为                    |
           |            Haiku 4.5                 |
           | [Composer …… 模型 ▼  ↑]              |

Composer 选择 -> session.configure -> TUI /model -> 原生确认 -> 卡片及两端选择器
TUI 选择 -------------------------------------> 原生确认 -> 卡片及 Composer
```

Claude Code 的 `/effort` 沿用同一卡片布局，使用 Brain 图标与 `effortChange` 元数据，
显示“已切换思考强度为 {effort}”。收到原生结果前显示“正在切换思考强度…”；
查询、失败、取消或环境覆盖等非成功结果保留可读输出，空结果显示命令已结束。
TUI 手动命令和 Composer 发起的原生 `/effort` 共用这一显示，HTTP 历史与实时快照一致。
两种卡片复用 `session-setting-change-card.tsx` 的 Card、换行和减少动态效果处理。

```text
TUI /effort / Composer 思考强度选择 -> 原生命令与确认 -> effortChange
  桌面 / 窄屏：[Brain] 正在切换思考强度… -> 已切换思考强度为 high
  查询 / 失败：[Brain] 原生可读输出（窄屏自然换行）
```

snapshot.runningToolIds 恢复等待工具结束的状态。TUI 产生的内嵌图片从转录映射到现有附件卡片，
产品 MCP 的 visualize / canvas / 图片别名继续使用既有工具卡片。
Agent dashboard 作为随源码分发的 Skill 加载。模型在 Markdown 中输出图片式引用与同消息
A2UI Express 代码块；前端在引用处绘制，不再从工具结果提取看板。所有看板与正文共用
对话阅读列，完整定义到达前显示准备状态，编译错误提供明确原因和「让助手修复」。

Dashboard 入口放在 Composer「＋ → 插件」中。启用后输入区显示可移除标签，Skill 过程行复用同一彩色图标。
勾选只改变 `enabledPluginIds`，不注入产品系统提示、不切换 MCP 工具。
服务端确认前保留实际状态并禁用重复点击；当前回答结束后应用排队配置，失败保留
最近一次确认的状态。终端查看连接保持挂载，重连和切换聊天读取会话实际插件配置。

2026-11-21：Computer Use 插件放在 Composer 左侧「＋」菜单的「插件」分组里，是一个可勾选项，
不占底栏。它与 Dashboard 开关共用同一条 `enabledPluginIds` 配置链路：点击只发出配置请求，
勾选状态在服务端确认后才改变，等待期间该项禁用，失败时保留上次确认的状态。菜单在勾选后
保持打开。浏览器偏好只保留 `agent-dashboard` 和 `computer-use` 两个插件 ID。

```text
[＋] 点击后向上弹出
┌────────────────────┐
│ 文件                │
│   📎 上传附件       │
│ ────────────────── │
│ 插件                │
│ ✓   Dashboard      │
│ ✓ 🖥 Computer Use   │  未加载时无勾；应用中禁用
│ ────────────────── │
│ MCP                 │
│   🔌 暂未开放       │
└────────────────────┘
```

```text
Dashboard 菜单项 -> session.configure -> 当前回答结束 -> 原生 Skill 加载 / 卸载
                         |                                  |
                         +-> 失败 -> 保留实际开关状态       +-> ACK 更新开关
终端预览 ----------------------------------------------------> 保持查看连接
历史 Markdown -> 原有 A2UI 渲染（不受开关影响）
```

```text
native statusLine -> session.config -> model / effort / cwd / context UI
                                      -> controlled selector / run.start (same state)
native hooks     -> permissions / typed MCP forms -> existing interaction cards
native tasks     -> existing task card [终端管理] -> terminal.focus -> same TUI /tasks
native rebind    -> reset cursor + preserve view  -> next session address
```

原生后台任务卡片使用“终端管理”，Pi / SDK 卡片保持“停止”。原生状态为 unknown 时仍可进入
终端管理；不在 UI 假装已经停止。URL 认证 / 不支持的复杂 MCP 表单也通过 terminal.focus 交给
原生 TUI。/clear、/resume、/fork 的地址变化使用 previousSessionId 进行受控重绑定，保留当前视图。

## Pi 原生能力增量（2026-10-13 已确认）

Pi 与 Claude 共用现有 Chat / Terminal 切换位置。Pi 的空白对话仍禁用 Terminal，
获得会话 ID 后启用；打开后切回 Chat 保留终端挂载，native session 换绑保留当前视图。
终端状态文案使用“会话终端”，不固定为 Claude。

模型 Profile 在现有聊天/图片模型区域之后增加分类协议、连接来源、模型及测试反馈。
MCP 详情在现有服务元信息内加入“工具调用方式”，说明三种模式的发现与调用差异；
单工具继续使用现有开关。Codemode 子调用保留在同一张工具卡片中。
桌面沿用现有页面宽度，手机表单与详情字段按单列排列，不增加独立页面或分屏。

```text
模型 Profile                  MCP 详情                 会话
+-----------------------+    +--------------------+   +-------------------------+
| 现有聊天 / 图片配置    |    | 服务 / 来源 / 启用 |   | [Chat] [Terminal]       |
| 分类模型              |    | 工具调用方式 [选择]|   | Codemode 状态           |
| 协议 / 连接 / 模型    |    | 工具列表 + 开关    |   |   MCP 子调用与结果      |
| [测试] 状态     [保存]|    | 配置/认证提示      |   |   图片预览 / 分类结果   |
+-----------------------+    +--------------------+   | 原生对话框 -> 打开终端 |
                                                     | 现有输入框              |
                                                     +-------------------------+
```

共享运行机制见 [Pi 原生共享会话](architecture/pi-native-session.md)。

### Pi 上下文用量（2026-10-13）

按用户要求，Pi 上下文弹层仅展示原生已用量、窗口大小、占比和单色进度条，
不展示分类列表或估算分类。沿用现有弹层宽度、关闭按钮、动画和未知用量状态；
桌面与手机结构一致，Claude 继续展示原有分类。

```text
Context Usage               ×
4%               ~8.1K / 200K
[用量进度条]
```

### Pi Thinking effort（2026-10-13）

按用户要求沿用现有模型菜单，只展示当前模型实际支持的档位。新会话读取模型
列表的 `pi_effort_levels`，已有会话以原生 `session.config.effortLevels` 和
`effort` 为准；等待原生配置时禁用选择，不用目录默认值覆盖 TUI。
切换模型时一次提交模型与有效档位，回显原生实际值。Claude 仍显示原五档。
桌面、手机继续使用同一菜单结构与现有展开动画。

```text
现有模型菜单 -> Thinking effort（deepseek-flash）
                 关闭 / low / high / max
                    |
                 Chat <-> Pi 原生会话 <-> TUI
```

### 会话压缩 marker 状态与位置（2026-10-14）

压缩事件携带服务端分配的 `compactMessage` 与 `compactAfterMessageId`。前端按
消息 `id` / `renderId` 更新同一 marker；自动压缩首次显示在触发时最后一条消息
下方，结束时保留位置。已排队的输入不会改变压缩事件的归属。手动 `/compact`
发送后先显示“等待压缩”，对应 run 开始才显示“会话压缩中”；失败与停止继续使用
同一分隔线，原因通过共享 Tooltip 展示。只在实际压缩中显示 spinner / shimmer。
压缩完成不结束 assistant 回复，回复状态仍由 run 生命周期决定。

2026-12-13 更新。上述位置为原始记录位置。主聊天在分轮时将 Runner 生成的
`compact:` 自动压缩标记及邻接的续答投影到同一轮 Trace，保留开始时间、原始顺序
和最后回复的分支入口。自动压缩后尚无内容的流式续答也参与分轮，等待续写时继续显示
同一条吸顶摘要。只有回复完成且有回答正文时才显示复制、分支、下载和时间。
自动压缩行使用 Codex 同款压缩图标，压缩时仅文字显示 shimmer。
Pi 从磁盘加载的原生压缩记录没有保存触发原因，只有夹在
两段助手回复之间且后段为续答的原生标记才合入 Trace。
用户提交的 `/compact` 继续以独立分隔线展示。两种形式都
保留摘要展开和失败提示。

```text
已有消息
最后一条消息
---- 会话压缩中 ----  ->  ---- 会话已压缩 / 压缩失败 / 已停止 ----
后续回复 / 排队消息

手动命令: 等待压缩 -> 压缩中 -> 已压缩 | 失败 | 已停止
```

相同 marker 的完成状态不会被滞后的快照退回“压缩中”；新压缩具有独立身份。
沿用 `CompactSessionMarker` 的 200ms 淡入与摘要展开动效、主题 token 和
减少动态效果设置，不新增页面区域。压缩、重置、模型和力度 marker 属于普通文档流，
即使底层消息角色为 `user` 也不进入 StickyFreeze。摘要展开后正常占位，随滚动离开，
不会以吸顶层遮住后续回复；它的高度也不计入流式工作状态的吸顶偏移。只有真实用户
气泡（包括附件消息）继续吸顶。

```text
用户提问                   -> 单行摘要吸顶 -> 工作状态排在摘要下
压缩 / 重置 / 设置 marker  -> 普通文档流  -> 工作状态仍从页头下吸顶
压缩展开：marker + 完整摘要 -> 后续回复顺排，摘要随滚动离开
```

定向状态和组件回归从仓库根目录运行：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/compact-lifecycle.test.ts agent-ui/tests/features/agent-message/compact-session-stream.test.ts agent-ui/tests/features/agent-message/slash-command-envelope.test.ts agent-ui/tests/features/agent-message/snapshot-messages.test.ts agent-ui/tests/features/agent-message/compact-session-marker.test.tsx agent-ui/tests/features/agent-message/thread-turns.test.ts agent-ui/tests/features/agent-message/user-message-rail.test.ts agent-ui/tests/features/agent-message/sticky-freeze.test.ts
```

浏览器回归打开 `/tests/features/agent-message/compact-thread-browser.html`。使用真实
消息线程和隔离会话数据，检查长压缩摘要展开 / 收起、滚到最新回复时没有遮挡、流式
工作状态的位置，以及普通用户气泡继续吸顶；同时检查深色、窄屏和减少动态效果。

### 文件 / Git 双视图

2026-10-24：按确认的双视图方案，Agent Workspace 与独立文件浏览器共用
`FileBrowserPage`，在地址栏创建文件夹图标左侧提供「文件 / Git」Tab 切换。
普通目录不显示；进入仓库子目录后仍可切换。长路径折叠中间层级，窄容器优先显示
当前目录，其余层级可从省略菜单访问；Tab 和文件操作图标保持可见。
退出仓库或目录不再是 Git 仓库时返回文件视图。Workspace 首次进入或
切换会话时定位到当前 `runCwd`；独立浏览器跟随当前目录。Git 统计与操作覆盖整个
仓库，不按 Agent 来源过滤。

```text
Agent Workspace / 文件浏览器：宽容器
+--------------------------------------------------------------------+
| / workspace / repo / src                [文件 | Git] [新建] [上传] |
| repo   [main v] -> [origin/main v]  ^3 v2                   [刷新] |
+---------------------------+----------------------------------------+
| [变更 5]  历史            | src/app.ts                       +3 -2 |
| [筛选文件...] [树/列表]   | [差异|源码] [行内|并排] [打开] [暂存]  |
| v 已暂存 3            [-] | HEAD -> Index                          |
|   v src                   | @@ -3,2 +3,3 @@                        |
|       app.ts          M   | - ...                                  |
| v 未暂存 2            [+] | + ...                                  |
+---------------------------+----------------------------------------+
| 变更 5   [历史]           | 提交标题                SHA [复制]     |
| [搜索提交] [所有分支 v]   | 作者 / 时间 / 正文                     |
| o   HEAD main             | v 变更文件 2                     +7 -4 |
| |\  合并提交              |   src/app.ts                     +4 -3 |
| | o feature               |   README.md                      +3 -1 |
| o | 提交标题              | src/app.ts [差异|源码] [行内|并排] ... |
| |/  SHA  作者  日期       | parent -> commit                       |
| o   ...                   | ...                                    |
+---------------------------+----------------------------------------+

移动端或容器 < 600px：一次只显示一栏
+--------------------------+       +--------------------------+
| repo              [刷新] |       | [返回 Git] 历史          |
| [main v] -> [origin v]   |       | 提交信息 / 变更文件      |
| [变更 5] [历史]          | ----> | 文件路径 / 统计 / 操作   |
| 筛选 + 文件树或提交图    | <---- | [差异|源码] 行内预览     |
+--------------------------+       +--------------------------+
```

两种模式保持挂载，保留文件树展开、搜索、已打开文件和 Git 列表状态。Git
窄布局依据容器宽度切换，保持同一组面板和选中项；宽布局支持拖动分隔线。文件树右侧
保留 16px 状态槽，文件使用 12px（`text-xs`）状态字母，文字和颜色同时表达状态，目录用 6px
圆点表示后代有改动。颜色复用
`status-*` token。地址栏切换使用紧凑 BeUI Tabs：24px 高、12px 文字，底槽、按钮和
选中块的圆角沿用共享 BeUI Tabs，与其他分段 Tab 一致。
底槽和按钮使用块级 flex，按钮采用单倍行高，消除两层行内基线留白；文字、选中块和
底槽均与工具栏垂直居中。选中块填满 20px 按钮高度，由底槽提供上下各 2px 内边距。
选中色使用 [BeUI 官网默认主题](https://beui.dev/docs/theme)：选中项为 `#0285f7` 蓝底、
`#ffffff` 白字；浅色底槽按用户指定复用 `tabs-background`（`rgb(229 229 229)`），深色为 `#1c1c1c`，未选中文字为
`oklch(50% 0 0)` / `oklch(62% 0 0)`。这些主题变量只在地址栏 Tab 内设置，避免继承
项目黑白灰的 `primary`。Tab 通过 `aria-selected` 表达状态，`aria-controls` 关联文件和 Git 区域。
点击当前 Tab 保持当前视图。视图、变更/历史和 Diff/源码使用 BeUI Tabs，共享 Motion 弹簧，
键盘切换和减少动态效果时立即切换；Git 文件行沿用 26px 高度。

2026-12-14：Git 模式的仓库栏横跨两栏，显示仓库名、本地分支、上游、非零领先/落后数和刷新。
左栏初始占 34%，变更和历史使用下划线 Tab，独立保留选择和筛选。宽屏自动预览首个结果，
窄屏点选后切换至预览，返回时恢复列表焦点。变更按冲突、已暂存、未暂存、未跟踪分组，
目录可折叠、合并单链路径，可切换平铺列表。筛选匹配当前和重命名前的路径，分组操作只影响匹配项。

历史默认显示所有本地和远程跟踪分支，可切换为当前 HEAD 可达的提交。按真实父提交绘制
SVG 彩色轨道，`git-head` 蓝色用于主轨，双圈表示 HEAD，空心点及合并图标标识合并提交；
分支名、短 SHA、作者、日期不依赖颜色识别。按提交说明搜索时隐藏连线，避免跨过被过滤的父节点。
历史详情提供完整 SHA 复制、可折叠的文件清单和增删统计。预览顶部集中显示路径、统计、
差异/源码、打开文件和暂存操作；预览宽度至少 760px 时可切换并排差异。常规差异省略重复的
Git 文件头，保留代码块位置、重命名和权限信息。差异与源码共用文件预览的 Shiki 主题。

左侧分支菜单仅列出已有本地分支，支持搜索和切换，不提供创建分支入口；右侧菜单仅
列出远程分支，支持搜索和选择当前本地分支的上游。选择远程分支只更新 tracking 配置，
不切换本地分支或修改工作区；无远程分支时提示 Fetch，未创建首个提交或 detached HEAD
时禁止设置上游。暂存/取消暂存按
文件或分组操作，部分暂存文件分别出现在两个组。界面移除底部提交说明输入框和
「提交已暂存」按钮，变更列表占满剩余高度；提交及 merge/rebase/cherry-pick 的完成操作在终端进行。
2026-10-25：按用户要求移除界面的 Pull、Push 和首次推送的「发布分支」入口及弹窗；
仓库标题使用 14px（`text-sm`）和 `font-semibold` 加粗，旁边显示「本地分支 → 上游分支」，窄容器时分支换行，箭头使用 Lucide `move-right`，刷新 Git
靠右；Fetch 放在远程分支下拉菜单的搜索框右侧，加载时显示转圈并禁用重复操作。
左右两侧均可下拉；窄栏内名称截断，悬停可查看完整路径或分支名；未设置上游时
显示对应提示。API 与操作边界见 [Git 仓库接口](architecture/project-git-status.md)。

读取在隐藏时暂停，焦点恢复、Agent 运行状态变化、手动刷新和 Git 操作完成时更新。
写操作不会因切换视图而取消，旧目录响应不会覆盖新目录。文件操作后刷新 Git。
Git 写入成功时，发起方使用响应中的仓库快照，其他视图收到更新通知，失败时重新读取仓库。
暂存、取消暂存、Fetch、设置上游和 Push 不重载文件树和打开的文件，切换分支仍会重载。
Diff 明确区分暂存前后和提交版本，二进制、内容过大、非仓库、空历史和读取失败分别显示。

```text
Changes -> expanded folders + files --+
History -> 100 summaries + lanes -----+-> GitList -> visible rows + overscan + focus
Branches / upstream / commit files ---+
Diff -> inline or split rows -> measured chunks -> visible chunks + overscan
```

2026-12-15：变更列表、提交图、本地与远程分支菜单、提交文件清单超过 32 行时使用
`@tanstack/react-virtual`，每端预渲染 6 行，保留键盘焦点。筛选和批量操作作用于完整
匹配结果。隐藏的变更和历史标签页保留筛选与选择，释放行元素。历史按 100 条追加，
继续前一页的轨道，指向同一父提交的独立分支尖端可共用连线，宽图横向滚动时固定标题。
超过 144 行的行内或并排差异按 24 行分块，按折行后的实际高度测量。

浏览器回归：打开 `/tests/features/git/git-workspace-browser.html`；使用 **Run Git workspace checks**
检查共享页面交互，**Wide / Narrow** 检查容器布局。`?compact` 对应 Workspace，
`?zh&dark&compact` 对应中文深色。添加 `auto` 自动执行检查，`reduced-motion` 测试减少动态效果。
该页面使用内存 API fixture，包含未合并分支、远程跟踪分支、合并提交和重命名，不操作真实仓库。
自动检查还覆盖 1,000 个文件、分支及提交的滚动、过滤、分页和隐藏行释放。

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/git/*.test.ts agent-ui/tests/features/git/*.test.tsx agent-ui/tests/features/file-browser/*.test.ts agent-ui/tests/features/file-browser/*.test.tsx agent-ui/tests/features/agent-message/session-git-indicator.test.tsx
```

### 会话详情

2026-12-15 · [会话详情](../agent-ui/src/features/agent-message/components/session-details.tsx)
顶栏和手机「更多」菜单使用 Lucide `LayoutList` 图标。空白页和未发送的草稿都隐藏入口。首次发送后立即可用。
仅在工作区关闭且聊天可用宽度达到 72.5rem 时，右上角自动展开 17.5rem 宽的卡片。
草稿和绑定后的会话共用 `conversationKey`，收到 ID 时保留当前开合状态和已加载的 Git 摘要。
按会话记住本次页面内的收起偏好。常驻卡片展开时，消息列在侧栏右边缘与卡片左边缘之间居中。
正文、跟随按钮和输入框共用中线。系统滚动条占宽时，正文滚动容器两边预留相同空间。

```text
空白页 -> 首次发送 +-> 宽屏聊天 -> 自动展开 --+
                   +-> 窄屏手机 -> 手动打开 --+-> 收到会话 ID -> 保留开合状态

[侧栏] <-- A --> [正文 / 跟随按钮 / 输入框] <-- A --> [常驻摘要]

[会话标题] [更多]              [详情] [聊天 | 终端] [工作区]
                              +------------------------------+
       消息和输入框           | [电脑] priva-harness  [品牌] |
            |                 +------------------------------+
            |                 | 运行回归测试          2/4 [v] |
            |                 | 后台任务         1 个运行中 > |
            |                 +------------------------------+
            |                 | main -> origin/main      ↑ 2 |
            |                 | 未提交变更 5 个文件 +128 −32 > |
                              +------------------------------+
侧栏                          | 电脑                只读  -> | -> Workspace / 电脑
o [动态串流] 设计零件          | +--------------------------+ |
                              | |     16:9 live canvas     | |
                              | +--------------------------+ |
                              +------------------------------+
                              | Mousepad      只读  ->  [x] | -> [x] 安全关闭，停留在会话
                              | +--------------------------+ |
                              | |     16:10 live canvas    | | -> Workspace / 应用 / 只读 -> 接管
                              | +--------------------------+ |
                              +------------------------------+
窄桌面 / 终端 / 已打开工作区 -> 详情 -> Popover
手机 / 极窄顶栏              -> 更多 -> 会话详情 -> 底部 Sheet
```

- 常驻卡片和 Popover 使用主题的 `shadow-md` 浅阴影。项目名和行标题用半粗体，
  说明和统计用较小的常规字。首行左侧是电脑图标和项目名，右侧只显示 Harness 品牌图标。
  悬停或聚焦可查看完整路径和运行环境名称。模型名仅保留在输入框的模型选择器中。
- 切换两个已展开的会话时保留卡片，避免重播入场动效。任务清单的展开状态属于当前会话。
  同目录切换时原位刷新 Git 数据，换目录时立即移除旧数据，并为分支和变更各预留一行。
- 在 Git 分组下方按需显示[只读串流预览](../agent-ui/src/features/desktop-app/preview.tsx)，电脑在上，应用在下，各一张。常驻卡片、Popover 和手机底部 Sheet 使用相同内容。点击预览进入相应标签，只有 Workspace 可以操作电脑、接管应用、交还和保存。
- 应用预览标题行右侧的「×」是独立的关闭按钮，支持键盘和触屏。点击直接尝试正常退出，无需接管，也不跳转到工作区。等待时禁用重复点击。若有未写回的更改或保存弹窗，保留预览并提示用户进入工作区处理。摘要不提供放弃更改的操作，电脑预览没有关闭按钮。
- [侧栏会话](../agent-ui/src/features/sidebar/content/project-session-item.tsx)在标题前显示一个动态彩色 [ApplicationControlIcon](../agent-ui/src/features/desktop-app/application-control-icon.tsx)，保留运行状态点和任务数。任一串流存在就保留图标，减少动态效果时用静态图标。应用标签、空窗口、摘要与历史工具行用静态版本，当前技能和工具调用沿用[工具图标规则](#agent-工具图标)。
- 可见的摘要或 Workspace 有人在看就保持连接。最后一个观看窗口离开 10 分钟后，电脑移除预览并保留系统桌面，单应用尝试安全退出。未写回文件或保存对话框阻止退出时保留恢复入口。详见[串流服务](architecture/native-application-streaming.md)。
- 点击项目整行定位到当前工作目录，后台任务打开本会话列表，变更行打开工作区的 Git 变更列表。
  工作区保留文件标签。切换会话、切换布局或打开工作区入口时关闭临时弹层。
- 常驻卡片从右上方淡入并轻微放大，展开 180ms，收起 125ms。正文与输入框同步平移。
  收起期间禁用卡片交互，允许再次点击顶栏反向展开。键盘切换常驻卡片时立即生效。
- 常驻时在卡内展开任务清单，收起后恢复原任务浮钮。任务和 Git 分组随数据淡入淡出，
  其余行平移让位。用 `ActionSwapText` 切换标题，`StableText` 和 `TextCascade` 滚动变化的
  数值，保留正负号、单位和未变化的数字。系统启用减少动态效果时直接更新。
  状态错误可重试，部分统计用星号说明。
- 文件数和增删行数覆盖整个工作树。统计口径和刷新时机见
  [Git 状态](architecture/project-git-status.md#会话详情的工作树摘要)，
  设计依据见 [T3 Code 对照](research/t3code-session-details.md)。
- 从仓库根目录运行以下回归测试。开发服务器的
  `/tests/features/project-directory/project-directory-browser.html?zh` 中点击
  **Run project directory checks**，分别在宽屏、窄屏和减少动态效果下验证首次发送、会话绑定、
  消息列两侧等距、快速开合、会话切换、品牌图标、后台任务插入、项目目录、分支、文件数和增删行数。

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/git/*.test.ts agent-ui/tests/features/git/*.test.tsx agent-ui/tests/features/file-browser/*.test.ts agent-ui/tests/features/file-browser/*.test.tsx agent-ui/tests/features/agent-message/session-git-indicator.test.tsx agent-ui/tests/features/agent-message/session-view-context.test.tsx agent-ui/tests/features/agent-message/session-view.test.ts agent-ui/tests/features/agent-message/task-plan.test.ts agent-ui/tests/features/workspace/*.test.tsx
```

## Layout approval

以下两条布局要求从 `AGENTS.md` 原样迁入，继续生效。

- Before implementing any frontend layout, present an ASCII wireframe to the
  user and obtain explicit approval. Do not begin layout implementation until
  the proposed layout has been confirmed.
- The ASCII wireframe must show the relevant page regions, content hierarchy,
  navigation, primary actions, and important states. Include separate desktop
  and mobile views when their layouts differ materially.

提案、系统/组件架构、用户/数据流的 ASCII 图示，设计不明确时的确认，以及已确认
方案发生实质变化时的再次确认，统一遵循
[AGENTS.md 的 Design Communication and Approval](../AGENTS.md#design-communication-and-approval)。
这些通用要求仍适用于整个仓库。

## Current baseline

### 已配置的视觉基线

| 维度 | 当前配置 / 实现 | 依据 |
| --- | --- | --- |
| 技术栈 | React 19、TypeScript、Vite 8、Tailwind CSS 4 | [package.json](../agent-ui/package.json) |
| 基础组件风格 | shadcn/ui `base-vega`；通用组件以 Base UI 为主，Switch 使用 BeUI + Motion | [components.json](../agent-ui/components.json)、[Button](../agent-ui/src/components/ui/button.tsx)、[Switch](../agent-ui/src/components/motion/switch.tsx) |
| 颜色 | `neutral`，CSS variables；菜单 `menuColor: default`、`menuAccent: subtle` | [components.json](../agent-ui/components.json) |
| 主题 | 浅色 / 深色语义 token；`next-themes` 管理主题 | [index.css](../agent-ui/src/index.css)、[main.tsx](../agent-ui/src/main.tsx) |
| 字体 | `font-sans` 为 Inter Variable，`font-code` 为 JetBrains Mono Variable；仍有代码组件使用 `font-mono` | [index.css](../agent-ui/src/index.css)、[AgentCode](../agent-ui/src/components/agents/agent-code.tsx) |
| 字号与圆角 | 已定义 `text-ui: 0.9375rem`、`text-code: 12.25px`；`--radius: 0.625rem` 派生多级圆角 | [index.css](../agent-ui/src/index.css) |
| 基础图标 | Lucide；侧栏用 AnimateIcons 的 Lucide 动画图标；模型品牌和文件类型另有专用资源 | [sidebar-data.tsx](../agent-ui/src/features/sidebar/sidebar-data.tsx)、[ProviderIcon](../agent-ui/src/features/model-settings/provider-icon.tsx) |
| 动效与交互表面 | CSS transition、WAAPI 一次性补间（`motion-effects`）、Animate UI、Motion；共享曲线、弹窗动效、focus ring；GSAP 未安装 | [ease.ts](../agent-ui/src/lib/ease.ts)、[popup-motion.ts](../agent-ui/src/lib/popup-motion.ts)、[surfaces.tsx](../agent-ui/src/lib/surfaces.tsx) |

`base-vega` 是生成配置，不代表每个历史组件仍与上游模板完全一致。多数组件已经
经过本地修改，应以本地源码为准。上游目前提供 Base UI 组件版本，并将 Vega
描述为经典 shadcn/ui 风格，继续使用当前基线有现成支持。
参见 [shadcn 风格说明](https://ui.shadcn.com/docs/changelog/2025-12-shadcn-create)。

### 来源库的实际职责

这里区分视觉组件源码、交互原语、动画工具和内容渲染器。配置一个 registry
不等于安装了整套组件库，目录存在也不代表其中每个导出都被页面使用。

| 来源 | 当前落地入口 | 实际用途与风格 |
| --- | --- | --- |
| shadcn/ui + Base UI | [components/ui](../agent-ui/src/components/ui) | 通用按钮、表单、弹层、导航等；Neutral + Vega 风格，使用项目主题 token。`file-upload` 等外部来源也放在此目录，不能仅按目录判断上游。 |
| Animate UI | [components/animate-ui](../agent-ui/src/components/animate-ui) | 附件菜单使用 Base UI Menu + Motion 滑动高亮；主题按钮使用另一份按钮 variants 和 View Transition。布尔开关已改到 BeUI。 |
| assistant-ui 命名空间下的本地组件 | [tabs.tsx](../agent-ui/src/components/assistant-ui/tabs.tsx)、[file.tsx](../agent-ui/src/components/assistant-ui/file.tsx) | Tabs 已采用 Base UI + Motion，有 default / line / ghost / pills / outline；File 提供上传队列文件卡片。没有直接依赖 `@assistant-ui/react` 运行时。 |
| BE UI | [switch.tsx](../agent-ui/src/components/motion/switch.tsx)、[expandable-tabs.tsx](../agent-ui/src/components/motion/expandable-tabs.tsx) | Switch 是全部布尔开关；工作区胶囊 Tabs 收起为图标、选中后展开文字，交互由本地代码 + Motion 实现。 |
| ReUI + Headless Tree + TanStack Virtual | [tree.tsx](../agent-ui/src/components/reui/tree.tsx) | 文件树外观；Headless Tree 提供树状态与交互，TanStack Virtual 计算可见行窗口，业务层叠加选中高亮、行淡入、钉住的祖先文件夹和溢出文字滚动；文件浏览器与 Skill 资源树共享业务树组件。 |
| Dice UI + shadcnblocks | [file-upload.tsx](../agent-ui/src/components/ui/file-upload.tsx)、[file-upload-dropzone-1.tsx](../agent-ui/src/components/file-upload-dropzone-1.tsx) | Skill 压缩包上传；Dice UI 的 Base UI 适配实现 + shadcnblocks 上传布局 + Motion。来源有源码注释和[迁移记录](architecture/skills-mcp-migration.md)支持。 |
| AI Elements + Streamdown | [ai-elements/message.tsx](../agent-ui/src/components/ai-elements/message.tsx) | 消息容器、操作区、流式 Markdown、代码/数学/Mermaid；复用本地 Button、Tooltip，另有内容样式。 |
| Kibo UI 命名空间下的本地组件 | [status/index.tsx](../agent-ui/src/components/kibo-ui/status/index.tsx) | 会话状态点，已改为 `status-idle/running/warm` token 和 CSS ping。 |
| 本地领域组件 | [agents](../agent-ui/src/components/agents)、[elements](../agent-ui/src/components/elements)、[motion](../agent-ui/src/components/motion)、[heatmap](../agent-ui/src/components/heatmap)、[interior](../agent-ui/src/components/interior) | 工具结果、Diff、任务计划、状态交换、热力图、Lightbox；没有明确来源证据的组件按本地实现记录，不推断上游。 |
| 专业运行时库 | Recharts、Shiki、EmbedPDF、@silurus/ooxml、@medv/finder | 分别负责图表、代码和文件内容；部分自带工具栏/视觉，见下表。 |

[components.json](../agent-ui/components.json) 配置了 9 个扩展 registry：
`@loading-ui`、`@heatmap`、`@reui`、`@assistant-ui`、`@animate-ui`、`@ai-elements`、
`@beui`、`@diceui`、`@shadcnblocks`。上表能找到对应的本地使用或来源记录。Kibo 命名空间存在于源码中，
但不在当前 registry 配置中。`radix-ui` 仍被 Animate UI Tabs 使用；其他通用组件
仍以 Base UI 为主，不能因为某个 registry 同时支持多个原语就将它们全记为实际使用。

## Component catalog

以下表格中的路径是当前可查找的入口；同一行的不同实现并不表示可以随意互换。
基础 `ui/` 目录共有 40 个 `.tsx` 文件，其中没有业务调用的导出另列于表后。

### 操作、选择与表单

| 组件类型 | 当前入口 / 来源 | 当前样式和反馈 | 代表场景 |
| --- | --- | --- | --- |
| Button / Icon button | [ui/button](../agent-ui/src/components/ui/button.tsx)，shadcn 风格 + Base UI | 6 种 variant；default 高 36px、sm 32px、xs 24px；颜色过渡、按压缩放 | 设置、资源页、工具栏、工作区按钮 |
| 特殊动作按钮 | [motion/action-swap](../agent-ui/src/components/motion/action-swap.tsx)、[action-swap-roll](../agent-ui/src/components/motion/action-swap-roll.tsx)，本地 Motion | 图标/文案交换；另有 `surfaces.tsx` 的圆形 ghost/ink 样式 | 发送/停止、工作状态、复制按钮 |
| Toggle | [ui/toggle](../agent-ui/src/components/ui/toggle.tsx)，Base UI Toggle | 两态按压按钮；default / outline，选中态 `bg-muted` | 当前仅 `toggleVariants` 被 ToggleGroup 复用，没有独立 `<Toggle>` 业务实例 |
| ToggleGroup | [ui/toggle-group](../agent-ui/src/components/ui/toggle-group.tsx)，Base UI ToggleGroup + Toggle | `outline`、`sm` 的分段按钮 | 图片工具的展示模式与原图选择 |
| Switch | [motion/switch](../agent-ui/src/components/motion/switch.tsx)，BeUI + Motion | 默认 48 × 28px / 滑块 20px；`sm` 34 × 20 / 14px，对齐图标按钮和 text-sm；按下缩放，spring `stiffness: 800 / damping: 80 / mass: 4` | 输入建议、Skill / MCP 启停、MCP 工具布尔参数 |
| 主题 / 语言 / 工作区切换 | [ThemeToggle](../agent-ui/src/features/sidebar/footer/theme-toggle.tsx)、[LanguageToggle](../agent-ui/src/features/sidebar/footer/language-toggle.tsx)、[WorkspaceToggle](../agent-ui/src/features/workspace/workspace-toggle.tsx) | 分别是 Animate UI 主题切换（View Transition）+ 共享 Button variants、shadcn Button + `playMotion`、Button + Motion；名称带 toggle，但并未使用通用 Toggle 或 Switch | 全局模式与面板开关 |
| Input / Textarea | [ui/input](../agent-ui/src/components/ui/input.tsx)、[ui/textarea](../agent-ui/src/components/ui/textarea.tsx) | Input 基于 Base UI，Textarea 是本地样式的原生 textarea；共享 input / ring / destructive token | 搜索、名称、配置文本 |
| Field / Label | [ui/field](../agent-ui/src/components/ui/field.tsx)、[ui/label](../agent-ui/src/components/ui/label.tsx) | 本地 shadcn 风格的标签、说明、错误与分组结构 | 设置和表单；资源表单还存在本地 FormField 组合 |
| InputGroup / ButtonGroup | [ui/input-group](../agent-ui/src/components/ui/input-group.tsx)、[ui/button-group](../agent-ui/src/components/ui/button-group.tsx) | 组合输入、前后缀、附属动作、按钮组，共享基础组件 | 聊天输入框、表格预览搜索；消息动作内组合按钮组 |
| Select | [ui/select](../agent-ui/src/components/ui/select.tsx)，Base UI Select | 有边框触发器，选项弹层复用 `popupMotion` | 设置选项、用量筛选 |
| Combobox | [ui/combobox](../agent-ui/src/components/ui/combobox.tsx)，Base UI Combobox | 可搜索选项、选中标记 / chips，复用输入组件和弹层动效 | 模型选择、会话标签筛选、Skill / MCP 资源表单 |
| Tags input / 标签选择 | [session-tag-popover](../agent-ui/src/features/sidebar/content/session-tag-popover.tsx)、[session-tag-chip](../agent-ui/src/features/sidebar/content/session-tag-chip.tsx)、[mcp-tool-string-list](../agent-ui/src/features/resources/mcp-tool-string-list.tsx)，本地组合 | Popover / InputGroup + input + 标签 chip；Enter 添加、逐项删除 | 会话标签、MCP 字符串列表 |
| Schema 表单 | [mcp-tool-form](../agent-ui/src/features/resources/mcp-tool-form.tsx)，RJSF + AJV | Schema 解析与校验交给依赖，模板复用本地基础控件 | MCP 工具测试参数 |
| FileUpload / Dropzone | [ui/file-upload](../agent-ui/src/components/ui/file-upload.tsx)、[FileUploadDropzone1](../agent-ui/src/components/file-upload-dropzone-1.tsx) | Dice UI / shadcnblocks 来源；虚线投放区、文件列表、校验反馈 | Skill 上传；聊天和文件浏览器另用隐藏的原生 file input 接入上传逻辑 |

Toggle 用于保持按压状态的工具按钮，Switch 表达布尔开关；切换内容面板时使用
Tabs，文件的源码 / 预览 / 批注模式使用上述 BeUI Tabs。不要只根据组件名字包含“toggle”
就把这些交互当作同一种组件。语义可参照
[shadcn Toggle](https://ui.shadcn.com/docs/components/base/toggle) 和
[Switch](https://ui.shadcn.com/docs/components/base/switch)。

### 提示、弹层与反馈

| 组件类型 | 当前入口 / 来源 | 当前样式和反馈 | 代表场景 |
| --- | --- | --- | --- |
| Tooltip | [ui/tooltip](../agent-ui/src/components/ui/tooltip.tsx)，Base UI Tooltip | 首次悬浮等待 1000ms，连续切换立即显示；全部离开 400ms 后重置。125ms 进入 / 75ms 退出，连续切换跳过进入动效 | 聊天工具栏、文件工具栏、侧栏动作、上下文用量 |
| TooltipHint | 同一 [ui/tooltip](../agent-ui/src/components/ui/tooltip.tsx) 中的组合入口 | 替代浏览器原生 `title`，复用全局延迟组，不添加布局包裹元素，保留多行提示 | 图标按钮、路径、错误、状态、截断文字 |
| 富内容提示 | [composer-slash-chip](../agent-ui/src/features/agent-message/components/composer-slash-chip.tsx)，Base UI Tooltip | 沿用 popover token 的卡片样式，与其他提示共享计时 | Slash command chip 预览；旧 HoverCard 入口当前无业务调用 |
| Popover | [ui/popover](../agent-ui/src/components/ui/popover.tsx)，Base UI Popover | 浮层表单 / 信息面板，160ms 进入 / 100ms 退出 | 标签、上下文占用、任务计划、上传队列 |
| DropdownMenu | [ui/dropdown-menu](../agent-ui/src/components/ui/dropdown-menu.tsx)，Base UI Menu | `ring-1`、共享 CSS 弹层动画、行间滑动高亮（`useMenuGlide`）；`DropdownMenuContent` 透出 Positioner 的 `anchor`，一个菜单可挂多个 Trigger | 模型、会话、账户、路径、Harness 菜单 |
| 附件 Menu | [animate-ui/components/base/menu](../agent-ui/src/components/animate-ui/components/base/menu.tsx)，Base UI Menu + Animate UI | `border`、200ms 弹层、Motion 滑动高亮；与通用 DropdownMenu 的分组字号等不同 | 聊天附件菜单 |
| ContextMenu | [ui/context-menu](../agent-ui/src/components/ui/context-menu.tsx)，Base UI ContextMenu | shadcn 风格的右键菜单；行内文件菜单为 12px | 文件树节点、助手行内文件引用 |
| Slash / 选区动作菜单 | [composer-slash-menu](../agent-ui/src/features/agent-message/components/composer-slash-menu.tsx)、[composer-mention-menu](../agent-ui/src/features/agent-message/components/composer-mention-menu.tsx)、[message-selection-actions](../agent-ui/src/features/agent-message/components/message-selection-actions.tsx)，本地 Portal + Motion | Slash 与 `@` 文件共用同一建议菜单，列表最多显示 5 行选项，其余滚动；选区复用 Beautiful UI 胶囊外观与工具条键盘操作 | 输入 `/`、输入 `@`、在对话中引用 assistant / user 选区 |
| Composer 编辑内容 | [composer-editor](../agent-ui/src/features/agent-message/components/composer-editor.tsx)、[message-selection-quote](../agent-ui/src/features/agent-message/components/message-selection-quote.tsx)，ProseMirror + React Portal | 文本、换行、可删除的行内引用；撤销 / 重做、纯文本协议剪贴板 | composer 草稿与消息里的只读引用 |
| Dialog / AlertDialog | [ui/dialog](../agent-ui/src/components/ui/dialog.tsx)、[ui/alert-dialog](../agent-ui/src/components/ui/alert-dialog.tsx)，Base UI | 居中模态框 + `bg-scrim` 遮罩 + `shadow-modal`；200ms 进入 / 150ms 退出 | 设置、资源表单、重命名、删除确认 |
| Sheet | [ui/sheet](../agent-ui/src/components/ui/sheet.tsx)，Base UI Dialog | 边缘滑入；共享 `sheetMotion`，380ms 进入 / 220ms 退出 | 移动端侧栏、资源详情抽屉 |
| Badge / Status | [ui/badge](../agent-ui/src/components/ui/badge.tsx)、[kibo-ui/status](../agent-ui/src/components/kibo-ui/status/index.tsx)、[workflow-status](../agent-ui/src/features/agent-message/components/workflow-status.tsx) | 标签 pill、状态圆点、带图标状态组合；Kibo 状态点使用语义 token | 会话状态、资源类型、工作流状态 |
| Progress | [ui/progress](../agent-ui/src/components/ui/progress.tsx)，Base UI；[AgentPlan](../agent-ui/src/components/elements/agent-plan.tsx) 另有自绘条 | 通用进度轨道和计划中的细线进度条并存 | Profile 用量、Agent 任务进度 |
| Spinner / Skeleton / Shimmer | [ui/spinner](../agent-ui/src/components/ui/spinner.tsx)、[ui/skeleton](../agent-ui/src/components/ui/skeleton.tsx)、[ShimmerLabel](../agent-ui/src/lib/surfaces.tsx) | Lucide 旋转、占位 pulse、`tw-shimmer`；业务中也直接使用 Loader 图标 | 等待请求、文件加载、工具执行 |
| Empty / Error | [ui/empty](../agent-ui/src/components/ui/empty.tsx)、[resource-shared](../agent-ui/src/features/resources/resource-shared.tsx) 等本地组合 | 空状态图标和说明；错误使用 `role="alert"`、destructive 文本与重试按钮 | 空对话、空工作簿、资源失败 |

Tooltip 应用于悬浮/键盘聚焦时的说明提示，包括不含操作的富内容说明；交互面板使用 Popover。
应用根部只保留一个 TooltipProvider，业务组件不再创建独立延迟组或覆盖打开延迟。
键盘聚焦立即展示，Escape 可关闭。新增提示使用 TooltipHint 或 Tooltip 组合，
不再使用 HTML `title`；iframe 的无障碍标题、组件的正文标题不属于悬浮提示。

```text
App TooltipProvider -> 首次悬浮 1s -> 连续切换 0ms
                    -> 全部离开 400ms -> 重置
                    -> 键盘聚焦 -> 立即显示
```

本地封装的实际默认值以源码为准，不能直接套用上游示例的默认值。
参见 [shadcn Tooltip](https://ui.shadcn.com/docs/components/base/tooltip)。

### 导航、结构与数据展示

| 组件类型 | 当前入口 / 来源 | 当前样式和反馈 | 代表场景 |
| --- | --- | --- | --- |
| Tabs | [assistant-ui/tabs](../agent-ui/src/components/assistant-ui/tabs.tsx)，Base UI + Motion | default / line / ghost / pills / outline 共享选中/悬浮滑块；`text` 变体列表无底色、无悬浮滑块，仅选中项带浅色滑块；属于本地通用封装 | 侧栏模式、工作流详情、用量面板与热力图模式切换 |
| 资源 Tabs | [animate-ui/components/radix/tabs](../agent-ui/src/components/animate-ui/components/radix/tabs.tsx)，Radix + Motion | 24px 标签栏、共享底色和滑块；键盘及减少动态效果时立即切换 | Skill 文件预览、MCP 工具 / 提示词 / 资源 / 配置 |
| 文件预览 Tabs | [motion/tabs](../agent-ui/src/components/motion/tabs.tsx)，BeUI + Motion | 文件标签使用 underline，轨道与选中下划线均为 2px。模式使用 28px segment，工作表使用 underline。支持键盘导航、禁用提示与减少动态效果 | 文件浏览器 / Agent Workspace 的文件、源码、预览、批注模式及 XLSX / CSV 工作表切换 |
| ExpandableTabs | [motion/expandable-tabs](../agent-ui/src/components/motion/expandable-tabs.tsx)，BE UI 衍生 | 胶囊图标展开标签；固定 26px 外框 / 18px 内容圆角、本地 tab 语义和动画 | Workspace 模块切换 |
| Sidebar | [ui/sidebar](../agent-ui/src/components/ui/sidebar.tsx)，shadcn 衍生组合 | `sidebar-*` token；Base UI Sheet 处理移动端，拖动指示线用 CSS transition，Motion 处理行高亮 | 主侧栏、工作区侧栏 |
| Breadcrumb | [ui/breadcrumb](../agent-ui/src/components/ui/breadcrumb.tsx) | shadcn 风格路径层级，Lucide 分隔图标 | 顶栏、设置导航、文件路径 |
| Collapsible / Disclosure | [ui/collapsible](../agent-ui/src/components/ui/collapsible.tsx)，Base UI；[AgentDisclosure](../agent-ui/src/components/agents/agent-disclosure.tsx)，本地 CSS | 普通折叠与对话内容向下展开分别实现；`collapsePanel` 是可复用样式 | 项目/文件夹、工作流、工具结果 |
| Resizable | [ui/resizable](../agent-ui/src/components/ui/resizable.tsx)，`react-resizable-panels` | 本地分隔手柄、伸缩面板 | 文件浏览器、资源列表/详情分栏 |
| Tree | [reui/tree](../agent-ui/src/components/reui/tree.tsx) + [file-browser-tree](../agent-ui/src/features/file-browser/components/file-browser-tree.tsx) | Headless Tree 的树模型 + ReUI 外观 + Motion 高亮 / 文字溢出反馈 | 文件浏览器；[SkillResourceTree](../agent-ui/src/features/resources/skill-resource-tree.tsx) 也复用 FileBrowserTree，使用 compact 变体 |
| Card / Item / Separator | [ui/card](../agent-ui/src/components/ui/card.tsx)、[ui/item](../agent-ui/src/components/ui/item.tsx)、[ui/separator](../agent-ui/src/components/ui/separator.tsx) | token 化卡片、列表项、分隔线；Separator 用 Base UI | 工具结果、模型列表、Profile、用量概览卡片 |
| DateRangePicker | [motion/date-range-picker](../agent-ui/src/components/motion/date-range-picker.tsx)，BeUI + Motion + Intl | 日期区间弹层，支持 min / max、月份年份跳转、键盘导航及减少动态效果；本地接入中英文翻译和 inset 焦点环 | 用量概览区间起止 |
| TextCascade | [motion/text-cascade](../agent-ui/src/components/motion/text-cascade.tsx)，BeUI + 现有 ActionSwapText | 逐字错开滚动切换，保留完整可访问文本；减少动态效果时直接更新 | 会话模型菜单右侧的思考强度与 200K / 1M 数值 |
| Avatar | [ui/avatar](../agent-ui/src/components/ui/avatar.tsx)，Base UI Avatar | 圆形头像及 fallback | 用户菜单、Profile |
| Chart | [ui/chart](../agent-ui/src/components/ui/chart.tsx) + Recharts | `chart-*` token 与本地图表 Tooltip；用量页堆叠柱读取 `usage-series-1…6` token；这里的 Tooltip 是图表数据提示 | 用量页模型活动、Profile 模型用量 |
| CalendarHeatmap | [heatmap/calendar-heatmap](../agent-ui/src/components/heatmap/calendar-heatmap.tsx)，`@heatmap` registry（SVG + date-fns）+ 本地 `ring-inset` / `monthLabelPosition` / `splitYears` | 网格热力图；基础默认读 chart token，用量页读取共享 `heatmap` token，Profile 调用点仍传固定蓝色 | 用量页 Token 活动、Profile Token 日历 |
| Table / 数据网格 | [spreadsheet-renderer](../agent-ui/src/features/files/preview/renderers/spreadsheet-renderer.tsx)，XLSX / CSV 共用 @silurus/ooxml | 工作簿 / CSV 解析、按视口渲染、选区与公式栏 | 表格文件预览；尚无通用 `ui/table` 或 DataTable 入口 |
| ScrollArea / 消息滚动 | [agents/code-block](../agent-ui/src/components/agents/code-block.tsx) 直接使用 Base UI ScrollArea；[ui/message-scroller](../agent-ui/src/components/ui/message-scroller.tsx) 包装 `@shadcn/react/message-scroller` | 代码滚动区与聊天跟随滚动；其余区域多用原生 overflow | 代码块、聊天历史 |
| Preview Rail | [motion/preview-rail](../agent-ui/src/components/motion/preview-rail.tsx)，BeUI + Motion | 左侧刻度和当前项高亮，消息悬停显示摘要，PDF 点击打开页面预览。减少动态效果时无位移动画 | 消息区的用户气泡索引、PDF 页面索引 |
| Direction | [ui/direction](../agent-ui/src/components/ui/direction.tsx)，Base UI DirectionProvider | 无独立视觉，仅方向上下文 | FileUpload 的内部依赖 |

### Agent 内容与文件预览

| 组件类型 | 当前入口 / 来源 | 当前样式 / 边界 |
| --- | --- | --- |
| 会话终端镜像 | [session-terminal-view](../agent-ui/src/features/agent-message/components/session-terminal-view.tsx)，xterm.js（`@xterm/xterm`、`addon-fit`、`addon-webgl`） | 托管在 runner tmux 中的 harness TUI；容器使用 `bg-background` + `border-border` 圆角，配色对齐 neutral token，字体取 `--font-code`；覆盖层与状态条为本地实现 |
| Message / Markdown | [ai-elements/message](../agent-ui/src/components/ai-elements/message.tsx)，AI Elements + Streamdown | 用户气泡与助手正文；内容渲染插件处理代码、数学、Mermaid，操作复用本地 Button/Tooltip |
| 工具图标 | [ToolIcon](../agent-ui/src/features/agent-message/components/tool-icon.tsx) | 工具行和滚轮共用同一映射，仅本轮末尾工具可播放，历史静止。 |
| 附件卡 / 文件卡 / 消息标记 | [ui/attachment](../agent-ui/src/components/ui/attachment.tsx)、[assistant-ui/file](../agent-ui/src/components/assistant-ui/file.tsx)、[ui/marker](../agent-ui/src/components/ui/marker.tsx) | 分别服务 composer 附件、上传队列、消息/压缩标记；尺寸、圆角与状态表现有不同变体 |
| ToolResult / FileRead / FileDiff / CodeBlock | [components/agents](../agent-ui/src/components/agents) | 本地领域封装 + Shiki + Motion/CSS；工具背景、状态图标、代码和 Diff 配色。CodeBlock 类型标题栏上下内边距各为 `4rem / 9`（约 7.11px），比原值减少 1/3 |
| Plan / Workflow | [elements/agent-plan](../agent-ui/src/components/elements/agent-plan.tsx)、[workflow-overview](../agent-ui/src/features/agent-message/components/workflow-overview.tsx)、[workflow-pipeline](../agent-ui/src/features/agent-message/components/workflow-pipeline.tsx) | 本地步骤/进度，组合 Card、Badge、Button 和 Disclosure |
| Image / Lightbox | [image-renderer](../agent-ui/src/features/files/preview/renderers/image-renderer.tsx)、[interior/lightbox](../agent-ui/src/components/interior/lightbox.tsx) | 图片预览；Lightbox 为本地 Motion 手势/缩放和覆盖层实现 |
| 视频文件 | [video-renderer](../agent-ui/src/features/files/preview/renderers/video-renderer.tsx)，HTMLVideoElement + Base UI Slider + 本地 Button | 按需分段读取，支持播放、定位、音量、全屏及错误下载 |
| PDF | [pdf-renderer](../agent-ui/src/features/files/preview/renderers/pdf-renderer.tsx)、[pdf-selection-actions](../agent-ui/src/features/files/preview/renderers/pdf-selection-actions.tsx)，EmbedPDF | 阅读工具栏、查找、Preview Rail、虚拟缩略图、跨页文字批注和聊天引用定位 |
| DOCX / PPTX | [document-renderer](../agent-ui/src/features/files/preview/renderers/document-renderer.tsx)、[presentation-renderer](../agent-ui/src/features/files/preview/renderers/presentation-renderer.tsx) | @silurus/ooxml 渲染文档内容，应用外框使用项目 token |
| 预览批注 | [AnnotationBar、AnnotationPin](../agent-ui/src/features/annotations/annotation-bar.tsx)、[SelectionActionsPopover](../agent-ui/src/components/primitives/selection-actions-popover.tsx) | 视频、文本、HTML、Office 和 CSV 共用评论胶囊、编号、列表和底栏 |
| HTML 元素批注 | [html-assist](../agent-ui/src/features/files/html-assist/)，原生 DOM + `@medv/finder@4.0.2` | iframe 内拾取元素，父页面显示选框和批注 |
| HTML / JSX 生成内容 | [html-renderer](../agent-ui/src/features/files/preview/renderers/html-renderer.tsx)、[visualize-sandbox](../agent-ui/src/features/agent-message/visualize-sandbox) | iframe 中的内容；JSX 沙箱另有 Button、Badge、Card、Progress、Separator 简化实现，传入主题颜色但不共享主应用全部字号、圆角与交互 |
| 可视化回答 | [A2UI catalog](../agent-ui/src/features/agent-message/a2ui/catalog.tsx)、[MarkdownA2ui](../agent-ui/src/features/agent-message/markdown-a2ui.tsx) | Skill 教模型嵌入 Markdown；完整 source 经普通 HTTP 编译为官方 A2UI 消息，使用 shadcn 卡片、表单和 Recharts；所有看板与正文同宽；按钮动作作为下一轮用户消息 |

消息共用的 `MessageResponse` 通过 `createMathPlugin({ singleDollarTextMath: true })`
启用单美元符号行内公式（如 `$E = mc^2$`），同时保留 `$$...$$` 行内及独立公式。
历史消息和流式输出使用同一数学插件；正文中的字面美元符号可写为 `\$`，代码中的
美元符号保持原文。

CodeBlock 标题栏在复制按钮左侧提供自动换行按钮，默认关闭，各代码块独立切换，
流式追加和消息完成时保留选择。MessageResponse 一旦使用流式渲染器，完成时仍保留
同一渲染器，通过 `isAnimating` 结束流式状态，避免重建代码块；初始静态内容继续
使用静态渲染器。开启后长行和连续长字符串按可用宽度折行，行号仍对应原始
代码行，复制仍使用原始代码。按钮复用共享 Button 的按压反馈和 inset 焦点框，
开启使用折返箭头文本图标，关闭使用直线文本图标；通过 `aria-pressed` 表达状态，
并提供中英文启用 / 禁用提示。调用方需要控制状态时，
使用 `wrap` / `onWrapChange`。

消息中的 CodeBlock 沿用组件的内容内边距，默认首行距标题栏 18px，不再通过
`pt-0` 清除顶部留白。水平滚动条下移 8px，放在代码视口外的底部内边距中，
避免覆盖末行；垂直滚动条止于视口底部，转角跟随水平条下移。
Chat composer 上下留白缩小三分之一：单行上下内边距各为 14/3px（约 4.67px），
整体高度约 43.33px；多行与附件区域顶部内边距为 8px。多行底部按钮栏的 32px
控件区域上下各留 8/3px，栏高与正文底部占位共用同一尺寸（约 37.33px），
保留文字行高、按钮尺寸和原有过渡。

```text
类型标题                         状态 | 自动换行 | 复制
        18px 顶部留白
代码视口                         | 垂直滚动条
水平滚动条位于视口下方           + 转角
自动换行：关闭 -> 横向滚动；开启 -> 按代码区宽度折行
```

### 已有源码但未作为业务组件使用

- [Remote Computer](../agent-ui/src/components/icons/remote-computer-icon.tsx)（`remote computer`）是独立的彩色 Lucide `MonitorCloud` 图标。`RemoteComputerIcon` 为静态版，`AnimatedRemoteComputerIcon` 仅让云朵每 3 秒浮动一轮。两者默认 16px，支持 `size` 和 `className`，减少动态效果或处于 `inert` 区域时保持静止。未绑定技能、MCP 或产品页面。
- [ui/bubble.tsx](../agent-ui/src/components/ui/bubble.tsx)、[ui/message.tsx](../agent-ui/src/components/ui/message.tsx)：未发现生产源码调用。实际消息使用 `ai-elements/message.tsx`。
- [ai-elements/jsx-preview.tsx](../agent-ui/src/components/ai-elements/jsx-preview.tsx)：未发现调用；实际可视化内容使用 `visualize-sandbox`，不能将 `react-jsx-parser` 记为当前页面渲染路径。
- `Toggle` 组件没有独立业务实例，但 `toggleVariants` 正在被 ToggleGroup 使用，不能将整个文件当成未使用。
- 尚无独立通用入口的类型包括 Checkbox、RadioGroup、Slider、Accordion、Command、Toast、Table/DataTable。日期选择使用 [BeUI DateRangePicker](../agent-ui/src/components/motion/date-range-picker.tsx)（用量页区间）。菜单中的 CheckboxItem / RadioItem 不等于已经建立了通用表单组件；当前错误反馈主要是页面内提示。需要时先核对 shadcn 的 Base UI 实现及本地依赖，不预装整套组件。

## Recommendations

### 推荐基线：shadcn/ui base-vega + Base UI

建议继续使用当前 `base-vega + neutral + CSS variables + Lucide` 作为唯一的
通用视觉基线。理由是 Button、Switch、ToggleGroup、Tooltip、Dialog、Select 等
大多采用这套基础；Switch 已按用户选择统一到 BeUI 版本。选型成本
主要来自多个本地入口及业务覆盖样式。统一入口和
变体能直接减少重复选择，也能保留已有功能。

建议的复用关系如下。图中的分工是目标约定；当前例外路径仍以组件清单为准。

```text
Feature / Page
  |
  +--> components/ui              [通用组件，shadcn base-vega]
  |      +--> Base UI             [通用交互原语]
  |      +--> shared tokens       [颜色、字号、圆角、focus、弹层反馈]
  |
  +--> BeUI Switch                [已确定的布尔开关入口]
  |
  +--> 本地领域组件               [消息、树、上传、代码、预览]
         +--> 复用通用组件与 tokens
         +--> 专业运行时           [Headless Tree / Streamdown / ...]

动画补充
  +--> 已有 CSS / popup-motion
  +--> Animate UI 成品 / Motion 自定义交互
  +--> lib/motion-effects：一次性补间
  +--> GSAP：复杂 timeline / scroll 场景（当前未安装）
```

| 选择对象 | 建议 | 原因 / 使用边界 |
| --- | --- | --- |
| 通用组件 | 选择本地固定入口；Switch 使用已确定的 BeUI 版本，其他以 shadcn 风格 + Base UI 为主 | 已覆盖绝大多数常用类型；新增调用先查本表，缺失才查上游 |
| Animate UI | 作为满足既定样式与行为的动画补充 | 已有组件能满足需求时直接复用；同类型普通组件已有标准入口时，优先增强该入口，避免再引入第二份视觉实现。其 Base UI Menu 的上游明确以 shadcn 风格为基础，见[官方说明](https://animate-ui.com/docs/components/base/menu) |
| ReUI / Dice UI / shadcnblocks | 保留树、上传等已落地的专业用途 | 固定到具体组件类型，使用本地实现；Button、Switch、Tooltip 等继续走本表各自的固定入口 |
| assistant-ui / BE UI / Kibo 命名空间 | 保留已有能力，按组件类型收敛公共入口 | 这些实现多已本地化且共用 token；继续按“来自哪个网站”组织通用组件会增加查找成本 |
| Recharts / 文档查看器 / 代码渲染器 | 保留专业运行时，统一应用外框 | 图表、文件格式与文档内容需要专业能力；外层工具栏、加载、错误、提示可以复用项目组件 |

### 最值得先统一的差异

下面是源码能定位的差异与改造建议，尚未实施。涉及布局或交互方案的实质变化，
实施前仍按上面的布局审批与仓库设计沟通规则确认。

| 优先级 | 当前差异与证据 | 建议结果 |
| --- | --- | --- |
| 1 | `ui/dropdown-menu` 与 Animate UI Menu 在边框、分组字号、入场时长和高亮方式上不同 | 通用菜单固定 `ui/dropdown-menu`；将需要的滑动高亮整合为该组件的统一能力，再更新附件菜单调用方 |
| 1 | 普通 Tabs 位于 `assistant-ui/tabs`，工作区 ExpandableTabs 自行实现交互 | 将通用 Tabs 的现有实现归到 `ui/tabs` 并更新所有调用；工作区展开标签作为组合组件复用通用 Tabs 语义。现有 `ui/tabs` 文件尚不存在 |
| 1 | 业务里还有独立圆形按钮和各自的缩放值（Animate UI 的第二套按钮 variants 已于 2026-11-12 删除） | 集中圆形按钮的尺寸、focus 与按压反馈；特殊状态交换只负责内容动画，避免继续复制按钮外观 |
| 2 | [AgentPlan](../agent-ui/src/components/elements/agent-plan.tsx) 的完成色使用 emerald；[Profile heatmap](../agent-ui/src/features/profile/profile-token-heatmap.tsx) 传固定蓝色；ExpandableTabs 写固定圆角 | 将应共享的状态、图表色和容器圆角提升为有语义的 token，保留有明确用途的组件变体 |
| 2 | 工具代码使用 GitHub high-contrast Shiki 主题，文件源码高亮加载普通 GitHub 主题 | 先明确代码阅读区是否需要两种对比度，再统一主题、字号与等宽字体 token；见 [agent-shiki](../agent-ui/src/components/agents/agent-shiki.tsx)、[shiki-highlighter](../agent-ui/src/features/files/preview/shiki-highlighter.ts) |
| 2 | 文件卡有 Attachment、File 和 FileUploadItem，分别定义卡片间距和状态表现 | 按“选择文件 / 显示附件 / 上传进度”明确职责，复用共同视觉；不同语义不必强行合成一个大型组件 |
| 3 | HTML、文档内容、JSX 沙箱拥有独立渲染边界 | 应用工具栏、选区和提问使用共享组件；保留沙箱隔离和文档自身格式 |

### 新组件的查找顺序

建议以后按组件语义查表，并给同一类型保留一个默认入口。不要因为某个网站的
示例更吸引人就再加入一套基础视觉。以下流程不要求新增页面或安装工具。

```text
确认语义：动作 / 开关 / 选择 / 导航 / 提示 / 内容
  |
  v
查本文组件清单 -> 已有合适入口？ --yes--> 复用组件及其 variants
                        |
                        no
                        v
                  用已有组件组合能满足？ --yes--> 本地组合
                        |
                        no
                        v
                  查 shadcn Base UI 对应组件
                        |
                  仍有明确能力缺口？
                        |
                        v
                  选一个匹配的专业实现
                        |
                        v
                  对齐 tokens / focus / motion -> 更新本表与调用示例
```

Claude 的增量文本沿用 assistant.delta 和 session.snapshot；原生记录与实时投影在后端
去重，前端不解析终端屏幕。MessageDisplay 是按行 / 片段推送，非严格模型 token。
模型和 effort 选择在下一条消息发出前由原生 TUI 确认，问答镜像复用既有 question 卡片。

`/clear` 通过气泡 `session.rebound(nextSessionId)` 与终端 `rebound(sessionId)` 同步地址。
客户端清空旧历史投影、待答请求和游标；SessionViewProvider 对这次 ID 轮转保留当前视图，
SessionTerminalView 更新已知 ID 并保留现有 xterm / WebSocket。普通切换会话仍回到 Chat。

```text
/clear -> 新原生 ID -> 两条连接重绑定 -> 保留当前视图 -> 新消息进入新会话
                     + 清空旧气泡、游标与问答状态
```

组件清单应随新增、替换、删除同步更新，记录类型、实际入口、原语/来源、默认变体、
业务使用点和例外用途。新增基础实现时一起检查 light/dark、hover/focus/pressed、
disabled/error、键盘、窄屏和 reduced motion；布局修改仍先提供已确认的 ASCII 图。

维护时可以从仓库根目录运行这些只读检索，不需要重新遍历每个 UI 网站：

```sh
rg --files agent-ui/src/components
rg -n '@/components/(ui|animate-ui|assistant-ui|reui|ai-elements|kibo-ui|motion)' agent-ui/src/features agent-ui/src/app agent-ui/src/App.tsx
rg -n '@base-ui/react|motion/react|motion-effects' agent-ui/src
```

## Development and verification

### 草稿恢复

从仓库根目录运行。浏览器用例使用临时沙箱、模拟模型提供方和独立 Chrome 上下文。
可以通过 `CHROME_PATH` 指定 Chrome 可执行文件。PDF 使用本地依赖中的 PDFium。

```bash
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/drafts/*.test.ts
(cd agent-ui && node tests/features/drafts/recovery-browser.mjs)
(cd services/agent-runner/ts && TMPDIR=/tmp npx vitest run tests/integration/transport/http/drafts.test.ts)
```

用例覆盖独立浏览器恢复、同路径跨会话隔离、批注加入聊天、断网补传、保存清理、
多设备写入同一草稿时的版本检查、原件变化、手机详情入口，以及 PDF 未完成批注和
Excel 输入中的单元格。浏览器还检查从摘要展开时面板宽度固定、文件树挂载时机、
减少动态效果、Workspace 反复折叠、会话角标悬停让位、
未绑定提示在侧栏中转移、标签合计及桌面和手机的 Token 分项。文件浏览器的
`use-file-browser.test.tsx` 检查恢复时只读取激活文件、切换和关闭相邻标签的加载
行为、目录请求去重和目录较慢时的预览权限。浏览器还覆盖草稿慢响应时新增批注、
Office 恢复只请求原件版本和未修改时隐藏页面。前端单元测试覆盖回执精确清理、
跨设备版本切换、上传并发、永久失败暂停。后端测试验证流式读写、锁范围和体积边界。

### 3D Creativity 与原生窗口

从根目录运行以下测试。前端工作台使用 Runner 工作区的 tsx 和 Puppeteer，两个工作区要先分别安装依赖。

```bash
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test \
  agent-ui/tests/features/creativity-3d/*.test.ts \
  agent-ui/tests/features/agent-message/message-select-action.test.ts \
  agent-ui/tests/features/agent-message/composer-editor-state.test.ts \
  agent-ui/tests/features/agent-message/composer-editor.test.tsx \
  agent-ui/tests/features/agent-message/quote-selection.test.ts \
  agent-ui/tests/features/agent-message/file-annotation.test.ts
bash services/desktop-app-worker/tests/probe.sh
```

第二条命令在临时卷上验证 Mousepad、Blender、FreeCAD 与编译后的 Runner。在 `agent-ui/` 内依次运行 `PRIVA_DESKTOP_PROBE_CONTAINER="$runner" node tests/features/desktop-app/stream-browser.mjs` 与 `node tests/features/creativity-3d/workbench-browser.mjs`。第一项使用模拟对话和真实串流，覆盖侧栏串流指示、减少动态效果、右上角只读预览、键盘和手机安全关闭应用、未写回副本阻止关闭、断流后可见时重连与隐藏时取消、Workspace 画质切换与接管、文本写回和手机底部 Sheet。测试自带 Vite，创建独立工程、提交草稿、保存原生窗口并导出文件。只能对隔离的测试 Runner 使用该脚本。镜像构建见[根目录说明](../AGENTS.md)，完整流程见[开发环境](development/debian-minikube.md#desktop-app-worker)。

```text
Disposable volume -> worker smoke -> actual Runner + stdio MCP -> Chrome
                                   -> create + edit + release -> remove volume
```

- 可设置 `PRIVA_3D_RUNNER_IMAGE`、`PRIVA_DESKTOP_APP_IMAGE` 选择本地镜像。脚本随机映射 Runner 到回环地址，自动设置 `AGENT_RUNNER_URL`。
- `PRIVA_3D_UI_PORT` 默认 18463。用 `CHROME_PATH` 指定 Chrome / Chromium，`PRIVA_3D_SCREENSHOTS` 指向仓库外目录可保留截图。
- 对已部署且工作目录为空的临时测试集群，可从 `agent-ui/` 执行 `AGENT_RUNNER_URL=http://127.0.0.1:18461 PRIVA_3D_UI_PORT=18463 node tests/features/creativity-3d/workbench-browser.mjs`。端口映射和允许来源见[开发环境](development/debian-minikube.md#desktop-app-worker)。测试会写入工程和版本。
- 验证实际 Workspace 入口、对话引用、应用接管与释放、WebSocket 视角与截图、跨版本比较、草稿切换时复用画布与未改来源、错误保留、单孔修改、STEP 下载及不同尺寸与主题。原有模型查看器的回归命令见上方模型预览章节。

### 会话视频工作台

会话和独立工程共用新建页面。无会话时只加载本地模板，在「工程名称」后手动选择目录再创建。
「打开目录」会定位该目录的独立工作区。打开后在工程菜单中切换，选择「会话工程」可回到当前会话。
独立工程的「引用到对话」仅在 OpenMotion 插件启用并有可用聊天输入框时生效，仍需用户发送。
首条消息取得会话 ID 时，已打开的独立工程保留编辑器和播放位置。未打开独立目录时，视频页进入会话工程。
同一浏览器标签页内，每个会话分别记住上次打开的工程和播放位置。切回会话时，视频页载入原工程并保持暂停。
刷新前视频页可见且工程已打开时，自动重开该 Harness 的会话和视频页。关闭工作台或切到其他标签后刷新仍进入空白聊天。
新聊天和分叉不继承其他会话的播放位置。手动选择「会话工程」可返回当前会话。
恢复独立工程只影响本地界面，不会给 Agent 增加引用。详情见[工作台恢复](architecture/openmotion.md#工作台恢复)。
ChatComposer 和用户消息共用 [MotionProjectBadge](../agent-ui/src/features/agent-message/components/motion-project-badge.tsx)。
卡片和输入框「＋」菜单的 OpenMotion 入口共用[彩色场记板图标](../agent-ui/src/features/agent-message/components/motion-project-icon.tsx)。
卡片内图标为 20px，菜单内为 16px。草稿卡片高 28px，移除按钮的点击区域为 24px，发送后只读卡片高 24px。
草稿中使用不可拆分的 ProseMirror 行内节点，复用 Badge 和 Tooltip。悬停或聚焦显示完整工程名和目录。
工程卡片两侧各为输入光标留出 6px，间距由行内节点承担，草稿、剪贴板和发送内容不添加占位字符。
光标紧邻卡片且两侧都没有正文时，ProseMirror 仅在视图中放一个 `wbr`，让原生光标保持正文字高，行距仍为 32px。
名称过长时省略，窄屏整块换行。重复引用同一目录和 ID 的工程时原位更新名称。
点击 × 或用相邻的 Backspace / Delete 删除整条引用，保留正文。支持撤销、重做和剪贴板往返。
草稿插入时轻微缩放淡入，减少动态效果时直接显示。发送后和历史消息都使用只读样式。

```text
视频 > 工程菜单 > 引用到对话
    -> ChatComposer  [彩色场记板 产品宣传片 ×] 帮我剪到 15 秒
                     [＋]                    [模型] [发送]
    -> 用户消息       [彩色场记板 产品宣传片] 帮我剪到 15 秒
    -> 右侧视频       同一独立工程，保留播放位置
```

会话工程和独立工程都从工作台顶部进入「批注」，入口沿用工程引用的插件与输入框可用条件。
批注时点击画面暂停并选取元素，退出后恢复拖拽、缩放和文字编辑。不同时间点共用同一批次，
编号只在对应播放位置显示，定位时回到原时间点。重复选择同一元素也能分别写评论。
保存完成且能唯一定位到源码时才可批注，加入输入框和发送时再次检查工程版本。

```text
视频 [批注] -> 点击片头 -> (放大文字 [↑]) -> #1 00:06.2
            -> 点击 Logo -> (改成蓝色 [↑]) -> #2 00:08.0
底栏 [添加到聊天] -> ChatComposer [片头标题 00:06.2 x] 放大文字
                                  [Logo     00:08.0 x] 改成蓝色
                  -> 用户发送 -> 只读卡片和评论
```

独立工程的访问权限在用户发送时生效。详情见[元素引用和校验](architecture/openmotion.md#预览元素引用)。

[会话删除弹窗](../agent-ui/src/features/chat-session/delete-session-dialog.tsx)由侧栏和聊天标题菜单共用，
默认焦点在取消。请求失败时可重新检查，成功后才从列表移除会话。

```text
右侧视频 / 窄屏全宽                 删除会话
+------------------------------+  +----------------------------------+
| 新建工程         [打开目录]    |  | 永久删除「会话名」？                 |
| [空白工程] [导入素材]          |  | 将同时删除以下资源，无法撤销         |
| [四个模板，双列]              |  | 视频工程 · 数量 / 名称及删除范围      |
| 工程名称 [                 ]  |  | 白板 · 数量 / 文件名                 |
| 工程目录 [选择工程目录]        |  | 保留独立工程、原始素材和另存的成片   |
| 独立保存           [创建]     |  |                    [取消] [永久删除] |
+------------------------------+  +----------------------------------+
```

入口为 [WorkspaceMotionView](../agent-ui/src/features/workspace/views/workspace-motion-view.tsx)。
无工程时在工作台内选择空白工程、本地素材或四个带封面和时长的内置模板。
已有工程时，从左上角工程菜单新建、切换、重命名或删除工程。名称默认取首个文件的主名或所选模板名，手动输入后保留。
关闭插件后仍可手动剪辑和导出。启用后可把模板、工程和预览元素追加到草稿，保留原文并等待用户发送。
待导入的本地文件不进入对话，选择文件后使用「创建」。
只有本会话实时成功完成的 `openmotion_open_preview` 会自动打开工作台，历史消息由用户点击打开。

```text
宽屏 Studio >= 1012px
+--------------------------------------------------------------+
| [工程 v] v3 已保存                 [导入素材] [历史] [导出 MP4 v] |
| 素材 片段 字幕 | 预览 撤销 重做          画幅 缩放 沉浸 | 属性 图层 |
| 搜索 / 导入   |                 画面                | 当前选项  |
| 素材列表      | 时间码         播放       音量 倍速    |          |
| 选择 分割 裁切 字幕 音乐                        吸附 适应 缩放   |
| V1  [片头] [产品演示] [片尾]                                    |
| CC1        [字幕]                                             |
| 渲染中 MP4 v3                                          [取消] |
+--------------------------------------------------------------+

并排 640-1011px                      窄屏 < 640px
+--------------------------------+  +----------------------------+
| 工程 v3 已保存    导入 历史 导出 v |  | 工程 v  保存  导入 历史 导出 v |
| 素材 | 预览和播放控制 | 收起的属性 |  | 预览和播放控制               |
| 时间轴                          |  | 时间轴 或 选中的底部面板       |
+--------------------------------+  | 素材 片段 属性 图层 字幕       |
                                    +----------------------------+
```

[工程菜单](../agent-ui/src/features/workspace/motion/project-menu.tsx)在宽屏和窄屏使用同一布局。
重命名打开 Dialog，选中原名称，Enter 保存、Escape 取消。只更新名称，保留编辑器和播放位置。
删除入口在保存、导入或导出期间禁用。AlertDialog 默认聚焦「取消」，只有点击「永久删除」
才提交[工程清理请求](architecture/openmotion.md#工作台工程管理)。确认期间暂缓 Agent 的预览跳转。

```text
[工程名 v]                    [重命名工程]             [永久删除「工程名」？]
 + 新建工程                   工程名称 [原名称]          导入副本、历史版本、成片
 ------------------           [取消] [保存]             无法撤销，保留原始文件
   当前工程       ✓                                     [取消] [永久删除]
   其他工程                                                     |
 ------------------                                            v
   重命名当前工程                                       最近打开的其他工程
   删除当前工程                                         或无工程时的新建页
```

Priva 用 shadcn/ui、主题令牌和两种界面语言。Studio 在单独来源下构建，按编辑器实际可用宽度排版。
宽屏默认左右两栏，并排时至多展开一侧。窄屏底部面板只占用时间轴区域，保留预览与播放控制，
关闭或按 Escape 回到原播放位置。预览和时间轴保持挂载。轨道标题在窄屏缩至 64px，
锁定、隐藏、删除及缩放等次要操作收入各自菜单。片段名按可用宽度显示。
版本历史显示当前版本、修改时间和恢复操作。只有导出进行中才显示底部进度和取消按钮。
导出按钮右侧下拉入口打开记录，提供播放、下载或重新导出当前版本。一次只挂载一个成片播放器。
新建和顶部导入按钮均在父页面的点击事件中打开文件选择器。通过 Blob 切片构造 File 并交给当前
Studio 实例，保留文件名、类型和修改时间。不要在聊天页面读取完整文件或编码成 base64。
从素材新建时等目标编辑器就绪再发送文件。预览刷新时用透明且不可交互的预备帧等待绘制，
避免浏览器暂停已完全裁掉的 iframe 的动画帧，触发 HyperFrames 素材超时。
切到其他工作台时暂停预览和轮询。在没有进行中的导入、保存、弹窗或错误时，
隐藏 60 秒后再次确认已保存，卸载编辑器并释放访问凭证。返回时重新打开会话选中的工程。
后台导出继续运行。系统字体列表在展开字体选择器时才加载。

Agent 光标只在可见工作台内随[真实剪辑操作](architecture/openmotion.md#agent-剪辑光标)短暂出现。
它不接收指针事件、不抢焦点、不切换面板，也不移动播放头。目标不明确时指向相关区域。

```text
宽屏和并排                           窄屏 < 640px
+----------------------------+    +------------------+
|      标题                   |    |      标题        |
|       \ Agent · 修改文字    |    |       \ Agent   |
+----------------------------+    +------------------+
| V1 [片头] [产品演示] [片尾]  |    | V1 [片头] [片尾] |
+----------------------------+    +------------------+
```

按当前可见位置移动同一个光标，靠边时翻转标签。只对位移和透明度做过渡，
开启系统减少动态效果后取消位移过渡。结束后短暂停留并淡出，隐藏工作台时立即清除。

在仓库根目录运行会话导航、插件确认和工作台回归。

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/motion-tools.test.ts agent-ui/tests/features/agent-message/whiteboard-tools.test.ts agent-ui/tests/features/workspace/*.test.ts* agent-ui/tests/features/agent-message/dashboard-plugin-configuration.test.tsx
```

按[本地工作台说明](architecture/openmotion.md)在 `services/agent-runner/ts/` 执行 `npm ci` 和 `npm run build:motion`，准备好 Chromium、FFmpeg 和 FFprobe 后，在 `agent-ui/` 运行浏览器验收。
脚本自行启动临时 Vite 和 Runner 路由，创建隔离目录，通过真实 stdio MCP 验证光标落点、区域提示、
减少动态效果、幂等请求及隐藏后不回放。还会测试本地封面、宽屏和并排布局、
播放、时间轴拆分、素材导入、历史、390px 下的手动字幕和播放位置、隐藏后释放与重开、
取消导出、任务轮询、MP4 Range 下载和播放，以及用本地素材新建工程。工程管理覆盖原位重命名、
导出时禁删、取消与确认删除、剩余工程重开、素材和成片清理及最后一个工程删除后的空状态。需要 Playwright 和 Chromium。
可用 `PLAYWRIGHT_MODULE` 指向已安装的 `playwright/index.mjs`，用 `CHROME_PATH` 指定浏览器。
第二条命令使用隔离 Runner、真实编辑器和模拟模型，验证窄屏独立工程、选择目录、工程 Badge 的目录提示、移除、撤销、发送与只读显示、
宽窄屏预览元素引用、子场景源码定位、过期引用拦截、会话权限隔离、首发和预览同一工程时的编辑器与播放位置、
引用持久化、跨会话切换、整页刷新、独立工程移走后的回退及删除确认。
第三条命令还会用 FFmpeg 生成超过 400 MiB 的 1080p 测试视频，经文件选择器导入并检查分段预览。

```sh
node tests/features/workspace/motion-browser.mjs
node tests/features/workspace/motion-session-browser.mjs
MOTION_PROBE_LARGE=1 node tests/features/workspace/motion-browser.mjs
```

模型分类配置与协议请求回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/model-settings/model-profile-api.test.ts agent-ui/tests/features/model-settings/model-capability-catalog.test.ts agent-ui/tests/features/model-settings/classifier-model-fields.test.tsx
```

浏览器打开 `/tests/features/model-settings/classifier-browser.html`，点击
**Run classifier checks**。该隔离样例在现有模型表单中验证协议与连接来源、模型 ID 输入、
测试请求、结果与保存，以及无水平溢出。追加 `?mobile&dark&zh` 在 390px iframe 中验证
手机单列、深色与中文，不改变其他浏览器标签页的视口。网络请求由样例拦截，不调用真实模型。
DOM 测试另覆盖停用、已保存凭证复用、测试失败保留输入、配置变更取消过期结果。

```text
现有模型配置表单
  多模态
  分类模型
    [分类协议] [连接来源：当前配置 / 已有配置]  <- 手机为单列
    [模型 ID：输入 / 已验证列表] [测试]
    [探测状态]
  [保存]
```

Claude 模式浏览器回归：在独立开发服务器 origin 打开
`/tests/features/sidebar/header/mode-tabs-browser.html`，点击 **Run mode checks**。
使用隔离网络验证真实 context / 发送链路的草稿模式、首次发送锁定并置灰、失败解锁并恢复样式、
服务端绑定、延迟换绑快照、Pi 隐藏与请求不携带 runMode、对比表、164px 控件行。
追加 `?zh&dark&reduced-motion`，在 390px 视口复测中文、深色和减少动态效果；
手动用 Enter 打开问号、Escape 关闭并检查焦点返回。样例设置自己的本地测试偏好。


原生输入建议的状态回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/prompt-suggestion.test.ts
```

浏览器打开 `/tests/features/agent-message/terminal-view-browser.html?app&suggestions`，点击
**Run suggestion checks**。检查空输入建议、填入后再发送、Tab / 右箭头 / 点击、IME、
Shift+Tab、Esc、已有草稿、重复快照、断线重连和原生会话重绑定。
附加 `&zh&dark&reduced-motion` 检查中文、深色和减少动态效果，并在 390px 视口复测。
附加 `&suggestions-disabled` 验证关闭偏好后不能显示或接受建议。
该模式设置测试偏好，需在独立开发服务器 origin 运行，避免改变常用 UI 的本地偏好。

前端位于 `agent-ui/`，使用 npm。以下开发和测试入口从 `AGENTS.md` 迁入。
新增前端工具时在这里维护确切命令。

在 `agent-ui/` 目录运行：

- 安装依赖：`npm ci`
- 启动开发：`npm run dev`
- 静态分析：`npm run lint`
- 生产构建：`npm run build`
- 预览生产构建：`npm run preview`

### A2UI 可视化回答

列布局中的字段按内容高度排列，标签与输入框相隔 8 px，字段间距为 16 px，提交前留 20 px。
横排行中的字段才使用 12 rem 的初始宽度。选择器需考虑 `display: contents` 的目录组件宿主。
全部由 Stat 组成的网格用细分隔线分组。看板表格的长说明列保留 18 em，明确的数字列右对齐，
窄栏局部横滚。图表保留完整数据与单位，长横轴标签按密度缩短。

```text
Column                     Row
  标签                       标签          区域
  [输入框]                   [输入框]      [选择器]
  区域
  [选择器]
  [提交] 发送给 Agent
```

2026-11-15：先完成销售 Dashboard 隔离验证，再替换 OpenUI。2026-11-16 按用户修正，
所有可视化（含 Dashboard）与正文保持对话容器宽度，不再单独加宽。视觉参考
[A2UI Playground](https://a2ui.open.bot/)：分层标题、浅点阵底、留白、等高 KPI 卡、
圆角图表卡、橙/青双系列。基础组件复用项目 shadcn/ui，图表复用 Recharts，
组件共享 `a2ui/a2ui.css` 中的视觉 token，表面和文字读取应用主题。
折线图的数据点显式填充对应系列的线条色，浅色和深色主题均使用实心点；悬停点沿用系列颜色。

2026-11-16：改为内置 `agent-dashboard` Skill，产品名 **Agent dashboard**。
源码、示例及模型指引在 `services/agent-runner/ts/src/resources/plugins/agent-dashboard/`。
开关只加载 / 卸载该 Skill；不注入系统提醒，不提供 `render_ui` MCP 工具，不迁移旧工具历史。

```text
彩色图标 + Switch -> enabledPluginIds -> Claude plugins / --plugin-dir
                                     -> Pi additionalSkillPaths
                                             |
                                      Skill + resource 示例
                                             |
模型 Markdown 回复（图片式引用 + 同消息 Express 源码）
                     |
     原始 Markdown AST，确认闭合 fence -> 普通 HTTP /api/sandbox/a2ui/compile
                     |                         |
                     |             官方编译器 + 结构 / 数据校验
                     |                         |
                     +---- 引用处绘制 <---- canonical A2UI messages
                                |
                  官方 MessageProcessor + React A2uiSurface
                                |
                    shadcn / Recharts / 表单
                                |
           messageId + embedId + action -> 下一轮用户消息

对话容器（最大 48rem，所有内容统一宽度）
+------------------------------------------+
| 回答正文                                 |
| Heading / subtitle                       |
| [ KPI ] [ KPI ]                          |
| [ KPI ] [ KPI ]                          |
| [ 图表 / 表格，宽度跟随对话容器 ]        |
| [操作按钮] [操作按钮]                    |
| 后续正文                                 |
+------------------------------------------+
窄屏 KPI 变为一列；表格内部横向滚动。
```

同一条助手消息中的写法：

````markdown
![区域销售](a2ui:regional-sales)

```a2ui id=regional-sales
root = Table(columns=["地区", "销售额"], rows=[["欧洲", 4200000]], title="区域销售")
```
````

引用独占一段，ID 在同一消息中唯一，匹配 `[a-z][a-z0-9-]{0,63}`。
代码块随原始消息保存，复制和 Markdown 下载保留完整源码；渲染时隐藏关联代码块。
解析器使用 `mdast-util-from-markdown` 检查原始 fence，不能把 Streamdown 自动补全当作
模型已经输出完整。缺失、重复或无效 ID 显示可读错误；修复按钮只在用户点击后发下一轮。
完整 source 的编译结果缓存，后续正文流入不会重置表单。刷新历史重新编译，同样不依赖文件。

表格列保留 `6rem` 最小宽度，避免短中文状态被长说明挤成逐字竖排；列数较多或
窄屏空间不足时只在表格内部横向滚动，外层仍与对话正文对齐。

前端固定 `@a2ui/react` / `@a2ui/web_core` 0.14.0，后端固定 `@a2ui/agent`
0.0.2 / core 0.14.0；消息版本为 `v1.0`，HTTP 返回
`{format:"a2ui",version:"1.0",messages:[...]}`。不混用 0.15：该 React 发布包与
markdown-it 的 core peer 不一致，且 agent 0.1.0 的消息版本写法已变化。
`zod-v3` 是官方 Zod 3.25.76 的显式 npm alias，供 A2UI schema 使用；应用原有
Zod 4 不降级。无 force、legacy-peer-deps、SDK patch 或协议版本改写。
升级时必须同时验证两个安装树及真实编译→官方 schema→渲染→动作的链路。

组件目录的唯一源是 `a2ui/catalog-definition.ts`。生成器只导入 schema，不将
React/DOM 引入 Runner；生成 `core/a2ui/catalog.generated.ts`，Skill 的组件目录同样
由真实 catalog 生成并验证。支持 Column/Row/Grid、Heading/Text/Stat/Card/Badge/Table、
Bar/Line/Area/Donut、Button/TextField/Select、Tabs、Image、Icon、ImageGallery、Diagram 和 Svg，共 22 个组件。模型直接赋值 `root`；host 为每个嵌入创建
独立 `main` surface，不教授手动 `surface(...)` 或跨消息更新。

2026-11-17：Agent dashboard 新增 Tabs，布局经用户确认，视觉参考
[Animate UI Page Transition](https://animate-ui.com/docs/primitives/animate-ui/page-transition)。
圆角细边框内为主题背景导航、灰色选中块；内容底色使用 `--background`，随浅色／深色主题保持中性背景。
所有内容仍在对话容器内，内容高度随当前页签变化；长页签条内部横向滚动。
模型使用 `Tabs(tabs=[{title:"概览",child:overview},{title:"明细",child:details}])`，
1–8 项，标题为 1–80 字符的非空白字符串。`child` 使用官方 ComponentId 引用，
沿用缺失引用、循环引用和节点数量限制；没有额外 MCP、动作或动画参数。

```text
对话容器
+------------------------------------------+
| [概览]    趋势    明细                    | <- 导航保持原位
+------------------------------------------+
| 当前页签的卡片 / 图表 / 表格 / 表单      | <- 按顺序横向 slide + fade
+------------------------------------------+

模型 Tabs.tabs[].child -> 官方 catalog / 编译器 -> React DashboardTabs
                                                   |
                              Radix 页签语义 + Motion 局部 slide
                                                   |
                              仅内容层动画；隐藏页保留组件和表单状态
```

点击页签仅改变当前嵌入的本地选择，不发送用户消息。使用现有 Motion 实现双向
60px slide 与淡入淡出，内容层受聊天滚动容器裁剪，不使用会覆盖底部输入框的页面级
View Transition 快照。首次显示不播放页签切换动画，键盘和减少动态效果时立即切换。
面板保持挂载，隐藏面板同时 `hidden` / `inert`，
从键盘和辅助技术中移除；刷新历史后恢复首个页签及原始数据。
完整模型示例见 Skill 的 `resource/tabs.md`。

2026-11-17：Image / Icon 默认呈现经用户确认，组合在现有 Card / Row / Column / Tabs 内，
保持对话宽度和中性主题表面。

```text
现有内容容器
+------------------------------------------+
| [Icon] 标题或状态文字                    |
|                                          |
|               Image 图片                 |
|         自适应宽度，点击放大             |
+------------------------------------------+

Image.url -> HTTP(S) 图片地址 -----------------> 浏览器 img
          -> sandbox:/绝对路径 -> 现有文件下载接口 -> 浏览器 img
Icon.name -> catalog 41 个名称 -> 静态 Lucide 映射
```

`Image(url, description, fit?)` 必填图片来源和无障碍描述。默认 `contain` 等比完整显示，
不超过容器宽度和 24rem 高度；`cover` 使用 16:9 预览框，可裁剪，放大仍显示原图。
复用 Skeleton、错误重试和现有 Lightbox，加载完成淡入；减少动态效果时关闭淡入。
图片懒加载并使用 `no-referrer`，绑定来源变化时重置预览状态。远程图片重试保留原 URL
及签名参数；sandbox 图片复用下载接口的重试参数。编译器和渲染边界都检查图片来源，
支持 HTTP(S) 和 `sandbox:/绝对路径`，不接受相对路径、file、blob、data URL；不新增代理或 MCP。

`Icon(name, size?, tone?, label?)` 使用明确的 41 个 Lucide 名称；small / medium / large
对应 16 / 20 / 32px，默认 medium，色调沿用 default / muted / positive / negative。
传 label 时提供可访问图片语义，否则为文字旁的装饰。图标没有点击动作，不接受任意
SVG 路径；静态映射由类型系统检查与模型目录一致，不引入全量图标动态分包。
模型示例及来源规则见 Skill 的 `resource/media.md`。

2026-11-17：ImageGallery 使用经用户确认的对话内 Coverflow 布局，视觉参考
[Coverflow25](https://www.shadcnblocks.com/block/coverflow25)，使用项目已有 Motion 实现。
中央图片正面突出，两侧图片向后倾斜；整个展示区受对话容器裁剪。背景使用应用主题，
没有视口固定、纵向滚动接管或自动播放。

```text
+--------------- 对话容器宽度 ---------------+
| 图片集标题                                 |
|  / 前图 /   [       当前图片       ]  \\ 后图 \\ |
| 图片标题 / 说明                  < 02/07 > |
| ========-------------------------------   |
+-------------------------------------------+

模型 ImageGallery.images -> catalog / 编译校验 -> Motion Coverflow
                                                 |
                       本地选择 + Image 预览 -> 现有 Lightbox
```

`ImageGallery(images=[{url, description, title?}], title?)` 支持 1–12 张已知来源图片，
图片来源及描述沿用 Image 的绑定和校验规则。标题可选；没有任意 CSS、动画参数或动作。
预览使用统一横向画幅并允许裁剪，点击当前图片在 Lightbox 中查看完整原图。
左右拖动、触控板双指横向滑动、前后按钮、侧边图片和键盘方向键切换；Home / End 到首尾；到边界停止，不循环。
触控板横向滑动由 `wheel-gestures` 区分手指滑动与惯性：滑动中跟手，抬手（识别到惯性）
即提交相邻一张，其后惯性不再前进；惯性中的新滑动或停顿后继续都基于已提交图片接续，
不回跳。横向手势从首个事件起拦截，避免浏览器接管。
单图不显示前后按钮。切换仅保存在当前组件，不调用模型；Tabs 中保留选择，重放历史从首图开始。
拖动保留浏览器纵向滚动，触控板纵向滚动和缩放手势也保持浏览器原有行为；拖动结束不误触放大。
减少动态效果和键盘操作立即切换。
模型示例见 Skill 的 `resource/gallery.md`。

2026-12-06：按用户反馈去掉 `.a2ui-surface` 最外层的边框、圆角、内边距与浅点阵底框，避免与卡片、Diagram、Svg、Tabs、ImageGallery 等自带容器边框的组件形成双层套框，直接与对话正文齐平渲染。

2026-12-06：Agent dashboard 新增声明式结构图 `Diagram` 与受控内联矢量图 `Svg`，架构与桌面/窄屏布局经用户确认。
`Diagram(title?, description?, direction?, nodes, edges?)` 负责分层拓扑、嵌套分组（`kind="group"` + `parent`，最多 2 层）、语义色徽章与正交折线/标签（DOM 节点 + `ResizeObserver` 测量 + SVG 叠加层），并允许节点通过官方 `child: ComponentId` 嵌入 `Svg` 等子组件；
`Svg(viewBox, description, markup, title?, maxHeight?)` 在编译器与渲染端双向做严格白名单 AST 解析（无 `dangerouslySetInnerHTML`，禁用脚本、`foreignObject`、外链、`style` 与事件属性，自动隔离 `<defs>` 本地 ID 前缀），并共用 `.a2ui-answer` 的 `--a2ui-diagram-*` 深浅色语义 token。在 `Diagram` 节点内渲染时自动进入紧凑无边框模式；独立卡片与 `Diagram` 卡片均支持点击放大到 Lightbox 查看细节，不接管聊天滚轮或发送额外消息。模型示例见 Skill 的 `resource/diagrams.md`。

动作字段与 `{version:1,pluginId:"agent-dashboard",messageId,embedId,action}` 来源封套
保存为 `<priva-a2ui-action>` 提示后缀，通过现有会话队列发给模型。用户气泡只显示文案，
历史恢复保留结构化字段；重放不自动触发动作。提交期间按钮禁用，传输失败明确显示。
关闭插件只影响后续 Skill 加载，已读 Skill 仍可能留在模型历史，历史看板继续显示。
原有独立 JSX `visualize` 与其他产品工具不受开关影响。

目录变更后，仓库根目录生成后端 catalog，再生成真实编译的浏览器 fixtures：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json agent-ui/scripts/generate-a2ui-catalog.ts
cd services/agent-runner/ts
node --import tsx scripts/generate-dashboard-catalog.ts
node --import tsx tests/fixtures/a2ui/generate-sales-dashboard.ts
```

前端回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/a2ui-*.test.ts agent-ui/tests/features/agent-message/a2ui-*.test.tsx agent-ui/tests/features/agent-message/ui-action.test.ts
```

后端回归（`services/agent-runner/ts/`）：

```sh
TMPDIR=/tmp npx vitest run tests/unit/core/a2ui tests/unit/core/plugin tests/integration/transport/http/a2ui.test.ts
npm run build
node --import tsx tests/fixtures/terminal/native-product-probe.ts dist/provider/claude/tools/native-product-server.js
```

浏览器入口 `/tests/features/agent-message/a2ui-thread-browser.html`：点击 **Run conversation checks**，
验证真实消息线程中的 Markdown 引用与隐藏源码、同宽布局、插件确认开关、表单动作、
原始闭合 fence、缺失/重复 ID、显式修复与历史重放，以及回复图片导出完整绘制 dashboard
（克隆节点不重播 `@starting-style` 入场与 Streamdown 逐字淡入）。追加 `?narrow&dark&zh&reduced-motion`
检查手机宽度、深色、中文和减少动态效果。样例严格匹配真实编译器生成的 source 与
canonical fixtures，不调用真实模型。`/tests/features/agent-message/a2ui-browser.html`
继续提供独立组件、图表与响应式外观检查。

Tabs 浏览器入口 `/tests/features/agent-message/a2ui-tabs-browser.html`，检查正反方向
slide、静止导航、快速切换、表单值及 DOM 保留、键盘、面板可访问性和无横向溢出。
在带底部输入框的聊天滚动容器中验证过渡不会越界覆盖输入区，长短页签切换不会拉伸内容。
使用窄屏、深色及减少动态效果模式复测。
Tabs 单元回归包含在上方 `a2ui-*.test.tsx` 命令内。

图片和图标隔离验证（`agent-ui/`）：

```sh
npm run dev -- --config tests/features/agent-message/a2ui-media-browser.config.ts --host 127.0.0.1
```

打开 `http://127.0.0.1:5188/tests/features/agent-message/a2ui-media-browser.html`，验证图片加载、
重试、Lightbox、Tabs 内状态、图标语义和浅深主题窄屏。独立服务仅提供合成图片 fixture，
不调用模型、不访问真实工作区图片；媒体单元回归包含在上方 `a2ui-*.test.ts(x)` 命令内。

同一隔离服务的 `/tests/features/agent-message/a2ui-gallery-browser.html` 验证 Coverflow：
中央图与侧图、首尾及单图、拖动后不误开预览、快速反向切换、键盘、Lightbox、加载失败重试、
合成触控板惯性流（长惯性只前进一张、惯性中连续滑动、停顿后继续不回跳）、
Tabs 中保留选择、对话容器裁剪。追加 `?narrow&dark&zh&reduced-motion` 检查窄屏、深色、中文及
减少动态效果；使用真实浏览器触控/指针输入补充手势验证。Gallery 单元回归包含在上方通配命令中。

2026-10-24：生成回答中的柱状图、折线图和面积图通过
`a2ui/viewport-chart-container.tsx` 提交受控尺寸。距聊天视口上下 400px 内
仍连续接收尺寸；更远的图表只记录最新尺寸，接近视口或获得键盘焦点时同步。
保留图表实例与受控高度，减少动态效果时关闭图表动画。离屏冻结期间裁剪
旧尺寸的 SVG，避免它撑宽聊天滚动区域。图表模型、渲染函数与主题配置保持稳定；
悬停和可访问数据表提供精确数值。

```text
容器 resize -> 可见 / 临近视口 -> 提交尺寸 -> 原有图表与动画
            -> 远离视口       -> 记录尺寸 -> 接近视口时同步
```

尺寸控制回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/chart-dimensions.test.tsx
```

浏览器打开 `/tests/features/agent-message/chart-resize-browser.html`，点击
**Run chart resize checks**，验证两图同时可见时连续缩放、离屏暂停、无横向溢出、
快速滚回后的尺寸同步、实例保持和中途反向切换。追加 `?dark` 验证深色。
页面记录帧间隔和图表提交次数；使用隔离数据，不修改真实会话。
追加 `?narrow` 可直接检查窄图的初始布局。真实会话还需复测 Workspace
展开 / 折叠和分隔条往返拖动，分别记录开发版与生产构建的帧间隔。

Workspace 拖动时，分隔条同步更新实时宽度与 `aria-valuenow`，相同的整数
宽度不重复写入；松手仍按原有规则提交偏好。密度桥只在是否超过 shell 宽度的
60% 发生变化时发布状态，保留原有阈值、最大化与移动端规则。布局、图表标签、
320ms 图表动画以及滚动跟随不变。

2026-11-11：拖动中的实时宽度不再写 `sidebar-wrapper` 的 `--sidebar-width`。该变量
会被继承，在 wrapper 上每次指针移动改一次，整页元素都要重算样式。空的
`sidebar-gap` 用行内 `width`；`sidebar-container` 是侧栏全部内容的祖先，预览器
（XLSX 库的主题刷新、选区可见性检查）会监听祖先的 `style` / `class` 变化并读取
样式，所以它的宽度由一条 `<style data-sidebar-live-width>` 规则提供，拖动中只改写
这条规则，容器上只在开始和结束时各改一次 `data-live-width`。松手时提交的宽度写回
变量，预览宽度在同一次提交里清除；键盘调整直接提交，拖到折叠阈值以下或卸载时
清除预览。密度桥读取 gap 的行内宽度，没有时用已提交的宽度。左侧主侧栏使用同一
分隔条。

```text
拖动 -> gap 行内 width + container 样式规则 + 可访问读数 -> 松手：变量提交，预览清除
     -> 是否超过 60% 改变（读 gap 行内 width）          -> 更新密度状态
```

拖动期间在指针或观察者回调里读几何（`getBoundingClientRect`、`offsetWidth`、
`getComputedStyle`）会把当帧的布局提前强制执行；文件树行使用容器查询单位，读取
计算样式同样会触发布局。新增这类读取前先用不读布局的条件排除无关情况：
`xlsx-renderer.tsx` 的悬停判断把可见性读取放在条件末尾，祖先样式观察者只在有
指针或浮层状态可取消时才读取。

实测（dev 构建，无头 Chrome，7 轮会话 + 一个 DOCX 预览，约 5400 个元素，
分隔条 2 秒内移动约 470px）：主线程 1850–2014ms → 229ms，超过 50ms 的帧
8–15 → 0，样式重算合计 974ms → 117ms。

拖动、取消、键盘、宽度限制及密度阈值回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/workspace/workspace-resize.test.tsx agent-ui/tests/features/sidebar/header/harness-default-width.test.tsx
```

Dashboard 插件开关与终端连接回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/dashboard-plugin-configuration.test.tsx agent-ui/tests/features/agent-message/session-terminal-view.test.tsx agent-ui/tests/features/agent-message/session-connection.test.ts agent-ui/tests/features/agent-message/terminal-session.test.ts agent-ui/tests/features/agent-message/session-view-context.test.tsx
```

使用隔离 DOM / WebSocket 检查 Claude、Pi 开关确认后生效、加载失败保留状态与重复点击禁用、断线失败、
原生重绑定及跨会话隔离；检查已挂载终端切换时不断连、不清屏、继续接收输出，
以及显式重连采用最新开关值。测试不连接真实模型或桌面，不替代原生会话集成验证。

Workspace 电脑连接与视图生命周期回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/workspace/computer-connection.test.ts agent-ui/tests/features/workspace/workspace-computer-view.test.tsx agent-ui/tests/features/workspace/workspace-computer-navigation.test.tsx
```

覆盖同源 WS/WSS、不可用 / HTTP / 握手错误、断线自动重连、取消重试、拒绝响应停止重试、延迟响应和懒加载的取消、
关闭 Workspace / 切标签 / 页面隐藏时清理连接、恢复可见时重连及中英文状态；
电脑预览使用只读通道，环境查询、浏览器操作和历史消息保留当前标签，点击预览后才在桌面或移动端打开电脑。
这些 DOM 与协议边界测试不替代 Debian 桌面真实连接、鼠标键盘和触摸的浏览器验证。

模型选择器的原生回传、effort、问答后重新挂载及延迟 profile 加载回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/composer-model-selector.test.tsx agent-ui/tests/features/agent-message/composer-model-selection.test.ts
```

完整页面回归使用 `/tests/features/agent-message/terminal-view-browser.html?app&reduced-motion`：
打开终端后点击 `Simulate native /model`，切回对话检查模型和 effort；手动另选模型后点击
`Refresh native context`，选择应保持，发送请求与当前选择一致。

侧栏 harness 自适应标识使用 jsdom 和 Node 测试验证宽度边界、收起后恢复、名称与字体
变化、观察器清理和减少动态效果；只模拟布局尺寸，不启动浏览器：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/sidebar/header/harness-runtime-label.test.tsx
```

默认展开宽度与手动宽度优先级、cookie 恢复、展开过渡和拖动期间暂停测量回归：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/sidebar/header/harness-default-width.test.tsx
```

会话视图切换（Chat / Terminal）的纯逻辑与终端 WebSocket 客户端（URL 组装、控制帧解析、
二进制输入输出、退出与断开语义）使用 Node 测试和伪 WebSocket，不启动浏览器：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/session-view.test.ts agent-ui/tests/features/agent-message/terminal-session.test.ts
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/session-view-context.test.tsx
```

视图 context / Tab 的 jsdom 回归覆盖空白对话禁用、程序请求不能绕过、收到会话 id 后解锁、
“新对话”与关闭会话的终端重置，以及原生 /clear 重绑定保留视图。

终端按钮与 TUI → 气泡订阅的浏览器回归入口为
`/tests/features/agent-message/terminal-view-browser.html?zh&dark`。点击
**Simulate terminal exit** 后应显示 `PASS reopen pointer target: BUTTON`，再用鼠标点击
「重新打开」，确认连接计数增加且恢复「已连接」。追加 `&reduced-motion` 检查无动效分支。
追加 `&app` 使用真实 App 和隔离的 HTTP / WebSocket 样例：选择 Claude，在新对话中
确认 Terminal 禁用且连接计数为 0；勾选 `Hold Claude startup` 后发送首条消息，启动未确认时
标签仍禁用。点击 `Fail Claude startup` 后应保持禁用，重试并点击 `Complete Claude startup`
才解锁。曾打开终端后点击“新对话”，应回到 Chat、禁用 Terminal，连接计数不再增加。
常规双向同步检查不勾选 `Hold Claude startup`：
先从气泡发送首条中文，确认 `bubble subscriptions: 1`，再打开终端，应出现同一消息与回复。
终端输入中文并回车后切回对话，应显示用户消息和模拟回复；继续在两种视图
交替发送，确认消息计数每轮只增加 2，且发送按钮正常恢复。在终端输入 `/clear` 后，
终端保持选中且连接计数不变，切回气泡为空；继续发送应正常显示新轮次。
此页面不连接实际模型或写入用户会话。

追加 `&replay`（`?app&replay`）并点击 **Run terminal replay checks**，验证 TUI 内完成的
回复直接显示、完成事件尚未到达时已有文本也不重放、切回后的新文本仍流式展示，以及
反复切换不重启动画；应显示 `PASS 7 terminal replay checks`。
追加 `&reduced-motion` 检查无动效分支。

侧栏项目与 session 按最后更新时间排序：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/sidebar/content/session-projects.test.ts
```

在开发服务器打开 `/tests/features/sidebar/content/session-pin-browser.html`，点击
**Run session pin checks**，验证 `Tag / Pin / 更多` 顺序与 20px 尺寸、置顶与取消置顶
的中间帧、快速反向切换、跨分页的下移淡出与节点清理、两种菜单的 Pin 范围、滚动
偏移、长标题、焦点接续，以及有无置顶时的分区标题与 8px 间距。追加
`?zh&dark&reduced-motion&mobile=390` 检查中文深色、
减少动态效果与独立 390px iframe。点击 **Focus a pin for keyboard check** 后使用
真实 Space / Enter，应切换一次并保留焦点，Selected sessions 保持 0。
测试通过真实 Session context 与排序逻辑，所有 API 请求均由页面内存 fixture 拦截，
不读取或修改真实会话。

外部 MCP 工具名称解析、内置工具分流、流式输入、输出与错误、复制及中英文展示回归，
包含 Computer 工具统一图标、动作标题、参数细化、安装预览、未知工具展示及
原版 CUA 工具的动作标题、成功摘要与失败状态，
使用 Node/jsdom，不启动浏览器：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/mcp-tool-data.test.ts agent-ui/tests/features/agent-message/mcp-tool-item.test.tsx
```

助手 Markdown 文件链接使用 Node/jsdom 验证真实消息组件的历史 / 流式渲染、
标题和编码路径、历史消息中的引用式链接、表格、Workspace 打开与右键菜单、缺失文件，
以及原有 URL 清理和外链确认；不启动浏览器：
文件链接排版回归通过 Tailwind 编译真实 utility classes，使用 jsdom 检查正文及聚焦后的
display / white-space，并验证 Enter / Space 激活；不将 jsdom 当作像素布局验收。

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/sandbox-markdown-links.test.ts agent-ui/tests/features/agent-message/assistant-markdown.test.tsx
```

流式帧归并有两份实现：前端的 `agent-message/run-stream-reducer.ts` 用于实时视图，Runner 的
`core/thread/apply-stream-frame.ts` 用于会话快照，规则修改时两边同步。回归用 Runner 的
SessionStream 与真实 Pi 事件映射同时驱动两份实现，覆盖：工具调用 id 晚于块开始到达时
只保留一张工具卡片、流式工具输入的部分解析、后台任务更新只改动持有该工具调用的消息
（其余消息保持对象引用，不重新渲染）；不启动浏览器：

```text
SessionStream.publish(event) -> frame -> applyThreadStreamFrame -> 实时消息
                             -> snapshot().messages ------------> 两者的工具卡片一致
```

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/run-stream-reducer.test.ts
```

会话页头截断使用 Node 测试覆盖 160px 边界、后缀占位、不同字符宽度、组合字符与 emoji，
不启动浏览器：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/fit-session-title.test.ts
```

资源表单使用 jsdom 和 Node 测试验证分组选择 / 搜索、同名项目和完整路径、全局 / 项目
提交范围、自定义路径保留、请求头编辑、JSON 往返与测试 / 保存请求、单行分类数量提示、
中英文、空清单、重测失败与旧响应失效。同时覆盖 30 秒自动检测及可见性暂停、
版本 pill、工具参数类型 / 默认值 / 校验、字符串列表和实际提交入口，不启动浏览器：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/resources/resource-forms.test.tsx agent-ui/tests/features/resources/mcp-headers.test.ts agent-ui/tests/features/resources/resource-api.test.ts agent-ui/tests/features/resources/skill-upload.test.ts agent-ui/tests/features/resources/mcp-probe.test.tsx agent-ui/tests/features/resources/mcp-tool-form.test.tsx agent-ui/tests/features/resources/mcp-detail.test.tsx
```

用户消息折叠浏览器回归：打开
`/tests/features/agent-message/user-message-content-browser.html`，点击
**Run user message checks**。覆盖五行边界、右对齐和渐变遮罩、独立展开、半屏上限、
内部滚动与末行可达、滚动条留白、宽度变化、连续长字符串、附件、引用和错误消息。
追加 `?zh&dark&narrow&reduced-motion` 检查中文、深色、窄栏与减少动态效果；用真实
Tab / Enter / Space 验证按钮和滚动区域焦点，用滚轮检查气泡内部滚动。

用户消息刻度的成员、行高、当前气泡和跳转位移使用 Node 测试，不启动浏览器：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/user-message-rail.test.ts agent-ui/tests/components/motion/preview-rail.test.tsx
```

Mermaid 浏览器回归：打开 `/tests/components/ai-elements/mermaid-browser.html` 并点击
**Run Mermaid checks**。覆盖实际 SVG 渲染、单个键盘调整入口、Home 复位、100% 放大与焦点返回、
异步模块拒绝、源码复制与局部错误恢复。追加 `?zh&dark` 验证中文提示与深色主题。
代码块与 A2UI 对话回归同时检查导出副本的尺寸、原滚动位置和表单间距。
从仓库根目录运行消息组件及 Markdown 预览回归。

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/*.test.ts agent-ui/tests/features/agent-message/*.test.tsx agent-ui/tests/features/files/preview/relative-markdown-links.test.tsx
```

审批与问答浏览器回归：打开 `/tests/features/agent-message/interaction-browser.html`，
点击 **Run interaction checks**。使用真实 App 和隔离的 WebSocket/HTTP 样例，覆盖
等宽替换、单选 / 多选 / 自定义文本、整体折叠和题号 / 答案保留、取消自动翻题、
收起时的提交状态与错误提示、下一张请求自动展开、等待确认、失败重试、草稿恢复、审批队列、
跳过和断线重连，避免访问真实模型。追加 `?zh&dark&reduced-motion`，并使用 390px
视口检查中文、深色、减少动态效果和窄屏；**Show question / Show tool approval**
可单独查看卡片。用真实 Tab / Enter 验证选择与翻题。
**Show answered** 展示已回答摘要；检查包含收起 / 展开时与 Trace 工具行左边缘对齐、
中性外框与状态图标、最长文本决定宽度、Markdown 引用与行内格式、CSS 回答前缀、
问题间空白间距和窄屏无横向溢出，以及斜向柔边显隐与外框缩放同步、所有中间帧
正文都在外框内、末尾无回弹和连续切换可反向。
同时验证单行 / 多行 ChatComposer 聚焦前后边框和阴影一致，以及历史快照中的
结构化问答逐题显示，不退回英文工具回执。
相关数据和连接测试包含在下方 Agent message 的 `*.test.ts` 命令中。

用户消息吸顶与 Workspace 边距回归打开
`/tests/features/agent-message/interaction-browser.html?pinned`，点击 **Run pinned question checks**。
使用 1150px 桌面和 390px 手机视口，追加 `&zh&dark&reduced-motion` 切换中文、深色与减少动态效果。
检查吸顶前后配色、单行高度、引用与附件、原文展开、返回原消息、桌面首次点击文件预览和分栏对齐。

吸附遮罩时序回归入口为 `/tests/features/agent-message/sticky-freeze.html`，点击
**Run sticky freeze checks**。检查函数 `runStickyFreezeChecks` 使用真实 React 提交，
受控 DOM 几何和延迟的 IntersectionObserver，亦可在 jsdom 中调用；覆盖历史滚动
恢复后首帧前出现统一玻璃、原生吸附边界、流式状态交接、展开后的精确高度、
旧气泡前景裁切、卸载与 StrictMode。
Node 入口：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/sticky-freeze.test.ts
```

Trace 分组和工具图标识别回归从仓库根目录运行

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/trace-groups.test.ts agent-ui/tests/features/agent-message/tool-icon-kind.test.ts
```

在 `agent-ui/` 运行 `npm run dev -- --host 127.0.0.1`，打开
`/tests/features/agent-message/trace-groups-browser.html` 并点击 **Run checks**。
覆盖单工具升级、详情保留、连续文本、自动压缩与等待续答时隐藏操作栏、轨道、
连续调用间的滚轮保留、Swap 圆弧轨迹、文字不倾斜和前一项淡出、单图和组图等高贴边、
信息按钮切换与收起、子 Agent 分组、MCP 遮罩加载、完成时的动效连续性、历史工具组
展开和收起，以及并发调用、Codemode 嵌套调用和本轮结束时的图标切换。
还检查独立 Bash、分组后的静态 Bash、主聊天和子 Agent 滚轮及展开行的图标尺寸，
快速连续插入时滚轮最多三行、收起后隐藏的转圈停止、重新展开后 Read 详情保持打开。
Application Control 覆盖技能、普通工具与 MCP 的三色图标，检查仅当前项的两条信号弧播放动效。
Computer Use 覆盖两种技能名，检查仅当前项的圆点与涟漪播放动效，历史项和减少动态效果时只显示实心点。
另用 390px 宽度和 `?dark&reduced-motion` 验证窄屏。

图片工具卡片浏览器回归：在 `agent-ui/` 运行
`npm run dev -- --config tests/features/agent-message/image-tools-browser.config.ts --host 127.0.0.1`，
打开 `http://127.0.0.1:5175/tests/features/agent-message/image-tools-browser.html` 并点击
**Run image tool checks**。独立服务使用自己的依赖缓存和合成图片，覆盖加载、
生成占位、原始错误、预览重试、灯箱关闭及焦点恢复，同时覆盖 image_read 的信息按钮、
图上输入与图下输出、相对路径、混合图片组的选择切换、Edit 的原图选择、并排 / 滑杆模式、键盘端点、运行中转为
完成、对比图片重载、图片上方文件名链接、Read / Edit 的图标映射、MCP 别名、末项完成后的持续扫描，
横图 / 竖图 / 小图的自适应宽度、消息及并排列宽约束、单像素正反向拖动与裁切同步，
以及 Bash / shell 的终端图标、暂停和恢复、滚出与返回、命令图标、技能专属图标和工具帧带解码。追加 `?zh&dark&reduced-motion`
检查中文、深色和图标的减少动态效果分支；使用 390px 视口及真实 Tab / Enter / Esc
检查窄屏与键盘操作。数据回归包含在 Agent message 的 `*.test.ts` 命令中。

Edit 组件行为也可独立通过 jsdom 验证，包含原图 / 结果文件名链接打开正确的
Workspace 路径、并排 / 对比的中文标签、50% 边界、快速正反向拖动时标签与手柄同步、
明度过渡的 CSS 配置及键盘操作（从仓库根目录运行；不代替真实浏览器的动效观感验收）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/image-edit-tool-item.test.tsx agent-ui/tests/features/agent-message/image-tool-data.test.ts
```

工具行状态（2026-11-15）：执行成功不附加勾号、成功图标或完成徽标；失败时工具名、
文件名、输入摘要和元信息统一显示错误红色，并在文本后添加红色填充圆形、叉形镂空的
错误图标；叉形区域真实透明，透出所在表面。原有工具图标、展开箭头和操作按钮保持原色。运行中、暂停、取消和未知
状态保留现有反馈。错误图标带本地化的可访问名称及 `sr-only` 文案。

```text
运行中 -> 工具名称 + 内容 + 原有运行指示
成功   -> 工具名称 + 内容
失败   -> [原色工具图标] 工具名称 + 内容（红色文本） (x) [原色展开箭头]
```

规则覆盖普通工具、MCP、Codemode 及嵌套模型调用、图片、Skill、文件读写、Canvas、
白板，以及 Agent / Workflow / 后台任务工具入口。工作流展开后的阶段进度、计数和
导航状态保留原有语义。FileRead / FileDiff 显式接收 `error`，调用层不再把失败折为完成。
各入口只在工具标题区域设置 `data-tool-status`，用 `data-tool-text` 标记文本容器；共享
CSS 仅以 `--tool-error-foreground` 覆盖这些文本与链接悬停色，不改变图标或展开输出。
末尾错误图标复用 `ToolResultStatusIndicator`，大小为 14px，同样读取该文本色 token；通过 Lucide
图标工厂生成单个 `fill="currentColor"`、`fill-rule="evenodd"` 的圆形与叉孔路径，
不使用背景色覆盖来模拟镂空。
浅色为 `oklch(0.55 0.2 20)`，深色复用 `--status-error`；在聊天与工作区表面验证文字
对比度至少 4.5:1。原有展开、复制、预览、运行动态效果及减少动态效果设置保持可用。

浏览器回归：打开 `/tests/components/agents/tool-status-browser.html`，点击运行检查；
追加 `?zh&dark&reduced-motion`，并在 390px 视口验证状态切换、重试、深浅主题、
真实文件链接和悬停、对比度及窄屏。DOM 回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/canvas-tool-item.test.tsx agent-ui/tests/features/agent-message/task-tool-status.test.tsx agent-ui/tests/features/agent-message/mcp-tool-item.test.tsx agent-ui/tests/features/agent-message/codemode-tool-item.test.tsx agent-ui/tests/features/agent-message/image-edit-tool-item.test.tsx
```

Agent 步骤长输入回归：打开 `/tests/components/agents/tool-result-browser.html`，点击
**Run step overflow checks**。覆盖真实主聊天消息与 Workspace Agent 过程视图、
长命令、短标题、Read / Edit 文件标题、inline 文件链接的字母下伸部分、悬停滚动、
离开复位、触摸、展开操作及既有受控跑马灯。Bash 覆盖两行预览、五行内滚动、
收起复位、命令和输出分开复制以及长输出滚动时的按钮定位。
追加 `?zh&dark&reduced-motion` 并使用 390px 视口检查窄屏和减少动态效果；
用真实 Tab / Enter 验证展开操作，标题及过程视口均不应产生水平滚动。

目前没有前端全量自动化测试命令，也没有仓库级 formatter。
`lint` 对应 `oxlint .`，`build` 对应 `tsc -b && vite build`，以
[package.json](../agent-ui/package.json) 为准。下列测试均从仓库根目录运行；
引用 Runner 的 tsx/loader 的命令要求 `services/agent-runner/ts/` 已安装依赖。

Composer Git 分支状态：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/session-git-indicator.test.tsx
```

覆盖新草稿、运行完成 / focus / 会话切换刷新、过期请求、非 Git 目录、错误重试、
中英文 detached HEAD 文案、视图隐藏与页面恢复可见。
长分支布局可在完整页面样例
`/tests/features/agent-message/terminal-view-browser.html?app&reduced-motion&git-branch=feature/long-branch-name-for-responsive-layout`
验证；加 `zh&dark` 检查中文 / 深色，390px 宽度检查名称截断与上下文环不重叠。

Agent data / composer / attachments：

```sh
node --import ./services/agent-runner/ts/node_modules/tsx/dist/loader.mjs --test agent-ui/tests/features/agent-message/agent-tool-data.test.ts
node --test agent-ui/tests/features/agent-message/composer-attachments.test.ts agent-ui/tests/features/agent-message/composer-primary-action.test.ts agent-ui/tests/features/agent-message/slash-command-envelope.test.ts agent-ui/tests/features/agent-message/composer-slash-command.test.ts agent-ui/tests/features/agent-message/composer-mention.test.ts
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/message-attachments.test.ts
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/thread-turns.test.ts agent-ui/tests/features/agent-message/snapshot-messages.test.ts agent-ui/tests/features/agent-message/thread-file-paths.test.ts
```

项目目录浏览器回归：在 `agent-ui/` 运行 `npm run dev`，打开
`/tests/features/project-directory/project-directory-browser.html`，点击
**Run project directory checks**。使用真实 App 组件与隔离的目录 / 会话 / 上传 / WS
模拟，覆盖两个入口、懒加载与键盘展开、路径错误和重试、新建重名及自动选择、
草稿和上传保留、图片粘贴后的缩略图 / 上传 / 发送及草稿保留、首条消息 cwd / 附件 / 分组、
已有项目新对话、关闭后过期响应、
焦点恢复、嵌套弹窗背景模糊与关闭恢复、弹窗溢出，以及选择器、主文件浏览器和 Workspace 的根目录范围、深层导航、
祖先目录补载、面包屑和越界输入；长目录滚动检查吸顶行贴合顶部、各层保持选中背景、缩进区域
不透明、滚动区与吸顶行底色一致、两侧无额外留白，以及返回顶部后恢复正常背景。
被吸附祖先遮挡的折叠目录不应出现吸附高亮。
追加 `?dark=1&zh=1` 检查深色与中文；追加 `&manual=1`
用于桌面 / 移动端视觉和真实 Tab、方向键、Enter、Esc 检查。模拟接口不访问真实
目录，不启动模型请求。视觉检查需将鼠标停留在吸顶目录行上滚动，确认悬浮时仍保持
选中底色，并在移出鼠标后保持一致。

文件树范围、扁平行 / 钉住计算与宽度测量回归：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/file-browser/file-browser-scope.test.ts agent-ui/tests/features/file-browser/file-tree-rows.test.ts
node --test agent-ui/tests/features/file-browser/file-tree-content-width.test.ts
```

文件浏览器布局回归使用本地 Vite 和内存 Git 样例。安装 Runner 的 npm 依赖后，在
`agent-ui/` 启动 `npm run dev`，另在仓库根目录运行下列命令。可通过 `VITE_URL`
设置本地服务地址，通过 `CHROME_PATH` 指定 Chrome 或 Chromium。覆盖浅色、深色、
减少动态效果、地址栏原位淡入淡出、窄栏浮层、分栏与悬浮切换及中途反向、收起时跨过
断点、键盘焦点、筛选与定位、切换模式及关闭文件。

```sh
node agent-ui/tests/features/file-browser/file-browser-layout.mjs
```

视频预览回归在临时目录启动 Runner、Vite 和无头 Chrome，使用本机 FFmpeg 生成样片。
需安装前后端依赖，FFmpeg 需支持 libx264、AAC 和 libvpx。可用 `CHROME_PATH` 指定
支持 H.264 的浏览器，`VIDEO_SHOTS` 可指向已有的截图目录。仓库根目录运行以下命令。

```sh
(cd agent-ui && ../services/agent-runner/ts/node_modules/.bin/tsx tests/features/file-browser/video-preview.mjs)
(cd services/agent-runner/ts && TMPDIR=/tmp npx vitest run tests/integration/transport/http/user-files.test.ts tests/integration/transport/http/resources.test.ts tests/integration/transport/http/model-assets.test.ts tests/unit/infrastructure/filesystem/node-user-file-system.test.ts)
```

文本与视频预览响应映射、超限提示的中英文渲染，以及消息文件链接存在性批量查询回归：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/file-browser/file-preview.test.tsx agent-ui/tests/features/files/file-existence.test.ts
```

后端 `POST /api/sandbox/files/exists` 的单元与 HTTP 集成用例包含在 Runner 的 `npm test` 中。

验证在线编辑时，在开发工作区打开 DOCX、XLSX、PPTX 样例，分别修改段落、单元格和
文本框。保存后重新打开，检查内容写入原件。也可在编辑期间用另一个标签页修改同一
文件并先保存，确认后保存的一方可以下载修改副本，磁盘仍是先保存的版本。

Office 预览的选区坐标、文本边界、CSV 编码与格式路由回归：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/files/preview/document-selection.test.ts agent-ui/tests/features/files/preview/office-selection.test.ts agent-ui/tests/features/files/preview/spreadsheet-model.test.ts agent-ui/tests/features/files/preview/csv-cell-values.test.ts
```

表格悬浮框的空单元格、合并单元格、冻结窗格裁剪与 RTL 几何回归：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/files/preview/xlsx-hover.test.ts
```

DOCX / PPTX 批注的真实源定位、单元格与父表格拾取、合并 / 跨页归属，
以及 Office 注解序列化、版本、坐标系及无效引用回归：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/files/office-assist/docx-element-picker.test.ts agent-ui/tests/features/files/office-assist/pptx-element-picker.test.ts agent-ui/tests/features/agent-message/file-annotation.test.ts
```

从仓库根目录验证 Office 差异定位、重排、格式和插入删除。第二条命令使用临时
Runner 工作区、Vite 和 Chrome 检查三种格式的自动刷新、渐变中间帧与多处高亮顺序、
XLSX 工作表增删与键盘切换、缩放与滚动位置、草稿保护、断线恢复、窄屏和减少动态效果。
可用 `CHROME_PATH` 指定 Chrome，可用
`OFFICE_TEST_PORT` 修改默认端口 18729。

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/files/office-preview/*.test.ts
(cd agent-ui && ../services/agent-runner/ts/node_modules/.bin/tsx tests/features/files/office-preview/live-office-browser.mjs)
```

HTML finder 的定位、Shadow DOM、失效、消息输入校验与注解序列化回归：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/files/html-assist/*.test.ts agent-ui/tests/features/files/html-assist/*.test.tsx agent-ui/tests/features/files/element-assist/*.test.tsx agent-ui/tests/features/files/preview/html-preview-sandbox.test.ts agent-ui/tests/features/agent-message/file-annotation.test.ts
```

在 `agent-ui/` 运行 `npm run dev` 后打开
`/tests/features/files/html-assist/html-assist-browser.html`。该页使用真实 RichFilePreview、
共享询问组件与 Composer，以及内存 HTML，拒绝真实 API / 模型请求。
本地 Playwright 检查器使用独立临时浏览器，仅访问本地测试页面；显式提供独立安装的
Playwright 与 Chrome / Chromium 路径，无需向产品增加测试依赖：

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs CHROME_PATH=/absolute/path/to/chrome TEST_URL=http://127.0.0.1:5173/tests/features/files/html-assist/html-assist-browser.html node agent-ui/tests/features/files/html-assist/html-assist-browser.mjs
```

覆盖普通预览点击、协助模式阻止网页按钮误触、悬停 / 锁定、询问输入、编号、重复项、
单项删除、清空、批量插入且不发送、引用回放与关闭、Shadow DOM、透明交互遮罩、
禁用按钮、Alt 父级、外点、目标失效、滚动与模式 / 文件 / 隐藏切换。
设置 `REDUCED_MOTION=1` 并在 `TEST_URL` 加 `?dark` 检查深色与减少动态效果。
源码与 iframe 运行时测试分别负责定位和边界；DOM 模拟不替代真实浏览器验证。

在开发服务器打开 `/tests/features/files/office-assist/office-assist-browser.html`，点击
**Run Office Agent Assist checks**，使用真实预览与 Composer、内存文件验证悬停、
点击元素直接展开输入并固定目标、Alt 选整表后放开 Alt 点击仍保持整表、空单元格、
取消 / 确认、编号、文件 / 模式切换后清空、隐藏 / 重开及卸载 / 重挂载无残留、清空、
批量插入与单次撤销。**Hide preview / Show preview** 与 **Unmount preview / Remount preview**
可单独复现文件浏览器生命周期。
**Select paragraph** 可显示候选外框，继续手动体验输入；追加 `?dark&zh` 检查中文深色。

交互验收使用实际文件预览的“批注”模式：悬停段落 / 图片 / 表格及空单元格，
Alt 悬停选择整表；点击当前元素或询问按钮后检查输入立即展开、原外框固定，放开 Alt
点击不重选单元格。检查 × / 外点取消且同一点击不新建草稿、Escape / IME、保存后的编号与计数。
连续确认多条后检查单条删除不重排、重复元素编号，滚动与缩放后外框仍对齐。
切换文件 / 预览模式 / 工作区 Tab、隐藏或卸载文件浏览器后应清除批次与输入，重开无残留，
下一条编号为 1。检查清空同时取消输入并归零，下一条重新编号；“添加到聊天”保留现有草稿、
按编号插入完整引用与问题，且不自动发送；成功清空批次、失败保留批次。
点击已插入的 Office 引用检查滚动与高亮，文件版本变化时应提示而非套用旧框。
单元测试中的 DOM 模拟不代替这一真实 Canvas / 排版验收，不需要重复扩大全量测试范围。

在开发服务器打开 `/tests/features/files/preview/office-browser.html`，点击
**Run Office preview checks**，可检查真实 DOCX / XLSX / PPTX / CSV 渲染、选区 / 公式 /
复制、悬浮单元格 / 合并区域不改变选区和公式栏、工作表切换、损坏文件提示及卸载时的 Worker 释放。CSV 样例包含引号内逗号 / 换行
和中文；DOCX 样例包含文本、表格和分页。追加 `?dark` 可检查深色主题的行号 / 列标对比度。
点击 **Run spreadsheet checks** 可仅检查 CSV 超大选区取值、公式栏展开 / 滚动和窄栏工作表标签。
点击 **Run formula bar checks** 可仅检查短文本选字、自适应浮层高度和长文本点击展开。
样例在内存生成，不访问用户文件。
使用鼠标在 DOCX / PPTX 批注与 XLSX / CSV 内容区检查自定义光标，移至询问输入、
公式栏、工具栏及行列 resize handle 时应恢复原生指针；普通 DOCX / PPTX 预览不替换光标。

文件选区输入交互：打开 `/tests/features/files/selection/selection-actions-browser.html`，
点击 **Run selection input checks**。覆盖单行输入胶囊与圆形保存按钮、多条暂存和整批加入聊天、
自动焦点、整体视口避让、原生输入导航、
长文字滚动、IME / Escape、外点关闭、输入期间源码选区高亮保持及清理，
以及 XLSX / CSV 的选区和公式保留；点击选中后继续悬浮其他格，输入内容、焦点和浮层锚点不变。
可使用 **Select fixture** 手动体验输入，追加 `?zh` 显示中文。
完整页面中，箭头和 Enter 应只暂存批注。底栏「添加到聊天」应将已确认的引用和评论插入 Composer，保留已有草稿，
并等待手动发送；检查源码行号、XLSX 工作表与范围、CSV 地址，以及发送前后的行内引用。
源码选区在末尾换行处锚定当前行末尾：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/files/selection/source-selection-anchor.test.ts
```

选区角色与范围、浮层定位、文件引用、`file_annotation` 字段与嵌套围栏、
引用协议与截断、编辑器插入 / 删除 / 撤销、
剪贴板（截图 / 多图片 / 图片附带 HTML 与 URL、草稿和选区保留）、IME、发送清空、
历史只读展示和完整原文 Tooltip 回归。
DOM 用例使用 jsdom 模拟事件，不承担浏览器布局或视觉验收：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/quote-selection.test.ts agent-ui/tests/features/agent-message/message-select-action.test.ts agent-ui/tests/features/agent-message/file-annotation.test.ts agent-ui/tests/features/agent-message/composer-editor-state.test.ts agent-ui/tests/features/agent-message/composer-editor.test.tsx
```

后端文件系统与 HTTP 回归覆盖 1–3 MiB、3 MiB 边界、UTF-8 字节数、无扩展名文本、
二进制分类与超限后的下载，包含在 Runner 的 `npm test` 中。

长会话回归在开发服务器打开 `/tests/features/agent-message/thread-loading-browser.html`，
点击 **Run thread loading checks**。文件检查保持待定，检查首片、提问索引、自动补齐、
末条回复持续可见、离屏代码原文、跳转时保留选区和取消选择后恢复高亮。

CodeBlock 自动换行浏览器回归：在开发服务器打开
`/tests/components/agents/code-block-browser.html`，点击 **Run code block checks**。
覆盖顶部留白、短内容 / 双向滚动的末行与滚动条间距、状态图标、长行 / 连续长字符串、原始行号与复制内容、各代码块独立切换、流式追加与完成、
受控状态、窄栏及高亮缓存淘汰。追加 `?dark=1&zh=1` 检查深色与中文。用 Tab 聚焦自动换行按钮，
按 Space / Enter 检查键盘切换和 inset 焦点框。

悬浮提示计时回归：打开 `/tests/components/ui/tooltip-browser.html`，点击
**Run tooltip checks**。使用真实计时检查首次 1s、跨组件连续切换、400ms 重置、
短暂悬浮取消、嵌套提示，以及按钮和 Popover 的组合行为；追加 `?dark=1` 检查深色主题。
文件链接追加覆盖检查完成后首次悬停、检查期间悬停、文件不存在、缓存命中、再次悬停
及点击打开 Workspace，使用隔离的文件预览响应。`#deferred` 区块模拟未 armed 的消息：
无 Tooltip 根、悬浮不出现提示、点击保留、arming 后焦点回到同一触发元素、随后 hover 打开。
使用真实 Tab 聚焦按钮，确认提示立即出现，再按 Escape 关闭；程序调用 `focus()`
不会在所有浏览器中切换键盘输入模式，因此这两项单独用真实按键验证。

文件树浏览器布局和交互检查：在 `agent-ui/` 运行 `npm run dev`，打开开发服务器上的
`/tests/features/file-browser/file-tree-browser.html`，点击 **Run file tree checks**。
细节见 [file-tree-performance.md](file-tree-performance.md)。

Skills / MCP 来源过滤及文件树辅助逻辑：

```sh
node --import ./services/agent-runner/ts/node_modules/tsx/dist/loader.mjs --test agent-ui/tests/features/resources/resource-api.test.ts agent-ui/tests/features/resources/skill-upload.test.ts
```

Skill 折叠树浏览器回归：在开发服务器打开
`/tests/features/resources/skill-tree-browser.html`，点击 **Run skill tree checks**。
覆盖按需加载、共享请求缓存、独立折叠、键盘操作、错误重试、窄栏和移动端文件选择。

Skill 页面性能与预览复用检查：打开
`/tests/features/resources/skill-page-performance.html`，点击 **Run skill page profile**。
默认使用固定的 8 个 Skill 样例，记录页面进入、首次预览、切换和缓存返回的
React 提交耗时 / 帧间隔；检查预览 DOM 复用、最多保留三个预览、代码块滚入视口后的
高亮，以及按需加载语言后的主题与 Diff。追加 `?live=1` 可用当前 Claude 的真实列表复测（至少需要两个 Skill，
仅调用读取接口）。时间用于前后对比，不使用依赖设备性能的固定通过阈值。

Skill 页面分组、预览模式与开关闪屏回归：打开
`/tests/features/resources/skill-browser.html`，点击 **Run skill browser checks**。
使用隔离的网络和剪贴板样例，覆盖搜索展开边界 / 标题保留 / Esc 与聚焦、Skill 外层间距、初始折叠和 1:2 分栏、分组状态保留、
启停成功 / 失败的 DOM 与滚动保留、紧凑标签的高度稳定、绝对路径与复制、文本模式 / 高亮、二进制读取路径，以及 390px
iframe 中的移动端列表 / 文件 / 返回操作，不修改真实 Skill。
附加 `?reduced-motion=1&dark=1` 检查深色和减少动态效果。检查会逐帧采样启停时
右栏按钮及图标的透明度，覆盖保存成功、失败与重复点击；临时保存仍阻止重复操作，
仅真正不可用的操作采用禁用淡化样式。

PDF 阅读器回归使用本地 Vite 的 `/tests/features/files/preview/pdf-browser.html?auto`，
追加 `&dark` 检查深色。120 页内存文档覆盖宽窄工具栏、默认适宽、页面索引、
虚拟缩略图、取消与跳页、查找及跨宽度保持命中。940 × 640px 下应有 62 个刻度，
列表滚至末尾时完整显示 4 行。底部列表从首页开始，320px 宽显示 3 张完整缩略图，
390px 宽显示 4 张。检查结果显示 `Done` 即通过。
批注回归涵盖 IME、标记显隐、缩放与旋转、窄栏跨页选文、编号定位、保留草稿、
输入框挂载后批量插入和手动发送后的消息回跳。触屏另检查横向拖选、双击选词和纵向滚动。
PDF 引擎首次加载需要能访问 jsDelivr 上的 PDFium WASM。

Skill PDF 预览回归：打开 `/tests/features/resources/skill-pdf-browser.html`，点击
**Run PDF preview checks**。在内存生成有效单页 PDF，通过实际的 SkillContent 和
共享 PDF 查看器渲染，并检查二进制读取与源文件 Tab 禁用。

Pi 原生 MCP 模式使用 `/tests/features/resources/mcp-browser.html?pi&reduced-motion`；
详情中的“工具调用方式”对应原生 `exposure`（Codemode / 搜索后调用 / 直接调用），工具
开关只控制启用或隐藏。追加 `&mobile&zh&dark`，使用 390px 视口检查中文深色单列。
原生会话认证无法由独立检查器验证时显示“连接尚未验证”，保留 `/mcp` 操作提示。

MCP 页面的既有浏览器样例：打开 `/tests/features/resources/mcp-browser.html`，点击
**Run MCP browser checks**。使用隔离的服务、能力列表、网络及剪贴板样例，覆盖
搜索 / Esc 焦点、分组与范围选择器移除、分栏、紧凑工具栏、自动检测成功 / 失败时的
结果与滚动保留、防重复请求、Tab / 最近服务切换、复制配置、只读 / 禁用限制、
项目连接的 cwd、最近详情数量上限、服务 / 工具开关的成功与失败、停用后暂停探测与
保留工具选择，以及 390px iframe 的搜索、开关、Tab 和返回操作。
附加 `?reduced-motion=1&dark=1` 检查深色和减少动态效果；不会连接或修改真实服务。
该样例通过手动推进 30 秒检测计时器避免等待。Node/jsdom 回归覆盖自动检测、保存失败、
重复点击、停用状态、旧探测响应、表单类型与校验及详情到工具执行的集成行为：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/resources/*.test.ts agent-ui/tests/features/resources/*.test.tsx
```

详情测试仅跳过 CSS 模块导入；实际布局由上述浏览器样例验证。

用量页请求参数、热力图每日 / 每周 / 累计换算、区间预设与模型表行聚合：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/usage/usage-api.test.ts agent-ui/tests/features/usage/usage-model-table.test.ts
```

用量热力图浏览器回归：在开发服务器打开 `/tests/features/usage/usage-heatmap-browser.html`，
点击 **Run usage heatmap checks**。使用一年的合成数据与六个模型，覆盖面板 Tabs
的文案与 default 变体、模式切换选中项带滑块且列表透明、星期标签周一至周日、月份标签
在网格下方、当前月份保留且不越出网格、365 个单元、跨年不拆行、面板 Tabs / 模式 Tab
文字与网格两缘对齐、整块居中、每周整列同色、累计单调递增、切回每日恢复原色，以及
星期标签 10px / 月份 12px、揭示动效沿对角线推进且 1s 内结束、结束后单元恢复原尺寸与
透明度、悬浮单元的日期与
token 提示及离开后关闭、模型面板卸载热力图与模式切换、前 5 个模型 + 其他的六个系列且无图例、
12–13 个月份柱位、系列 token 和切回热力图的恢复，以及概览五张卡的顺序与桌面单行、缓存命中率 70%、会话卡「会话数，共计 N 轮」同样式且只在逗号后折行、五卡等宽等高且副行同基线、12px 内边距、副行的活跃天数 · 项目数、默认一年区间与
预设高亮、区间选择器跟随预设、7 天重请求与数值变化、
概览位于活动块上方、Gauge 图标、四个区间 Tab 以「自定义区间」结尾、日历 32px 日格、
打开 BeUI 区间日历并选完起止后高亮自动移到「自定义区间」、再选预设即回到预设、直接点「自定义区间」保留日期且不重新请求，
以及模型表的排序与「其他」行、26px 行高与右对齐、份额合计、色板对应和份额条终态宽度，
两个活动面板等高且切换后下方内容位置不变；
页面用同一份合成数据拦截 `/api/sandbox/usage/range`；追加 `?zh&dark` 检查中文与深色，`&panel=models` 直接打开模型面板，
`&auto` 在加载后自动运行。

Subagent 测试流客户端：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --test agent-ui/tests/features/resources/agent-resource-api.test.ts
```

测试继续放在 `agent-ui/tests/` 的对应目录中，遵守根 `AGENTS.md` 的测试组织要求。
只报告实际运行的检查；执行受阻时说明原因和未验证范围。后端测试及编译产物的
Pi MCP 生命周期探针仍由根 `AGENTS.md` 维护。

验证 Remote Computer 图标时，在 `agent-ui/` 运行 `npm run dev`，打开
`/tests/components/icons/remote-computer-icon-browser.html`。页面自动检查深浅色、尺寸、
多实例渐变、云朵浮动和减少动态效果，成功后显示 **PASS**。

Switch 浏览器回归：在 `agent-ui/` 运行 `npm run dev`，打开
`/tests/components/motion/switch-browser.html`，点击 **Run switch checks**。
再分别带 `?reduced-motion=1`、`?dark=1` 验证减少动态效果和深色样式。检查覆盖
受控状态、外部标签和内置标签激活、禁用、服务端等待、快速切换、按压缩放和释放。
运行后可用 Tab 聚焦 **Controlled switch**，按 Space 验证真实键盘激活。


### 后台任务与会话连接（2026-09-10）

当前聊天连接使用 `/api/sandbox/agent/ws/session` v2，`run.completed` 只结束对应回复。
后台任务通过 `background-task-store.ts` 更新原工具卡、Tasks & Activity 和侧栏计数。
输入框只由模型生成状态控制；后台卡提供独立停止和输出预览。
任务通知与其续答按实际消费顺序放回启动任务的 assistant 气泡；通知是可点击的独立
组件，图标统一使用 Lucide `BellDot`；同一气泡只保留一组复制 / 分支操作。Agent 启动卡不再叠加重复的任务状态卡。
点击通知打开 Workspace 对应 Agent 的“输出”页，正文取自该条原生通知的 `result`。
后续真实用户消息仍保持独立。桌面沿用右侧 Workspace，窄屏沿用 Workspace 抽屉。
`absorbed_mid_turn` 批次在实际消费位置显示为独立 assistant turn：先显示同批通知，
再追加主 Agent 的续答；之前的回复在原位置结束。实时流与历史回放使用相同的
`turnId`，不拆分 SDK 执行或改变输入框忙碌状态。Workspace 跨 turn 关联通知与
原启动 Agent，点击仍打开该次通知的实际输出。

```text
Session WebSocket -> run.* -> assistant message / composer
                  -> task.* -> original tool card -> stop
                            -> Tasks & Activity / sidebar count
                  -> task.delivered -> notification + continuation in launch bubble
                                     -> click -> Workspace Agent / Output
                  -> absorbed batch -> new turn: notifications + continuation
                                     -> click -> same Workspace Agent / Output
```

任务状态与通知组件复用 Badge / Button，状态与通知出现时为 150 ms 透明度变化，减少动态效果时立即更新。
窄屏操作允许换行，状态文本保留；未知任务不显示运行计数或停止按钮。
接口、持久化和重连语义见 [后台任务协议](background-tasks.md)。

从仓库根目录运行相关前端数据测试：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/*.test.ts
```

### Pi Codemode 调用详情（2026-10-13）

按已确认线框，Codemode 复用现有过程中的 `ToolResult`，在同一卡片内显示
MCP 子调用、图片模型结果和分类结构化结果。子调用通过 `parentToolCallId`
归属到最近的 Codemode；它与 subagent 通道独立，缺失父项的调用仍单独可见。
代码默认折叠，模型调用展示 provider/model、状态和耗时；生成图片复用
`ImageToolPreview` 与灯箱，同一持久化图片不重复显示。历史摘要被截断时明确标注。

```text
Codemode [状态]
├─ JavaScript [展开代码]
├─ MCP 服务:工具 [状态] -> 输入 / 输出 / 结构化结果
├─ 图片模型 provider/model [状态] -> 图片预览 -> 灯箱
└─ 分类模型 provider/model [状态] -> JSON 结果
```

沿用共享工具卡的状态、展开/收起动效及减少动态效果设置；不新增页面。
数据与组件回归（仓库根目录）：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/agent-message/codemode-data.test.ts agent-ui/tests/features/agent-message/codemode-tool-item.test.tsx
```

浏览器验证复用上面的 `image-tools-browser.config.ts` 隔离图片服务，打开
`http://127.0.0.1:5175/tests/features/agent-message/codemode-tools-browser.html`。
点击 Start calls / Complete calls 检查运行到完成；展开 JavaScript 与 MCP 子行，
确认 JSON 结果、图片灯箱、取消行和历史摘要提示。追加 `?zh&dark&reduced-motion`
及 `&mobile=390` 的真实 390px iframe 检查中文、深色、减少动态效果和无横向溢出。


### Whiteboard（2026-11-13）

按确认的视觉样张与后续入口调整，Agent Workspace 增加「白板」Tab，展示完整
React Flow 画布并实时接收 Agent 绘制。工具卡片保持单行，不提供折叠展开；点击
历史卡片打开相应白板，实时工具调用自动打开白板 Tab。文件浏览器也识别
`*.board.json`，源码和下载内容跟随预览收到的最新快照。
Workspace 白板的懒加载由共享 `PreviewRendererBoundary` 隔离；模块或渲染失败时
只在白板面板显示本地化错误与「刷新页面」，聊天和其他 Workspace 操作保持可用。
刷新由用户点击触发，不自动重载；React.lazy 已缓存的导入失败需要重新加载文档。

```text
工具行「打开预览」 -> 白板面板 -> Suspense -> WhiteboardRenderer
                       |
                 加载 / 渲染异常
                       v
             局部提示 + 刷新页面；聊天仍可交互
```

浏览器回归入口 `/tests/features/workspace/whiteboard-preview-browser.html` 使用真实工具行、
Workspace 和白板 Renderer，接口与 WebSocket 使用隔离数据。正常打开须出现 React Flow
节点；拦截白板 renderer 模块请求以模拟导入失败时，局部提示、刷新按钮和聊天交互
仍可用。追加 `?zh&dark` 验证本地化错误。

白板与 HTML Canvas 复用普通工具行的状态规则：运行指示保持原样，成功不附加状态标记，
失败时工具名与文件名使用主题适配的错误红色，文本后显示镂空错误图标；左侧工具图标
保持原色，并保留屏幕阅读器状态文案。
失败时不把原始错误 JSON 或堆栈作为独立正文，也不另放进悬浮提示。
失败项不提供预览操作。

```text
[白板] 文件名 (x)         <- 失败：图标原色、文本红色、末尾镂空错误图标
[白板] 文件名 打开预览    <- 成功：无额外状态标记
```

白板统一保存在 `<cwd>/.whiteboard/<当前会话ID>/`。文件名由 Agent 根据内容主题
生成并通过必填的 `path` 显式传入，例如 `login-flow.board.json`；后续修改复用
同一路径，没有默认文件名。工具输入的短路径相对该会话目录；实时导航、历史恢复和
工具卡片使用同一规则解析，完成结果使用 Runner 返回的规范化绝对路径。
实时事件尚无会话 ID 或有效路径时不打开猜测白板。每个会话可有多个白板文件，
Workspace 记住各会话当前查看的一个路径；不同会话使用相同文件名时也分别保存。
左上角以当前文件名作为下拉切换器，列出当前 session 目录及子目录中的全部
`.board.json` 文件，仅显示去掉 `.json` 后缀的文件名（如 `login-flow.board`）；完整路径作为悬停提示区分同名文件。首次进入、
切换路径、展开菜单和首次收到已保存的新白板版本时刷新目录，revision 0 的占位
快照不会提前消耗刷新机会，旧 session 的响应不会覆盖当前列表。没有已选文件时
打开目录中的首项；手动切换不重播绘制。加载中或文件失败时也保留文件切换入口。

```text
Agent 工具调用 -> 单行工具卡片 -> Agent Workspace [白板]
                                      |
                                      v
                    文件名切换 / 状态 / 适应画面 / 缩放 / 删除 / 下载
                    React Flow：绘制、移动、调整大小、编辑
```

下载菜单位于删除按钮右侧，提供 PNG 与 PDF。导出整个白板内容范围并保留元素
当前显示状态，不受当前缩放或平移影响；绘制中的内容使用完成态快照，导出不推进
直播动画。临时绘制框、笔尖、工具栏、小地图与选区不进入文件。PDF 使用按白板
宽高比生成的完整单页，四周留白，不按 A4 切片，超大画布等比缩小以避免页面裁切。

```text
宽屏：[flow.board v] [状态]            [适应] [− 100% +] [删除] [下载 v]
                                                               PNG / PDF
窄屏：[flow.board v] [状态]
      [适应] [− 100% +] [删除] [下载 v]
      +----------------- 白板画布 -----------------+
```

画布采用 `@xyflow/react`。八种元素和十二种形状的具体字段、持久化、协作上下文和
沙箱协议见 [whiteboard](architecture/whiteboard.md)。无常驻外轮廓、明度渐变、锐利
接触阴影，数据库和队列保留完整椭圆端面边线。新 Agent 元素沿路径绘制并显现填色
和文字；整体绘制速度为原来的 1/2（时长加倍），笔迹、箭头、标签及提示框保持同步。
历史快照和用户修改不重复进场。Workspace 按会话及文件路径记录已展示内容；切到其他
Tab 后再由 Agent 自动打开同一文件时，不重播整板，首次打开未展示的新文件仍可播放
首个快照。合并节点时保留 React Flow 的测量数据，避免无关内容更新或某个元素绘制
结束导致连线卸载重建；节点改尺寸仍由 ResizeObserver 更新端口。
每批新增 ID 按动画时间错开 70ms，上限 700ms；半速下实际为 140ms、1.4s，没有同时
绘制数量上限。减少动态效果时立即显示。窄 Workspace
容器保留相同操作，按容器宽度紧凑排布。

连线使用固定种子的 Rough.js 笔迹，同一元素重渲染时不随机变化；对齐端口之间
保留轻微弧度，同侧端口保留回流路线。箭头和标签随笔迹进度出现。手绘笔迹使用
D3 Catmull–Rom 曲线连接采样点，支持样张中的橙色下划线、圈注和紫色波浪线。
连线标签使用不透明的卡片底色，标签层始终位于连线之上，包括节点选中或拖动时。

新元素实际开始绘制时显示临时协作提示：外围是 `rgb(96,165,250)` 虚线框和同色
6% 不透明度的淡蓝填充。右下角使用 [Animate UI Cursor](https://animate-ui.com/docs/primitives/animate-ui/cursor)
的光标及跟随标签，标签显示 `Bambuddy`，浅色模式为白字，深色模式为 `#071e40`。
光标固定在外框当前右下角，标签保持画布坐标中右移 16px、下移 24px 的偏移；
外框、光标和标签同帧更新，不增加弹簧滞后或独立进场缩放。不再显示左上角 Tab。
外框固定左上角，从 16 × 16px
沿对角线展开到完整边界；有路径的元素跟随实际笔迹进度，表格、文字与 HTML 跟随
当前显现动画的整体进度。只缩放外框及填色，虚线线宽、光标尺寸和标签字号保持稳定；
暂停、减速、重播时同步，完成后移除。
表格在同一轮追加行时，从当前外框尺寸继续展开，不因新行动画重新计时而回缩。
节点、手绘笔迹和连线均使用画布覆盖层；连线框覆盖完整曲线及标签，HTML 和表格不会裁剪
提示框，框也不接收鼠标或键盘事件。等待队列中的元素不提前显示；该元素全部 CSS
动画完成后移除，包括箭头标签和表格最后一行。状态栏与实际动画同步，删除、切板、
取消和减少动态效果不会留下提示框。提示仅存在于客户端，不写入 `.board.json`。

```text
         + - - - - - - - - - +
         :  淡蓝底 / 绘制元素  :
         + - - - - - - - - - +  ↖ Cursor
                                  [Bambuddy]
等待 -> 动画开始 / 左上角小框 -> 随进度向右下展开 -> 所有动画完成 / 移除提示
```

使用本地受控 Cursor 适配，坐标由绘制进度对应的 MotionValue 驱动，仅保留淡入。
在 Motion 的 update 阶段采样实际笔迹并更新外框，光标与标签在同一帧完成位置渲染，
暂停、seek、变速时均保持同步；不监听或隐藏用户的真实鼠标。偏移使用画布坐标，
缩放时不会混用屏幕坐标。

回归从仓库根目录运行：

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --tsconfig agent-ui/tsconfig.app.json --test agent-ui/tests/features/whiteboard/*.test.ts agent-ui/tests/features/agent-message/whiteboard-tools.test.ts agent-ui/tests/features/agent-message/canvas-tool-item.test.tsx agent-ui/tests/features/file-browser/file-preview.test.tsx agent-ui/tests/features/workspace/workspace-whiteboard-navigation.test.tsx
```

浏览器检查：启动前端开发服务后打开
`/tests/features/whiteboard/whiteboard-browser.html`，点击 **Run whiteboard checks**。
**Stream Agent drawing** 逐批演示绘制；`?dark&narrow` 检查深色和窄容器。
**Preview drawing frames** 暂停在绘制中途，便于检查虚线框、淡蓝底和右下角光标。
检查包含曲线路径、回流方向、新笔迹实际绘制进度，以及提示框的开始/结束、延迟、
对角缩放与笔迹逐帧同步、光标跟随右下角、标签固定偏移及尺寸、用户鼠标保持正常、
回流曲线与标签边界、HTML/表格裁剪、长表格最后一行、删除、取消和重置清理。
同一绘制 cue 中追加表格行后，提示保留到新行完成；窄高角色形状也验证超出节点
尺寸的真实轮廓仍被完整包围。同一元素替换为新 revision 的 cue 时重新绘制，
延迟期间隐藏旧框，旧 cue 完成不会提前清除新 cue。
浏览器模拟 `prefers-reduced-motion: reduce` 后再运行相同检查，验证立即显示结果且无提示框。

导出回归打开 `/tests/features/whiteboard/whiteboard-export-browser.html`，点击
**Run export checks**。页面生成 PNG/PDF 下载链接与图片预览，检查负坐标、四角
标记、超框图形、回流线、HTML 当前状态、内部滚动状态和绘制中导出。追加 `?dark`
检查深色，`?huge` 检查超大画布等比缩小及 PDF 单页尺寸上限；下载 PDF 后用
`pdfinfo` 和 `pdftoppm` 确认单页及四周内容完整。
