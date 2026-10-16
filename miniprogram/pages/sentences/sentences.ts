import sentencesData from '../../data/sentences'
import { applyTheme, getDarkMode } from '../../utils/theme'
import { doCheckIn } from '../../utils/checkin'
import { generateSentence, parseSentences } from '../../utils/api'
import { pruneSentenceIds } from '../../utils/backup'

function computeHintGlows(selected: (number | null)[], hints: number[]): boolean[] {
  return selected.map(function(item) { return item !== null && hints.indexOf(item) >= 0 })
}

// 把新生成 / 粘贴导入的句子写进 studyData.customSentences。
//
// 原先这两个入口只往 this.data.allSentences 里塞，从不落盘，所以用户辛苦生成的内容
// 一重启就没了。放进 studyData 而不是单独的 storage key，是为了让它一起被
// "导出备份"带上、并走 utils/backup.ts 的结构校验。
function persistCustomSentences(items: ISentence[]): void {
  if (!items.length) return
  const app = getApp<IAppOption>()
  const sd = app.globalData.studyData
  sd.customSentences = [...(sd.customSentences || []), ...items]
  wx.setStorageSync('studyData', sd)
}

interface ISentence {
  id: number
  english: string
  chinese: string
  keywords: string[]
  topic: string
}

interface ISentencesData {
  allSentences: ISentence[]
  filteredSentences: ISentence[]
  topics: string[]
  topicCounts: Record<string, number>
  currentTopic: string
  masteredIds: number[]
  favoriteIds: number[]
  searchQuery: string
  darkMode: boolean
  viewMode: 'list' | 'immersion' | 'puzzle'
  immersionIndex: number
  scrollHeight: number
  showGenModal: boolean
  genInput: string
  genType: 'word' | 'topic'
  genCount: number
  generating: boolean
  showPasteModal: boolean
  pasteText: string
  parsing: boolean
  favTexts: string[]
  masterTexts: string[]
  favStatus: boolean[]
  masterStatus: boolean[]
  immFavStatus: boolean
  immMasterStatus: boolean
  // Puzzle mode
  puzzleWords: string[]
  puzzleSelected: (number | null)[]
  puzzleAnswers: number[]
  puzzleWordUsed: boolean[]
  puzzleScore: number
  puzzleCombo: number
  puzzleMaxCombo: number
  puzzleIndex: number
  puzzleTotal: number
  puzzleFinished: boolean
  puzzleStars: number
  puzzleErrors: number
  puzzleRevealed: boolean
  puzzleSkipped: boolean
  puzzleHintIndices: number[]
  puzzleHintGlows: boolean[]
  puzzleInitialSelected: (number | null)[]
  puzzleSentences: ISentence[]
  puzzleDone: boolean
}

interface ISentencesMethods {
  filterByTopic(e: WechatMiniprogram.TouchEvent): void
  toggleFavorite(e: WechatMiniprogram.TouchEvent): void
  toggleMaster(e: WechatMiniprogram.TouchEvent): void
  onSearchInput(e: WechatMiniprogram.Input): void
  clearSearch(): void
  doFilter(): void
  syncImmStatus(): void
  goDict(): void
  noop(): void
  switchMode(e: WechatMiniprogram.TouchEvent): void
  prevSentence(): void
  nextSentence(): void
  startPuzzle(): void
  loadPuzzleSentence(sentences: ISentence[]): void
  tapPuzzleWord(e: WechatMiniprogram.TouchEvent): void
  untapPuzzleWord(e: WechatMiniprogram.TouchEvent): void
  checkPuzzleAnswer(): void
  finishPuzzle(): void
  restartPuzzle(): void
  showAnswer(): void
  skipSentence(): void
  openGenModal(): void
  closeGenModal(): void
  onGenInput(e: WechatMiniprogram.Input): void
  setGenType(e: WechatMiniprogram.TouchEvent): void
  adjustGenCount(e: WechatMiniprogram.TouchEvent): void
  doGenerate(): void
  openPasteModal(): void
  closePasteModal(): void
  onPasteInput(e: WechatMiniprogram.Input): void
  doParse(): void
}

Page<ISentencesData, ISentencesMethods>({
  data: {
    allSentences: [],
    filteredSentences: [],
    topics: [],
    topicCounts: {},
    currentTopic: '全部',
    masteredIds: [],
    favoriteIds: [],
    searchQuery: '',
    darkMode: false,
    viewMode: 'list',
    immersionIndex: 0,
    scrollHeight: 600,
    showGenModal: false,
    genInput: '',
    genType: 'word',
    genCount: 3,
    generating: false,
    showPasteModal: false,
    pasteText: '',
    parsing: false,
    favTexts: [],
    masterTexts: [],
    favStatus: [],
    masterStatus: [],
    immFavStatus: false,
    immMasterStatus: false,
    puzzleWords: [],
    puzzleSelected: [],
    puzzleAnswers: [],
    puzzleWordUsed: [],
    puzzleScore: 0,
    puzzleCombo: 0,
    puzzleMaxCombo: 0,
    puzzleIndex: 0,
    puzzleTotal: 0,
    puzzleFinished: false,
    puzzleStars: 0,
    puzzleErrors: 0,
    puzzleRevealed: false,
    puzzleSkipped: false,
    puzzleDone: false,
    puzzleHintIndices: [],
    puzzleHintGlows: [],
    puzzleInitialSelected: [],
    puzzleSentences: [],
  },

  onLoad(options: { id?: string }) {
    const app = getApp<IAppOption>()
    this.setData({ darkMode: app.globalData.darkMode })

    let scrollH = 400
    try {
      const sys = (wx as any).getWindowInfo()
      const px = sys.windowWidth / 750
      scrollH = Math.floor(sys.windowHeight - 310 * px - 80 * px - 90 * px - (sys.statusBarHeight || 20) - 10)
      if (scrollH < 200) scrollH = 400
    } catch (_) {}

    this.setData({ scrollHeight: scrollH })

    // 静态句子 + 用户自己生成/导入的句子。
    // 自定义句子原先只进内存（见 doGenerate/doParse），重启就没了；而给它们点的
    // "已掌握"却会写进 storage，于是留下指向不存在句子的**孤儿 id**——
    // "已掌握"计数虚高，而且列表里没有那条句子可以取消，永远清不掉。
    const sd = app.globalData.studyData
    const custom = (sd.customSentences || []) as ISentence[]
    const sentences = [...(sentencesData as ISentence[]), ...custom]

    // 顺手把孤儿 id 清掉（只保留真实存在的句子）
    const existing = new Set(sentences.map(s => s.id))
    const masteredIds = pruneSentenceIds(sd.masteredSentences || [], existing)
    const favoriteIds = pruneSentenceIds(sd.favoriteSentenceIds || [], existing)
    if (masteredIds.length !== (sd.masteredSentences || []).length ||
        favoriteIds.length !== (sd.favoriteSentenceIds || []).length) {
      sd.masteredSentences = masteredIds
      sd.favoriteSentenceIds = favoriteIds
      wx.setStorageSync('studyData', sd)
    }

    const topics = [...new Set(sentences.map(s => s.topic))]
    topics.unshift('全部')
    const topicCounts: Record<string, number> = {}
    sentences.forEach(s => {
      topicCounts[s.topic] = (topicCounts[s.topic] || 0) + 1
    })
    topics.push('已掌握', '未掌握')
    // 这里原先写死 0 / 全部数量，导致重进页面"已掌握"胶囊恒显 0。
    topicCounts['已掌握'] = masteredIds.length
    topicCounts['未掌握'] = sentences.length - masteredIds.length

    this.setData({
      allSentences: sentences,
      filteredSentences: sentences,
      topics,
      topicCounts,
      masteredIds,
      favoriteIds,
      favTexts: sentences.map(s => favoriteIds.indexOf(s.id) >= 0 ? '已收藏' : '收藏'),
      masterTexts: sentences.map(s => masteredIds.indexOf(s.id) >= 0 ? '已掌握' : '掌握'),
      favStatus: sentences.map(s => favoriteIds.indexOf(s.id) >= 0),
      masterStatus: sentences.map(s => masteredIds.indexOf(s.id) >= 0),
    })

    if (options.id) {
      const idx = sentences.findIndex(s => s.id === Number(options.id))
      if (idx >= 0) {
        this.setData({ viewMode: 'immersion', immersionIndex: idx })
        // 从分享链接直接进沉浸模式时也要按当前句重算按钮高亮
        this.syncImmStatus()
      }
    }
  },

  onShow() {
    applyTheme(getDarkMode())
    const app = getApp<IAppOption>()
    this.setData({ darkMode: app.globalData.darkMode })
    this.doFilter()
  },

  doFilter() {
    const q = this.data.searchQuery.toLowerCase().trim()
    const masteredSet = new Set(this.data.masteredIds)
    const favSet = new Set(this.data.favoriteIds)
    let filtered = this.data.allSentences

    if (this.data.currentTopic === '已掌握') {
      filtered = filtered.filter(s => masteredSet.has(s.id))
    } else if (this.data.currentTopic === '未掌握') {
      filtered = filtered.filter(s => !masteredSet.has(s.id))
    } else if (this.data.currentTopic !== '全部') {
      filtered = filtered.filter(s => s.topic === this.data.currentTopic)
    }

    if (q) {
      filtered = filtered.filter(s =>
        s.english.toLowerCase().indexOf(q) !== -1 ||
        s.chinese.indexOf(q) !== -1 ||
        s.keywords.some(k => k.toLowerCase().indexOf(q) !== -1)
      )
    }

    const favTexts = filtered.map(s => favSet.has(s.id) ? '已收藏' : '收藏')
    const masterTexts = filtered.map(s => masteredSet.has(s.id) ? '已掌握' : '掌握')
    const favStatus = filtered.map(s => favSet.has(s.id))
    const masterStatus = filtered.map(s => masteredSet.has(s.id))

    // 沉浸模式下切话题/搜索会让列表变短，`immersionIndex` 必须钳回有效范围。
    // 否则 wxml 直接取 `filteredSentences[immersionIndex]`：
    //   - 卡片整块空白（`undefined.english`）
    //   - 收藏/掌握按钮的 `data-id` 变成 undefined，`Number(undefined)` → NaN 被存进
    //     favoriteIds / masteredIds（序列化后是 null），污染数据
    const maxIdx = filtered.length - 1
    let immIdx = this.data.immersionIndex
    if (immIdx > maxIdx) immIdx = maxIdx
    if (immIdx < 0) immIdx = 0
    const cur = filtered[immIdx]

    this.setData({
      filteredSentences: filtered, favTexts, masterTexts, favStatus, masterStatus,
      immersionIndex: immIdx,
      immFavStatus: cur ? favSet.has(cur.id) : false,
      immMasterStatus: cur ? masteredSet.has(cur.id) : false,
    })
  },

  /**
   * 按当前 `immersionIndex` 重算沉浸模式的收藏/掌握状态（列表本身没变时用）。
   *
   * `immFavStatus` / `immMasterStatus` 的初始值是 false，而 wxml 靠它们给按钮加高亮。
   * 进入沉浸模式的两个入口（点"沉浸"按钮、从分享链接带 id 进来）原先都不重算，
   * 于是第一句即使已收藏/已掌握也显示成未选中，要翻页才被纠正。
   */
  syncImmStatus() {
    const cur = this.data.filteredSentences[this.data.immersionIndex]
    this.setData({
      immFavStatus: cur ? this.data.favoriteIds.indexOf(cur.id) >= 0 : false,
      immMasterStatus: cur ? this.data.masteredIds.indexOf(cur.id) >= 0 : false,
    })
  },

  onSearchInput(e: WechatMiniprogram.Input) {
    this.setData({ searchQuery: e.detail.value })
    this.doFilter()
  },

  clearSearch() {
    this.setData({ searchQuery: '' })
    this.doFilter()
  },

  filterByTopic(e: WechatMiniprogram.TouchEvent) {
    const topic = e.currentTarget.dataset.topic as string
    this.setData({ currentTopic: topic })
    this.doFilter()
    if (this.data.viewMode === 'puzzle') this.startPuzzle()
  },

  toggleMaster(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id
    const idNum = Number(id)
    // 沉浸模式索引越界时 wxml 会传进 undefined —— 绝不能把 NaN 存进掌握/收藏列表
    if (id === undefined || id === null || String(id).trim() === '' || !isFinite(idNum)) return
    const before = this.data.masteredIds
    const mastered = new Set(before)
    if (mastered.has(idNum)) mastered.delete(idNum)
    else mastered.add(idNum)
    const masteredArr = [...mastered]
    const masteredSet = new Set(masteredArr)
    const masterTexts = this.data.filteredSentences.map(s => masteredSet.has(s.id) ? '已掌握' : '掌握')
    const masterStatus = this.data.filteredSentences.map(s => masteredSet.has(s.id))
    const immIdx = this.data.immersionIndex
    const immMasterStatus = this.data.filteredSentences.length > immIdx ? masteredSet.has(this.data.filteredSentences[immIdx].id) : false
    this.setData({
      masteredIds: masteredArr,
      masterTexts,
      masterStatus,
      immMasterStatus,
      topicCounts: { ...this.data.topicCounts, '已掌握': masteredArr.length, '未掌握': this.data.allSentences.length - masteredArr.length },
    })
    this.doFilter()

    const app = getApp<IAppOption>()
    app.globalData.studyData.masteredSentences = masteredArr
    wx.setStorageSync('studyData', app.globalData.studyData)
    doCheckIn('sentence')
  },

  toggleFavorite(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id
    const idNum = Number(id)
    // 沉浸模式索引越界时 wxml 会传进 undefined —— 绝不能把 NaN 存进掌握/收藏列表
    if (id === undefined || id === null || String(id).trim() === '' || !isFinite(idNum)) return
    const before = this.data.favoriteIds
    const fav = new Set(before)
    if (fav.has(idNum)) fav.delete(idNum)
    else fav.add(idNum)
    const favArr = [...fav]
    const favSet = new Set(favArr)
    const favTexts = this.data.filteredSentences.map(s => favSet.has(s.id) ? '已收藏' : '收藏')
    const favStatus = this.data.filteredSentences.map(s => favSet.has(s.id))
    const immIdx = this.data.immersionIndex
    const immFavStatus = this.data.filteredSentences.length > immIdx ? favSet.has(this.data.filteredSentences[immIdx].id) : false
    this.setData({ favoriteIds: favArr, favTexts, favStatus, immFavStatus, filteredSentences: this.data.filteredSentences.slice() })

    const app = getApp<IAppOption>()
    app.globalData.studyData.favoriteSentenceIds = favArr
    wx.setStorageSync('studyData', app.globalData.studyData)
  },

  goDict() {
    wx.navigateTo({ url: '/pages/dictionary/dictionary' })
  },

  noop() {},

  switchMode(e: WechatMiniprogram.TouchEvent) {
    const mode = e.currentTarget.dataset.mode as 'list' | 'immersion' | 'puzzle'
    this.setData({ viewMode: mode, immersionIndex: 0 } as any)
    if (mode === 'immersion') this.syncImmStatus()
    if (mode === 'puzzle') {
      this.startPuzzle()
    }
  },

  prevSentence() {
    if (this.data.immersionIndex > 0) {
      const idx = this.data.immersionIndex - 1
      const s = this.data.filteredSentences[idx]
      this.setData({
        immersionIndex: idx,
        immFavStatus: this.data.favoriteIds.indexOf(s.id) >= 0,
        immMasterStatus: this.data.masteredIds.indexOf(s.id) >= 0,
      })
    }
  },

  nextSentence() {
    const max = this.data.filteredSentences.length - 1
    if (this.data.immersionIndex < max) {
      const idx = this.data.immersionIndex + 1
      const s = this.data.filteredSentences[idx]
      this.setData({
        immersionIndex: idx,
        immFavStatus: this.data.favoriteIds.indexOf(s.id) >= 0,
        immMasterStatus: this.data.masteredIds.indexOf(s.id) >= 0,
      })
    }
  },

  startPuzzle() {
    const sentences = this.data.filteredSentences.filter(s => !s.english.includes('"') && s.english.split(' ').length >= 3)
    if (sentences.length === 0) {
      wx.showToast({ title: '没有适合拼图的句子', icon: 'none' })
      this.setData({ viewMode: 'list' } as any)
      return
    }
    const total = Math.min(sentences.length, 8)
    this.setData({
      puzzleTotal: total,
      puzzleIndex: 0,
      puzzleScore: 0,
      puzzleCombo: 0,
      puzzleMaxCombo: 0,
      puzzleFinished: false,
      puzzleStars: 0,
      puzzleErrors: 0,
      puzzleRevealed: false,
      puzzleSkipped: false,
      puzzleDone: false,
      puzzleHintIndices: [],
      puzzleInitialSelected: [],
      puzzleSentences: sentences,
    } as any)
    this.loadPuzzleSentence(sentences)
  },

  loadPuzzleSentence(sentences: ISentence[]) {
    const idx = this.data.puzzleIndex
    if (idx >= sentences.length || idx >= this.data.puzzleTotal) {
      this.finishPuzzle()
      return
    }
    const s = sentences[idx]
    const words = s.english.replace(/[.,!?;:'"]/g, '').split(/\s+/).filter(w => w.length > 0)
    const shuffled = words.map((w, i) => ({ w, i })).sort(() => Math.random() - 0.5).map(x => x.i)

    // Auto-place keywords as hints based on sentence length
    // Match multi-word keyword phrases against sentence words
    const keyOrigIndices: number[] = []
    for (const kw of (s.keywords || [])) {
      const kwWords = kw.toLowerCase().replace(/[!?;:'"]/g, '')
        .split(/\.\.\.+|\s+/).map(w => w.replace(/[.,]/g, '')).filter(w => w.length > 0)
      if (kwWords.length === 0) continue
      let found = false
      // Step 1: exact phrase match (consecutive words)
      for (let i = 0; i <= words.length - kwWords.length; i++) {
        let match = true
        for (let j = 0; j < kwWords.length; j++) {
          if (words[i + j].toLowerCase() !== kwWords[j]) { match = false; break }
        }
        if (match) {
          for (let j = 0; j < kwWords.length; j++) {
            if (keyOrigIndices.indexOf(i + j) < 0) keyOrigIndices.push(i + j)
          }
          found = true
          break
        }
      }
      // Step 2: individual word matching (handles inflected forms like "learning" vs "learn")
      if (!found) {
        for (const kww of kwWords) {
          if (kww.length <= 2) continue
          const idx = words.findIndex(w => w.toLowerCase() === kww || w.toLowerCase().startsWith(kww))
          if (idx >= 0 && keyOrigIndices.indexOf(idx) < 0) keyOrigIndices.push(idx)
        }
      }
    }
    keyOrigIndices.sort((a, b) => a - b)
    let autoCount = 0
    const wlen = words.length
    if (wlen <= 4) autoCount = Math.min(1, keyOrigIndices.length)
    else if (wlen <= 6) autoCount = Math.min(2, keyOrigIndices.length)
    else if (wlen <= 8) autoCount = Math.min(3, keyOrigIndices.length)
    else autoCount = Math.min(4, keyOrigIndices.length)

    const selected: (number | null)[] = new Array(words.length).fill(null)
    const used: boolean[] = shuffled.map(() => false)
    const hintIndices: number[] = []
    for (let k = 0; k < autoCount; k++) {
      const origIdx = keyOrigIndices[k]
      const pwIdx = shuffled.indexOf(origIdx)
      selected[origIdx] = pwIdx
      used[pwIdx] = true
      hintIndices.push(pwIdx)
    }

    this.setData({
      puzzleWords: shuffled.map(i => words[i]),
      puzzleAnswers: words.map((_, j) => shuffled.indexOf(j)),
      puzzleSelected: selected,
      puzzleWordUsed: used,
      puzzleFinished: false,
      puzzleErrors: 0,
      puzzleRevealed: false,
      puzzleSkipped: false,
      puzzleHintIndices: hintIndices,
      puzzleHintGlows: computeHintGlows(selected, hintIndices),
      puzzleInitialSelected: [...selected],
    } as any)
  },

  tapPuzzleWord(e: WechatMiniprogram.TouchEvent) {
    if (this.data.puzzleFinished) return
    const wi = Number(e.currentTarget.dataset.wi)
    const used = this.data.puzzleWordUsed
    if (used[wi]) return
    const selected = [...this.data.puzzleSelected]
    const emptyIdx = selected.indexOf(null)
    if (emptyIdx < 0) return
    selected[emptyIdx] = wi
    used[wi] = true
    this.setData({ puzzleSelected: selected, puzzleWordUsed: used, puzzleHintGlows: computeHintGlows(selected, this.data.puzzleHintIndices) } as any)

    if (selected.indexOf(null) < 0) {
      this.checkPuzzleAnswer()
    }
  },

  untapPuzzleWord(e: WechatMiniprogram.TouchEvent) {
    if (this.data.puzzleFinished) return
    const pos = Number(e.currentTarget.dataset.pos)
    const selected = [...this.data.puzzleSelected]
    const wi = selected[pos]
    if (wi === null) return
    if (this.data.puzzleHintIndices.indexOf(wi) >= 0) return
    const used = [...this.data.puzzleWordUsed]
    selected[pos] = null
    used[wi] = false
    this.setData({ puzzleSelected: selected, puzzleWordUsed: used, puzzleHintGlows: computeHintGlows(selected, this.data.puzzleHintIndices) } as any)
  },

  checkPuzzleAnswer() {
    const selected = this.data.puzzleSelected
    const answers = this.data.puzzleAnswers
    const sentences = this.data.puzzleSentences
    let allCorrect = true
    for (let i = 0; i < answers.length; i++) {
      if (selected[i] !== answers[i]) {
        allCorrect = false
        break
      }
    }
    if (allCorrect) {
      const combo = this.data.puzzleCombo + 1
      const maxCombo = Math.max(this.data.puzzleMaxCombo, combo)
      const bonus = combo > 1 ? combo * 5 : 0
      const score = this.data.puzzleScore + 10 + bonus
      this.setData({
        puzzleCombo: combo,
        puzzleMaxCombo: maxCombo,
        puzzleScore: score,
        puzzleFinished: true,
      } as any)
      wx.showToast({ title: `✓ 正确！+${10 + bonus}分`, icon: 'none', duration: 1000 })
      setTimeout(() => {
        this.setData({
          puzzleIndex: this.data.puzzleIndex + 1,
          puzzleFinished: false,
        } as any)
        this.loadPuzzleSentence(sentences)
      }, 1200)
    } else {
      const errors = this.data.puzzleErrors + 1
      const init = this.data.puzzleInitialSelected
      const used = [...this.data.puzzleWordUsed]
      // Reset to initial state (keep auto-placed keywords)
      for (let i = 0; i < init.length; i++) {
        if (selected[i] !== null && (init[i] === null || selected[i] !== init[i])) {
          used[selected[i] as number] = false
        }
      }
      this.setData({
    puzzleCombo: 0,
    puzzleMaxCombo: 0,
        puzzleErrors: errors,
        puzzleFinished: true,
        puzzleSelected: [...init],
        puzzleWordUsed: used,
      } as any)
      wx.showToast({ title: '✗ 顺序不对，再试试', icon: 'none', duration: 1000 })
      setTimeout(() => {
        this.setData({ puzzleFinished: false } as any)
      }, 1200)
    }
  },

  finishPuzzle() {
    const total = this.data.puzzleTotal
    const maxScore = total * 50 + 100
    const ratio = this.data.puzzleScore / maxScore
    let stars = 0
    if (ratio >= 0.8) stars = 3
    else if (ratio >= 0.5) stars = 2
    else if (ratio > 0) stars = 1
    this.setData({ puzzleDone: true, puzzleFinished: true, puzzleStars: stars } as any)
  },

  restartPuzzle() {
    this.setData({ puzzleScore: 0, puzzleCombo: 0, puzzleMaxCombo: 0, puzzleIndex: 0, puzzleFinished: false, puzzleStars: 0, puzzleDone: false } as any)
    this.startPuzzle()
  },

  showAnswer() {
    if (this.data.puzzleRevealed) return
    const answers = this.data.puzzleAnswers
    const allUsed = new Array(this.data.puzzleWords.length).fill(true)
    this.setData({
      puzzleSelected: answers,
      puzzleWordUsed: allUsed,
      puzzleRevealed: true,
      puzzleFinished: true,
      puzzleHintIndices: answers,
      puzzleHintGlows: computeHintGlows(answers, answers),
      puzzleCombo: 0,
    } as any)
    wx.showToast({ title: '👁 正确答案如上', icon: 'none', duration: 1500 })
  },

  skipSentence() {
    if (this.data.puzzleSkipped) return
    // 已查看答案 → 直接进入下一题，不显示"已跳过"
    if (this.data.puzzleRevealed) {
      const list = this.data.puzzleSentences
      const next = this.data.puzzleIndex + 1
      if (next >= list.length || next >= this.data.puzzleTotal) {
        this.finishPuzzle()
      } else {
        this.setData({ puzzleIndex: next, puzzleFinished: false, puzzleRevealed: false } as any)
        this.loadPuzzleSentence(list)
      }
      return
    }
    this.setData({ puzzleSkipped: true, puzzleFinished: true, puzzleCombo: 0 } as any)
    wx.showToast({ title: '⏭ 已跳过，进入下一题', icon: 'none', duration: 1500 })
    setTimeout(() => {
      const list = this.data.puzzleSentences
      const next = this.data.puzzleIndex + 1
      if (next >= list.length || next >= this.data.puzzleTotal) {
        this.finishPuzzle()
      } else {
        this.setData({ puzzleIndex: next, puzzleFinished: false, puzzleSkipped: false } as any)
        this.loadPuzzleSentence(list)
      }
    }, 1600)
  },

  openGenModal() {
    this.setData({ showGenModal: true, genInput: '' })
  },

  closeGenModal() {
    this.setData({ showGenModal: false })
  },

  onGenInput(e: WechatMiniprogram.Input) {
    this.setData({ genInput: e.detail.value })
  },

  setGenType(e: WechatMiniprogram.TouchEvent) {
    this.setData({ genType: e.currentTarget.dataset.type as 'word' | 'topic' })
  },

  adjustGenCount(e: WechatMiniprogram.TouchEvent) {
    const delta = parseInt(e.currentTarget.dataset.delta as string, 10)
    const next = this.data.genCount + delta
    if (next >= 1 && next <= 5) {
      this.setData({ genCount: next })
    }
  },

  async doGenerate() {
    const input = this.data.genInput.trim()
    if (!input) {
      wx.showToast({ title: '请输入单词或话题', icon: 'none' })
      return
    }

    this.setData({ generating: true })
    try {
      const params: { word?: string; topic?: string; count: number } = {
        count: this.data.genCount,
      }
      if (this.data.genType === 'word') {
        params.word = input
      } else {
        params.topic = input
      }

      const results = await generateSentence(params)

      const maxId = Math.max(0, ...this.data.allSentences.map(s => s.id))
      const newSentences: ISentence[] = results.map((item, i) => ({
        id: maxId + i + 1,
        english: item.english,
        chinese: item.chinese,
        keywords: item.keywords,
        topic: item.topic,
      }))

      const allSentences = [...this.data.allSentences, ...newSentences]
      // 落盘，否则重启就没了
      persistCustomSentences(newSentences)
      const topics = [...new Set(allSentences.map(s => s.topic))]
      topics.unshift('全部')
      topics.push('已掌握', '未掌握')
      const topicCounts: Record<string, number> = {}
      allSentences.forEach(s => {
        topicCounts[s.topic] = (topicCounts[s.topic] || 0) + 1
      })
      topicCounts['已掌握'] = this.data.masteredIds.length
      topicCounts['未掌握'] = allSentences.length - this.data.masteredIds.length
      const favTexts = allSentences.map(s => this.data.favoriteIds.indexOf(s.id) >= 0 ? '已收藏' : '收藏')
      const masterTexts = allSentences.map(s => this.data.masteredIds.indexOf(s.id) >= 0 ? '已掌握' : '掌握')
      const favStatus = allSentences.map(s => this.data.favoriteIds.indexOf(s.id) >= 0)
      const masterStatus = allSentences.map(s => this.data.masteredIds.indexOf(s.id) >= 0)

      this.setData({
        allSentences,
        topics,
        topicCounts,
        favTexts,
        masterTexts,
        favStatus,
        masterStatus,
        showGenModal: false,
        generating: false,
      })
      this.doFilter()

      wx.showToast({ title: `已生成 ${results.length} 个句子`, icon: 'success' })
    } catch (err: any) {
      wx.showToast({ title: err.message || '生成失败', icon: 'none' })
      this.setData({ generating: false })
    }
  },

  openPasteModal() {
    this.setData({ showPasteModal: true, pasteText: '' })
  },

  closePasteModal() {
    this.setData({ showPasteModal: false })
  },

  onPasteInput(e: WechatMiniprogram.Input) {
    this.setData({ pasteText: e.detail.value })
  },

  async doParse() {
    const text = this.data.pasteText.trim()
    if (text.length < 10) {
      wx.showToast({ title: '文本太短，至少10个字符', icon: 'none' })
      return
    }

    this.setData({ parsing: true })
    try {
      const results = await parseSentences(text)

      const maxId = Math.max(0, ...this.data.allSentences.map(s => s.id))
      const newSentences: ISentence[] = results.map((item, i) => ({
        id: maxId + i + 1,
        english: item.english,
        chinese: item.chinese,
        keywords: item.keywords,
        topic: item.topic,
      }))

      const allSentences = [...this.data.allSentences, ...newSentences]
      // 落盘，否则重启就没了
      persistCustomSentences(newSentences)
      const topics = [...new Set(allSentences.map(s => s.topic))]
      topics.unshift('全部')
      topics.push('已掌握', '未掌握')
      const tc: Record<string, number> = {}
      allSentences.forEach(s => {
        tc[s.topic] = (tc[s.topic] || 0) + 1
      })
      tc['已掌握'] = this.data.masteredIds.length
      tc['未掌握'] = allSentences.length - this.data.masteredIds.length
      const favTexts = allSentences.map(s => this.data.favoriteIds.indexOf(s.id) >= 0 ? '已收藏' : '收藏')
      const masterTexts = allSentences.map(s => this.data.masteredIds.indexOf(s.id) >= 0 ? '已掌握' : '掌握')
      const favStatus = allSentences.map(s => this.data.favoriteIds.indexOf(s.id) >= 0)
      const masterStatus = allSentences.map(s => this.data.masteredIds.indexOf(s.id) >= 0)

      this.setData({
        allSentences,
        topics,
        topicCounts: tc,
        favTexts,
        masterTexts,
        favStatus,
        masterStatus,
        showPasteModal: false,
        parsing: false,
      })
      this.doFilter()

      wx.showToast({ title: `已导入 ${results.length} 个句子`, icon: 'success' })
    } catch (err: any) {
      wx.showToast({ title: err.message || '解析失败', icon: 'none' })
      this.setData({ parsing: false })
    }
  },

  onShareAppMessage() {
    return {
      title: `💬 语境句子 — 已掌握 ${this.data.masteredIds.length} 句！`,
      path: '/pages/sentences/sentences',
    }
  },
})
