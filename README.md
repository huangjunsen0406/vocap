# Vocap

[![CI](https://img.shields.io/github/actions/workflow/status/huangjunsen0406/vocap/ci.yml?label=CI)](https://github.com/huangjunsen0406/vocap/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/huangjunsen0406/vocap)](https://github.com/huangjunsen0406/vocap/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

桌面悬浮胶囊背单词客户端（Electron + Vue 3 + TypeScript + shadcn-vue）：把你正在学的词书、例句、随身听、AI 精讲和学习轨迹变成屏幕角落一颗不打扰工作的全透明置顶小胶囊，支持 macOS、Windows 与 Linux。

_An always-on-top transparent floating vocabulary capsule for macOS, Windows, and Linux with dynamic wordbook caching, Walkman subtitle mode, BYOK AI enhancement, custom TTS / Edge-TTS fallback, and customizable keybindings. Unofficial._

> **非官方项目**：本项目为个人技术学习与桌面端 UI 交互实验项目，与任何第三方学习平台、词典或服务运营方均无关联或授权。**仓库源码与发布包不内置任何词库、例句或音频素材**，使用前请先完整阅读文末[声明](#声明)。

---

## 界面预览

<p align="center">
  <img src="docs/screenshots/capsule.png" alt="Vocap 悬浮胶囊" width="520" />
  <br />
  <sub>默认收起态：自适应词条宽度的透明置顶悬浮胶囊，支持自由拖拽、随身听字幕与逐字母拼读高亮</sub>
</p>

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/learning-card.png" alt="学习卡与移动端键位" width="260" /><br />
      <sub><b>学习卡 & 移动端键位</b><br />浏览/回忆/四选一、点词查词、动态快捷键角标</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/ai-word-lab.png" alt="AI 词条深度精讲" width="260" /><br />
      <sub><b>AI 词条深度精讲（BYOK）</b><br />核心意象、词源拆解、词族辨析与 15 秒微造句</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/ai-story.png" alt="AI 串词短文" width="260" /><br />
      <sub><b>AI 串词短文 & 神经语音连读</b><br />今日词一键编故事、点击任意词查词、盲读切换</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/walkman.png" alt="悬浮条随身听" width="260" /><br />
      <sub><b>悬浮条随身听</b><br />基础/进阶/速刷三模式、盲听黑胶、缩回胶囊续播</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/settings-tts.png" alt="自定义 TTS 与 Edge-TTS" width="260" /><br />
      <sub><b>自定义 TTS & 免费 Edge-TTS</b><br />内置 302.AI / 硅基流动 / GPT-SoVITS / IndexTTS2</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/settings-keybindings.png" alt="学习快捷键自定义" width="260" /><br />
      <sub><b>移动端键位预设 & 自定义录制</b><br />一键切 Q/W/E/⌫ 方案，支持逐项按键录制与冲突检测</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/settings-local-source.png" alt="双底座切换与本地 SQLite 词库" width="260" /><br />
      <sub><b>双底座切换 & 本地 SQLite 词库</b><br />免登录离线导入 TXT / CSV / JSONL / Anki .apkg</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/local-dashboard.png" alt="学习统计与 28 天打卡日历" width="260" /><br />
      <sub><b>学习统计 & 28 天日历</b><br />云端/本地双模式签到、进度追踪与每日目标调整</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/local-overview.png" alt="学习轨迹概览与 SVG 趋势图" width="260" /><br />
      <sub><b>学习轨迹概览</b><br />零依赖 SVG 周/月单词输入量柱状图与学习时长趋势</sub>
    </td>
  </tr>
</table>

<sub>注：以上界面截图均使用原创示例词条在离线演示模式下拍摄，不包含任何个人账号信息或第三方版权词典素材。</sub>

---

## 核心特性

> 完整功能清单与细节说明见 [功能说明](docs/FEATURES.md)。

| 模块                 | 核心亮点                                                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **无痕悬浮桌面**     | 透明置顶自适应胶囊、3 套皮肤（深色 / 浅色清透 / 钉钉浅色）、四边自由缩放、macOS 顶部菜单栏显词、微复习呼吸灯、老板键与防截屏             |
| **四模式学习卡**     | 浏览 / 回忆 / 四选一 / 随手拼盲打（含例句挖空）、点词秒查 & `⌘⇧E` 全局查词入本、一键下载 77 万词条离线 ECDICT 词典                       |
| **双底座与离线满血** | 免登录纯本地模式、10 本开源词书按需下载、Tatoeba 双语真人例句、离线易混词、Anki `.apkg`（含真人音频）导入与 FSRS-5 间隔重复              |
| **多端数据同步**     | 云端账号双向同步（支持到期复习队列与只读开关）；本地模式支持 WebDAV（坚果云 / Alist / Nextcloud）与 iCloud / OneDrive 文件夹同步         |
| **随身听与复盘**     | 悬浮条随身听 + 双语桌面歌词条 + 全局媒体热键、随堂/单元听写、可打印 A4 PDF 默写纸、28 天打卡日历与 SVG 趋势图                            |
| **AI 增强与语音**    | BYOK（DeepSeek / OpenAI / Gemini / Ollama）词条精讲与串词短文；免 Key Edge-TTS 神经语音，支持 302.AI / 硅基流动 / GPT-SoVITS / IndexTTS2 |
| **跨平台与顺手细节** | macOS / Windows / Linux 全平台支持、应用内一键自动更新（国内镜像测速）、移动端 `Q/W/E` 键位预设与自定义快捷键录制                        |

---

## 安装与下载

前往 [Releases](https://github.com/huangjunsen0406/vocap/releases) 页面下载对应平台安装包：

| 平台        | CPU 架构                        | 安装包                                        |
| ----------- | ------------------------------- | --------------------------------------------- |
| **macOS**   | Apple Silicon（M1–M4，`arm64`） | `Vocap-x.y.z-mac-arm64.dmg` / `.zip`          |
| **macOS**   | Intel（`x64`）                  | `Vocap-x.y.z-mac-x64.dmg` / `.zip`            |
| **Windows** | 64 位 PC（`x64`）               | `Vocap-x.y.z-win-x64-setup.exe` / 便携 `.zip` |
| **Linux**   | 64 位桌面 PC（`x64` / `amd64`） | `Vocap-x.y.z-linux-x64.AppImage` / `.deb`     |

### 首次运行提示（无商业代码签名）

本项目为个人开源项目，未购买苹果/微软商业代码签名证书，首次打开时系统可能拦截：

- **macOS**：请先将 DMG 里的 `Vocap.app` **拖入「应用程序（Applications）」文件夹**（不要直接在 DMG 镜像内双击运行），然后打开「系统设置 → 隐私与安全性 → 仍要打开」，或在终端执行一次清除下载隔离属性：
  ```bash
  xattr -cr /Applications/Vocap.app
  ```
  如系统弹出访问钥匙串授权框（用于读写本机加密保存的登录凭据），选择「始终允许」即可。
- **Windows**：SmartScreen 提示「Windows 已保护你的电脑」时，点「更多信息 → 仍要运行」。
- **Linux**：AppImage 需先赋予可执行权限 `chmod +x Vocap-*.AppImage`；透明无边框浮窗需要桌面环境开启混成器（X11/GNOME/KDE 等）。

### 彻底卸载

- **macOS**：删除 `/Applications/Vocap.app` 与 `~/Library/Application Support/vocap/`。
- **Windows**：在「设置 → 应用」卸载后删除 `%APPDATA%\vocap\`。
- **Linux**：删除 AppImage（或 `sudo apt remove vocap`）及 `~/.config/vocap/`。

---

## 快捷键

> 学习键位支持一键切换移动端 `Q/W/E` 预设，或在「设置 → 窗口外观」中自定义录制。

| 快捷键                 | 作用                                                        |
| ---------------------- | ----------------------------------------------------------- |
| `⌘⇧B` / `Ctrl+Shift+B` | 全局老板键：一键隐藏 / 显示浮窗                             |
| `⌘⇧L` / `Ctrl+Shift+L` | 全局复位：回到屏幕右下角并恢复默认尺寸                      |
| `⌘⇧E` / `Ctrl+Shift+E` | 全局剪贴板查词 / AI 语境精讲（可一键加入本地 / 云端生词本） |
| `⌘⌥W` / `Ctrl+Alt+W`   | 全局一键开启随身听并播放（支持在「设置 → 窗口外观」自定义） |
| `⌘⌥Space` / `←` / `→`  | 随身听全局媒体热键（可选开启，Win/Linux 为 `Ctrl+Alt+...`） |
| `⌘,` / `⌘Q`            | 打开设置 / 退出 Vocap（Win/Linux 为 `Ctrl+,` / `Ctrl+Q`）   |
| `Space`                | 揭晓答案 / 朗读当前词 / 随身听播停                          |
| `1` `2` `3` `4`        | 标记「熟 / 认识 / 模糊 / 不认识」或四选一快选               |
| `←` / `→` / `Enter`    | 上一词 / 下一词                                             |
| `S`                    | 收藏 / 取消收藏当前单词                                     |
| `Esc`                  | 关闭弹层或收起随身听为悬浮条                                |

---

## 本地开发与自动发版

环境要求：Node.js 22+（Electron 44 内置 `node:sqlite`，**零 C++ 原生编译依赖**）、pnpm 10+。

```bash
pnpm install
pnpm dev:clean          # 启动开发环境（避免继承 ELECTRON_RUN_AS_NODE）
pnpm lint               # ESLint 检查
pnpm typecheck          # 主进程 + 渲染进程 TypeScript 检查
pnpm build              # 构建产物
```

### 按平台本地打包

```bash
pnpm build:mac          # macOS arm64 + x64 (.dmg / .zip)
pnpm build:win          # Windows x64 (NSIS .exe / .zip)
pnpm build:linux        # Linux x64 (.AppImage / .deb)
```

### GitHub Actions CI/CD 自动发版

仓库内置两套工作流：

- [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：`push` / `PR` 自动跑 `lint`、`typecheck` 与 `build`。
- [`.github/workflows/release.yml`](.github/workflows/release.yml)：推送 `v*` 标签（如 `git tag v1.2.0 && git push origin v1.2.0`）自动在 macOS / Windows / Linux 三个 runner 上并行构建全部 4 组架构安装包，生成 `SHA256SUMS.txt` 并发布 GitHub Release；也支持在 Actions 页面手动触发演练构建。

---

## 隐私与安全

- **凭据系统级加密**：登录会话、AI Key、TTS Key 与 WebDAV 密码优先通过系统钥匙串（`safeStorage` / DPAPI / Secret Service）加密存储，不写日志、不向渲染层回传明文。
- **数据纯本地留存**：词书、学习记录、音频缓存均存放在本机用户目录，无任何埋点、统计、广告或作者自建中转服务器。
- **克制网络与最小权限**：仅按需访问用户所选词源、AI / TTS 端点（含可关闭的 Edge-TTS 兜底），主进程默认拒绝摄像头、麦克风、定位与通知权限。

---

## 声明

> **Vocap 是非官方的个人开源研究项目。下载、编译、分发或运行本项目，即视为你已阅读、理解并同意以下全部声明。**

### 1. 项目性质与非官方声明

- 本项目仅用于个人技术学习、开源研究与桌面端 UI 交互实验，无商业化运营、不收费、不投放广告，不提供任何付费功能破解、会员权益解锁或访问权限绕过功能。
- 本项目**与任何第三方学习平台、词典或软件服务提供方均无任何关联、合作或授权关系**，亦未获得其官方认可或背书。如涉及相关第三方产品名称、商标、标识及其他知识产权，均归各自权利人所有。
- 词书与词条的数据解码逻辑均使用 TypeScript 独立重新实现，未引入官方客户端的原始二进制文件、脚本或静态资源。

### 2. 第三方内容与合理使用边界

- **本仓库源码及所有 Release 发布包均不内置任何第三方词书、词库、释义、例句、剧照或音频素材。** 相关内容的著作权及其他合法权益均归原服务提供方及相应权利人所有。
- 上述内容由客户端在运行时按需从原服务获取，仅缓存在用户本机。涉及账号访问的功能仅限使用本人合法持有的账号，且须遵守原平台服务协议及相应内容的授权范围。
- 相关内容仅限个人合法学习与研究使用。是否构成法律意义上的合理使用，应依据适用法律及具体使用情形判断。
- **严禁利用本项目批量爬取、镜像、提取、二次打包、公开传播、转售第三方内容，或将其用于任何商业用途。** 用户超出合法授权范围使用相关内容所产生的责任，由用户自行承担。

### 3. 第三方接口与账号风险

- 本项目调用第三方未公开的客户端接口，相关接口可能随时变更、受限、失效或停止服务，也可能触发平台风控机制。项目无法保证接口的持续可用性、兼容性及账号安全。
- 设置中提供 **「写回云端学习进度」** 开关（默认开启），可随时关闭，使云端学习进度切换为只读模式，学习记录的变更仅保存在本机。关闭后仍可能产生必要的联网读取请求，手动签到等独立操作仍会向平台提交数据。
- 请自行评估使用第三方客户端及开启云端写回的风险。在适用法律允许的范围内，由此产生的账号异常、登录限制、账号封禁、学习记录变动或丢失、同步冲突及服务受限等后果，均由使用者自行承担。

### 4. AI、语音合成与声音克隆

- **服务与数据处理**：BYOK（自备 API Key）大模型服务、本地模型、自定义 TTS（含声音克隆模型）及免费 Edge-TTS 均由客户端直接调用相应服务。项目维护方不中转请求，不收集或在服务端存储用户密钥、输入内容及生成结果。客户端会在本机保存用户配置的密钥及相关内容缓存。
- **第三方服务**：使用在线 AI 或 TTS 服务时，相关文本、上下文及其他必要数据将发送至对应服务商。Edge-TTS 为微软提供的在线语音服务，默认启用的自动回退功能可能在自定义 TTS 失败时将待朗读文本发送至微软，用户可在语音设置中关闭该功能。各服务的数据处理方式、计费规则及使用限制以其自身条款和隐私政策为准。
- **声音克隆与人格权益**：使用声音克隆功能前，须确保参考音频来源合法，并已取得相关权利人及声音主体的有效授权。严禁未经授权仿冒他人声音、实施身份冒充、欺诈或其他侵权行为，不得侵犯他人的声音权、肖像权、隐私权、著作权及其他合法权益。
- **使用责任**：用户须自行遵守各服务商的使用条款、模型许可协议及所在地法律法规，并承担相应费用及使用责任。AI 生成内容可能存在事实错误、偏差或不当表述，仅供学习参考，项目作者及贡献者不对其准确性、完整性或适用性负责。

### 5. 按现状提供与责任限制

本软件按**「现状」（AS IS）** 提供。在适用法律允许的最大范围内，作者、贡献者及著作权人不提供任何明示或默示的担保，包括但不限于对适销性、特定用途适用性、非侵权性、安全性、准确性及持续可用性的担保。

在适用法律允许的最大范围内，无论基于合同、侵权或其他法律依据，作者、贡献者及著作权人均不对因下载、编译、修改、分发、使用或无法使用本软件而产生的任何直接、间接、附带、特殊或后果性损失承担责任，包括但不限于数据丢失、账号损失、服务中断、经济损失及第三方索赔，即使事先已被告知发生此类损失的可能性。

### 6. 权利人通知与快速响应（Take-down）

本项目尊重并保护各方知识产权及其他合法权益。如权利人或其授权代表认为本项目的任何代码、文档、功能描述或发布内容涉及侵权或其他合规问题，请通过 [GitHub Issues](https://github.com/huangjunsen0406/vocap/issues) 或仓库公布的其他联系渠道与维护者取得联系，并提供必要的权属说明、涉及内容的具体位置及相关理由。

维护者将在收到通知后第一时间核查，并于**确认问题后的 24–48 小时内移除相关内容或下架仓库**。请勿在公开 Issue 中提交身份证件、账号凭据等敏感信息。

### 7. MIT 许可范围

本项目原创源代码依据 [MIT 许可证](LICENSE) 开源。使用、修改、复制或分发时，须遵守该许可证的相关条款，保留必要的版权声明及许可声明。

**MIT 许可仅覆盖本项目自行编写的源代码，不涵盖任何第三方词书、词库、释义、例句、剧照、音频、商标、服务接口、模型及模型服务。** 上述第三方资源仍受各自的知识产权、许可协议及服务条款约束。获得本项目的源代码许可并不意味着获得对相关第三方资源的使用、复制或分发授权。

本项目的非商业化定位及上述针对第三方内容的使用限制，不影响 MIT 许可证对原创源代码授予的各项权利。

### Disclaimer

Vocap is an unofficial, non-commercial, open-source project intended for personal learning, technical research, and desktop UI experimentation. It is not affiliated with, endorsed by, or authorized by any third-party vocabulary app, dictionary publisher, or online learning service. No third-party wordbooks, dictionary content, or audio assets are bundled with the source code or release packages.

Users are solely responsible for complying with applicable laws, third-party terms of service, intellectual property rights, and applicable consent requirements, including those relating to AI and voice cloning. The software is provided **"AS IS"**, without warranty of any kind. To the fullest extent permitted by applicable law, the authors and contributors disclaim all liability arising from its use. The MIT License does not grant any rights to third-party content, trademarks, APIs, or model services.

---

## 文档与贡献

- [架构与 IPC 说明](docs/ARCHITECTURE.md)
- [功能说明](docs/FEATURES.md)
- [贡献指南](CONTRIBUTING.md)

## 友情链接

[LINUX DO](https://linux.do) — 新的理想型社区
