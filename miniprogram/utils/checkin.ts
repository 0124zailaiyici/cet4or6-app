function today(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function doCheckIn(activity?: string): number {
  const app = getApp<IAppOption>()
  const sd = app.globalData.studyData
  const t = today()

  // Check-in
  if (sd.checkInDates.indexOf(t) === -1) {
    sd.checkInDates.push(t)
  }

  // Today activity tracking
  if (!sd.todayActivity || sd.todayActivity.date !== t) {
    sd.todayActivity = { date: t, listen: 0, sentence: 0, translation: 0, writing: 0, total: 0 }
  }
  if (activity === 'listen') sd.todayActivity.listen++
  else if (activity === 'sentence') sd.todayActivity.sentence++
  else if (activity === 'translation') sd.todayActivity.translation++
  else if (activity === 'writing') sd.todayActivity.writing++
  if (activity) sd.todayActivity.total++
  wx.setStorageSync('studyData', sd)

  return calcStreak(sd.checkInDates)
}

export function getTodayActivity(): { listen: number; sentence: number; translation: number; writing: number; total: number } {
  const app = getApp<IAppOption>()
  const sd = app.globalData.studyData
  const t = today()
  if (sd.todayActivity && sd.todayActivity.date === t) {
    return sd.todayActivity
  }
  return { listen: 0, sentence: 0, translation: 0, writing: 0, total: 0 }
}

export function calcStreak(dates: string[]): number {
  if (dates.length === 0) return 0
  const sorted = [...dates].sort().reverse()
  let streak = 0
  const d = new Date()
  for (let i = 0; i < sorted.length; i++) {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    const expected = `${y}-${m}-${day}`
    if (sorted[i] === expected) {
      streak++
      d.setDate(d.getDate() - 1)
    } else {
      break
    }
  }
  return streak
}

export function isCheckedInToday(): boolean {
  const app = getApp<IAppOption>()
  return app.globalData.studyData.checkInDates.indexOf(today()) !== -1
}

/** `YYYY-MM-DD` → 天数序号。用 UTC 构造，避免夏令时/时区把相邻两天算成 23 或 25 小时。 */
function dayNo(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s))
  if (!m) return NaN
  return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000)
}

/**
 * **历史最长**连续打卡天数。
 *
 * 与 `calcStreak` 的区别：`calcStreak` 算的是"截至**今天**的连续"——今天没打卡就返回 0。
 * 统计页原先"累计学习天数"和"最长连续"两个标签都拿 `calcStreak` 当数据源，
 * 于是累计学过 100 天但今天没打卡的用户，两个数字都显示 0。
 */
export function calcMaxStreak(dates: string[]): number {
  if (!dates || dates.length === 0) return 0
  const days = [...new Set(dates)].map(dayNo).filter(n => !isNaN(n)).sort((a, b) => a - b)
  let best = 0, run = 0, prev = NaN
  for (const n of days) {
    run = (!isNaN(prev) && n - prev === 1) ? run + 1 : 1
    if (run > best) best = run
    prev = n
  }
  return best
}

export function getMonthDays(year: number, month: number): (number | null)[] {
  const first = new Date(year, month - 1, 1).getDay()
  const daysInMonth = new Date(year, month, 0).getDate()
  const cells: (number | null)[] = []
  for (let i = 0; i < first; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) cells.push(d)
  return cells
}
