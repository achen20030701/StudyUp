# StudyUp

**什么都能学的 AI 学习工作台** —— 融合 [LearnHarness](https://github.com/amosblomqvist/learnharness) 的 AI 教学闭环与 [TypeWords](https://github.com/zyronon/TypeWords) 的打字记忆法。

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)
![Tests](https://img.shields.io/badge/tests-358%20passed-2f6b4f.svg)
[![GitHub stars](https://img.shields.io/github/stars/achen20030701/StudyUp?style=social&label=Star)](https://github.com/achen20030701/StudyUp/stargazers)

**⭐ 如果这个项目对你有用，点个 Star 支持一下** —— 每一颗星都是继续更新的动力。

[⭐ Star](https://github.com/achen20030701/StudyUp/stargazers) · [🐛 报告 Bug](https://github.com/achen20030701/StudyUp/issues/new) · [💬 讨论区](https://github.com/achen20030701/StudyUp/discussions) · [📦 版本发布](https://github.com/achen20030701/StudyUp/releases) · [🔀 路线图](#路线图)

> 学习任何学科（数学 / 英语 / 历史 / 编程…）：AI 测量起点 → 规划 → 逐步教学 → 练习巩固。英语额外提供「打字背单词」模块。
>
> **开源免费，数据全在你自己手里。唯一的花费是你自己的 API 费**（用本地模型则一分钱不花）。

![首页](docs/img/real-home.png)

## 我们做到了什么

不是一个「跟 AI 聊天」的套壳，而是一套完整的**学习系统**：

### 教学闭环（核心）
- **四阶段学习流**：测量起点 → 规划学习路线 → 逐步教学 → 练习巩固，每一步可回看、可追问。
- **预测 - 讲解 - 检验**：每个知识点先让你预测，再讲解，随堂小测**答对才前进**；答错有错因诊断、变式重考。
- **一题一框**：每道题独立作答框，作答排队不丢答案，支持选择 / 填空 / 解答步骤 / 打字四种题型。
- **边讲边画**：AI 自动画示意图、分步图解、对比图（SVG 白板，分步翻页讲解），全部沉淀进图解画廊。
- **围绕你的书教**：导入 TXT / Markdown / PDF / 网页剪藏，AI 按你的资料讲解出题，引用自动回链原文段落。

### 记忆与沉淀
- **打字背单词**：通过强制回忆记住单词**及使用场景**（释义 / 例句 / 搭配），四种递进模式：跟写 → 看义拼词 → 听音拼词 → 默写。
- **FSRS 记忆曲线**：复习按遗忘规律自动排期（[ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)），错词自动进错词本、可一键组卷重练。
- **知识图谱**：AI 自动把所学沉淀为知识点网络，分科目大纲树 + 依赖关系，掌握状态一目了然。
- **笔记与批注**：读书 / 上课时划线存笔记，「我当时的想法」随消息归档，全文搜索（Ctrl+K 命令面板）。

### 工程质量（少见于同类项目）
- TypeScript **strict 0 错误**，**358 个自动化测试**守护行为与性能红线（打字零页面级渲染）。
- 纯 SPA、无后端、无 Electron：构建产物是纯静态文件，任何静态服务器可托管，可 PWA 离线安装。
- 深浅双主题，对比度逐像素核到 WCAG AA；长会话流式批渲染 + 摘要记忆，不卡顿。
- 11 家模型服务商开箱即用（Kimi / MiMo / GLM / 千问 / DeepSeek / OpenAI / Gemini / Claude / SiliconFlow / Ollama / LM Studio，任意 OpenAI 兼容端点）。

## 和市面上的产品有什么不同

| | **StudyUp** | [Anki](https://apps.ankiweb.net/) | [Quizlet](https://quizlet.com/) | [多邻国](https://www.duolingo.com/) | [RemNote](https://www.remnote.com/) | ChatGPT 等通用 AI |
|---|---|---|---|---|---|---|
| 价格 | **¥0 开源，只付自己的 API 费¹** | 桌面/安卓免费，iOS $24.99 买断 | 免费+广告，Plus 约 $9.99/月 | 免费+订阅，Super ¥588/年 | 免费 + Pro / Pro+AI 订阅 | ChatGPT Plus $20/月 |
| AI 教学闭环（测量→规划→教学→练习） | ✅ | ❌ | ❌ | 半（固定课程） | ❌ | ❌（通用聊天） |
| 全学科（数学/历史/编程…） | ✅ | ✅（自制卡） | ✅ | ❌（语言） | ✅ | ✅ |
| 围绕你导入的书/资料来教 | ✅ | ❌ | ❌ | ❌ | 半（笔记+AI） | 需手动贴内容 |
| 记忆曲线排复习 | ✅ FSRS | ✅ FSRS/SM-2 | ✅ | ✅（课程内） | ✅ | ❌ |
| 知识图谱沉淀 | ✅ 分科目 | ❌ | ❌ | ❌ | 半（知识库） | ❌ |
| 边讲边画图解 | ✅ SVG 分步白板 | ❌ | ❌ | ❌ | ❌ | 生成图片不沉淀 |
| 数据归属 | **全本地 IndexedDB，一键导出** | 本地+AnkiWeb | 云端（平台所有） | 云端 | 云端 | 云端 |
| 开源 | ✅ AGPL-3.0 | ✅ | ❌ | ❌ | ❌ | ❌ |
| 注册账号 | **不需要** | 不需要 | 需要 | 需要 | 需要 | 需要 |

¹ 用 DeepSeek / MiMo / GLM 等国产 API，一节课通常**不到 1 毛钱**；用 Ollama / LM Studio 跑本地模型则**完全 ¥0**，断网也能教（资料与数据都在本机）。

**一句话**：别人要么收订阅费、要么只做单一环节（卡片 / 单词 / 笔记）；StudyUp 把「教 - 学 - 测 - 记」整条链路开源给你，数据不出你的电脑。

## 截图

| 教学（一题一框 + 图解） | 知识图谱（分科目大纲树） |
|---|---|
| ![教学](docs/img/real-teach.png) | ![知识图谱](docs/img/real-graph2.png) |

| 图解画廊 | 学完一节课 |
|---|---|
| ![画廊](docs/img/verify-light-gallery.png) | ![结课](docs/img/done-session-en.png) |

## 快速开始

```bash
npm install
npm run dev        # http://localhost:5173
```

首次打开需要配置模型服务（下拉菜单选择服务商，OpenAI 兼容）：

| 服务 | 地址 | 模型名示例 |
|------|------|-----------|
| Kimi（月之暗面） | `https://api.moonshot.cn/v1` | `kimi-k3.1-pro` |
| MiMo（小米） | `https://api.xiaomimimo.com/v1` | `mimo-v2.6-pro` |
| GLM（智谱） | `https://open.bigmodel.cn/api/paas/v4` | `glm-4.7` |
| 通义千问（阿里百炼） | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| Gemini（Google） | `https://generativelanguage.googleapis.com/v1beta/openai/` | `gemini-2.5-flash` |
| Claude（Anthropic） | `https://api.anthropic.com/v1/` | `claude-sonnet-4-5` |
| SiliconFlow（硅基流动） | `https://api.siliconflow.cn/v1` | `Qwen/Qwen3-8B` |
| Ollama（本地） | `http://localhost:11434/v1` | `qwen2.5:7b` |
| LM Studio（本地） | `http://localhost:1234/v1` | 按界面显示填 |

选中后地址与模型名会自动填充（可修改），也支持「自定义」手动填任意 OpenAI 兼容端点。自部署服务 API Key 可留空。配置保存在本机浏览器，不会上传。

## 脚本

```bash
npm run dev        # 开发
npm run build      # 类型检查 + 构建（产物在 dist/）
npm test           # 单元测试（358 个）
npm run typecheck  # 仅类型检查
```

## 部署到网址

`npm run build` 之后，`dist/` 就是纯静态文件，不依赖任何后端，可以放到任意静态托管上：Nginx、Cloudflare Pages、GitHub Pages、内网文件服务器都行。

几点提醒：

- **数据在各访问者自己的浏览器里**：学习数据存 IndexedDB，不落服务器；换浏览器 / 设备 / 清理站点数据前，用设置页的导出备份带走。
- **请用 HTTPS**：麦克风（听音拼词）等浏览器能力只在安全上下文可用。
- **单页应用需要回退到 `index.html`**：直接访问子路由时服务端要回退到 `index.html`，否则刷新 404。GitHub Pages 可把 `index.html` 复制一份命名为 `404.html`。

Nginx 示例：

```nginx
server {
  listen 80;
  server_name studyup.example.com;
  root /var/www/studyup/dist;

  location / {
    try_files $uri $uri/ /index.html;
  }

  # 服务器同步（可选）：给 StudyUp 开一个 WebDAV 目录存数据快照，
  # 设置页填 https://studyup.example.com/dav/studyup/ 即可自动同步。
  location /dav/ {
    alias /var/webdav/studyup/;
    dav_methods PUT DELETE MKCOL COPY MOVE;
    autoindex off;
    # 创建目录需要：sudo mkdir -p /var/webdav/studyup && sudo chown -R www-data:www-data /var/webdav
    auth_basic "StudyUp DAV";
    auth_basic_user_file /etc/nginx/.htpasswd-studyup;  # htpasswd -c 生成
  }
}
```

开启 HTTPS 后（certbot 一行），把 WebDAV 地址填进 StudyUp 的 **设置 → 同步**，数据快照就自动存到你自己的服务器：改动 30 秒内自动上传，换设备打开自动合并恢复。

## 数据与隐私

- 学习数据：IndexedDB（词本、学习记录、知识图谱、设置），全部留在本机。
- 服务器同步（可选）：设置 → 同步，填自己的 WebDAV 目录后自动上传 / 恢复数据快照；同步配置只存本机，快照默认脱敏（API 密钥不上服务器）。
- 备份：设置 → 导出 / 导入 JSON；学习内容可整包导出为「课程包」分享。
- 模型请求：只发给**你自己配置的**模型端点；无任何第三方统计 / 上报 / 账号系统。
- API Key 只存本机浏览器。注意：导入的书籍 / 网页内容会作为上下文发给你配置的模型（提示注入风险请只导入可信内容）。

## 路线图

- [ ] 英文界面 / i18n
- [ ] Playwright E2E 测试
- [ ] 移动端体验打磨
- [ ] Anki 卡组导入
- [x] 多端同步（WebDAV 自动同步，数据存你自己的服务器）

欢迎 Issue 和 PR。

## 致谢

- [LearnHarness](https://github.com/amosblomqvist/learnharness)（AGPL-3.0）—— AI 教学闭环的设计原型。
- [TypeWords](https://github.com/zyronon/TypeWords)（GPL-3.0）—— 打字背单词的交互原型。
- [vibe-learning](https://github.com/Tasihi89/vibe-learning)（MIT）—— 「边讲边画」分步图解的灵感来源。
- [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)（MIT）—— FSRS 记忆曲线算法。
- 所有被集成的开源依赖：React、Vite、Dexie、Tailwind CSS、KaTeX、pdfjs、SheetJS。

## 许可

[AGPL-3.0](LICENSE)。本项目复用了 TypeWords（GPL-3.0）与 LearnHarness（AGPL-3.0）的代码与理念，按 GPL-3.0 §13 组合条款，整体以 AGPL-3.0 发布。
**网络服务条款**：如果你修改本项目并部署为对外服务，AGPL 要求你向使用者提供修改后完整源码。
