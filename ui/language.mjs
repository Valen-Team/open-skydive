const requested =
  (typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : '') ||
  (typeof localStorage !== 'undefined' ? localStorage.getItem('language') : '') ||
  globalThis.navigator?.language ||
  'en'
export const en = !requested.toLowerCase().startsWith('zh')

const translations = {
  '屏幕已锁定，请解锁后再开启桌面控制': 'The screen is locked. Unlock it before starting desktop control.',
  '无法确认屏幕状态，已暂停桌面控制': 'Unable to check the screen lock. Desktop control is paused.',
  移动控制条: 'Move panel',
  移动控制条到左上角: 'Move panel to top left',
  移动控制条到右上角: 'Move panel to top right',
  移动控制条到左下角: 'Move panel to bottom left',
  移动控制条到右下角: 'Move panel to bottom right',
  只能在桌面模式下移动控制条: 'The panel can only be moved in desktop mode.',
  移动控制条后请重新观察屏幕再提交动作: 'Observe the screen again after moving the panel before submitting more actions.',
  启动引导: 'Getting started',
  欢迎使用: 'Welcome to',
  '说一句话，或输入一条指令，让电脑跟上你的想法。': 'Speak or type a command to guide your desktop.',
  一键体验: 'Try the demo',
  '无需账号，试用真实桌面': 'Try on your real desktop — no account',
  '60 秒内先在真实屏幕预演，再执行一次可逆滚动。无需密钥或联网。':
    'Preview on your real desktop and run one reversible scroll in 60 seconds. No key or internet needed.',
  '免 Key 真实桌面试用': 'Real desktop trial — no key',
  预演准备: 'Ready to preview',
  '无需账号、密钥或联网。先在真实屏幕覆盖层预演，再执行一次可逆滚动。':
    'No account, API key, or internet required. Preview on your real screen overlay first, then run one reversible scroll.',
  '请准备一个可滚动的普通窗口（如网页、文档或笔记）放在当前共享区域内。':
    'Keep a normal scrollable window (such as a web page, document, or notes) inside this shared area.',
  '第 1 步 · 透明覆盖层预演（零系统输入）': 'Step 1 · Transparent overlay dry-run (zero OS input)',
  '预演只在真实屏幕覆盖层显示蓝色瞄准光标、轨迹箭头与拟执行摘要，不会触发真实鼠标、键盘、剪贴板、外部链接或任何网络请求，无需辅助功能权限。':
    'Dry-run only renders a blue virtual pointer, arrow, and summary on the transparent overlay. Zero mouse, keyboard, clipboard, external link, or network activity, and no Accessibility permission required.',
  '先预演：向下滚动一点': 'Preview first: scroll down a little',
  试用快捷指令: 'Trial quick commands',
  向下滚动一点: 'Scroll down a little',
  向上滚动一点: 'Scroll up a little',
  在屏幕标注提示: 'Mark a note on screen',
  输入本地指令: 'Type a local command',
  '输入本地指令（如：向下滚动一点 / scroll down a little）':
    'Type a local command (e.g. scroll down a little)',
  运行: 'Run',
  停止: 'Stop',
  '第 2 步 · 实际执行一次可逆滚动': 'Step 2 · Run one reversible scroll for real',
  '确认预演位置后点击实际执行。系统仅在此时按需检查控制权限并复核目标窗口位置。':
    'Click Run for real after checking the preview. System permissions and target window bounds are checked only when you execute.',
  实际执行: 'Run for real',
  '反向滚动（撤回）': 'Reverse scroll (undo)',
  '当前会话无法核对目标窗口，请继续预演模式': 'This session cannot verify the target window. Continue in dry-run mode.',
  重新选择区域: 'Reselect area',
  需要系统桌面控制权限: 'Desktop control permission required',
  打开辅助功能设置: 'Open Accessibility settings',
  打开屏幕录制设置: 'Open Screen Recording settings',
  重新检测并重试: 'Recheck & retry',
  继续预演模式: 'Continue in dry-run mode',
  回到离线练习画布: 'Open offline practice canvas',
  '当前为离线免 Key 本地指令模式': 'Offline keyless local command mode',
  连接视觉模型: 'Connect a vision model',
  结束试用: 'End trial',
  欢迎引导: 'Welcome guide',
  重新打开欢迎引导: 'Reopen welcome guide',
  '预演模式下禁止真实系统输入': 'Real OS input is blocked in dry-run mode.',
  '预演模式下禁止打开外部链接或应用': 'Opening external links or apps is blocked in dry-run mode.',
  '请先开启真实桌面控制后再实际执行': 'Enable real desktop control before running for real.',
  '请先点击共享区域内一个可滚动的普通窗口，然后再实际执行':
    'Click a normal scrollable window inside the shared area before running for real.',
  '目标窗口被控制条遮挡，请移动窗口或重新框选区域':
    'The target window is covered by the floating bar. Move the window or reselect the area.',
  '目标窗口被其他窗口遮挡，请先将目标窗口置于最前或重新框选区域':
    'The target window is covered by another window. Bring it to the front or reselect the area.',
  '未观察到目标窗口发生可见滚动，请确认所选窗口处于可滚动位置后重试':
    'No visible scroll was observed in the target window. Make sure the window can scroll and try again.',
  '试着换配色、改标题、圈出收藏。无需密钥或桌面权限。': 'Change colors, edit a title and circle a button. No API key or desktop permissions needed.',
  '下载离线语音包，测试麦克风': 'Download offline speech and test your mic',
  连接真实桌面: 'Connect your desktop',
  '选择视觉模型，设置桌面权限': 'Choose a model and review permissions',
  '语音在本机识别。只想打字？可以跳过这一步。': 'Speech recognition runs locally. Skip this step if you prefer typing.',
  '1 · 离线中英语音': '1 · English and Chinese',
  '从 GitHub 下载并校验，安装后可离线使用。': 'Download from GitHub and verify the files for offline use.',
  '从 GitHub 下载并校验，或导入本地 .tar.bz2 离线归档，安装后可离线使用。':
    'Download from GitHub and verify, or import a local .tar.bz2 archive for offline use.',
  '已内置中英语音包，断网即可离线使用。': 'Built-in Mandarin and English speech pack ready for offline use.',
  导入离线归档: 'Import archive',
  '选择本地已下载的 .tar.bz2 语音归档，校验 SHA-256 后离线安装':
    'Choose a downloaded .tar.bz2 archive, verify SHA-256, and install offline',
  '正在校验并导入离线语音包…': 'Verifying and importing the offline speech archive…',
  导入失败: 'Import failed',
  '请选择 .tar.bz2 格式的离线语音包归档': 'Choose a .tar.bz2 offline speech archive.',
  '离线语音归档校验失败，请确认文件完整且为官方中英语音包':
    'Archive SHA-256 verification failed. Make sure the official speech archive is intact.',
  '离线语音归档导入失败，请检查文件后重试': 'Failed to import the offline speech archive. Check the file and try again.',
  '2 · 测试麦克风': '2 · Test your microphone',
  已下载: 'Downloaded',
  尝试第三方镜像: 'Try third-party mirrors',
  '镜像站会收到你的 IP 地址和公开下载链接。下载后仍会校验文件。':
    'Mirrors receive your IP address and the public download URL. The file is still verified.',
  '语音包安装失败，请检查磁盘空间和写入权限': 'Speech pack installation failed. Check disk space and write permissions.',
  '正在后台下载语音包…': 'Downloading speech pack in the background…',
  '正在下载…': 'Downloading…',
  开始检测: 'Test mic',
  停止检测: 'Stop test',
  输入音量: 'Input level',
  '点击检测后，请允许麦克风访问并说几句话。只检测音量，6 秒后自动停止。': 'Allow microphone access and speak. This checks volume only and stops after six seconds.',
  '请允许使用麦克风…': 'Allow microphone access…',
  '请说几句话，看看音量条是否移动。': 'Say something and watch the input level.',
  '已检测到声音，麦克风可用。': 'Sound detected. Your microphone works.',
  '未检测到声音，请检查静音开关或更换输入设备。': 'No sound detected. Check mute or choose another input.',
  '请在系统隐私设置中允许麦克风访问，然后重试。': 'Allow microphone access in system privacy settings, then try again.',
  '麦克风已断开，请重新检测。': 'Microphone disconnected. Try again.',
  '无法使用麦克风，请检查设备连接后重试。': 'Check your microphone connection and try again.',
  打开麦克风设置: 'Open microphone settings',
  '3 · 测试短语（本机识别）': '3 · Test a phrase locally',
  '请先安装离线语音包，再测试短语。': 'Install the offline speech pack to test a phrase.',
  请先停止当前的语音或桌面控制: 'Stop listening or using desktop control before testing.',
  开始测试: 'Start test',
  停止测试: 'Stop test',
  '正在准备本地语音识别…': 'Preparing local speech recognition…',
  '识别正确，本地语音可用。': 'Recognized correctly. Local speech works.',
  '没有听到测试短语，请靠近麦克风再说一次。': 'Did not hear the test phrase. Move closer and say it again.',
  '本地语音识别失败，请检查语音包后重试。': 'Local speech failed. Reinstall the speech pack and try again.',
  去画布试一试: 'Try the practice canvas',
  继续连接真实桌面: 'Continue to desktop setup',
  '选一个服务商，填入密钥即可开始。语音包可稍后安装。': 'Choose a provider and enter your key. You can set up speech later.',
  '按你的使用方式选一条连接路径。语音包可稍后安装。': 'Choose how you want to connect. You can set up speech later.',
  模型连接方式: 'Connection method',
  'API 服务商': 'API provider',
  '使用 ChatGPT 账号': 'Use ChatGPT account',
  '复用订阅登录，免 API 密钥': 'Sign in with your ChatGPT plan, no API key',
  '使用 API Key': 'Use API Key',
  'OpenAI、DeepSeek、Gemini、NVIDIA 等': 'OpenAI, DeepSeek, Gemini, NVIDIA, and more',
  连接已有本机服务: 'Connect local service',
  'Ollama / LM Studio 只读发现': 'Read-only Ollama / LM Studio discovery',
  自定义端点: 'Custom endpoint',
  'OpenAI 兼容服务地址': 'OpenAI-compatible endpoint',
  '连接已有本机服务（Ollama / LM Studio）': 'Connect existing local service (Ollama / LM Studio)',
  '仅只读探测本机 127.0.0.1:11434 与 127.0.0.1:1234（禁用代理与重定向），不会代你下载模型或拉起/停止推理服务。选用时会用内置蓝方块图片测试；兼容性测试通过只表示能处理测试请求。':
    'Read-only probe of loopback 127.0.0.1:11434 and 127.0.0.1:1234 (no proxies or redirects). Open Skydive never downloads models or starts/stops local inference services. Selecting a model runs a built-in blue-square test; passing the compatibility test only means the model handled the test request.',
  '未检测到运行中的本机服务，或尚未拉取模型。本应用不会代你下载模型或启动本机服务；可手动填写地址、重新选择连接方式，或返回免密钥试用。':
    'No running local service or models found. Open Skydive does not download models or start local services for you. Enter an endpoint manually, choose another connection method, or return to the keyless trial.',
  返回免密钥试用: 'Return to keyless trial',
  重新选择: 'Choose again',
  保留原连接: 'Keep current connection',
  更换连接: 'Switch connection',
  准备官方登录组件: 'Prepare official sign-in component',
  离线导入组件包: 'Import offline archive',
  取消准备: 'Cancel preparation',
  重试下载: 'Retry download',
  沿用已有登录: 'Reuse existing sign-in',
  重新登录: 'Sign in again',
  '登录 ChatGPT 账号': 'Sign in with ChatGPT',
  '确认使用 ChatGPT 账号': 'Use ChatGPT account',
  '替换已保存连接': 'Replace saved connection',
  '仅本次会话使用 ChatGPT 账号': 'Use ChatGPT account for this session only',
  更多自定义选项: 'More custom options',
  '输入模型 ID': 'Enter model ID',
  '请先核对服务地址，测试会将密钥发给该服务，可能产生 API 费用。兼容性测试通过只表示能处理测试请求。':
    'Verify the base URL first. Testing sends your key to that service and API charges may apply. Passing the compatibility test only means the model handled the test request.',
  '测试会向 OpenAI 发送内置蓝方块图片和固定短文本，可能消耗 ChatGPT / Codex 账号额度。兼容性测试通过只表示能处理测试请求。':
    'The test sends a built-in blue square and a fixed short prompt to OpenAI and may use your ChatGPT / Codex quota. Passing the compatibility test only means the model handled the test request.',
  '测试只发送内置图片和固定短文本，可能产生 API 费用。兼容性测试通过只表示能处理测试请求。':
    'Sends a built-in test image and a fixed short prompt. API charges may apply. Passing the compatibility test only means the model handled the test request.',
  '测试会给主模型发送固定短文本，不含画面或声音。可能产生费用。兼容性测试通过只表示能处理测试请求。':
    'Sends a fixed short text prompt to the primary model without images or audio. Charges may apply. Passing the compatibility test only means the model handled the test request.',
  '使用系统加密存储记住密钥（不勾选仅本次生效，保留原已保存连接）':
    'Remember key in encrypted system storage (unchecked: session only, preserves saved connection)',
  '使用系统加密存储记住本机连接（不勾选仅本次生效，保留原已保存连接）':
    'Remember local connection in encrypted system storage (unchecked: session only, preserves saved connection)',
  '使用系统加密存储记住此连接（不勾选仅本次生效，保留原已保存连接）':
    'Remember this connection in encrypted system storage (unchecked: session only, preserves saved connection)',
  '下载或导入组件时会校验 SHA-256。登录状态由本机 Codex 保存，其他应用也可能使用。“仅本次”只适用于 Open Skydive 的连接设置。':
    'Downloads and imports are verified with SHA-256. Codex saves your sign-in on this device and other apps may use it. “This session only” applies only to the Open Skydive connection.',
  '本机 Codex CLI 会读取现有配置并保存 ChatGPT 登录状态，即使不记住连接也会保留登录。执行任务时会向 OpenAI 发送指令、近期操作和所选屏幕的截图。':
    'The local Codex CLI reads its configuration and saves your ChatGPT sign-in even if you leave Remember unchecked. Tasks send instructions, recent actions and screenshots of the selected display to OpenAI.',
  '登录会更新本机 Codex 的共享账号，可能影响终端和其他应用。即使选择“仅本次”或取消切换，登录状态仍会保留。继续登录吗？':
    'Signing in updates the shared Codex account on this device and may affect your terminal and other apps. You stay signed in even if you select “This session only” or cancel the connection switch. Continue signing in?',
  '检测到本机已有 ChatGPT 登录状态，是否沿用？':
    'Existing ChatGPT sign-in detected on this machine. Reuse it?',
  '已确认沿用本机 ChatGPT 登录状态。可先测试兼容性，或确认切换到此连接。':
    'Confirmed reusing existing ChatGPT sign-in. Run a compatibility test or confirm to switch.',
  'ChatGPT 账号已登录。请按需测试兼容性，确认后再切换或保存连接。':
    'Signed in with ChatGPT. Run a compatibility test if desired, then confirm to switch or save.',
  '已取消准备登录组件。原有配置保持不变。': 'Component preparation cancelled. Your existing setup was not changed.',
  '组件包 SHA-256 校验失败，已丢弃，未改动已有配置。':
    'SHA-256 checksum mismatch. Discarded without changing your existing setup.',
  '组件解压失败或包含不安全路径，未改动已有配置。':
    'Archive extraction failed or contained unsafe paths. Existing setup unchanged.',
  '登录组件自检失败，未改动已有配置。':
    'Component executable self-check failed. Existing setup unchanged.',
  '官方登录组件下载失败，请重试或选择离线导入组件包。':
    'Download failed. Retry or import an offline component archive.',
  '当前平台暂不支持自动准备官方登录组件。': 'Automatic preparation is not supported on this platform.',
  '兼容性测试通过（仅表示能处理测试请求）。确认后即可切换或保存连接。':
    'Compatibility test passed (only means the model handled the test request). Confirm to switch or save.',
  '也可以在下方下载或离线导入官方登录组件。': 'You can also download or import the official sign-in component below.',
  '正在验证 SHA-256 校验值…': 'Verifying SHA-256 checksum…',
  '正在准备官方登录组件…': 'Preparing official sign-in component…',
  '正在安全解压组件…': 'Extracting component safely…',
  '正在验证组件可执行性…': 'Running component self-check…',
  '官方登录组件已就绪。': 'Official sign-in component is ready.',
  'OpenAI API 密钥': 'OpenAI API key',
  'Gemini API 密钥': 'Gemini API key',
  'Anthropic API 密钥': 'Anthropic API key',
  'OpenRouter API 密钥': 'OpenRouter API key',
  'NVIDIA NIM API 密钥': 'NVIDIA NIM API key',
  本机模型: 'Local models',
  '本机模型（Ollama / LM Studio）': 'Local models (Ollama / LM Studio)',
  重新检测: 'Rescan',
  检测本机模型: 'Scan local models',
  已发现的本机模型: 'Discovered local models',
  '仅探测本机 127.0.0.1:11434 与 127.0.0.1:1234，禁用代理与重定向。选用时会用内置蓝方块图片检验视觉能力。':
    'Probes loopback 127.0.0.1:11434 and 127.0.0.1:1234 only, without proxies or redirects. Selecting a model verifies vision with a built-in blue-square image.',
  使用系统加密存储记住本机连接: 'Remember local connection in encrypted system storage',
  手动填写本机或内网地址: 'Enter a local or private IP address manually',
  '正在检测本机 Ollama 与 LM Studio…': 'Scanning local Ollama and LM Studio…',
  '未检测到运行中的本机服务，或尚未拉取模型。可手动填写地址，或先进入练习画布。':
    'No running local service or models found. Enter an endpoint manually or open the practice canvas.',
  '验证并选用': 'Verify & use',
  视觉推荐: 'Vision likely',
  '正在用内置蓝方块图片验证视觉能力…': 'Verifying vision support with built-in blue-square image…',
  '该本机模型不支持图片输入或不是视觉模型。请改选视觉模型（如 Qwen2.5-VL、Gemma 3、LLaVA）。':
    'This local model appears to be text-only or rejected image JSON input. Choose a vision model (e.g. Qwen2.5-VL, Gemma 3, LLaVA).',
  '请使用本机地址或内网 IP。保存前须通过图片测试。测试会发送内置蓝方块图片、固定短文本和已填写的密钥。HTTP 为明文传输。兼容性测试通过只表示能处理测试请求。':
    'Use localhost or a private IP address. Pass the image test before saving. It sends a built-in blue-square image, a fixed prompt and any key you enter. HTTP is unencrypted. Passing the compatibility test only means the model handled the test request.',
  '同一个本机服务独立核对点击位置，不回退云端。':
    'The same local endpoint checks clicks independently without cloud fallback.',
  '请确认该服务在本机推理，服务本身可能转发数据。':
    'Check that inference runs locally. The service itself may forward your data.',
  '粘贴 Google AI Studio 创建的 Gemini API 密钥（通常以 AIza 开头）。':
    'Paste the Gemini API key created in Google AI Studio (usually starts with AIza).',
  '创建 Gemini API 密钥': 'Create a Gemini API key',
  '粘贴 Anthropic Console 创建的 API 密钥（通常以 sk-ant- 开头）。':
    'Paste the API key created in Anthropic Console (usually starts with sk-ant-).',
  '创建 Anthropic API 密钥': 'Create an Anthropic API key',
  '粘贴 OpenRouter 创建的 API 密钥（通常以 sk-or-v1- 开头）。':
    'Paste the API key created on OpenRouter (usually starts with sk-or-v1-).',
  '创建 OpenRouter API 密钥': 'Create an OpenRouter API key',
  '粘贴 NVIDIA 创建的 API 密钥（通常以 nvapi- 开头）。': 'Paste your NVIDIA API key (usually starts with nvapi-).',
  '创建 NVIDIA NIM API 密钥': 'Create an NVIDIA NIM API key',
  '未配置 Gemini API 密钥': 'Enter a Gemini API key in Controls.',
  'Gemini 模型名称无效': 'Invalid Gemini model ID.',
  'Gemini 截图无效': 'Invalid screenshot for Gemini.',
  'Gemini 45 秒内没有响应': 'Gemini did not respond within 45 seconds.',
  'Gemini 连接失败或响应无效': 'Gemini is unreachable or sent an invalid response.',
  'Gemini 响应被安全策略拦截，已停止': 'Gemini blocked the response for safety reasons. Stopped.',
  'Gemini 没有完成响应，已停止': 'Gemini returned an incomplete response. Stopped.',
  '桌面控制需要 X11 会话。Wayland 下仍可使用练习画布。': 'Desktop control requires X11. The practice canvas works on Wayland.',
  'Wayland 指针操作会移动系统光标，无法自动归位，键盘输入已禁用。':
    'Wayland pointer actions move the system cursor without returning it. Keyboard input is disabled.',
  '可在系统共享指示器中停止共享。': 'Use the system sharing indicator to stop sharing.',
  'Wayland Portal 已通过 SKYDIVE_WAYLAND_PORTAL=0 关闭。请取消该环境变量或切换至 X11 会话；练习画布仍可用。':
    'Wayland Portal is disabled by SKYDIVE_WAYLAND_PORTAL=0. Unset it or switch to X11; the practice canvas still works.',
  'Wayland 未确认全局停止快捷键，仅申请屏幕共享用于标注，不申请鼠标或键盘权限。':
    'Without a verified global stop shortcut, Wayland only requests screen sharing for annotations. No mouse or keyboard access is requested.',
  'Wayland 会话无法确认目标窗口焦点归属，已禁用键盘输入与快捷键注入':
    'Wayland cannot confirm target window focus; keyboard input and shortcuts are disabled.',
  'Wayland 无法读取全局物理指针位置，已禁用虚拟指针借还归位与移动接管检测':
    'Wayland cannot read global physical pointer coordinates; pointer borrow-return and movement takeover detection are disabled.',
  'Wayland 会话无法保证紧急停止，已降级为仅查看与标注（Guide-only）模式':
    'Emergency stop cannot be guaranteed on this Wayland session; downgraded to view and guide-only mode.',
  'Wayland Portal 授权已撤销或连接已断开，已停止采集与输入':
    'Wayland Portal authorization was revoked or disconnected; capture and input have stopped.',
  '请让 Open Skydive 与目标应用使用相同的权限级别。': 'Run Open Skydive and the target app at the same privilege level.',
  辅助功能: 'Accessibility',
  屏幕录制: 'Screen Recording',
  '请在系统设置中授权，按提示重启应用。': 'Allow access in System Settings. Restart the app if prompted.',
  执行选项: 'Execution options',
  桌面指令: 'Desktop command',
  '输入第一条桌面指令（可选）': 'Enter a first command (optional)',
  '请提供 1 到 120 个字符的查找内容': 'Enter 1 to 120 characters to find.',
  '文字为空、过长或含有控制字符': 'Text is empty, too long or contains control characters.',
  '尚未执行操作，无法确认结果，请检查屏幕': 'No action was taken. Check the screen to confirm the result.',
  '操作已中断，请重新下令': 'Action interrupted. Give a new instruction.',
  '未观察到界面变化，无法确认操作结果，请检查屏幕':
    'No visible change detected. Check the screen to confirm the result.',
  请允许使用麦克风并重试: 'Allow microphone access and try again.',
  麦克风: 'Microphone',
  系统默认: 'System default',
  解锁已保存的连接: 'Unlock saved connection',
  请指定向上或向下滚动: 'Please specify scroll up or down.',
  滚动距离不能为负数: 'Use a positive scroll distance.',
  请提供简短的控件文字: 'Enter a short control label.',
  模型连接: 'Model connection',
  用决策模型核对任务结果: 'Check task completion with a decision model',
  语音与操作选项: 'Speech and action options',
  语音分步执行: 'Act as you speak',
  '边说边执行，点击需确认。': 'Steps can run as you speak. Clicks need approval.',
  '边说边执行，并按当前审批档位核验。': 'Steps can run as you speak and follow your active approval policy.',
  审批档位: 'Approval',
  每次询问: 'Ask every time',
  '智能审批（推荐）': 'Smart (Recommended)',
  'Turbo（仅本次生效）': 'Turbo (this session only)',
  'Turbo（自动发送）': 'Turbo (auto-send)',
  智能: 'Smart',
  未知的审批策略: 'Unknown approval policy.',
  '每次询问：每次真实点击、拖动、键入和按键都需明确确认，禁用自动倒计时与合并批准。':
    'Ask every time: every real click, drag, text entry and key press requires confirmation. Countdown and grouped approvals are disabled.',
  '智能审批（推荐）：仅自动执行控件与后果可判定的低风险操作；无标签图标、发送、删除、支付、发布、授权、终端及密码字段始终确认。':
    'Smart (Recommended): automatically runs low-risk steps with verified control evidence. Unlabeled icons, send, delete, payment, publish, authorization, terminals and password fields always ask.',
  '智能审批（双脑）：仅在独立定位同意、当前动作获低风险票且画面与焦点仍有效时自动执行；复核失败绝不降级，发送与高风险操作始终确认。':
    'Smart (Dual): runs automatically only when independent location agrees, the action has a low-risk verdict, and the screen and focus stay valid. Reviewer failures never downgrade; send and high-risk actions always ask.',
  'Turbo 仅本次会话生效。单脑模式下，文字指令可自动执行点击、输入、拖动、Enter 和 Shift+Enter，也可自动发送普通单行消息。语音指令发送消息、多行消息、密码字段、终端、删除、支付、发布和授权仍需确认。切换共享范围、结束控制或重启即清除。':
    'Turbo applies to this session only. In Single, typed requests can automatically click, type, drag, press Enter or Shift+Enter and send ordinary single-line messages. Voice sends, multiline messages, password fields, terminal input, deletion, payment, publishing and authorization still require confirmation. Changing scope, leaving desktop control or restarting clears Turbo.',
  '发送消息前需要你明确确认。': 'Confirm before sending this message.',
  '该操作已标记为需要人工确认。': 'This action requires manual confirmation.',
  '操作落点位于受保护区域，需要你明确确认。': 'Target is inside a protected region and requires confirmation.',
  '包含换行的文本输入可能触发提交或执行，需要你明确确认。': 'Multiline text input may submit or execute and requires confirmation.',
  '该快捷键可能删除或中断内容，需要你明确确认。': 'This shortcut may delete or interrupt content and requires confirmation.',
  '检测到终端应用，终端输入始终需要你明确确认。': 'Terminal app detected. Terminal input always requires confirmation.',
  '检测到敏感或密码相关控件，需要你明确确认。': 'Sensitive or password control detected. Confirmation is required.',
  '检测到发送、删除、支付、发布或授权类操作，需要你明确确认。': 'Send, delete, payment, publish, or authorization action detected. Confirmation is required.',
  '风险核验判定该操作需要你明确确认。': 'Risk check requires manual confirmation for this action.',
  '无法确认当前操作风险，需要你明确确认。': 'Action risk could not be confirmed. Manual confirmation is required.',
  合并确认连续键盘输入: 'Group keyboard approvals',
  '自动执行常规操作（仅发送与高风险前确认）': 'Auto-run routine steps (confirm send & risky actions only)',
  'Turbo 全自动（含发送与 Enter，仅本次生效）': 'Turbo auto-run (includes send & Enter, this session only)',
  '切换 Turbo 全自动（含发送与 Enter，仅本次生效）': 'Toggle Turbo auto-run (includes send & Enter, this session only)',
  'Turbo 全自动已开启（仅本次生效）：文字指令的点击、输入、拖拽、Enter 与发送消息将直接执行；仅高风险与受保护控件仍需确认。':
    'Turbo auto-run is on for this session only: typed clicks, typing, drags, Enter and message sends run without prompts; only flagged risky and protected controls still require review.',
  '文字指令的点击、输入和常规快捷键将自动执行；发送、Enter、拖拽、无障碍控件和高风险操作仍需确认。':
    'Typed tasks run clicks, typing and routine shortcuts automatically. Send, Enter, drag, accessibility and flagged actions still require review.',
  允许连续输入: 'Allow typing',
  已允许连续输入: 'Typing allowed',
  确认点击并允许输入: 'Confirm click and allow typing',
  确认发送消息: 'Review message',
  确认发送: 'Send message',
  收件人: 'Recipient',
  '允许本条指令在当前应用连续输入文字和使用导航键。需复核的点击和提交将另行确认。':
    'Allow consecutive typing and navigation keys in this app for this request. Clicks and submissions that need review are confirmed separately.',
  '双脑判定低风险并核对位置后可直接单击。':
    'Dual mode can click directly after checking the risk and target.',
  '文字指令可合并确认连续输入。每次点击都需确认。':
    'Typed requests can group keyboard approvals. Each click needs approval.',
  '核对后确认点击。': 'Review clicks before approving them.',
  返回首页: 'Home',
  'Gemini Live 实时语音': 'Gemini Live Voice',
  'Gemini Live 实时语音状态': 'Gemini Live voice status',
  未连接: 'Disconnected',
  未开启: 'Off',
  '连接中…': 'Connecting…',
  '正在连接 Gemini Live…': 'Connecting to Gemini Live…',
  '已连接 · 仅语音': 'Connected · Voice only',
  '已连接 · 画面共享': 'Connected · Screen shared',
  '实时语音已连接（仅语音）': 'Live voice connected (voice only)',
  '实时语音 + 画面共享已开启': 'Live voice + screen sharing active',
  开启实时语音: 'Start Live Voice',
  关闭实时语音: 'Stop Live Voice',
  打断播报: 'Interrupt',
  '共享选区画面（允许受控桌面动作）': 'Share selected screen (allow verified actions)',
  桌面选区: 'the shared desktop region',
  '请先配置 Gemini API 密钥，再开启 Gemini Live。':
    'Configure a Gemini API key before enabling Gemini Live.',
  '纯本地模式下禁止开启云端画面共享，请切换到视觉模式或开启仅标注模式。':
    'Cloud screen sharing is blocked in local-only mode. Switch to vision mode or enable guide-only mode.',
  '纯本地模式下禁止开启云端画面共享，请切换到视觉模式或开启仅标注模式':
    'Cloud screen sharing is blocked in local-only mode. Switch to vision mode or enable guide-only mode.',
  '纯本地模式下禁止通过云端 Live 执行桌面输入':
    'Desktop input via cloud Live is blocked in local-only mode.',
  '开启实时语音后可语音对话；如需查看画面并执行受控桌面动作，请另行勾选画面共享。':
    'Start Live Voice to converse; enable screen sharing separately for verified desktop actions.',
  '当前未开启桌面控制或标注，仅允许语音对话，不会发送画面或执行桌面输入。':
    'Desktop control or guide mode is off. Voice-only conversation is active; no screen frames or desktop inputs are allowed.',
  '当前为纯语音对话模式，缺少画面观察证据时禁止执行桌面动作。':
    'Voice-only mode. Desktop actions are blocked without screen sharing.',
  '正在共享所选画面（已遮罩助手面板），动作仍走会话核验与审批。插话或按 Esc 立即停止播报并作废待执行动作。':
    'Sharing the selected screen (assistant panel masked). Actions still go through session verification and approval. Speak or press Esc to interrupt and discard pending actions.',
  'Live · 播报中': 'Live · Speaking',
  'Live · 画面': 'Live · Screen',
  'Live · 语音': 'Live · Voice',
  '请先确认 Gemini Live 数据共享说明后再开启': 'Review the Gemini Live disclosure before starting.',
  'Gemini Live 需要先配置 Gemini API 密钥': 'Gemini Live requires a Gemini API key.',
  '请先确认共享选区画面说明后再开启': 'Review the screen-sharing disclosure before enabling it.',
  '请先开启 Gemini Live 实时语音连接': 'Start Gemini Live voice first.',
  '请先开启桌面控制或桌面标注，再开启画面共享': 'Enable desktop control or guide mode before sharing the screen.',
  '实时语音操作已中断，请重新下令': 'Live voice action interrupted. Give a new instruction.',
  '未开启画面共享，禁止执行桌面输入': 'Desktop input is blocked while screen sharing is off.',
  '无法可靠绑定当前观察帧，已禁用桌面输入': 'Cannot bind current screen frame reliably; desktop input is disabled.',
  '实时语音轮次已失效，已取消操作': 'Live voice turn expired; action cancelled.',
  更多设置: 'More settings',
  '边说边操作，随时接管桌面。': 'Control your desktop as you speak. Take over anytime.',
  'DeepSeek API 密钥': 'DeepSeek API key',
  推荐: 'Recommended',
  '手动输入模型 ID': 'Enter model ID',
  '粘贴 OpenAI Platform 上创建的密钥本身（通常以 sk- 开头）。':
    'Paste the key itself from the OpenAI Platform (usually starts with sk-).',
  '创建 OpenAI API 密钥': 'Create an OpenAI API key',
  '测试只发送内置图片和固定短文本，可能产生 API 费用。':
    'Sends a built-in test image and a fixed text prompt. API charges may apply.',
  '图片测试通过。点“应用连接”继续。': 'Image test passed. Click Use connection to continue.',
  '服务商拒绝了这个密钥。请重新粘贴有效的 API 密钥。':
    'The provider rejected this key. Paste a valid API key.',
  '这个密钥没有调用权限。请检查项目和密钥权限。':
    'This key lacks access. Check your project and key permissions.',
  '粘贴 DeepSeek 开放平台创建的 API 密钥。': 'Paste the API key you created on the DeepSeek Platform.',
  '默认使用 DeepSeek V4.1 Flash。粘贴 DeepSeek 开放平台创建的 API 密钥。':
    'Uses DeepSeek V4.1 Flash. Paste the API key you created on the DeepSeek Platform.',
  '创建 DeepSeek API 密钥': 'Create a DeepSeek API key',
  '图片测试通过。可以开启桌面控制。': 'Image test passed. You can now start desktop control.',
  '主模型已回复。可以开启桌面控制。': 'The primary model replied. You can now start desktop control.',
  '当前项目无法调用 DeepSeek V4.1 Flash。请在 DeepSeek 开放平台核对模型权限。':
    'Your project cannot access DeepSeek V4.1 Flash. Check model access on the DeepSeek Platform.',
  '这个模型不存在或当前项目无权使用。请选择其他模型，或核对模型 ID。':
    'This model is unavailable to your project or does not exist. Choose another model or check the model ID.',
  '服务商拒绝了测试请求。请确认模型支持图片输入和 JSON 输出。':
    'The provider rejected the test. Check that your model supports image input and JSON output.',
  '粘贴 API 密钥': 'Paste your API key',
  使用系统加密存储记住密钥: 'Remember key in encrypted system storage',
  已配置: 'Configured',
  连接已锁定: 'Connection locked',
  请选择视觉模型: 'Choose a vision model',
  执行模式: 'Execution mode',
  单脑: 'Single',
  双脑: 'Dual',
  '一个视觉模型直接定位目标，响应更快。': 'One vision model locates targets for faster responses.',
  '同一模型独立核对点击位置，共用密钥，可能额外计费。':
    'The same model checks clicks independently in a second request. One key, possible extra cost.',
  本地中英语音: 'Local speech · EN / ZH',
  软件更新: 'Updates',
  检查更新: 'Check for updates',
  '正在检查…': 'Checking…',
  重启并更新: 'Restart to update',
  查看新版本: 'View release',
  自动检查更新: 'Check for updates automatically',
  '允许本机 MCP 自动发现': 'Allow local MCP auto-discovery',
  '无法确保本机发现文件的私有权限，已拒绝写入。请改用 SKYDIVE_MCP_PORT 和 SKYDIVE_MCP_TOKEN 环境变量启动。':
    'Could not verify private permissions for the local discovery file. Refused to write it; start with SKYDIVE_MCP_PORT and SKYDIVE_MCP_TOKEN instead.',
  '已通过环境变量启用 MCP 桥接，请先移除 SKYDIVE_MCP_PORT 和 SKYDIVE_MCP_TOKEN。':
    'MCP bridge is active via environment variables. Remove SKYDIVE_MCP_PORT and SKYDIVE_MCP_TOKEN first.',
  当前已是最新版本: 'You are on the latest version.',
  '检查或下载更新失败，请稍后重试': 'Could not check or download the update. Try again later.',
  '更新包校验未通过，请重新检查更新': 'Update checksum failed. Check for updates again.',
  暂无可安装的更新: 'No update is ready to install.',
  已就绪: 'Ready',
  '从 GitHub 下载，仅用文字可跳过': 'Download from GitHub. Optional for typed commands.',
  下载失败: 'Download failed',
  '开麦时先将所选范围的截图发给 DeepSeek，提前定位控件':
    'Send DeepSeek a screenshot of the selected area when I open the mic, before I speak, to find controls early',
  '当前连接使用明文 HTTP。': ' This connection uses unencrypted HTTP.',
  允许截图并开启桌面控制: 'Allow screenshots and desktop control',
  '允许截图并仅绘制标注（不点击或输入）': 'Allow screenshots and draw annotations only (no clicking or typing)',
  进入练习画布: 'Open practice canvas',
  '无需 API 密钥或桌面权限。': 'No API key or desktop permissions needed.',
  切换执行模式: 'Change execution mode',
  暂停执行: 'Pause',
  边说边规划: 'Plan as you speak',
  '视觉核验未完成，已取消点击': 'Visual check incomplete. Click cancelled.',
  '两次定位不一致，已取消点击': 'The two target locations disagree. Click cancelled.',
  '正在核对点击位置…': 'Checking click location…',
  未知的执行模式: 'Unknown execution mode.',
  所选模型不支持原生视觉: 'The selected model does not support images.',
  逐句执行: 'Run each step as you speak',
  提前定位屏幕控件: 'Locate screen controls in advance',
  '打开麦克风时，即使还没说话，也会将所选范围的一张截图发给同一模型，可能产生 API 费用。控件位置在本机缓存约 30 秒。实际点击仍需你确认。':
    'Turning on the microphone sends one screenshot of the selected area to the same model, even before you speak. API charges may apply. Control positions are cached locally for about 30 seconds. Clicks still need your approval.',
  '用“然后”“接着”或“then”分隔步骤。你还在说时，应用可以先执行明确的画布操作、屏幕标注和滚动指令。桌面点击仍需你确认。已执行的操作不会自动撤销。':
    'Separate steps with “then”, “然后” or “接着”. While you speak, the app can carry out clear requests to edit the canvas, mark the screen or scroll. Desktop clicks still need your approval. Completed steps are not undone automatically.',
  '试说“点击日落，然后点击收藏”。说后半句时，第一步就可以执行。':
    'Try “Click Sunset, then click Favorite.” The first step can run while you finish speaking.',
  '启用快速 + 边说边规划': 'Enable Fast + planning',
  速度: 'Speed',
  '应用连接后，请先确认画面共享范围。': 'After connecting, review which images to share.',
  '试说“点击日落”。蓝圈表示预览，说完才执行。':
    'Try “Click Sunset”. A blue ring previews the target. Actions wait until you finish speaking.',
  '保存或解锁可能需要允许访问钥匙串。': 'Saving or unlocking may request Keychain access.',
  当前截图: 'a screenshot',
  '当前 OCR 文字和位置': 'current OCR text and positions',
  当前画布控件和文字: 'current canvas controls and text',
  '提前拟定的操作须与最终指令一致，并按原有规则通过审批后才能执行。':
    ' An early plan must match your final instruction and pass the usual approval checks before it can run.',
  '正在定位…': 'Locating…',
  已找到目标: 'Target found',
  '正在规划…': 'Planning…',
  等待后半句: 'Listening for the next step',
  已更新指令: 'Instruction updated',
  核对结果: 'Checking results',
  '屏幕帧已过期，请重新下令': 'The screen capture is out of date. Give the instruction again.',
  '指令已更改，请核对已执行的步骤': 'Your instruction changed. Check the steps already taken.',
  '语音步骤已中断，请重新下令': 'The voice sequence was interrupted. Please give a new instruction.',
  '未能确认目标变化，请检查屏幕': 'Could not confirm a change at the target. Check the screen.',
  '目标已变化，请重新下令': 'The target changed. Give the instruction again.',
  '无法确认后续步骤，请重新下令': 'Could not verify the next steps. Give the instruction again.',
  'Valen 已核对界面，目标已完成': 'Valen verified the goal on screen.',
  'Jev 已核对界面，目标已完成': 'Jev verified the goal on screen.',
  '已核对画布状态，目标已完成': 'The canvas matches the requested outcome.',
  '海报标题太长，请缩短后重试': 'The poster title is too long. Shorten it and try again.',
  '指令包含撤回或条件，请明确要执行的操作': 'Please confirm the intended action without conditions.',
  连接模型: 'Connect model',
  '没有听清指令，请重试': 'Could not hear the command clearly. Please try again.',
  运行示例: 'Run demo',
  试试桌面标注: 'Annotate desktop',
  启用桌面标注: 'Enable annotations',
  '只在屏幕上标注，不点击或输入。1 秒内双按 Esc 退出。':
    'Only draw on your screen. No clicking or typing. Press Esc twice in one second to exit.',
  '试试“圈出 500,500 中心”': 'Try “mark 500,500 Center”',
  '一键换配色、改标题、圈出收藏。仅在这张海报上离线运行，无需 API 密钥。':
    'Change the colors, edit the title and circle Favorite. This poster demo runs offline without an API key.',
  '只标注已开启。试试“圈出收藏按钮”。': 'Guide only is on. Try “Circle Favorite”.',
  '把标题改成 Golden Hour': 'Change title to Golden Hour',
  '把标题改成 Pine Trails': 'Change title to Pine Trails',
  把配色换成森林: 'Use forest',
  服务商: 'Provider',
  'DeepSeek 视觉': 'DeepSeek Vision',
  'Ollama（本地免密）': 'Ollama (Local · No key)',
  'LM Studio（本地免密）': 'LM Studio (Local · No key)',
  兼容视觉模型: 'Compatible Vision',
  '可选（本机或内网无需密钥）': 'Optional (no key needed on local or private networks)',
  '请使用本机地址或内网 IP。测试会发送固定短文本和已填写的密钥。HTTP 为明文传输。':
    'Use localhost or a private IP address. The test sends fixed text and any key you enter. HTTP is unencrypted.',
  环境与权限自检: 'System & permission check',
  重新检查: 'Re-check',
  '正在检查环境…': 'Checking environment…',
  打开系统设置: 'Open Settings',
  '未配置 Anthropic API 密钥': 'Enter an Anthropic API key in Controls.',
  'Anthropic 截图无效': 'Invalid screenshot for Anthropic.',
  'Anthropic 45 秒内没有响应': 'Anthropic did not respond within 45 seconds.',
  'Anthropic 连接失败或响应无效': 'Anthropic is unreachable or sent an invalid response.',
  'Anthropic 没有完成响应，已停止': 'Anthropic returned an incomplete response. Stopped.',
  未配置兼容视觉模型地址: 'Configure a compatible vision model endpoint in Controls.',
  '远程视觉模型需要 API 密钥': 'A remote vision model requires an API key.',
  视觉模型截图无效: 'Invalid screenshot for vision model.',
  '语音控制仍在测试中，桌面单击需要确认。': 'Voice control is experimental. Desktop clicks require approval.',
  '可能产生 API 费用。连接失败时不会切换到其他服务。':
    'API charges may apply. A failed connection never switches to another provider.',
  自定义服务: 'Custom endpoint',
  'API 协议': 'API protocol',
  服务地址: 'Base URL',
  主模型: 'Model ID',
  备选模型: 'Alternate ID',
  可选: 'Optional',
  'API 密钥': 'API key',
  输入新密钥: 'Enter a new key',
  使用系统加密存储: 'Remember with system encryption',
  清除连接: 'Clear connection',
  清除临时连接: 'Clear temporary connection',
  删除已保存连接: 'Delete saved connection',
  '确定要从本机删除已保存的连接吗？': 'Delete the saved connection from this device?',
  应用连接: 'Use connection',
  测试连接: 'Test connection',
  设置语音: 'Set up speech',
  重新下载: 'Retry download',
  '正在测试连接…': 'Testing connection…',
  '主模型已回复。点“应用连接”继续。': 'The primary model replied. Select Use connection to continue.',
  '请核对密钥和模型访问权限。': 'Check your API key and model access.',
  '请检查余额、配额和请求频率，稍后重试。': 'Check your balance, quota and rate limits. Try again later.',
  '服务暂不可用，请稍后重试。': 'Service unavailable. Try again later.',
  '请求未通过，请核对主模型和接口地址。': 'Request rejected. Check the model ID and endpoint.',
  '服务未返回有效回复，请核对接口兼容性和模型。': 'No valid reply. Check the API format and model.',
  '连接超时，请检查网络后重试。': 'Connection timed out. Check your network and try again.',
  '无法连接，请检查网络和服务地址。': 'Could not connect. Check your network and endpoint.',
  '请等待上一次测试完成。': 'Wait for the previous test to finish.',
  '测试会给主模型发送固定短文本，不含画面或声音。可能产生费用。':
    'Sends a fixed text prompt to the primary model without images or audio. Charges may apply.',
  '请先核对服务地址，测试会将密钥发给该服务。HTTP 为明文传输。':
    'Verify the base URL first. The test sends your key to that service. HTTP is unencrypted.',
  '关闭设置，点击麦克风开始说话。再次点击波形可停止收音。':
    'Close Settings and click the microphone to speak. Click the waveform to stop listening.',
  '正在下载并校验语音包…': 'Downloading and verifying the speech pack…',
  本地快捷指令: 'Local shortcuts',
  正在打开网址: 'Opening web address',
  已将网址交给浏览器: 'Address sent to the browser',
  '无法打开 Microsoft Edge，请检查是否已安装': 'Could not open Microsoft Edge. Check that it is installed.',
  无法打开默认浏览器: 'Could not open the default browser.',
  离线语音: 'Offline speech',
  下载语音包: 'Download speech pack',
  请先退出桌面控制: 'Exit desktop control first.',
  请检查语音包路径: 'Check the speech pack path.',
  '下载失败，请检查网络或镜像后重试': 'Check your connection or mirror, then retry.',
  'Windows 未接受输入，请检查窗口和权限': 'Windows refused input. Check window permissions.',
  '检测到手动按键，已取消输入': 'Keyboard input detected. Automatic input canceled.',
  'Mac 未接受输入，请检查窗口和权限': 'macOS refused input. Check window permissions.',
  请先松开鼠标按键: 'Release the mouse buttons first.',

  退出: 'Exit',
  '检测到连续重复的动作，请接管或换个说法': 'Repeated action detected. Take over or rephrase your request.',
  缩放: 'Zoom',
  最小化: 'Minimize',
  本地模式: 'Local',
  控制电脑: 'Control desktop',
  练习画布: 'Practice canvas',
  清除标注: 'Clear marks',
  海报标题: 'Poster title',
  '在这里试用语音或文字指令，操作仅作用于这张海报。': 'Try voice or text. Only this poster changes.',
  '在这里试用文字指令，操作仅作用于这张海报。': 'Try a text command. Only this poster changes.',
  配色: 'Palette',
  海蓝: 'Sky',
  松林: 'Forest',
  日落: 'Sunset',
  还原: 'Reset',
  收藏: 'Favorite',
  已收藏: 'Saved',
  关闭设置: 'Close settings',
  控制设置: 'Controls',
  操作范围: 'Target',
  输入方式: 'Mode',
  主屏幕: 'Primary display',
  工作区: 'Workspace',
  整个主屏: 'Entire display',
  框选工作区: 'Select area',
  清除: 'Clear',
  请重新框选屏幕区域: 'Select a screen area again.',
  请将鼠标移回工作区: 'Move your pointer back to the workspace.',
  '屏幕比例已改变，请重新选取区域': 'Screen proportions changed. Select the area again.',
  本地指令: 'Local commands',
  本地文字定位: 'Find labels with local OCR',
  请在设置中启用本地文字定位: 'Enable “Find labels with local OCR” in Controls.',
  未找到匹配的文字: 'No exact text match. Check spelling or move the panel.',
  找到多个相同的控件: 'More than one match. Narrow the selected area.',
  视觉模型: 'Vision',
  如何配置模型: 'How to configure models',
  '目标已移动，已取消点击，请重新下令': 'Target moved. Click cancelled. Please try again.',
  '点击已中断，请重新下令': 'Click interrupted. Please issue a new command.',
  '所选模型未配置，请检查设置': 'This model is unavailable. Check your settings.',
  鼠标速度: 'Pointer speed',
  慢速: 'Slow',
  适中: 'Normal',
  快速: 'Fast',
  '只标注，不操作': 'Guide only',
  允许普通单击免确认: 'Skip review for ordinary clicks',
  自定义模型指令: 'Custom model instructions',
  '例如：每次只执行一步，用中文回答': 'Example: work one step at a time.',
  重置记忆: 'Forget history',
  应用: 'Apply',
  开启桌面控制: 'Enable desktop',
  同意并启用: 'Agree and enable',
  收起: 'Dismiss',
  取消: 'Cancel',
  确认执行: 'Approve',
  立即执行: 'Run now',
  继续执行: 'Resume',
  发送指令: 'Enter a command',
  '说出或输入你想做的事…': 'Talk or type a request…',
  开始说话: 'Start listening',
  断开语音: 'Stop listening',
  执行指令: 'Run command',
  停止当前动作: 'Stop action',
  '正在聆听…': 'Listening…',
  '正在准备语音…': 'Preparing speech…',
  退出控制: 'Leave desktop',
  换成日落: 'Use sunset',
  换成松林: 'Use forest',
  更改标题: 'Change title',
  圈出收藏按钮: 'Circle Favorite',
  在画布上移动鼠标可接管: 'Move the mouse over the canvas to take over',
  设置: 'Settings',
  '把标题改成 Cloud Nine': 'Change title to Cloud Nine',
  把配色换成日落: 'Use sunset',
  把配色换成松林: 'Use forest',
  已完成: 'Done',
  '已单击，目标区域已更新': 'Clicked. The target area changed.',
  '正在核对目标…': 'Checking the target…',
  '操作与当前语音步骤不符，已停止': 'The action did not match the spoken step. Stopped.',
  语音步骤尚未就绪: 'The next voice step is not ready.',
  请明确指定一个点击或标注目标: 'Specify one item to click or highlight.',
  剩余语音指令无效: 'The remaining voice request is invalid.',
  语音步骤已完成: 'Voice steps completed.',
  已重置记忆: 'History cleared',
  已停止: 'Stopped',
  已由你接管: 'You took over',
  '请在原窗口修改进行中的任务，或输入完整要求': 'Revise an active task in its original window, or enter a complete request.',
  '改口后的任务太长，请重新输入完整要求': 'The revised task is too long. Enter the complete request again.',
  '再按一次 Esc 退出': 'Press Esc again to exit',
  已取消操作: 'Cancelled',
  检测到新语音: 'Listening for a new request',
  正在听你的新指令: 'Listening for a new request',
  '请检查执行目标和内容。': 'Check the target and content before continuing.',
  '请核对语音指令的点击位置。': 'Check the highlighted target against your spoken request.',
  '输入新的指令以调整…': 'Type to steer…',
  待确认: 'Review',
  试试这个配色: 'Choose this palette',
  在这里修改标题: 'Edit the title here',
  在这里切换配色: 'Change palette here',
  点这里收藏: 'Favorite here',
  恢复初始画面: 'Reset poster',
  已断开: 'Disconnected',
  '未配置 DeepSeek 视觉模型密钥': 'Enter a DeepSeek Vision API key in Controls.',
  '未配置 Valen-Decision 接口地址': 'Valen-Decision endpoint is not configured.',
  'Valen-Decision 截图无效': 'Invalid screenshot for Valen-Decision.',
  'Valen-Decision 30 秒内没有响应': 'Valen-Decision did not respond within 30 seconds.',
  'Valen-Decision 连接失败或响应无效': 'Valen-Decision is unreachable or sent an invalid response.',
  'Valen-Decision 返回了无效响应': 'Valen-Decision returned an invalid response.',
  '未在当前画面找到匹配目标，请换个说法或手动操作':
    'No matching target found on screen. Rephrase or take over manually.',
  请提供要执行的指令: 'Enter an instruction to run.',
  'DeepSeek 截图无效': 'Invalid screenshot for DeepSeek.',
  'DeepSeek 45 秒内没有响应': 'DeepSeek did not respond within 45 seconds.',
  'DeepSeek 连接失败或响应无效': 'DeepSeek is unreachable or sent an invalid response.',
  'DeepSeek 没有完成响应，已停止': 'DeepSeek returned an incomplete response. Stopped.',
  仅标注模式下不能操作界面: 'Desktop actions are disabled in Guide only mode.',
  '本地模式支持换配色、改标题、收藏和标注。试试下方示例。':
    'Try changing the palette, editing the title or circling Favorite.',
  '试试「圈出 500,500 中心」「点击 250,400」或「向下滚动」。自然语言需要视觉模型。':
    'Try “mark 500,500 Center”, “click 250,400” or “scroll down”. For natural language, switch to Vision.',
  '运行 npm run voice:install 安装中英语音包': 'Install local speech with npm run voice:install',
  '无法确认目标窗口，已取消输入': 'Could not confirm the target window. Input cancelled.',
  '指令不完整，请补充': 'The request is incomplete. Please say the full command.',
  '请再说一遍，或输入完整指令': 'Say that again, or type the full command.',
  '界面已改变，请重新下令': 'The screen changed. Please repeat your command.',
  '已点击一次，无法确认结果，已阻止后续操作':
    'Clicked once. The result is unverified, so further actions were blocked.',
  '语音指令尚未确认，请重新下令': 'The spoken request was interrupted. Please repeat the full command.',
  '语音指令已变更，请重新下令': 'The transcript changed. Please repeat the command.',
  请先切换到需要操作的窗口: 'Focus the target window first.',
  '操作位置被控制条遮挡，请拖动控制条后重试': 'The control bar overlaps the target. Drag it away and retry.',
  '仅标注模式下不能操作界面，请改用“圈出”或“指出”': 'Guide only is enabled. Try “Circle Favorite”.',
  不支持这个按键组合: 'Unsupported shortcut.',
  请先点击海报标题: 'Select the poster title first.',
  此操作仅适用于主屏幕: 'This action is available only on the desktop.',
  动作坐标或数值超出范围: 'Coordinates or values out of range.',
  '模型没有返回有效的 JSON 动作，已停止': 'Invalid model response. Stopped.',
  '模型连接失败，请检查网络和基础地址': 'Could not connect to the model. Check the endpoint.',
  '请在“隐私与安全性 → 辅助功能”中授权当前应用，然后重试':
    'Grant Accessibility access in Privacy & Security and retry.',
  '桌面控制需要 X11 会话': 'Desktop control requires an X11 session on Linux.',
  此系统暂不支持控制桌面: 'Desktop control is unavailable on this system.',
  '同时共享当前窗口可见控件信息（辅助功能）': 'Also share visible control metadata from the active window (Accessibility)',
  '允许在本地读取控件（辅助功能）': 'Allow local control reading (Accessibility)',
  '共享可见控件信息（辅助功能）': 'Share visible control metadata (Accessibility)',
  '当前会话无法核验顶层窗口遮挡，无障碍控件仅作只读观察':
    'This session cannot verify top-level window occlusion; accessibility controls are read-only.',
  '敏感控件边界未确认，已阻止无障碍定位操作':
    'Sensitive control bounds could not be confirmed; accessibility targeting blocked.',
  '无效的无障碍观测数据': 'Invalid accessibility observation.',
  '无效的无障碍观测上下文': 'Invalid accessibility context.',
  '无障碍观测已失效': 'Accessibility observation expired.',
  '缺少目标复检证据，已取消点击': 'Missing target verification evidence. Click cancelled.',
  '工作区或控制条位置已变化，已取消点击': 'Workspace or control bar moved. Click cancelled.',
  '落点位于受保护区域，已取消点击': 'Click point landed in a protected area. Cancelled.',
  '指针已偏移，已取消点击': 'Pointer drifted before click. Cancelled.',
  '缺少无障碍命中复检能力，已取消点击': 'Missing accessibility hit-test verification. Click cancelled.',
  '无障碍目标绑定已失效': 'Accessibility target binding expired.',
  语音触发方式: 'Voice trigger',
  '按键切换（默认）': 'Toggle mic (default)',
  '面板内按住说话（PTT）': 'In-panel push-to-talk (PTT)',
  '按住说话（松开提交，Esc 取消）': 'Hold to talk (release to submit, Esc to cancel)',
  '按住麦克风按钮，或聚焦麦克风按钮后按住空格键说话，松开后提交；失焦、按 Esc 或断开麦克风会立即取消且不发送残缺语句。全局快捷键仍保持切换模式。':
    'Hold the mic button, or focus it and hold Space to speak, then release to submit. Blur, Esc or mic disconnect cancels immediately without sending fragments. Global shortcuts remain toggle mode.',
  托盘与启动选项: 'Tray & startup',
  关闭窗口时常驻系统托盘: 'Keep in system tray when closed',
  '开机启动设置未生效，请检查系统登录项': 'Startup preference was not applied. Check your system login items.',
  '托盘偏好未保存，重启后将沿用原设置，请检查唤出时自动收音选项':
    'Tray preferences could not be saved. Restarting will restore the previous settings. Check automatic listening on reveal.',
  '无法创建系统托盘，关闭窗口将退出应用': 'The system tray is unavailable. Closing the window will quit the app.',
  '应用已暂停，请先唤出窗口': 'The app is paused. Show the window to continue.',
  开机静默自启: 'Start silently at login',
  唤出时自动开始听: 'Start listening when revealed',
  托盘常驻: 'Tray on',
  关窗即退出: 'Quit on close',
  '默认关闭。开启常驻后，隐藏到托盘前会立即停止麦克风、屏幕采集、活动任务与 MCP 桌面访问；再次唤出需重新授权桌面共享，不会恢复未完成操作。关闭此项即恢复关窗退出。':
    'Off by default. Hiding to tray immediately stops the mic, screen capture, active tasks and MCP desktop access. Re-opening requires fresh screen consent and never resumes unfinished tasks. Turn this off to quit on close.',
  '语音指令不完整，未执行，请按住重新说完整指令': 'Incomplete voice command discarded. Hold and say the full request.',
  已取消语音输入: 'Voice input cancelled.',
  '按住说话中…': 'Holding PTT…',
  '处理语音…': 'Processing…',
  '准备语音…': 'Preparing…',
  录音中: 'Listening',
  播报中: 'Speaking',
  逐次确认: 'Ask always',
  智能审批: 'Smart',
  '全局快捷键存在冲突，请使用面板或托盘操作。': 'Global shortcut conflict detected. Use the panel or tray menu.',
  '切换快捷键冲突': 'Toggle shortcut conflict',
  '语音快捷键冲突': 'Voice shortcut conflict',
  '全局按住说话快捷键冲突': 'Global PTT shortcut conflict',
  '紧急停止快捷键冲突': 'Emergency stop shortcut conflict',
  '启用全局按住说话（不抢焦点）': 'Enable global push-to-talk (no focus steal)',
  '全局按住说话': 'Global push-to-talk',
  '开始 / 停止语音': 'Start / stop voice',
  '紧急停止': 'Emergency stop',
  '控件编号': 'Control numbers',
  '点击后按下组合键录制': 'Click a shortcut, then press keys to record',
  '恢复默认快捷键': 'Reset defaults',
  '请按下组合键…': 'Press shortcut…',
  '全局按住说话中…': 'Global PTT…',
  '准备全局语音…': 'Starting global PTT…',
  '按住全局快捷键即可在不切换当前窗口的情况下说话，松开后提交一次；按 Esc、锁屏、休眠或超过 60 秒会自动取消收音。':
    'Hold the global shortcut to speak without stealing focus from your current app, then release to submit once. Esc, screen lock, sleep, or 60s timeout cancels automatically.',
  'Wayland 会话不向后台应用提供可靠的全局松键状态，已自动降级：请使用面板内按住说话或快捷键点按切换收音，悬浮栏会实时显示收音状态。':
    'Wayland does not expose reliable global key-release state to background apps. Automatically degraded: use in-panel push-to-talk or shortcut toggle listening, with live status in the floating bar.',
  '当前环境不支持全局松键检测，请使用面板内按住说话或快捷键点按切换收音。':
    'Global key-release detection is unavailable here. Use in-panel push-to-talk or shortcut toggle listening.',
  '请按下有效的快捷键组合': 'Press a valid shortcut combination.',
  '不支持的快捷键格式': 'Unsupported shortcut format.',
  '不能仅使用修饰键，请再按一个主键': 'Modifiers alone cannot be a shortcut. Add a primary key.',
  '禁止将单个按键设为全局快捷键，请至少搭配 Alt、Ctrl 或 Cmd':
    'Single keys cannot be global shortcuts. Include Alt, Ctrl, or Cmd.',
  '仅使用 Shift 组合会干扰正常打字，请搭配 Alt、Ctrl 或 Cmd':
    'Shift-only shortcuts interfere with typing. Include Alt, Ctrl, or Cmd.',
  '该组合为系统或剪贴板保留快捷键，不能设为全局快捷键':
    'System and clipboard shortcuts are reserved and cannot be used.',
  '当前平台无法检测该按键的物理松开状态，请换用其他按键组合':
    'Physical key release cannot be detected for this key on this platform. Choose another combination.',
  '与其他快捷操作快捷键冲突，请选择不同按键组合':
    'Conflicts with another Open Skydive shortcut. Choose a different combination.',
  '与面板唤出快捷键冲突，请选择其他按键组合':
    'Conflicts with the show/hide panel shortcut. Choose another combination.',
  '快捷键设置未能保存到磁盘，重启后可能恢复默认值':
    'Shortcut settings could not be saved to disk and may reset on restart.',
  '未安装离线语音包，请先在设置中下载中英语音包（文字输入不受影响）':
    'Offline speech pack is not installed. Download it in Settings (text input still works normally).',
  '实时语音通话进行中，已暂停全局按住说话以避免双重收音':
    'Realtime voice call is active. Global push-to-talk is paused to avoid double capture.',
  'Wayland 会话不支持全局松键检测，已自动降级为面板内按住说话或快捷键点按切换':
    'Wayland does not support global key-release detection. Use in-panel push-to-talk or shortcut toggle instead.',
  '屏幕已锁定，已取消全局语音输入': 'Screen is locked. Global voice input cancelled.',
  '系统键态读取异常，已安全停止全局收音': 'Key-state check failed. Global recording stopped safely.',
  '应用已暂停，请先唤出窗口后再使用语音': 'App is paused in tray. Show the window before using voice.',
  '托盘常驻已开启': 'Tray residency on',
  '离线语音已就绪': 'Offline speech ready',
  '未安装离线语音': 'Speech pack not installed',
  '按住说话模式': 'Push-to-talk',
  '切换收音模式': 'Toggle mic',
  '应用已隐藏到托盘，桌面访问已暂停，请重新唤出并授权桌面共享':
    'Hidden to tray. Desktop access is suspended until you reopen and grant screen sharing again.',
  'Codex（本机 CLI）': 'Codex (local CLI)',
  '登录 Codex 账号': 'Sign in with Codex',
  取消登录: 'Cancel sign-in',
  刷新状态: 'Refresh status',
  '正在检查本机 Codex CLI…': 'Checking local Codex CLI…',
  '正在等待浏览器完成 Codex 登录…': 'Waiting for Codex sign-in in your browser…',
  '已取消 Codex 登录。': 'Codex sign-in cancelled.',
  '可选（留空使用 Codex 默认视觉模型）': 'Optional (leave blank for Codex default vision model)',
  '测试会向 OpenAI 发送内置蓝方块图片和固定短文本，消耗 Codex 账号额度。':
    'The test sends a built-in blue square and a fixed prompt to OpenAI and uses your Codex quota.',
  '本机 Codex CLI 会读取现有配置和登录状态。仅支持通过 ChatGPT 账号连接 OpenAI。执行任务时会发送指令、近期操作和所选屏幕的截图。':
    'The local Codex CLI reads its configuration and sign-in state. Only ChatGPT sign-in with OpenAI is supported. Tasks send instructions, recent actions and screenshots of the selected display to OpenAI.',
  '无法运行 Codex CLI。若已安装，请用终端的 PATH 重新启动 Open Skydive。':
    'Open Skydive could not run Codex CLI. If it works in your terminal, relaunch Open Skydive with the same PATH.',
  'Codex 账号尚未登录，请先在设置中点击登录': 'Codex account is not signed in. Click Sign in with Codex in Settings.',
  '当前 Codex 账号或套餐不可用，请检查账号状态': 'This Codex account or plan is unavailable. Check your account status.',
  'Codex 账号已达到用量或频率限制，请稍后重试': 'Codex account usage or rate limit reached. Try again later.',
  '所选 Codex 模型不支持图片输入，请更换支持视觉的模型':
    'The selected Codex model does not support image input. Choose a vision-capable model.',
  'Codex CLI 的服务地址或只读隔离校验失败，已阻止连接':
    'Connection blocked because the Codex CLI endpoint or read-only isolation check failed.',
  'Codex 规划会话尝试调用外部工具，已拦截并中止本轮规划':
    'Codex planning attempted an unauthorized tool call and was aborted.',
  '所选 Codex 模型不可用，请检查模型名称': 'The selected Codex model is unavailable. Check the model ID.',
  'Codex 规划超时，请稍后重试': 'Codex planning timed out. Try again.',
  'Codex 服务暂不可用，请稍后重试': 'Codex service is temporarily unavailable. Try again later.',
  'Codex 连接中断或响应异常，请重试': 'Codex connection dropped or returned an invalid response. Retry.',
  'Codex 没有返回有效的规划结果': 'Codex did not return a valid plan.',
  '已取消操作。': 'Operation cancelled.',
  '本机 Codex 尚未登录。请点击“登录 Codex 账号”完成官方登录流程。':
    'Codex is not signed in yet. Click Sign in with Codex to complete the official sign-in flow.',
  '当前 Codex 账号或套餐暂不可用，请核对账号状态或改用其他模型连接。':
    'This Codex account or plan is currently unavailable. Check your account or choose another connection.',
  'Codex 账号已达到当前用量或频率限制，请稍后再试。':
    'Your Codex account hit a usage or rate limit. Try again later.',
  '所选 Codex 模型不支持图片输入，请留空使用默认视觉模型或更换支持图片的模型。':
    'The selected Codex model does not support image input. Leave blank for the default vision model or choose another model.',
  '连接已阻止。请检查 Codex CLI 是否使用 OpenAI 官方服务、只读沙箱并已禁用工具和 MCP。':
    'Connection blocked. Check that Codex CLI uses the official OpenAI service and a read-only sandbox with tools and MCP disabled.',
  '检测到规划会话尝试调用外部工具，已立即拦截。':
    'Blocked an unauthorized tool call attempt from the Codex planning session.',
  待命时预热本地语音: 'Preload local speech while ready',
  本机离线语音播报: 'Local offline voice playback',
  '耳机模式（允许开口打断播报）': 'Headphone mode (voice barge-in)',
  停止播报: 'Stop speaking',
  '默认关闭。开启后用本机离线音色播报固定的完成、中断和确认提示，不朗读具体内容。':
    'Off by default. Local offline voices announce completion, interruption and approval prompts. Task details stay on screen.',
  '未检测到可用的本机离线语音引擎或音色，已退回仅显示屏幕文字。可在“环境与权限自检”中查看说明。':
    'No local offline speech engine or voice was found. Falling back to on-screen text only. See System & permission check for details.',
  '外放防回声已启用：播报期间暂缓收音，避免自激或误触发指令。按 Esc 或点击停止播报可立即打断；佩戴耳机可开启耳机模式。':
    'Speaker echo protection is on: mic input pauses during playback to prevent self-triggering. Press Esc or click Stop speaking to interrupt, or enable Headphone mode when wearing headphones.',
  '耳机模式已启用：播报期间开口说话、按 Esc 或点击按钮均可立即打断，并过滤残留回声。':
    'Headphone mode is on: speaking, pressing Esc, or clicking Stop interrupts playback immediately while filtering echo.',
  共享屏幕: 'Display',
  桌面屏幕: 'Desktop display',
  目标显示器: 'Target display',
  移动鼠标即接管: 'Move mouse to take over',
  '所选显示器不可用，请重新选择屏幕': 'Selected display is unavailable. Please choose a display again.',
  '所选工作区不属于当前显示器，请重新框选': 'Selected workspace does not match this display. Please select it again.',
  '目标窗口不在共享区域内，请先切换到所选屏幕': 'The target window is outside the shared area. Switch to the selected display first.',
  '显示器已变化，已退出桌面控制，请重新选择屏幕': 'Display changed. Exited desktop control; please select a screen again.',
  '目标窗口已移动到其他显示器或共享区域外，已退出桌面控制，请重新选择屏幕':
    'Target window moved to another display or outside the shared area. Exited desktop control; please select a screen again.',
  '无法唯一确定所选显示器画面，请重新选择屏幕（不会回退到主屏）':
    'Could not uniquely identify the selected display source. Please choose a display again (will not fall back to the primary screen).',
  '无法获取所选显示器画面，请检查录屏权限或重新选择屏幕（不会回退到主屏）':
    'Could not capture the selected display. Check screen recording access or re-select a display (will not fall back to the primary screen).',
  '检测到手动输入，已取消点击': 'Manual input detected. Click cancelled.',
  '检测到鼠标移动，已取消点击': 'Mouse movement detected. Click cancelled.',
  '界面持续变化，请等画面稳定后重试': 'The screen kept changing. Wait for it to settle and try again.',
  '目标位置持续变化，请等界面稳定后重试': 'The target kept changing. Wait for the screen to settle and try again.',
  '屏幕画面读取超时，请重试': 'Screen capture timed out. Please try again.',
  '无法读取屏幕画面，请重试': 'Could not capture the screen. Please try again.',
  '显示器状态持续变化，请稍后重试': 'Display state kept changing. Please try again shortly.',
}
const setupErrors = {
  'Choose a provider.': '请选择服务商',
  'Choose an API protocol.': '请选择 API 协议',
  'Enter a valid API key.': '请输入有效的 API 密钥',
  'Choose a local Ollama model.': '请改选本机运行的 Ollama 模型。',
  'Test this local model with an image before saving.': '保存前请先对该本机模型进行图片测试。',
  'Enter a valid model ID.': '请检查模型名称',
  'Use an HTTPS base URL or HTTP with localhost or a private IP address.': '请使用 HTTPS 服务地址。HTTP 仅限本机或内网 IP 地址。',
  'Secure storage is unavailable.': '系统加密存储不可用',
  'Could not update the saved connection.': '无法更新已保存的连接',
}

const probeMessages = {
  text: '主模型已回复。点“应用连接”继续。',
  vision: '图片测试通过。点“应用连接”继续。',
  key: '服务商拒绝了这个密钥。请重新粘贴有效的 API 密钥。',
  permission: '这个密钥没有调用权限。请检查项目和密钥权限。',
  unavailableModel: '这个模型不存在或当前项目无权使用。请选择其他模型，或核对模型 ID。',
  visionRequest: '服务商拒绝了测试请求。请确认模型支持图片输入和 JSON 输出。',
  notVision: '该本机模型不支持图片输入或不是视觉模型。请改选视觉模型（如 Qwen2.5-VL、Gemma 3、LLaVA）。',
  access: '请核对密钥和模型访问权限。',
  quota: '请检查余额、配额和请求频率，稍后重试。',
  service: '服务暂不可用，请稍后重试。',
  model: '请求未通过，请核对主模型和接口地址。',
  invalid: '服务未返回有效回复，请核对接口兼容性和模型。',
  timeout: '连接超时，请检查网络后重试。',
  network: '无法连接，请检查网络和服务地址。',
  busy: '请等待上一次测试完成。',
  cancelled: '已取消操作。',
  codexMissing: '无法运行 Codex CLI。若已安装，请用终端的 PATH 重新启动 Open Skydive。',
  codexUnauthenticated: '本机 Codex 尚未登录。请点击“登录 Codex 账号”完成官方登录流程。',
  codexAccountUnavailable: '当前 Codex 账号或套餐暂不可用，请核对账号状态或改用其他模型连接。',
  codexQuota: 'Codex 账号已达到当前用量或频率限制，请稍后再试。',
  codexNoVision: '所选 Codex 模型不支持图片输入，请留空使用默认视觉模型或更换支持图片的模型。',
  codexIsolation: '连接已阻止。请检查 Codex CLI 是否使用 OpenAI 官方服务、只读沙箱并已禁用工具和 MCP。',
  codexToolBlocked: '检测到规划会话尝试调用外部工具，已立即拦截。',
}

export function probeMessage(code, provider) {
  if (provider === 'deepseek' && code === 'unavailableModel') {
    return t('当前项目无法调用 DeepSeek V4.1 Flash。请在 DeepSeek 开放平台核对模型权限。')
  }
  if ((provider === 'ollama' || provider === 'lmstudio') && (code === 'visionRequest' || code === 'notVision')) {
    return t('该本机模型不支持图片输入或不是视觉模型。请改选视觉模型（如 Qwen2.5-VL、Gemma 3、LLaVA）。')
  }
  return t(probeMessages[code] ?? probeMessages.network)
}

export function connectionMessage(message) {
  return en ? t(message) : (setupErrors[message] ?? message)
}

export function t(text) {
  if (!en || !text) return text
  if (Object.hasOwn(translations, text)) return translations[text]
  const deepseek = /^DeepSeek 请求失败 \(HTTP (\d+)\)/.exec(text)
  if (deepseek)
    return 'DeepSeek request failed (HTTP ' + deepseek[1] + '). Check the API key, access and quota.'
  const valen = /^Valen-Decision 请求失败 \(HTTP (\d+)\)/.exec(text)
  if (valen)
    return 'Valen-Decision request failed (HTTP ' + valen[1] + '). Try again later or check the endpoint.'
  const anthropic = /^Anthropic 请求失败 \(HTTP (\d+)\)/.exec(text)
  if (anthropic)
    return 'Anthropic request failed (HTTP ' + anthropic[1] + '). Check the API key, access and quota.'
  const gemini = /^Gemini 请求失败 \(HTTP (\d+)\)/.exec(text)
  if (gemini)
    return 'Gemini request failed (HTTP ' + gemini[1] + '). Check the API key, access and quota.'
  const roundPause = /^已完成 (\d+) 轮操作，请确认进度后点「继续执行」$/.exec(text)
  if (roundPause)
    return 'Completed ' + roundPause[1] + ' rounds. Check progress and click Resume to continue.'
  const stepPause = /^已完成 (\d+) 步操作，请确认进度后点「继续执行」$/.exec(text)
  if (stepPause)
    return 'Completed ' + stepPause[1] + ' steps. Check progress and click Resume to continue.'
  const roundCap = /^已达到 (\d+) 轮上限，请重新下令$/.exec(text)
  if (roundCap)
    return 'Reached the ' + roundCap[1] + '-round limit. Start a new command to continue.'
  const stepCap = /^已达到 (\d+) 步上限，请重新下令$/.exec(text)
  if (stepCap)
    return 'Reached the ' + stepCap[1] + '-step limit. Start a new command to continue.'
  const dryDone = /^预演完成（未执行真实输入）：(.+)$/.exec(text)
  if (dryDone)
    return 'Dry-run complete (zero OS input): ' + dryDone[1].split(' → ').map(t).join(' → ')
  const dryAction = /^预演：(.+)$/.exec(text)
  if (dryAction)
    return 'Dry-run: ' + t(dryAction[1])
  const verbs = {
    点击: 'Click',
    双击: 'Double-click',
    右击: 'Right-click',
    移动: 'Move',
    标注: 'Mark',
    绘制: 'Draw',
    拖动: 'Drag',
    按下: 'Press',
    输入: 'Type',
    画箭头: 'Arrow',
    等待: 'Wait',
    滚动: 'Scroll',
    向上滚动: 'Scroll up',
    向下滚动: 'Scroll down',
    向左滚动: 'Scroll left',
    向右滚动: 'Scroll right',
    向上向左滚动: 'Scroll up-left',
    向上向右滚动: 'Scroll up-right',
    向下向左滚动: 'Scroll down-left',
    向下向右滚动: 'Scroll down-right',
  }
  return text.replace(
    /^(点击|双击|右击|移动|标注|绘制|拖动|按下|输入|画箭头|等待|滚动|向上向左滚动|向上向右滚动|向下向左滚动|向下向右滚动|向上滚动|向下滚动|向左滚动|向右滚动)(?= |$)/,
    (v) => verbs[v],
  )
}

export function localize() {
  document.documentElement.lang = en ? 'en' : 'zh-CN'
  if (en) {
    const it = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (it.nextNode()) {
      const node = it.currentNode,
        key = node.nodeValue.trim()
      if (key) node.nodeValue = node.nodeValue.replace(key, t(key))
    }
    for (const attr of ['title', 'placeholder', 'aria-label', 'data-prompt']) {
      for (const el of document.querySelectorAll('[' + attr + ']'))
        el.setAttribute(attr, t(el.getAttribute(attr)))
    }
  }
  const language = document.getElementById('language')
  language.textContent = en ? '中文' : 'EN'
  language.onclick = () => {
    localStorage.setItem('language', en ? 'zh' : 'en')
    if (window.sky) {
      window.sky.call('reloadLanguage')
      return
    }
    const url = new URL(location.href)
    if (url.searchParams.has('lang')) {
      url.searchParams.set('lang', en ? 'zh' : 'en')
      location.replace(url)
    } else location.reload()
  }
}
