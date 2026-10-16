// studyData 的结构校验。
//
// 为什么需要它：
//   * settings.importData 原来是 `{ ...studyData, ...JSON.parse(content) }`，**不做任何校验**。
//     导入 `123` 展开合并无效果，却照样弹"数据已恢复！"（假成功）；
//     导入 `{"dailyGoal":null}` 后，设置页 onLoad 取 `dailyGoal.listen` 直接 TypeError；
//     `{"favoriteSentenceIds":123}` 让例句页对数字调 .indexOf 崩溃。
//   * app.ts 启动合并只兜底了 hardSentences / readingAnswers 两个字段，
//     "存在但类型错误"的字段会原样穿透，所以旧数据里的坏字段在启动时也治不好。
//
// 所以把 schema 收在这里一处，导入和启动合并共用——两处各写一份判据早晚会漂移，
// 这个项目已经因此栽过（见 LESSONS.md #63/#66）。
//
// 校验策略是"**丢弃坏字段，保留好字段**"，不是"一处坏就整体拒绝"：
// 备份里一条记录格式不对，不该让用户丢掉整份数据。被丢弃的字段会回报给调用方。

export interface ISanitizeResult {
  /** 只包含通过校验的字段 */
  data: Partial<IStudyData>
  /** 通过的字段名 */
  accepted: string[]
  /** 被丢弃的字段名（带原因或丢弃项数） */
  rejected: string[]
}

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// 数组字段：逐个元素校验，留下合法的，丢掉坏的（而不是整段丢弃）。
function pickArray<T>(v: unknown, ok: (x: unknown) => x is T): { value: T[]; dropped: number } | null {
  if (!Array.isArray(v)) return null
  const value = v.filter(ok) as T[]
  return { value, dropped: v.length - value.length }
}

const numArray = (v: unknown) => pickArray<number>(v, isNum)
const strArray = (v: unknown) => pickArray<string>(v, isStr)

// 对象数组：按字段逐条校验。
function recordArray<T>(v: unknown, ok: (x: Record<string, unknown>) => boolean): { value: T[]; dropped: number } | null {
  if (!Array.isArray(v)) return null
  const value = v.filter((x) => isObj(x) && ok(x)) as T[]
  return { value, dropped: v.length - value.length }
}

// Record<number, V>：键必须是数字串，值按 ok 校验。
function numKeyedRecord<V>(
  v: unknown,
  ok: (x: unknown) => boolean
): { value: Record<number, V>; dropped: number } | null {
  if (!isObj(v)) return null
  const value: Record<number, V> = {}
  let dropped = 0
  for (const k of Object.keys(v)) {
    const key = Number(k)
    const val = (v as Record<string, unknown>)[k]
    if (!isFinite(key) || !ok(val)) { dropped++; continue }
    value[key] = val as V
  }
  return { value, dropped }
}

// ---- 各字段的形状 ----

const isTranslationRecord = (r: Record<string, unknown>) =>
  isNum(r.id) && isStr(r.userAnswer) && isNum(r.score) && isStr(r.reference) && isStr(r.date) &&
  isObj(r.dimensions) &&
  isNum((r.dimensions as Record<string, unknown>).vocabulary) &&
  isNum((r.dimensions as Record<string, unknown>).grammar) &&
  isNum((r.dimensions as Record<string, unknown>).semantics) &&
  isNum((r.dimensions as Record<string, unknown>).expression) &&
  (r.suggestions === undefined || isStr(r.suggestions))

const isWritingRecord = (r: Record<string, unknown>) => isNum(r.id) && isNum(r.score) && isStr(r.date)

const isHardSentence = (r: Record<string, unknown>) =>
  isNum(r.passageId) && isNum(r.sentenceIndex) && isStr(r.text) && isStr(r.passageTitle)

const isVocabWord = (r: Record<string, unknown>) =>
  isStr(r.word) && isStr(r.definition) &&
  (r.phonetic === undefined || isStr(r.phonetic)) &&
  (r.source === undefined || isStr(r.source)) &&
  (r.status === undefined || isStr(r.status)) &&
  (r.correctStreak === undefined || isNum(r.correctStreak))

const isReadingAnswer = (x: unknown) => {
  if (!isObj(x)) return false
  if (!isObj(x.blankAnswers)) return false
  if (!Array.isArray(x.usedFlags)) return false
  const blanks = x.blankAnswers as Record<string, unknown>
  for (const k of Object.keys(blanks)) if (!isStr(blanks[k])) return false
  if (x.matchAnswers !== undefined) {
    if (!isObj(x.matchAnswers)) return false
    for (const k of Object.keys(x.matchAnswers as Record<string, unknown>)) {
      if (!isStr((x.matchAnswers as Record<string, unknown>)[k])) return false
    }
  }
  if (x.cAnswers !== undefined) {
    if (!isObj(x.cAnswers)) return false
    for (const k of Object.keys(x.cAnswers as Record<string, unknown>)) {
      if (!isStr((x.cAnswers as Record<string, unknown>)[k])) return false
    }
  }
  return true
}

const isCustomSentence = (r: Record<string, unknown>) =>
  isNum(r.id) && isStr(r.english) && isStr(r.chinese) && isStr(r.topic) &&
  Array.isArray(r.keywords) && (r.keywords as unknown[]).every(isStr)

const isDailyGoal = (v: unknown) =>
  isObj(v) && isNum(v.listen) && isNum(v.sentence) && isNum(v.translation) && isNum(v.writing)

const isTodayActivity = (v: unknown) =>
  isObj(v) && isStr(v.date) && isNum(v.listen) && isNum(v.sentence) &&
  isNum(v.translation) && isNum(v.writing) && isNum(v.total)

// 字段名 → 校验器。校验器返回 null 表示"形状不对，丢弃"。
const VALIDATORS: { [field: string]: (v: unknown) => { value: unknown; dropped?: number } | null } = {
  completedListens: (v) => numArray(v),
  masteredSentences: (v) => numArray(v),
  favoriteSentenceIds: (v) => numArray(v),
  checkInDates: (v) => strArray(v),
  translationRecords: (v) => recordArray(v, isTranslationRecord),
  writingRecords: (v) => recordArray(v, isWritingRecord),
  hardSentences: (v) => recordArray(v, isHardSentence),
  vocabWords: (v) => recordArray(v, isVocabWord),
  customSentences: (v) => recordArray(v, isCustomSentence),
  readingAnswers: (v) => numKeyedRecord(v, isReadingAnswer),
  listeningAnswers: (v) =>
    numKeyedRecord(v, (x): x is Record<number, number> => {
      if (!isObj(x)) return false
      return Object.keys(x).every((k) => isFinite(Number(k)) && isNum((x as Record<string, unknown>)[k]))
    }),
  dailyGoal: (v) => (isDailyGoal(v) ? { value: v } : null),
  todayActivity: (v) => (isTodayActivity(v) ? { value: v } : null),
}

/** 校验一份（可能来自备份文件的）studyData，只保留形状正确的字段。 */
export function sanitizeStudyData(raw: unknown): ISanitizeResult {
  const data: Record<string, unknown> = {}
  const accepted: string[] = []
  const rejected: string[] = []

  if (!isObj(raw)) {
    return { data: {}, accepted, rejected: ['(整份数据不是对象)'] }
  }

  for (const field of Object.keys(VALIDATORS)) {
    if (!(field in raw)) continue // 没带的字段不算错，由调用方用默认值补
    const out = VALIDATORS[field]((raw as Record<string, unknown>)[field])
    if (!out) { rejected.push(field); continue }
    data[field] = out.value
    accepted.push(out.dropped ? field + '(丢弃 ' + out.dropped + ' 项)' : field)
  }

  // 备份里出现了本 App 不认识的字段：不算错，但也不写进去。
  for (const field of Object.keys(raw)) {
    if (!(field in VALIDATORS)) rejected.push(field + '(未知字段)')
  }

  return { data: data as Partial<IStudyData>, accepted, rejected }
}

/** 把校验过的数据合并到现有 studyData 上，返回完整对象。 */
export function mergeStudyData(base: IStudyData, raw: unknown): { data: IStudyData; accepted: string[]; rejected: string[] } {
  const r = sanitizeStudyData(raw)
  return { data: { ...base, ...r.data }, accepted: r.accepted, rejected: r.rejected }
}

/** 句子 id 的清理：删掉指向不存在句子的孤儿 id。 */
export function pruneSentenceIds(ids: number[], existing: Set<number>): number[] {
  return ids.filter((id) => existing.has(id))
}
