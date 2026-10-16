import sentencesData from '../../data/sentences'
import { applyTheme, getDarkMode } from '../../utils/theme'

interface ISentence {
  id: number
  english: string
  chinese: string
  keywords: string[]
  topic: string
}

interface IHardSentence {
  passageId: number
  sentenceIndex: number
  text: string
  passageTitle: string
}

interface IFavoritesData {
  tab: number
  tabs: string[]
  favSentences: (ISentence & { mastered: boolean })[]
  hardListens: IHardSentence[]
  scrollTop: number
  darkMode: boolean
}

interface IFavoritesMethods {
  onSwitchTab(e: WechatMiniprogram.TouchEvent): void
  removeFavorite(e: WechatMiniprogram.TouchEvent): void
  removeHard(e: WechatMiniprogram.TouchEvent): void
  gotoSentence(e: WechatMiniprogram.TouchEvent): void
  goToListening(e: WechatMiniprogram.TouchEvent): void
  refresh(): void
}

Page<IFavoritesData, IFavoritesMethods>({
  data: {
    tab: 0,
    tabs: ['⭐ 收藏句子', '❗ 难句记录'],
    favSentences: [],
    hardListens: [],
    scrollTop: 0,
    darkMode: false,
  },

  onShow() {
    applyTheme(getDarkMode())
    const app = getApp<IAppOption>()
    this.setData({ darkMode: app.globalData.darkMode })
    this.refresh()
  },

  refresh() {
    const app = getApp<IAppOption>()
    const all = sentencesData as ISentence[]
    const favIds = app.globalData.studyData.favoriteSentenceIds
    const idSet = new Set(favIds)
    const masteredIds = app.globalData.studyData.masteredSentences || []
    const masteredSet = new Set(masteredIds)

    const favSentences = all
      .filter(s => idSet.has(s.id))
      .reverse()
      // `_key` 是给 WXML 的 wx:key 用的：**wx:key 不求值表达式**，
// 原来写的 `wx:key="passageId + '-' + sentenceIndex"` 等于没写；
// 而且 ISentence 上根本没有 passageId/sentenceIndex（那是 IHardSentence 的字段），
// 所以那个 key 是双重无效的。句子 id 本身就是唯一的，直接用它。
      .map(s => ({ ...s, mastered: masteredSet.has(s.id), _key: 's' + s.id }))

    this.setData({
      favSentences,
      hardListens: app.globalData.studyData.hardSentences || [],
    })
  },

  removeHard(e: WechatMiniprogram.TouchEvent) {
    const idx = e.currentTarget.dataset.index as number
    const app = getApp<IAppOption>()
    const h = app.globalData.studyData.hardSentences
    if (!h || idx < 0 || idx >= h.length) return
    wx.showModal({
      title: '移除难句',
      content: '确定移除此难句记录吗？',
      success: (res) => {
        if (res.confirm) {
          h.splice(idx, 1)
          wx.setStorageSync('studyData', app.globalData.studyData)
          this.refresh()
          wx.showToast({ title: '已移除难句', icon: 'none' })
        }
      }
    })
  },

  onSwitchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as number
    this.setData({ tab, scrollTop: 0 })
  },

  removeFavorite(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as number
    const app = getApp<IAppOption>()
    const ids = app.globalData.studyData.favoriteSentenceIds
    wx.showModal({
      title: '取消收藏',
      content: '确定取消收藏这个句子吗？',
      success: (res) => {
        if (res.confirm) {
          const idx = ids.indexOf(id)
          if (idx !== -1) ids.splice(idx, 1)
          wx.setStorageSync('studyData', app.globalData.studyData)
          this.refresh()
          wx.showToast({ title: '已取消收藏', icon: 'none' })
        }
      }
    })
  },

  gotoSentence(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as number
    wx.navigateTo({ url: `/pages/sentences/sentences?id=${id}` })
  },

  goToListening(e: WechatMiniprogram.TouchEvent) {
    const passageId = e.currentTarget.dataset.passageid as number
    wx.navigateTo({ url: `/pages/listening/listening?passageId=${passageId}` })
  },
})
