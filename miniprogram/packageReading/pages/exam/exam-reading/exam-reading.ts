import readingsData from '../../../data/readings'
import { applyTheme, getDarkMode } from '../../../../utils/theme'
import { readingIdsForSet } from '../../../../utils/stats'

Page({
  data: {
    passages: [] as any[],
    setLabel: '',
    missing: false,
    darkMode: false,
  },

  onLoad(options?: Record<string, string | undefined>) {
    applyTheme(getDarkMode())
    this.setData({ darkMode: getDarkMode() })
    const app = getApp<IAppOption>()
    const rData = readingsData as any[]
    // 必须按**当前套题**取阅读篇目。原先写死 rData.slice(0, 4)（只对 2019062 特判），
    // 于是不管选哪一套，这里都打开同一批前 4 篇文章，而交卷只按该套的 readingIds 评分，
    // 用户答的题和评分的题对不上，阅读分直接是 0。规则与 exam.ts 共用 readingIdsForSet。
    // 套题号优先取 query 参数（exam.ts 的 goReading 会带上）：全局 examSet 在 submitExam
    // 里被清成 ''，于是结果页点「阅读」会算出空列表、显示"暂无阅读篇目"（死按钮）。
    const setId = String((options && options.setId) || app.globalData.examSet || '')
    const ids = readingIdsForSet(rData, setId)
    const passages = ids.map((id: number) => rData.find((r: any) => r.id === id)).filter(Boolean)
    const m = /^(\d{4})(\d{2})(\d)$/.exec(setId)
    this.setData({
      passages,
      missing: passages.length === 0,
      setLabel: m ? `${m[1]}年${m[2]}月 第${m[3]}套` : '',
    })
  },

  select(e: any) {
    const id = e.currentTarget.dataset.id
    const type = e.currentTarget.dataset.type
    const map: any = { A: 'exam-reading-a', B: 'exam-reading-b', C: 'exam-reading-c' }
    const page = map[type]
    if (page) wx.navigateTo({ url: `/packageReading/pages/exam/${page}/${page}?id=${id}` })
  },

  goBack() { wx.navigateBack() },
})
