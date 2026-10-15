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
 */

export interface IAnswerCount {
  correct: number
  total: number
}

/** 选项字母 → 选项下标。用户答案存的是下标，正确项是字母，比较前要统一。 */
export const LETTER_IDX: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 }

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
 */
export function countReading(index: any[], answers: Record<number, any> | undefined): IAnswerCount {
  let correct = 0, total = 0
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
        if (got && String(got).trim().toLowerCase() === right.trim().toLowerCase()) correct++
      } else if (r.sectionType === 'B') {
        if ((ans.matchAnswers || {})[Number(k)] === ca[k]) correct++
      } else if (r.sectionType === 'C') {
        const got = (ans.cAnswers || {})[Number(k)]
        if (got && String(got).trim().toUpperCase().startsWith(right.trim().toUpperCase())) correct++
      }
    }
  }
  return { correct, total }
}

/**
 * 听力作答统计。用户答案按**题号**存（值是选项下标），不是按 sentences 下标，
 * 所以必须走 `listeningAnswerMap` 拿题号，不能再拿题号去 `sentences[qi]` 里找。
 */
export function countListening(passages: any[], answers: Record<number, any> | undefined): IAnswerCount {
  let correct = 0, total = 0
  for (const key of Object.keys(answers || {})) {
    const id = Number(key)
    const ans = (answers as any)[id]
    const p = (passages || []).find((l: any) => l.id === id)
    if (!p || !ans) continue
    const am = listeningAnswerMap(p)
    for (const k of Object.keys(am)) {
      const qi = Number(k)
      total++
      if (ans[qi] === LETTER_IDX[am[qi]]) correct++
    }
  }
  return { correct, total }
}
