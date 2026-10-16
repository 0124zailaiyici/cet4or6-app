import translationsData from '../../../data/translations'
import { applyTheme, getDarkMode } from '../../../utils/theme'
import { examSetToSource } from '../../../utils/stats'
import { scheduleDraft, flushDraft } from '../../../utils/draft'

Page({
  data: {
    item: null as any,
    answer: '',
    missing: false,
    setLabel: '',
    darkMode: false,
  },

  onLoad(options?: Record<string, string | undefined>) {
    applyTheme(getDarkMode())
    this.setData({ darkMode: getDarkMode() })
    const app = getApp<IAppOption>()
    // 必须按**当前套题**取翻译题。原先是"第一个 source 含『真题』的"，
    // 那永远命中同一条老练习数据，与当前套题无关。
    // 套题号优先取 query 参数（exam.ts 的 goTranslation 会带上），全局 examSet 只作兜底。
    const setId = String((options && options.setId) || app.globalData.examSet || '')
    const src = examSetToSource(setId)
    const translations = (translationsData as any[]).filter((t: any) => t && t.chinese)
    const item = (src && translations.find((t: any) => t.source === src)) || null
    const saved = ((app.globalData.studyData as any).translationAnswers || {})[item && item.id || 0] || ''
    const m = /^(\d{4})(\d{2})(\d)$/.exec(setId)
    this.setData({
      item,
      answer: saved,
      missing: !item,
      setLabel: m ? `${m[1]}年${m[2]}月 第${m[3]}套` : '',
    })
  },

  onInput(e: any) {
    const text = e.detail.value
    this.setData({ answer: text })
    // 边写边存（防抖 400ms）：原来只有点「保存」才落盘，而「返回」是干巴巴的
    // navigateBack —— 用户写完直接点返回就白写了；倒计时到点自动交卷时，
    // exam.ts 读到的也是上一次保存的旧内容（尾巴丢掉）。
    if (this.data.item) scheduleDraft('translationAnswers', this.data.item.id, text)
  },

  /** 立刻落盘（返回 / 卸载 / 切后台时调用） */
  flushDraft() {
    flushDraft()
  },

  onHide() { this.flushDraft() },

  onUnload() { this.flushDraft() },

  save() {
    if (!this.data.item) { wx.showToast({ title: '本套暂无翻译题目', icon: 'none' }); return }
    if (!this.data.answer.trim()) { wx.showToast({ title: '请先翻译', icon: 'none' }); return }
    // 先把待处理的草稿落盘，避免「刚敲完就点保存」时被旧值覆盖
    flushDraft()
    const app = getApp<IAppOption>()
    const sd = app.globalData.studyData as any
    if (!sd.translationAnswers) sd.translationAnswers = {}
    sd.translationAnswers[this.data.item && this.data.item.id || 0] = this.data.answer
    wx.setStorageSync('studyData', sd)
    wx.showToast({ title: '已保存', icon: 'success' })
    wx.navigateBack()
  },

  goBack() {
    // 返回前先把草稿落盘 —— 不然用户写了半天，一点返回就全没了
    this.flushDraft()
    wx.navigateBack()
  },
})
