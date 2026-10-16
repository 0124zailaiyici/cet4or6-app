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
  listeningAnswersLegacy: {} as Record<number, Record<number, number>>,
  writingAnswers: {} as Record<number, string>,
  translationAnswers: {} as Record<number, string>,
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
//
// ⚠️ 写回存储这一步是**破坏性**的：`{...defaults, ...data}` 里没有的东西就永久没了。
// 所以 sanitizeStudyData 必须保证"不认识的字段原样保留"（见 utils/backup.ts 的说明），
// 否则这里每启动一次就删一次用户数据 —— 真的发生过，一次删掉三份（见 LESSONS.md #78）。
let startupRejected: string[] = []
let startupMigrated = 0

/**
 * 旧听力作答的键空间迁移（H7）。
 *
 * `listeningAnswers[套号]` 这张表被三种读法共用：
 *   * 练习页**历史版本**按**页索引**写（实测 29 套里 26 套整体偏移 1）
 *   * 模拟考按**题号**写
 *   * 统计页按**题号**读
 * 旧记录里两种键混在一起，而且**无法可靠区分**（页索引 0..24 与题号 1..25 大幅重叠）。
 * 猜错的代价是把分数算得更乱，所以这里**不猜**：
 *   * 带记账键（`submitted` / `score` / `totalScore`）的**确定**是模拟考记录 → 留下。
 *     顺手删掉键 `0`：题号从 1 开始，键 0 只可能是页索引。
 *   * 其余**原样搬进** `listeningAnswersLegacy`：不参与任何计算，但一个字节都不丢。
 * 这样统计和模拟考立刻不再被旧键污染，数据也仍可人工找回
 * （原则同 LESSONS.md #78：宁可留着不认识的，也不能丢）。
 */
function quarantineLegacyListeningAnswers(sd: IStudyData): number {
  const src = (sd.listeningAnswers || {}) as Record<number, Record<string, unknown>>
  const legacy = (sd.listeningAnswersLegacy || {}) as Record<number, Record<number, number>>
  let moved = 0
  for (const k of Object.keys(src)) {
    const pid = Number(k)
    const rec = src[pid]
    if (!rec || typeof rec !== 'object') continue
    const isExam = rec.submitted !== undefined || rec.score !== undefined || rec.totalScore !== undefined
    if (isExam) { delete rec[0]; continue }
    legacy[pid] = rec as Record<number, number>
    delete src[pid]
    moved++
  }
  sd.listeningAnswersLegacy = legacy
  return moved
}

function loadStudyData(): IStudyData {
  let stored: unknown
  try {
    stored = wx.getStorageSync('studyData')
  } catch (_) {
    stored = undefined
  }
  if (!stored) return { ...defaults }
  const { data, rejected, unknown } = sanitizeStudyData(stored)
  startupRejected = rejected
  if (rejected.length) {
    // 不弹窗打扰用户，但留一条日志便于排查
    console.warn('[studyData] 启动校验丢弃了字段:', rejected.join(', '))
  }
  if (unknown.length) {
    // 不认识 ≠ 坏了：这些字段被原样保留，只是本版本的 schema 没覆盖
    console.warn('[studyData] 启动校验遇到未声明的字段（已原样保留）:', unknown.join(', '))
  }
  const sd = { ...defaults, ...data }
  // 迁移本身也不许把启动搞挂（它要搬 listeningAnswersLegacy，数据形状可能出乎意料）
  try {
    startupMigrated = quarantineLegacyListeningAnswers(sd)
  } catch (err) {
    console.error('[studyData] 旧听力作答迁移失败（已跳过，数据未动）:', err)
    startupMigrated = 0
  }
  if (startupMigrated > 0) {
    console.warn('[studyData] 迁移了 ' + startupMigrated + ' 条键空间无法归类的旧听力作答 → listeningAnswersLegacy（未删除）')
  }
  return sd
}

/**
 * 启动路径上的 storage 读写一律吞异常。
 *
 * "打不开了"最典型的原因就是 onLaunch 里抛了未捕获异常 —— 而 storage 是最容易抛的地方
 * （单键 1MB 上限、配额、开发者工具缓存异常…）。启动阶段任何一次读写失败都**不该**
 * 让整个小程序起不来：失败就退回默认值并留日志。
 */
function safeGet(key: string): unknown {
  try {
    return wx.getStorageSync(key)
  } catch (err) {
    console.error('[app] 读取 ' + key + ' 失败，退回默认值:', err)
    return ''
  }
}

function safeSet(key: string, value: unknown): void {
  try {
    wx.setStorageSync(key, value)
  } catch (err) {
    console.error('[app] 写入 ' + key + ' 失败（不影响启动）:', err)
  }
}

App<IAppOption>({
  globalData: {
    userInfo: undefined,
    darkMode: !!safeGet('darkMode'),
    examDeadline: 0,
    examSet: '',
    studyData: loadStudyData()
  },
  onLaunch() {
    const studyData = wx.getStorageSync('studyData')
    if (!studyData) {
      safeSet('studyData', this.globalData.studyData)
    } else if (startupRejected.length || startupMigrated > 0) {
      // 只有**真的有坏字段被丢弃**、或**真的迁移了旧数据**时才写回。
      // 注意：`startupUnknown`（未声明的字段）不触发写回 —— 它们已经被原样保留，
      // 写回没有意义，而且任何"没必要的写回"都是潜在的破坏点。
      // 迁移这一步是**非破坏性**的：数据只是搬到 listeningAnswersLegacy，没有删除。
      safeSet('studyData', this.globalData.studyData)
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
