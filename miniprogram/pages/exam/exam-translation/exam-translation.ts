import translationsData from '../../../data/translations'
import { applyTheme, getDarkMode } from '../../../utils/theme'
import { examSetToSource } from '../../../utils/stats'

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
    this.setData({ answer: e.detail.value })
  },

  save() {
    if (!this.data.item) { wx.showToast({ title: '本套暂无翻译题目', icon: 'none' }); return }
    if (!this.data.answer.trim()) { wx.showToast({ title: '请先翻译', icon: 'none' }); return }
    const app = getApp<IAppOption>()
    const sd = app.globalData.studyData as any
    if (!sd.translationAnswers) sd.translationAnswers = {}
    sd.translationAnswers[this.data.item && this.data.item.id || 0] = this.data.answer
    wx.setStorageSync('studyData', sd)
    wx.showToast({ title: '已保存', icon: 'success' })
    wx.navigateBack()
  },

  goBack() { wx.navigateBack() },
})
