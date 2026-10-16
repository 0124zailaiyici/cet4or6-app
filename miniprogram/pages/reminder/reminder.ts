import { applyTheme, getDarkMode } from '../../utils/theme'

/**
 * 微信「服务通知」的订阅模板 ID。
 *
 * ⚠️ 必须先在**微信公众平台 → 功能 → 订阅消息**里申请模板，把 ID 填到这里，
 * 订阅才会真的生效。留空时页面会**明确说明"还差一步"并给出原因**，
 * 而不是像以前那样弹一个"已订阅 ✓"就完事。
 *
 * M20：这个文件以前**根本没有** `wx.requestSubscribeMessage`（全仓库都搜不到），
 * 却用 success 图标弹"已订阅晨间提醒"，而且三个开关一个都没存 ——
 * 关掉页面再进来全部复位，用户以为订阅好了，其实什么都不会发生。
 */
const SUBSCRIBE_TEMPLATE_ID = ''

const SETTINGS_KEY = 'reminderSettings'

interface IReminderSettings {
  morningSub: boolean
  eveningSub: boolean
  weeklySub: boolean
  morningTime: string
  eveningTime: string
}

Page({
  data: {
    morningTime: '7:30',
    eveningTime: '21:00',
    morningTimes: ['7:00', '7:30', '8:00', '8:30'],
    eveningTimes: ['19:00', '20:00', '21:00', '22:00'],
    morningSub: false,
    eveningSub: false,
    weeklySub: false,
    darkMode: false,
    /** 微信服务通知是否真的可用（即模板 ID 已配置） */
    pushAvailable: SUBSCRIBE_TEMPLATE_ID.length > 0,
  },

  onLoad() {
    let saved: Partial<IReminderSettings> = {}
    try { saved = (wx.getStorageSync(SETTINGS_KEY) || {}) as Partial<IReminderSettings> } catch (_) { saved = {} }
    this.setData({
      morningSub: !!saved.morningSub,
      eveningSub: !!saved.eveningSub,
      weeklySub: !!saved.weeklySub,
      morningTime: saved.morningTime || '7:30',
      eveningTime: saved.eveningTime || '21:00',
    })
  },

  onShow() {
    applyTheme(getDarkMode())
    this.setData({ darkMode: getDarkMode() })
  },

  /** 把偏好落到本机。原来这些开关关掉页面就全忘了。 */
  saveSettings() {
    const s: IReminderSettings = {
      morningSub: this.data.morningSub,
      eveningSub: this.data.eveningSub,
      weeklySub: this.data.weeklySub,
      morningTime: this.data.morningTime,
      eveningTime: this.data.eveningTime,
    }
    try {
      wx.setStorageSync(SETTINGS_KEY, s)
    } catch (err) {
      console.error('[reminder] 保存提醒偏好失败:', err)
      wx.showToast({ title: '保存失败，请重试', icon: 'none' })
    }
  },

  /**
   * 真正去申请订阅。resolve 表示"用户是否同意接收"。
   * 没配模板 ID 时**不假装成功**，而是明确告诉用户还差什么。
   */
  requestPush(): Promise<boolean> {
    return new Promise((resolve) => {
      if (!SUBSCRIBE_TEMPLATE_ID) {
        wx.showModal({
          title: '还差一步',
          content: '你的提醒偏好已保存在本机。但微信的「服务通知」需要先在公众平台申请订阅消息模板，'
            + '把模板 ID 填进 miniprogram/pages/reminder/reminder.ts 的 SUBSCRIBE_TEMPLATE_ID，才会真正推送。',
          showCancel: false,
        })
        resolve(false)
        return
      }
      const req = (wx as any).requestSubscribeMessage
      if (typeof req !== 'function') {
        wx.showToast({ title: '当前微信版本不支持订阅消息', icon: 'none' })
        resolve(false)
        return
      }
      req.call(wx, {
        tmplIds: [SUBSCRIBE_TEMPLATE_ID],
        success: (res: any) => {
          const ok = !!res && res[SUBSCRIBE_TEMPLATE_ID] === 'accept'
          wx.showToast({ title: ok ? '已开启通知' : '未开启通知（可稍后再试）', icon: ok ? 'success' : 'none' })
          resolve(ok)
        },
        fail: (err: any) => {
          console.error('[reminder] 订阅消息申请失败:', err)
          wx.showToast({ title: '订阅失败，请重试', icon: 'none' })
          resolve(false)
        },
      })
    })
  },

  async toggleMorning() {
    const next = !this.data.morningSub
    this.setData({ morningSub: next })
    if (next) await this.requestPush()
    this.saveSettings()
  },

  async toggleEvening() {
    const next = !this.data.eveningSub
    this.setData({ eveningSub: next })
    if (next) await this.requestPush()
    this.saveSettings()
  },

  async toggleWeekly() {
    const next = !this.data.weeklySub
    this.setData({ weeklySub: next })
    if (next) await this.requestPush()
    this.saveSettings()
  },

  setMorningTime(e: WechatMiniprogram.TouchEvent) {
    const t = e.currentTarget.dataset.time as string
    this.setData({ morningTime: t })
    this.saveSettings()
    wx.showToast({ title: '已设为 ' + t, icon: 'none' })
  },

  setEveningTime(e: WechatMiniprogram.TouchEvent) {
    const t = e.currentTarget.dataset.time as string
    this.setData({ eveningTime: t })
    this.saveSettings()
    wx.showToast({ title: '已设为 ' + t, icon: 'none' })
  },
})
