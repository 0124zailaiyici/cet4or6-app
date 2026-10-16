/// <reference path="./types/index.d.ts" />

/** AI 生成 / 粘贴导入的句子。id 由客户端分配，与静态 data/sentences.ts 的 id 不重叠 */
interface ICustomSentence {
  id: number
  english: string
  chinese: string
  keywords: string[]
  topic: string
}

interface IStudyData {
  completedListens: number[]
  todayActivity: { date: string; listen: number; sentence: number; translation: number; writing: number; total: number }
  vocabWords: { word: string; phonetic: string; definition: string; source: string; status: string; correctStreak: number }[]
  masteredSentences: number[]
  translationRecords: { id: number; userAnswer: string; score: number; dimensions: { vocabulary: number; grammar: number; semantics: number; expression: number }; reference: string; suggestions?: string; date: string }[]
  writingRecords: { id: number; score: number; date: string }[]
  checkInDates: string[]
  favoriteSentenceIds: number[]
  hardSentences: { passageId: number; sentenceIndex: number; text: string; passageTitle: string }[]
  readingAnswers: Record<number, { blankAnswers: Record<string, string>; usedFlags: boolean[]; matchAnswers?: Record<number, string>; cAnswers?: Record<number, string> }>
  listeningAnswers: Record<number, Record<number, number>>
  /**
   * H7 迁移的"保管箱"：键空间无法可靠归类的旧听力作答，**原样保留**在这里。
   *
   * 历史版本的练习页按**页索引**写 `listeningAnswers`，模拟考按**题号**写，
   * 统计页按**题号**读 —— 两种键在同一张表里且大幅重叠，无法区分。
   * 猜错的代价是把分数算得更乱，所以启动时把"确定不是模拟考记录"的那些
   * 原样搬到这里：不参与任何计算，但一个字节都不丢。
   */
  listeningAnswersLegacy: Record<number, Record<number, number>>
  /**
   * 模拟考写作页的作答（题目 id → 用户输入）。
   *
   * 这两个字段原先只以 `(studyData as any).writingAnswers` 的形式存在，
   * **既没在这里声明、也没在 utils/backup.ts 的 VALIDATORS 里**，于是被启动校验
   * 当成"未知字段"丢掉 —— 用户写的作文和翻译重启即失。声明成**必填**，
   * 这样以后新增构造 studyData 的地方，编译器都会逼你补上。
   */
  writingAnswers: Record<number, string>
  /** 模拟考翻译页的作答（题目 id → 用户输入） */
  translationAnswers: Record<number, string>
  customSentences: ICustomSentence[]
  dailyGoal: {
    listen: number
    sentence: number
    translation: number
    writing: number
  }
}

interface IAppOption {
  globalData: {
    userInfo?: any
    darkMode: boolean
    studyData: IStudyData
    examDeadline: number
    examSet: string
  }
  userInfoReadyCallback?: WechatMiniprogram.GetUserInfoSuccessCallback,
}