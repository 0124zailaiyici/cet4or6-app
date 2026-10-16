/**
 * 模拟考作答的"边写边存"。
 *
 * 背景：`exam-writing` / `exam-translation` 原来**只在点「保存」时才写 storage**，
 * 而「返回」按钮是干巴巴一个 `navigateBack` —— 于是：
 *   * **写完直接点「返回」，内容就没了**（最常见，用户根本不会想到要按保存）
 *   * 倒计时到点时 `exam.ts` 自动交卷，读到的还是上一次保存的旧内容，**尾巴丢掉**
 *
 * 这里做两件事：
 *   1. 输入时**防抖**落盘（默认 400ms）—— 不每敲一个字都写 storage，避免输入卡顿
 *   2. 提供 `flushDraft()`，在 返回 / 页面卸载 / 切后台 时**立刻**落盘
 */
const DRAFT_DELAY = 400

type Field = 'writingAnswers' | 'translationAnswers'

let timer: ReturnType<typeof setTimeout> | null = null
let pending: { field: Field; id: number; text: string } | null = null

/** 真正写存储。返回是否写了。 */
export function saveDraft(field: Field, id: number, text: string): boolean {
  if (!id) return false
  const app = getApp<IAppOption>()
  const sd = app.globalData.studyData as any
  if (!sd[field]) sd[field] = {}
  sd[field][id] = text
  try {
    wx.setStorageSync('studyData', sd)
  } catch (err) {
    // 单键 1MB 上限等：草稿存不下不该让页面崩，但也不能一声不吭
    console.error('[draft] 保存作答失败:', err)
    return false
  }
  return true
}

/** 防抖落盘：连续输入时只有最后一次真正写。 */
export function scheduleDraft(field: Field, id: number, text: string): void {
  pending = { field, id, text }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { flushDraft() }, DRAFT_DELAY)
}

/** 立刻落盘并取消待处理的定时器。没有待写内容时返回 false。 */
export function flushDraft(): boolean {
  if (timer) { clearTimeout(timer); timer = null }
  const p = pending
  pending = null
  if (!p) return false
  return saveDraft(p.field, p.id, p.text)
}