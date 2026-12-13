# 验收与交付

## 选最小检查

| 目的 | 调用 | 证据与边界 |
| --- | --- | --- |
| 语法、结构、引用 | `validate({projectId, expectedRevision, mode:"lint"})` | 快速静态检查，不启动浏览器 |
| 字幕、布局、遮挡、运行异常 | `validate({projectId, expectedRevision, times:[1.2,3.5]})` | 按严重程度看 `issues` 中的文件、选择器、秒数、越界像素与建议。检查 `checked`、`browserSkipped` 和 `truncated` |
| 核对一个细节 | `snapshot({projectId, expectedRevision, seconds:3.5})` | 一张 JPEG，适合小字、边界和关键帧 |
| 跨场景或转场 | `review({projectId, expectedRevision, times:[0.4,2.9,3.1,5]})` | 一张拼图，按返回的时间从左到右、从上到下看 |
| 成片有问题 | `diagnose({projectId, exportJobId})` | 当前阶段、耗时、失败原因、规格、技术检查和下一步。不会重新渲染 |

省略 `times` 默认抽样六处，可传 1 至 9 个秒数，范围为零到片尾之前。结合实际时长选关键动作、最长文字、转场两侧和结尾。检查文字可读性、出界、漂移和意外黑帧。动态布局的有意遮挡要结合画面判断。转场或黑场本身并不意味着出错。

截图和拼图默认取已保存的源码。检查成片时传该工程的 `exportJobId`，版本按该任务核对，不能用后来修改的工程代替。仅审已有视频时不新建、不切换预览、不发起导出。模型不能接收图片时，源码用 `validate`，已有导出任务用 `diagnose`，指出需目视确认的具体时刻。技术检查、抽样看图、完整观看和听音分别说明，不能从有音轨推断内容和同步。

例如提示 4.2 秒 `#footer` 底部越界，先在对应文件定位该元素，核对画布和布局，修改后复测 4.2 秒及相邻时刻。无需生成整片、搭测试页或查引擎源码。

## 交付成片

1. 使用最新预览回执。没有可靠版本时再读工程。调用 `export_request({projectId, requestId, expectedRevision: revision, versionId: currentVersionId, audio})`。有声要求选 `required`，无声要求选 `silent`，其余选 `optional`。声音必须在时间轴中落实，策略只用于检查。
2. 保存 `job.id`。间隔数秒后用 `get_project({projectId, exportJobId: job.id})` 查 `exportJob.state`，等待较长时降低频率。断开后用 `view:"exports"` 确认已有任务。不要通过 shell 轮询。进行中遇到 `EXPORT_BUSY` 或 `INSPECTION_BUSY` 时等待原任务完成。
3. `pending`、`running`、`cancelling` 都是进行中。用户要求取消才用 `export_cancel({projectId, jobId: job.id, requestId})` 并核对终态。`cancelled` 后停止。
4. `failed` 或异常缓慢时调用一次 `diagnose`。区分静态错误、渲染、输出和技术验证。只有找到原因、修复且仍需要成片时才提交新的导出。重复失败保留诊断并说明阻塞，不增加重试或绕开任务。
5. `completed` 后确认版本、文件名和技术验证状态。需要视觉核验且支持看图时用 `review({projectId, exportJobId: job.id})`，有疑点再定点核对。告诉用户从工作台下载，不把媒体字节、绝对路径或整份检查日志塞进消息。

## 版本恢复

用 `list_versions({projectId})` 按需翻页，核对用户指定的版本和 `restorable`。调用 `restore_version` 传工程 ID、目标 `versionId`、最新 `expectedRevision`、`expectedVersionId` 和新的 `requestId`。恢复产生新版本，随后打开预览。
