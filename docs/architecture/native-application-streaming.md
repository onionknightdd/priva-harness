# Native Application Streaming Service

2026-12-13 · 首个调用方是 [3D Creativity](creativity-3d.md)。[独立实验](../../experiments/native-app-streaming/README.md)记录了显示、弹窗、输入、重连与 CPU 绘制结果。[开发环境](../development/debian-minikube.md#creativity-worker)说明如何运行两个容器。

## 画面和操作分开

```text
Computer ------> computer-route ------> existing desktop :99

Workspace 3D                     Runner                  creativity-worker
   |                              |                            |
   +-- control HTTP ---------> NativeApplicationService         |
   |                              |                            |
   +-- noVNC <== WebSocket ==> desktop-stream <== Unix RFB ====+-- watch  (view only)
   |                                                           +-- input  (KMB)
   |                                                                |
   |                                                  Xvfb :100 + xfwm4
   |                                                    one app + dialogs
   |                                                                ^
   +-- project API --+                                              |
Agent tools ---------+--> CreativityService -> WorkerClient ---> worker.sock
                              |                                engine bridge
                     source + preview + versions
```

用户看到 Blender 或 FreeCAD 及其菜单、偏好设置和文件对话框。每次原生会话创建独占的 1280 × 800 Xvfb、Xauthority、D-Bus 会话和 xfwm4，无桌面面板或文件管理器。只启动目标应用并最大化。采集整个私有显示器可以保留多个原生子窗口，避免裁切普通桌面或遗漏新的顶层窗口。多台应用同时平铺和广域网视频编码留待实测有需求后评估。

与 CDP 相似的对象、修改和保存能力由引擎桥接提供。Agent 发送受约束的业务操作，Blender 通过 `bpy.app.timers` 在主线程消费请求，FreeCAD 在 GUI 模式下通过 Qt 定时器执行。画面与键鼠走 RFB。浏览器不需要处理生成模型的 Python。精确几何来自原生引擎。

## 连接与接管

```text
browser                      Runner                           worker
   | POST /browser             |                                 |
   | signed cookie + tab       |                                 |
   | POST /sessions ---------->| check version + source -------->| open or reuse
   | POST /attachments ------->| issue single-use watch ticket   |
   | upgrade /stream =========>| consume + relay ===============>| watch
   | POST /control (take) ---->| revoke watch, epoch++, lease    |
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
| POST | `/sessions` | 仅允许 blender 或 freecad，核对工程、版本、草稿、来源与引擎。返回会话 ID、所有者、epoch 和租约 |
| GET | `/sessions/:id` | 同一浏览器和标签获取最新状态 |
| POST | `/sessions/:id/attachments` | 提交 expectedEpoch，服务器根据控制权决定只读或输入，签发 15 秒单次票据 |
| WebSocket | `/sessions/:id/stream` | `Sec-WebSocket-Protocol` 携带票据，升级前消费，重新连接必须换票 |
| POST | `/sessions/:id/control` | take、renew、release。每次使用新的 requestId 与当前 expectedEpoch |
| POST | `/sessions/:id/checkpoints` | publish 为 false 时生成草稿，true 时验证并保存新版本 |
| DELETE | `/sessions/:id` | 正常退出有修改时先创建检查点。显式确认放弃才使用 discard |

[原生会话服务](../../services/agent-runner/ts/src/harness/native-application/native-application.ts)与图形写操作共用串行入口，切换所有者先停旧连接并递增 epoch。一个 Runner 只允许一个原生进程会话和一路浏览器画面。普通查看和接管分别由服务端的两个 x11vnc 实例提供，`watch` 强制 viewonly，`input` 允许键盘、鼠标与按钮。两路均使用私有 Unix socket，关闭 IPv4、IPv6 监听、远程控制指令和选区同步。

[共用转发器](../../services/agent-runner/ts/src/transport/websocket/desktop-stream.ts)使用双向流和背压，单次输入上限 8 MiB，连接超时 10 秒，心跳 30 秒，关闭超时 2 秒。[浏览器表面](../../agent-ui/src/features/workspace/rfb-surface.ts)配置本地等比缩放、固定远端尺寸和点击聚焦。[工作台控制条](../../agent-ui/src/features/creativity-3d/native.tsx)管理接管、释放焦点、软键盘、中键、重连和返回预览。普通 Computer 模块保留原有连接目标与重试行为。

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
- [工作容器](../../services/creativity-worker/src/worker.py)给普通操作 60 秒，渲染 180 秒。超时或取消会清理对应任务。若原生对话框阻塞或检查点失败，检查错误提示，处理窗口后重试。未完成检查点时不能切换到其他工程写入。明确放弃才丢弃内存中的改动。
- Runner 每 5 秒检查进程，断开后空闲 5 分钟回收，Worker 对丢失 Runner 的原生会话设 10 分钟空闲上限。工作进程异常退出后从磁盘上的版本或已写入的草稿重新打开，无法恢复尚未形成检查点的内容。服务重启需要重新建立浏览器身份，旧票据无效。首版没有跨 Runner 故障转移。
- 一个工作容器只有一个活动原生会话。引擎任务与接管会互相等待，计算任务可能延长首次进入、保存或交还所需时间。其他工程的独立文件操作可并行。不要根据本地实验推算公网帧率或响应时间。

## 运行与信任边界

```text
Personal Runner (uid 1000)              Worker (uid 1001)
 workspaces, settings      run/<job>    /tmp/<private work copy>
      read file ----------> input -----> allowed model file
      persist artifact <--- result <---- validated names
               \---------- worker.sock -> fixed handler + subprocess
```

- [WorkerClient](../../services/agent-runner/ts/src/infrastructure/creativity-3d/worker-client.ts)通过 `/run/priva-3d/worker.sock` 发送 `/health`、`/run`、`/cancel`。服务用 SO_PEERCRED 检查 UID 1000。每次工作用随机目录、固定输入输出名和受限文件类型。拒绝软链接、多硬链接、非常规文件及超限输入。接收端检查结果结构和文件后再纳入工程。
- [部署清单](../../deploy/agent-runner/minikube.yaml)只向图形容器挂载临时卷。原生进程使用独立 HOME 和最小环境，Blender 禁用自动执行。[应用限制](../../services/creativity-worker/src/sandbox.py)使用 Landlock ABI 6 隔离抽象 socket、信号与文件范围，seccomp 限制非 Unix 网络和跨进程操作。缺少所需内核能力时工作容器启动失败。Pod 共享网络命名空间，生产部署不能宣称容器层完全断网。独立 Docker 探针另加 `--network none`。
- 适用边界为受信个人 Runner。工作区用户及其同 UID 终端具有 Runner 权限。应用本身有 Python 控制台和文件对话框。单应用会话只限定显示范围，服务器端只读只保护相应 RFB 通道。不能用它替代多用户身份认证、租户隔离或恶意文件隔离，切勿把个人 Runner API 直接暴露到公网。

## 验证入口

先看 [PoC 的实测与限制](../../experiments/native-app-streaming/README.md)，再按 [AGENTS.md](../../AGENTS.md)运行 [集成验证](../../services/creativity-worker/tests/probe.sh)。测试分别覆盖真实引擎创建和重开、同进程 Live、只读握手、单次票据、键鼠接管、掉线、人工写锁、FreeCAD 原生保存和浏览器的结果检查。控制权过期、阻塞与竞争还由 [Runner 单元测试](../../services/agent-runner/ts/tests/unit/harness/native-application)覆盖。保留 [Computer 路由回归](../../services/agent-runner/ts/tests/integration/transport/websocket/computer-route.test.ts)。
