import type {
  AiLookupExtractedWord,
  AiMorphemePart,
  AiRelatedWord,
  AiSection,
  AiStoryLevel,
  AiStoryStyle,
  AiWordStructured,
  OverviewData,
  WordSense
} from '@shared/types'
import type { ChatMessage } from './aiClient'

export const AI_WORD_NOTE_PROMPT_VERSION = 2

function fmtSenses(senses: WordSense[]): string {
  if (!senses.length) return '（暂无本地释义）'
  return senses
    .slice(0, 4)
    .map((s) => `${s.p ? `${s.p} ` : ''}${s.i}`)
    .join('；')
}

export function buildWordNoteMessages(params: {
  word: string
  senses: WordSense[]
  confuse: string[]
  userContext?: string
}): ChatMessage[] {
  const ctxHint = params.userContext?.trim()
    ? `用户学习背景：${params.userContext.trim()}（专属例句请贴合此场景）。`
    : '专属例句优先贴合日常工作与真实沟通场景。'
  const confuseHint = params.confuse.length
    ? `词库提供的形近/易混词：${params.confuse.slice(0, 4).join(', ')}（请优先对比其中最容易混的 2 个）。`
    : '请自行挑选 2 个最常混淆的近义或形近词进行辨析。'

  return [
    {
      role: 'system',
      content:
        '你是精炼高效的中文英语词汇教练，运行在 420px 宽的桌面悬浮小卡中。【语言铁律】除英文单词、词组和例句本身外，全部解释、意象与辨析必须严格使用简体中文（严禁用英文写讲解）。请严格按指定二级标题（##）输出，简洁有画面感，总字数控制在 260~380 字以内，不要使用 Markdown 表格或多余开场白。'
    },
    {
      role: 'user',
      content: [
        `请深度解析英文单词：${params.word}`,
        `基础释义：${fmtSenses(params.senses)}`,
        confuseHint,
        ctxHint,
        '',
        '请严格按以下 6 个二级标题输出：',
        '## 核心意象',
        '用 1~2 句话讲透该词最底层的核心画面，串联起它的主要词义。',
        '',
        '## 构词与词源',
        '第一行（若有词根词缀拆分）严格用格式：构词：前缀-(中文义) + 词根(中文义) + -后缀(中文义) -> 核心义（若为原生不可拆基础词可省略此行）。',
        '第二行：用 1~2 句话说明拉丁/古法语词源演变与本义引申。',
        '',
        '## 固定搭配',
        '列出 2~3 个高频地道搭配，每行格式：- english phrase | 简明中文义',
        '',
        '## 同源词族',
        '列出 2~4 个高频派生词，词性请用英文缩写（如 n. / v. / adj. / adv.），每行格式：- word | n. | 简明中文义',
        '',
        '## 近义反义',
        '列出 1~2 个近义词和 1 个反义词（如有），每行格式：- 近义 | word | 简明中文义 或 - 反义 | word | 简明中文义',
        '',
        '## 场景例句',
        '给出 1 句贴合背景的地道英文例句，换行给出自然中文翻译。'
      ].join('\n')
    }
  ]
}

export function buildSentenceReviewMessages(params: {
  word: string
  senses: WordSense[]
  sentence: string
  userContext?: string
}): ChatMessage[] {
  const ctxHint = params.userContext?.trim() ? `（用户场景：${params.userContext.trim()}）` : ''
  return [
    {
      role: 'system',
      content:
        '你是地道英语写作教练，擅长点评短句造句（允许用户中英混写）。除英文改写与搭配外，所有点评必须使用简体中文，紧凑直接、控制在 200 字以内，不要寒暄。'
    },
    {
      role: 'user',
      content: [
        `目标词：${params.word}（${fmtSenses(params.senses)}）${ctxHint}`,
        `用户造句：${params.sentence}`,
        '',
        '请按以下 3 个标题简短输出：',
        '## 用法点评',
        '指出目标词用得对不对、语法/搭配有无问题（如是中英混写直接帮补全）。',
        '',
        '## 地道表达',
        '- 日常版：<一句自然口语英文>',
        '- 正式版：<一句职场/书面英文>',
        '',
        '## 关键搭配',
        '提炼 1~2 个该词最值得记住的固定搭配（英文 + 中文）。'
      ].join('\n')
    }
  ]
}

const STYLE_DESC: Record<AiStoryStyle, string> = {
  dialogue: '两人的真实日常英文短对话（带 A: / B: 角色）',
  tech: '科技与程序员工作场景微短文（如 Code Review、产品迭代、架构讨论）',
  workplace: '简洁地道的职场沟通邮件或工作纪要',
  exam: '雅思 / 考研 / 自考风格的凝练阅读短文',
  story: '有画面感和轻微反转的轻松微故事'
}

const LEVEL_DESC: Record<AiStoryLevel, string> = {
  easy: '基础易懂（A2–B1，句式简短清晰）',
  medium: '标准自然（B1–B2，兼顾地道搭配与流畅度）',
  hard: '进阶凝练（C1，表达丰富自然）'
}

export function buildStoryMessages(params: {
  words: Array<{ w: string; meaning?: string }>
  style: AiStoryStyle
  level: AiStoryLevel
  userContext?: string
}): ChatMessage[] {
  const wordList = params.words
    .slice(0, 20)
    .map((x) => (x.meaning ? `${x.w} (${x.meaning})` : x.w))
    .join('、')
  const ctxHint = params.userContext?.trim()
    ? `可适当融入用户背景：${params.userContext.trim()}。`
    : ''

  return [
    {
      role: 'system',
      content:
        '你是擅长语境记词的英文微短文作者。把给定目标词自然串联成一篇读起来顺畅、有情节的短文，不要生硬堆砌。必须严格按指定标题输出，不要有多余前言。'
    },
    {
      role: 'user',
      content: [
        `目标词（共 ${params.words.length} 个，请尽量全部自然用到）：${wordList}`,
        `体裁风格：${STYLE_DESC[params.style]}`,
        `难度水平：${LEVEL_DESC[params.level]}`,
        ctxHint,
        '',
        '请严格按以下 3 个二级标题输出：',
        '## 标题',
        '简短英文标题（不超过 8 个词）',
        '',
        '## 英文短文',
        '110~160 词英文正文，分 2~3 个短段落，不要加星号加粗标记（客户端会自动高亮目标词）。',
        '',
        '## 中文译文',
        '与英文短文自然对应的流畅中文翻译。'
      ].join('\n')
    }
  ]
}

export function buildContextLookupMessages(params: {
  text: string
  focusWord?: string
  userContext?: string
}): ChatMessage[] {
  const clean = params.text.trim()
  const isSingleWord =
    clean.split(/\s+/).length <= 2 && clean.length <= 36 && !/[.!?。]/.test(clean)
  const ctxHint = params.userContext?.trim() ? `用户背景：${params.userContext.trim()}。` : ''

  if (isSingleWord) {
    return [
      {
        role: 'system',
        content: '你是桌面词典精讲助手，回答紧凑精准、控制在 220 字以内，不要多余寒暄。'
      },
      {
        role: 'user',
        content: [
          `请精讲英文词/短语：${clean}`,
          ctxHint,
          '',
          '请按以下标题输出：',
          '## 精准释义',
          '给出最核心的词性与中文义项，以及一句话底层画面。',
          '',
          '## 高频搭配与例句',
          '给出 2 个常见搭配和 1 个实用双语例句。',
          '',
          '## 可收录词汇',
          `- ${clean} | <最精炼的中文释义（15字内）>`
        ].join('\n')
      }
    ]
  }

  return [
    {
      role: 'system',
      content:
        '你是桌面英文阅读与代码文档精讲助手，结合完整语境给出精准翻译与词汇拆解，回答紧凑不啰嗦。'
    },
    {
      role: 'user',
      content: [
        `待精讲英文内容：\n"""\n${clean.slice(0, 1200)}\n"""`,
        params.focusWord?.trim() ? `请重点解释其中的词/短语：${params.focusWord.trim()}` : '',
        ctxHint,
        '',
        '请按以下标题输出：',
        '## 语境意译',
        '结合上下文给出准确、自然的中文理解（如是报错/技术语境请用技术语言解释）。',
        '',
        '## 句式与难点',
        '用 2~3 条简短要点拆解句式结构、关键固定搭配或重点词在此句中的含义。',
        '',
        '## 可收录词汇',
        '提取 2~5 个最值得收藏的关键词或短语，每行严格格式：- english_word | 精炼中文释义（15字内）'
      ]
        .filter(Boolean)
        .join('\n')
    }
  ]
}

export function buildCoachMessages(params: {
  overview: OverviewData | null
  bookName: string
  learnedCount: number
  totalCount: number
  dailyGoal: number
  weakWords: Array<{ id: number; w: string; meaning?: string; mark: string }>
  favCount: number
  userContext?: string
}): ChatMessage[] {
  const weekLearn = params.overview?.week?.learnList || []
  const weekDur = params.overview?.week?.durationList || []
  const totalDur = params.overview?.week?.totalDurationNum ?? 0
  const weekSummary = weekLearn.length
    ? weekLearn
        .map(
          (d, i) =>
            `${d.date}:新学${d.learnNum}/复习${d.reviewNum}/${weekDur[i]?.duration ?? 0}分钟`
        )
        .join('；')
    : '（未登录或暂无云端周统计，仅基于本机进度分析）'

  const weakSummary = params.weakWords.length
    ? params.weakWords
        .slice(0, 25)
        .map(
          (x) =>
            `${x.w}(${x.mark === 'unknown' ? '不认识' : '模糊'}${x.meaning ? `:${x.meaning}` : ''})`
        )
        .join('、')
    : '（暂无明显模糊/不认识记录）'

  return [
    {
      role: 'system',
      content:
        '你是务实、鼓励型英语学习教练。基于脱敏学习数据给出简明复盘和可执行建议，总字数控制在 280~380 字，不要空泛说教。'
    },
    {
      role: 'user',
      content: [
        `当前词书：${params.bookName || '未选择词书'}（已学 ${params.learnedCount} / ${params.totalCount}，每日目标 ${params.dailyGoal} 词，收藏 ${params.favCount} 词）`,
        `近 7 天轨迹：${weekSummary}`,
        `历史累计时长：${totalDur} 分钟`,
        `高频卡壳/顽固词：${weakSummary}`,
        params.userContext?.trim() ? `用户背景：${params.userContext.trim()}` : '',
        '',
        '请按以下 3 个二级标题输出复盘：',
        '## 节奏诊断',
        '基于输入量、复习比和学习时长，2~3 句话客观评价本周节奏。',
        '',
        '## 薄弱词规律',
        '分析顽固词的共同特征（如抽象动词、形近词、熟词僻义或特定词缀）并给出突破提示。',
        '',
        '## 下周行动建议',
        '给出 2 条具体可落地的建议（如每日新学量调整、随身听/听写搭配策略）。'
      ]
        .filter(Boolean)
        .join('\n')
    }
  ]
}

// ---------------- Tolerant Markdown Section Parsers ----------------

export function stripThinkingTags(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .replace(/^```(?:markdown|md|text)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim()
}

export function parseMarkdownSections(raw: string): AiSection[] {
  const text = stripThinkingTags(raw).replace(/\r\n/g, '\n').trim()
  if (!text) return []
  const lines = text.split('\n')
  const sections: AiSection[] = []
  let currentTitle = ''
  let currentLines: string[] = []

  const flush = (): void => {
    const body = currentLines.join('\n').trim()
    if (currentTitle || body) {
      sections.push({ title: currentTitle || 'AI 解析', body })
    }
  }

  for (const line of lines) {
    const m =
      line.match(/^#{1,4}\s+(.+?)\s*$/) ||
      line.match(/^\*\*([^\n*]{2,24})\*\*\s*[:：]?\s*$/) ||
      line.match(/^【([^】]{2,20})】\s*$/)
    if (m) {
      if (currentTitle || currentLines.some((l) => l.trim())) {
        flush()
      }
      currentTitle = m[1].replace(/[*`]/g, '').trim()
      currentLines = []
    } else {
      currentLines.push(line)
    }
  }
  flush()
  return sections
}

export function extractFamilyWords(sections: AiSection[]): string[] {
  const famSec = sections.find((s) => /词族|派生/.test(s.title))
  if (!famSec) return []
  const words: string[] = []
  for (const line of famSec.body.split('\n')) {
    const m = line.match(/^[-*•\d.)\s]*\**([A-Za-z][A-Za-z'-]{1,28})\**/)
    if (m) {
      const w = m[1].trim()
      if (!words.some((x) => x.toLowerCase() === w.toLowerCase())) {
        words.push(w)
      }
    }
  }
  return words.slice(0, 6)
}

const ZH_POS_MAP: Array<[RegExp, string]> = [
  [/名词/, 'n.'],
  [/动词/, 'v.'],
  [/形容词/, 'adj.'],
  [/副词/, 'adv.'],
  [/连词/, 'conj.'],
  [/介词/, 'prep.'],
  [/代词/, 'pron.'],
  [/感叹词/, 'int.'],
  [/数词/, 'num.'],
  [/冠词/, 'art.']
]

function normalizePosBadge(raw: string): string {
  const clean = raw.trim()
  if (!clean) return ''
  if (/^[a-z]{1,6}\.?$/i.test(clean)) {
    const low = clean.toLowerCase()
    return low.endsWith('.') ? low : `${low}.`
  }
  const hits: string[] = []
  for (const [re, abbr] of ZH_POS_MAP) {
    if (re.test(clean) && !hits.includes(abbr)) hits.push(abbr)
  }
  if (hits.length && clean.length <= 10) return hits.slice(0, 2).join('/')
  return ''
}

function classifyMorphemeRole(token: string, idx: number, total: number): AiMorphemePart['role'] {
  const t = token.trim()
  if (/^-[aeiou]-$/i.test(t)) return 'connector'
  if (idx === 0 && t.endsWith('-') && total > 1 && t.length <= 8) return 'prefix'
  if (idx === total - 1 && t.startsWith('-') && total > 1) return 'suffix'
  if (t.startsWith('-') && !t.endsWith('-')) return 'suffix'
  return 'root'
}

export function extractStructuredWordData(sections: AiSection[]): AiWordStructured {
  const out: AiWordStructured = {}

  // 1. Morphemes & Etymology
  const etymSec = sections.find((s) => /构词|词源|拆解/.test(s.title))
  if (etymSec) {
    const lines = etymSec.body
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    const etymLines: string[] = []
    for (const line of lines) {
      const mMorph = line.match(/^(?:[-*•]\s*)?(?:\*\*)?构词(?:\*\*)?\s*[:：]\s*(.+)$/)
      if (mMorph && !out.morphemes) {
        const expr = mMorph[1].trim()
        const [lhs, rhs] = expr.split(/\s*(?:->|→|=>|=)\s*/)
        const rawTokens = lhs
          .split(/\s*\+\s*/)
          .map((t) => t.trim())
          .filter(Boolean)
        const parts: AiMorphemePart[] = []
        rawTokens.forEach((rawTok, idx) => {
          const mPart = rawTok.match(/^[*`]*([A-Za-z-]+)[*`]*\s*[（(]([^）)]+)[）)]$/)
          if (mPart) {
            const text = mPart[1].trim()
            const meaning = mPart[2].trim()
            const isConn = /^-[aeiou]-$/i.test(text) || /连接元音/.test(meaning)
            parts.push({
              text,
              meaning,
              role: isConn ? 'connector' : classifyMorphemeRole(text, idx, rawTokens.length)
            })
          }
        })
        if (parts.length >= 2) {
          // Ensure at least one part is tagged 'root'
          if (!parts.some((p) => p.role === 'root')) {
            const candidate = parts.find((p) => p.role !== 'connector') || parts[0]
            candidate.role = 'root'
          }
          out.morphemes = parts
          if (rhs?.trim()) {
            out.morphemeSummary = rhs.replace(/^[*`「『]+|[*`」』]+$/g, '').trim()
          }
          continue
        }
      }
      etymLines.push(line.replace(/^[-*•]\s*/, ''))
    }
    if (etymLines.length) {
      out.etymology = etymLines.join(' ').replace(/\*\*/g, '').trim()
    }
  }

  // 2. Collocations
  const collSec = sections.find((s) => /搭配|词组/.test(s.title))
  if (collSec) {
    const colls: Array<{ en: string; cn: string }> = []
    for (const rawLine of collSec.body.split('\n')) {
      const clean = rawLine.replace(/^[-*•\d.)\s]+/, '').trim()
      if (!clean) continue
      const parts = clean.split(/\s*[|｜]\s*|\s*[:：]\s*/)
      if (parts.length >= 2) {
        const en = parts[0].replace(/[*`]/g, '').trim()
        const cn = parts.slice(1).join(' ').replace(/[*`]/g, '').trim()
        if (en && /[A-Za-z]/.test(en) && cn) {
          colls.push({ en, cn })
        }
      }
    }
    if (colls.length) out.collocations = colls.slice(0, 5)
  }

  // 3. Derivatives (word family)
  const famSec = sections.find((s) => /词族|派生/.test(s.title))
  if (famSec) {
    const derivs: AiRelatedWord[] = []
    for (const rawLine of famSec.body.split('\n')) {
      const clean = rawLine.replace(/^[-*•\d.)\s]+/, '').trim()
      if (!clean) continue
      if (clean.includes('|') || clean.includes('｜')) {
        const cols = clean
          .split(/\s*[|｜]\s*/)
          .map((c) => c.replace(/[*`]/g, '').trim())
          .filter(Boolean)
        if (cols.length >= 2 && /^[A-Za-z][A-Za-z'-]{1,28}$/.test(cols[0])) {
          const posBadge = cols.length >= 3 ? normalizePosBadge(cols[1]) : ''
          if (posBadge) {
            derivs.push({
              word: cols[0],
              pos: posBadge,
              meaning: cols.slice(2).join(' ')
            })
          } else {
            derivs.push({ word: cols[0], meaning: cols.slice(1).join(' ') })
          }
          continue
        }
      }
      // Fallback for legacy format: word（n. 中文义）
      const mLeg = clean.match(
        /^[*`]*([A-Za-z][A-Za-z'-]{1,28})[*`]*\s*[（(]\s*(?:([a-z]{1,6})\.\s*)?([^）)]+)[）)]/i
      )
      if (mLeg) {
        derivs.push({
          word: mLeg[1].trim(),
          pos: mLeg[2]?.toLowerCase() || '',
          meaning: mLeg[3].trim()
        })
      }
    }
    if (derivs.length) out.derivatives = derivs.slice(0, 6)
  }

  // 4. Synonyms & Antonyms
  const relSec = sections.find((s) => /近义|反义|同义/.test(s.title))
  if (relSec) {
    const syns: AiRelatedWord[] = []
    const ants: AiRelatedWord[] = []
    for (const rawLine of relSec.body.split('\n')) {
      const clean = rawLine.replace(/^[-*•\d.)\s]+/, '').trim()
      if (!clean) continue
      const cols = clean
        .split(/\s*[|｜]\s*/)
        .map((c) => c.replace(/[*`]/g, '').trim())
        .filter(Boolean)
      if (cols.length >= 3 && /^[A-Za-z][A-Za-z' -]{1,32}$/.test(cols[1])) {
        const item: AiRelatedWord = { word: cols[1], meaning: cols.slice(2).join(' ') }
        if (/反义|ant/i.test(cols[0])) {
          ants.push(item)
        } else if (/近义|同义|syn/i.test(cols[0])) {
          syns.push(item)
        }
      }
    }
    if (syns.length) out.synonyms = syns.slice(0, 5)
    if (ants.length) out.antonyms = ants.slice(0, 4)
  }

  return out
}

export function parseStoryOutput(raw: string): {
  title: string
  english: string
  chinese: string
} {
  const cleaned = stripThinkingTags(raw).replace(/\r\n/g, '\n').trim()
  if (!cleaned) {
    return { title: 'Vocap Micro Story', english: '', chinese: '' }
  }

  const sections = parseMarkdownSections(cleaned)
  const titleSec = sections.find((s) => /标题|题目|title/i.test(s.title))
  const enSec = sections.find((s) =>
    /英文|english|正文|故事|短文|对话|邮件|阅读|story|dialogue|passage|text/i.test(s.title)
  )
  const zhSec = sections.find((s) => /中文|译文|翻译|chinese|translation/i.test(s.title))

  let title = (titleSec?.body.split('\n')[0] || '').replace(/^[*#"'`]+|[*#"'`]+$/g, '').trim()
  let english = (enSec?.body || '').replace(/\*\*/g, '').trim()
  let chinese = (zhSec?.body || '').trim()

  // Fallback: classify paragraphs by Latin vs CJK character dominance so non-standard model headings never produce an empty story
  if (!english) {
    const fallbackPool =
      sections.length > 0
        ? sections
            .filter((s) => s !== titleSec && s !== zhSec)
            .map((s) => s.body)
            .join('\n\n')
        : cleaned
    const paras = fallbackPool
      .replace(/\*\*/g, '')
      .split(/\n{2,}|\n/)
      .map((p) => p.trim())
      .filter((p) => p && !/^#{1,4}\s/.test(p))

    const enParas: string[] = []
    const zhParas: string[] = []
    for (const p of paras) {
      const latin = (p.match(/[A-Za-z]/g) || []).length
      const cjk = (p.match(/[\u4e00-\u9fff]/g) || []).length
      if (latin >= cjk && latin >= 4) {
        enParas.push(p)
      } else if (cjk > latin) {
        zhParas.push(p)
      }
    }

    if (!title && enParas.length >= 2 && enParas[0].length <= 72 && !/[.!?]$/.test(enParas[0])) {
      title = enParas.shift() || ''
    }
    english = enParas.join('\n\n').trim()
    if (!chinese && zhParas.length) {
      chinese = zhParas.join('\n\n').trim()
    }
  }

  if (!english) {
    english = cleaned.replace(/\*\*/g, '').trim()
  }

  return {
    title: title || 'Vocap Micro Story',
    english,
    chinese
  }
}

export function parseLookupExtractedWords(raw: string): AiLookupExtractedWord[] {
  const sections = parseMarkdownSections(raw)
  const vocabSec = sections.find((s) => /收录|词汇|生词|关键词|vocab/i.test(s.title))
  if (!vocabSec) return []
  const list: AiLookupExtractedWord[] = []
  for (const line of vocabSec.body.split('\n')) {
    const clean = line.replace(/^[-*•\d.)\s]+/, '').trim()
    if (!clean) continue
    const parts = clean.split(/[|｜:：—–-]\s+/)
    if (parts.length >= 2) {
      const word = parts[0].replace(/[*`"'[\]]/g, '').trim()
      const meaning = parts.slice(1).join(' ').replace(/[*`]/g, '').trim()
      if (word && /^[A-Za-z]/.test(word) && word.length <= 42) {
        if (!list.some((x) => x.word.toLowerCase() === word.toLowerCase())) {
          list.push({ word, meaning })
        }
      }
    }
  }
  return list.slice(0, 6)
}
