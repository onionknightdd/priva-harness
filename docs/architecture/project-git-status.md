# 当前项目 Git 状态

Composer 下方展示所选工作目录当前 checkout 的分支。读取不依赖 Claude / Pi、
session id 或模型调用，新对话也可使用；会话列表中的历史 `git_branch` 保持原语义。

```text
Draft / active session cwd
          |
          v
useProjectGitStatus -> GET /api/sandbox/git/status?cwd=...
                                  |
                                  v
                         GitStatusReader
                                  |
                                  v
                         NodeGitStatusReader
                         directory -> Git HEAD
```

`cwd` 必填且为绝对目录。后端解析真实路径，检查目录位于 `WORKSPACE_DIR` 内；
越界的符号链接也会被拒绝。响应设置 `Cache-Control: no-store`：

```json
{
  "cwd": "/workspace/project/src",
  "root": "/workspace/project",
  "branch": "main",
  "commit": "a1b2c3d"
}
```

- 普通分支返回 `branch` 与至少 7 位的唯一短 `commit`；未提交的初始分支 `commit=null`。
- Detached HEAD 返回 `branch=null` 和短 `commit`。
- 非 Git 工作树（包括 bare 仓库）返回 `root/branch/commit=null`。
- 子目录和 linked worktree 由 Git 自己解析，不假设 `.git` 是目录。
- 缺失或不合法的 query 返回 422，非绝对路径 / 非目录返回 400，越界 / 无权限返回 403，
  目录不存在返回 404，Git 未安装返回 503，其他读取失败返回 500 和可重试的说明。

Git 通过 `execFile` 参数数组执行，不经过 shell；每条命令限制为 3 秒和 64 KiB 输出。
仅查询仓库根目录、符号 HEAD 和 commit，不扫描工作区改动、不操作远端、不修改仓库。
子进程清除会覆盖仓库位置的 Git 环境变量，防止 runner 的启动环境覆盖请求的 `cwd`。

前端在打开会话、切换目录、运行开始 / 结束、窗口 focus、页面恢复可见和手动重试时读取。
聊天和详情都隐藏时暂停请求。切换会话时保留同目录的分支，换目录则立即隐藏旧分支。
两种情况下都会取消过期请求并忽略迟到结果。
读取失败显示可重试状态，不当作非 Git 目录隐藏，也不继续显示旧分支。
没有持续轮询：外部终端切换分支后，在上述刷新时机更新。

在 `services/agent-runner/ts/` 运行接口集成测试：

```sh
TMPDIR=/tmp npm test -- tests/integration/transport/http/git-status.test.ts
```

测试使用临时真实仓库，覆盖首次提交前、分支切换、子目录、detached HEAD、worktree、
非仓库、bare 仓库、目录校验、符号链接、Git 环境隔离、缺少 Git 与损坏的仓库。
前端验证命令与布局见 [前端规范](../front-end-desgin.md#development-and-verification)。

## 会话详情的工作树摘要

```text
当前会话 cwd -> useProjectGitStatus
                |-- 详情已收起 -> GET /api/sandbox/git/status  -> 输入框分支
                +-- 详情可见   -> GET /api/sandbox/git/summary -> 输入框分支 + 详情卡
                                       |
                                       +-- status --porcelain=v2 --branch -z
                                       +-- diff --numstat -z <HEAD 或空树>
                                       +-- 未跟踪文本文件 -> 新增行
```

`GET /api/sandbox/git/summary?cwd=...` 复用文件浏览器的仓库校验、只读命令和取消机制。
摘要与 Git 变更页都覆盖当前目录所在的整个工作树。此接口无须读取提交历史或传输文件内容。
会话详情展开、Git 操作完成和分支状态刷新时重新读取，输入框和卡片共享结果。
首次发送与会话 ID 绑定使用同一个 `conversationKey`。收起时切回轻量查询。
切换同一工作目录内的会话会触发新请求，刷新期间保留该目录已有的统计。
工作目录、仓库、分支和提交均未变时，重新展开也会先保留上次统计，再原位更新数字。
切换目录时立即隐藏上一份统计，取消旧请求。

- `cwd / root / branch / commit` 与仓库接口一致，`commit` 为完整 SHA。无仓库时 `root=null`。
  `upstream / ahead / behind` 来自本地跟踪状态，不访问远端。
- `files` 是 Git 状态中的变更记录数，`conflicts` 为其中未解决的冲突数。
  同一条记录可同时有暂存和未暂存修改。增删行以实际工作树相对当前提交的净变化计算，
  未产生首次提交时使用本仓库的空树。重命名启用 Git 检测。只发生重命名或在工作树撤回
  暂存编辑时，净行数可以为零。
- `additions / deletions` 仅累计文本行。未跟踪文件最多检查前 128 项，每个上限 256 KiB，
  跳过符号链接和二进制内容。超出数量或大小上限时 `partial=true`，文件总数仍完整。
  没有可统计的文本时两项为 `null`。变更行显示完整数字或紧凑数字，悬停可读精确值。

在 `services/agent-runner/ts/` 中使用临时 Git 仓库验证。

```sh
TMPDIR=/tmp npx vitest run --maxWorkers=1 --testTimeout=30000 tests/integration/transport/http/git-repository.test.ts tests/integration/transport/http/git-status.test.ts
```

## Workspace / 文件浏览器的 Git 双视图

两个入口共用仓库视图与 API，展示整个仓库当前的工作区、暂存区与历史，而非某个
Agent 会话产生的修改。原有 Composer `GitStatusReader` 接口仍只做轻量 HEAD 读取。

```text
Agent Workspace ─┐
                 ├─ Files / Git shared view
文件浏览器 ──────┘          │
                            ├─ repository → 分支 / 上游 / 变更分组
                            ├─ history (all/current, search) → commit → files / first-parent diff
                            ├─ diff → HEAD / Index / Working tree / commit
                            └─ action + expectedBranch + expectedCommit
                                         │
                              GitRepositoryService
                                         │
                              NodeGitRepositoryService
                                         │
                       workspace boundary + literal Git arguments
                                         │
                         common Git dir mutation queue → Git
```

新增接口均位于 `/api/sandbox/git/`，响应 `Cache-Control: no-store`：

- `GET repository?cwd=...` 返回根目录、当前分支、完整 commit SHA、upstream、remote、
  `remotes`、ahead/behind、进行中的 merge/rebase/cherry-pick、变更与本地/远端分支。
  `changes` 保存 index/worktree 两列状态；同一文件可同时有已暂存与未暂存改动。
  `branches[].commit` 为分支指向的完整 SHA，用于标注提交图；省略 `origin/HEAD` 等符号引用。
- `GET history?cwd=...&scope=all&skip=0&limit=50` 默认读取 HEAD、所有本地分支和本地已有的
  远程跟踪分支可达的提交，不自动 Fetch，不包含仅由标签、stash 等引用可达的提交。
  `scope=current` 只遍历 HEAD（包括合并历史），HEAD 尚无提交时该范围为空。
  `git log --date-order` 保证子提交先于父提交，每页默认 50 条，最多 100 条。
  可选 `search` 是最多 256 字符的单行文本，在分页前对提交标题和正文作不区分大小写的字面匹配。
  `commits[]` 只返回 id、shortId、parents、subject、authorName、authoredAt。正文只随详情返回。
  `parents` 保存实际父提交 SHA，搜索结果不保证父提交也在结果内。
- `GET commit?cwd=...&commit=<SHA>` 返回提交正文、作者、时间、父提交与改动文件的统计。
  Merge 提交统一与第一父提交比较；根提交与空树比较。
- `GET diff?cwd=...&path=<仓库相对路径>&area=staged|unstaged|untracked|commit` 返回 patch、
  两侧文本、标签、binary/truncated 标志；`area=commit` 还需要 `commit=<SHA>`。
  文本单侧最多 256 KiB，patch 最多 512 KiB，超出明确标记 truncated；二进制不返回源码。
- `POST action` 必须携带 `cwd`、`expectedBranch`、`expectedCommit` 与 `action`。
  操作为 `stage`、`unstage`、`commit`、`switch`、`create-branch`、`set-upstream`、`fetch`、`pull`、`push`；
  按操作传入 `paths`、`message`、`branch`、`startPoint`（commit SHA）或 `remote`。
  `paths` 只传所选 change 的当前 `path`，重命名两侧由后端根据 index 状态处理。
  响应为以仓库根目录刷新后的 `repository` 和操作说明 `message`，即使切换分支删除了
  请求的 cwd 子目录也可以返回成功状态。

### Git 视图的读取与刷新

```text
GET + AbortSignal -> verified repository context -> git subprocesses
    repository  -> status v2 + refs + remotes + branch config
    history     -> log summaries
    commit      -> resolved SHA -> bounded details cache
    diff        -> status or commit details -> blobs + patch

POST action -> mutation queue -> validated HEAD -> command -> snapshot
    success -> origin uses snapshot -> other views refresh
    failure -> origin and other views refresh
```

- GET 断连后取消该请求的 Git 子进程。POST 不受页面导航影响。每次请求都验证仓库边界，
  不跨请求缓存工作区、索引和分支状态。
- 仓库快照使用 `status --porcelain=v2 --branch` 读取 HEAD、领先落后数和双列改动。
  工作区单文件 Diff 按字面路径查询，暂存区保留完整的已跟踪文件状态以识别重命名。
  `cat-file --batch -Z` 用 NUL 分隔对象请求、头和数据，支持路径中的换行符。
- 提交详情按仓库根目录和解析后的完整 SHA 复用，最多 16 项。超过 2,000 个文件
  或名称、统计、标题和正文共超过 256 Ki 字符的详情不进入缓存。读取文件前仍单独校验路径。
- 批量暂存和取消暂存用路径索引定位变更，每批最多并行校验 32 个文件，全部校验通过后
  使用 `--pathspec-from-file=- --pathspec-file-nul` 一次提交给 Git。

### 写操作与边界

```text
Action
  │
  ├─ resolve cwd / repository root / Git dirs inside WORKSPACE_DIR
  ├─ acquire queue keyed by common Git dir (linked worktrees share refs)
  ├─ re-read HEAD and branch → mismatch: 409 + refresh instruction
  ├─ validate selected paths / branch / configured remote
  ├─ execute one noninteractive Git command
  └─ return fresh repository state → release queue
```

cwd、仓库根目录、Git directory 和 common directory 都必须位于真实 `WORKSPACE_DIR`
边界内；文件路径禁止绝对路径、`..`、`.git` 与逃逸符号链接。删除文件会校验仍存在的
父目录。Git 参数使用 `execFile` 数组与 `--literal-pathspecs`，不经 shell；清除可覆盖
仓库位置的继承 Git 环境。Git 子进程本地操作超时 15 秒，远端操作超时 60 秒，普通输出
最多 4 MiB；远端使用非交互认证、SSH batch mode，不弹出编辑器。错误保留可操作的
Git 说明，并脱敏 URL 中的用户名/密码。

- 暂存/取消暂存只修改 index；支持未创建首个提交的仓库，不删除工作文件。
- 提交仅使用已暂存内容，保留配置的作者身份与 hooks。缺少身份、冲突、hooks 或签名失败
  直接报告错误；rebase / cherry-pick 须先在终端完成。
- 分支切换不强制覆盖修改；远端分支首次切换使用 tracking branch。
- `set-upstream` 的 `branch` 只接受现存的远程分支名；要求当前为已有提交的本地分支。
  使用完整 `refs/remotes/` 引用更新当前分支的 upstream，避免同名本地分支歧义；
  不切换 HEAD、不修改 index 或工作文件，也不执行远端网络操作。
- Pull 只允许干净工作区、有 upstream 的分支，使用 `--ff-only --no-rebase` 且禁用自动
  stash。分叉返回错误，保留本地 HEAD；Fetch 可能已经更新远端引用。
- Push 显式发送当前 HEAD 到配置的 upstream 分支；未配置 upstream 时要求选择已配置
  remote 并设置 tracking。不 force push、不 mirror、不附带 tags。
- 非仓库返回空仓库状态；bare 仓库没有可浏览的工作树。其他读/写失败不会伪装成空状态。
- 队列协调本 Runner 进程的请求，外部终端仍由 Git index/ref locks 协调。操作前核对
  HEAD/branch 防止用户对旧 checkout 操作；对远端超时应先刷新核实结果再重试。

从 `services/agent-runner/ts/` 执行：

```sh
TMPDIR=/tmp npm test -- tests/integration/transport/http/git-repository.test.ts tests/integration/transport/http/git-status.test.ts
```

测试创建独立临时真实 Git 仓库和本地 bare remote，覆盖未出生分支、暂存/取消暂存、
提交、两侧内容、空/二进制/大文件、重命名/删除、分页、跨分支历史与搜索、detached HEAD、worktree、
合并冲突、第一父提交 diff、workspace/path 边界、旧 HEAD、Git 环境隔离、缺少身份、
Publish / Fetch / Pull / Push、远端 tracking branch 和非快进拒绝；不操作用户仓库。
