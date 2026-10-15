import readingsIndex from '../../data/readings_index'
import listeningData from '../../data/listening'
import { calcStreak } from '../../utils/checkin'
import { applyTheme, getDarkMode } from '../../utils/theme'
import { countReading, countListening } from '../../utils/stats'

Page({
  data: {
    streak: 0, totalItems: 0, accuracy: 0, monthDays: 0,
    achievements: [] as { emoji: string; name: string; unlocked: boolean }[],
    calendar: [] as { day: number | null; level: number; isToday: boolean }[][],
    monthLabel: '',
    darkMode: false,
  },

  onShow() {
    applyTheme(getDarkMode())
    this.setData({ darkMode: getDarkMode() })
    this.loadData()
  },

  loadData() {
    const app = getApp<IAppOption>()
    const sd = app.globalData.studyData
    const streak = calcStreak(sd.checkInDates)

    // Correct/wrong from reading & listening
    // 口径统一在 utils/stats.ts：A/B/C 三节都算，听力两种答案形态都认。
    // 原先这里只认顶层 correctAnswers + ans.cAnswers，导致 24 套重建听力被整段跳过。
    const getStats = () => {
      const r = countReading(readingsIndex as any[], sd.readingAnswers)
      const l = countListening(listeningData as any[], sd.listeningAnswers)
      return { correct: r.correct + l.correct, total: r.total + l.total }
    }
    const stats = getStats()
    const totalItems = stats.total
    const accuracy = totalItems > 0 ? Math.round(stats.correct / totalItems * 100) : 0

    // Calendar
    const now = new Date(), year = now.getFullYear(), month = now.getMonth() + 1
    const daysInMonth = new Date(year, month, 0).getDate()
    const firstDay = new Date(year, month - 1, 1).getDay()
    const cells: { day: number | null; level: number; isToday: boolean }[] = []
    for (let i = 0; i < firstDay; i++) cells.push({ day: null, level: 0, isToday: false })
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      const checked = sd.checkInDates.includes(dateStr)
      const lv = checked ? (d === now.getDate() ? 3 : (sd.todayActivity && sd.todayActivity.date === dateStr ? 2 : 1)) : 0
      cells.push({ day: d, level: lv, isToday: d === now.getDate() })
    }
    const calRows: typeof cells[] = []
    for (let i = 0; i < cells.length; i += 7) {
      const row = cells.slice(i, i + 7)
      while (row.length < 7) row.push({ day: null, level: 0, isToday: false })
      calRows.push(row)
    }

    // Achievements
    const totalQ = stats.total
    const achievements = [
      { emoji: '🔥', name: '连续 7 天', unlocked: streak >= 7 },
      { emoji: '🎯', name: '100 题', unlocked: totalQ >= 100 },
      { emoji: '💯', name: '正确率 >80%', unlocked: totalQ > 0 && stats.correct / totalQ >= 0.8 },
      { emoji: '⭐', name: '30 天', unlocked: streak >= 30 },
    ]

    this.setData({
      streak, totalItems: totalQ, accuracy, monthDays: sd.checkInDates.filter(d => d.startsWith(`${year}-${String(month).padStart(2, '0')}`)).length,
      calendar: calRows, achievements, monthLabel: `${year}年${month}月`,
    })
  },

  goPage(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string
    wx.navigateTo({ url })
  },
})
