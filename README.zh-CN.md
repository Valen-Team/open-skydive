<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/wordmark-dark.svg">
    <img src="docs/media/wordmark.svg" width="390" alt="Open Skydive">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Valen-Team/open-skydive/releases/latest"><img src="https://img.shields.io/github/v/release/Valen-Team/open-skydive?style=flat&amp;color=3964FE&amp;labelColor=1E232C" alt="最新版本"></a>
  <a href="#download"><img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Linux-3964FE?style=flat&amp;labelColor=1E232C" alt="macOS、Windows、Linux"></a>
  <a href="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml"><img src="https://github.com/Valen-Team/open-skydive/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://discord.gg/TcVX8ks7bw"><img src="https://img.shields.io/badge/Discord-%E5%8A%A0%E5%85%A5%E4%BA%A4%E6%B5%81-3964FE?style=flat&amp;logo=discord&amp;logoColor=white&amp;labelColor=1E232C" alt="Discord：加入交流"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-555555?style=flat&amp;labelColor=1E232C" alt="Apache 2.0"></a>
</p>

<p align="center"><b>边说边操作，随时接管桌面。</b><br>用中文或英文控制桌面，也可以打字。语音在本机识别，点击前由你确认。</p>

<p align="center"><a href="README.md">English</a> · <b>简体中文</b>　<a href="#news">版本动态</a> · <a href="#download">下载安装</a> · <a href="#first-run">立即体验</a> · <a href="#build">从源码运行</a> · <a href="docs/getting-started.zh-CN.md">图文指南</a> · <a href="#mcp">MCP</a></p>

<a id="product-demo"></a>
<p align="center">
  <img src="docs/media/open-skydive-demo-zh.gif" width="840" alt="连续切换 Chrome 设置，打开电音模式，把两人连座改成三人连座，最后移动鼠标接管桌面">
  <br><a href="docs/media/open-skydive-demo-zh.gif?raw=true">查看 32 秒动图</a> · <a href="https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/open-skydive-demo-zh.mp4"><b>下载 80 秒有声演示</b></a>（MP4，约 12 MB）
  <br><sub>桌面实录剪辑，使用合成语音和脚本确认。海报编辑由脚本提交本地指令。</sub>
</p>

<a id="news"></a>

## News · 版本动态

- **[v0.6.0](https://github.com/Valen-Team/open-skydive/releases/tag/v0.6.0)** · 2026-12-17　首页可直接连接并测试视觉模型。明确指定的网址可直接打开，单脑文字任务可选合并确认连续键盘输入。
- **[v0.5.0](https://github.com/Valen-Team/open-skydive/releases/tag/v0.5.0)** · 2026-12-17　用中文下指令时，可以停顿后继续说，也可以中途改口。改进了 Windows 高分屏截图和输入焦点处理。
- **[v0.4.1 预览版](https://github.com/Valen-Team/open-skydive/releases/tag/v0.4.1)** · 2026-12-16　启动页可选单脑或双脑，也可以直接进入离线练习，无需密钥。
- **[v0.4.0](https://github.com/Valen-Team/open-skydive/releases/tag/v0.4.0)** · 2026-12-15　新增「夜航现场」练习、语音包安装引导和模型连接测试。

<a id="download"></a>

## 下载安装

安装 **Open Skydive 0.6.0** 后，点 **进入练习画布**。离线文字练习无需 API 密钥或桌面权限。

| 平台 | 安装包 | 首次打开 |
| --- | --- | --- |
| macOS · Apple 芯片 | [下载 DMG](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/Open-Skydive-0.6.0-mac-arm64.dmg) | 打开磁盘映像，把 **Open Skydive** 拖入「应用程序」。本版未经 Apple 公证。如果系统拦截，按 [macOS 首次打开步骤](docs/packaging.md#macos-first-launch)操作。 |
| Windows · x64 | [下载 EXE](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/Open-Skydive-0.6.0-windows-x64.exe) | 运行安装程序，再从「开始」菜单打开 **Open Skydive**。安装程序未签名，系统可能显示 SmartScreen 提示。 |
| Debian / Ubuntu · x64 | [下载 DEB](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/open-skydive_0.6.0_amd64.deb) | 安装后从应用菜单打开 **Open Skydive**。控制桌面需要 X11。 |

[0.6.0 全部下载](https://github.com/Valen-Team/open-skydive/releases/tag/v0.6.0) · [SHA-256 校验和](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/SHA256SUMS.txt) · [代码签名策略](docs/packaging.md#code-signing-policy) · [隐私策略](#privacy) · [安装和排障](docs/packaging.md) · [历史版本](https://github.com/Valen-Team/open-skydive/releases)

终端一行命令安装（自动校验 Release 的 SHA-256 摘要后落盘）：

```sh
# macOS（Apple 芯片）或 Linux（x64）
curl -fsSL https://raw.githubusercontent.com/Valen-Team/open-skydive/main/scripts/install.sh | sh

# macOS Homebrew 安装
brew tap valen-team/skydive https://github.com/Valen-Team/open-skydive
brew install --cask valen-team/skydive/open-skydive
```

```powershell
# Windows（64 位 PowerShell）
irm https://raw.githubusercontent.com/Valen-Team/open-skydive/main/scripts/install.ps1 | iex
```

<a id="first-run"></a>

## 一分钟上手

在桌面应用的练习画布中打开 **♫ 夜航现场**，也可以[直接打开在线画布](https://valen-team.github.io/open-skydive/demo/)或[下载单文件 HTML](https://github.com/Valen-Team/open-skydive/releases/download/v0.6.0/open-skydive.html)离线体验。

1. **改海报。** 点 **♫ 夜航现场 → 海报**，粘贴指令后按 **Enter**。

   ```text
   把海报底色换成奶油黄，日期改到8月24日，把 ALL NIGHT 贴纸贴到唱片上
   ```

   核对黄色底色、**08.24** 和唱片上的贴纸。点 **导出** 保存可编辑的海报。
2. **换连座。** 点 **选座**，先输入 `选两个连座，越靠前越好`，再输入 `我们三个人坐第三排中间`，核对座位从 **A4–A5** 换到 **C4–C6**。

<a id="local"></a>

### 用本地指令控制浏览器

1. 下载[徒步手册](docs/field-guide-zh.html?raw=true)，用浏览器打开。在应用画布点 **控制电脑 → 框选工作区**，框住网页。
2. 选 **本地指令**，关闭 **只标注，不操作**，点 **开启主屏控制**。
3. 点击网页让它获得焦点。在浮动条输入 `查找，然后输入“日落山脊”`，按 Enter 并逐步确认。你会看到出发时间 **17:40**。

## 使用视觉模型

1. **连接模型**　默认使用 DeepSeek 视觉，也可以点 **OpenAI**，或在 **自定义服务** 填写兼容端点的地址、协议、模型 ID 和密钥。[模型配置指南](docs/getting-started.zh-CN.md#model-setup)
2. **选模式和共享范围**　建议先选 **单脑**。**双脑** 默认还会把工作区截图和语音转写发给 Valen，核对意图、点击位置和操作结果。共享前先关闭敏感窗口。点 **允许截图并开启桌面控制** 会共享整个主屏。也可以在设置里点 **框选工作区**，只共享选区。
3. **下指令**　可以直接打字。想用语音，先下载约 134 MB 的中英文语音包，再点麦克风。让目标窗口获得焦点，先试试 `圈出搜索框`。

**确认与接管**　单脑和双脑的文字指令都支持[合并确认连续键盘输入](docs/getting-started.zh-CN.md#model-setup)，默认关闭。开启后，每次点击仍需确认，可同时允许随后的一段键盘输入。移动鼠标暂停。按一次 **Esc** 中断当前任务，一秒内按两次 **Esc** 退出桌面控制。

<a id="privacy"></a>

**隐私策略、数据与费用**　Open Skydive 不含遥测采集，除非由用户明确触发或配置，不会向外部网络传输信息。连接视觉模型后，所选服务商会收到截图、指令、转写片段和近期操作，可能计费；若开启提前定位，打开麦克风时就会向 DeepSeek 发送一张主屏截图。[隐私策略](https://valen-team.github.io/zh-Hans/open-skydive/start/models-and-privacy/#privacy-policy) · [代码签名策略](docs/packaging.md#code-signing-policy) · [模型配置、权限与排障](docs/getting-started.zh-CN.md) · [环境变量](.env.example)

<a id="build"></a>

## 从源码运行

在有图形界面的电脑上安装 Node.js 22.12 或更高版本和 npm，再运行以下命令。macOS 和 Windows 的桌面控制仍属实验功能。

```sh
git clone https://github.com/Valen-Team/open-skydive.git
cd open-skydive
npm ci
npx install-electron
npm start
```

<a id="mcp"></a>

## 开发与集成

- [用 MCP 接入 Claude Code、Codex、Cursor 或 OpenCode](docs/mcp.md) · [测试](docs/testing.md) · [性能实测](docs/performance.md) · [构建安装包](docs/packaging.md#build-from-source)
- [项目文档](https://valen-team.github.io/zh-Hans/open-skydive/) · [Hugging Face](https://huggingface.co/spaces/Valen-Team/Open-Skydive?lang=zh) · [Valen-Decision](https://github.com/Valen-Team/Valen) · [Roller](https://github.com/Valen-Team/Roller)

Open Skydive 是 [Valen Team](https://github.com/Valen-Team) 独立开发的 [OpenAI Skydive](https://openai.com/index/meet-skydive/) 开源替代方案，与 OpenAI 无隶属关系。[技术观察与局限](docs/observations.md) · [Apache 2.0 许可证](LICENSE)

## 社区交流

### 加入 Discord 和微信群

欢迎加入 [Valen Team Discord](https://discord.gg/TcVX8ks7bw)，或扫描下方二维码加入 **Open Skydive 交流群**！分享你用语音完成的桌面操作、交流使用技巧，或告诉我们你希望下一个版本支持什么。

<p align="center">
  <a href="docs/media/wechat-group.png"><img src="docs/media/wechat-group-compact.svg" width="172" height="172" alt="用微信扫码加入 Open Skydive 交流群"></a>
  <br><sub>请在 2026 年 12 月 22 日前扫码。若已过期，欢迎在 <a href="https://github.com/Valen-Team/open-skydive/issues">Issues</a> 留言提醒我们更新。</sub>
</p>

### 贡献者

感谢每一位为 Open Skydive 编写代码、完善文档和测试桌面操作的朋友！[查看全部贡献者](https://github.com/Valen-Team/open-skydive/graphs/contributors)

<table>
  <tr>
    <td align="center"><a href="https://github.com/Liuziyu77"><img src="https://github.com/Liuziyu77.png?size=128" width="64" height="64" alt="Liuziyu77"><br><sub><b>Liuziyu77</b></sub></a></td>
    <td align="center"><a href="https://github.com/SYuan03"><img src="https://github.com/SYuan03.png?size=128" width="64" height="64" alt="SYuan03"><br><sub><b>SYuan03</b></sub></a></td>
    <td align="center"><a href="https://github.com/yuhangzang"><img src="https://github.com/yuhangzang.png?size=128" width="64" height="64" alt="yuhangzang"><br><sub><b>yuhangzang</b></sub></a></td>
    <td align="center"><a href="https://github.com/caseclose"><img src="https://github.com/caseclose.png?size=128" width="64" height="64" alt="caseclose"><br><sub><b>caseclose</b></sub></a></td>
    <td align="center"><a href="https://github.com/qiaowoo"><img src="https://github.com/qiaowoo.png?size=128" width="64" height="64" alt="qiaowoo"><br><sub><b>qiaowoo</b></sub></a></td>
    <td align="center"><a href="https://github.com/FreeCodeBaby"><img src="https://github.com/FreeCodeBaby.png?size=128" width="64" height="64" alt="FreeCodeBaby"><br><sub><b>FreeCodeBaby</b></sub></a></td>
    <td align="center"><a href="https://github.com/o0stinger0o"><img src="https://github.com/o0stinger0o.png?size=128" width="64" height="64" alt="o0stinger0o"><br><sub><b>o0stinger0o</b></sub></a></td>
    <td align="center"><a href="https://github.com/cbbtoagi"><img src="https://github.com/cbbtoagi.png?size=128" width="64" height="64" alt="cbbtoagi"><br><sub><b>cbbtoagi</b></sub></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://github.com/wenkangwei"><img src="https://github.com/wenkangwei.png?size=128" width="64" height="64" alt="wenkangwei"><br><sub><b>wenkangwei</b></sub></a></td>
    <td align="center"><a href="https://github.com/brixtonpham"><img src="https://github.com/brixtonpham.png?size=128" width="64" height="64" alt="brixtonpham"><br><sub><b>brixtonpham</b></sub></a></td>
    <td align="center"><a href="https://github.com/Aaryanxvi"><img src="https://github.com/Aaryanxvi.png?size=128" width="64" height="64" alt="Aaryanxvi"><br><sub><b>Aaryanxvi</b></sub></a></td>
    <td align="center"><a href="https://github.com/yumestk"><img src="https://github.com/yumestk.png?size=128" width="64" height="64" alt="yumestk"><br><sub><b>yumestk</b></sub></a></td>
  </tr>
</table>
