import { getDarkMode, toggleDarkMode } from '../../utils/theme'
import { mergeStudyData } from '../../utils/backup'

interface ISettingsData {
  listen: number
  sentence: number
  translation: number
  writing: number
  darkMode: boolean
  version: string
  cacheSize: string
}

interface ISettingsMethods {
  change(e: WechatMiniprogram.TouchEvent): void
  toggleDark(): void
  clearCache(): void
  getCacheSize(): string
  goReminder(): void
  goFeedback(): void
  exportData(): void
  importData(): void
}

Page<ISettingsData, ISettingsMethods>({
  data: {
    listen: 1,
    sentence: 5,
    translation: 1,
    writing: 1,
    darkMode: false,
    version: '1.0.0',
    cacheSize: '',
  },

  onLoad() {
    const app = getApp<IAppOption>()
    const g = app.globalData.studyData.dailyGoal
    this.setData({
      listen: g.listen, sentence: g.sentence, translation: g.translation, writing: g.writing,
      darkMode: getDarkMode(),
      cacheSize: this.getCacheSize(),
    })
  },

  onShow() {
    this.setData({ darkMode: getDarkMode() })
  },

  change(e: WechatMiniprogram.TouchEvent) {
    const field = e.currentTarget.dataset.field as string
    const delta = Number(e.currentTarget.dataset.delta)
    const key = field as 'listen' | 'sentence' | 'translation' | 'writing'
    const val = Math.max(0, this.data[key] + delta)

    const app = getApp<IAppOption>()
    app.globalData.studyData.dailyGoal[key] = val
    wx.setStorageSync('studyData', app.globalData.studyData)
    this.setData({ [key]: val })
  },

  toggleDark() {
    const newVal = toggleDarkMode()
    this.setData({ darkMode: newVal })
    wx.showToast({ title: newVal ? '已切换暗黑模式' : '已切换浅色模式', icon: 'none' })
  },

  getCacheSize(): string {
    try {
      const info = wx.getStorageInfoSync()
      const kb = Math.round(info.currentSize)
      return kb > 1024 ? `${(kb / 1024).toFixed(1)}MB` : `${kb}KB`
    } catch (_) {
      return ''
    }
  },

  clearCache() {
    wx.showModal({
      title: '清除学习数据',
      content: '将清除学习记录、背词进度、收藏与成就，此操作不可撤销。服务器地址等设置会保留。',
      confirmText: '确认清除',
      success: (res) => {
        if (res.confirm) {
          // 只清**学习数据**，保留服务器地址等配置。
          //
          // 原先用 `wx.clearStorageSync()` 无差别清空，除了学习数据还一并删掉：
          //   - `api_base` / `api_token`：下次启动悄悄回退到默认服务器
          //   - `darkMode`：被强制写回 false（本函数末尾又 setStorageSync('darkMode', false)）
          //   - `hasGuided`：重新弹一次引导页
          // 做法是先把要保留的键读出来、清空、再写回。这样以后新增的**学习类** key
          // 会自动被清掉，不需要维护一张迟早会过期的白名单。
          const KEEP = ['api_base', 'api_token', 'hasGuided', 'darkMode']
          const kept: Record<string, any> = {}
          for (const k of KEEP) {
            const v = wx.getStorageSync(k)
            if (v !== '' && v !== undefined && v !== null) kept[k] = v
          }
          try {
            wx.clearStorageSync()
          } catch (_) {}
          for (const k of Object.keys(kept)) wx.setStorageSync(k, kept[k])

          const app = getApp<IAppOption>()
          app.globalData.studyData = {
            completedListens: [],
            masteredSentences: [],
            translationRecords: [],
            writingRecords: [],
            checkInDates: [],
            favoriteSentenceIds: [],
            hardSentences: [],
            readingAnswers: {},
            listeningAnswers: {},
            listeningAnswersLegacy: {},
            writingAnswers: {},
            translationAnswers: {},
            customSentences: [],
            todayActivity: { date: '', listen: 0, sentence: 0, translation: 0, writing: 0, total: 0 },
            vocabWords: [],
            dailyGoal: { listen: 1, sentence: 5, translation: 1, writing: 1 },
          }
          wx.setStorageSync('studyData', app.globalData.studyData)
          // darkMode 已在 KEEP 里保住，这里只同步页面显示，不再写死 false。
          // cacheSize 也改成重新量一次（原先写死 '0KB'，实际未必是 0）。
          const g = app.globalData.studyData.dailyGoal
          this.setData({
            cacheSize: this.getCacheSize(),
            darkMode: getDarkMode(),
            listen: g.listen, sentence: g.sentence, translation: g.translation, writing: g.writing,
          })
          wx.showToast({ title: '已清除学习数据', icon: 'success' })
        }
      },
    })
  },

  goReminder() {
    wx.navigateTo({ url: '/pages/reminder/reminder' })
  },

  goFeedback() {
    wx.navigateTo({ url: '/pages/feedback/feedback' })
  },

  exportData() {
    const app = getApp<IAppOption>()
    const json = JSON.stringify(app.globalData.studyData, null, 2)
    try {
      const fs = wx.getFileSystemManager()
      // 文件名用**本地日期**。原先用 toISOString()，那是 UTC，中国晚上 8 点以后
      // 导出的文件名会写成"明天"。
      const d = new Date()
      const pad = (n: number) => (n < 10 ? '0' + n : String(n))
      const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      // 扩展名必须是 .json：内容是 JSON，而且导入侧只认 .json/.txt。
      // 原先导出 .txt、导入只认 .json，导致"自己导出的备份自己恢复不了"。
      const fileName = `cet4_backup_${today}.json`
      const filePath = `${wx.env.USER_DATA_PATH}/${fileName}`
      fs.writeFileSync(filePath, json, 'utf-8')
      ;(wx as any).shareFileMessage({ filePath, fileName })
      wx.showToast({ title: '发送备份到文件传输助手', icon: 'none' })
    } catch (e) {
      wx.setClipboardData({ data: json })
      wx.showToast({ title: '已复制到剪贴板', icon: 'success' })
    }
  },

  importData() {
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      success: (res) => {
        const file = res.tempFiles[0]
        // 兼容历史备份：老版本导出的是 .txt（内容本来就是 JSON），
        // 所以两种都收，否则用户手里已有的备份仍然恢复不了。
        const lower = String(file.name || '').toLowerCase()
        if (!lower.endsWith('.json') && !lower.endsWith('.txt')) {
          wx.showToast({ title: '请选择 .json 备份文件', icon: 'none' })
          return
        }

        let parsed: unknown
        try {
          const fs = wx.getFileSystemManager()
          parsed = JSON.parse(fs.readFileSync(file.path, 'utf-8') as string)
        } catch (_) {
          wx.showToast({ title: '文件不是有效的 JSON', icon: 'none' })
          return
        }

        // 逐字段校验后再合并。原先直接 `{...studyData, ...data}`，于是
        //   - 导入 123 / null 也弹"数据已恢复！"（假成功，什么都没变）
        //   - 导入 {"dailyGoal":null} 会让设置页下次打开直接崩
        //   - 导入 {"favoriteSentenceIds":123} 会让例句页崩
        const app = getApp<IAppOption>()
        const { data, accepted, rejected } = mergeStudyData(app.globalData.studyData, parsed)
        if (accepted.length === 0) {
          wx.showToast({ title: '不是有效的备份文件，未改动数据', icon: 'none' })
          return
        }
        app.globalData.studyData = data
        wx.setStorageSync('studyData', data)
        // 导入后本页显示的目标数字要跟着刷新（原先不刷新，用户看到的是导入前的值）
        // 这里的 || 兜底是防御性的：mergeStudyData 保证 dailyGoal 合法，
        // 但用户可见的事件处理函数不该有未捕获异常路径。
        const g = data.dailyGoal || { listen: 1, sentence: 5, translation: 1, writing: 1 }
        this.setData({ listen: g.listen, sentence: g.sentence, translation: g.translation, writing: g.writing })
        wx.showToast({
          title: rejected.length
            ? `已恢复 ${accepted.length} 项，忽略 ${rejected.length} 项`
            : `已恢复 ${accepted.length} 项`,
          icon: 'none',
        })
      },
    })
  },
})
