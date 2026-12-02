# 导入管线（PDF → 数据）

## 为什么有这一层

这个项目的数据损坏几乎都出在"PDF → `.ts`"这一段，而且**每次都长得不一样**：

| 事故 | 表现 | 当时的检查为什么没拦住 |
|---|---|---|
| 抽错源文件 | `server/pdfs/2017.06 第{1,2,3}套.pdf` 第 1 页有**两层文本**，抽出来的写作题面里 computer 和 bicycle 交错 | 抽取脚本没报错，抽出来是"一段完整英文" |
| 子集字体 | `2020.07-CET4真题.pdf` 用无 ToUnicode 映射的字体，抽出来是 `!"!"#$#$$!#` | 同上 |
| 纯图片扫描 | 若干 PDF 只有 0–186 个字符 | 抽出来是空字符串，被当成"这套没有" |
| 整文件重写 | `apply_writing_clean.py` 一类脚本"读进来 → 改 → 写回去"，把没让它碰的记录也重新排版 | 脚本"成功"了，diff 里 64 条全变 |
| 范围失控 | `convert_missing_keys.py --force` 把 69 份全转了一遍，覆盖 58 份唯一副本（`LESSONS.md` #65，不可恢复） | 开关本意只是"允许覆盖"，却顺带清空了目标列表 |
| 中间产物丢失 | 190 个一次性脚本堆在 gitignore 的 `tmp/` 里 | 没入库 = 没有副本 |

所以这一段不该再靠"每次现写一个脚本"，而是三个**固定部件** + 一条固定流程。

## 三个部件

### 1. `pdf_inspect.py` —— 抽之前先诊断源文件

```bash
D:\ANACONDA\python.exe tools/import/pdf_inspect.py <文件或目录> [...]
```

输出 `tmp/pdf_inspect.txt`，每个文件给一个结论：

| 结论 | 含义 | 怎么办 |
|---|---|---|
| `OK` | 可用 | 直接抽 |
| `PARTIAL` | 多数页可用，**列出的页有问题** | 要抽的内容若在这些页上，换副本 |
| `DOUBLE` | 双文本层 | 换副本 |
| `GARBLED` | 子集字体无 ToUnicode | 抽出来是乱码，别抽 |
| `IMAGE` | 纯图片扫描 | 需要 OCR，不是抽取 |
| `EMPTY` | 无文本也无图片 | 文件坏了 |

**双文本层怎么判**：两层叠印必然占据同一块版面，所以要求**边界框重叠 > 25%** 且**两行共享 ≥15 字的公共子串**（同一内容渲染两遍才会这样，且换行不同也能命中）。

只用"按行查重"会漏：`2017.06第1套` 的两层写作 Directions 在 y=171 和 y=179，
换行位置不同（`...specifications/features,` vs `...features,condition`），
**没有任何一行完全重复**，dup 比率是 0.00。

只用"几何重叠对数"也会误判：`2017.06第1套` 只有 2 对，而若干干净文件也有 2–3 对偶发重叠。
两个条件同时要求后，`server/pdfs` 69 个文件的判别是 **58 OK / 6 DOUBLE / 4 PARTIAL / 1 GARBLED**，
**0 个存疑**，且判出的双文本层文件恰好就是实际需要返工的那批。

### 2. `apply_patch.js` + `lib_tsdata.js` —— 安全写回

```bash
node tools/import/apply_patch.js tmp/patch.json            # dry-run（默认）
node tools/import/apply_patch.js tmp/patch.json --write    # 落盘
```

补丁格式：

```json
{
  "file": "miniprogram/data/writings.ts",
  "key": "id",
  "updates": [
    { "id": 1779350000001, "set": { "reference": "..." }, "unset": ["image"] }
  ]
}
```

**关键：这些数据文件不是同一种格式，不能"读进来 JSON.stringify 再写回"。**

| 文件 | 格式 |
|---|---|
| `data/listening.ts` | 生成式：`const x = <JSON.stringify(arr,null,2)>`，CRLF |
| `packageReading/data/readings.ts` | 生成式，LF |
| `data/writings.ts` | **手工排版**（末条 `}` 顶格） |
| `data/translations.ts` | **手写风格**：`{ id: 1, chinese: '…' }`，无引号键名 + **混合引号**（`chinese` 单引号、`reference` 双引号） |

所以 `lib_tsdata.js` 用 **TypeScript AST 定位要改的那个字段的文本范围，只替换这一段**，
其余部分（排版、引号风格、行尾、记录顺序）逐字节保留。写入前还会：

- 主键必须唯一且能找到（重复/找不到 → 拒绝）
- 条数不变、顺序不变
- **没在补丁里的记录逐字段完全相同**
- 命中的记录**只能**改补丁点名的字段
- 行尾数量前后一致
- 改完的文本必须能正常加载

任何一条不成立就**拒绝写入**，不是警告。

自测：`node tools/import/selftest_apply_patch.js`（54 项，含 6 种非法输入必须被拒绝）

### 3. 验证脚本（`tools/verify_*.js`）

写完必须跑。见 `.opencode.md` 的固定流程。**验证脚本要加载页面的真实逻辑**，
不是断言 JSON 字段——这个项目已经栽过多次"字段齐全但数据是坏的"。

## 固定流程

```bash
# 0) 先诊断源，不要先抽
D:\ANACONDA\python.exe tools/import/pdf_inspect.py <源目录>
#    结论不是 OK 的，先解决（换副本 / 换页 / 走 OCR）

# 1) 抽取到 tmp/（不要直接写 miniprogram/）
#    抽完先人工看一遍题面的"形状"，不要只看有没有值

# 2) 生成补丁 JSON，先 dry-run
node tools/import/apply_patch.js tmp/patch.json

# 3) 落盘
node tools/import/apply_patch.js tmp/patch.json --write

# 4) 回归
npx tsc --noEmit -p tsconfig.json
node tools/wxml_scan.js
node tools/verify_prompt_shape.js
node tools/verify_reading.js && node tools/verify_exam.js && node tools/verify_exam_writing.js
node tools/doc_numbers_audit.js
```

## 已实测的源文件质量（2026-10）

不要按目录名判断源文件好坏，**按文件实测**：

| 目录 | 文件数 | OK | DOUBLE | PARTIAL | GARBLED | IMAGE |
|---|---|---|---|---|---|---|
| `server/pdfs/` | 69 | 58 | 6 | 4 | 1 | 0 |
| `英语四级/03.2017-2023年` + `02.2013年-2016年` | 113 | 75 | 10 | 7 | 3 | 18 |

也就是说：**`英语四级/…/真题PDF/` 并不都是干净的**（2017.12、2018.06、2018.12 等 10 个是双文本层），
而 `server/pdfs/` 也不是全坏。**只有 `pdf_inspect.py` 的结论算数。**

已确认双文本层、**不要**用来抽文本的真题：

- `server/pdfs/`：`2015年06月第1套`、`2017.06 第1/2/3套`、`2018年12月第1/2/3套`、`2019.12 第1/2/3套`
- `英语四级/…/真题PDF/`：`2017年12月第1/2/3套`、`2018年06月第1/2/3套` 等

反面教训：`2017.06` 的写作题面损坏**就是**从 `server/pdfs` 那三份双文本层文件抽出来的
（第1页同时有 computer 和 bicycle 两段 Directions）。而后来修复时改用
`英语四级/03.2017-2023年/2017年06月四级/真题PDF/` 的三份（实测 OK），才得到正确结果。

---

## 原料语料（`tools/import/corpus/`）

**这不是从 PDF 抽出来的，是从网站下载的成品文本** —— 文件名里带「可复制可搜索」
就是下载源的标记。所以它**不可再生**：源站改版/下架就没了。

| 目录 | 份数 | 大小 | 是什么 |
|---|---|---|---|
| `corpus/exam/` | 94 | 2.4 MB | 历年**真题卷**全文（题干 + 选项的来源） |
| `corpus/key/` | 512 | 16.9 MB | 历年**解析**全文（答案、听力原文、参考译文、范文的来源） |

**为什么必须入库**：这批文件原本躺在 gitignore 的 `tmp/` 里，
而 `LESSONS.md` #65 记的那次"不可恢复的丢失"（`convert_missing_keys.py --force`
覆盖 58 份唯一副本）**覆盖的正是它们**。后来靠重新下载 + 重抽才补回来。
放在 `tmp/` 里等于**把同一件事再赌一次**。

> 512 份解析里有很多同名变体（同一套题抽过多次）。**没有去重** ——
> 去重要判断"哪一份更完整"，判断错了就是又一次数据损失。原样保留最安全。

## 各题型的数据形状契约

功能代码不认识 PDF，只认识下面这些形状。**形状按题型固定，与年份无关**，
所以加新套题时不需要改功能代码 —— 但必须让数据长成这个形状。

### 听力（`data/listening.ts`）

| 字段 | 形状 | 谁在用 |
|---|---|---|
| `materials[]` | `{ name, questions: number[], highlights: { [题号]: string }, text }` | 听力页按 `questions` 分页 |
| `highlights` | 题号 → 该题答案所在的**原文句子** | 「查看原文」时高亮 |
| `sentences[].answerKey` | 重建过的 24 套用这个 | 判分 |
| 顶层 `correctAnswers` | 6 套老的用这个 | 判分 |

### 阅读（`packageReading/data/readings.ts`）

| 题型 | `correctAnswers` 键 | 值 | `passage` 要求 |
|---|---|---|---|
| **A 选词填空** | 空号 `"26".."35"` | 那个**单词** | 必须含裸的两位数空号（页面用 `/\b(\d{2})\b/` 切分） |
| **B 段落匹配** | 0 基的陈述序号 `"0".."9"` | 段落**字母** | 所有带字母段落拼接，每段以 `X）` 开头 |
| **C 仔细阅读** | 0 基的题序号 `"0".."4"` | 选项**字母** | `choices` 是 `[["A) …","B) …",…], …]` |

* `sectionType` 只能是 `A` / `B` / `C`。
* `id` **必须沿用已有值** —— `reading_annotations.ts` 按 id 索引，学习进度也按 id 存。

### 阅读标注（`packageReading/pages/reading/reading_annotations.ts`）

| 字段 | 形状 | 含义 |
|---|---|---|
| `qLocate` | `"P4"` | 跳到**页面自己的**第 4 组（页面按 2 句一组分段，**不是**原文档的第 4 段） |

> 这一条踩过坑：`qLocate` 一度被当成"原文档段落号"，于是怀疑跳转是错的
> （`LESSONS.md` #82）。实测 `P<n>` 与页面分组一一对应，**跳转本来就是对的**。

## 已固化的工具

| 工具 | 语言 | 作用 | 安全性 |
|---|---|---|---|
| `pdf_inspect.py` | Python | 抽之前诊断源 PDF（OK/DOUBLE/GARBLED/IMAGE/PARTIAL） | 只读 |
| `apply_patch.js` + `lib_tsdata.js` | Node | 用 TS 语法树**只改点名的字段**，其余逐字节保留 | 任何校验不成立就**拒绝写入** |
| `selftest_apply_patch.js` | Node | 上面那个的自测（54 项，含 6 种非法输入必须被拒） | 只读 |
| `extract_readings.js` | Node | 从语料重建/补齐 `readings.ts` | **默认干跑**，必须加 `--write` 才落盘 |
| `extract_translations.js` | Node | 从语料抽参考译文（只写报告，不碰数据） | 只写 `tmp/` 报告 |
| `rebuild_readings.js` | Node | 从 guojiya 抓阅读原文重建（**需要网络**） | 默认干跑，`--write` 落盘 |
| `extract_listening_transcripts.py` | Python | 从解析 PDF 抽听力原文 + 高亮 | 只写 `tmp/` 报告 |

> `extract_listening_transcripts.py` 里有一个**写死的 4 套清单**（`TARGETS`）——
> 它本来就是为那 4 套写的一次性脚本，保留是因为里面记着**两条抽取策略**
> （标题驱动 / 标记驱动）和**英文过滤规则**（必须限定 ASCII：2021062/2021122 的
> 中文解析被 OCR 成了高棉文、老挝文和私用区码点，用 CJK 判断**排除不掉**）。
> 要抽别的套，改 `TARGETS` 即可。
## OCR 原文（`tools/import/corpus/ocr/`）

语料里有一批**空占位文件** —— 13 份是 0–40 字节（7 份 0 字节、6 份 40 字节），
另有 5 份 100–400 字节。文件名齐、内容空，看上去"有这一套"，实际抽不出任何东西。

这个目录是那批空洞的部分补救：**从 PDF 渲染成图、再跑 Windows OCR 得到的全文**。

| 文件 | 大小 | 对应套题 | 补的是什么 |
|---|---|---|---|
| `ocr_202312_1.md` | 74 KB | 2023.12 第1套 | **真正新增**：语料版只有 40 B |
| `201506_1_key.md` | 73 KB | 2015.06 第1套解析 | 语料版 75 KB，基本重复 |
| `extracted_2019061_key.md` | 58 KB | 2019.06 第1套解析 | 语料版 62 KB，基本重复 |
| `201506_1.md` | 25 KB | 2015.06 第1套真题卷 | 真题卷原文 |
| `extracted_2019061.md` | 24 KB | 2019.06 第1套真题卷 | 真题卷原文 |

**为什么必须入库**：这些是"PDF → 渲染成页图 → OCR"的产物，重做一遍要花
渲染 + OCR 的时间，而它们的来源（`tmp/ocr_pages*` 里那些 8–11 MB 的页图）
是可再生的、已经清掉了。**留下文字，丢掉图。**

`ocr_202312_1.md` 里有 `· 参考范文&点评 ·`、`·范文译文·`、`·亮点词汇·`，
也就是说这一套的写作范文和范文译文都拿到了。

### 用之前必须知道：英文准确率只有 ~90–93%

系统性错认：大写 `I` / 小写 `l`、字母 `O` / 数字 `0` / `()`、全角中文标点
漏进英文句子。中文部分质量高。

所以**不要把 OCR 出来的英文直接写进数据文件**，要么人工过一遍，
要么先做后校正（可对照 `corpus/key/` 里的同名套题）。

### 复现方法

```bash
# 1) PDF 渲染成页图（600 dpi 够用；只渲染需要的页）
#    产物放 tmp/ocr_pages/，用完即删 —— 别入库，一套就几十 MB
# 2) 扫描 / OCR（脚本见 ocr_scan.ps1，必须用 Windows PowerShell 5.1）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/import/ocr_scan.ps1 `
    -ImgDir tmp/ocr_pages -Out tmp/ocr_out.txt
```