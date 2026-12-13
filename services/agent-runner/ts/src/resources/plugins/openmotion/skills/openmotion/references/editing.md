# 工程与时间轴

## 读取和提交

工程摘要里的 `rootClips` 和 `view:"timeline"` 仅反映根 HTML 的静态标记。根据 `src` 或 `data-composition-src` 找到实际子场景。先用 `get_project({projectId, expectedRevision, file:{path, find:"id=\"title\"", length:1200}})` 定位原文。用原文里的稳定 ID、样式或文字作查找词。保留 `data-hf-id` 和手动调整。

默认读取 4096 字节，最大 16384 字节。续读用 `file.nextOffset` 作下一次的 `offset` 并带上同一个 `expectedRevision`。续读相邻原文时去掉 `find`，找下一处时从 `matchOffset` 加匹配词的 UTF-8 字节数开始。来源不清楚时先检查文件路径和根片段，避免从头扫完整个工程。

工作台已打开时会根据实际变更显示 Agent 光标。保留片段和文字的稳定标识，方便工作台定位。无需添加光标动画、模拟点击或为展示轨迹拆分提交。

小改动按顺序替换，每一步的原文都必须在前一步的结果中唯一匹配。匹配失败时检查版本并扩大定位上下文。创建文件或整体重写才用 `{path, content: fullHtml}`，覆盖前读完整原文。一次提交同一逻辑改动涉及的文件。

```js
edit_project({
  projectId, requestId,
  expectedRevision: project.revision,
  expectedVersionId: project.currentVersionId,
  summary: "上移片尾文字，保留底部安全距离",
  files: [{ path: "index.html", replacements: [
    { oldText: "#footer { bottom: -20px", newText: "#footer { bottom: 48px" }
  ] }]
})
```

字幕、裁切和动画有可能属于子合成。改片尾长度时一起核对根时长、子场景时长、挂载片段、后续起点和音轨终点。不要用重新生成整个模板的方式覆盖手动剪辑。

## 素材和剪辑

用 `import_assets({projectId, requestId, items: [{itemId, sourcePath}]})` 导入工作目录中的可见普通文件。每个文件最多 500,000,000 字节。检查每个 `items[].status`。部分成功时仅补失败项。引用成功项返回的 `path`，子文件中的相对路径从该文件所在目录计算。导入只登记素材，仍要把它放到时间轴。

```html
<video id="demo" class="clip" src="assets/imported/actual-name.mp4"
  data-start="2" data-duration="4" data-media-start="5"
  data-track-index="1" data-has-audio="true" playsinline></video>
```

这个片段在成片的第 2 到 6 秒播放素材的第 5 到 9 秒。调速后源素材耗时等于时间轴时长乘 `data-playback-rate`。拆分时第二段的源偏移也要按速度推进。拆分有独立音轨的素材时同步修改音轨，避免重复收音。

- 时间单位为秒。片段有效区间左闭右开，最后一个可见画面要在结束前到位。检查同轨重叠、意外空隙和素材越界。
- 每个片段使用唯一 ID、`class="clip"`、`data-start`、`data-duration` 和 `data-track-index`。轨道决定编辑位置，CSS 堆叠顺序决定遮挡。媒体和包裹层只给一层计时。
- 视频保留原声用 `data-has-audio="true"`，静音用 `muted`。独立音轨使用有 ID 的 `audio`。需要时调 `data-volume`、`data-fade-in`、`data-fade-out`。不自行调用媒体播放、暂停或跳转。
- 字幕使用用户提供或能核实的文字与时间码，按语义断句，避开主体和其他标题。已有字幕优先修改原来的文字和时间。插件不提供自动转写。经授权用外部音频转写时，仅供转写的文件无需导入。按源偏移、调速和剪辑点映射时间码，无法确定同步起点时先确认。

## 可定位的动画

参考 [可运行的四秒合成](scene.html)。简单图文把每个需要单独剪辑的元素直接放在根容器下。需要嵌套布局、同组动效或复用场景时，把内部结构和时间线写到子合成，根容器用 `data-composition-src` 挂载。预览提示 `nested_structure_needs_subcomposition` 时拆分该组并保留它在根时间轴上的起点和时长。

根容器声明宽、高、帧率和总时长。修改比例时同步调整 CSS 和子合成的画布，不要只缩放整个旧版式。

每个合成用独立的暂停 GSAP 时间线，注册到与 `data-composition-id` 一致的 `window.__timelines` 键。使用本地 `assets/gsap.min.js`。让画面可从任意时间重建，避开网络资源、系统时钟、无种子随机数、定时器和无限循环。让播放器控制片段的起止可见性。避免在同一元素上混用 CSS transform 和 GSAP transform。
