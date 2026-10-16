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
//
// ⚠️ 一条硬规则（血的教训，见 LESSONS.md #78）：
// **不认识的字段必须原样保留，绝不能丢。**
// 因为 app.ts 启动时会 `{...defaults, ...sanitize(raw).data}` 并把结果**写回存储**，
// 所以"净化时丢掉某个字段" = "下次启动永久删除这个字段"。曾经因此一次性删掉了
// 三份用户数据：
//   * `writingAnswers` / `translationAnswers`：模拟考写作/翻译页写的作答，当时既没在
//     IStudyData 里声明、也没有校验器，被当成"未知字段"丢掉了
//   * `listeningAnswers` 里交过卷的那一套：记录里混着 `submitted`/`score`/`totalScore`
//     几个记账键，而校验器要求**所有键都是数字**，于是整条被丢弃
//   * 模拟考"没打开过的篇目"写下的裸阅读记录（只有记账字段，没有 blankAnswers/usedFlags）
// 结论：净化器只能**保守地放宽**，不能激进地收紧；"不认识"和"坏了"必须区别对待
// （不认识的保留并提示，坏了的才丢）。

export interface ISanitizeResult {
  /** 只包含通过校验的字段，外加原样保留的未知字段 */
  data: Partial<IStudyData>
  /** 通过的字段名 */
  accepted: string[]
  /** 形状不对、被丢弃的字段名（调用方会用默认值补上） */
  rejected: string[]
  /** 本 App 不认识、但被**原样保留**的字段名（只提示，不丢数据） */
  unknown: string[]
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

// 阅读作答记录。
//
// **不再要求 `blankAnswers` / `usedFlags` 必须存在**：模拟考对"这次没打开过的篇目"
// 会写一条只有记账字段的裸记录（`exam.ts:273-278` 的 `{submitted, score, totalScore}`），
// 要求字段齐全会把整条丢掉 —— 而 app.ts 会把净化结果写回存储，那就是永久删掉
// 用户的考试记录。现在的策略与数组字段一致：形状不对的**键**丢掉，这条记录本身保留。
// 页面侧对缺失字段都有兜底（`reading.ts:237-288` 的 `saved && saved.xxx || {}`、
// `exam.ts:187/256` 的 `|| {}`），所以缺字段不会崩。
const isReadingAnswer = (x: unknown) => {
  if (!isObj(x)) return false
  const rec = x as Record<string, unknown>
  if (rec.blankAnswers !== undefined) {
    if (!isObj(rec.blankAnswers)) return false
    const blanks = rec.blankAnswers as Record<string, unknown>
    for (const k of Object.keys(blanks)) if (!isStr(blanks[k])) return false
  }
  for (const field of ['matchAnswers', 'cAnswers']) {
    const m = rec[field]
    if (m === undefined) continue
    if (!isObj(m)) return false
    const mm = m as Record<string, unknown>
    for (const k of Object.keys(mm)) if (!isStr(mm[k])) return false
  }
  if (rec.usedFlags !== undefined && !Array.isArray(rec.usedFlags)) return false
  return true
}

// 听力作答记录（题号 → 选项下标）。
//
// 记录里除了答案，模拟考还会塞进几个**记账键**：`submitted` / `score` / `totalScore`
// （见 `exam.ts:296-300`）。原先要求"所有键都是数字"，于是**交过卷的那一套整条被丢弃**
// —— 用户的模拟考听力成绩重启即失。现在只严格校验答案键，记账键按已知形状放行，
// 其它不认识的键也保留（不认识 ≠ 坏了）。
const isListeningAnswer = (x: unknown) => {
  if (!isObj(x)) return false
  const rec = x as Record<string, unknown>
  for (const k of Object.keys(rec)) {
    const val = rec[k]
    if (isFinite(Number(k))) {
      if (!isNum(val)) return false
      continue
    }
    if (k === 'submitted') {
      if (typeof val !== 'boolean') return false
      continue
    }
    if (k === 'score' || k === 'totalScore') {
      if (!isNum(val)) return false
      continue
    }
    // 不认识的记账键：保留，不因为多了一个键就丢掉整条作答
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
  listeningAnswers: (v) => numKeyedRecord(v, isListeningAnswer),
  // H7 迁移的保管箱，形状与 listeningAnswers 相同（见 typings 里的说明）
  listeningAnswersLegacy: (v) => numKeyedRecord(v, isListeningAnswer),
  // 模拟考写作/翻译页写的作答（`exam-writing.ts:44` / `exam-translation.ts:44`）。
  // 这两个字段原先**既没在 IStudyData 里声明、也没有校验器**，于是被当成"未知字段"
  // 丢掉 —— 用户写的作文和翻译重启即失。现在补上声明与校验器。
  // 键是题目 id（数字），值是用户输入（字符串）。
  writingAnswers: (v) => numKeyedRecord<string>(v, isStr),
  translationAnswers: (v) => numKeyedRecord<string>(v, isStr),
  dailyGoal: (v) => (isDailyGoal(v) ? { value: v } : null),
  todayActivity: (v) => (isTodayActivity(v) ? { value: v } : null),
}

/**
 * schema 覆盖的字段名清单。
 *
 * 导出它是为了让门禁 `tools/verify_schema_coverage.js` 能拿它和"代码里实际写入
 * studyData 的字段"做比对：**schema 一旦落后于代码，就会静默删用户数据**
 * （见文件头注释里那三次事故），所以这条必须由机器守着，不能靠人记得同步。
 */
export const STUDY_DATA_FIELDS: string[] = Object.keys(VALIDATORS)

/** 校验一份（可能来自备份文件的）studyData，只保留形状正确的字段。 */
export function sanitizeStudyData(raw: unknown): ISanitizeResult {
  const data: Record<string, unknown> = {}
  const accepted: string[] = []
  const rejected: string[] = []
  const unknown: string[] = []

  if (!isObj(raw)) {
    return { data: {}, accepted, rejected: ['(整份数据不是对象)'], unknown }
  }

  for (const field of Object.keys(VALIDATORS)) {
    if (!(field in raw)) continue // 没带的字段不算错，由调用方用默认值补
    const out = VALIDATORS[field]((raw as Record<string, unknown>)[field])
    if (!out) { rejected.push(field); continue }
    data[field] = out.value
    accepted.push(out.dropped ? field + '(丢弃 ' + out.dropped + ' 项)' : field)
  }

  // 本 App 不认识的字段：**原样保留**（只记进 unknown 供提示）。
  //
  // 这里绝对不能 `continue`。调用方（app.ts / settings.importData）会把净化结果写回
  // 存储，所以"不认识的字段不写进去" = "下次启动永久删除"。踩过的坑见文件头注释。
  // "不认识"只说明这份 schema 落后于代码，不说明数据坏了。
  for (const field of Object.keys(raw)) {
    if (field in VALIDATORS) continue
    data[field] = (raw as Record<string, unknown>)[field]
    unknown.push(field)
  }

  return { data: data as Partial<IStudyData>, accepted, rejected, unknown }
}

/** 把校验过的数据合并到现有 studyData 上，返回完整对象。 */
export function mergeStudyData(base: IStudyData, raw: unknown): { data: IStudyData; accepted: string[]; rejected: string[]; unknown: string[] } {
  const r = sanitizeStudyData(raw)
  return { data: { ...base, ...r.data }, accepted: r.accepted, rejected: r.rejected, unknown: r.unknown }
}

/** 句子 id 的清理：删掉指向不存在句子的孤儿 id。 */
export function pruneSentenceIds(ids: number[], existing: Set<number>): number[] {
  return ids.filter((id) => existing.has(id))
}
