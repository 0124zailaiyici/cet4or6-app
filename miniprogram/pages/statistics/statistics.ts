import readingsIndex from '../../data/readings_index'
import listeningData from '../../data/listening'
import { calcStreak, calcMaxStreak } from '../../utils/checkin'
import { applyTheme, getDarkMode } from '../../utils/theme'
import { countReading, countListening } from '../../utils/stats'

interface IStatData {
  streak: number
  /** 历史最长连续（`streak` 只是"截至今天"的连续） */
  maxStreak: number
  /** 累计学习天数 = 打卡日期条数 */
  totalDays: number
  totalItems: number
  accuracy: number
  monthDays: number
  weekBars: { h: number; label: string; today: boolean }[]
  modules: { icon: string; label: string; pct: number; detail: string; color: string }[]
  totalCorrect: number
  totalWrong: number
  calendar: { day: number | null; level: number; isToday: boolean }[][]
  monthLabel: string
  darkMode: boolean
  achievements: { emoji: string; name: string; unlocked: boolean }[]
}

interface IStatMethods {
  refresh(): void
  clearData(): void
}

Page<IStatData, IStatMethods>({
  data: {
    streak: 0, maxStreak: 0, totalDays: 0, totalItems: 0, accuracy: 0, monthDays: 0,
    weekBars: [], modules: [],
    totalCorrect: 0, totalWrong: 0,
    calendar: [], monthLabel: '',
    darkMode: false,
    achievements: [],
  },

  onLoad() { this.refresh() },

  onShow() {
    applyTheme(getDarkMode())
    this.setData({ darkMode: getDarkMode() })
    this.refresh()
  },

  refresh() {
    const app = getApp<IAppOption>()
    const sd = app.globalData.studyData

    // Streak —— 三个概念要分清，原先两个标签共用了同一个数：
    //   streak    截至今天的连续（今天没打卡就是 0）
    //   maxStreak 历史最长连续
    //   totalDays 累计学习天数
    const streak = calcStreak(sd.checkInDates)
    const maxStreak = calcMaxStreak(sd.checkInDates)
    const totalDays = sd.checkInDates.length

    // Weekly bars (last 7 days)
    const weekBars: { h: number; label: string; today: boolean }[] = []
    const weekLabels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i)
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const count = (sd.todayActivity && sd.todayActivity.date === dateStr ? sd.todayActivity && sd.todayActivity.total || 0 : 0)
      // Check if checked in
      const checked = sd.checkInDates.includes(dateStr)
      // 星期名必须按**这一天的真实星期**取。原先用的是循环下标 `i`，而 `i` 是"几天前"：
      // 倒序循环下 i=6 是 6 天前却被当成"周一"，于是 x 轴整体倒序、和日期对不上，
      // 今天的柱子永远标"周一"（除非今天恰好周一）。
      weekBars.push({ h: checked ? Math.max(20, Math.min(100, count * 25)) : 0, label: weekLabels[(d.getDay() + 6) % 7], today: i === 0 })
    }

    // Module accuracy —— 口径统一在 utils/stats.ts，A/B/C 三节和两种听力答案形态都算。
    // 对用户显示的百分比一律以**真正作答**的题数为分母（answered），不是"碰过的套题的题目总数"。
    const getModuleStats = (type: 'reading' | 'listening') => {
      if (type === 'reading') return countReading(readingsIndex as any[], sd.readingAnswers)
      return countListening(listeningData as any[], sd.listeningAnswers)
    }

    const readStats = getModuleStats('reading')
    const listenStats = getModuleStats('listening')

    // 翻译均分只算**真正评过分**的记录：没有参考译文的篇目本地评不了分，
    // 那些记录里的 0 是"评不了"不是"0 分"，算进来会把均分和下面的弱项诊断一起带偏。
    // 次数仍然算全部（用户确实做了），所以 detail 用 translationRecords.length。
    const scoredTrans = sd.translationRecords.filter((r: any) => r.scorable !== false)
    const modules = [
      { icon: '🎵', label: '听力', pct: listenStats.answered > 0 ? Math.round(listenStats.correct / listenStats.answered * 100) : 0, detail: `${listenStats.correct}/${listenStats.answered}`, color: '#4fc3f7' },
      { icon: '📖', label: '阅读', pct: readStats.answered > 0 ? Math.round(readStats.correct / readStats.answered * 100) : 0, detail: `${readStats.correct}/${readStats.answered}`, color: '#81c784' },
      { icon: '💬', label: '句子', pct: sd.masteredSentences.length > 0 ? Math.min(100, Math.round(sd.masteredSentences.length / 50 * 100)) : 0, detail: `${sd.masteredSentences.length}/50`, color: '#ffb74d' },
      { icon: '🌟', label: '翻译', pct: scoredTrans.length > 0 ? Math.round(scoredTrans.reduce((a, r: any) => a + (r.score || 0), 0) / scoredTrans.length) : 0, detail: `${sd.translationRecords.length}次`, color: '#ce93d8' },
    ]

    // Total correct/wrong —— 以**真正作答**为准。
    // 原先用 readStats.total + listenStats.total（碰过的套题的题目总数）当"总做题数"，
    // 于是只答了 1 题的 25 题听力会显示"总做题数 25 / 答对 1 / 答错 24"——那 24 题用户没答过。
    const answered = readStats.answered + listenStats.answered
    const totalCorrect = readStats.correct + listenStats.correct
    const totalWrong = Math.max(0, answered - totalCorrect)

    // Calendar
    const now = new Date()
    const year = now.getFullYear()
    const month = now.getMonth() + 1
    const daysInMonth = new Date(year, month, 0).getDate()
    const firstDay = new Date(year, month - 1, 1).getDay()

    const cells: ({ day: number | null; level: number; isToday: boolean })[] = []
    for (let i = 0; i < firstDay; i++) cells.push({ day: null, level: 0, isToday: false })
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      const checked = sd.checkInDates.includes(dateStr)
      const isToday = d === now.getDate()
      const level = checked ? (isToday ? 3 : (sd.todayActivity && sd.todayActivity.date === dateStr ? 2 : 1)) : 0
      cells.push({ day: d, level, isToday })
    }
    const calRows: typeof cells[] = []
    for (let i = 0; i < cells.length; i += 7) {
      const row = cells.slice(i, i + 7)
      while (row.length < 7) row.push({ day: null, level: 0, isToday: false })
      calRows.push(row)
    }

    // Achievements
    // "完成 100 题"必须和 profile 页用**同一个数**（都走 utils/stats 的 answered）。
    // 原先本页用"已存答案条数"、profile 用 `countXxx().total`，同一个用户状态两页可以
    // 一个解锁一个没解锁；本页顶卡和本页成就也互相矛盾。
    const totalUnits = sd.completedListens.length + sd.masteredSentences.length + sd.translationRecords.length + sd.writingRecords.length
    const allAnswered = (readStats.total + listenStats.total) > 0 &&
      readStats.answered >= readStats.total && listenStats.answered >= listenStats.total
    const achievements = [
      { emoji: '🔥', name: '连续 7 天', unlocked: streak >= 7 },
      { emoji: '🎯', name: '完成 100 题', unlocked: answered >= 100 },
      { emoji: '💯', name: '正确率 >80%', unlocked: answered > 0 && totalCorrect / answered >= 0.8 },
      { emoji: '⭐', name: '连续 30 天', unlocked: streak >= 30 },
      { emoji: '📚', name: '做完 5 套', unlocked: totalUnits >= 5 },
      // 标签是"全题做完"，判据就该是"把碰过的套题都答满"，而不是"全部答对"；
      // 而且原先只看阅读，听力全做完不算。
      { emoji: '🌙', name: '全题做完', unlocked: allAnswered },
    ]

    this.setData({
      streak,
      maxStreak,
      totalDays,
      totalItems: answered,
      accuracy: answered > 0 ? Math.round(totalCorrect / answered * 100) : 0,
      monthDays: sd.checkInDates.filter(d => d.startsWith(`${year}-${String(month).padStart(2, '0')}`)).length,
      weekBars, modules, totalCorrect, totalWrong,
      calendar: calRows,
      monthLabel: `${year}年${month}月`,
      achievements,
    })
  },

  clearData() {
    wx.showModal({
      title: '确认清除',
      content: '将清除所有学习记录，此操作不可撤销。',
      success: (res) => {
        if (res.confirm) {
          const empty: IStudyData = {
            completedListens: [], masteredSentences: [], translationRecords: [], writingRecords: [],
            checkInDates: [], favoriteSentenceIds: [], hardSentences: [],
            readingAnswers: {}, listeningAnswers: {},
            listeningAnswersLegacy: {},
            writingAnswers: {}, translationAnswers: {},
            customSentences: [],
            todayActivity: { date: '', listen: 0, sentence: 0, translation: 0, writing: 0, total: 0 },
            vocabWords: [], dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 },
          }
          const app = getApp<IAppOption>()
          app.globalData.studyData = empty
          wx.setStorageSync('studyData', empty)
          this.refresh()
          wx.showToast({ title: '已清除', icon: 'success' })
        }
      },
    })
  },
})
