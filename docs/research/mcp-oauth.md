# MCP OAuth 登录与跨 Harness 授权复用

2026-12-15 调研记录。Claude Code 和 Pi 的原生登录、Runner 统一授权都做过隔离验证。
资源页的认证按钮、授权接口、凭据存储和本地网关仍是提案，尚未选定实施方案。
现有行为见 [Skills / MCP 资源管理](../architecture/skills-mcp-migration.md)。

**关键选择是哪些入口需要共用一次授权。** 如果只想从资源页打开登录窗口，可以调用
各 Harness 的原生命令。如果用户希望认证后立即测试工具、切换 Claude 和 Pi 时继续使用
同一个外部账号，建议让 Runner 管理这份授权。两种方案都能在容器内完成浏览器回调。

```text
A  资源页 -> Runner +-> Claude CLI -> Claude 凭据 -> 远程 MCP
                    +-> Pi CLI     -> Pi 凭据     -> 远程 MCP
   资源页 -> McpProbe -> 独立连接

B  资源页 -> Runner OAuth 客户端 -> 用户授权记录
                                        |
   Claude / Pi / McpProbe -> 本地 MCP 网关 -> 远程 MCP
```

## Client ID、账号和权限

`client_id` 标识授权中心登记的应用。它可以公开，单凭这个值无法证明调用者身份。
同一个授权中心允许时，多个用户、多个 MCP 服务可以使用同一份客户端注册。
在多用户部署中，Bambuddy 应根据本地登录身份判断谁能使用这条连接。用户在授权页
选择的外部账号决定应用代表谁访问第三方服务。两个账号可以不同。需要验证第三方登录身份时可使用
[OpenID Connect](https://openid.net/specs/openid-connect-core-1_0.html)。

```text
同一授权中心，client_id = bambuddy（示例）
  +-- 用户 A -> 外部账号 A -> 文档 MCP 令牌 A -> 读取研发文档
  +-- 用户 B -> 外部账号 B -> 文档 MCP 令牌 B -> 编辑财务文档
```

应用可申请的权限、用户和组织允许的权限、实际签发的 scope、目标资源的访问策略
共同限制每次操作。例如管理员只授予 `files:read`，应用仍然不能写文件。
同一 Client ID 下也要隔离用户、外部账号和目标资源的凭据。参见
[OAuth 客户端标识](https://www.rfc-editor.org/rfc/rfc6749.html#section-2.2)及
[授权范围](https://www.rfc-editor.org/rfc/rfc6749.html#section-3.3)。

## 从 MCP URL 到授权成功

以下以 [MCP 2026-07-28 的 HTTP 授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
为准。首选 Streamable HTTP。stdio 沿用命令自己的凭据机制。Pi 1.2.0 不支持旧版 SSE。

```text
用户在资源页点击「认证」
  |
  v
OAuth 客户端 -> MCP URL -> 401 + WWW-Authenticate（或主动发现）
  |          -> 受保护资源元数据 -> authorization_servers
  |          -> 授权中心元数据 -> 校验 issuer，获取授权端点、令牌端点和可选的注册端点
  |          -> 监听容器回环地址，确定 client_id，保存 state、issuer 和 PKCE verifier
  v
容器 Chromium -> 授权页（resource、scope、state、S256 challenge）
  |              用户选择外部账号并同意授权
  +----------> 回调（code、state、可选 iss）
                  |
OAuth 客户端 <----+ 校验后用 code、verifier 和 resource 换取令牌
  |
  +--> MCP 请求携带 Authorization: Bearer <access_token> -> 验证连接、列出工具
```

### 服务端需要提供什么

| 角色 | 对接要求 |
| --- | --- |
| MCP 资源服务器 | 提供 RFC 9728 元数据，包含 `resource` 和至少一个 `authorization_servers` 条目。可在 401 的 `WWW-Authenticate` 中给出 `resource_metadata`，或提供标准发现路径。 |
| OAuth 授权中心 | 支持 OAuth 2.1 授权码流程，提供 RFC 8414 或 OIDC 发现文档，声明 PKCE S256，校验回调地址，为目标 MCP 签发令牌。可以独立部署。 |
| MCP 请求处理 | 校验令牌有效性、签发者、目标受众和权限。令牌无效或过期返回 401，权限不足返回 403，可用 `insufficient_scope` 指明缺少的权限。访问下游 API 需使用下游自己的授权。 |

客户端优先采用 401 指定的元数据地址。以 `https://mcp.example.com/mcp` 为例，
缺失时依次尝试 `/.well-known/oauth-protected-resource/mcp` 和
`/.well-known/oauth-protected-resource`。客户端需支持两种授权中心发现方式，
严格核对 `issuer`，并在发起授权前确认 `code_challenge_methods_supported` 包含 `S256`。
请求授权和换取令牌时都要携带指向目标 MCP 的 `resource`。
参见[授权中心发现](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery)。

### 什么时候需要手动注册

```text
有该 issuer 的预注册信息？ -> 使用已登记的 Client ID 和回调地址
  否
  v
支持 CIMD 且有客户端文档？ -> 以该 HTTPS 文档的 URL 作为 Client ID
  否
  v
允许动态注册 DCR？ -------> 请求 registration_endpoint，保存注册结果
  否
  v
提示用户或管理员在服务商处注册应用，填写 Client ID 和必要的凭据
```

[注册规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration)
已将 DCR 标为弃用，现有服务仍可能依赖它。CIMD 要求授权中心能读取公开的 HTTPS
客户端文档，文档声明 `client_id`、`client_name` 和 `redirect_uris`。这与浏览器
能否访问回调地址是两个条件。公共客户端无需内置共享 Secret，仍须使用 PKCE。
仅支持静态令牌的服务选 Bearer Token，客户端无法自行补齐服务端 OAuth 能力。

## 容器与资源页

[Debian Runner](../development/debian-minikube.md) 的 Chromium 和 OAuth 客户端共享
网络环境。允许回环回调时，浏览器直接访问容器内的临时监听端口，无需新增公网入口
或 Kubernetes Service。用户本机浏览器直接打开同一地址会回到用户自己的机器。
服务商若限定固定端口或 HTTPS 回调，须按其注册规则配置。

```text
Agent UI                               Debian Runner
[MCP 新增 / 编辑] -- 发起 / 查询 / 取消 -> 认证任务
                                         ^   |
                               容器内回调 |   | 打开授权页
                                         |   v
[认证弹窗] <------ noVNC 双向桌面 ------> Chromium <--> 授权中心
```

当前 [MCP 编辑器](../../agent-ui/src/features/resources/resource-forms.tsx) 支持请求头和
完整 JSON。[资源页布局](../../agent-ui/src/app/agent-layout.tsx) 会关闭工作区侧栏。
建议在弹窗内复用 [connectComputer](../../agent-ui/src/features/workspace/computer-connection.ts)
的交互流，保留草稿。下图是讨论稿，实施前按[前端规范](../front-end-desgin.md#layout-approval)确认布局。

```text
MCP 服务 -> 新增 / 编辑                    点击「认证」
+--------------------------------------+   +-----------------------------+
| 名称           生效范围      HTTP    |   | 登录并授权              [X] |
| 服务地址 [https://example.com/mcp  ] |   | 容器 Chromium               |
| 鉴权方式 [OAuth                   v] |   | 选择账号 -> 确认权限        |
| 未认证                        [认证] |-->| 等待回调             [取消] |
| > 高级设置       > 自定义请求头      |   +-----------------------------+
| [测试连接]             [取消] [保存] |<-- 已认证 / 拒绝 / 超时 / 重试
+--------------------------------------+
```

鉴权方式包括无认证、Bearer Token、OAuth 和自定义请求头。Bearer Token 由用户提供，
OAuth 走授权流程。避免同时配置两个 `Authorization` 来源。默认只要求 MCP URL，
高级设置提供 Client ID、必要时的 Secret、scope、回调端口和授权中心元数据地址。
授权成功后单独报告连接测试结果。已授权服务可重新认证或解除授权。

## 方案 A · Harness 原生登录

```text
保存原生配置 -> 按来源、cwd 和信任状态解析生效服务 -> 在对应环境执行登录
  +-- Claude Code -> claude mcp login <name> -> localhost:<port>/callback
  +-- Pi          -> pi mcp login <name>     -> 127.0.0.1:<port>/callback
```

- [Claude Code](https://code.claude.com/docs/en/mcp#authenticate-from-the-command-line)
  使用 Runner 自带的 CLI 和相同的 `CLAUDE_CONFIG_DIR`。验证版本需要伪终端。
  用 `claude mcp get <name>` 查看连接，`claude mcp logout <name>` 登出。
- [Pi 1.2.0](https://github.com/earendil-works/pi/blob/v1.2.0/packages/coding-agent/docs/mcp.md#authenticate-with-oauth)
  沿用 `PI_CODING_AGENT_DIR` 和 `mcp-auth.json`，以服务名与 URL 关联授权。
  `pi mcp logout <name>` 登出。`pi mcp list --json` 会连接所有启用的服务，适合显式诊断。
- [McpCatalog](../../services/agent-runner/ts/src/infrastructure/resources/mcp-catalog.ts)
  分别管理两套原生配置。要避免同名项目服务覆盖目标全局服务。每个 Harness 分别授权，
  新 Harness 需适配各自的登录、状态和登出能力。

[McpProbe](../../services/agent-runner/ts/src/infrastructure/resources/mcp-probe.ts)
独立建立短连接，遇到显式 `oauth` 等配置返回 422，仅有 URL 时也不会加载原生令牌。
因此原生登录成功后，资源页仍可能显示「连接尚未验证」或探测失败。

## 方案 B · Runner 统一授权

```text
资源页 -> Runner OAuth 客户端 -> 按用户、外部账号、issuer、client_id、resource 保存授权
                                             |
                                             v
Claude / Pi / McpProbe -> 本地访问凭据 -> 回环 MCP 网关 -> 远程专用令牌 -> 绑定的 MCP
其他 Harness ----------> 本地访问凭据 --------^
```

1. 复用已安装的 [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/clients/oauth.md)
   `@modelcontextprotocol/client@2.0.0`，由 `OAuthClientProvider` 保存发现结果、注册信息、
   临时 PKCE 数据和令牌。`redirectToAuthorization` 打开容器 Chromium。先让草稿认证、
   [能力探测和工具测试](../../services/agent-runner/ts/src/infrastructure/resources/local-resource-service.ts)共用授权。
2. 为用户选择的 Harness 提供本地 Streamable HTTP 地址和受限的本地访问凭据。
   网关验证调用者、项目和服务绑定，替换请求头后访问固定上游。远程令牌仅由 Runner 管理。
   网关还需处理流式响应、会话头、取消和连接关闭。已有原生服务继续由各 Harness 管理，
   Runner 不读取其私有凭据文件。
3. 后续 Harness 可通过配置或 SDK 注册本地端点。只支持 stdio 的客户端需要协议桥接。
   各 Harness 保留自身的项目可信检查、工具可见性和调用权限。

### 拟议接口与生命周期

沿用[资源 API](../../services/agent-runner/ts/src/transport/http/route/resources.ts) 前缀
`/api/sandbox/resource`。下面的接口尚未实现。

| 请求 | 用途 |
| --- | --- |
| `POST /mcp/auth/start` | 按草稿或已保存服务发起，返回 `flowId` 和状态 |
| `GET /mcp/auth/:flowId`、`DELETE /mcp/auth/:flowId` | 查询进度或取消本次认证 |
| `GET /mcp/:id/auth`、`DELETE /mcp/:id/auth` | 查看授权状态或解除授权，区分本地清理与远端撤销结果 |

```text
未认证 -> 发现与注册 -> 等待授权 -> 校验回调 -> 交换令牌 -> 已认证 -> 测试连接
                           |                              |
                     拒绝 / 超时 / 取消              到期或 401
                           |                              |
                       清理临时状态             可刷新 -> 刷新并轮换
                                               失效   -> 提示重新认证
```

保存草稿时将授权关联到服务，放弃或超时时清理临时绑定。修改 MCP URL、授权中心或
客户端身份后需重新确认授权，防止将原令牌发给新目标。回调仅一次有效，
绑定发起人和草稿版本，校验 `state` 与已记录的签发者。返回 `iss` 时必须精确匹配，
授权中心声明支持时缺失也要拒绝。刷新令牌不保证签发，同一授权并发刷新只执行一次。
遇到 `403 insufficient_scope` 时提示用户追加授权。
[30 秒自动探测](../../agent-ui/src/features/resources/use-mcp-probe.ts)不得自动弹出登录窗口。

### 安全边界

```text
用户 -> 私有登录桌面 -> 一次性回调 -> 受保护的凭据存储
Agent / Harness -> 受限网关 -> 绑定的远程 MCP
```

- 当前开发容器内 Agent、用户代码和浏览器共享桌面与系统权限，单独打开弹窗无法隔离
  屏幕、输入和磁盘。生产使用前需隔离用户、登录桌面和凭据存储，授权时阻止 Agent
  及其他桌面连接观察或操作。共享 HOME 下仅靠文件权限无法隔离同一系统用户。
- 仅监听回环地址仍需校验访问权限。限制发现地址、端点及重定向的出站目标，防范 SSRF。
  生产授权中心使用 HTTPS。详见 [MCP 安全要求](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations)
  和[安全实践](https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices)。
- [配置展示与复制](../../agent-ui/src/features/resources/resource-detail.tsx)直接使用定义。
  MCP 配置仅保存凭据引用，避免将令牌和 Secret 写入项目文件、API 响应、日志和剪贴板。
  解除共享授权前提示受影响的连接，删除单个绑定时保留其他有效绑定。

## 隔离验证记录

本地已有 `priva-harness/agent-runner:debian13-dev` 镜像，临时容器禁用外网且未挂载
用户数据。使用真实 Chromium、Claude Code 2.1.301、Pi 1.2.0 和 MCP SDK，
在容器回环地址运行模拟 MCP 和授权中心。授权页自动同意并重定向。

| 检查 | 观察结果 |
| --- | --- |
| 原生命令启动 | Claude 普通管道输入失败，分配 PTY 后通过。Pi 首次出现 Xfce 默认应用选择框，设置默认浏览器为 Chromium 后通过。 |
| 两个 CLI 分别登录 | 均完成 DCR、带 state 的浏览器回调和 PKCE S256 换令牌。新 CLI 进程成功列出工具，随后分别登出。 |
| 原生登录后运行独立探测 | 仅传 URL 时远端返回 401，显式 OAuth 配置由探测器拒绝，显式传入模拟 Bearer 令牌可列出工具。 |
| Runner 统一授权原型 | 一次浏览器授权。临时网关拒绝无本地凭据的请求。McpProbe 列出并调用 `echo`。主动触发一次刷新并轮换令牌后，Claude 和 Pi 均能列出工具。 |

上述为临时原型实验。尚未验证真实第三方服务、企业 SSO / MFA、CIMD、完整流式转发、
多用户隔离及资源页端到端交互。后续验收还应覆盖拒绝授权、过期回调、并发刷新、
跨用户和跨项目访问限制、追加权限及解除授权。
