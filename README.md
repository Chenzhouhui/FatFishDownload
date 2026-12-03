<div align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="大肥鱼 Logo">

  <h1>大肥鱼 · 视频解析下载器</h1>

  <p><strong>粘贴链接 → 选择清晰度 → 下载有声视频</strong></p>

  <p>
    Chrome / Edge 扩展（Manifest V3）<br>
    无需 ffmpeg、无需抓包、无需命令行，解析与音视频合并全部在浏览器本地完成
  </p>
</div>

<p align="center">
  <a href="https://github.com/Chenzhouhui/FatFishDownload/releases/latest"><img src="https://img.shields.io/github/v/release/Chenzhouhui/FatFishDownload?style=flat-square&logo=github&label=Release" alt="Release"></a>
  <a href="https://github.com/Chenzhouhui/FatFishDownload/releases"><img src="https://img.shields.io/github/downloads/Chenzhouhui/FatFishDownload/total?style=flat-square&logo=github&label=Downloads" alt="Downloads"></a>
  <a href="https://github.com/Chenzhouhui/FatFishDownload/stargazers"><img src="https://img.shields.io/github/stars/Chenzhouhui/FatFishDownload?style=flat-square&logo=github&label=Stars" alt="Stars"></a>
  <a href="https://github.com/Chenzhouhui/FatFishDownload/forks"><img src="https://img.shields.io/github/forks/Chenzhouhui/FatFishDownload?style=flat-square&logo=github&label=Forks" alt="Forks"></a>
  <a href="https://github.com/Chenzhouhui/FatFishDownload/issues"><img src="https://img.shields.io/github/issues/Chenzhouhui/FatFishDownload?style=flat-square&logo=github&label=Issues" alt="Issues"></a>
  <a href="https://github.com/Chenzhouhui/FatFishDownload/commits/master"><img src="https://img.shields.io/github/last-commit/Chenzhouhui/FatFishDownload?style=flat-square&logo=git&label=Last%20Commit" alt="Last Commit"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Manifest-V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chrome-116%2B-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome 116+">
  <img src="https://img.shields.io/badge/Edge-Supported-0078D7?style=flat-square&logo=microsoftedge&logoColor=white" alt="Edge">
  <img src="https://img.shields.io/badge/Telemetry-None-2ea44f?style=flat-square" alt="No Telemetry">
  <img src="https://img.shields.io/badge/PRs-Welcome-ff69b4?style=flat-square&logo=github" alt="PRs Welcome">
</p>

<p align="center">
  <a href="#install">安装</a> ·
  <a href="#usage">使用方法</a> ·
  <a href="#platforms">平台支持</a> ·
  <a href="#faq">常见问题</a> ·
  <a href="#changelog">更新记录</a>
</p>

---

## 为什么选大肥鱼？

- **一条龙下载**：抖音、B 站的画面与声音是分开的文件，扩展会在浏览器里自动合并成一个有声音的 MP4。
- **清晰度可选**：解析后按档位列出 1080p / 720p / 480p 等清晰度，支持默认档记忆和一键下载。
- **不止两个站点**：HLS（m3u8）、DASH（mpd）以及 mp4 / webm / flv 等单文件直链都能下载。
- **HLS 加密也能下**：自动识别 AES-128 加密分片并解密，支持 fMP4 分片。
- **任务看得见**：实时进度、已下载大小、取消任务，后台重启后能识别中断任务。
- **纯本地运行**：没有服务器、没有统计上报、没有远程配置，链接和视频数据不离开本机。
- **装完即用**：普通用户不需要 ffmpeg、Python、Node.js，也不需要任何命令行操作。

## 界面预览

<p align="center">
  <img src="docs/popup-preview.png" width="30%" alt="抖音解析与下载">
  &nbsp;
  <img src="docs/popup-bili.png" width="30%" alt="B 站解析">
  &nbsp;
  <img src="docs/popup-jobs.png" width="30%" alt="下载任务">
</p>

<p align="center"><sub>抖音解析 · B 站解析 · 下载任务</sub></p>

<a id="install"></a>
## 📦 安装

扩展需要 **Chrome / Edge 116 及以上**版本。

### 方式一：下载发布包（推荐）

1. 打开 [Releases](https://github.com/Chenzhouhui/FatFishDownload/releases/latest)，下载最新的 `.zip` 压缩包；
2. 解压到一个**固定目录**，例如 `D:\Tools\FatFishDownload`。加载后不要删除或移动这个目录；
3. 地址栏打开 `chrome://extensions`（Edge 为 `edge://extensions`）；
4. 打开右上角的 **开发者模式**（Edge 在左下角）；
5. 点击 **加载已解压的扩展程序**，选择解压后**包含 `manifest.json`** 的文件夹；
6. 工具栏出现 🐟 图标后，点击浏览器右上角的拼图图标，把它**固定**到工具栏。

### 方式二：从源码加载

```bash
git clone https://github.com/Chenzhouhui/FatFishDownload.git
```

然后在扩展管理页点击 **加载已解压的扩展程序**，选择 `FatFishDownload` 目录。修改代码后，点扩展卡片上的刷新按钮即可生效。

> 如果提示「已关闭开发者模式扩展」，把开发者模式开关打开再加载即可。
> 扩展不需要额外安装任何软件，也不需要登录第三方服务；B 站高清晰度会复用浏览器里现有的登录状态。

<a id="usage"></a>
## 🚀 使用方法

### 1. 解析链接

点击工具栏的 🐟 图标打开弹窗：

1. 把视频链接粘贴到顶部输入框；
2. 点击 **解析**（或直接按回车）；
3. 结果卡片会显示来源徽章、标题、作者、时长和清晰度档位。

也可以：

- 点击 **当前页面链接**：读取当前标签页地址并解析；打开抖音、B 站视频页时，弹窗会自动填入并解析；
- 点击 **读剪贴板**：把剪贴板里的链接填进输入框；
- 直接粘贴 `BV1xx411c7mD`、`av170001` 这类裸 ID，扩展也能识别。

### 2. 选择清晰度并下载

每个档位占一行：左边是清晰度，中间是编码 / 码率 / 文件大小，右边是 **下载** 和 **复制**。

- 带「默认」徽章的档位是当前默认清晰度，卡片顶部还有 **一键下载默认 720p** 之类的大按钮；
- 按钮写 **下载（含声音）**：说明画面和声音是分开的，扩展会自动下载并合并；
- 按钮只写 **下载**：说明视频本身就是带声音的整段文件，直接保存即可；
- **复制** 复制的是该档位的直链，方便丢给其他下载工具。

默认清晰度可以在弹窗顶部切换，选择会保存在浏览器本地，下次自动生效：

| 选项 | 行为 |
| --- | --- |
| 最高可用 | 取解析出来的最高档 |
| 1080p / 720p / 480p … | 取不高于该值的最高档；如果所有档位都更低，则取最低档 |

### 3. 下载任务与文件位置

- 任务卡片显示标题、进度百分比、已下载大小 / 总大小，运行中可以 **取消**；
- 完成后文件保存到浏览器的**默认下载目录**（Chrome 默认是 `C:\Users\<你>\Downloads`，Edge 类似），**不创建子文件夹**；
- 文件名取自视频标题，部分直链会附加清晰度；重名时浏览器自动添加 `(1)`、`(2)`，不会覆盖旧文件；
- 后台服务重启后，没跑完的任务会标记为「任务中断」，不会假装还在下载。

> 想换保存位置：打开 `chrome://settings/downloads`，修改「下载位置」即可，扩展会跟着走。

<a id="platforms"></a>
## 🌐 各平台使用说明

### 抖音

支持这些链接：

- `https://www.douyin.com/video/<id>`
- `https://v.douyin.com/<短码>`
- 抖音 App 分享出来的短链

使用方法：

1. 在抖音网页版打开视频，或复制 App 分享链接；
2. 点 🐟 打开弹窗，链接会自动填好，点 **解析**；
3. 在结果卡里选择 720p / 576p / 540p 等档位，点 **下载（含声音）**；
4. 扩展依次下载画面、下载声音，在浏览器里合并，最后只保存**一个** MP4。

几个细节：

- 抖音把画面和声音拆成两个文件。扩展解析时会同时拿到两条轨，点 **下载（含声音）** 就会自动合轨；
- 有的短视频本身就是带声音的整段 MP4，这时按钮只写 **下载**；
- 清晰度按**短边**计算：1080×1920 的竖屏视频显示为 1080p，而不是 1920p；
- 抖音的播放地址只出现在页面自己发出的签名请求里，后台直接请求会被风控拦截（403）。所以解析时扩展会**短暂打开一个不抢焦点的后台标签页**，抓到数据后立刻关闭——它不会跳到前台，你基本看不到；
- 如果一直转圈或提示解析超时，先在浏览器里正常打开这条视频确认能播放（可能需要登录、视频已删除，或弹出了验证码）。

### B 站

支持这些写法：

- `https://www.bilibili.com/video/BV1xx411c7mD`
- 多 P 视频：`https://www.bilibili.com/video/BV1xx411c7mD?p=2`
- 老 av 号：`https://www.bilibili.com/video/av170001`
- 短链：`https://b23.tv/xxxxxx`
- 裸 ID：`BV1xx411c7mD`、`av170001`

使用方法：

1. 粘贴链接并解析，卡片会显示标题、UP 主、时长和清晰度档位；
2. 点档位右侧的 **下载（含声音）**，画面和声音会自动合并。

关于清晰度：

- **未登录**时 B 站只给到 480P，卡片会提示「登录 B 站后重新解析可拿到更高清晰度」；
- 在**同一个浏览器**里登录 B 站后重新解析，就能看到 1080P / 1080P+ 等档位（4K / HDR 取决于账号权限）；
- 解析使用的是浏览器自身的登录状态，扩展不会读取或保存账号信息。

### HLS / DASH / 单文件直链

适用于任何站点，只要你能拿到播放地址。

#### HLS（m3u8）

- 支持多码率 master 播放列表，解析后按清晰度列出每个档位；
- 支持 **AES-128 加密**分片，自动从播放列表获取密钥并解密；
- 支持 fMP4 分片；
- 下载完成后自动把所有分片拼接成一个文件。

#### DASH（mpd）

- 解析后把**视频轨**和**音频轨**分开列出，可分别下载；
- 扩展不会自动合并 mpd 的多轨（mpd 的轨道组合方式太多），请用 ffmpeg 合并：

```bash
ffmpeg -i video.mp4 -i audio.m4a -c copy out.mp4
```

> 受 DRM 版权保护的视频会直接提示无法下载。

#### 单文件直链

支持 `.mp4 / .m4v / .mov / .webm / .flv / .mkv / .ts / .m4a / .mp3 / .aac / .ogv`。
解析时会用 Range 请求探测真实文件大小，下载进度按真实字节显示。

#### 怎么找到直链

1. 在网页里按 **F12** 打开开发者工具；
2. 切到 **Network（网络）**，过滤 `m3u8` 或 `mp4`；
3. 播放视频，找到正在请求的播放地址；
4. 右键选择 **Copy link address**，粘进扩展即可。

### 支持的平台

| 类型 | 平台 / 格式 | 支持情况 |
| --- | --- | --- |
| 专门适配 | **抖音**（视频 / 短链） | ✅ 档位可选，画面 + 声音自动合并 |
| 专门适配 | **B 站**（BV / av / 分 P / b23.tv） | ✅ 登录后可拿高清晰度，画面 + 声音自动合并 |
| 直链 | **HLS** `.m3u8`（含 AES-128） | ✅ 多码率、自动解密、自动拼片 |
| 直链 | **DASH** `.mpd` | ✅ 音视频轨分列，可分别下载 |
| 直链 | **mp4 / webm / flv / mkv / mov / m4a / mp3** 等 | ✅ Range 探测真实大小 |
| 未适配 | YouTube、TikTok、Instagram、快手、小红书、微博等 | ⚠️ 需专门适配，可先用直链方式尝试 |
| 不支持 | Netflix、Disney+、爱奇艺、腾讯视频、优酷等 | ⛔ DRM 加密，无法下载可播放文件 |

<a id="faq"></a>
## ❓ 常见问题

**Q：点解析一直转圈 / 提示解析超时？**  
A：多半是这条视频需要登录、已删除，或站点弹了验证码。先在浏览器里正常打开这条视频确认能播放，再回来解析；仍然失败的话，把链接发到 [Issues](https://github.com/Chenzhouhui/FatFishDownload/issues)。

**Q：下载的视频没有声音？**  
A：抖音 / B 站请点 **下载（含声音）**；如果按钮上写的是 **下载**，说明这条视频本身就是带声音的整段 MP4。HLS 的 `EXT-X-MEDIA` 独立音轨暂不支持自动合并，界面会给出提示。

**Q：解析出来的档位比网页播放器里少？**  
A：B 站按登录态给清晰度（未登录最高 480P）；抖音只列出真正可下载的档位，网页播放器里需要合并 N 条轨的组合不会出现。

**Q：提示「这个链接还识别不了」？**  
A：目前支持抖音、B 站和 HLS / DASH / MP4 等直链。其他站点请用 F12 抓播放直链再粘进来，或打开页面后点 **当前页面链接** 试试。

**Q：任务卡在某个百分比不动？**  
A：可能是网络断了或 CDN 很慢。点 **取消** 后重新下载；如果后台服务重启过，旧任务会显示「任务中断」。

**Q：合并出来的 MP4 有些老播放器不认？**  
A：合并结果是分片 MP4（moof / mdat 结构），Chrome、Edge、VLC、PotPlayer、MPV 都能直接播放。个别老播放器若不认，用 ffmpeg 转封装一次即可：

```bash
ffmpeg -i in.mp4 -c copy out.mp4
```

**Q：为什么打开抖音页面时弹窗自动解析了？**  
A：这是「自动识别当前页面」功能，方便一键下载。不想自动解析时，打开弹窗后手动清空输入框，再粘贴其他链接即可。

**Q：扩展会不会偷偷上传我的数据？**  
A：不会。扩展没有统计、没有上报、没有远程配置，只访问你粘贴的链接和对应的视频 CDN。

<a id="privacy"></a>
## 🔒 隐私与安全

| 项目 | 说明 |
| --- | --- |
| 收集数据 | 无 |
| 上传数据 | 无 |
| 远程代码 | 无，所有脚本都打包在扩展里 |
| 账号信息 | 不读取、不保存；B 站清晰度只复用浏览器自身的 Cookie |
| 下载行为 | 只在你点击下载后访问视频地址，并保存到你本机的下载目录 |

用到的权限及用途：

| 权限 | 用途 |
| --- | --- |
| `downloads` | 把文件保存到浏览器下载目录 |
| `tabs` | 识别当前页面链接、打开临时解析标签页 |
| `scripting` | 在解析页注入抖音抓取脚本 |
| `offscreen` | 在后台完成拉流、解密和音视频合并 |
| `storage` | 记住默认清晰度、保存任务状态 |
| `declarativeNetRequestWithHostAccess` | 给视频请求补充 Referer |
| `<all_urls>` | 解析任意站点的直链并访问对应的视频 CDN |

<a id="structure"></a>
## 📁 项目结构

```text
FatFishDownload/
├── manifest.json        # MV3 清单（storage / downloads / tabs / offscreen / scripting / DNR）
├── background.js        # Service Worker：解析入口、下载任务、抖音抓取、任务持久化
├── linkparse.js         # 纯函数：链接识别 + 抖音 / B 站接口数据解析
├── douyin-hook.js       # MAIN world 注入：只在解析标签页里抓 detail 响应
├── offscreen.html/.js   # 离屏文档：拉流、解密、合并、写文件
├── mux.js               # 分片级 fMP4 合并器（音视频合轨）
├── common.js            # Content-Range / 文件大小解析
├── pref.js              # 默认清晰度：预设、解析、选档
├── popup.html/.css/.js  # 弹窗界面
├── icons/               # 扩展图标
└── docs/                # 界面截图
```

<a id="development"></a>
## 🛠️ 开发调试

项目没有构建步骤，仓库里的文件就是扩展本体。

1. 修改代码后，在 `chrome://extensions` 里点扩展卡片上的 **重新加载** 按钮；
2. **Service Worker 日志**：扩展详情页 → 点击 **Service Worker** 旁的「检查」；
3. **弹窗调试**：右键工具栏上的 🐟 图标 → **审查弹出内容**；
4. **离屏文档调试**：扩展详情页 → **检查视图** → 选择 `offscreen.html`。

核心调用链：

```text
popup.js ──解析链接──▶ background.js ──抓取/解析──▶ offscreen.js
                                              │
                                              ├─ 下载分片 / 解密
                                              ├─ mux.js 合并音视频
                                              └─ downloads API 保存文件
```

`linkparse.js` 和 `pref.js` 都是纯函数模块，方便单独测试和复用。

<a id="maintenance"></a>
## 🔄 更新与卸载

- **更新**：用新版本文件覆盖原目录，然后到 `chrome://extensions` 点该扩展的 **重新加载** 按钮（🔄）；
- **卸载**：`chrome://extensions` → 该扩展 → **移除**；
- 卸载后已下载的文件不受影响，扩展的本地设置（默认清晰度等）会随卸载清除；
- 请尽量保持扩展目录不变。移动目录后扩展 ID 可能变化，本地设置需要重新配置。

<a id="changelog"></a>
## 📝 更新记录

| 版本 | 主要变化 |
| --- | --- |
| **v2.0.3** | 修复 `v.douyin.com` 短链展开写入残缺 `__ac_nonce` Cookie 触发验证码中间页导致解析超时的问题；增强分享口令无协议头提取、`item_list`/camelCase 结构兼容、目标视频 ID 绑定与验证码早退提示。 |
| **v2.0.2** | 支持带文案分享口令与抖音 modal_id 链接；修复 MV3 后台休眠丢状态与 DNR 全局请求污染；优化 B 站 AAC 音轨与非 PCDN 优先选择、fMP4 合轨兼容性及分片进度显示；补充单元测试与 MIT 许可证。 |
| **v2.0.1** | 下载改到浏览器默认下载目录，不再创建 `VideoSniffer/` 子文件夹；重名时浏览器自动添加 `(1)`。 |
| **v2.0.0** | 改版为「链接解析」：去掉网页嗅探；新增抖音、B 站解析与音视频自动合并；弹窗界面重做；直链用 Range 探测真实大小。 |
| **v1.3.0** | 抖音等音视频分离站点：嗅探声音轨并配对，在浏览器内合并；配对键按 URL token 归一，不受 CDN 主机 / 存储桶影响。 |
| **v1.2.0** | 修复 206 分片把 `Content-Length` 当成整个文件大小的问题；拿不到总大小时标「大小未知」，下载前用 Range 校准；进度按字节刷新。 |
| **v1.1.0** | 新增「默认清晰度」下拉框与一键下载默认档。 |
| **v1.0.0** | 首个版本：HLS / DASH / 直链嗅探与下载、AES-128 解密、分辨率选择、任务进度。 |

## 💬 反馈与贡献

- 遇到问题或有新站点需求，欢迎提交 [Issue](https://github.com/Chenzhouhui/FatFishDownload/issues)；
- 提交问题时请附上：扩展版本、浏览器版本、复现链接（如不便公开可只发域名）、操作步骤和相关截图；
- 欢迎 PR 改进解析规则、下载逻辑和界面。

## ⚠️ 免责声明

本项目仅供个人学习、研究和备份自己有权访问的内容使用。请遵守目标网站的服务条款及当地法律法规，勿将本工具用于商业用途或传播侵权内容。所有视频版权归原作者所有。

---

<p align="center">如果这个项目对你有帮助，欢迎点一个 ⭐ Star。</p>
