# 四级备考助手 🎯

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![WeChat MiniProgram](https://img.shields.io/badge/Platform-WeChat_MiniProgram-07C160)](https://developers.weixin.qq.com/miniprogram/dev/)
[![Node.js](https://img.shields.io/badge/Node.js-18+-339933?logo=node.js)](https://nodejs.org)
[![Railway](https://img.shields.io/badge/Deployed_on-Railway-0B0D0E?logo=railway)](https://railway.app)

专为大学生设计的英语四级（CET-4）备考微信小程序。包含 **2015-2025 年历年真题**、**AI 作文批改**、**智能词典**、**听力原文精读**等完整备考功能。

---

## 功能

| 模块 | 说明 |
|------|------|
| 🎧 听力训练 | 30 套真题听力题，原文默认隐藏、点击展开对照 + 关键句高亮 |
| 📖 阅读理解 | 46 套真题阅读共 188 篇（选词填空/段落匹配/仔细阅读），答案与原文均取自权威源 |
| ✍️ 翻译练习 | 70 篇真题翻译，官方参考译文对照 |
| 📝 写作训练 | 67 道真题写作 + 句型急救包（15 个四级核心句型） |
| 📚 词汇学习 | 四级大纲词汇，按词频分类学习 |
| 🧪 真题模拟 | 30 套完整流程（阅读+听力+写作+翻译），计时交卷、自动评分；其中 23 套阅读四篇齐全 |
| 🤖 AI 作文批改 | 接入 DeepSeek，从内容/结构/语言三维度评分 |
| 🔍 智能词典 | FreeDictionary + DeepSeek AI 释义 |
| 🌙 深色模式 | 全页面暗色主题 |
| 📊 学习统计 | 每日打卡、学习记录可视化 |
| ⭐ 收藏夹 | 单词/题目收藏，集中复习 |
| 🔔 学习提醒 | 自定义每日学习提醒 |
| 📖 中英写作助手 | 中文构思 → 逐句翻译 → 组装润色 |

## 截图

<!-- TODO: 替换为真实微信开发者工具截图 -->

| | | |
|:---:|:---:|:---:|
| ![首页](docs/screenshots/home.png) | ![听力](docs/screenshots/listening.png) | ![阅读](docs/screenshots/reading.png) |
| **首页** | **听力训练** | **阅读理解** |
| ![写作](docs/screenshots/writing.png) | ![词汇](docs/screenshots/vocab.png) | ![真题模拟](docs/screenshots/exam.png) |
| **写作训练** | **词汇学习** | **真题模拟** |

## 技术栈

| 层级 | 技术 |
|------|------|
| 客户端 | 微信小程序 · TypeScript · WXSS |
| 服务端 | Node.js · Express |
| AI 服务 | DeepSeek API / Ollama（本地模型）|
| 部署平台 | 阿里云 ECS / Nginx / Let's Encrypt |
| 词典 API | FreeDictionary API · MyMemory Translation API |
| TTS | 有道词典语音（仅词典 / 单词发音用）|

## 项目结构

```
cet4or6-app/
├── miniprogram/              # 微信小程序客户端（TypeScript）
│   ├── app.ts                # 应用入口 + 全局数据
│   ├── app.json              # 页面注册（主包 17 页 + 分包 6 页）
│   ├── app.wxss              # 全局样式
│   ├── pages/                # 主包页面
│   │   ├── index/            # 首页
│   │   ├── listening/        # 听力原文精读（题目 + 按需展开原文）
│   │   ├── writing/          # 写作训练（含 AI 批改）
│   │   ├── translation/      # 翻译练习
│   │   ├── vocab/            # 词汇学习
│   │   ├── exam-listening/   # 模拟考的听力部分
│   │   ├── exam-writing/     # 模拟考的写作部分
│   │   ├── exam-translation/ # 模拟考的翻译部分
│   │   ├── dictionary/       # 词典
│   │   ├── sentences/        # 每日一句
│   │   ├── statistics/       # 学习统计
│   │   ├── favorites/        # 收藏夹
│   │   ├── profile/          # 个人中心
│   │   ├── settings/         # 设置
│   │   ├── reminder/         # 学习提醒
│   │   ├── feedback/         # 反馈
│   │   └── guide/            # 新手引导
│   ├── packageReading/       # 分包：阅读正文 + 阅读页 + 模拟考阅读部分
│   │   ├── data/readings.ts  # 209 条阅读数据（46 套 × A/B/C 三节）
│   │   └── pages/
│   │       ├── reading/      # 阅读理解
│   │       └── exam/         # 模拟考入口 + exam-reading{,-a,-b,-c}
│   ├── data/                 # 主包真题数据（TS/JSON）
│   │   ├── listening.ts      # 30 套听力数据（题目/答案/原文分块）
│   │   ├── readings_index.ts # 阅读答案索引（供 statistics/profile 用）
│   │   ├── vocab_extracted.ts# 预生成词表（供单词本用）
│   │   ├── writings.ts       # 64 道写作题
│   │   ├── translations.ts   # 68 篇翻译题
│   │   ├── sentences.ts      # 每日例句
│   │   ├── sentence_patterns.ts # 15 个句型库
│   │   └── synonyms.ts       # 近义词库
│   ├── utils/                # 工具函数
│   │   ├── api.ts            # 后端 API 封装
│   │   ├── stats.ts          # 统计口径（阅读/听力计分，三个页面共用）
│   │   ├── scorer.ts         # 写作/翻译评分
│   │   ├── checkin.ts        # 打卡与连续天数
│   │   ├── theme.ts          # 深色模式
│   │   ├── error.ts          # 错误上报
│   │   └── util.ts           # 通用小工具
│   └── icons/                # TabBar 图标
├── server/                   # Node.js 服务端
│   ├── server.js             # Express 主服务（AI/词典/TTS）
│   ├── .env.example          # 环境变量模板
│   ├── dict_base.json        # 基础词典缓存
│   ├── dict_cache.json       # AI 词典缓存（自动生成）
│   └── package.json
├── scripts/                  # 数据清洗与部署脚本
├── nixpacks.toml             # Railway 部署配置
├── tsconfig.json             # TypeScript 配置
├── project.config.json       # 微信开发者工具配置
└── package.json              # 根 package（start/build 脚本）
```

## 快速开始

### 客户端（微信小程序）

1. 打开 [微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)
2. 项目目录 → 导入 → 选择 `sutdy_english/` 根目录
3. AppID 使用**测试号**（无需注册）
4. 编译运行

> 注意：开发者工具需设置代理为「不使用系统代理」，并切换基础库至 3.16（trial）以避免已知 bug。

### 服务端（可选 — AI 功能需要）

```bash
cd server
cp .env.example .env
# 编辑 .env，填入 DeepSeek API Key

npm install
npm start
```

服务端默认运行在 `http://localhost:3001`。

### 连接服务端

默认连接线上服务器 `https://zailaiyici.xyz/cet4`。如需切换本地开发：

```js
wx.setStorageSync('api_base', 'http://localhost:3001')
```

## 部署

### 线上服务器

| 项目 | 地址 |
|------|------|
| API 地址 | `https://zailaiyici.xyz/cet4` |
| 健康检查 | [https://zailaiyici.xyz/cet4/health](https://zailaiyici.xyz/cet4/health) |
| 服务器 | 阿里云 ECS (Ubuntu 22.04) |
| SSL | Let's Encrypt（自动续期）|
| 进程管理 | systemd 服务 `cet4`（自动重启）|

### 部署脚本

```bash
# 服务器首次部署
scp -r server/ root@你的服务器:/opt/cet4/
ssh root@你的服务器 "cd /opt/cet4 && npm install && cp .env.example .env"
# 编辑 .env 填入 DEEPSEEK_API_KEY 和 API_ACCESS_TOKEN
# 配置 Nginx 反向代理 + systemd 服务（参考 scripts/ 目录）
```

## AI 配置

AI 功能可选两种后端，配置在 `server/.env`：

| 方案 | 配置 | 说明 |
|------|------|------|
| **DeepSeek API**（推荐） | `DEEPSEEK_API_KEY=sk-xxx` | 远程 API，按量计费（¥ 极其便宜）|
| **Ollama 本地模型** | `OLLAMA_URL=http://localhost:11434` | 完全免费，需要本地 GPU |

优先级：Ollama > DeepSeek。两种都不配置时，应用自动降级为本地规则评分。

## 数据来源

- 真题听力/阅读/翻译/写作数据整理自 **2015–2025 年 CET-4 真题**
- 听力原文（transcript）从历年**答案解析 PDF** 中抽取，脚本见 `tools/extract_listening_pdf.py`
- 词典数据：FreeDictionary API + MyMemory Translation API + AI 补充释义

> ⚠️ 听力模块已下线音频播放，改为**文本精读**：题目 + 答案 + 按需展开的原文。
> 30 套中 23 套已收录原文（571/724 题，78.9%），详见 [数据缺失清单.md](数据缺失清单.md)。

## 项目状态

| 里程碑 | 状态 |
|--------|------|
| 全部 23 页面开发完成（主包 17 + 分包 6） | ✅ |
| AI 作文批改 | ✅ |
| 深色模式全页面覆盖 | ✅ |
| 2015-2025 真题数据入库 | ✅ |
| 阿里云 ECS 线上部署 | ✅ |
| 自定义域名 + HTTPS | ✅ |
| 听力模块改为原文精读（去音频） | ✅ |
| 听力原文补齐（23/30 套，78.9% 题） | ✅ |
| 补入 4 套听力原文（2015122/2018062/2021062/2021122，+100 题） | ✅ |
| 选项缺失的题排除计分 + UI 提示 | ✅ |
| 重建 24 套听力题目（修 149 处错答案 + 补 600 题题干） | ✅ |
| 重建 46 套阅读（209 条，替换 68 条垃圾数据，修 3 个判分 bug） | ✅ |
| 阅读正文/阅读页移入分包（主包 1873 → 1446 KB） | ✅ |
| 模拟考按所选套题取写作/翻译/阅读（原先三处都写死第一条，阅读分因此恒为 0） | ✅ |
| 修复写作/翻译数据损坏（9 条写作题面 + 2019.12 三套翻译乱码 + 看图作文的图片） | ✅ |
| 修复模拟考列表为空（去音频时漏改了 `audioUrl` 判据） | ✅ |
| 统一统计口径（重建的 24 套听力此前在统计里不可见） | ✅ |
| 无法作答的老真题加兜底隐藏 + 提示 | ✅ |
| 6 套 2015 年真题补题干（124 题） | 🚧 待做，guojiya 无此套 |
| 重建 2015063 的题目（现为 0 题） | 🚧 待做 |
| 9 套无权威源的阅读（2015 年等） | 🚧 待做，guojiya 返回 404 |
| 补参考译文 / 范文（翻译缺 36、写作缺 59） | 🚧 翻译已从语料补 21 条；剩下的语料里没有，需外部找 |

> **当前包体积**：主包 **1545 KB / 2048 KB**（余量 503 KB），分包 `packageReading` **1145 KB**。
> 主包上限 2048 KB，分包合计上限 20 MB。测量：`node tools/pkg_measure.js`。

## License

MIT
