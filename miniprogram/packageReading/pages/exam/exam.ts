import readingsData from '../../data/readings'
import listeningData from '../../../data/listening'
import writingsData from '../../../data/writings'
import translationsData from '../../../data/translations'
import { scoreWriting, scoreTranslation } from '../../../utils/scorer'
import { applyTheme, getDarkMode } from '../../../utils/theme'
import { listeningAnswerMap, listeningQuestionNos, isAnswerableListening, LETTER_IDX, examSetToSource, readingIdsForSet } from '../../../utils/stats'

interface IExamSet {
  id: string
  label: string
  readingIds: number[]
  listeningId: number | null
  readingCount: number
  listeningCount: number
}

interface IExamData {
  phase: 'list' | 'exam' | 'result'
  examSets: IExamSet[]
  currentSet: IExamSet | null
  _takenSets: Record<string, boolean>
  timerStr: string
  remainingSec: number
  readingDone: number
  readingTotal: number
  listeningDone: number
  listeningTotal: number
  readingScore: number
  readingTotalScore: number
  listeningScore: number
  listeningTotalScore: number
  readingResults: { title: string; score: number; total: number }[]
  listeningResults: { title: string; score: number; total: number }[]
  writingResults: { title: string; score: number; total: number }[]
  translationResults: { title: string; score: number; total: number }[]
  darkMode: boolean
}

interface IExamMethods {
  startExam(e: WechatMiniprogram.TouchEvent): void
  goReading(): void
  goListening(): void
  goWriting(): void
  goTranslation(): void
  setIdQuery(): string
  submitExam(): void
  reviewExam(e: WechatMiniprogram.TouchEvent): void
  clearExam(e: WechatMiniprogram.TouchEvent): void
  goBack(): void
  recalcProgress(): void
  startTimer(): void
  computeTakenSets(sets: IExamSet[]): Record<string, boolean>
}

/**
 * 断点续考用的考试状态。
 *
 * 为什么单独一个 storage 键、不放进 `studyData`：
 *   * 这不是用户数据（是"当前正在考试"的临时状态），不该进 backup.ts 的 schema，
 *     也不该被统计页/导出功能看到；
 *   * `studyData` 有单键 1MB 上限，考试状态没必要去挤它。
 */
const EXAM_STATE_KEY = 'examState'

interface IExamState { setId: string; deadline: number }

function saveExamState(setId: string, deadline: number): void {
  try {
    wx.setStorageSync(EXAM_STATE_KEY, { setId, deadline })
  } catch (err) {
    // 存不下不该影响考试本身，但也不能一声不吭
    console.error('[exam] 保存考试状态失败（不影响本次考试）:', err)
  }
}

function loadExamState(): IExamState | null {
  try {
    const v = wx.getStorageSync(EXAM_STATE_KEY)
    if (!v || typeof v !== 'object') return null
    const s = v as IExamState
    return typeof s.setId === 'string' && typeof s.deadline === 'number' && s.setId ? s : null
  } catch (err) {
    console.error('[exam] 读取考试状态失败:', err)
    return null
  }
}

function clearExamState(): void {
  try {
    wx.removeStorageSync(EXAM_STATE_KEY)
  } catch (err) {
    console.error('[exam] 清除考试状态失败:', err)
  }
}

let timerInterval: any = null

Page<IExamData, IExamMethods>({
  data: {
    phase: 'list',
    examSets: [],
    currentSet: null,
    timerStr: '125:00',
    remainingSec: 7500,
    _takenSets: {},
    readingDone: 0,
    readingTotal: 0,
    listeningDone: 0,
    listeningTotal: 0,
    readingScore: 0,
    readingTotalScore: 0,
    listeningScore: 0,
    listeningTotalScore: 0,
    readingResults: [],
    listeningResults: [],
    writingResults: [],
    translationResults: [],
    darkMode: false,
  },

  onLoad() {
    applyTheme(getDarkMode())
    this.setData({ darkMode: getDarkMode() })
    const sets: IExamSet[] = []
    const lData = listeningData as any[]
    const rData = readingsData as any[]
    // Build exam sets from available listening data
    for (const l of lData) {
      // 音频下线后 audioUrl 已被剥离，不能再拿它当条件。
      // 判据是"这套听力有没有**可作答的题**"（有题目 + 有答案），不是"有没有答案键"：
      // 2015063 有 25 个答案键却 0 道题，用答案键数当判据会把空套题列出来，
      // 点进去是空白页。与 isAnswerableReading 对称。
      if (!isAnswerableListening(l)) continue
      const listeningCount = listeningQuestionNos(l).length
      // Extract year-month-set from title
      const m = l.title.match(/(\d{4})(\d{2})(\d)/)
      if (!m) continue
      const y = m[1], mo = m[2], s = m[3]
      const prefix = `${y}${mo}${s}`
      const label = `${y}年${mo}月 第${s}套`
      // 本套的阅读篇目：规则与"阅读理解"页共用 readingIdsForSet，避免两处漂移
      const rIds = readingIdsForSet(rData, prefix)
      // If no reading match found, still try to include the set (with empty reading)
      const setId = prefix
      if (!sets.find((x: IExamSet) => x.id === setId)) {
        sets.push({
          id: setId, label, readingIds: rIds, listeningId: l.id,
          readingCount: rIds.length, listeningCount,
        })
      }
    }
    // Sort by year descending (newest first)
    sets.sort((a: IExamSet, b: IExamSet) => b.id.localeCompare(a.id))
    this.setData({ examSets: sets, _takenSets: this.computeTakenSets(sets) })

    // ── 断点续考 ──────────────────────────────────────────────────────
    // `examDeadline` / `examSet` 原来只存在 globalData 里，小程序被系统回收后
    // 就没了：再打开只看到套题列表、倒计时重置成 125 分钟，用户以为考试丢了。
    // 答案一直在 storage 里（所以交卷照样能算分），丢的只是"考试进行中"这个状态。
    //
    // 恢复后**不必自己算倒计时** —— onShow 里 `phase === 'exam'` 那段会重算，
    // 并且"已经超时"的情况也由它走 submitExam（时间到了本来就该交卷）。
    const st = loadExamState()
    if (st) {
      const stSet = this.data.examSets.find((s: IExamSet) => s.id === st.setId)
      if (!stSet) {
        // 套题已经不在列表里了（数据变更 / 版本升级），这个状态作废
        clearExamState()
      } else {
        const appR = getApp<IAppOption>()
        appR.globalData.examDeadline = st.deadline
        appR.globalData.examSet = st.setId
        const secLeft = Math.max(0, Math.floor((st.deadline - Date.now()) / 1000))
        this.setData({ phase: 'exam', currentSet: stSet, remainingSec: secLeft, timerStr: fmtTime(secLeft) })
        if (secLeft > 0) wx.showToast({ title: '继续上次的考试', icon: 'none' })
      }
    }
  },

  onShow() {
    this.setData({ darkMode: getDarkMode(), _takenSets: this.computeTakenSets(this.data.examSets) })
    if (this.data.phase === 'exam') {
      this.recalcProgress()
      const app = getApp<IAppOption>()
      const deadline = app.globalData.examDeadline
      if (deadline) {
        const sec = Math.max(0, Math.floor((deadline - Date.now()) / 1000))
        this.setData({ remainingSec: sec, timerStr: fmtTime(sec) })
        if (sec <= 0) { this.submitExam(); return }
        this.startTimer()
      }
    }
  },

  onUnload() {
    if (timerInterval) clearInterval(timerInterval)
  },

  computeTakenSets(sets: IExamSet[]): Record<string, boolean> {
    const sd = getApp<IAppOption>().globalData.studyData
    const la = (sd.listeningAnswers || {}) as Record<number, Record<string, unknown>>
    const result: Record<string, boolean> = {}
    for (const set of sets) {
      // 判据是**听力记录上的 `submitted`**，不是阅读记录上的（M11）。
      //
      // 阅读记录上的 `submitted` 表示"这一篇提交过"，而**普通阅读练习**也会设它
      // （packageReading/pages/reading/reading.ts:611）—— 于是只做过阅读练习，
      // 模拟考列表就显示"已考 ✓"，点进去却是"听力 0/25"。
      // 听力记录上的 `submitted` / `score` / `totalScore` 只有**模拟考交卷**才会写
      // （见 submitExam），练习页只写"题号 → 选项下标"的数字键。
      //
      // 另外原来用 `set.readingIds.some(...)`，而 2015121 / 2020071 的阅读篇目数是 0，
      // `[].some()` 恒为 false —— 这两套**永远**标不上"已考"，考完也拿不到
      // "查看答题"/"清除"。改用听力记录后这两套也正常了（M13）。
      //
      // 兼容：旧版本交卷时写的就是同一个位置，所以以前考过的套仍然显示"已考"。
      // 判据：这条听力记录上**有模拟考记账键**（submitted / score / totalScore 任一）。
      //
      // ⚠️ 必须用"任一"，不能只认 `submitted`。交卷时三个键是一起写的
      // （submitExam 335-337 行），但只要**有一个在**就足以证明"这套考过"。
      // 只认 `submitted` 会让某些记录被判成"未考" → 列表里的「查看答题」和
      // 「清除」两个按钮**直接消失**（用户报的正是这个）。
      // 而且必须和 app.ts 里 quarantineLegacyListeningAnswers 的判据**完全一致**：
      // 那边用"任一存在"决定"这是模拟考记录、留在原地"，这边若用更严的条件，
      // 就会出现"数据留着但按钮没了"的矛盾状态。
      const rec = set.listeningId ? la[set.listeningId] : undefined
      const isExamRec = !!rec &&
        (rec.submitted !== undefined || rec.score !== undefined || rec.totalScore !== undefined)
      result[set.id] = isExamRec
    }
    return result
  },

  startExam(e: WechatMiniprogram.TouchEvent) {
    const setId = e.currentTarget.dataset.setId as string
    const set = this.data.examSets.find(s => s.id === setId)
    if (!set) return
    wx.showModal({
      title: '开始考试',
      content: '125 分钟倒计时，跳转到各题型页作答。交卷后自动评分。',
      success: (res) => {
        if (!res.confirm) return
        const seconds = 7500
        const app = getApp<IAppOption>()
        app.globalData.examDeadline = Date.now() + seconds * 1000
        app.globalData.examSet = setId
        // 落盘：小程序被回收后再打开还能接着考
        saveExamState(setId, app.globalData.examDeadline)
        this.setData({ phase: 'exam', currentSet: set, remainingSec: seconds, timerStr: '125:00' })
        this.recalcProgress()
        this.startTimer()
      },
    })
  },

  startTimer() {
    if (timerInterval) clearInterval(timerInterval)
    timerInterval = setInterval(() => {
      const app = getApp<IAppOption>()
      const sec = Math.max(0, Math.floor((app.globalData.examDeadline - Date.now()) / 1000))
      this.setData({ remainingSec: sec, timerStr: fmtTime(sec) })
      if (sec <= 0) { clearInterval(timerInterval); this.submitExam() }
    }, 1000)
  },

  recalcProgress() {
    if (!this.data.currentSet) return
    const sd = getApp<IAppOption>().globalData.studyData
    const ra = sd.readingAnswers || {}
    const la = sd.listeningAnswers || {}

    let rd = 0, rt = 0
    for (const rid of this.data.currentSet.readingIds) {
      const passage = (readingsData as any[]).find((r: any) => r.id === rid)
      if (!passage) continue
      const ans = ra[rid]
      if (passage.sectionType === 'A') {
        rt += Object.keys(passage.correctAnswers || {}).length
        rd += ans ? Object.keys(ans.blankAnswers || {}).length : 0
      } else if (passage.sectionType === 'B') {
        rt += (passage.questions || []).length
        rd += ans ? Object.keys(ans.matchAnswers || {}).length : 0
      } else if (passage.sectionType === 'C' && passage.questions) {
        for (let qi = 0; qi < passage.questions.length; qi++) {
          if (ans && ans.cAnswers && ans.cAnswers[qi]) rd++
          rt++
        }
      }
    }

    let ld = 0, lt = 0
    if (this.data.currentSet.listeningId) {
      const lid = this.data.currentSet.listeningId
      const lans = la[lid]
      const passage = (listeningData as any[]).find((l: any) => l.id === lid)
      if (passage) {
        const nos = listeningQuestionNos(passage)
        lt = nos.length
        if (lans) {
          for (const qi of nos) {
            if (lans[qi] !== undefined) ld++
          }
        }
      }
    }

    this.setData({ readingDone: rd, readingTotal: rt, listeningDone: ld, listeningTotal: lt })
  },

  /**
   * 子页面要看的套题号，拼成 query 串。
   *
   * 原来靠 `app.globalData.examSet` 传，而 `submitExam` 一开头就把它清成 `''`：
   *   * 结果页点「阅读」→ `readingIdsForSet(rData, '')` → `[]` → "暂无阅读篇目"（死按钮）
   *   * 点「听力」→ `find(title.includes(''))` 对**每一套**都成立 → 静默打开第一套
   *     （2019061），在那儿答题会写到**错误的那一套**下面（污染统计）
   *   * 写作/翻译 → `examSetToSource('')` → `''` → 空白页
   * 而且 `reviewExam` 从不设置它、`goBack` 也不清它 —— 于是"看 2023062 的答题"
   * 会看到 2019061 的篇目。
   *
   * 现在改成**显式用 query 参数传**，全局变量只留作兜底（子页面优先读参数）。
   * 这样 `currentSet` 是谁，子页面就看谁，跟全局状态彻底解耦。
   */
  setIdQuery(): string {
    const id = (this.data.currentSet && this.data.currentSet.id) || ''
    return id ? '?setId=' + id : ''
  },

  goReading() {
    wx.navigateTo({ url: '/packageReading/pages/exam/exam-reading/exam-reading' + this.setIdQuery() })
  },
  goListening() {
    wx.navigateTo({ url: '/pages/exam/exam-listening/exam-listening' + this.setIdQuery() })
  },
  goWriting() {
    wx.navigateTo({ url: '/pages/exam/exam-writing/exam-writing' + this.setIdQuery() })
  },
  goTranslation() {
    wx.navigateTo({ url: '/pages/exam/exam-translation/exam-translation' + this.setIdQuery() })
  },

  submitExam() {
    if (timerInterval) clearInterval(timerInterval)
    const app = getApp<IAppOption>()
    app.globalData.examDeadline = 0
    clearExamState()
    // 清掉全局套题号（考试已结束，不该再有"当前套题"这个概念）。
    // 结果页的四个"点此看答题"按钮**不再依赖它** —— 它们用 setIdQuery() 走 query 参数，
    // 目标是 this.data.currentSet（这里没有清）。原先就是这里清空 + 按钮读全局，
    // 导致交卷后点「听力」会静默打开第一套。详见 setIdQuery 的说明。
    app.globalData.examSet = ''
    const set = this.data.currentSet
    if (!set) return
    const sd = app.globalData.studyData
    const ra = sd.readingAnswers || {}
    const la = sd.listeningAnswers || {}

    const rData = readingsData as any[]
    const lData = listeningData as any[]

    let readingScore = 0, readingTotal = 0
    const readingResults: { title: string; score: number; total: number }[] = []

    for (const rid of set.readingIds) {
      const passage = rData.find((r: any) => r.id === rid)
      if (!passage) continue
      const ans = ra[rid] || {}
      const ca = passage.correctAnswers || {}
      let correct = 0, total = Object.keys(ca).length
      if (passage.sectionType === 'A') {
        const ba = ans.blankAnswers || {}
        Object.keys(ca).forEach(k => { if (ba[k] === ca[k]) correct++ })
      } else if (passage.sectionType === 'B') {
        const ma = ans.matchAnswers || {}
        Object.keys(ca).forEach(k => { if (ma[Number(k)] === ca[k]) correct++ })
      } else if (passage.sectionType === 'C') {
        const ca2 = ans.cAnswers || {}
        const choices = passage.choices || []
        Object.keys(ca).forEach(k => {
          const qi = Number(k)
          const correctLetter = ca[k]
          const ansChoice = (choices[qi] || []).find((ch: string) => ch.startsWith(correctLetter)) || ''
          if (ca2[qi] === ansChoice) correct++
        })
      }
      readingScore += correct
      readingTotal += total
      readingResults.push({ title: passage.title, score: correct, total })
      ;(ans as any).submitted = true
      ;(ans as any).score = correct
      ;(ans as any).totalScore = total
      // 必须写回：没作答过的篇目 ans 是新对象，不写回的话 submitted/score 会丢，
      // computeTakenSets 就认不出"这套已考过"。
      ra[rid] = ans
    }

    let listeningScore = 0, listeningTotal = 0
    const listeningResults: { title: string; score: number; total: number }[] = []

    if (set.listeningId) {
      const passage = lData.find((l: any) => l.id === set.listeningId)
      if (passage) {
        const am = listeningAnswerMap(passage)
        const nos = listeningQuestionNos(passage)
        const lans = la[set.listeningId] || {}
        listeningTotal = nos.length
        for (const qi of nos) {
          if (lans[qi] === LETTER_IDX[am[qi]]) listeningScore++
        }
        if (listeningTotal > 0) {
          listeningResults.push({ title: '听力理解', score: listeningScore, total: listeningTotal })
          ;(lans as any).submitted = true
          ;(lans as any).score = listeningScore
          ;(lans as any).totalScore = listeningTotal
          // 同上：写回，否则未作答过的套题 submitted 保存不下来
          la[set.listeningId] = lans
        }
      }
    }

    // 写作/翻译按**当前套题**取，不能取 Object.keys(...)[0]：
    // 那样做完两套之后会拿错那套的作文去评分。
    const src = examSetToSource(set.id)

    // 满分只在"这一套真的有这道题"时才算数。
    // 原来无条件写死 100，而有些套根本没有写作/翻译数据
    // （写作缺 2019061/2019062/2020071，翻译缺 2019062/2020071/2020091/2021062），
    // 于是总分分母凭空多出 200 —— 2020071 只考听力却显示 "18/225"。
    let writingScore = 0, writingTotal = 0
    const writingResults: { title: string; score: number; total: number }[] = []
    const wa = (sd as any).writingAnswers || {}
    const wData = (writingsData as any[]).find((w: any) => w.source === src) || null
    if (wData) {
      writingTotal = 100
      const wAns = wa[wData.id]
      if (wAns) {
        const ws = scoreWriting(wAns)
        writingScore = ws.score
        writingResults.push({ title: wData.title || '写作', score: writingScore, total: writingTotal })
      }
    }

    // 翻译：本地**评不了分**（没有参考译文，实测 68 篇里 57 篇没有）时，
    // 这一节整节不计入总分 —— 否则用户译得再好，也会因为一个假 0 分丢掉 100 分。
    // "评不了" ≠ "0 分"，详见 utils/scorer.ts 的 ScorerResult.scorable。
    let translationScore = 0, translationTotal = 0
    const translationResults: { title: string; score: number; total: number }[] = []
    const ta = (sd as any).translationAnswers || {}
    const tItem = (translationsData as any[]).find((t: any) => t.source === src) || null
    if (tItem && ta[tItem.id]) {
      const ts = scoreTranslation(ta[tItem.id], { reference: tItem.reference, keywords: tItem.keywords, acceptableAnswers: tItem.acceptableAnswers })
      if (ts.scorable) {
        translationTotal = 100
        translationScore = ts.total
        translationResults.push({ title: tItem.source || '翻译', score: translationScore, total: translationTotal })
      }
    }

    wx.setStorageSync('studyData', sd)
    const taken = { ...this.data._takenSets, [set.id]: true }

    this.setData({
      _takenSets: taken,
      phase: 'result',
      readingScore, readingTotalScore: readingTotal,
      listeningScore, listeningTotalScore: listeningTotal,
      readingResults, listeningResults,
      writingResults,
      writingScore, writingTotalScore: writingTotal,
      translationResults,
      translationScore, translationTotalScore: translationTotal,
    })
  },

  reviewExam(e: WechatMiniprogram.TouchEvent) {
    const setId = e.currentTarget.dataset.setId as string
    const set = this.data.examSets.find(s => s.id === setId)
    if (!set) return
    const sd = getApp<IAppOption>().globalData.studyData
    const ra = sd.readingAnswers || {}
    const la = sd.listeningAnswers || {}
    const rData = readingsData as any[], lData = listeningData as any[]

    let rs = 0, rt = 0
    const rRes: { title: string; score: number; total: number }[] = []
    for (const rid of set.readingIds) {
      const p = rData.find((r: any) => r.id === rid)
      if (!p) continue
      const ans = ra[rid] || {}
      const ca = p.correctAnswers || {}
      let c = 0, t = Object.keys(ca).length
      if (p.sectionType === 'A') {
        const ba = ans.blankAnswers || {}
        Object.keys(ca).forEach(k => { if (ba[k] === ca[k]) c++ })
      } else if (p.sectionType === 'B') {
        const ma = ans.matchAnswers || {}
        Object.keys(ca).forEach(k => { if (ma[Number(k)] === ca[k]) c++ })
      } else if (p.sectionType === 'C') {
        const ca2 = ans.cAnswers || {}
        const choices = p.choices || []
        Object.keys(ca).forEach(k => {
          const qi = Number(k), cl = ca[k]
          if (ca2[qi] === ((choices[qi] || []).find((ch: string) => ch.startsWith(cl)) || '')) c++
        })
      }
      rs += c; rt += t; rRes.push({ title: p.title, score: c, total: t })
    }

    let ls = 0, lt = 0
    const lRes: { title: string; score: number; total: number }[] = []
    if (set.listeningId) {
      const p = lData.find((l: any) => l.id === set.listeningId)
      if (p) {
        const am = listeningAnswerMap(p)
        const nos = listeningQuestionNos(p)
        lt = nos.length
        const lans = la[set.listeningId] || {}
        for (const qi of nos) {
          if (lans[qi] === LETTER_IDX[am[qi]]) ls++
        }
        if (lt > 0) lRes.push({ title: '听力理解', score: ls, total: lt })
      }
    }

    // 同样按当前套题取，且"满分只在这套真有这道题时才算数"，见 submitExam 的说明
    const src2 = examSetToSource(set.id)

    let ws = 0, wt = 0
    const wRes: { title: string; score: number; total: number }[] = []
    const wa = (sd as any).writingAnswers || {}
    const wData2 = (writingsData as any[]).find((w: any) => w.source === src2) || null
    if (wData2) {
      wt = 100
      if (wa[wData2.id]) { ws = scoreWriting(wa[wData2.id]).score; wRes.push({ title: wData2.title || '写作', score: ws, total: wt }) }
    }

    // 翻译：评不了分（没有参考译文）就不计入总分，见 submitExam 的说明
    let ts2 = 0, tt = 0
    const tRes: { title: string; score: number; total: number }[] = []
    const ta = (sd as any).translationAnswers || {}
    const ti = (translationsData as any[]).find((t: any) => t.source === src2) || null
    if (ti && ta[ti.id]) {
      const sc = scoreTranslation(ta[ti.id], { reference: ti.reference, keywords: ti.keywords, acceptableAnswers: ti.acceptableAnswers })
      if (sc.scorable) {
        tt = 100
        ts2 = sc.total
        tRes.push({ title: ti.source || '翻译', score: ts2, total: tt })
      }
    }

    this.setData({
      phase: 'result', currentSet: set,
      readingScore: rs, readingTotalScore: rt, readingResults: rRes,
      listeningScore: ls, listeningTotalScore: lt, listeningResults: lRes,
      writingScore: ws, writingTotalScore: wt, writingResults: wRes,
      translationScore: ts2, translationTotalScore: tt, translationResults: tRes,
    })
  },

  clearExam(e: WechatMiniprogram.TouchEvent) {
    const setId = e.currentTarget.dataset.setId as string
    const set = this.data.examSets.find(s => s.id === setId)
    if (!set) return
    wx.showModal({
      title: '清除记录',
      content: `清除「${set.label}」的模拟考记录（听力作答 + 已考标记 + 本套作文/翻译）。\n\n阅读作答会保留：它和练习模式共用同一份，删掉会把你练习里做过的阅读一起删掉。要改就在答题页逐题改。`,
      success: (res) => {
        if (!res.confirm) return
        const sd = getApp<IAppOption>().globalData.studyData
        const la = sd.listeningAnswers || {}
        // ⚠️ 这里原来还有一行 `for (const rid of set.readingIds) delete ra[rid]`，已删除。
        //
        // `readingAnswers[rid]` 是**练习模式和模拟考共用**的同一份记录：两边都写
        // blankAnswers / matchAnswers / cAnswers / submitted（练习页 reading.ts:611、
        // 模拟考 exam-reading-a/b/c）。所以删掉它 = 把用户在**练习模式**做过的
        // 阅读答案一起删了，而且没有任何提示 —— 属于静默删用户数据。
        //
        // 现在只清模拟考**自己**的记录：
        //   * 听力作答（`listeningAnswers[set.listeningId]`）—— 只有交卷才写，是模拟考独有
        //   * 本套的作文/翻译作答
        // 而"已考"标记就是听力记录上的 `submitted`（见 computeTakenSets），
        // 所以删掉听力记录后，本套会正常回到"未考"，可以重新考。
        if (set.listeningId) delete la[set.listeningId]
        // 只清本套的写作/翻译作答。原先写成整个清空，会连带删掉别的套题的作文和翻译。
        const sdAny = sd as any
        const src = examSetToSource(set.id)
        const w = (writingsData as any[]).find((x: any) => x.source === src)
        const t = (translationsData as any[]).find((x: any) => x.source === src)
        if (w && sdAny.writingAnswers) delete sdAny.writingAnswers[w.id]
        if (t && sdAny.translationAnswers) delete sdAny.translationAnswers[t.id]
        wx.setStorageSync('studyData', sd)
        this.setData({ _takenSets: { ...this.data._takenSets, [setId]: false }, phase: 'list' })
      },
    })
  },

  goBack() {
    if (timerInterval) clearInterval(timerInterval)
    const app = getApp<IAppOption>()
    app.globalData.examDeadline = 0
    clearExamState()
    this.setData({ phase: 'list', currentSet: null, _takenSets: this.computeTakenSets(this.data.examSets) })
  },
})

/**
 * 听力答案有两种形态，必须都认：
 *   - 老数据：顶层 correctAnswers = { 题号: 'A' }
 *   - 重建后的 24 套：答案在 sentences[].answerKey，题号从 text 的 "Q5." 里取
 * 取值顺序与 exam-listening.ts 一致（句子级覆盖顶层），实现放在 utils/stats.ts，
 * 统计页与模拟考共用同一份，避免口径不一致。
 */

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${s < 10 ? '0' : ''}${s}`
}