/**
 * 学习统计的公共口径。
 *
 * 为什么要有这个文件：统计逻辑原先在 statistics.ts 和 profile.ts 里各写了一份，
 * exam.ts 里还有第三份，三份都只认顶层 `correctAnswers`、阅读只认 C 节。结果是
 *   - 重建后的 24 套听力（答案在 sentences[].answerKey）被整段跳过，统计里看不见
 *   - 选词填空 / 段落匹配做了也不算分
 * 而且旧代码把**题号当成 sentences 下标**去找题干（两者本来就差一位）。
 *
 * 现在统一到这里，三个页面共用。
 *
 * `total` 与 `answered` 的区别（重要，别混用）：
 *   - `total`   = 用户**碰过的套题**里的题目总数（含没作答的）。适合当"覆盖率"的分母。
 *   - `answered`= 用户**真正作答**的题数。凡是对用户显示"做对/做错/正确率/完成多少题"，
 *                 都必须用 `answered` 当分母。
 *
 * 踩过的坑：`statistics` 原先拿 `total` 当"总做题数"，于是只答了 1 题的 25 题听力会显示
 * "总做题数 25 / 答对 1 / **答错 24**" —— 那 24 题用户根本没答。同页的"完成 100 题"成就
 * 用的却是"真正作答"的口径，于是**同一个页面里两个数字互相矛盾**，
 * 而 profile 页的"100 题"又用了第三种算法。三处现在共用本文件的 `answered`。
 */

export interface IAnswerCount {
  /** 答对的题数 */
  correct: number
  /** **真正作答**的题数（跳过空白/未选的题） */
  answered: number
  /** 碰过的套题里的题目总数（含未作答） */
  total: number
}

/** 选项字母 → 选项下标。用户答案存的是下标，正确项是字母，比较前要统一。 */
export const LETTER_IDX: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 }

/** 这个作答值算"答过了"吗？未作答在三种存储里分别是：键不存在 / `''` / `undefined`。 */
function isAnswered(v: unknown): boolean {
  if (v === undefined || v === null) return false
  return String(v).trim() !== ''
}

/**
 * 模拟考套题号（如 `2023062`）→ 写作/翻译数据的 `source` 标签（`CET-4 2023.06 第2套`）。
 *
 * 为什么需要它：写作页原先写死 `writings[0]`、翻译页写死"第一个 source 含『真题』的"，
 * 两者都会返回同一条 2015 年的老练习数据——**不管从哪一套进模拟考，看到的题目都一样**，
 * 而且和当前套题毫无关系。套题号到 source 标签的换算只留这一处，别再各写各的。
 */
export function examSetToSource(setId: string): string {
  const m = /^(\d{4})(\d{2})(\d)$/.exec(String(setId || ''))
  return m ? `CET-4 ${m[1]}.${m[2]} 第${m[3]}套` : ''
}

/**
 * 从阅读数据里挑出某套题（如 `2023062`）的阅读篇目 id。
 *
 * 必须由模拟考首页和"阅读理解"页共用：原先 exam-reading.ts 写死成
 * `rData.slice(0, 4)`（只对 2019062 特判），于是不管选哪一套，阅读页都打开同一批
 * 前 4 篇文章，而 submitExam 只按**该套**的 readingIds 评分 —— 用户答的题和评分的题
 * 不是同一批，阅读分直接算成 0。两处各写一份规则迟早会再漂移，所以只留这一处。
 */
export function readingIdsForSet(readings: any[], setId: string): number[] {
  const key = String(setId || '')
  if (!key) return []
  return (readings || [])
    .filter((r: any) => r && r.title && String(r.title).includes(key) && isAnswerableReading(r))
    .map((r: any) => r.id)
}

/**
 * 听力答案有两种形态，必须都认：
 *   - 老数据：顶层 `correctAnswers = { 题号: 'A' }`（2015 年那 6 套）
 *   - 重建后的 24 套：答案在 `sentences[].answerKey`，题号从 text 的 `"Q5."` 里取
 * 句子级覆盖顶层，与 exam-listening.ts 的取值顺序一致。
 *
 * 注意 `audioUrl` 已随音频下线被剥离，**任何拿它当条件的代码都会把套题全滤掉**。
 *
 * @returns `{ 题号: 选项字母 }`
 */
export function listeningAnswerMap(l: any): Record<number, string> {
  const out: Record<number, string> = {}
  const ca = (l && l.correctAnswers) || {}
  for (const k of Object.keys(ca)) out[Number(k)] = ca[k]
  for (const s of ((l && l.sentences) || [])) {
    const m = /^Q(\d+)\./.exec(String(s.text || ''))
    if (!m) continue
    if (s.answerKey) out[Number(m[1])] = s.answerKey
  }
  return out
}

/**
 * 这套听力**真正能作答**的题号：既要**有题目**（sentences 里的 `"Qn."`），
 * 也要**有答案**（走 `listeningAnswerMap`，两种答案形态都算）。
 *
 * 为什么不能直接用答案键数当分母——老数据里存在"有答案没题目"的键：
 *   - `2015063` 整套 **0 道题却有 25 个答案键**（占位条目）
 *   - `2015061` 多出一个第 25 题答案，而它只有 24 道题
 * 用答案键数当分母，用户把能答的全答对也拿不到满分。
 *
 * 反过来也不能用题目数当分母：`2015062` 的第 16/17/18 题没有答案，
 * 拿它当分母会让这 3 题永远算错。所以取**两者都有**。
 */
export function listeningQuestionNos(l: any): number[] {
  const am = listeningAnswerMap(l)
  const nos: number[] = []
  for (const s of ((l && l.sentences) || [])) {
    const m = /^Q(\d+)\./.exec(String(s.text || ''))
    if (!m) continue
    const n = Number(m[1])
    if (am[n] === undefined) continue
    nos.push(n)
  }
  return nos
}

/**
 * 有没有可作答的听力题。0 题的套题（如 `2015063`）不能进模拟考列表，
 * 否则列表显示"听力 25 题"、点进去却是空白页。
 * 与 `isAnswerableReading` 对称：列表、模拟考、统计必须用同一判据。
 */
export function isAnswerableListening(l: any): boolean {
  return listeningQuestionNos(l).length > 0
}

/**
 * 只有答案键完整的阅读篇目才可作答。少部分老真题（2015 年等）没有权威答案源，
 * 留在列表里只会让用户点进去看到"暂无题目可答"，或做了全对却判 0 分。
 *
 * 阅读列表、模拟考、统计三处必须用同一判据，否则会出现
 * "列表里看不到、模拟考里却算进套题"这种自相矛盾。
 */
export function isAnswerableReading(r: any): boolean {
  const n = Object.keys((r && r.correctAnswers) || {}).length
  if (!r) return false
  if (r.sectionType === 'A') return n === 10 && /(2[6-9]|3[0-5])/.test(String(r.passage || ''))
  if (r.sectionType === 'B') return n === 10 && (r.questions || []).length === 10
  if (r.sectionType === 'C') return n === 5 && (r.questions || []).length === 5 && (r.choices || []).length === 5
  return false
}

/**
 * 阅读作答统计。`index` 用主包的 `readings_index`（含 id/title/sectionType/correctAnswers）即可，
 * C 节的选项文本不需要完整 choices —— 判断用户所选文本是否以正确字母开头就行。
 *
 * 三节的作答存储形状不同，不能混用：
 *   - A：`blankAnswers[空号字符串] = 单词`
 *   - B：`matchAnswers[陈述下标] = 段落字母`
 *   - C：`cAnswers[题号] = 整条选项文本`
 *
 * 三节也各有"未作答"的表示法，统一走 `isAnswered` 判定，只有答过的才计入 `answered`。
 */
export function countReading(index: any[], answers: Record<number, any> | undefined): IAnswerCount {
  let correct = 0, answered = 0, total = 0
  for (const key of Object.keys(answers || {})) {
    const id = Number(key)
    const ans = (answers as any)[id]
    const r = (index || []).find((x: any) => x.id === id)
    if (!r || !ans) continue
    const ca = r.correctAnswers || {}
    for (const k of Object.keys(ca)) {
      total++
      const right = String(ca[k])
      if (r.sectionType === 'A') {
        const got = (ans.blankAnswers || {})[k]
        if (!isAnswered(got)) continue
        answered++
        if (String(got).trim().toLowerCase() === right.trim().toLowerCase()) correct++
      } else if (r.sectionType === 'B') {
        const got = (ans.matchAnswers || {})[Number(k)]
        if (!isAnswered(got)) continue
        answered++
        if (got === ca[k]) correct++
      } else if (r.sectionType === 'C') {
        const got = (ans.cAnswers || {})[Number(k)]
        if (!isAnswered(got)) continue
        answered++
        if (String(got).trim().toUpperCase().startsWith(right.trim().toUpperCase())) correct++
      }
    }
  }
  return { correct, answered, total }
}

/**
 * 听力作答统计。用户答案按**题号**存（值是选项下标），不是按 sentences 下标，
 * 所以必须走 `listeningQuestionNos` 拿"有题有答案"的题号，
 * 不能再拿题号去 `sentences[qi]` 里找，也不能拿答案键数当分母。
 *
 * 注意选项 A 的下标是 **0**，所以判断"答过了"不能用真假值，必须用 `isAnswered`。
 */
export function countListening(passages: any[], answers: Record<number, any> | undefined): IAnswerCount {
  let correct = 0, answered = 0, total = 0
  for (const key of Object.keys(answers || {})) {
    const id = Number(key)
    const ans = (answers as any)[id]
    const p = (passages || []).find((l: any) => l.id === id)
    if (!p || !ans) continue
    const am = listeningAnswerMap(p)
    for (const qi of listeningQuestionNos(p)) {
      total++
      if (!isAnswered(ans[qi])) continue
      answered++
      if (ans[qi] === LETTER_IDX[am[qi]]) correct++
    }
  }
  return { correct, answered, total }
}
