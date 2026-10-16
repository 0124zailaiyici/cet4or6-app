import { lookupWord, checkHealth, aiFullDict } from '../../utils/api'
import { applyTheme, getDarkMode } from '../../utils/theme'

interface IMeaning {
  partOfSpeech: string
  _posClass: string
  synonyms: string[]
  antonyms: string[]
  definitions: { definition: string; example?: string; definitionCn?: string; exampleCn?: string }[]
}

interface IWordResult {
  word: string
  phonetic: string
  audio: string
  chinese: string
  meanings: IMeaning[]
  sourceUrls: string[]
}

interface IDictData {
  query: string
  result: IWordResult | null
  error: string
  loading: boolean
  history: string[]
  darkMode: boolean
  aiAvailable: boolean
  aiEnabled: boolean
  exampleCount: number
  /**
   * 当前这次查询里**已经加入单词本的那个词**（空串表示还没加）。
   *
   * 原先这里是个布尔 `adding`，只在加入成功时置 true、**永不复位**：用户加过一个词之后，
   * 按钮永久显示"✅ 已加入单词本"，再查新词点它是静默 no-op（`if (... adding) return`），
   * 用户以为加进去了其实没有。改成记单词后，"已加入"只对**那个词**成立。
   */
  addedWord: string
}

const POS_MAP: Record<string, string> = {
  '名词': 'noun', 'noun': 'noun',
  '动词': 'verb', 'verb': 'verb',
  '形容词': 'adjective', 'adjective': 'adjective',
  '副词': 'adverb', 'adverb': 'adverb',
  '介词': 'preposition', 'preposition': 'preposition',
  '连词': 'conjunction', 'conjunction': 'conjunction',
  '代词': 'pronoun', 'pronoun': 'pronoun',
  '感叹词': 'interjection', 'interjection': 'interjection',
}

Page<IDictData, Record<string, any>>({
  data: {
    query: '',
    result: null,
    error: '',
    loading: false,
    history: [],
    darkMode: false,
    aiAvailable: false,
    aiEnabled: false,
    exampleCount: 0,
    addedWord: '',
  },

  onLoad() {
    this._applyDarkMode()
    const raw = wx.getStorageSync('dictHistory')
    if (raw) this.setData({ history: raw })
    this.setData({ aiEnabled: wx.getStorageSync('dictAiEnabled') === true })
    checkHealth().then(r => {
      if (r.apiKey) this.setData({ aiAvailable: true })
    }).catch(() => {})
  },

  onShow() {
    this._applyDarkMode()
  },

  _applyDarkMode() {
    applyTheme(getDarkMode())
    const app = getApp<IAppOption>()
    this.setData({ darkMode: app.globalData.darkMode })
  },

  onInput(e: WechatMiniprogram.Input) {
    // 换词/清空结果时必须一并复位"已加入"，否则新词的按钮会沿用上一个词的状态
    this.setData({ query: e.detail.value, error: '', result: null, addedWord: '' })
  },

  async search(e?: WechatMiniprogram.TouchEvent) {
    const word = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.word as string | undefined
    const q = (word || this.data.query).trim()
    if (!q) return
    this.setData({ loading: true, error: '', result: null, addedWord: '' })
    if (word) this.setData({ query: word })

    try {
      let result: IWordResult

      if (this.data.aiAvailable && this.data.aiEnabled) {
        try {
          const ai = await aiFullDict(q)
          result = ai as IWordResult
          if (result.meanings) {
            result.meanings.forEach(m => { m._posClass = POS_MAP[m.partOfSpeech] || m.partOfSpeech })
          }
        } catch {
          this.setData({ aiEnabled: false })
          wx.setStorageSync('dictAiEnabled', false)
          return this.search()
        }
      } else {
        const data = await lookupWord(q)
        const entry = Array.isArray(data) ? data[0] : data
        const phonetics = entry.phonetics || []
        const foundPhonetic = phonetics.find((p: any) => p.text) || {} as any
        const phonetic = entry.phonetic || foundPhonetic.text || ''
        const foundAudio = phonetics.find((p: any) => p.audio) || {} as any
        const audio = foundAudio.audio || ''
        const chinese = entry.chinese || ''

        result = {
          word: entry.word,
          phonetic,
          audio,
          chinese,
          meanings: (entry.meanings || []).map((m: any) => ({
            partOfSpeech: m.partOfSpeech,
            _posClass: POS_MAP[m.partOfSpeech] || m.partOfSpeech,
            synonyms: (m.synonyms || []).slice(0, 5) || [],
            antonyms: (m.antonyms || []).slice(0, 5) || [],
            definitions: (m.definitions || []).slice(0, 3).map((d: any) => ({
              definition: d.definition,
              definitionCn: d.definitionCn || '',
              example: d.example || '',
              exampleCn: d.exampleCn || '',
            })) || [],
          })) || [],
          sourceUrls: entry.sourceUrls || [],
        }
      }
      // AI 返回体里可能没有 meanings（取决于服务端形状）。原先直接 .reduce 会抛错，
      // 被外层 catch 吞成"未找到该单词"——明明是拿到了结果的。
      const exampleCount = (result.meanings || []).reduce((s, m) => s + m.definitions.filter(d => d.example).length, 0)
      this.setData({ result, exampleCount, loading: false, error: '' })

      const history = this.data.history
      if (!history.includes(q.toLowerCase())) {
        history.unshift(q.toLowerCase())
        if (history.length > 20) history.pop()
        wx.setStorageSync('dictHistory', history)
        this.setData({ history })
      }
    } catch {
      this.setData({ error: '未找到该单词，请检查拼写', loading: false })
    }
  },

  clear() {
    this.setData({ query: '', result: null, error: '', addedWord: '' })
  },

  toggleAi() {
    const val = !this.data.aiEnabled
    this.setData({ aiEnabled: val })
    wx.setStorageSync('dictAiEnabled', val)
  },

  addToVocab() {
    const r = this.data.result
    if (!r) return
    // 按**单词**判重，而不是靠一个只置 true 不复位的开关。
    // 原先 `adding` 一旦为 true 就再也不会变回 false，于是：加入过一个词之后，
    // 按钮永久显示"✅ 已加入单词本"，再查新词点它是静默 no-op（`if (... adding) return`），
    // 用户以为加进去了其实没有。
    if (this.data.addedWord === r.word) return
    const app = getApp<IAppOption>()
    const words = app.globalData.studyData.vocabWords as any[]
    if (words.find((w: any) => w.word === r.word)) {
      wx.showToast({ title: '已在单词本中', icon: 'none' })
      this.setData({ addedWord: r.word })
      return
    }
    words.unshift({
      word: r.word, phonetic: r.phonetic, definition: '', chn: r.chinese || '',
      source: '词典查询', context: '', contextCn: '', audioUrl: r.audio || '',
      // lastReviewDate 要和别处新建词的形状一致（vocab 的每日重置会读它）
      status: 'new', correctStreak: 0, growth: 0, stars: 0, lastReviewDate: '',
    })
    wx.setStorageSync('studyData', app.globalData.studyData)
    this.setData({ addedWord: r.word })
    wx.showToast({ title: '已加入单词本', icon: 'success' })
  },

  playAudio() {
    const audioSrc = this.data.result && (this.data.result as any).audio
    if (!audioSrc) return
    const ctx = wx.createInnerAudioContext()
    ctx.src = audioSrc
    ctx.play()
  },
})
