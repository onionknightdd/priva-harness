# Native application streaming PoC

在两个按顺序启动的临时容器里，验证无 GPU 环境下的 Blender 和 FreeCAD。只使用合成相机与双孔板。不会启动正式 Runner、共享桌面或真实模型，也不会挂载本机工程目录。

```text
Chrome / noVNC -> loopback WebSocket -> docker exec -i -> private Unix socket
                                                          |-- watch  (view only)
                                                          +-- screen (Blender input)
                                                                   |
                         one container -> Xvfb :100 + xfwm4 -> Blender OR FreeCAD
```

```text
Camera.blend -> Headless Blender -> Preview.glb -> Three.js raycast
                                                        |
Finish.glb <- Headless Blender <- Preview.blend + selected part ID
     +-----> Three.js -> compare all eight materials and recheck target
```

## 复现

需要 Docker、已有的项目 Debian 13 开发镜像、Node.js、Chrome 以及本仓库安装好的依赖。基础镜像的构建方式见 [Debian 开发环境](../../docs/development/debian-minikube.md)。首次构建需从 Debian 软件源下载 Blender、FreeCAD、NumPy 和 wmctrl。运行期间容器禁网。仓库根目录执行以下命令，已安装依赖时跳过前两行。

```sh
(cd services/agent-runner/ts && npm ci)
(cd agent-ui && npm ci)
bash experiments/native-app-streaming/run.sh
```

结果默认写入脚本最后打印的临时目录。也可传入一个新的或空的目录。`BASE` 可指定包含原有 X11 环境的开发镜像，`CHROME` 默认指向 macOS Google Chrome。`PROBE_AA` 允许 `8`、`OFF` 和 `FXAA`，只改变 Blender 视口抗锯齿。

```sh
PROBE_AA=OFF bash experiments/native-app-streaming/run.sh "$(mktemp -d)"
PROBE_AA=FXAA bash experiments/native-app-streaming/run.sh "$(mktemp -d)"
```

机器需能为单个容器提供 2 CPU、4 GiB 内存和 256 MiB 共享内存。容器由脚本退出时回收，镜像 `priva-native-app-streaming:probe` 保留作缓存。浏览器使用单独的临时配置。宿主机只临时监听随机回环端口，WebSocket 要求同源和随机路径。容器内未发布端口，断言 IPv4 和 IPv6 均无 TCP 监听。`-rfbport 0` 单独使用时本次环境仍能发现 IPv6 监听，因此同时指定 `-rfbportv6 0`。

## 输出与断言

| 文件 | 核验内容 |
| --- | --- |
| `probe.json`、`01` 至 `06` 截图 | 初始只有一个 1280 × 800 的 Blender 窗口。客户端允许发送输入时，`-viewonly` 端点阻止 Tab 和中键拖动。切换到可写端点后检查编辑模式与视角四元数。脚本在同一进程更新机身显示色，浏览器核对像素。断开重连后检查 PID、颜色与视角，再检查 Preferences 子窗口。 |
| `Camera.blend` | Blender 保存的八对象合成场景。改色测试使用对象显示色，未验证材质节点或 PBR 渲染。 |
| `Preview.blend`、`Finish.blend`、对应的 GLB 和 `selection.json` | 独立无头 Blender 将对象 ID 写到 glTF extras。Node 中用项目的 Three.js `GLTFLoader` 和 `Raycaster` 分辨底座、镜头环和镜筒。把选中的 ID 传回无头 Blender。再次读取 GLB，确认只有镜头环的材质变化，粗糙度由 0.25 变成 0.62。 |
| `Base.FCStd`、`Mount.FCStd`、`Mount-left.FCStd` 和两个 STEP | `freecadcmd` 无 DISPLAY 重算。由同一个直径 4.2 mm 的设计分别得到双孔 5.2 mm 和左孔 5.2 mm、右孔 4.2 mm 两个版本。 |
| `cad.json` | 每个版本保存重开后、STEP 回读后均核对圆柱面中心与直径、50 mm 孔距、单实体有效性和理论体积。`holes` 数组元素为 `[x, y, diameter]`，长度用 mm，体积用 mm³。 |
| `freecad.json`、`07-freecad.png` | 独立容器内 FreeCAD GUI 打开 `Mount-left.FCStd`。检查单窗口标题、尺寸、noVNC 非空画面。几何断言由上一行单独完成。 |

## 2026-12-13 实测

Debian 13 ARM64、Blender 4.3.2、FreeCAD 1.0.0、x11vnc 0.9.17。一次三种配置对照中，8 倍采样、FXAA、OFF 分别在 2799、2791、2801 ms 内记录 17、17、23 次变化。另三轮 8 倍采样均为 18 次。每次浏览器绘制时抽样一条水平像素行，计算部分红色通道值之和。变化会漏计帧，也可能计到局部刷新。这组数据只证明拖动过程有多次更新，不能据此推算 FPS、端到端时延或推荐某个抗锯齿档位。

本机 Debian Blender 提示缺少可选的 Draco 压缩库。实验使用未压缩 GLB，已实际解析两份文件。未覆盖压缩导出、工作台 WebGL 点击、实际网关、生产鉴权、多个用户争抢控制权、复杂模型、广域网、FreeCAD 远程键鼠或真实打印。固定命令和 `docker exec` 仅用于实验。生产设计见 [Native Application Streaming Service](../../docs/architecture/native-application-streaming.md)。
