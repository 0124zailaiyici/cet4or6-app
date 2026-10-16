import { doCheckIn, calcStreak, isCheckedInToday, getTodayActivity } from '../../utils/checkin'
import { applyTheme, getDarkMode } from '../../utils/theme'

const API_BASE = (() => { try { return wx.getStorageSync('api_base') || 'https://zailaiyici.xyz/cet4' } catch(_) { return 'https://zailaiyici.xyz/cet4' } })()

function getStatusBarHeight(): number {
  try { return wx.getSystemInfoSync().statusBarHeight || 0 } catch { return 0 }
}

interface IHomeData {
  greeting: string
  checkedIn: boolean
  streak: number
  darkMode: boolean
  missionTitle: string
  missionSub: string
  missionBtn: string
  /**
   * 任务的**显式**标识（`checkin` / `listen` / `sentence` / `translation` / `writing` / `done`）。
   *
   * `doMission` 原先靠 `missionTitle.includes('句子')` 之类的子串匹配来决定跳哪一页，
   * 而"读一个句子"和"听一个句子"都含"句子"，`includes('句子')` 先命中，于是
   * **句子任务会被送到听力页**。路由必须用标识，不能用展示文案。
   */
  missionKey: string
  dailyEn: string
  dailyZh: string
  dailyPlaying: boolean
  todayListen: number
  todaySentence: number
  todayTrans: number
  todayWrite: number
  statusBarHeight: number
}

interface IHomeMethods {
  goTo(e: WechatMiniprogram.TouchEvent): void
  handleCheckIn(): void
  refresh(): void
  doMission(): void
  playDailySentence(): void
  quickListen(): void
  quickVocab(): void
  quickReading(): void
}

// Pool of daily sentences
const DAILY_SENTENCES = [
  { en: '"The center of American automobile innovation has moved 2,000 miles away."', zh: '美国汽车创新中心已经转移了 2000 英里。' },
  { en: '"It is a mistake to simply equate longevity with issues of old age."', zh: '把长寿简单地等同于老年问题是个错误。' },
  { en: '"Longer lives have implications for all of life, not just the end of it."', zh: '更长的寿命对整个人生都有影响，不仅仅是生命的终点。' },
  { en: '"Options are more valuable the longer they can be held."', zh: '选择权能持有越久就越有价值。' },
  { en: '"If many people are living for longer, then this will result in an inevitable redesign of work and life."', zh: '如果很多人的寿命更长，工作和生活将不可避免地重新设计。' },
  { en: '"A multi-stage life will have profound changes not just in how you manage your career, but also in your approach to life."', zh: '多阶段生活不仅会深刻改变你的职业管理方式，也会改变你的人生态度。' },
  { en: '"Being self-aware, investing in broader networks of friends, and being open to new ideas will become even more crucial skills."', zh: '自我认知、拓展朋友圈、对新想法保持开放，将成为更关键的技能。' },
  { en: '"Current life structures, career paths, and social norms are out of tune with the emerging reality of longer lifespans."', zh: '当前的生活结构、职业道路和社会规范与寿命延长的新现实格格不入。' },
]

let dailyPick: number | null = null
let _dailyCtx: WechatMiniprogram.InnerAudioContext | null = null

Page<IHomeData, IHomeMethods>({
  data: {
    greeting: '',
    checkedIn: false,
    streak: 0,
    darkMode: false,
    missionTitle: '开始学习',
    missionSub: '今天第一件事，从这里开始',
    missionBtn: '开始',
    missionKey: '',
    dailyEn: '',
    dailyZh: '',
    dailyPlaying: false,
    todayListen: 0,
    todaySentence: 0,
    todayTrans: 0,
    todayWrite: 0,
    statusBarHeight: 0,
  },

  onLoad() {
    this.setData({ statusBarHeight: getStatusBarHeight() })
    this.refresh()
  },

  onShow() {
    this.refresh()
  },

  refresh() {
    applyTheme(getDarkMode())
    const hour = new Date().getHours()
    let greeting = '晚上好 🌙'
    if (hour < 12) greeting = '早上好 🌤'
    else if (hour < 18) greeting = '下午好 ☀️'

    const app = getApp<IAppOption>()
    const sd = app.globalData.studyData
    const today = getTodayActivity()
    const checkedIn = isCheckedInToday()
    const streak = calcStreak(sd.checkInDates)
    const todayListen = today.listen || 0
    const todaySentence = today.sentence || 0
    const todayTrans = today.translation || 0
    const todayWrite = today.writing || 0

    // Mission recommendation —— 目标取自设置页的「学习目标」`dailyGoal`。
    //
    // 原先这里写死 `today.listen === 0` 之类的判断，**从不读 dailyGoal**，
    // 于是设置页调每日目标没有任何效果（设了等于没设）。
    // 现在按 dailyGoal 判断"今天的目标完成没有"，并把进度放进副标题，
    // 用户能直接看到自己设的目标在生效。
    const goal = sd.dailyGoal || { listen: 1, sentence: 5, translation: 1, writing: 1 }
    let missionKey = 'done'
    let missionTitle = '休息一下 🌟'
    let missionSub = '今天任务都完成了，真棒！'
    let missionBtn = '继续'
    if (!checkedIn) {
      missionKey = 'checkin'
      missionTitle = '打个卡'
      missionSub = '今天还没打卡，花 3 秒开始吧'
      missionBtn = '去打卡'
    } else if (todayListen < goal.listen) {
      missionKey = 'listen'
      missionTitle = '听一段真题'
      missionSub = `今日听力 ${todayListen}/${goal.listen}，练一段就够`
      missionBtn = '去听力'
    } else if (todaySentence < goal.sentence) {
      missionKey = 'sentence'
      missionTitle = '读几个句子'
      missionSub = `今日句子 ${todaySentence}/${goal.sentence}，在语境里记单词`
      missionBtn = '去句子'
    } else if (todayTrans < goal.translation) {
      missionKey = 'translation'
      missionTitle = '翻一段话'
      missionSub = `今日翻译 ${todayTrans}/${goal.translation}，中译英练手感`
      missionBtn = '去翻译'
    } else if (todayWrite < goal.writing) {
      missionKey = 'writing'
      missionTitle = '写一篇作文'
      missionSub = `今日写作 ${todayWrite}/${goal.writing}，动笔才有手感`
      missionBtn = '去写作'
    }

    // Daily sentence (pick once per session)
    if (dailyPick === null) dailyPick = Math.floor(Math.random() * DAILY_SENTENCES.length)
    const ds = DAILY_SENTENCES[dailyPick]

    this.setData({
      greeting,
      checkedIn,
      streak,
      darkMode: getDarkMode(),
      missionTitle,
      missionSub,
      missionBtn,
      missionKey,
      dailyEn: ds.en,
      dailyZh: ds.zh,
      todayListen,
      todaySentence,
      todayTrans,
      todayWrite,
    })
  },

  goTo(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string
    if (url.includes('vocab') || url.includes('settings') || url.includes('profile') || url.includes('statistics')) {
      wx.switchTab({ url })
    } else {
      wx.navigateTo({ url })
    }
  },

  handleCheckIn() {
    const streak = doCheckIn('daily')
    this.setData({ checkedIn: true, streak })
    wx.showToast({ title: `打卡成功！连续 ${streak} 天`, icon: 'success' })
    this.refresh()
  },

  doMission() {
    // 按显式的 `missionKey` 路由。原先靠 `missionTitle.includes('句子')` 之类的
    // 子串匹配，而"读一个句子"和"听一个句子"都含"句子"，`includes('句子')` 先命中，
    // 于是句子任务被送到听力页。路由要用标识，不能用展示文案。
    switch (this.data.missionKey) {
      case 'checkin': this.handleCheckIn(); break
      case 'listen': wx.navigateTo({ url: '/pages/listening/listening' }); break
      case 'sentence': wx.navigateTo({ url: '/pages/sentences/sentences' }); break
      case 'translation': wx.navigateTo({ url: '/pages/translation/translation' }); break
      case 'writing': wx.navigateTo({ url: '/pages/writing/writing' }); break
      default: break
    }
  },

  playDailySentence() {
    if (this.data.dailyPlaying) {
      if (_dailyCtx) { _dailyCtx.stop(); _dailyCtx.destroy(); _dailyCtx = null }
      this.setData({ dailyPlaying: false })
      return
    }
    const text = this.data.dailyEn.replace(/['"]/g, '')
    this.setData({ dailyPlaying: true })
    _dailyCtx = wx.createInnerAudioContext()
    _dailyCtx.obeyMuteSwitch = false
    _dailyCtx.autoplay = true
    _dailyCtx.src = `${API_BASE}/tts?text=${encodeURIComponent(text)}&lang=en`
    _dailyCtx.onEnded(() => { if (_dailyCtx) { _dailyCtx.destroy(); _dailyCtx = null }; this.setData({ dailyPlaying: false }) })
    _dailyCtx.onError(() => { if (_dailyCtx) { _dailyCtx.destroy(); _dailyCtx = null }; this.setData({ dailyPlaying: false }) })
  },

  quickListen() { wx.navigateTo({ url: '/pages/listening/listening' }) },
  quickVocab() { wx.switchTab({ url: '/pages/vocab/vocab' }) },
  quickReading() { wx.navigateTo({ url: '/packageReading/pages/reading/reading' }) },
})
