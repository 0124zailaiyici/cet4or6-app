# 项目教训

## TypeScript

1. **接口定义必须跟实际数据一致**：`IListeningData` 缺 `liteMode`/`tinyOptions`，`IListeningMethods` 缺 `resetPlayback`，但 WXML 和 TS 已经在用了一编译就报错。加功能前先更新接口定义。

2. **声明的变量/字段必须被使用**：`_advanceGuard` 字段、`audioUrl` 局部变量声明了没读 → `tsc --noEmit` 报 TS6133（`noUnusedLocals`）。删除或加下划线前缀。

3. **可选参数不能直接传给强类型函数**：`IListeningPage.sentenceStart?` 是 `number | undefined`，但 `audio.playFrom()` 强要求 `number`。用 `!` 断言（前提是前面已有 null guard）。

## WXML 模板

4. **不要在 WXML 表达式里调方法**：`.includes()`、`.indexOf()`、`?.`、`??`、`Math.min()`、`Math.max()` 全不支持。必须预计算为布尔数组/映射表，然后直接引用数据字段（`flags[pi]`、`map[key]`）。

   > ⚠️ 这条已经写过一次，2026-10 重写听力页时**又踩了一遍**：写了 `{{revealed.includes(pi) ? 'open' : ''}}`。
   > 表现是**点击完全没反应**——表达式失效导致 class 加不上、按钮文字也不变，而事件绑定本身是正确的，
   > 极易误判成"事件没触发"。改用 `revealedMap[pi]` 后正常。
   > 同一轮还发现 `listening.wxml` 里 `completedPassages.includes(item.id)` 也是这个问题，
   > 意味着「NEW / 🔥热门」徽章一直在**无条件显示**，已完成的套数也照显示——静默失效很难察觉。
   >
   > **结论：动 WXML 之前先读本文件。**

5. **WXML 没有 HTML 标签**：`<h1>`、`<p>`、`<div>` 等会导致 500 编译错误。只能用微信原生组件：`<view>`、`<text>`、`<image>`、`<scroll-view>`、`<swiper>`、`<rich-text>`。

6. **动态事件名不支持**：`catchtap="{{condition ? 'fn1' : 'fn2'}}"` 会报错。改为始终绑定一个函数名，函数内部用 `if` 判断。

7. **`catchtap` vs `bindtap`**：`catchtap` 阻止事件冒泡（子元素点击不触发父级），`bindtap` 不阻止。需要阻止冒泡的场景用 `catchtap`。

## 微信开发者工具 / 基础库

8. **DevTools 更新会覆写 `project.private.config.json`**：升级到 2.01.2510260 后自动加了 `libVersion: "3.15.2"`。如果本地网络连不上微信 CDN，基础库下载失败导致 `WAServiceMainContext.js` 内部崩溃（`TypeError: i is not a function` / `Error: timeout`）。

   **修复**：删 private config 的 libVersion，project.config.json 的 libVersion 设为 `"trial"`（用本地缓存的库，不下载）。

9. **基础库 3.15.1 / 3.15.2 有已知 bug**：微信社区确认这两个版本会在 WAServiceMainContext 里报 `TypeError/Error: timeout`，降级到 3.15.0 或升级到 3.16+ 解决。如果 CDN 被屏蔽，用 `"trial"` 让 DevTools 自行选择可用版本。

10. **`wx.request` 必须传 `fail` 回调**：新 DevTools 对未处理的请求失败更敏感。不传 fail 回调可能触发内部错误。

11. **`project.private.config.json` 的代理设置会被重置**：DevTools 更新后，代理设置可能从"不使用系统代理"变回默认值，导致网络请求超时。每次更新后检查 设置 → 代理。

## 音频播放（⚠️ 已废弃 — 2026-10 听力模块下线音频，以下仅供回溯）

12. **`InnerAudioContext` 设置顺序**：必须先设 `src` 再设 `playbackRate`，否则部分版本会静音。

13. **Railway 冷启动超时**：Railway 免费实例空闲后进入休眠，首次请求需要 30+ 秒。解决：app 启动时发一次 `/health` 预唤醒；音频播放失败后 2s 自动重试。

    > 遗留问题：`app.ts` 启动时仍会请求 `/health`。域名不通时会报
    > `net::ERR_CONNECTION_REFUSED`（不影响听力页，但 AI 批改/词典会不可用）。
    > 排查顺序：ECS 是否存活 → 开发者工具「设置 → 代理」是否被重置成系统代理。

## 设计模式

14. **WXML 的 `wx:for` 必须配 `wx:key`**：不配 `wx:key` 时 DevTools 报 warning。如果遍历的是对象数组，在构建时给每个对象加唯一 `_key` 字段，然后用 `wx:key="_key"`。

15. **`IStudyData` 等持久化数据结构必须向后兼容**：storage 里的旧数据可能缺字段（如 `hardSentences`、`readingAnswers`），初始化时 `{...defaults, ...stored, missingField: stored.missingField || []}`。

16. **说明书类文档要先读源码再写**：凭猜测写的 UI 描述跟实际差距很大，每个模块的 WXML 都 100-270 行，事件函数 10-33 个。必须逐文件分析后再落笔。

## 项目管理

17. **README 比代码更影响第一印象**：GitHub 首页空着 = 没项目。功能列表、技术栈、截图、快速启动、部署地址这五块缺一不可。README 写完项目看起来就专业了。

18. **静态截图不如可运行 demo**：README 里的 `TODO: 截图` 占位没有说服力。花一小时做一个浏览器直接打开的 HTML demo（手机框 + Tab 导航 + 真实数据），面试时直接发链接，比截 6 张图有效得多。

19. **部署到公网的服务必须加鉴权**：Railway URL 是公开的，爬虫或扫端口工具几分钟就能找到。任何调用第三方付费 API 的接口（DeepSeek、TTS、翻译）都必须有 token 校验。`API_ACCESS_TOKEN` 是最低成本的防护——本地开发不设 token 跳过校验，上线后必须设。

20. **`/debug` 等调试路由上线前必须删掉**：暴露服务器路径、文件列表、内部路径是安全风险。开发时方便，上线前必须剔除或加鉴权。

21. **产品定位决定技术投入**：这个项目最缺的不是功能，是"可见性"。花时间做 AI 作文批改增强，不如花时间写 README 和做 Web demo——面试官根本不会去装微信开发者工具。技术债务可以慢慢还，但第一印象只有一次。

## 服务端部署

22. **`API_BASE` 散落在多份文件里，改一个不够**：`api.ts` 改了，但 `listening.ts`、`index.ts`、`exam-listening.ts`、`app.ts` 各自有自己的 `const API_BASE = ...`。部署地址变更时，必须全局搜索 `railway.app` 确保全部替换。更好的做法：所有页面从 `utils/api.ts` 导入统一地址。

23. **InnerAudioContext 无法携带 Authorization 头**：小程序音频播放走系统原生组件，不能加自定义 HTTP header。音频路由（`/audio/full/`、`/audio/segment/`、`/audio/from/`）若在鉴美白名单里，会返回 401 导致无声。解决方案：音频路由不纳入 PROTECTED_PATHS，仅保护 AI/翻译等付费 API。

24. **DeepSeek 有时返回 markdown 包裹的 JSON**：`correct_writing`、`correct_translation`、`correct_paragraph` 等端点收到 `\`\`\`json\n{...}\n\`\`\`` 格式的响应，直接 `JSON.parse` 会抛 SyntaxError。必须先用正则 `/```(?:json)?\s*([\s\S]*?)```/` 剥离代码块再解析。

## 逻辑与数据（2026-10 新增）

25. **短路守卫写反会把"防御"变成"崩溃源"**：`profile.ts` 里写的是
    `if (!p && p.correctAnswers) continue`，本意是"找不到或没答案就跳过"，但用 `&&` 时
    只要 `p` 找到了条件就为假 → 继续往下走 → `Object.keys(p.correctAnswers)` 在
    `correctAnswers` 为 `undefined` 时抛 `Cannot convert undefined or null to object`。

    **同一个 bug 有两种崩法**：`p` 存在但缺字段 → `Object.keys(undefined)`；
    `p` 不存在 → `Cannot read properties of undefined`。两种情况都该用 `||`。

    **教训**：守卫条件要按"任一不满足就退出"写（`||`），不要按"两个都出问题才退出"写（`&&`）。
    同类逻辑在 `statistics.ts` 里写对了 `||`，两处写法不一致本身就是信号。

26. **数据抽取优先选"共享结构"而不是"逐条冗余"**：听力原文一段材料被 5-10 道题共用。
    若按旧约定写进每题（`sentences[].transcript`），2 套就要 +112 KB，30 套约 +1.6 MB，
    直接突破 2MB 主包上限。改为 `materials` 分块存一份后降到 **约 14.5 KB/套**
    （2026-10 补 15 套实测 +218 KB）。

27. **外部素材的格式不统一是常态，别按一个样本写解析器**：解析 Markdown 里听力原文的边界，
    有的靠 `## News Report One` 标题，有的靠**行内**的 `Questions 1 and 2 are based on the
    news report...`；题号锚点有的用 `[n]`，有的用 `(n)`、`(n-m)`。
    只按第一种搜会得出"只有 5 个文件有原文"的错误结论——**补全格式支持后实际是 20 套**。
    **先跑覆盖率统计、并抽查失败样本，再动手写解析**（失败样本里藏着第二种格式）。

28. **抽取器要输出报告而不是直接写数据**：先出 `报告 → 人工抽查 → 再注入`。
    抽查高亮句是否命中答案出处（如 Q6 选项 About 33 / About 94，高亮句含
    "94 percent ... 35 patients"）能快速判断抽取质量。

29. **下线一个功能后，一定要回头清理它留下的数据字段**：听力音频下线后，
    `listening.ts` 里 `audioUrl`/`start`/`end`/`fullText` 四个字段**再也没有任何代码读取**，
    但仍占 **160 KB**（占该文件 38%）。其中 `fullText` 一个字段就 131 KB，内容全是
    `sentences[].text` 的拼接。

    **为什么会积累**：这些字段是"以防万一"留下的，类型声明还在（`ISentence.start: number`），
    所以 `tsc` 不报错，看起来一切正常——**类型声明会掩盖死字段**。

    **怎么找**：不要只搜字段名（类型声明本身就会命中）。要确认"有没有被**读**"。
    正确做法是逐处检查命中点，区分 `x.field` 读取与 `field: T` 声明。

    **怎么安全删**：数据文件若是 `JSON.stringify(arr, null, 2)` 生成，先做**往返测试**
    （load → 序列化 → 与原文件字节比对）。一致才可重新序列化写入；
    写完再逐套校验句子数/答案/materials 等是否不变。本次剥离 160 KB，全部指标不变。

30. **包体积要用真实编译测量，不要靠估算**：直接 `tsc --outDir tmp/compiled` 编译一遍，
    再把 `.wxml`/`.wxss`/`.json`/图片求和，才是可信数字。
    另外注意 `ignoreUploadUnusedFiles: true` 意味着**未被引用的文件不计入上传包**——
    清理仓库里的陈旧产物能改善整洁度，但不能拿它当包体积优化的成绩。

31. **"抽样几个文件"得出的覆盖率结论不可信**：只按一种格式解析，得出"58 个解析文件里只有
    5 个有听力原文"；把格式支持补全后，实际是 **20 套**可抽。教训：
    **先跑覆盖率统计并抽查失败样本，再下结论**。失败样本里往往藏着第二种格式。

32. **外部素材的结构差异要当成常态**：同一批解析文件里，材料边界有的靠 `## News Report One`
    标题，有的靠**行内**的 `Questions 1 and 2 are based on the news report...`（每套正好 8 个）；
    题号锚点有的用 `[n]`，有的用 `(n)`、`(n-m)`。解析器必须两种都认。

33. **质量门禁不能写成同义反复**：给听力原文加"高亮可寻率"门禁时，检查的是
    "高亮能否在**它来源的**材料里找到"——高亮本来就是从那块文本抠的，必然 100% 通过，
    门禁完全失效，错位数据照样入库。
    **正确做法**：检查**归属关系**——材料名推出的标准题号区间，必须与锚点实际所属材料一致。
    改对后立刻拦下了 2018061（该文件把题干混进原文，材料边界整体偏移）。
    **教训：写完门禁要问自己"什么情况下它会失败"，答不上来就是同义反复。**

34. **数据文件的换行风格要跟仓库约定一致**：`core.autocrlf=true` 时仓库存 LF、检出到工作区是 CRLF。
    脚本用 `JSON.stringify` 重新序列化会产出 LF，直接写入会让 diff 变成整个文件。
    做法：**先归一化成 LF，最后统一套用目标换行**；并做往返字节比对，一致才允许写入。
    （第一次实现时把 suffix 里已有的 `\r\n` 又转了一次，产出 `\r\r\n`，被往返测试当场抓住。）

35. **替换已有数据前先看它是不是"历史遗留的脏版本"**：2015062 的原文是早期试点用老抽取器写的，
    里面混了 170 字中文解析。补全抽取器后应回头**重跑并替换**，而不是只处理新数据。

36. **别用 PowerShell 批量改写含中文的文件**：`Get-Content -Raw` 在本机按 GBK 解码 UTF-8，
    `Set-Content -Encoding utf8` 再写回，中文就永久损坏了。一次 `-replace` 批量改写
    弄坏了 9 个脚本；随后写的"逆回编码"修复脚本又误判、动了一批原本正常的文件。
    **规则：改文件用 edit/write 工具，不要用 shell 的读写重定向。**
    另外 `tmp/` 被 gitignore，没有备份 —— 一次性脚本也要么别乱动，要么先复制一份。

37. **临时脚本的输出用纯 ASCII，或写文件后用 read 工具看**：中文经 PowerShell 管道会变乱码，
    让人误以为程序出错。踩了几次之后改成"脚本只输出英文，结果写进 .txt 再用 read 读"。

38. **动手修之前先验证"这真的是 bug 吗"**：看到 53 道题只有 2 个选项、其中 18 道字母是
    `[AABB]`，我判断是"去重逻辑按字母去重丢了选项"，改了去重方式 —— 结果**弄坏了 56 道原本正常的题**。
    实际去重后那 18 道真的只有 A、B 两个选项，原逻辑是对的。
    差点"修"一个不存在的 bug，靠 before/after 逐题对比脚本才发现。
    **改动解析逻辑必须做逐条 diff，不能只看总数。**

39. **修 bug 时防止"按下葫芦浮起瓢"**：修选项归一化时，剥掉尾部数字让
    `"In 1955." / "In 1961."` 全变成 `"in"`，四个选项互相误判为重复。
    正确做法是**只剥等于本题题号的尾部数字**。**归一化越激进，误合并的风险越高。**

40. **计分分母要排除"用户不可能答对"的题**：27 道题的正确答案是 C/D 而选项只有 A/B，
    却被计入正确率分母，凭空拉低成绩。这类题必须**排除计分 + 明确提示**，
    否则用户会以为是自己的问题。

41. **给一类 bug 写自动守卫**：`{{revealed.includes(pi)}}`、`{{gameWord.source.split('/')[0]}}`、
    `{{item.word[0].toUpperCase()}}` —— WXML 不支持方法调用，已经犯了三次。
    写了 `tmp/wxml_scan.js` 扫描全部 wxml 的 `{{ }}`，检出 0 命中才算过。
    **同一个坑踩到第二次，就该写检查脚本而不是靠记性。**
