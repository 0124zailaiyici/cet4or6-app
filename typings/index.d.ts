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