// 部署到公网后改成你的服务器地址：
// wx.setStorageSync('api_base', 'https://zailaiyici.xyz/cet4')
const API_BASE = (() => { try { return wx.getStorageSync('api_base') || 'https://zailaiyici.xyz/cet4' } catch(_) { return 'https://zailaiyici.xyz/cet4' } })()
function getToken(): string {
  try { return wx.getStorageSync('api_token') || '' } catch { return '' }
}
const API_TOKEN = getToken()
function hdrs(): Record<string, string> {
  const t = API_TOKEN || getToken()
  return t ? { 'Authorization': `Bearer ${t}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' }
}
function hdrsGet(): Record<string, string> {
  const t = API_TOKEN || getToken()
  return t ? { 'Authorization': `Bearer ${t}` } : {}
}

interface CorrectionResult {
  score: number
  dimensions?: {
    vocabulary: number
    grammar: number
    semantics: number
    expression: number
  }
  suggestions: string
  reference: string
}

interface WritingResult {
  score: number
  dimensions: {
    content: number
    structure: number
    language: number
  }
  suggestions: string
  reference: string
}

/**
 * AI 返回值的**形状**归一化 —— 放在这里因为 api.ts 就是"AI 契约"的归属地。
 *
 * 为什么必须有：`backup.ts` 的 `isTranslationRecord` 要求 dimensions 里
 * vocabulary/grammar/semantics/expression **四个都是数字**，`isStr` 要求
 * suggestions / reference 是字符串。而页面原来只判断 `if (ai.dimensions)` 就采信 ——
 * AI 一旦回了别的形状（把作文的 content/structure/language 给了翻译、
 * 数字变成字符串 "85"、字段缺失），坏形状会被**原样存进 storage**，
 * 然后在**下次启动**的校验里被 recordArray 静默 filter 掉
 * → 用户的一条翻译记录凭空消失，而且全程没有一句报错。
 *
 * 所以在边界上挡住：形状不对返回 null，调用方回退到本地评分。
 */
export function pickDims<T extends string>(raw: unknown, keys: readonly T[]): Record<T, number> | null {
  if (!raw || typeof raw !== 'object') return null
  const src = raw as Record<string, unknown>
  const out = {} as Record<T, number>
  for (const k of keys) {
    const v = src[k]
    const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
    // 缺一个就整体不可信 —— 不拼半份，让调用方回退到本地分
    if (!isFinite(n)) return null
    out[k] = Math.max(0, Math.min(100, Math.round(n)))
  }
  return out
}

/** 只接受非空字符串；数字 / 对象 / 空串一律当"没给" */
export function pickStr(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() !== '' ? raw : null
}

/** 翻译的四项、作文的三项，与 backup.ts 的校验器一一对应 */
export const TRANSLATION_DIMS = ['vocabulary', 'grammar', 'semantics', 'expression'] as const
export const WRITING_DIMS = ['content', 'structure', 'language'] as const

function request<T>(url: string, data: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}${url}`,
      method: 'POST',
      data,
      header: hdrs(),
      success: (res) => {
        if (res.statusCode === 200) {
          resolve(res.data as T)
        } else {
          reject(new Error(`服务器错误 ${res.statusCode}`))
        }
      },
      fail: (err) => {
        reject(new Error(`请求失败: ${err.errMsg}`))
      },
    })
  })
}

export function correctTranslation(chinese: string, userAnswer: string) {
  return request<CorrectionResult>('/correct_translation', { chinese, userAnswer })
}

export function correctWriting(prompt: string, userAnswer: string) {
  return request<WritingResult>('/correct_writing', { prompt, userAnswer })
}

export function teachSentence(pattern: string, userSentence?: string) {
  return request<{ explanation: string }>('/teach_sentence', { pattern, userSentence })
}

export function lookupWord(word: string): Promise<any> {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}/dictionary?word=${encodeURIComponent(word)}`,
      method: 'GET',
      timeout: 8000,
      success: (res) => {
        if (res.statusCode === 200) resolve(res.data)
        else reject(new Error(`查询失败 ${res.statusCode}`))
      },
      fail: (err) => reject(new Error(`请求失败: ${err.errMsg}`)),
    })
  })
}

export function aiTranslateWord(word: string): Promise<{ chinese: string }> {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}/dictionary/ai?word=${encodeURIComponent(word)}`,
      method: 'GET',
      header: hdrsGet(),
      success: (res) => {
        if (res.statusCode === 200) resolve(res.data as { chinese: string })
        else reject(new Error(`翻译失败 ${res.statusCode}`))
      },
      fail: (err) => reject(new Error(`请求失败: ${err.errMsg}`)),
    })
  })
}

export function aiFullDict(word: string): Promise<any> {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}/dictionary/ai?word=${encodeURIComponent(word)}&full=true`,
      method: 'GET',
      header: hdrsGet(),
      success: (res) => {
        if (res.statusCode === 200) resolve(res.data)
        else reject(new Error(`AI词典失败 ${res.statusCode}`))
      },
      fail: (err) => reject(new Error(`请求失败: ${err.errMsg}`)),
    })
  })
}

export function correctParagraph(prompt: string, userAnswer: string) {
  return request<{ score: number; dimensions: { coherence: number; content: number; language: number }; suggestions: string }>('/correct_paragraph', { prompt, userAnswer })
}

export interface GeneratedSentence {
  english: string
  chinese: string
  keywords: string[]
  topic: string
}

export function generateSentence(params: { word?: string; topic?: string; count?: number }) {
  return request<GeneratedSentence[]>('/generate_sentence', params)
}

export function parseSentences(text: string) {
  return request<GeneratedSentence[]>('/parse_sentences', { text })
}

export function translateText(text: string): Promise<{ chinese: string }> {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}/translate?text=${encodeURIComponent(text)}`,
      method: 'GET',
      header: hdrsGet(),
      success: (res) => { if (res.statusCode === 200) resolve(res.data as { chinese: string }); else reject(new Error(`翻译失败 ${res.statusCode}`)) },
      fail: (err) => reject(new Error(`请求失败: ${err.errMsg}`)),
    })
  })
}

export function translateTextBatch(texts: string[]): Promise<{ results: string[] }> {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}/translate_batch`,
      method: 'POST',
      data: { texts },
      header: hdrs(),
      success: (res) => { if (res.statusCode === 200) resolve(res.data as { results: string[] }); else reject(new Error(`批量翻译失败 ${res.statusCode}`)) },
      fail: (err) => reject(new Error(`请求失败: ${err.errMsg}`)),
    })
  })
}

export function checkHealth(): Promise<{ status: string; apiKey: boolean }> {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}/health`,
      method: 'GET',
      timeout: 2000,
      success: (res) => {
        if (res.statusCode === 200) resolve(res.data as { status: string; apiKey: boolean })
        else reject(new Error(`health check failed: ${res.statusCode}`))
      },
      fail: (err) => reject(err),
    })
  })
}
