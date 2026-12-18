# bwrap 隔离层接口设计

2026-12-18 · 常驻沙箱与执行记录评审稿，尚未实现。配套 [OpenAPI 3.1](../api/bwrap-sandbox.openapi.yaml)

**启动后 bwrap 常驻。创建时用 `retain_content` 决定停机后能否复用沙箱。**
两种模式下，同一次启动中的命令都共享工作区和后台服务。单条命令结束或客户端断线不会立即停机。
沙箱销毁后，命令参数、执行结果和输出独立保留 **30 天**。

```text
create -> upload -> start -> running (exec A, exec B, ...)
                                 |
                         stop / idle timeout
                                 |
          retain_content=true    |    retain_content=false
                 +---------------+-------------+
                 v                             v
          stopped + files                  deleting
           |         |                         |
           start     +------ DELETE ---------->+
                                               v
                                      sandbox destroyed
                                               |
                                   execution history (30d)
```

| 操作 | `retain_content: true` | `retain_content: false` |
| --- | --- | --- |
| 创建 | 分配工作区，允许先上传再启动 | 同左。初始 `stopped` 不触发销毁 |
| 手动停止、空闲停机 | 回收进程，保留 ID 和工作区，可再次启动 | 销毁沙箱及工作区，原 ID 不能再启动 |
| 有效期结束 | 按建议保留 1 小时只读下载窗口，然后销毁 | 到期直接销毁，无下载窗口 |
| 主动 `DELETE` | 立即开始销毁，跳过只读期 | 立即开始销毁 |
| 销毁后 | 执行记录可查 30 天 | 执行记录可查 30 天 |

只在 `POST /sandboxes` 接受该布尔字段。建议必填，缺失、传字符串或尝试在启动、停止、续期和执行请求中覆盖均返回 422。
服务端在创建时保存策略，详情与列表原样返回。更换策略须创建新沙箱。

**要保留产物文件，`false` 模式下必须在停止前下载。** 工作区包括上传文件、生成文件和用户写入的配置。
停止总会释放进程、临时 HOME、`/tmp` 和内存。保留工作区不会恢复 shell 状态或服务连接。

| 对象 | 标识 | 有效范围 |
| --- | --- | --- |
| 沙箱 | `sandbox_id` | 归属、运行策略和工作区，直到销毁。ID 永不复用 |
| 本次运行环境 | `sandbox_id + generation` | 每次启动分配新编号，同次启动共享命名空间和回环端口 |
| 执行记录 | `sandbox_id + execution_id` | 记录所属启动编号、命令、结果和输出，跨启停可读，销毁后仍可按原 ID 查询 |

## 沙箱生命周期

### 状态转换

```text
create -> stopped --start--> starting --ready--> running
                                |                   |
                                +--- stop / loss ---+
                                          |
                   true  -> stopping -> stopped -> start again
                   false -> deleting

TTL + true:   stopped or stopping after cleanup -> expired -> deleting
TTL + false / DELETE:                          any state -> deleting
deleting -> sandbox_destroyed_at -> 30 days -> history_expires_at
```

| 状态 | 含义 | 文件操作 | 启停和执行 |
| --- | --- | --- | --- |
| `stopped` | 已有工作区，没有运行进程。新建时 `generation=0` | 可读写 | 可启动，执行返回 409。`true` 重复停止返回 200，`false` 显式停止会销毁 |
| `starting` | 已预留容量，正在创建并检查隔离环境 | 暂停新传输 | 重复启动返回 202，可停止，禁止执行 |
| `running` | 本代运行环境已就绪 | 无活跃命令时可读写 | 可并行执行至配置上限。重复启动返回 200，可停止 |
| `stopping` | 已关闭执行入口，等待全部进程回收 | 暂停新传输 | 重复停止返回 202，启动和执行返回 409 |
| `expired` | 执行权限已到期，保留期内可取回成果 | 只允许列目录和下载 | 禁止启动、续期、写入和执行，返回 410 |
| `deleting` | 已撤销工作区访问，正在回收资源 | 不可用 | 可查询沙箱与记录、重试销毁，禁止启动及提交新命令 |

表中重复操作假设命中当前代。任意状态均可主动删除。销毁完成后，沙箱详情返回 410，历史读取接口仍可用。
创建同步完成，只有工作区可用后才返回 201。分配失败释放预留资源，不发布半创建的沙箱。
已受理的启动失败或运行环境丢失时，建议按同一策略回收。`true` 经过 `stopping` 回到 `stopped`，`false` 进入 `deleting`。
受理前拒绝启动不改变已有工作区。回收未确认时禁止重新启动。

`stop_reason` 在首次创建、启动和正常运行时为 `null`。手动停止、空闲停止、启动失败和运行环境丢失分别为
`user_request`、`idle_timeout`、`start_failed` 和 `runtime_lost`。由这些原因触发自动销毁时保留原原因。
到期触发的回收记 `expired`，主动删除记 `deleted`。

### 到期和空闲

| 时间 | 建议值 | 到点发生什么 |
| --- | --- | --- |
| `timeout_ms` | 每条命令默认 30 秒，最长 1 小时 | 只结束该命令及其子进程，命令记 `timed_out` |
| `idle_timeout_seconds` | 默认 300 秒 | 自动停机，按创建时的策略保留或销毁沙箱 |
| `expires_at` | 从创建起默认 1 小时，含续期在内最长 24 小时 | 禁止启动、写入和新执行，停止活动命令，按策略进入只读期或销毁 |
| `purge_at` | `true` 为 `expires_at + 1 小时`，`false` 为 `expires_at` | 计划销毁工作区的时间。停机或主动删除可提前触发销毁 |

以下时间线以 `retain_content: true` 为例。执行记录的 30 天独立从实际销毁完成时起算。

```text
07:00      07:02         07:07         07:30               08:00      09:00
create --> last exit --> idle stop --> start + long job --> expired --> purge
|<------------------ execution lease -------------------->|<-- RO -->|
```

- 进入 `running` 或最后一条命令结束时设置 `idle_deadline_at`。有非终态命令时置空，长任务没有输出也算活跃。其他状态该字段均为空。查询、文件传输、SSE 心跳不刷新空闲计时，避免监控程序让运行环境一直驻留。
- 只有显式续期会改变 `expires_at` 和 `purge_at`。到期前提交绝对 UTC 时间，必须晚于原值且不超过创建后 24 小时。相同目标值重试返回 200，缩短或超过上限返回 422。续期不改变已提交命令的超时，也不唤醒沙箱。
- 所有入口按服务端时钟检查期限，后台清理延迟不能延长权限。到期和续期按提交顺序裁决，`now >= expires_at` 时拒绝续期。只有保留工作区且仍处于只读期时，才在进程回收后开放下载。已到 `purge_at` 直接进入删除，绝不重新开放下载。
- 监督进程在执行节点独立计时，即使 HTTP 服务断开也要按已确认的期限停机。续期时更新监督进程的截止时间，确认成功后再返回 200。无法保证按期停止时应拒绝启动或续期。
- 示例中 07:07 自动停机后仍能上传文件。07:30 重启并提交一条超时为 1 小时的命令。保持原期限，它最晚在 08:00 被停止。若 07:55 将沙箱有效期延至 09:00，则这条命令最晚在 08:30 超时，文件清理时间变为 10:00。

## 调用示例

示例将三行文本去重排序，再用第二条命令计数。这里使用一次性沙箱，下载完产物后停机销毁。

```text
create(false) -> upload -> start -> sort -> wc -> download -> stop -> destroyed
                   |                 |       ^       ^                    |
               input.txt -------> result.txt +-------+             history (30d)
```

```ts
const { id } = await client.create({
  profile: 'linux-offline', retainContent: false, ttlSeconds: 3600,
}, createKey)
let runtime
try {
  const box = await client.get(id)  // 也可在另一个已授权的进程中按 ID 取回
  await box.files.upload('input.txt', new TextEncoder().encode('pear\napple\npear\n'))
  runtime = await box.start(startKey)
  const job = await runtime.exec({
    argv: ['sort', '-u', '-o', 'result.txt', 'input.txt'],
    timeoutMs: 30_000,
  }, sortKey)
  const result = await job.wait()
  if (result.status !== 'exited' || result.exitCode !== 0) {
    throw new Error(result.stderr || result.status)
  }
  const count = await runtime.exec({ argv: ['wc', '-l', 'result.txt'] }, countKey)
  const lines = await count.wait()
  if (lines.status !== 'exited' || lines.exitCode !== 0) {
    throw new Error(lines.stderr || lines.status)
  }
  console.log(lines.stdout)  // 2 result.txt
  await saveLocally(await box.files.download('result.txt'))  // apple\npear\n
} finally {
  if (runtime) {
    await runtime.stop()  // 创建时指定 false，停止即销毁
  } else {
    await client.destroy(id)  // 取回、上传或启动失败，尚未取得运行句柄
  }
}
```

四个 `Key` 各自独立，重试复用原键。`client.get(id)` 只读取。`box.start()` 等到指定代进入 `running` 才返回运行句柄，
`runtime.exec()` 和 `runtime.stop()` 自动带上该代编号。`stop()` 按固定策略等待停机或销毁完成，`job.wait()` 等待命令终态。
`saveLocally` 消费完下载流。需要复用工作区时，创建传 `retainContent: true`，停机后保存 `id`，业务结束再调用 `destroy`。

## HTTP 接口草案

前缀为 `/api/isolation/v1`。下表以 `S` 表示 `/sandboxes/{sandbox_id}`，以 `E` 表示
`S/executions/{execution_id}`。完整字段和约束见 [OpenAPI 3.1 草案](../api/bwrap-sandbox.openapi.yaml)。
JSON 字段用 snake_case，TypeScript 示例用 camelCase。时间统一为 RFC 3339 UTC。

| 能力 | 方法和路径 | 调用约定 |
| --- | --- | --- |
| 创建 | `POST /sandboxes` | 提交 `profile` 和 `retain_content`，返回 201、状态为 stopped 的 Sandbox 和 Location |
| 列表 | `GET /sandboxes` | 只列当前身份仍可查询的沙箱 |
| 获取 | `GET S` | 返回状态、启动编号、期限和活跃命令 ID 列表，无副作用 |
| 启动 | `POST S/start` | 携带幂等键，无请求体。202 返回 starting，已就绪返回 200 |
| 停止 | `POST S/stop` | 只提交 `{"generation":1}`。202 返回 stopping 或 deleting，已停止返回 200，已按策略销毁返回 204 |
| 续期 | `PATCH S` | 仅提交新的 `expires_at`，200 返回更新后的 Sandbox |
| 销毁 | `DELETE S` | 202 表示已阻止新工作并开始清理，204 表示清理完毕 |
| 列目录 | `GET S/entries?path=input` | 返回单层相对路径、类型和普通文件大小，默认根目录 |
| 上传 | `PUT S/files?path=input.txt` | 原始字节流，创建 201 或替换 200，返回路径、大小、SHA-256 和 ETag |
| 下载 | `GET S/files?path=result.txt` | 原始字节流，带 Content-Length、ETag、attachment、nosniff 和 no-store |
| 删除文件 | `DELETE S/files?path=input.txt` | 指定当前 ETag，仅删除一个普通文件，204 |
| 执行 | `POST S/executions` | 提交启动编号和参数。受理后返回 202、Execution 和 Location。断线不取消 |
| 历史 | `GET S/executions` | 按创建时间倒序列出摘要，销毁后仍可按原沙箱 ID 查询 |
| 状态与结果 | `GET E` | 200 返回命令参数、状态、结果与输出预览。可带 `wait_ms` 等待终态 |
| 实时输出 | `GET E/events` | SSE 订阅或重放标准输出、标准错误和结束事件，按 Last-Event-ID 续读 |
| 原始输出 | `GET E/output?stream=stdout` | 命令结束后流式下载原始字节，`stream` 必选 stdout 或 stderr |
| 取消 | `POST E/cancel` | 202 已请求停止，已经结束时 200 返回原终态。可重复调用 |

所有请求通过 HTTPS 传递 `Authorization: Bearer …`，服务校验凭证后再按资源鉴权。
列表接收 `limit` 和不透明 `cursor`，返回 `{items, next_cursor}`，末页游标为 `null`。
游标须绑定当前身份、父资源和筛选条件。未知输入字段一律拒绝。

### 创建与获取

```http
POST /api/isolation/v1/sandboxes
Idempotency-Key: 4e5ff92d-452a-4bdb-bc91-e34587fedaf0
Content-Type: application/json

{"profile":"linux-offline","retain_content":true,"ttl_seconds":3600,"idle_timeout_seconds":300}
```

```json
{
  "id": "sbx_01KXYZ",
  "status": "stopped",
  "generation": 0,
  "profile": "linux-offline",
  "retain_content": true,
  "created_at": "2026-12-18T07:00:00Z",
  "expires_at": "2026-12-18T08:00:00Z",
  "purge_at": "2026-12-18T09:00:00Z",
  "idle_timeout_seconds": 300,
  "idle_deadline_at": null,
  "stop_reason": null,
  "active_execution_ids": []
}
```

示例省略认证头。建议首个配置 `linux-offline` 提供基础 Linux 工具、固定 PATH 和独立网络命名空间，
无外部网络访问。需要联网调用模型时另行评审受控出口和凭证代理，不能直接沿用 PoC 的共享网络。

创建、启动和提交命令均要求 `Idempotency-Key`。服务以身份、操作、父资源和键为范围，原子保存请求摘要、资源 ID 和适用的启动编号。
先检查幂等记录，再判断繁忙。相同输入重试取回同一 ID 的当前状态，参数变化（包括切换 `retain_content`）返回 `409 idempotency_conflict`。
去重信息与历史同时过期。销毁后重放创建、启动或提交命令的请求返回 410，原命令结果通过历史接口读取。已接收但结果未知的命令禁止自动重跑。

### 启动、停止与续期

保留工作区时，同一个 ID 可以多次启动。

```text
POST S/start  (key A)          -> 202 starting #1
GET  S                         -> 200 running  #1
POST S/stop   {"generation":1} -> 202 stopping #1
GET  S                         -> 200 stopped  #1
POST S/start  (key B)          -> 202 starting #2
POST S/stop   {"generation":1} -> 409 stale_generation
GET  S                         -> 200 running  #2
PATCH S       {expires_at}     -> 200 running  #2
```

只有从 `stopped` 受理的新启动才把 `generation` 加一。并发启动复用同一次尝试。重放旧启动键不会再次拉起进程。
若同一代已经停止，原启动键返回 200 和当前状态。若已切换到新一代，原启动键、旧代的停止和新提交的旧代命令均返回 `409 stale_generation`。
沙箱尚存时，已受理命令的幂等重试仍取回原执行。历史和取消按执行 ID 精确定位，不会转发到新代。

启停请求返回 202 后轮询 `GET S`，同时核对代号、状态和 `stop_reason`。等待启动时遇到停机、到期、删除或代号变化即停止等待，向上层报告原因。
重启等价于停止完成后用新键启动。续期请求示例为 `PATCH S` 携带 `{"expires_at":"2026-12-18T09:00:00Z"}`。
上例的 `purge_at` 同步更新到 10:00 UTC。一次性沙箱则为 09:00 UTC。只允许在有效期内且未进入删除时提交。

一次性沙箱走同一个停止接口。收到 `202 deleting` 后，轮询得到 `410 sandbox_gone` 表示销毁完成。
在记录保留期内重试相同代的停止请求，销毁中返回 202，完成后返回 204。无需额外发送 DELETE。

```text
POST /sandboxes {"profile":"linux-offline","retain_content":false} -> 201 stopped
POST S/start -> running -> exec -> download result.txt
POST S/stop {"generation":1} -> 202 deleting
GET  S                       -> 410 sandbox_gone
GET  S/files?path=result.txt  -> 410 sandbox_gone
GET  S/executions            -> 200
GET  E                       -> 200
GET  E/output?stream=stdout   -> 200
```

### 上传与下载

假设 `SANDBOX_URL` 是创建响应中 Location 对应的完整 HTTPS 地址。上传示例产生 16 字节文件。

```sh
printf 'pear\napple\npear\n' | curl --fail-with-body -i -X PUT \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/octet-stream' -H 'If-None-Match: *' \
  --data-binary @- "$SANDBOX_URL/files?path=input.txt"
```

```text
PUT input.txt  + If-None-Match: *   -> 201 + ETag
PUT input.txt  + If-Match: <etag>   -> 200 + new ETag
PUT input.txt  + If-Match: <stale>  -> 412
GET result.txt                      -> 200 + ETag + bytes
```

首次上传的 ETag 是 `"75958312421078ccfd8429baef465e023fabe17bc40719095f12f2130d96e786"`。
客户端默认只新建（`If-None-Match: *`），覆盖时用 `If-Match` 传上次读取的强 ETag，包含双引号。
上传必须二选一，删除必须带 `If-Match`。缺少条件返回 428，版本不符返回 412，两个条件并存返回 422。
语义参见 [HTTP 条件请求](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1)。
请求与下载内容均为 `application/octet-stream`。服务端不做内容转换。允许上传时创建缺失的父目录。
上传响应丢失时可读取当前文件核对摘要，禁止无条件覆盖。目录分页不承诺跨写入快照。

### 执行与结果

沿用排序示例，以下请求发生在第一次启动成功后。第二次启动时调用方应使用新的 `generation`。

```http
POST /api/isolation/v1/sandboxes/sbx_01KXYZ/executions
Idempotency-Key: 4d998156-a89f-447d-9418-b8ddcdc1fd46
Content-Type: application/json

{"generation":1,"argv":["sort","-u","-o","result.txt","input.txt"],"timeout_ms":30000}
```

按参数数组启动，服务不拼 shell 字符串。若运行时包含 shell，有通用执行权的用户可主动运行它。
`cwd` 是工作区内已有目录的相对路径，默认工作区根。V1 关闭 stdin，不暴露交互终端、挂载和任意环境变量。
程序访问文件的权限覆盖整个沙箱工作区，改变 cwd 不会缩小权限。

下例是查询执行详情得到的成功终态。客户端先判断 `status`，再判断 `exit_code`。

```json
{
  "id": "exe_01KABC",
  "sandbox_id": "sbx_01KXYZ",
  "generation": 1,
  "argv": ["sort", "-u", "-o", "result.txt", "input.txt"],
  "cwd": null,
  "timeout_ms": 30000,
  "status": "exited",
  "created_at": "2026-12-18T07:01:00Z",
  "finished_at": "2026-12-18T07:01:01Z",
  "exit_code": 0,
  "stdout": "",
  "stderr": "",
  "truncated": false,
  "output_complete": true,
  "sandbox_destroyed_at": null,
  "history_expires_at": null
}
```

生成的 `result.txt` 有 11 字节。如果要执行第二条计数命令，等它结束后再下载。

```sh
curl --fail -H "Authorization: Bearer $TOKEN" "$SANDBOX_URL/files?path=result.txt"
```

- `exited` 返回本条命令的退出码，由常驻进程逐条收集。0 表示成功，非零表示程序未成功，HTTP 仍为 200。信号退出约定编码为 `128 + N`，不从数值反推信号。
- `failed` 表示启动或执行设施故障，附带 `failure_code`。超时为 `timed_out`。取消为 `cancelled` 并附带 `cancel_reason`，区分单条取消、停机、到期和删除。执行超时从受理时计时，查询的 `wait_ms` 只限定本次 HTTP 等待时长。
- `argv` 按原始参数数组保存，`cwd: null` 表示工作区根目录，`timeout_ms` 返回实际使用值。详情中 stdout、stderr 各预览前 64 KiB。超出时 `truncated: true` 只表示预览截短，原始字节仍保留。
- SSE 按执行从 1 递增编号。重连发送 `Last-Event-ID` 续读。按 UTF-8 增量解码，非法序列显示为替代字符。终态事件后关闭流。销毁后可以重放全部留存事件。

以下是第二条命令 `wc -l result.txt`（`exe_01KDEF`）的事件示例。第一条命令将结果直接写入文件，所以其 stdout 为空。

```text
id: 1
event: stdout
data: {"text":"2 result.txt\n"}

id: 2
event: finished
data: {"status":"exited","exit_code":0,"truncated":false,"output_complete":true}

```

## 销毁后保留执行记录 30 天

```text
                    +-- /workspace -------------> removed
                    |
exec -> supervisor -+-- argv, cwd, timeout, result --+
                    +-- stdout, stderr, events ------+--> execution history
                                                             |
  sandbox_destroyed_at ----------------- 30 x 24 hours ------> history_expires_at
```

1. **记录独立存储。** 命令受理时将归属、原沙箱 ID、启动编号、执行 ID 和原始参数写到工作区以外。执行期间按序保存两个输出流的原始字节和事件顺序。记录终态、时间、退出码或失败及取消原因。销毁工作区不能级联删除记录，历史读取不依赖存活的沙箱。
2. **销毁完成时开始计时。** 先阻止新工作，回收进程并收完输出，确认每条命令的终态已持久化，删除工作区、临时文件和挂载。完成后原子记录 `sandbox_destroyed_at` 和 `history_expires_at = sandbox_destroyed_at + 30 × 24 小时`。所有代的记录共用这两个时间，销毁前均为 `null`。单条命令结束、保留工作区的停机、发起删除或进入只读期都不开始计时。清理重试不能重置时间。
3. **按原 ID 只读查询。** 继续使用 `GET S/executions`、`GET E`、`GET E/events` 和 `GET E/output`。从已验证身份和记录归属校验授权，跨用户始终返回 404。原沙箱不再出现在列表里，访问其详情、文件或提交命令返回 410。读取记录既不创建沙箱也不延期。
4. **到期关闭访问。** 例如 2026-12-18 09:00:03 UTC 销毁完成，则从 2027-01-17 09:00:03 UTC 起关闭流并对记录及原沙箱 ID 返回 404。后台清理参数、结果、原始输出、事件、索引和去重信息。清理失败重试并告警，不延长访问窗口。

原始输出接口在命令终态后提供 `application/octet-stream`，空输出返回 200 和零字节。未结束时返回 `409 execution_not_finished`。
`output_complete` 在执行中为 `null`。终态为 `true` 表示已完整收集进程退出前的两个流，即使预览被截短也可完整下载。
若输出超过存储配额或采集故障导致数据丢失，终止命令并报告 `failed`，分别使用 `output_limit` 或 `output_capture_failed`。保留已采集的数据并标记 `output_complete: false`。
原始下载响应也返回 `X-Output-Complete`，避免将部分结果误认成完整输出。

**内容边界。** 保留命令结果、stdout 和 stderr，不额外备份工作区中的输入或产物文件。即使 `retain_content: false`，打印出的文件内容、命令参数里的值仍属于记录。调用方应避免向命令参数或输出写入密钥。记录响应使用 `Cache-Control: no-store`，禁止在普通请求日志中复制参数和输出。
这是隔离层独立的固定期限，不沿用或更改 [Runner 用量统计与审计](usage-data-store.md) 的 `dataRetention`。

## 常驻环境中的命令和回收

```text
Host supervisor                         cgroup v2: sbx_A / generation 1
  |                                     +-- control  (bwrap + dispatcher)
  +-- private channel -> dispatcher     +-- exe_A    (server + children)
                            |           +-- exe_B    (client + children)
                            +-- launches A and B inside one bwrap

Execution   starting --> running --> exited
               |           |
               +-----------+-----> failed
               |           |
               +-----------+-----> stopping --> cancelled / timed_out
```

1. **启动。** 宿主监督进程创建本代资源组和私有通道，通过 bwrap 启动固定的常驻调度进程。确认隔离策略、资源限额、工作区挂载和本代握手成功后才进入 `running`。建议启动超时 30 秒。握手失败或超时进入回收，原因记 `start_failed`，不自动重试。
2. **执行。** [bwrap 报告初始程序的退出状态](https://manpages.debian.org/trixie/bubblewrap/bwrap.1.en.html#EXIT_STATUS)。调度进程在现有环境中逐条启动命令，分别收集退出状态和输出。宿主决定归属、期限、取消和资源回收。控制通道不接受任意宿主操作，子进程不得继承控制描述符，调度进程与用户代码需隔离凭证、信号和调试权限。
3. **保留后台服务。** 以一条有 ID 的长命令启动服务，设置合适的 `timeout_ms`，调用方无需等待其结束。确认服务就绪后再提交客户端命令。同代命令共享文件、临时目录和回环网络，可相互影响。它们属于同一信任域。主程序退出时清理它派生的残余进程，不支持用 `&` 把任务脱离执行管理。
4. **并发与文件。** `linux-offline` 建议允许两条命令同时运行，超限返回 429。命令之间的写入冲突由调用者协调。工作区文件 API 与其他文件传输、启动和非终态命令互斥，冲突返回 `409 sandbox_busy`。一次性沙箱先取消长服务，等待执行结束并下载文件，最后停机。文件传输有独立时限，保留工作区的停机不打断已开始的传输。到期拒绝尚未提交的写入，销毁中断工作区传输。执行记录下载不占用工作区。
5. **回收。** 启动用户代码前将其放入专属 [cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) 叶节点。监督进程在组外，禁止沙箱修改 cgroup。取消和超时只清理该执行子树。停机回收整代，建议手动停止给 5 秒退出时间，遇到到期、删除或宽限期结束立即强制回收。必要时使用 `cgroup.kill`，确认 `cgroup.events` 的 `populated=0`、收完输出并关闭管道后再宣告对应操作完成。停止还须释放挂载和临时目录。

### 并发请求和故障恢复

对同一沙箱的状态变更使用原子条件更新。所有启动回调、计时器和执行事件携带代号，提交时核对当前代、预期状态和期限。旧代只允许回收自己的资源。

| 竞争或故障 | 处理 |
| --- | --- |
| 两个启动同时到达，或启动中收到停止 | 只分配一次容量。停止一旦受理，迟到的就绪事件不能写回 `running` |
| 空闲计时器与新命令同时到达 | 核对本代和原空闲截止时间。命令先提交则旧计时器失效。停机先提交则按策略返回 409（停机）或 410（销毁） |
| 命令退出、取消或超时同时发生 | 先原子记录的结果生效，清理完成后只发布一次终态。单条取消、停机、到期、删除分别记 `user_request`、`sandbox_stopped`、`sandbox_expired`、`sandbox_deleted` |
| 停止过程中到期或删除 | 完成后直接进入 `expired` 或 `deleting`，不会短暂开放读写。删除优先于所有其他操作 |
| 运行环境意外退出或监督服务重启 | 在工作区外持久化代号、期限、幂等记录和执行状态。恢复时先封锁新操作，核对真实进程和期限。只接管能验证归属及控制权的当前代。否则停止并回收，沙箱记 `runtime_lost`，未决命令记 `failed / worker_lost`。不重放命令 |
| 清理中断或无法证明进程已清空 | 保持 `stopping` 或 `deleting` 并重试，超时告警。清理前不得释放容量、复用工作区或返回删除完成 |

运行配额在停机完成后释放，工作区和记录分别计入对应的存储配额。保留期内重复删除返回 204，不影响记录。

### 错误处理

```json
{"error":{"type":"conflict","code":"sandbox_busy","message":"工作区正在执行命令","request_id":"req_01K123"}}
```

| HTTP | 典型 code | 调用方处理 |
| --- | --- | --- |
| 401 / 403 / 404 | `unauthenticated` / `permission_denied` / `not_found` | 更新凭证、检查操作权限或资源归属 |
| 409 | `sandbox_busy` / `idempotency_conflict` | 等待占用结束，或检查是否错误复用了幂等键 |
| 409 | `sandbox_not_running` / `stale_generation` / `sandbox_stopping` | 重新获取状态。旧操作不可自动改投新代 |
| 409 | `execution_not_finished` | 等待终态后下载原始输出 |
| 410 | `sandbox_expired` / `sandbox_gone` | 只读期内可下载工作区文件。销毁后改用历史接口 |
| 412 / 428 | `precondition_failed` / `precondition_required` | 重新取文件版本，明确写入条件 |
| 413 / 422 | `file_too_large` / `invalid_path` / `validation_failed` | 修改文件、路径或请求参数 |
| 429 / 503 | `quota_exceeded` / `sandbox_unavailable` | 有 Retry-After 时按指定时间退避，保留原幂等键 |

## 与现有代码的关系

| 已有能力 | 本次设计如何使用 |
| --- | --- |
| [Claude SDK + bubblewrap 实验](../../experiments/claude-sdk-bwrap/README.md) | 沿用整进程隔离思路。实验一次启动一个 SDK Worker，通过共享网络访问本地模型。常驻调度、并行命令、独立取消与自动回收仍需实测。 |
| [Runner 文件接口](../../services/agent-runner/ts/src/transport/http/route/user-files.ts) | 参考流式传输和条件写入。现有接口服务 Runner 工作区，不直接向隔离层调用者开放。 |
| [Agent API v1](agent-api-v1.md) | 继续负责 Agent 会话、消息、模型交互。会话可以在上层绑定沙箱 ID，沙箱层独立管理文件、进程和资源。拥有 Agent 会话权限不会自动获得执行任意命令的权限。 |

## 访问边界

```text
authenticated principal + sandbox_id
              |
              v
     owner + operation check --------> metadata / execution status
              |
              +--> file service --> workspace root FD
              |
              +--> supervisor ----> bwrap
                                    +-- /workspace  (rw, this sandbox)
                                    +-- runtime     (ro)
                                    +-- HOME, /tmp  (private)
```

- 身份来自已验证的调用上下文。每次访问同时校验归属和操作权限，查询执行时再验证它属于当前沙箱。其他用户的 ID 与不存在的 ID 返回相同错误。列表、日志、流重连和取消遵循同一规则。
- 调用者只选择有权使用的运行配置。服务端固定运行时、挂载、网络和资源上限，拒绝传入宿主目录、原始 bwrap 参数、特权开关或其他用户身份。返回值不含宿主路径、PID 或基础设施凭证。
- 从空根构造视图，只挂载当前工作区和必要的只读运行时，隔离用户、PID、IPC、UTS 等命名空间。清理继承的环境和文件描述符，移除 capabilities，分离终端会话。禁止挂载宿主 HOME、管理 socket 或集群凭证。策略由服务负责，参见 [bubblewrap 安全说明](https://github.com/containers/bubblewrap#sandbox-security)。
- 运行配置须在目标 Linux 环境通过实际启动、隔离、资源限制和回收探测。必要能力不可用时拒绝启动，禁止在宿主直接重试命令。共享内核仍有风险，面向互不信任的租户开放通用代码执行前需单独评估宿主边界。

### 文件传输也要隔离

命令可以在工作区留下指向别处的链接。即使命令本身看不到宿主文件，沙箱外的下载服务若按普通路径打开该链接，仍可能读到宿主内容。上传、枚举、删除、工作目录解析和下载必须使用同一套规则。

```text
upload   -> bounded staging -> validate parent + commit -> workspace
download <- stream from FD  <- verify file type         <- workspace
```

1. 文件路径相对于 `/workspace`，如 `input/data.csv`。拒绝绝对路径、NUL、空段、`.`、`..` 和反斜杠。工作目录或列目录省略路径表示根。传输层只解码一次。
2. 服务持有该工作区的目录描述符。建议用 Linux [openat2](https://man7.org/linux/man-pages/man2/openat2.2.html) 的 `RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV` 逐级限定解析。创建与替换通过已打开的父目录和单个文件名完成。禁止先检查字符串或 `realpath` 再按原路径重新打开。
3. 只传输普通文件，拒绝链接、多硬链接文件、设备、FIFO 和 socket。防止打开特殊文件造成阻塞或副作用。下载从已校验的同一文件描述符读取。递归回收不跟随链接。
4. 上传按实际字节流计量，在同一文件系统的受控暂存区完整写入后再原子提交。中途断线、超限或提交前发现沙箱已关闭时清理暂存，保留原文件。压缩包作为普通文件保存。

## 实现验收清单

| 场景 | 预期 |
| --- | --- |
| 创建时遗漏策略、传非布尔或后续覆盖 | 均返回 422。同一创建幂等键切换策略返回 409，不修改原沙箱 |
| `true` 创建、上传、启动、两次执行、停机、下载 | 读回 `apple\npear\n`，计数 2。再次启动代号递增，工作区保留，临时文件和进程不保留 |
| `false` 创建后上传、启动、下载、停止 | 单条命令退出不销毁。停机后工作区消失，不能再次启动。手动、空闲、到期三条销毁路径均保留记录 |
| 多代命令、运行中删除、清理重试 | 所有执行的参数、结果和两个流可查，共用首次销毁完成时间。重复删除不延期 |
| 输出超过 64 KiB、包含二进制或为空 | 明确区分预览截短与采集不完整，完整采集时原始下载逐字节一致 |
| 销毁后 30 天边界 | 截止前可查参数、结果、事件及输出。截止时立即拒绝并关闭读取，清理滞后不延长权限 |
| 常驻服务与第二条命令并行 | 同代回环访问成功。取消其中一条只回收对应进程树。停机后全部消失 |
| 启动中停止、旧代请求迟到、空闲计时器与新命令竞争 | 不出现双实例，不误停新代，旧代新命令被拒绝 |
| 使用可控时钟验证空闲、续期、到期和清理 | 只查询不保活，活跃命令阻止空闲停机。到期不允许续期和写入。只有 `true` 允许只读期下载 |
| 两个身份使用相同文件名，交换沙箱和执行 ID | 任何跨归属的文件、日志、取消、销毁请求均为 404，无数据或状态变化 |
| 执行构造指向宿主的符号链接、FIFO、硬链接，随后尝试传输 | 无越界读写，无阻塞。中断上传、过期 ETag 均不改变原文件 |
| 同一请求并发重试，响应丢失，SSE 断开重连 | 只有一个沙箱或执行，输出按序可恢复，终态唯一 |
| 非零退出、无限输出、超时、取消与残留子进程 | 状态可区分，内存受限，命令终态时对应进程树已清空 |
| 服务重启、运行中到期、删除中崩溃 | 不自动重跑，删除能恢复。确认回收后才返回删除完成 |
| 无法建立 namespace、网络策略或资源限制 | 拒绝启动。离线配置无法访问宿主回环、内网和公网 |

这些是待实现后的验收条件。文档和契约校验不能替代目标 Linux 环境中的隔离测试。
