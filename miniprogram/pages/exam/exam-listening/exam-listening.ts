import listeningData from '../../../data/listening'
import { applyTheme, getDarkMode } from '../../../utils/theme'

interface IListeningQ {
  qi: number
  options: string[]
  /** 该题对应的听力原文；未收录时为空串 */
  transcript: string
  /** 正确答案字母；无答案时为空串 */
  answerKey: string
}

const LETTER_MAP: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 }

Page({
  data: {
    passage: null as any,
    questions: [] as IListeningQ[],
    sel: {} as Record<number, number>,
    revealedMap: {} as Record<number, boolean>,
    _submitted: false,
    showResult: false,
    _correctCount: 0,
    _totalCount: 0,
    _results: {} as Record<number, boolean>,
    _correctIdxs: {} as Record<number, number>,
    _letters: ['A', 'B', 'C', 'D'],
    darkMode: false,
  },

  onLoad(options?: Record<string, string | undefined>) {
    applyTheme(getDarkMode())
    this.setData({ darkMode: getDarkMode() })
    const app = getApp<IAppOption>()
    // 优先用 query 参数：exam.ts 的 goListening 会显式带上套题号。
    // 全局 examSet 只作兜底 —— 它在 submitExam 里被清成 ''，而 `includes('')`
    // 对**每一套**都成立，会静默打开第一套（2019061），在那儿答题就写到错的那一套下面了。
    const setId = String((options && options.setId) || app.globalData.examSet || '')
    if (!setId) { wx.showToast({ title: '没带上套题号', icon: 'none' }); return }
    const passages = listeningData as any[]
    // 按选中的套号在标题里找，不能写死 passages[0]/[1]：
    // 那样不管从哪一套进模拟考，看到的听力都是同一套。
    const passage = passages.find((l: any) => String(l.title || '').includes(setId)) || null
    if (!passage) { wx.showToast({ title: '暂无听力题', icon: 'none' }); return }

    const questions: IListeningQ[] = []
    for (const s of passage.sentences || []) {
      const qm = s.text && s.text.match(/^Q(\d+)\.\s*/)
      if (!qm) continue
      const qi = parseInt(qm[1])
      const parts = s.text.split(/[A-D]\)\s*/).filter(Boolean)
      const options = parts.slice(1).map((p: string) => p.replace(/\s+$/, ''))
      if (options.length === 4) {
        questions.push({
          qi,
          options,
          transcript: (s.transcript && s.transcript.length > 0) ? s.transcript : '',
          answerKey: s.answerKey || '',
        })
      }
    }

    // 答案来源：优先 passage.correctAnswers，再用句子级 answerKey 兜底/覆盖
    const correctIdxs: Record<number, number> = {}
    const ca = passage.correctAnswers || {}
    Object.keys(ca).forEach((k: string) => {
      const idx = LETTER_MAP[ca[k] as string]
      if (idx != null) correctIdxs[Number(k)] = idx
    })
    for (const s of passage.sentences || []) {
      const qm = s.text && s.text.match(/^Q(\d+)\./)
      if (!qm) continue
      const qi = parseInt(qm[1])
      const idx = s.answerKey ? LETTER_MAP[s.answerKey] : undefined
      if (idx != null) correctIdxs[qi] = idx
    }

    // 只保留**有答案**的题：没有答案的题作答后无法判定对错（2015062 的第 16/17/18 题），
    // 留着会让"页面上 25 题"和"分母 22"对不上。这个口径与 utils/stats.ts 的
    // listeningQuestionNos 一致，列表显示的题数、作答的题数、判分的分母必须是同一个数。
    const answerable = questions.filter(q => correctIdxs[q.qi] != null)
    if (!answerable.length) {
      wx.showToast({ title: '本套题目数据缺失，暂无法作答', icon: 'none' })
      return
    }

    const saved = (app.globalData.studyData.listeningAnswers && app.globalData.studyData.listeningAnswers[passage.id]) || {}
    const submitted = !!(saved as any).submitted
    let correctCount = 0
    const results: Record<number, boolean> = {}
    if (submitted) {
      for (const q of answerable) {
        const ci = correctIdxs[q.qi]
        const isCorrect = saved[q.qi] === ci
        results[q.qi] = isCorrect
        if (isCorrect) correctCount++
      }
    }

    this.setData({
      passage,
      questions: answerable,
      sel: saved,
      revealedMap: {},
      _submitted: submitted,
      showResult: false,
      _correctCount: correctCount,
      _totalCount: answerable.length,
      _results: results,
      _correctIdxs: correctIdxs,
    })
  },

  /** 展开/收起某题的听力原文（未收录原文时改为展示答案） */
  toggleReveal(e: any) {
    const qi = Number(e.currentTarget.dataset.qi)
    const revealedMap: Record<number, boolean> = { ...this.data.revealedMap }
    if (revealedMap[qi]) delete revealedMap[qi]
    else revealedMap[qi] = true
    this.setData({ revealedMap })
  },

  select(e: any) {
    if (this.data._submitted) return
    const qi = Number(e.currentTarget.dataset.qi)
    const oi = Number(e.currentTarget.dataset.oi)
    const sel = { ...this.data.sel }
    if (sel[qi] === oi) delete sel[qi]
    else sel[qi] = oi
    this.setData({ sel })
    if (this.data.passage && this.data.passage.id) {
      const app = getApp<IAppOption>()
      if (!app.globalData.studyData.listeningAnswers) app.globalData.studyData.listeningAnswers = {}
      app.globalData.studyData.listeningAnswers[this.data.passage.id] = sel
      wx.setStorageSync('studyData', app.globalData.studyData)
    }
  },

  showResultAgain() { this.setData({ showResult: true }) },
  hideResult() { this.setData({ showResult: false }) },

  goBack() {
    wx.navigateBack()
  },
})
