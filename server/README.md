# server/

小程序**运行时**只用到这个目录里的三样东西：

| 文件 | 用途 |
|---|---|
| `server.js` | Express 主服务（AI 作文批改 / 词典 / TTS 代理） |
| `.env` | 环境变量（DeepSeek key 等，不入库，模板见 `.env.example`） |
| `dict_base.json` | 基础词典缓存 |

部署方式见仓库根目录 `README.md`。`npm start` 即 `node server.js`。

## 其余文件是历史数据导入脚本

下面这些是**当初把 PDF/音频导入成 TS 数据**用的一次性脚本，不是服务的一部分，
`server.js` 也不 require 它们。保留仅供追溯。

### ⚠️ 已失效（指向的文件已被删除）

这三个脚本操作 `miniprogram/data/listening_generated.ts`，而该文件已在
「删除死代码」时移除（它的数据被 `miniprogram/data/listening.ts` 取代，
后者是从权威源 guojiya.cn 重建的）。

| 脚本 | 原本做什么 | 为什么不能用 |
|---|---|---|
| `import_listening.js` | 解析 `pdfs/` 里的 PDF → 生成 `listening_generated.ts` | 目标文件已删；且 PDF 解析正是**102 处错答案**的来源 |
| `apply_timecodes.js` | 把 `audio/timecodes.json` 的时间轴写进数据的 `start`/`end` | 目标文件已删；`start`/`end` 字段后来被**刻意剥离**（音频已下线） |
| `inject_transcript.js` | 把音频原文注入数据 | 目标文件已删；音频功能已下线 |

> **不要把它们改成指向 `listening.ts`。** `listening.ts` 的题目/选项/答案是以
> guojiya.cn 为准逐题核对过的（详见 `听力数据审计.md`），PDF 解析结果与之冲突
> 时以 guojiya 为准。真要补数据，用 `tools/read_rebuild.js` 那套思路另写脚本。

### 其他脚本（同期的一次性工具）

`import.js`、`detect_timecodes.js`、`parse_transcript.js`、`pretranslate.js`、
`batch_translate.js`、`generate_sentences.js`，以及 `fix_*.js`（`fix_all`、`fix_qq`、
`fix_opt3`… 一串临时修补）。它们同样是一次性导入/修补脚本，多数依赖
`audio/` 与 `pdfs/` 下的素材。

## 素材体积（重要）

`server/audio/`（113 个文件）、`server/pdfs/`、以及仓库顶层的 `英语四级/` 目录
存的是**原始 mp3 与 pdf 真题素材**。它们占了仓库跟踪体积的绝大部分：

```
仓库跟踪总计   505 个文件   1873 MB
  其中 mp3     136 个        1496 MB
  其中 pdf      81 个         371 MB
  而 miniprogram/（App 本体） 150 个文件   2.8 MB
```

`.gitignore` 里已经写了 `server/pdfs/` 和 `answer_keys/`，说明**本意就是不跟踪这些素材**，
但它们是在规则加上之前提交的，所以仍在版本控制里。

如果在意 clone 体积，可以（**文件保留在磁盘上，只是不再跟踪**）：

```bash
git rm -r --cached server/audio server/pdfs answer_keys "英语四级"
# 再把 server/audio/ 和 英语四级/ 加进 .gitignore
```

注意这**不会**缩小已有历史（`.git` 仍有 1.6 GB）；要真正瘦身需要
`git filter-repo` 重写历史，那会改变所有 commit SHA，**务必先确认没有其他人在用这个仓库**。
