import { applyTheme } from './utils/theme'
import { sanitizeStudyData } from './utils/backup'

const API_BASE = (() => { try { return wx.getStorageSync('api_base') || 'https://zailaiyici.xyz/cet4' } catch(_) { return 'https://zailaiyici.xyz/cet4' } })()

const defaults: IStudyData = {
  completedListens: [] as number[],
  masteredSentences: [] as number[],
  translationRecords: [] as { id: number; userAnswer: string; score: number; dimensions: { vocabulary: number; grammar: number; semantics: number; expression: number }; reference: string; suggestions?: string; date: string }[],
  writingRecords: [] as { id: number; score: number; date: string }[],
  checkInDates: [] as string[],
  favoriteSentenceIds: [] as number[],
  hardSentences: [] as { passageId: number; sentenceIndex: number; text: string; passageTitle: string }[],
  readingAnswers: {} as Record<number, { blankAnswers: Record<string, string>; usedFlags: boolean[] }>,
  listeningAnswers: {} as Record<number, Record<number, number>>,
  customSentences: [] as ICustomSentence[],
  todayActivity: { date: '', listen: 0, sentence: 0, translation: 0, writing: 0, total: 0 },
  vocabWords: [] as { word: string; phonetic: string; definition: string; source: string; status: string; correctStreak: number }[],
  dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 }
}

// 启动时用与"导入备份"同一份 schema 校验 storage 里的数据。
//
// 原来只兜底了 hardSentences / readingAnswers 两个字段，其它字段"存在但类型错误"
// （null / 数字 / 字符串）会原样穿透，于是设置页读 dailyGoal.listen 崩、例句页对
// favoriteSentenceIds 调 .indexOf 崩。用 sanitizeStudyData 后，坏字段被丢弃并回落到
// 默认值 —— 这同时也能治好**升级前就已经写坏**的 storage。
let startupRejected: string[] = []

function loadStudyData(): IStudyData {
  let stored: unknown
  try {
    stored = wx.getStorageSync('studyData')
  } catch (_) {
    stored = undefined
  }
  if (!stored) return { ...defaults }
  const { data, rejected } = sanitizeStudyData(stored)
  startupRejected = rejected
  if (rejected.length) {
    // 不弹窗打扰用户，但留一条日志便于排查
    console.warn('[studyData] 启动校验丢弃了字段:', rejected.join(', '))
  }
  return { ...defaults, ...data }
}

App<IAppOption>({
  globalData: {
    userInfo: undefined,
    darkMode: wx.getStorageSync('darkMode') || false,
    examDeadline: 0,
    examSet: '',
    studyData: loadStudyData()
  },
  onLaunch() {
    const studyData = wx.getStorageSync('studyData')
    if (!studyData) {
      wx.setStorageSync('studyData', this.globalData.studyData)
    } else if (startupRejected.length) {
      // 有坏字段被丢弃时才写回，让它们真正消失（否则每次启动都要再治一遍）
      wx.setStorageSync('studyData', this.globalData.studyData)
    }
    if (this.globalData.darkMode) {
      applyTheme(true)
    }
    wx.request({ url: API_BASE + '/health', method: 'GET', timeout: 5000, fail: () => {} })
    // 首次启动显示引导页
    if (!wx.getStorageSync('hasGuided')) {
      wx.reLaunch({ url: '/pages/guide/guide' })
    }
  }
})
