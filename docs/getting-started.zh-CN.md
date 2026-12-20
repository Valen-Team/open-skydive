# 第一次使用 Open Skydive

[English](getting-started.md) · [下载 v0.6.2](../README.zh-CN.md#download) · [从源码运行](../README.zh-CN.md#build) · [MCP 指南](mcp.md)

> 本指南适用于 [Open Skydive v0.6.2](../README.zh-CN.md#download)。可以先在离线画布练习，再选择要共享的屏幕或区域。

## 1. 离线改一张海报（免密钥、免权限）

打开 **Open Skydive**，点 **一键体验**。画布会换配色、把标题改成 Golden Hour，再圈出收藏。想自己操作，可以点 **进入练习画布**。如果只想在页面内练习，可以下载[最新版单文件 HTML](https://github.com/Valen-Team/open-skydive/releases/latest/download/open-skydive.html) 后用浏览器打开。

<img src="media/launch-zh.png" width="560" alt="欢迎页可一键体验、设置语音或连接真实桌面">

打开 **♫ 夜航现场 → 海报**，粘贴这句话并按 Enter：

```text
把海报底色换成奶油黄，日期改到8月24日，把 ALL NIGHT 贴纸贴到唱片上
```

检查底色、**08.24** 和唱片上的贴纸。点 **导出** 保存可编辑的 `.excalidraw` 文件，点 **×** 返回画布。这个练习使用本地规则。[看首次打开和上手实录](media/first-run-zh.mp4?raw=true)

## 2. 不用密钥，在浏览器里查找出发时间

这项练习需要键盘输入，请使用 macOS、Windows 或 Linux X11。[Wayland](#linux) 暂不支持键盘输入。

1. 下载[示例徒步手册](field-guide-zh.html?raw=true)，用浏览器打开。
2. 点 **控制电脑**。连接多块显示器时可选择 **目标显示器**（欢迎页上叫 **共享屏幕**）。点 **框选工作区** 框住网页。若应用无法唯一匹配显示器，请重新选择。
3. 选择 **本地指令**，关闭 **只标注，不操作**，点 **开启桌面控制**。
4. 点一下网页让浏览器获得焦点，在浮动控制条输入 `查找，然后输入“日落山脊”`，按 Enter。
5. 核对目标窗口，分别点 **确认执行** 允许查找快捷键和文字输入。浏览器应高亮“日落山脊”，出发时间是 **17:40**。

**虚拟指针、焦点和接管**

- 选区限制截图和指针目标。点击可能切换焦点，键盘输入会发往当前焦点窗口。
- 规划时，透明叠加层上的蓝色指针会标出目标。点击时会短暂移动系统光标，只有在你未接管时才会归位。
- 默认忽略鼠标轻微移动。希望在规划时移动鼠标就能中断任务，可开启 **移动鼠标即接管**。
- 按一次 **Esc** 中断任务并停止收音和播报。一秒内按两次 **Esc** 退出桌面控制。已执行的操作无法撤回。

桌面控制和本地快捷指令开启时，输入「在 Edge 浏览器打开 https://example.com」会把网址直接交给已安装的浏览器。模型建议的点击和输入仍按审批设置执行。

## 3. 连接视觉模型与选择审批档位

<a id="model-setup"></a>

### 配置视觉模型

在首页点 **连接真实桌面**（若在练习画布中，先点 **返回首页**）。切换服务商会清空尚未保存的密钥。

- **密钥识别。** 应用在本机根据前缀推荐服务商。遇到 `sk-` 等共用前缀时，会先请你确认接收方再发送密钥。
- **OpenAI：** 选择 OpenAI 可使用 `gpt-6.1-terra`。粘贴[在 OpenAI 平台创建的密钥](https://platform.openai.com/api-keys)并点 **测试连接**。在 **更多设置 → 模型连接** 中可切换 `gpt-6-luna`、`gpt-6.2-sol` 或支持 Responses 图片输入和 JSON 输出的自定义模型 ID。
- **DeepSeek：** 使用 DeepSeek V4.1 Flash（`deepseek-flash`）。粘贴[在 DeepSeek 开放平台创建的密钥](https://platform.deepseek.com/api_keys)并点 **测试连接**。
- **Gemini Vision。** 粘贴 Google AI Studio 密钥后点 **测试连接**。也可以设置 `GEMINI_API_KEY` 和可选的 `GEMINI_MODEL`（默认 `gemini-2.5-flash`）。
- **Anthropic Claude 与 OpenRouter：** 各自提供独立服务商入口（`ANTHROPIC_API_KEY`、`OPENROUTER_API_KEY`）。
- **本机模型（Ollama / LM Studio）：**
  - **手动设置。** 先在本机启动 Ollama 或 LM Studio，填入已安装的视觉模型 ID 并沿用预填本机地址，无需鉴权时密钥可留空。
  - **自动发现。** 在欢迎页点 **本机模型**，应用会直接探测 `127.0.0.1:11434`（Ollama）和 `127.0.0.1:1234`（LM Studio），不经过代理，也不跟随重定向。点 **重新检测** 刷新，点 **验证并选用** 测试图片输入。在 **更多设置 → 模型连接** 中可点 **检测本机模型**。如需在本机处理，请使用本地部署的模型，选择 **单脑** 并关闭云端功能。开启远端 **双脑** 复核会把截图发给界面显示的复核方。
- **Codex 账号。** 安装官方 Codex CLI，选择 **Codex（本机 CLI）**，如有需要点 **登录 Codex 账号**。测试会向 OpenAI 发送内置测试图和提示词。规划时，`codex app-server` 会把截图和任务上下文发往 Codex 服务，消耗账号额度。只读会话禁用外部工具、MCP、网页搜索和本地历史记录。暂不支持流式预览或 AX。已在 macOS 上验证 `codex-cli 0.172.0`，Windows 和 Linux 待验证。
- **自定义服务。** 设置页面要求填写 **服务地址**、**主模型** ID、**API 密钥** 和 **API 协议**（Responses `/v1/responses` 或 Chat Completions `/v1/chat/completions`）。公网服务须使用 HTTPS，仅本机或私有 IP 可用明文 HTTP。连接无需密钥的本地服务时，请选择 Ollama 或 LM Studio。

已配置模型的用户通常会直接看到悬浮控制栏，点 **返回首页** 可回到欢迎页。唤出面板时是否自动收音由[托盘设置](#tray)控制。

### 测试连接并选择共享范围

1. 点 **测试连接**。视觉通道会发送一张内置测试图和固定短文本，验证图片输入与 JSON 输出；云端接口可能产生 API 费用。
2. 共享整块所选屏幕时，核对服务商与权限后点 **允许截图并开启桌面控制**。只共享部分画面时，打开 **更多设置** 应用连接，再点 **框选工作区** 框住目标窗口。
3. 让屏幕显示徒步手册，先试试 `圈出出发时间`，再尝试打开搜索框并输入查询词等跨步骤任务。

界面中填写的密钥默认只在本次运行有效。系统支持加密存储时可选择记住密钥。应用新连接会替换已保存的记录。从源码运行时，可将 [`.env.example`](../.env.example) 复制为 `.env`，填写模型配置后重启。应用内已保存并加载的连接优先于这些模型配置。文件末尾标明仅从进程环境读取的选项，需要在启动相应程序时设置。

**模型收到的数据。** 视觉任务可能发送截图、指令、转写片段和近期操作。开启 DeepSeek 提前定位后，打开麦克风就会发送一张截图。

在 macOS 上，支持辅助功能（AX）的**单脑**视觉模型提供 **共享可见控件信息（辅助功能）** 选项，仅限当前会话。开启后还会发送可见控件名称、父级上下文、角色、状态和几何信息。AX 元数据会过滤输入值，截图中仍可能出现可见文字，共享前请把敏感内容排除在选区外。切换范围、模型或连接后需要重新授权。启动时设置 `SKYDIVE_AX_TREE=0` 可禁用 AX。单脑模式支持流式规划与 AX 同时使用，双脑模式不支持 AX。

<a id="approval"></a>

### 选择单脑或双脑与审批档位

建议先选 **单脑**（单个视觉模型规划下一步），或开启 **双脑**（默认由 **Valen 4B** 基于无标记原图独立判断意图、定位、风险与结果；位置不一致会拦截点击，额外请求可能增加延迟与费用）。

使用桌面视觉模型并关闭 **只标注，不操作** 后，可选择 **审批档位**。首次使用默认为 **智能审批**，升级用户可能沿用已有偏好。本地指令和 MCP 操作有各自的审批规则。

| 审批档位 | 行为说明 |
| --- | --- |
| **每次询问**（`always`） | 每次真实点击、拖动、键入和按键都需明确确认，禁用自动倒计时与合并批准。 |
| **智能审批（推荐）**（`smart`） | 自动执行经核验的低风险步骤。双脑模式下，自动点击还需复核方在无标记截图上独立定位到同一目标并判定为低风险。输入文字需单独判定。复核失败不会降为单脑自动点击。 |
| **Turbo（仅本次生效）**（`turbo`） | 仅限单脑。处理文字指令时，可直接点击发送、按 Enter 或 Shift+Enter，自动发送普通单行消息。也可加快编辑、导航和非敏感拖动。切换范围、退出桌面控制或重启都会清除 Turbo。 |

智能审批和每次询问都会在发送消息前请你确认。**三档都需要确认**的操作包括通过语音指令发送消息、群发、发送含密钥的草稿、删除、支付、发布、授权、终端输入、操作敏感控件或受保护区域、使用危险快捷键以及输入多行文本。

**v0.6.1** 针对文字指令提供独立选项，包括 **合并确认连续键盘输入** 和单脑模式下的 **自动执行常规操作**。点击 AX 控件仍需逐次确认。

如需自定义双脑复核方（如 `SKYDIVE_DUAL_DECIDER=jev` 配合 `TYPESAFE_API_KEY`、`SKYDIVE_DUAL_DECIDER=decisions` 或 `SKYDIVE_DUAL_DECIDER=planner`），详见[决策服务配置](performance.md#decision-providers)。任务中可以说「改口，标题照旧，改选晚场」，使旧待确认动作失效并重新观察界面。

<details>
<summary>DeepSeek Flash 文本模式的可选核验</summary>

在 **自定义服务** 中选择 **Responses** 时，`deepseek-v4.1-flash` 和带四位数字后缀的 ID 沿用 OCR 文本路径；若该部署支持图片输入，可选 **Chat Completions** 使用视觉功能。

开启「用决策模型核对任务结果」后，应用可在本地检查练习画布上的收藏、取消收藏和重置，其他任务由核验模型对照目标与 OCR 文本或画布状态判断。此选项默认关闭，启用后默认使用 Valen，也可配置 `SKYDIVE_GOAL_DECIDER=jev` 和 `TYPESAFE_API_KEY`。

</details>

## 4. 本机语音、离线 TTS、Gemini Live 与托盘控制

### 本机中英语音识别

在欢迎页选择 **设置语音 → 下载语音包**（约 134 MB）。应用会校验 SHA-256。点 **开始检测** 检查麦克风音量，6 秒后自动停止。安装语音包后，点 **开始测试** 并读出提示短语，可查看本机转写结果。测试最多持续 12 秒，不上传音频，也不执行指令。只用键盘时可跳过。

- **语音预热。** 安装语音包后，**语音与操作选项 → 待命时预热本地语音** 会预加载识别模型，不打开麦克风。可在此关闭，或在启动时设置 `SKYDIVE_SPEECH_WARMUP=0`。
- **本机离线语音播报（默认关闭）。** 在 **语音与操作选项** 中开启后，会简短提示完成、中断和确认请求。外放时，播报期间暂停收音。戴耳机时可开启 **耳机模式**，用说话打断播报。也可按 **Esc** 或点 **停止播报**。

### Gemini Live（默认关闭）

1. 配置 `GEMINI_API_KEY`（默认 `GEMINI_LIVE_MODEL=gemini-live-1`）。打开 **Gemini Live 实时语音**，阅读数据共享说明，点 **开启实时语音**。麦克风音频将持续发往 Google，可能产生费用。纯语音模式不发送画面，也不能操作桌面。
2. 如需共享画面，先开启桌面视觉或只标注模式，核对显示器或选区，再单独授权 **共享选区画面（允许受控桌面动作）**。只标注模式禁止输入。控制模式下的操作仍需经过会话核验，并遵守当前审批和双脑设置。
3. 点 **关闭实时语音** 结束连接。

<a id="tray"></a>

### 托盘与按住说话（默认关闭）

- 在 **托盘与启动选项** 中打开 **关闭窗口时常驻系统托盘**。隐藏到托盘会停止当前任务、收音、抓屏、Gemini Live、离线播报和桌面桥接访问。重新打开后需要再次授权共享画面，未完成的任务不会恢复。**唤出时自动开始听** 需要单独开启。macOS 和 Windows 开启托盘常驻后还可选择 **开机静默自启**。
- 在 **语音与操作选项 → 语音触发方式** 中选择 **面板内按住说话（PTT）**。按住面板麦克风按钮，或聚焦该按钮后按住**空格键**，松开提交。按 **Esc**、失焦或麦克风断开都会取消本次语音。全局快捷键仍用于切换收音。

<a id="demos"></a>

## 5. 跟着实录用语音操作

[按时间查看两段视频的全部口令和动作数](examples/voice-commands.md)。前两段用[源码版](../README.zh-CN.md#build)、英文菜单和带英文数据的 Tesseract。按第 2 节框选应用，打开 **语音与操作选项 → 本地文字定位**，关闭 **只标注，不操作**。把浮动条拖到右下角，点麦克风。每次说一条，核对目标并确认，等动作完成再继续。

**[编辑 PPTX](media/impress-voice.mp4?raw=true)**　用 LibreOffice Impress 打开[原稿副本](examples/Studio.pptx?raw=true)，让第一页的画布获得焦点。

1. 说 `Press tab, then press enter, then select all`，选中标题后说 `Type chasing light, then page down`。
2. 通过 **Slide → Move → Slide Down** 把徒步照片移到湖景之后。菜单顺序会因版本而异，请核对高亮项。
3. 逐页改标题，保存后从头放映。说 `Page down` 翻页，对照[实录保存的文件](examples/Chasing-light.pptx?raw=true)。

**[在 JupyterLab 导出报告](media/jupyter-voice.mp4?raw=true)**　把 [Study.ipynb](examples/Study.ipynb?raw=true) 下载到空目录。需要 pandas 和 Matplotlib，实录使用 Matplotlib 3.10.1 附带的 `Stocks.csv`。

1. 下载版把辅助函数放在最上面的代码格。展开检查，确认可信后运行。点选 `# 01` 左侧的空白区域。
2. 说 `Press up then press enter then select all`，再说 `Type market review, then click run, then press down, then press enter`。
3. 说 `Click Run, then click Run Selected Cell` 读入数据。在空白单元格中用 `Press enter, then type prices, then click run, then press down, then press enter` 查看原始数据。确认变量名为小写 `prices`。
4. 继续逐格运行，等待两张图和 **Saved** 提示。用浏览器打开生成的 `Report.html`，对照[实录导出的报告](examples/Report.html?raw=true)。

**[LibreOffice Calc 计算平均值](media/calc-averages.mp4?raw=true)**　选择 DeepSeek 单脑模式，打开[练习表格](examples/browser-timings.xlsx?raw=true)，选中 **B12**。依次说「计算单脑的平均耗时并填入当前单元格」「按一下右方向键就结束任务」「计算双脑的平均耗时并填入当前单元格」。第三句之前确认选中 **C12**。两条公式应为 `=AVERAGE(B6:B11)` 和 `=AVERAGE(C6:C11)`，结果分别为 **5665.33** 和 **5650.67** 毫秒。数据来自[12 次实测](benchmarks/native-browser.json)。

## 6. 环境诊断、MCP 与常见问题

在源码目录运行以下只读检查。`macos` 提示表示需要在应用的 **环境与权限自检** 中查看 macOS 权限。`speech` 提示表示未找到可选语音包，仍可打字操作。

```sh
node tools/doctor.mjs --json
```

从源码目录运行以下命令接入 **Claude Code**、**Codex**、**Cursor** 或 **OpenCode**。可将 `claude` 替换为相应客户端的小写名称。

```sh
node desktop/mcp.mjs --status
node desktop/mcp.mjs --print-config claude
```

- **v0.6.0–v0.6.1 安装包**需要在启动桌面应用和 stdio 服务时为两端设置相同的 `SKYDIVE_MCP_PORT` 和 `SKYDIVE_MCP_TOKEN`。妥善保管令牌。
- **v0.6.2 及之后的版本**可开启 **设置 → 语音与操作选项 → 允许本机 MCP 自动发现**，改用 `bridge.json`。同一系统账号下的其他进程可读取其中的令牌。参见[客户端配置指南](../skills/open-skydive/SKILL.md)。
- 查看 `--status` 输出中的 `permissions.observe`。新启动的服务显示 `standalone-full-screen` 时，可能截取整个主屏。为 stdio 服务设置 `SKYDIVE_MCP_BRIDGE_ONLY=1`，即可将抓屏范围限制在应用已共享的区域。部分工具会把图片发给配置的 Valen 服务。详见 [MCP 权限与数据流](mcp.md)。

<a id="linux"></a>

### Linux 桌面和打包

- **X11** 配合 `libX11` 和 `libXtst` 是已验证的完整桌面控制路径。
- **Wayland** 通过 XDG Desktop Portal 工作。请安装桌面对应的门户后端、Python 3 和 PyGObject。直接采集 PipeWire 流还需安装 GStreamer 和 PipeWire 插件。默认只申请 ScreenCast 权限用于标注。指针控制还需要经过验证的全局急停快捷键和 RemoteDesktop 指针权限。键盘注入和光标归位均已禁用。启动时设置 `SKYDIVE_WAYLAND_PORTAL=0` 可关闭门户，应用不会回退到 XWayland。
- **AppImage（仅源码版）** 是独立的打包选项。在 Linux x64 上将 `appimagetool` 加入 `PATH`，或将 `APPIMAGETOOL` 设为该工具的路径。在源码目录装好依赖后运行 `npm run package:linux -- --appimage`。GNOME/KDE Wayland 会话和全新 Linux 主机上的 AppImage 启动仍待真机验证。

### 遇到问题

- **无法控制窗口。** macOS 请在“隐私与安全性”中授予**辅助功能**与**录屏**权限。Windows 请使用普通权限窗口。Linux 请[检查桌面会话](#linux)。
- **连接失败或本机模型被拒绝：** 检查网络、密钥、额度与模型权限；本机 Ollama / LM Studio 模型必须通过内置蓝方块测试图校验，纯文本模型会被拒绝。
- **macOS 终端能运行 Codex，Open Skydive 却找不到。** 按 **⌘Q** 完全退出 Open Skydive。在能运行 `codex --version` 的终端执行 `open -a "Open Skydive" --env "PATH=$PATH" --env "SKYDIVE_CODEX_PATH=$(command -v codex)"`，再点击**刷新状态**。这样应用本次启动时就能沿用终端查找 Codex 和 Node.js 的路径。
- **Codex 账号不可用。** 确认 CLI 已登录。需要时，在启动环境中指定 `SKYDIVE_CODEX_PATH`。无法验证只读隔离时，应用会阻止规划。
- **定位不准：** 缩小共享工作区选区，同时保留目标周围的文字标签。
- **语音包下载失败：** 默认从 GitHub 直连下载。如速度较慢，可设置 `SKYDIVE_GITHUB_MIRRORS=auto` 或[离线安装](packaging.md#optional-speech-pack)。
