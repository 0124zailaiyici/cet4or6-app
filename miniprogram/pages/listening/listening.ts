import listeningData from '../../data/listening'
import { doCheckIn } from '../../utils/checkin'
import { applyTheme, getDarkMode } from '../../utils/theme'

interface ISentence {
  text: string
  /** 题干。新建的 12 套数据有；老数据没有，此时题干退化为 "Qn." */
  stem?: string
  transcript?: string
  highlights?: string[]
  answerKey?: string
}

interface IListeningMaterial {
  name: string
  text: string
  questions: number[]
  highlights?: Record<string, string>
}

interface IListeningItem {
  id: number
  title: string
  sentences: ISentence[]
  correctAnswers?: Record<string, string>
  /**
   * 听力材料原文，按 News Report / Conversation / Passage 分块。
   * 一段原文被该段多个小题共用，故单独存一份，避免在 sentences 里重复。
   */
  materials?: IListeningMaterial[]
  /** 由 onLoad 计算：本套题目数 */
  qCount?: number
  /** 由 onLoad 计算：本套是否收录了原文 */
  hasTranscript?: boolean
}

/**
 * 选项文本归一化，仅用于「是否同一个选项」的判重，不影响展示。
 *
 * 源数据里同一选项常有多种写法，必须都能归到一起：
 *   "It is stable.."  /  "It is stable."     -> 尾部多余句点
 *   ")It is durable."                        -> 前导游离括号
 *   "Pick up trash.5."                       -> 尾部游离的本题题号
 * 但**不能**剥掉数字本身，否则 "In 1955." / "In 1961." 会全部变成 "in" 而互相误判为重复。
 */
function normalizeOpt(t: string, qNum: number): string {
  let s = t.toLowerCase().replace(/\s+/g, ' ')
  const stray = new RegExp('\\s*' + qNum + '\\.\\s*$')
  if (stray.test(s)) {
    const cut = s.replace(stray, '').trim()
    if (cut) s = cut
  }
  return s.replace(/^[^a-z0-9]+/, '').replace(/[^a-z0-9]+$/, '').trim()
}

interface ITranscriptSegment {
  t: string
  h: boolean
}

interface IListeningPage {
  type: 'dir' | 'q'
  section: string
  /**
   * 这一页对应第几题（Directions 页没有）。
   *
   * 存答案必须用**题号**，不能用页索引。同一张 `studyData.listeningAnswers[套号]`：
   *   * 模拟考按题号读（`exam.ts` 的 `lans[qi]`）
   *   * 统计页也按题号读（`utils/stats.ts` 的 `countListening`）
   * 而练习页原来按**页索引**写 —— 实测 29 套里 26 套整体偏移 1
   * （练习页第 0 页 = Q1，因为练习页把 Directions 也当一页，模拟考不把它算进去）。
   * 后果有两个，都不报错：
   *   * 练习答案在模拟考里**落到别的题上**；
   *   * 练习答案在统计页里算出的正确率是错的（拿第 N 页的答案去比第 N 题）。
   * 所以键空间统一到题号，三方读的才是同一张表。
   */
  qNum?: number
  stem?: string
  opts?: string[]
  /** 选项不足 4 个（源数据缺失），UI 需提示「本题选项缺失」 */
  optsIncomplete?: boolean
  /** 正确答案字母不在现有选项范围内 => 本题无法答对，UI 需提示 */
  unanswerable?: boolean
  hasTranscript?: boolean
  transcriptSegments?: ITranscriptSegment[]
  answerKey?: string
}

interface IQuestionResult {
  pi: number
  qNum: number
  stem: string
  userLetter: string
  userText: string
  correctLetter: string
  correctText: string
  isCorrect: boolean
  isAnswered: boolean
  /** 正确答案不在现有选项里 => 本题无法答对，不计入正确率 */
  unanswerable?: boolean
  hasAnswerKey: boolean
}

interface IListeningData {
  mode: 'list' | 'detail' | 'summary'
  passages: IListeningItem[]
  currentPassage: IListeningItem | null
  completedPassages: number[]
  /** 套数 id → 是否已完成（WXML 不支持 includes，用映射） */
  completedMap: Record<number, boolean>
  /** 页索引 → 是否已展开原文/答案（WXML 不支持 includes，用映射） */
  revealedMap: Record<number, boolean>
  pages: IListeningPage[]
  currentPage: number
  selectedAnswers: Record<number, number>
  pageTouchX: number
  optionLetters: string[]
  dataWarning: string
  examMode: boolean
  currentSectionLabel: string
  markedPages: number[]
  markedFlags: boolean[]
  isCurrentMarked: boolean
  summaryTotal: number
  summaryAnswered: number
  summaryMarked: number
  summaryResults: IQuestionResult[]
  summaryCorrectCount: number
  /** 因源数据缺陷（答案不在现有选项里）被排除计分的题数 */
  summaryExcluded: number
  darkMode: boolean
}

interface IListeningMethods {
  enterDetail(e: WechatMiniprogram.TouchEvent): void
  backToList(): void
  toggleReveal(e: WechatMiniprogram.TouchEvent): void
  onPageTouchStart(e: WechatMiniprogram.TouchEvent): void
  onPageTouchEnd(e: WechatMiniprogram.TouchEvent): void
  onOptionTap(e: WechatMiniprogram.TouchEvent): void
  prevPage(): void
  nextPage(): void
  markForReview(): void
  viewSummary(): void
  retryPages(): void
  markCompleted(): void
}

const LABELS: Record<string, string> = {
  sectionA: 'Section A  News Reports',
  sectionB: 'Section B  Conversations',
  sectionC: 'Section C  Passages',
}

function sectionLabel(q: number): string {
  if (q >= 1 && q <= 7) return LABELS.sectionA
  if (q >= 8 && q <= 15) return LABELS.sectionB
  if (q >= 16 && q <= 25) return LABELS.sectionC
  return ''
}

function buildTranscriptSegments(text: string, highlights: string[]): ITranscriptSegment[] {
  if (!highlights || highlights.length === 0) return [{ t: text, h: false }]
  let remaining = text
  const segs: ITranscriptSegment[] = []
  for (const hl of highlights) {
    if (!hl) continue
    let idx = remaining.indexOf(hl)
    if (idx >= 0) {
      if (idx > 0) segs.push({ t: remaining.slice(0, idx), h: false })
      segs.push({ t: hl, h: true })
      remaining = remaining.slice(idx + hl.length)
      continue
    }
    const words = hl.split(/\s+/).filter((w: string) => w.length > 2)
    if (words.length < 2) { segs.push({ t: remaining, h: false }); break }
    const fw = words[0]
    const lw = words[words.length - 1]
    const si = remaining.indexOf(fw)
    if (si < 0) { segs.push({ t: remaining, h: false }); break }
    const ei = remaining.lastIndexOf(lw)
    if (ei <= si) { segs.push({ t: remaining, h: false }); break }
    const end = ei + lw.length
    if (si > 0) segs.push({ t: remaining.slice(0, si), h: false })
    segs.push({ t: remaining.slice(si, end), h: true })
    remaining = remaining.slice(end)
  }
  if (remaining.length > 0) segs.push({ t: remaining, h: false })
  return segs
}

/**
 * 把一套听力材料拆成「Directions + 逐题」的页序列。
 * 答案优先取句子上的 answerKey，缺失时回退到 passage.correctAnswers，
 * 这样只有 correctAnswers 的老数据也能核对答案。
 */
/**
 * 页索引 → 题号。Directions 页没有题号，不进映射。
 * 存/取答案都经过它，保证 storage 里永远是"题号 → 选项下标"。
 */
function pageToQMap(pages: IListeningPage[]): Record<number, number> {
  const m: Record<number, number> = {}
  pages.forEach((p, pi) => {
    if (p.type === 'q' && typeof p.qNum === 'number' && isFinite(p.qNum)) m[pi] = p.qNum
  })
  return m
}

/** storage 里的记录（题号 → 选项下标）→ 页面状态（页索引 → 选项下标） */
function byQNumToByPage(pages: IListeningPage[], saved: Record<number, number>): Record<number, number> {
  const out: Record<number, number> = {}
  const m = pageToQMap(pages)
  for (const k of Object.keys(m)) {
    const pi = Number(k)
    const v = saved[m[pi]]
    if (v !== undefined) out[pi] = v
  }
  return out
}

/** 页面状态（页索引 → 选项下标）→ storage 记录（题号 → 选项下标） */
function byPageToByQNum(pages: IListeningPage[], sa: Record<number, number>): Record<number, number> {
  const out: Record<number, number> = {}
  const m = pageToQMap(pages)
  for (const k of Object.keys(sa)) {
    const pi = Number(k)
    const q = m[pi]
    if (q !== undefined) out[q] = sa[pi]
  }
  return out
}

function buildPages(passage: IListeningItem): IListeningPage[] {
  const pages: IListeningPage[] = []
  const lines = passage.sentences.map(s => s.text.trim()).filter(Boolean)

  const dirs: string[] = []
  let currentQ: { section: string; stem: string; qNum: number; opts: Array<{ l: string; t: string; norm: string }> } | null = null
  let hasContent = false
  let skipTillQ1 = false

  // 题干存在句子的 stem 字段上。老数据没有这个字段，题干就保持 "Qn."。
  const stemByQ = new Map<number, string>()
  for (const s of passage.sentences) {
    if (!s.stem) continue
    const m = (s.text || '').match(/^(?:Q)?(\d+)\./)
    if (m) stemByQ.set(parseInt(m[1]), s.stem)
  }

  function pushDir() {
    if (dirs.length > 0) {
      const txt = dirs.join(' ').replace(/\s+/g, ' ').trim()
      if (txt.length > 5) pages.push({ type: 'dir', section: 'Directions', stem: txt })
      dirs.length = 0
    }
  }

  function finalizeQ() {
    if (!currentQ) return
    pushDir()
    // 源数据里常有**相邻题的选项串入**（如 "A)..B)..C)..D)..C)..D).."），
    // 归一化去重后仍可能超过 4 个。此时按字母取首次出现，
    // 恢复成该题自己的四个选项（后面串入的 C/D 属于别的题）。
    if (currentQ.opts.length > 4) {
      const seen = new Set<string>()
      currentQ.opts = currentQ.opts.filter(o => {
        if (seen.has(o.l)) return false
        seen.add(o.l)
        return true
      })
    }
    currentQ.opts.sort((a, b) => a.l.localeCompare(b.l))
    // 四选项齐全时按位置重排字母。源数据里字母常标错（如 "A)X A)Y C)Z D)W"），
    // 而 sort 是稳定的，位置顺序即真实顺序，重排后 A/B/C/D 才对得上。
    // 不足 4 个时保留原始字母，让缺失的字母（B 或 C）在 UI 上看得见。
    if (currentQ.opts.length === 4) {
      currentQ.opts.forEach((o, i) => { o.l = String.fromCharCode(65 + i) })
    }
    const qNum = parseInt((currentQ.stem || '').replace(/^Q/i, ''))
    const sentIdx = passage.sentences.findIndex(s => {
      const m = s.text.match(/^(?:Q)?(\d+)\./)
      return m && parseInt(m[1]) === qNum
    })
    const sent = sentIdx >= 0 ? passage.sentences[sentIdx] : null
    // 原文优先取 materials（一套材料被多题共用），回退到句子级 transcript
    const mat = (passage.materials || []).find(m => m.questions.indexOf(qNum) >= 0)
    const matText = mat && mat.text ? mat.text : ''
    const sentText = sent && sent.transcript ? sent.transcript : ''
    const transcriptText = matText || sentText
    const hasTranscript = transcriptText.length > 0
    const matHl = mat && mat.highlights ? mat.highlights[String(qNum)] : ''
    const hlList = matHl ? [matHl] : ((sent && sent.highlights) || [])
    const answerKey = (sent && sent.answerKey) || (passage.correctAnswers || {})[String(qNum)] || ''
    const optCount = currentQ.opts.length
    const keyUpper = (answerKey || '').trim().toUpperCase()
    // 正确答案字母落在缺失的选项上 => 无论怎么选都答不对，UI 要明确提示
    const unanswerable = /^[A-D]$/.test(keyUpper) && keyUpper.charCodeAt(0) - 65 >= optCount
    pages.push({
      type: 'q',
      qNum,
      section: currentQ.section,
      stem: currentQ.stem,
      opts: currentQ.opts.map(o => o.t),
      optsIncomplete: optCount < 4,
      unanswerable,
      hasTranscript,
      transcriptSegments: hasTranscript ? buildTranscriptSegments(transcriptText, hlList) : [],
      answerKey,
    })
    currentQ = null
  }

  function addOpts(text: string) {
    if (!currentQ) return
    const parts = text.split(/(?=[A-D]\))/).filter(Boolean)
    for (const p of parts) {
      const m = p.match(/^([A-D])\)\s*(.*)/)
      if (!m) continue
      const t = m[2].trim()
      if (!t) continue
      // 按**归一化文本**去重，不能按字母去重：
      // 字母重复的笔误题（A)X A)Y C)Z D)W）按字母去重会白白丢掉 Y。
      const norm = normalizeOpt(t, currentQ.qNum)
      if (!norm) continue
      if (currentQ.opts.some(o => o.norm === norm)) continue
      currentQ.opts.push({ l: m[1], t, norm })
    }
  }

  for (const line of lines) {
    if (/^\d{4}年\d+月/.test(line.trim()) && /第\d+页/.test(line)) continue

    if (/Part\s+(?:III|Three)\b/i.test(line) || /Reading\s+Comprehension\b/i.test(line)) {
      skipTillQ1 = true
      continue
    }

    const qMatch = line.match(/^(?:Q)?(\d+)\.\s*(.*)/)
    if (qMatch) {
      const qNum = parseInt(qMatch[1])
      if (skipTillQ1) {
        if (qNum === 1) skipTillQ1 = false
        else continue
      }
      finalizeQ()
      const rest = qMatch[2].trim()
      const stemText = stemByQ.get(qNum) || ''
      currentQ = { section: sectionLabel(qNum), stem: stemText ? `Q${qNum}. ${stemText}` : `Q${qNum}.`, qNum, opts: [] }
      hasContent = true
      addOpts(rest)
      continue
    }

    if (skipTillQ1) continue

    if (/^[A-D]\)/.test(line) && currentQ) {
      addOpts(line)
      continue
    }

    if (!hasContent) dirs.push(line)
    else if (line.length > 5) dirs.push(line)
  }

  finalizeQ()

  for (const p of pages) {
    if (p.type !== 'q' || !p.opts) continue
    p.opts = p.opts.filter(o => o.length > 0)
  }

  if (pages.every(p => p.type === 'dir')) return []
  pages.forEach((p, i) => { (p as any)._key = 'p_' + i })
  return pages
}

// ===== Page =====
Page<IListeningData, IListeningMethods>({
  data: {
    mode: 'list',
    passages: [],
    currentPassage: null,
    completedPassages: [],
    completedMap: {},
    revealedMap: {},
    pages: [],
    currentPage: 0,
    selectedAnswers: {},
    pageTouchX: 0,
    optionLetters: ['A', 'B', 'C', 'D'],
    dataWarning: '',
    examMode: false,
    currentSectionLabel: '',
    markedPages: [],
    markedFlags: [],
    isCurrentMarked: false,
    summaryTotal: 0,
    summaryAnswered: 0,
    summaryMarked: 0,
    summaryResults: [],
    summaryCorrectCount: 0,
    summaryExcluded: 0,
    darkMode: false,
  },

  onLoad(options: { passageId?: string; examMode?: string }) {
    if (options && options.examMode === '1') this.setData({ examMode: true })
    const app = getApp<IAppOption>()
    const studyData = app.globalData.studyData
    // 预计算每套的题数与原文收录情况，供列表页展示
    const passages = (listeningData as IListeningItem[]).map(p => {
      const pages = buildPages(p)
      return {
        ...p,
        qCount: pages.filter(x => x.type === 'q').length,
        hasTranscript: pages.some(x => x.type === 'q' && x.hasTranscript),
      }
    })
    const completedMap: Record<number, boolean> = {}
    for (const id of studyData.completedListens || []) completedMap[id] = true
    this.setData({
      passages,
      darkMode: app.globalData.darkMode,
      completedPassages: studyData.completedListens,
      completedMap,
    })
    if (options.passageId) {
      const passage = passages.find(p => p.id === Number(options.passageId))
      if (passage) {
        this.enterDetail({ currentTarget: { dataset: { id: passage.id } } } as unknown as WechatMiniprogram.TouchEvent)
      }
    }
  },

  onShow() {
    applyTheme(getDarkMode())
    const app = getApp<IAppOption>()
    this.setData({ darkMode: app.globalData.darkMode })
  },

  enterDetail(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id)
    const passage = this.data.passages.find(p => p.id === id)
    if (!passage) return

    const app = getApp<IAppOption>()
    const saved = (app.globalData.studyData.listeningAnswers &&
      app.globalData.studyData.listeningAnswers[passage.id]) || {}
    const pages = buildPages(passage)

    const qPages = pages.filter(p => p.type === 'q')
    if (qPages.length === 0) {
      wx.showToast({ title: '本套题目数据缺失，暂无法作答', icon: 'none' })
      return
    }

    const warns: string[] = []
    for (const p of pages) {
      if (p.type !== 'q') continue
      const n = (p.opts && p.opts.length) || 0
      if (n < 4) warns.push(`${p.stem}缺${4 - n}个选项`)
    }

    this.setData({
      mode: 'detail',
      currentPassage: passage,
      revealedMap: {},
      pages,
      currentPage: 0,
      selectedAnswers: byQNumToByPage(pages, saved),
      dataWarning: warns.length > 0 ? '⚠️ ' + warns.join('；') + '（真题提取缺陷，可手动编辑 listening.ts）' : '',
      currentSectionLabel: pages.length > 0 && pages[0].type === 'q' ? pages[0].section : '',
      markedPages: [],
      markedFlags: new Array(pages.length).fill(false),
      isCurrentMarked: false,
    })
  },

  backToList() {
    if (this.data.examMode) { wx.navigateBack(); return }
    this.setData({
      mode: 'list',
      currentPassage: null,
      revealedMap: {},
      pages: [],
      currentPage: 0,
      dataWarning: '',
      markedPages: [],
      markedFlags: [],
      isCurrentMarked: false,
    })
  },

  /** 展开/收起当前页的原文（未收录原文时改为展开答案） */
  toggleReveal(e: WechatMiniprogram.TouchEvent) {
    const pi = parseInt(e.currentTarget.dataset.pi as string)
    if (isNaN(pi)) return
    const revealedMap: Record<number, boolean> = { ...this.data.revealedMap }
    if (revealedMap[pi]) delete revealedMap[pi]
    else revealedMap[pi] = true
    this.setData({ revealedMap })
  },

  onPageTouchStart(e: WechatMiniprogram.TouchEvent) {
    this.setData({ pageTouchX: e.touches[0].clientX })
  },

  onPageTouchEnd(e: WechatMiniprogram.TouchEvent) {
    const dx = e.changedTouches[0].clientX - this.data.pageTouchX
    if (dx > 50) this.prevPage()
    else if (dx < -50) this.nextPage()
  },

  onOptionTap(e: WechatMiniprogram.TouchEvent) {
    const i = parseInt(e.currentTarget.dataset.i as string)
    const oi = parseInt(e.currentTarget.dataset.oi as string)
    const sa: Record<number, number> = { ...this.data.selectedAnswers }
    if (sa[i] === oi) delete sa[i]
    else sa[i] = oi
    this.setData({ selectedAnswers: sa })

    const app = getApp<IAppOption>()
    const pid = this.data.currentPassage && this.data.currentPassage.id
    if (pid) {
      if (!app.globalData.studyData.listeningAnswers) app.globalData.studyData.listeningAnswers = {}
      // 存的是**题号 → 选项下标**，不是页索引：模拟考和统计页都按题号读这张表。
      // 详见 IListeningPage.qNum 的说明。
      app.globalData.studyData.listeningAnswers[pid] = byPageToByQNum(this.data.pages, sa)
      wx.setStorageSync('studyData', app.globalData.studyData)
    }
  },

  prevPage() {
    if (this.data.currentPage <= 0) return
    const cp = this.data.currentPage - 1
    const p = this.data.pages[cp]
    this.setData({
      currentPage: cp,
      currentSectionLabel: (p && p.section) || '',
      isCurrentMarked: this.data.markedFlags[cp] || false,
    })
  },

  nextPage() {
    const lastIdx = this.data.pages.length - 1
    if (this.data.currentPage < lastIdx) {
      const cp = this.data.currentPage + 1
      const p = this.data.pages[cp]
      this.setData({
        currentPage: cp,
        currentSectionLabel: (p && p.section) || '',
        isCurrentMarked: this.data.markedFlags[cp] || false,
      })
    } else {
      this.viewSummary()
    }
  },

  markForReview() {
    const cp = this.data.currentPage
    const m = [...this.data.markedPages]
    const flags = [...this.data.markedFlags]
    const idx = m.indexOf(cp)
    if (idx >= 0) {
      m.splice(idx, 1)
      flags[cp] = false
      wx.showToast({ title: '已取消标记', icon: 'none' })
    } else {
      m.push(cp)
      flags[cp] = true
      wx.showToast({ title: '已标记待复习', icon: 'none' })
    }
    this.setData({ markedPages: m, markedFlags: flags, isCurrentMarked: flags[cp] })
  },

  viewSummary() {
    const qPages = this.data.pages.filter(p => p.type === 'q')
    const total = qPages.length
    const answered = Object.keys(this.data.selectedAnswers).length
    const marked = this.data.markedPages.length
    const optionLetters = this.data.optionLetters
    const letterMap = { A: 0, B: 1, C: 2, D: 3 } as Record<string, number>
    let correctCount = 0
    // 正确答案落在缺失选项上的题（源数据缺陷）无论怎么选都答不对，
    // 计入分母会凭空拉低正确率，因此单独剔除并告知用户。
    let excludedCount = 0
    const results: IQuestionResult[] = this.data.pages.map((p, pi) => {
      if (p.type !== 'q') return null
      const qNum = parseInt((p.stem || '').replace(/^Q/i, ''))
      const correctLetter = p.answerKey || ''
      const userOptionIdx = this.data.selectedAnswers[pi]
      const isAnswered = userOptionIdx != null
      const userLetter = isAnswered ? (optionLetters[userOptionIdx] || '') : ''
      const userText = isAnswered && p.opts ? (p.opts[userOptionIdx] || '') : ''
      const correctIdx = correctLetter && letterMap[correctLetter] !== undefined ? letterMap[correctLetter] : -1
      const correctText = correctIdx >= 0 && p.opts ? (p.opts[correctIdx] || '') : ''
      const isCorrect = !!(correctLetter && isAnswered && userLetter === correctLetter)
      const unanswerable = !!p.unanswerable
      if (unanswerable) excludedCount++
      else if (isCorrect) correctCount++
      return { pi, qNum, stem: p.stem || '', userLetter, userText, correctLetter, correctText, isCorrect, isAnswered, hasAnswerKey: !!correctLetter, unanswerable }
    }).filter(Boolean) as IQuestionResult[]
    this.setData({
      mode: 'summary',
      summaryTotal: total,
      summaryAnswered: answered,
      summaryMarked: marked,
      summaryResults: results,
      summaryCorrectCount: correctCount,
      summaryExcluded: excludedCount,
    })
  },

  retryPages() {
    this.setData({ mode: 'detail', currentPage: 0 })
  },

  markCompleted() {
    const passage = this.data.currentPassage
    if (!passage) return
    const completedSet = new Set(this.data.completedPassages)
    completedSet.add(passage.id)
    const completed = [...completedSet]
    const completedMap: Record<number, boolean> = { ...this.data.completedMap }
    completedMap[passage.id] = true
    this.setData({ completedPassages: completed, completedMap })
    const app = getApp<IAppOption>()
    app.globalData.studyData.completedListens = completed
    wx.setStorageSync('studyData', app.globalData.studyData)
    doCheckIn('listen')
    wx.showToast({ title: '已标记完成', icon: 'success' })
  },

  onShareAppMessage() {
    return {
      title: '📖 听力原文精读 — 我在四级备考助手练习听力',
      path: '/pages/listening/listening',
    }
  },

})
