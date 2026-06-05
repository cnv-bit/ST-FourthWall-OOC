# ST-FourthWall-OOC 工作计划

## 1. 项目目标

开发一个 SillyTavern 1.13.5 前端扩展，模仿 LittleWhiteBox 里的“四次元壁 / 皮下交流”模块，但只做一个新的 OOC 皮下交流插件。

安装后，用户在任意角色卡聊天主界面都能看到一个小悬浮按钮。点击按钮后打开独立 OOC 小聊天框，导演 user 可以跳出当前剧情，和当前角色卡中的角色进行皮下交流，讨论剧情、动机、设定、后续安排等。

本项目不从零重写生成底层，而是复用 LittleWhiteBox 现成内部接口和框架思路，尤其是：

```js
window.xiaobaixStreamingGeneration.xbgenrawCommand()
window.xiaobaixStreamingGeneration.getLastGeneration()
window.xiaobaixStreamingGeneration.getStatus()
window.xiaobaixStreamingGeneration.cancel()
```

这样可以继续使用 SillyTavern 当前配置的主 API、模型、代理和补全设置。

## 2. 参照源码位置

参照对象：

```text
D:/SillyTavern/SillyTavern-Launcher/SillyTavern/public/scripts/extensions/third-party/LittleWhiteBox/modules/fourth-wall/
```

关键文件：

```text
fourth-wall.js
fourth-wall.html
fw-prompt.js
fw-message-enhancer.js
fw-image.js
fw-voice-runtime.js
```

相关 LittleWhiteBox 框架文件：

```text
LittleWhiteBox/modules/streaming-generation.js
LittleWhiteBox/core/event-manager.js
LittleWhiteBox/core/slash-command.js
LittleWhiteBox/core/iframe-messaging.js
LittleWhiteBox/core/constants.js
LittleWhiteBox/bridges/worldbook-bridge.js
```

## 3. 已有“四次元壁 / 皮下交流”的技术链路

### 3.1 加载与入口

LittleWhiteBox 的 `index.js` 在扩展加载时读取：

```js
extension_settings[LittleWhiteBox].fourthWall
```

如果模块启用，就调用：

```js
initFourthWall()
```

`initFourthWall()` 主要做这些事：

1. 创建页面右侧悬浮按钮。
2. 注册自动吐槽 commentary 事件监听。
3. 初始化图片缓存清理。
4. 初始化主聊天消息楼层增强器。

悬浮按钮 DOM id：

```text
xiaobaix-fw-float-btn
```

点击后调用 `showOverlay()`，创建全局 overlay，并在里面放入 iframe：

```text
xiaobaix-fourth-wall-overlay
xiaobaix-fourth-wall-iframe
```

iframe 加载：

```text
modules/fourth-wall/fourth-wall.html
```

### 3.2 UI 通讯

`fourth-wall.html` 是独立聊天 UI。它不直接调用 SillyTavern API，而是通过：

```js
window.parent.postMessage()
```

和父页面 `fourth-wall.js` 通讯。

常见消息类型：

```text
FRAME_READY
SEND_MESSAGE
REGENERATE
CANCEL_GENERATION
SAVE_HISTORY
SAVE_SETTINGS
RESET_HISTORY
SWITCH_SESSION
ADD_SESSION
RENAME_SESSION
DELETE_SESSION
CLOSE_OVERLAY
TOGGLE_FULLSCREEN
```

父页面通过 `handleFrameMessage()` 接收消息并按 `data.type` 分发。

### 3.3 存储链路

原“四次元壁”的 OOC 聊天历史没有写入主剧情聊天楼层，而是存在当前聊天 metadata 里：

```js
chat_metadata[chatId].extensions[LittleWhiteBox].fw
```

保存调用：

```js
saveMetadataDebounced()
```

它的全局设置和提示词模板则存在：

```js
extension_settings[LittleWhiteBox].fourthWall
extension_settings[LittleWhiteBox].fourthWallPromptTemplates
```

保存调用：

```js
saveSettingsDebounced()
```

### 3.4 提示词链路

提示词主要在 `fw-prompt.js` 里构造。

它会读取：

```text
当前 user 名
当前 char 名
最后一楼 ID
最近主剧情历史
OOC 自己的历史
皮下交流协议
```

读取 SillyTavern 信息时，LittleWhiteBox 封装了一层 slash command 工具。底层主要依赖：

```js
getContext().executeSlashCommands(command, true)
getContext().substituteParams(command)
```

最后构造成类似：

```text
msg1: 顶部 developer / user instruction
msg2: assistant 确认
msg3: 主剧情历史 + OOC 历史 + 协议
msg4: 本轮用户输入，作为 bottom assistant prompt
```

发送给生成桥时：

```js
top64 = base64url(JSON.stringify([msg1, msg2, msg3]))
bottomassistant = msg4
```

### 3.5 生成链路

核心调用在 `fourth-wall.js` 的 `startGeneration()`：

```js
await gen.xbgenrawCommand({
  id: STREAM_SESSION_ID,
  top64: b64UrlEncode(JSON.stringify(topMessages)),
  bottomassistant: msg4,
  nonstream: data.settings.stream ? 'false' : 'true',
  as: 'user',
}, '');
```

关键点：

1. 不直接请求 OpenAI / Claude / Gemini。
2. 不走 SillyTavern 主聊天的发送按钮流程。
3. 复用 LittleWhiteBox 的 `xbgenrawCommand()`。
4. `xbgenrawCommand()` 最终使用 SillyTavern 当前配置的主 API 和模型。
5. 默认可流式，流式时轮询 `getLastGeneration()` 和 `getStatus()`。

流式轮询大致是：

```js
const raw = gen.getLastGeneration(STREAM_SESSION_ID) || '';
const status = gen.getStatus(STREAM_SESSION_ID);
```

停止生成：

```js
gen.cancel(STREAM_SESSION_ID)
```

### 3.6 重要细节：会不会污染主聊天

LittleWhiteBox 的 `xbgenrawCommand()` 在 `streaming-generation.js` 里，为了捕获 SillyTavern 当前上下文，会临时把一条消息 push 到前端内存里的 `chat` 数组：

```js
const originalLength = chat.length;
chat.push(tempMessage);
...
chat.length = originalLength;
```

这发生在 `try/finally` 中。按现有源码看，它用于临时构造生成上下文，随后恢复，不会正常落盘到主聊天文件，也不会成为正文聊天楼层。

我们的插件第一阶段仍要额外约束：

1. 不调用 `/send`。
2. 不调用会把消息插入正文楼层的 SillyTavern 主发送流程。
3. 不主动修改 `getContext().chat`。
4. OOC 历史只写到自己的 metadata。

## 4. 新插件第一阶段 MVP 明确范围

第一阶段目标不是做完整世界书、记忆、提示词检查系统，而是先做到“任意角色卡里能初步跑通”。

第一阶段必须实现：

1. 插件能被 SillyTavern 扩展栏加载。
2. 在任意角色卡主聊天界面显示小悬浮按钮。
3. 点击悬浮按钮打开独立 OOC 聊天窗口。
4. OOC 窗口能显示当前角色名，默认目标是当前主角色卡角色。
5. 用户在 OOC 窗口输入一句并点击发送。
6. 插件调用 LittleWhiteBox 的 `window.xiaobaixStreamingGeneration.xbgenrawCommand()`。
7. 使用 SillyTavern 当前主 API 和当前模型生成回复。
8. 默认流式显示回复。
9. 支持停止当前生成。
10. 角色只在用户点击发送后回复一次，不主动发言。
11. OOC 聊天历史只保存到插件自己的 metadata，不写入 SillyTavern 正文聊天。
12. 刷新页面或切换聊天后不报错。
13. 当前没有角色时，用 `Assistant` 作为兜底目标名。
14. 如果 LittleWhiteBox 生成桥不可用，窗口仍能打开，但发送按钮禁用或显示明确错误。

第一阶段暂不实现：

```text
世界书人物条目选择
总结历史条目选择
独立长期记忆系统
OOC 历史自动精简
专门定制预设
发送前截断
发送前查看完整提示词
自动吐槽
自动发言
图片
语音
主聊天楼层增强
```

第一阶段可以保留一个内部调试开关，但默认不在控制台打印完整 OOC 提示词和聊天内容。

## 5. 对用户当前三个问题的明确回答

### 5.1 第一步实现哪些功能

第一步实现“最小真实闭环”，不是只做空 UI。

完整闭环是：

```text
任意角色卡页面
-> 显示悬浮按钮
-> 打开 OOC 小窗
-> user 发送一句
-> 构造 OOC 提示词
-> 调 LittleWhiteBox 生成桥
-> 当前主 API 流式返回
-> 小窗展示角色回复
-> OOC 历史保存到本插件 metadata
```

第一步只和当前主角色卡对话，不做世界书人物选择。世界书人物条目、总结历史条目、独立记忆、提示词预览、截断策略、专门预设都放到后续阶段。

### 5.2 是否污染 SillyTavern 正文聊天记录

设计上不污染。

第一阶段保存位置：

```js
chat_metadata[chatId].extensions.STFourthWallOOC
```

不保存到：

```js
getContext().chat
```

也不调用：

```text
/send
/gen
主聊天发送按钮流程
```

需要注意的是，LittleWhiteBox 的 `xbgenrawCommand()` 自己会临时操作前端 `chat` 数组来捕获上下文，然后立刻恢复。这个行为来自 LittleWhiteBox 现有实现，不是我们的插件额外写入。按源码逻辑，它不会落盘成正文楼层。

### 5.3 是否会在 SillyTavern 启动终端里出现

正常情况下，本插件不会把 OOC 聊天内容打印到启动 SillyTavern 的 Node 终端。

原因：

1. 插件是前端扩展，运行在浏览器页面里。
2. OOC 历史写入前端 metadata。
3. 第一阶段禁止 `console.log()` 打印完整提示词和聊天正文。

仍可能出现的日志：

1. SillyTavern 本身的 API 请求日志。
2. 上游 API、代理或反代服务自己的请求日志。
3. 浏览器开发者工具控制台里的错误或简短状态日志。
4. LittleWhiteBox 生成桥内部已有的少量调试日志，例如模型兼容处理提示。

这些不等于写入正文聊天记录。

### 5.4 是流式还是非流式

第一阶段默认流式。

调用时使用：

```js
nonstream: 'false'
```

UI 通过轮询：

```js
getLastGeneration(sessionId)
getStatus(sessionId)
```

实时刷新回复内容。

内部保留设置：

```js
stream: true
```

后续可以加 UI 开关切换非流式，但第一阶段默认只做流式即可。

### 5.5 角色是否只能 user 发一句才回复

是。第一阶段必须是严格的：

```text
user 发一句 -> 角色回一句
```

绝对不会做：

```text
自动吐槽
监听主聊天后自动插话
定时主动发言
生成结束后自动补发
角色自己主动开口
```

有且仅有 OOC 小窗内用户点击发送，才触发一次回复：

```js
xbgenrawCommand()
```

停止生成后也不会自动补发。

## 6. 新插件和原“四次元壁”一样的部分

保持一致：

1. 页面悬浮按钮。
2. overlay + iframe 聊天窗口。
3. iframe 通过 `postMessage` 和父页面通讯。
4. 父页面负责调用 SillyTavern / LittleWhiteBox API。
5. OOC 历史存 metadata。
6. 使用 `xbgenrawCommand()` 走当前酒馆主 API。
7. 默认流式输出。
8. 用独立 session id 管理生成状态。
9. 用 `<thinking>` 和 `<msg>` 约束模型输出，最终优先展示 `<msg>`。
10. 切换聊天时取消生成并刷新当前聊天的 OOC 数据。

## 7. 新插件和原“四次元壁”不同的部分

不同点：

1. 第一阶段不做自动 commentary。
2. 第一阶段不做图片和语音。
3. 第一阶段不做主聊天楼层增强。
4. 插件 id、metadata key、DOM id 全部独立，避免和 LittleWhiteBox 原模块冲突。
5. 后续要扩展为可选择世界书人物条目和总结历史条目。
6. 后续要有本插件自己的独立记忆系统。
7. 后续要支持发送前查看完整提示词和截断策略。

## 8. 可复用 LittleWhiteBox 接口

必须复用：

```js
window.xiaobaixStreamingGeneration.xbgenrawCommand()
window.xiaobaixStreamingGeneration.getLastGeneration()
window.xiaobaixStreamingGeneration.getStatus()
window.xiaobaixStreamingGeneration.cancel()
```

建议复用思路但不直接 import 内部路径：

```text
core/event-manager.js
core/slash-command.js
core/iframe-messaging.js
```

原因：

1. 直接 import LittleWhiteBox 内部路径太脆，目录变化会导致本插件启动报错。
2. 独立仓库应该尽量只依赖运行时全局生成桥。
3. iframe 通讯、事件封装、错误兜底可以在本插件内做轻量实现。

暂不复用：

```text
fw-image.js
fw-voice-runtime.js
fw-message-enhancer.js
```

## 9. 会用到的 SillyTavern 接口

计划使用：

```js
extension_settings
getContext
saveSettingsDebounced
saveMetadataDebounced
chat_metadata
eventSource
event_types
```

可能从 `getContext()` 获取：

```js
chatId
chat
name1
name2
characters
characterId
this_chid
executeSlashCommands
substituteParams
```

后续世界书阶段再使用：

```js
loadWorldInfo
world_names
selected_world_info
world_info
METADATA_KEY
```

## 10. 项目目录

外部独立仓库目录：

```text
D:/SillyTavern/ST-FourthWall-OOC
```

建议结构：

```text
ST-FourthWall-OOC/
  README.md
  WORKPLAN.md
  manifest.json
  index.js
  style.css
  iframe/
    ooc-chat.html
  src/
    constants.js
    storage.js
    prompt.js
    generation.js
    iframe-bridge.js
    floating-button.js
    events.js
    worldbook.js
```

安装到 SillyTavern 的位置：

```text
D:/SillyTavern/SillyTavern-Launcher/SillyTavern/public/scripts/extensions/third-party/ST-FourthWall-OOC
```

开发方式：

1. 源码放在 `D:/SillyTavern/ST-FourthWall-OOC`。
2. 测试时复制或目录链接到 `third-party/ST-FourthWall-OOC`。
3. 如果 Windows 目录链接权限不稳定，先用复制方式，保证测试简单。

## 11. manifest 草案

```json
{
  "display_name": "Fourth Wall OOC",
  "loading_order": 1000,
  "requires": [],
  "optional": [],
  "js": "index.js",
  "css": "style.css",
  "author": "local",
  "version": "0.1.0",
  "homePage": "",
  "auto_update": false,
  "minimum_client_version": "1.13.5"
}
```

## 12. 存储设计

全局设置：

```js
extension_settings.STFourthWallOOC = {
  enabled: true,
  stream: true,
  maxChatLayers: 30,
  maxOocTurns: 20,
  ui: {
    floatButtonSide: 'right',
    floatButtonTopRatio: 0.5
  }
}
```

聊天级数据：

```js
chat_metadata[chatId].extensions.STFourthWallOOC = {
  sessions: [
    {
      id: 'default',
      name: 'Default',
      createdAt: 0,
      target: {
        mode: 'currentCharacter',
        name: ''
      },
      history: [
        { role: 'user', content: '', ts: 0 },
        { role: 'assistant', content: '', thinking: '', ts: 0 }
      ]
    }
  ],
  activeSessionId: 'default',
  selectedCharacterEntries: [],
  selectedSummaryEntries: [],
  memories: [],
  summaries: []
}
```

第一阶段只实际使用：

```text
sessions
activeSessionId
target.mode = currentCharacter
history
```

其他字段为后续扩展预留。

## 13. 第一阶段提示词设计

第一阶段提示词要短、稳定、低风险。

默认结构：

```text
你现在不是在续写主剧情，而是在和导演进行 OOC 皮下交流。
你要作为当前角色的皮下演员和设定代理，帮助导演讨论剧情、动机、人物理解、设定一致性和后续安排。
不要把这段 OOC 讨论写成主剧情正文。
不要主动推进剧情。
不要声称你已经修改了 SillyTavern 聊天记录、世界书或角色卡。

当前 user: {{user}}
当前角色: {{char}}

最近主剧情:
<chat_history>
...
</chat_history>

此前 OOC 交流:
<ooc_history>
...
</ooc_history>

导演本轮问题:
<director_message>
...
</director_message>

请用以下格式回答:
<thinking>简短分析，可为空</thinking>
<msg>给导演看的自然 OOC 回复</msg>
```

第一阶段约束：

1. 不输出主剧情正文。
2. 不让模型主动继续剧情。
3. 不修改世界书。
4. 不修改角色卡。
5. 不写入主聊天。
6. 只做导演和角色皮下之间的 OOC 讨论。

## 14. 开发阶段

### Phase 1：最小真实可运行闭环

状态：已实现第一版可测 MVP，并已同步安装到 SillyTavern `third-party/ST-FourthWall-OOC`。

2026-06-05 修复：第一版流式轮询过早把 LittleWhiteBox 尚未启动的 session 判定为结束，导致立即返回 `(no response)`。已加入“必须看见生成启动或已有文本才 finalize”的保护，并在 15 秒内仍未启动时显示明确错误。

2026-06-05 二次修复：诊断显示 `xbgenrawCommand()` 返回了 session id，但 session 没进入流式。已将调用形状改回与原“四次元壁”一致：不预建 session，使用 `top64 + bottomassistant + nonstream:false + as:user`；session id 改为 `xb10`；若流式 8 秒未启动，自动用 `nonstream:true` 补救一次，以区分流式分支问题和主 API 问题。

2026-06-05 三次修复：增加对 LittleWhiteBox `xiaobaix_streaming_completed` 完成事件的监听；非流式补救失败时不再继续空等，而是直接展示真实错误。该修改用于定位 LittleWhiteBox 流式分支内部 `catch {}` 吞掉异常的问题。

2026-06-05 四次修复：修正诊断信息在 reset 后被清空的问题；增加 `callAPI()` 直接 API 探针。探针仍使用 LittleWhiteBox 同一个生成桥和 SillyTavern 当前主 API，但绕过 `processGeneration()` 的泛化错误包装，用于暴露更真实的 API 错误。

2026-06-05 五次修复：诊断显示 `topLens=[175,42,40021]`，第三段上下文过长。第一阶段改为最小闭环策略：主剧情最多 6 层且硬截断到 8000 字，OOC 历史硬截断到 6000 字，世界书注入硬截断到 4000 字，避免简单测试时发送超大提示词。

2026-06-05 六次修复：裸 `{error:true}` 仍出现，怀疑当前后端/代理不接受最后一条 `assistant` 预填消息。调用方式改为 `top64` 放背景，本轮导演输入作为 unnamed prompt 以 `as:user` 传入，最终消息序列以 user 结尾；主剧情硬截断进一步降到 4000 字。

2026-06-05 七次修复：用户指出报错信息不足。新增原始 HTTP 探针：按 LittleWhiteBox 当前 API/model/payload 构造逻辑直接请求 `/api/backends/chat-completions/generate`，错误中显示 HTTP status、响应 body 前 1200 字、provider/model、角色序列、消息长度、max_tokens、代理/自定义 URL 状态，避免继续盲猜。

实现：

```text
manifest.json
index.js
style.css
iframe/ooc-chat.html
src/constants.js
src/storage.js
src/prompt.js
src/generation.js
src/iframe-bridge.js
src/floating-button.js
src/events.js
```

功能：

1. 插件栏可加载。
2. 任意角色卡页面显示悬浮按钮。
3. 点击打开 iframe OOC 窗口。
4. iframe 和父页面通过 `postMessage` 通讯。
5. 读取当前角色名。
6. 保存和恢复当前聊天的 OOC 历史。
7. 构造最小 OOC 提示词。
8. 检测 LittleWhiteBox 生成桥是否存在。
9. 调用 `xbgenrawCommand()`。
10. 默认流式轮询并展示。
11. 支持停止生成。
12. 切换聊天时取消生成并关闭或刷新窗口。
13. 不写入主聊天楼层。

验收：

1. 打开任意角色卡不报错。
2. 能看到悬浮按钮。
3. 能打开 OOC 窗口。
4. 发送一句后角色回复一句。
5. 回复过程中能看到流式变化。
6. 停止按钮可用。
7. 刷新后 OOC 历史仍在。
8. 主聊天窗口没有新增 OOC 楼层。
9. SillyTavern 启动终端没有本插件打印的完整提示词或 OOC 正文。

### Phase 2：世界书人物条目选择

状态：已加入基础两级下拉 MVP：先选择世界书，再选择该世界书中的一个条目；选中条目会保存到插件 metadata，并注入后续 OOC 提示词。

实现：

1. 读取世界书列表。
2. 加载世界书条目。
3. 搜索条目。
4. 勾选一个人物条目。
5. 将选中条目注入 OOC 提示词。

验收：

1. 世界书接口不可用时基础 OOC 仍可用。
2. 选中条目能影响 OOC 回复。
3. 不自动修改世界书。

### Phase 3：总结历史条目选择

实现：

1. 从世界书中筛选或搜索总结历史条目。
2. 用户手动选择。
3. 注入 OOC 提示词。

验收：

1. 选中总结条目能作为上下文。
2. 不自动改写总结条目。

### Phase 4：独立记忆系统

实现：

1. 手动添加记忆。
2. 启用或禁用记忆。
3. 删除记忆。
4. 注入启用的记忆。

验收：

1. 记忆只影响 OOC 回复。
2. 记忆不写入主剧情。

### Phase 5：历史精简和提示词调试

实现：

1. OOC 历史精简。
2. 发送前截断。
3. 查看本轮完整 messages。
4. 自定义 OOC 提示词模板。
5. 后续可考虑专门预设。

验收：

1. 长历史下仍能稳定发送。
2. 调试视图能看到实际发给模型的消息。

## 15. 防报错策略

### 15.1 LittleWhiteBox 不存在

如果：

```js
!window.xiaobaixStreamingGeneration
```

则：

1. 插件仍加载。
2. 悬浮按钮仍显示。
3. OOC 窗口仍可打开。
4. 发送按钮禁用或发送时显示“需要启用 LittleWhiteBox 生成桥”。
5. 不抛未捕获异常。

### 15.2 xbgenrawCommand 不存在

如果：

```js
!window.xiaobaixStreamingGeneration?.xbgenrawCommand
```

则：

1. 不调用生成。
2. UI 显示明确错误。
3. 不写入失败的 assistant 消息。

### 15.3 当前无角色

如果当前没有角色：

```text
target name = Assistant
```

基础 UI 仍可打开。

### 15.4 输出没有 `<msg>`

如果模型没有按格式输出：

1. 流式中先显示可用文本。
2. 结束时优先提取 `<msg>`。
3. 没有 `<msg>` 就用全文作为回复。

### 15.5 metadata 初始化

每次访问前保证：

```js
chat_metadata[chatId] ||= {};
chat_metadata[chatId].extensions ||= {};
chat_metadata[chatId].extensions.STFourthWallOOC ||= {};
```

避免 undefined 报错。

## 16. 关键伪代码

### 16.1 生成调用

```js
async function startOocGeneration(data) {
  const messages = await buildOocMessages(data);
  const top64 = b64UrlEncode(JSON.stringify(messages.top));
  const gen = window.xiaobaixStreamingGeneration;

  if (!gen?.xbgenrawCommand) {
    throw new Error('LittleWhiteBox generation bridge unavailable');
  }

  await gen.xbgenrawCommand({
    id: 'st_fourth_wall_ooc',
    top64,
    bottomassistant: messages.bottom,
    nonstream: 'false',
    as: 'user',
  }, '');
}
```

### 16.2 流式轮询

```js
timer = setInterval(() => {
  const gen = window.xiaobaixStreamingGeneration;
  const raw = gen?.getLastGeneration?.('st_fourth_wall_ooc') || '';
  const status = gen?.getStatus?.('st_fourth_wall_ooc');

  postToFrame({
    type: 'STREAM_UPDATE',
    text: extractMsg(raw) || extractMsgPartial(raw) || raw,
    thinking: extractThinkingPartial(raw),
  });

  if (status && status.isStreaming === false) {
    finalizeGeneration();
  }
}, 80);
```

### 16.3 停止生成

```js
function cancelOocGeneration() {
  clearInterval(timer);
  window.xiaobaixStreamingGeneration?.cancel?.('st_fourth_wall_ooc');
  postToFrame({ type: 'GENERATION_CANCELLED' });
}
```

## 17. 执行顺序

必须按顺序做：

1. 跑通插件加载。
2. 跑通悬浮按钮和 iframe UI。
3. 跑通 metadata 历史保存。
4. 跑通 LittleWhiteBox 生成桥。
5. 跑通流式显示和停止。
6. 验证不会写入主聊天。
7. 再接世界书人物条目。
8. 再接总结历史条目。
9. 再做独立记忆系统。
10. 最后做提示词调试、截断、精简和专门预设。

第一阶段完成后，插件应该已经能在任意角色卡中完成一次真实的 OOC 对话测试。
