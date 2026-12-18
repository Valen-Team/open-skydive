const requested =
  new URLSearchParams(location.search).get('lang') || localStorage.getItem('language') || navigator.language
export const en = !requested.toLowerCase().startsWith('zh')

const translations = {
  启动引导: 'Getting started',
  欢迎使用: 'Welcome to',
  '说一句话，或输入一条指令，让电脑跟上你的想法。': 'Speak or type a command to guide your desktop.',
  一键体验: 'Try the demo',
  '试着换配色、改标题、圈出收藏。无需密钥或桌面权限。': 'Change colors, edit a title and circle a button. No API key or desktop permissions needed.',
  '下载离线语音包，测试麦克风': 'Download offline speech and test your mic',
  连接真实桌面: 'Connect your desktop',
  '选择视觉模型，设置桌面权限': 'Choose a model and review permissions',
  '语音在本机识别。只想打字？可以跳过这一步。': 'Speech recognition runs locally. Skip this step if you prefer typing.',
  '1 · 离线中英语音': '1 · English and Chinese',
  '从 GitHub 下载并校验，安装后可离线使用。': 'Download from GitHub and verify the files for offline use.',
  '2 · 测试麦克风': '2 · Test your microphone',
  已下载: 'Downloaded',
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
  开始测试: 'Start test',
  停止测试: 'Stop test',
  '正在准备本地语音识别…': 'Preparing local speech recognition…',
  '麦克风已断开，请重新测试。': 'Microphone disconnected. Try the test again.',
  '识别正确，本地语音可用。': 'Recognized correctly. Local speech works.',
  '没有听到测试短语，请靠近麦克风再说一次。': 'Did not hear the test phrase. Move closer and say it again.',
  '未检测到声音，请检查静音开关或更换输入设备。': 'No sound detected. Check mute or choose another input.',
  '本地语音识别失败，请检查语音包后重试。': 'Local speech failed. Reinstall the speech pack and try again.',
  去画布试一试: 'Try the practice canvas',
  继续连接真实桌面: 'Continue to desktop setup',
  '选一个服务商，填入密钥即可开始。语音包可稍后安装。': 'Choose a provider and enter your key. You can set up speech later.',
  'OpenAI API 密钥': 'OpenAI API key',
  '桌面控制需要 X11 会话。Wayland 下仍可使用练习画布。': 'Desktop control requires X11. The practice canvas works on Wayland.',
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
  当前已是最新版本: 'You are on the latest version.',
  '检查或下载更新失败，请稍后重试': 'Could not check or download the update. Try again later.',
  '更新包校验未通过，请重新检查更新': 'Update checksum failed. Check for updates again.',
  暂无可安装的更新: 'No update is ready to install.',
  已就绪: 'Ready',
  '从 GitHub 下载，仅用文字可跳过': 'Download from GitHub. Optional for typed commands.',
  下载失败: 'Download failed',
  '开麦时先发一张主屏截图给 DeepSeek，提前定位控件':
    'Send DeepSeek one main screen image when I open the mic, before I speak, to find controls early',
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
  开启主屏控制: 'Enable desktop',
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
  '共享可见控件信息（辅助功能）': 'Share visible control metadata (Accessibility)',
  '无效的无障碍观测数据': 'Invalid accessibility observation.',
  '无效的无障碍观测上下文': 'Invalid accessibility context.',
  '无障碍观测已失效': 'Accessibility observation expired.',
  '缺少目标复检证据，已取消点击': 'Missing target verification evidence. Click cancelled.',
  '工作区或控制条位置已变化，已取消点击': 'Workspace or control bar moved. Click cancelled.',
  '落点位于受保护区域，已取消点击': 'Click point landed in a protected area. Cancelled.',
  '指针已偏移，已取消点击': 'Pointer drifted before click. Cancelled.',
  '缺少无障碍命中复检能力，已取消点击': 'Missing accessibility hit-test verification. Click cancelled.',
  '无障碍目标绑定已失效': 'Accessibility target binding expired.',
}
const setupErrors = {
  'Choose a provider.': '请选择服务商',
  'Choose an API protocol.': '请选择 API 协议',
  'Enter a valid API key.': '请输入有效的 API 密钥',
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
  access: '请核对密钥和模型访问权限。',
  quota: '请检查余额、配额和请求频率，稍后重试。',
  service: '服务暂不可用，请稍后重试。',
  model: '请求未通过，请核对主模型和接口地址。',
  invalid: '服务未返回有效回复，请核对接口兼容性和模型。',
  timeout: '连接超时，请检查网络后重试。',
  network: '无法连接，请检查网络和服务地址。',
  busy: '请等待上一次测试完成。',
}

export function probeMessage(code, provider) {
  if (provider === 'deepseek' && code === 'unavailableModel') {
    return t('当前项目无法调用 DeepSeek V4.1 Flash。请在 DeepSeek 开放平台核对模型权限。')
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
