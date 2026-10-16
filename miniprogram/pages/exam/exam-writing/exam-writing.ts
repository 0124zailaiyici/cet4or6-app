import writingsData from '../../../data/writings'
import { applyTheme, getDarkMode } from '../../../utils/theme'
import { examSetToSource } from '../../../utils/stats'

Page({
  data: {
    prompt: null as any,
    answer: '',
    missing: false,
    setLabel: '',
    darkMode: false,
  },

  onLoad(options?: Record<string, string | undefined>) {
    applyTheme(getDarkMode())
    this.setData({ darkMode: getDarkMode() })
    const app = getApp<IAppOption>()
    // 必须按**当前套题**取写作题，不能写死 writings[0]：
    // 那样不管从哪一套进模拟考，看到的都是同一条老练习数据，与当前套题无关。
    // 套题号优先取 query 参数（exam.ts 的 goWriting 会带上），全局 examSet 只作兜底。
    const setId = String((options && options.setId) || app.globalData.examSet || '')
    const src = examSetToSource(setId)
    const writings = writingsData as any[]
    const prompt = (src && writings.find((w: any) => w.source === src)) || null
    const saved = ((app.globalData.studyData as any).writingAnswers || {})[prompt && prompt.id || 0] || ''
    const m = /^(\d{4})(\d{2})(\d)$/.exec(setId)
    this.setData({
      prompt,
      answer: saved,
      missing: !prompt,
      setLabel: m ? `${m[1]}年${m[2]}月 第${m[3]}套` : '',
    })
  },

  onInput(e: any) {
    this.setData({ answer: e.detail.value })
  },

  save() {
    if (!this.data.prompt) { wx.showToast({ title: '本套暂无写作题目', icon: 'none' }); return }
    if (!this.data.answer.trim()) { wx.showToast({ title: '请先写内容', icon: 'none' }); return }
    const app = getApp<IAppOption>()
    const sd = app.globalData.studyData as any
    if (!sd.writingAnswers) sd.writingAnswers = {}
    sd.writingAnswers[this.data.prompt && this.data.prompt.id || 0] = this.data.answer
    wx.setStorageSync('studyData', sd)
    wx.showToast({ title: '已保存', icon: 'success' })
    wx.navigateBack()
  },

  goBack() { wx.navigateBack() },
})
