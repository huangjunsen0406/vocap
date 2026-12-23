// Multi-format local wordbook importer (TXT / CSV / TSV / JSON / JSONL / Anki .apkg) — zero external dependencies.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import type { WordExample, WordPhrase, WordSense } from '@shared/types'

export type LocalImportFormat = 'txt' | 'csv' | 'tsv' | 'json' | 'apkg'

export interface ParsedImportWord {
  w: string
  us: string
  uk: string
  senses: WordSense[]
  ex: WordExample[]
  phr: WordPhrase[]
  confuse: string[]
  chapter?: string
  audioFile?: string
}

export interface ParsedImportBook {
  suggestedName: string
  format: LocalImportFormat
  hasChapters: boolean
  words: ParsedImportWord[]
  mediaFiles?: Map<string, Buffer>
}

const MAX_IMPORT_WORDS = 100_000

function stripHtml(raw: string): string {
  return raw
    .replace(/\[sound:[^\]]+\]/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, '\n')
    .trim()
}

function cleanPhonetic(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^[/[\s]+|[/\]\s]+$/g, '')
    .trim()
}

function parseSensesString(raw: string, explicitPos = ''): WordSense[] {
  const clean = raw.trim()
  if (!clean) return []
  if (explicitPos.trim()) {
    return [{ p: explicitPos.trim(), i: clean }]
  }
  const parts = clean
    .split(
      /\n+|(?=(?:^|[;；]\s*)(?:n|v|vt|vi|adj|adv|prep|conj|pron|int|art|aux|num|pl|abbr)\.\s*)/i
    )
    .map((s) => s.replace(/^[;；\s]+/, '').trim())
    .filter(Boolean)

  const out: WordSense[] = []
  for (const part of parts) {
    const m = part.match(/^([a-z]{1,6}\.)\s*(.+)$/i)
    if (m) {
      out.push({ p: m[1].toLowerCase(), i: m[2].trim() })
    } else {
      out.push({ p: '', i: part })
    }
  }
  return out.length ? out : [{ p: '', i: clean }]
}

function parseCsvRows(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  const src = text.replace(/^\uFEFF/, '')

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
    } else if (ch === '"' && cell.length === 0) {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0))
}

function parseTabular(text: string, delimiter: ',' | '\t'): ParsedImportWord[] {
  const rows = parseCsvRows(text, delimiter)
  if (!rows.length) return []

  const firstLower = rows[0].map((c) => c.trim().toLowerCase())
  const headerKeywords = new Set([
    'word',
    'w',
    'term',
    'front',
    'english',
    'headword',
    '单词',
    '英文',
    '词汇',
    'meaning',
    'definition',
    'trans',
    'translation',
    'back',
    'chinese',
    '释义',
    '中文',
    'phonetic',
    'us',
    'uk',
    'ipa',
    '音标',
    'example',
    'sentence',
    '例句',
    'chapter',
    'unit',
    'lesson',
    '单元'
  ])
  const hasHeader = firstLower.some((c) => headerKeywords.has(c))

  const colIdx = {
    word: -1,
    us: -1,
    uk: -1,
    pos: -1,
    meaning: -1,
    example: -1,
    exampleZh: -1,
    chapter: -1,
    phrases: -1,
    confuse: -1
  }

  if (hasHeader) {
    firstLower.forEach((h, i) => {
      if (
        colIdx.word < 0 &&
        ['word', 'w', 'term', 'front', 'english', 'headword', '单词', '英文', '词汇'].includes(h)
      ) {
        colIdx.word = i
      } else if (
        colIdx.us < 0 &&
        ['us', 'usphone', 'phonetic', 'ipa', '音标', '美音'].includes(h)
      ) {
        colIdx.us = i
      } else if (colIdx.uk < 0 && ['uk', 'ukphone', '英音'].includes(h)) {
        colIdx.uk = i
      } else if (colIdx.pos < 0 && ['pos', 'part', 'part_of_speech', '词性'].includes(h)) {
        colIdx.pos = i
      } else if (
        colIdx.meaning < 0 &&
        [
          'meaning',
          'mean',
          'def',
          'definition',
          'trans',
          'translation',
          'back',
          'chinese',
          'cn',
          'zh',
          '释义',
          '中文',
          '意思'
        ].includes(h)
      ) {
        colIdx.meaning = i
      } else if (
        colIdx.example < 0 &&
        ['example', 'ex', 'sentence', '例句', '例句英文'].includes(h)
      ) {
        colIdx.example = i
      } else if (
        colIdx.exampleZh < 0 &&
        [
          'example_zh',
          'ex_zh',
          'sentence_zh',
          'example_cn',
          '例句翻译',
          '例句中文',
          '译文'
        ].includes(h)
      ) {
        colIdx.exampleZh = i
      } else if (
        colIdx.chapter < 0 &&
        ['chapter', 'unit', 'lesson', 'group', 'tag', '单元', '章节', '分组'].includes(h)
      ) {
        colIdx.chapter = i
      } else if (colIdx.phrases < 0 && ['phrases', 'phrase', '词组', '短语'].includes(h)) {
        colIdx.phrases = i
      } else if (colIdx.confuse < 0 && ['confuse', 'similar', '易混', '形近词'].includes(h)) {
        colIdx.confuse = i
      }
    })
    if (colIdx.word < 0) colIdx.word = 0
  }

  const startRow = hasHeader ? 1 : 0
  const out: ParsedImportWord[] = []

  for (let r = startRow; r < rows.length && out.length < MAX_IMPORT_WORDS; r++) {
    const cols = rows[r].map((c) => c.trim())
    if (hasHeader) {
      const w = cols[colIdx.word] || ''
      if (!w) continue
      const us = colIdx.us >= 0 ? cleanPhonetic(cols[colIdx.us]) : ''
      const uk = colIdx.uk >= 0 ? cleanPhonetic(cols[colIdx.uk]) : us
      const pos = colIdx.pos >= 0 ? cols[colIdx.pos] || '' : ''
      const meaning = colIdx.meaning >= 0 ? cols[colIdx.meaning] || '' : ''
      const exEn = colIdx.example >= 0 ? cols[colIdx.example] || '' : ''
      const exZh = colIdx.exampleZh >= 0 ? cols[colIdx.exampleZh] || '' : ''
      const chapter = colIdx.chapter >= 0 ? cols[colIdx.chapter] || '' : ''
      const phrRaw = colIdx.phrases >= 0 ? cols[colIdx.phrases] || '' : ''
      const confRaw = colIdx.confuse >= 0 ? cols[colIdx.confuse] || '' : ''

      const ex: WordExample[] = exEn ? [{ e: exEn, c: exZh, b: '自定义例句', u: '', i: '' }] : []
      const phr: WordPhrase[] = phrRaw
        ? phrRaw
            .split(/[;\n]+/)
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => {
              const [en, ...rest] = p.split(/[:：=]| - /)
              return { en: (en || '').trim(), cn: rest.join(' ').trim(), fid: '' }
            })
            .filter((p) => p.en)
        : []
      const confuse = confRaw
        ? confRaw
            .split(/[,;，；\s]+/)
            .map((c) => c.trim())
            .filter(Boolean)
        : []

      out.push({
        w,
        us,
        uk,
        senses: parseSensesString(meaning, pos),
        ex,
        phr,
        confuse,
        chapter: chapter || undefined
      })
    } else {
      const w = cols[0] || ''
      if (!w) continue
      let us = ''
      let meaning = ''
      let exEn = ''
      if (cols.length === 2) {
        if (/^[/[].+[/\]]$/.test(cols[1])) us = cleanPhonetic(cols[1])
        else meaning = cols[1]
      } else if (cols.length >= 3) {
        if (/^[/[].+[/\]]$/.test(cols[1])) {
          us = cleanPhonetic(cols[1])
          meaning = cols[2] || ''
          exEn = cols[3] || ''
        } else {
          meaning = cols[1] || ''
          exEn = cols[2] || ''
        }
      }
      out.push({
        w,
        us,
        uk: us,
        senses: parseSensesString(meaning),
        ex: exEn ? [{ e: exEn, c: '', b: '自定义例句', u: '', i: '' }] : [],
        phr: [],
        confuse: []
      })
    }
  }
  return out
}

function parseTxt(text: string): ParsedImportWord[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const out: ParsedImportWord[] = []
  let currentChapter = ''

  for (const rawLine of lines) {
    if (out.length >= MAX_IMPORT_WORDS) break
    const line = rawLine.trim()
    if (!line || line.startsWith('//')) continue
    if (/^#{1,3}\s+/.test(line)) {
      currentChapter = line.replace(/^#{1,3}\s+/, '').trim()
      continue
    }

    let w: string
    let us = ''
    let meaning = ''
    let exEn = ''

    if (line.includes('\t')) {
      const parts = line.split('\t').map((s) => s.trim())
      w = parts[0] || ''
      if (parts.length === 2) {
        meaning = parts[1] || ''
      } else if (parts.length >= 3) {
        if (/^[/[].+[/\]]$/.test(parts[1])) {
          us = cleanPhonetic(parts[1])
          meaning = parts[2] || ''
          exEn = parts[3] || ''
        } else {
          meaning = parts[1] || ''
          exEn = parts[2] || ''
        }
      }
    } else if (line.includes('|')) {
      const parts = line.split('|').map((s) => s.trim())
      w = parts[0] || ''
      if (parts.length >= 3 && /^[/[].+[/\]]$/.test(parts[1])) {
        us = cleanPhonetic(parts[1])
        meaning = parts[2] || ''
        exEn = parts[3] || ''
      } else {
        meaning = parts[1] || ''
        exEn = parts[2] || ''
      }
    } else {
      // Match: "word /ipa/ meaning" or "word - meaning" or "word: meaning" or "word   meaning"
      const mIpa = line.match(/^([A-Za-z][A-Za-z0-9' -]{0,48}?)\s+([/[][^/\]\n]+[/\]])\s*(.*)$/)
      if (mIpa) {
        w = mIpa[1].trim()
        us = cleanPhonetic(mIpa[2])
        meaning = mIpa[3].trim()
      } else {
        const mSep = line.match(
          /^([A-Za-z][A-Za-z0-9' -]{0,48}?)\s*(?:\s+-\s+|[:：]\s*|\s{2,})(.+)$/
        )
        if (mSep) {
          w = mSep[1].trim()
          meaning = mSep[2].trim()
        } else {
          const mCjk = line.match(/^([A-Za-z][A-Za-z0-9' -]{0,48}?)\s+([\u4e00-\u9fff].*)$/)
          if (mCjk) {
            w = mCjk[1].trim()
            meaning = mCjk[2].trim()
          } else {
            w = line
          }
        }
      }
    }

    w = w.trim()
    if (!w) continue
    out.push({
      w,
      us,
      uk: us,
      senses: parseSensesString(meaning),
      ex: exEn ? [{ e: exEn, c: '', b: '自定义例句', u: '', i: '' }] : [],
      phr: [],
      confuse: [],
      chapter: currentChapter || undefined
    })
  }
  return out
}

function normalizeJsonItem(raw: unknown): ParsedImportWord | null {
  if (typeof raw === 'string') {
    const w = raw.trim()
    return w ? { w, us: '', uk: '', senses: [], ex: [], phr: [], confuse: [] } : null
  }
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>

  // Support kajweb/dict open-source JSON / JSONL schema
  if (typeof obj.headWord === 'string' && obj.content && typeof obj.content === 'object') {
    const wc = (
      (obj.content as Record<string, unknown>).word as Record<string, unknown> | undefined
    )?.content as Record<string, unknown> | undefined
    const w = obj.headWord.trim()
    if (!w) return null
    const us = cleanPhonetic(wc?.usphone || wc?.phone || '')
    const uk = cleanPhonetic(wc?.ukphone || us)
    const transArr = Array.isArray(wc?.trans) ? wc.trans : []
    const senses: WordSense[] = []
    for (const t of transArr) {
      if (t && typeof t === 'object') {
        const to = t as Record<string, unknown>
        const i = String(to.tranCn || to.tranOther || '').trim()
        const p = String(to.pos || '').trim()
        if (i) senses.push({ p: p ? (p.endsWith('.') ? p : `${p}.`) : '', i })
      }
    }
    const sentArr = Array.isArray((wc?.sentence as Record<string, unknown> | undefined)?.sentences)
      ? ((wc?.sentence as Record<string, unknown>).sentences as unknown[])
      : []
    const ex: WordExample[] = []
    for (const s of sentArr) {
      if (s && typeof s === 'object') {
        const so = s as Record<string, unknown>
        const e = String(so.sContent || '').trim()
        const c = String(so.sCn || '').trim()
        if (e) ex.push({ e, c, b: '例句', u: '', i: '' })
      }
    }
    const phrArr = Array.isArray((wc?.phrase as Record<string, unknown> | undefined)?.phrases)
      ? ((wc?.phrase as Record<string, unknown>).phrases as unknown[])
      : []
    const phr: WordPhrase[] = []
    for (const p of phrArr) {
      if (p && typeof p === 'object') {
        const po = p as Record<string, unknown>
        const en = String(po.pContent || '').trim()
        const cn = String(po.pCn || '').trim()
        if (en) phr.push({ en, cn, fid: '' })
      }
    }
    const chapter =
      typeof obj.bookId === 'string' && typeof obj.wordRank === 'number'
        ? `Unit ${Math.floor((Math.max(1, obj.wordRank) - 1) / 20) + 1}`
        : undefined
    return { w, us, uk, senses, ex, phr, confuse: [], chapter }
  }

  // Generic JSON object (Vocap export / qwerty-learner / custom JSON)
  const w = String(obj.w ?? obj.word ?? obj.name ?? obj.term ?? obj.headWord ?? '').trim()
  if (!w) return null
  const us = cleanPhonetic(obj.us ?? obj.usphone ?? obj.phonetic ?? obj.ipa ?? '')
  const uk = cleanPhonetic(obj.uk ?? obj.ukphone ?? us)

  let senses: WordSense[] = []
  if (Array.isArray(obj.senses)) {
    for (const s of obj.senses) {
      if (s && typeof s === 'object') {
        const so = s as Record<string, unknown>
        const i = String(so.i ?? so.meaning ?? so.cn ?? '').trim()
        const p = String(so.p ?? so.pos ?? '').trim()
        if (i) senses.push({ p, i })
      }
    }
  } else if (Array.isArray(obj.trans)) {
    for (const t of obj.trans) {
      if (typeof t === 'string' && t.trim()) {
        senses.push(...parseSensesString(t))
      } else if (t && typeof t === 'object') {
        const to = t as Record<string, unknown>
        const i = String(to.tranCn ?? to.meaning ?? to.i ?? '').trim()
        const p = String(to.pos ?? to.p ?? '').trim()
        if (i) senses.push({ p, i })
      }
    }
  } else {
    const meaningStr = String(
      obj.meaning ?? obj.definition ?? obj.cn ?? obj.zh ?? obj.translation ?? ''
    ).trim()
    if (meaningStr) senses = parseSensesString(meaningStr, String(obj.pos ?? ''))
  }

  const rawEx = Array.isArray(obj.ex) ? obj.ex : Array.isArray(obj.examples) ? obj.examples : []
  const ex: WordExample[] = []
  for (const item of rawEx) {
    if (typeof item === 'string' && item.trim()) {
      ex.push({ e: item.trim(), c: '', b: '自定义例句', u: '', i: '' })
    } else if (item && typeof item === 'object') {
      const eo = item as Record<string, unknown>
      const e = String(eo.e ?? eo.en ?? eo.sentence ?? '').trim()
      const c = String(eo.c ?? eo.cn ?? eo.zh ?? '').trim()
      if (e) ex.push({ e, c, b: String(eo.b ?? eo.src ?? '自定义例句'), u: '', i: '' })
    }
  }
  if (!ex.length && typeof obj.example === 'string' && obj.example.trim()) {
    ex.push({
      e: obj.example.trim(),
      c: String(obj.exampleZh ?? obj.example_zh ?? '').trim(),
      b: '自定义例句',
      u: '',
      i: ''
    })
  }

  const rawPhr = Array.isArray(obj.phr)
    ? obj.phr
    : Array.isArray(obj.phrase)
      ? obj.phrase
      : Array.isArray(obj.phrases)
        ? obj.phrases
        : []
  const phr: WordPhrase[] = []
  for (const item of rawPhr) {
    if (item && typeof item === 'object') {
      const po = item as Record<string, unknown>
      const en = String(po.en ?? po.e ?? po.phrase ?? '').trim()
      const cn = String(po.cn ?? po.c ?? po.zh ?? '').trim()
      if (en) phr.push({ en, cn, fid: String(po.fid || '') })
    }
  }

  const confuse = Array.isArray(obj.confuse)
    ? obj.confuse.map((c) => String(c || '').trim()).filter(Boolean)
    : []
  const chapter = String(obj.chapter ?? obj.unit ?? obj.lesson ?? '').trim() || undefined

  return { w, us, uk, senses, ex, phr, confuse, chapter }
}

function parseJsonOrJsonl(text: string): ParsedImportWord[] {
  const clean = text.replace(/^\uFEFF/, '').trim()
  if (!clean) return []

  let items: unknown[] = []
  try {
    const parsed = JSON.parse(clean) as unknown
    if (Array.isArray(parsed)) {
      items = parsed
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      if (Array.isArray(obj.words)) items = obj.words
      else if (Array.isArray(obj.data)) items = obj.data
      else if (Array.isArray(obj.list)) items = obj.list
      else items = [parsed]
    }
  } catch {
    // Try JSONL (one JSON object per line — standard kajweb/dict format)
    for (const line of clean.split(/\r?\n/)) {
      const t = line.trim()
      if (!t) continue
      try {
        items.push(JSON.parse(t))
      } catch {
        // skip malformed line
      }
    }
  }

  const out: ParsedImportWord[] = []
  for (const item of items) {
    if (out.length >= MAX_IMPORT_WORDS) break
    const norm = normalizeJsonItem(item)
    if (norm) out.push(norm)
  }
  return out
}

// Zero-dependency ZIP entry extractor supporting Stored (0) and Deflate (8) via Central Directory
function extractZipEntry(zipBuf: Buffer, matchName: (name: string) => boolean): Buffer | null {
  // Locate End of Central Directory (EOCD: 0x06054b50)
  const minPos = Math.max(0, zipBuf.length - 65557)
  let eocdPos = -1
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i
      break
    }
  }
  if (eocdPos < 0) return null

  const cdEntries = zipBuf.readUInt16LE(eocdPos + 10)
  let cdOffset = zipBuf.readUInt32LE(eocdPos + 16)

  for (let i = 0; i < cdEntries; i++) {
    if (cdOffset + 46 > zipBuf.length || zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) break
    const method = zipBuf.readUInt16LE(cdOffset + 10)
    const compSize = zipBuf.readUInt32LE(cdOffset + 20)
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28)
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30)
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32)
    const localHeaderOffset = zipBuf.readUInt32LE(cdOffset + 42)
    const name = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8')

    if (matchName(name)) {
      if (localHeaderOffset + 30 > zipBuf.length) return null
      const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26)
      const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28)
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen
      if (dataStart > zipBuf.length || dataStart + compSize > zipBuf.length) return null
      const compData = zipBuf.subarray(dataStart, dataStart + compSize)
      if (method === 0) {
        return compData.length <= 128 * 1024 * 1024 ? Buffer.from(compData) : null
      }
      if (method === 8) {
        return zlib.inflateRawSync(compData, { maxOutputLength: 128 * 1024 * 1024 })
      }
      return null
    }
    cdOffset += 46 + nameLen + extraLen + commentLen
  }
  return null
}

const MAX_ANKI_MEDIA_BYTES = 80 * 1024 * 1024
const ALLOWED_AUDIO_EXT = new Set(['.mp3', '.ogg', '.wav', '.m4a', '.aac', '.opus', '.flac'])

function sanitizeMediaFilename(raw: string): string {
  const base = path.basename(String(raw || '').trim())
  return base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120)
}

function extractSoundTags(rawField: string): string[] {
  const out: string[] = []
  const re = /\[sound:([^\]]+)\]/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(rawField)) !== null) {
    const name = String(m[1] || '').trim()
    if (name) out.push(name)
  }
  return out
}

// Single-pass ZIP multi-entry extractor supporting Stored (0) and Deflate (8)
function extractZipEntries(
  zipBuf: Buffer,
  wantedNames: Set<string>,
  maxTotalBytes = MAX_ANKI_MEDIA_BYTES
): Map<string, Buffer> {
  const result = new Map<string, Buffer>()
  if (!wantedNames.size) return result

  const minPos = Math.max(0, zipBuf.length - 65557)
  let eocdPos = -1
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i
      break
    }
  }
  if (eocdPos < 0) return result

  const cdEntries = zipBuf.readUInt16LE(eocdPos + 10)
  let cdOffset = zipBuf.readUInt32LE(eocdPos + 16)
  let totalBytes = 0

  for (let i = 0; i < cdEntries && result.size < wantedNames.size; i++) {
    if (cdOffset + 46 > zipBuf.length || zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) break
    const method = zipBuf.readUInt16LE(cdOffset + 10)
    const compSize = zipBuf.readUInt32LE(cdOffset + 20)
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28)
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30)
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32)
    const localHeaderOffset = zipBuf.readUInt32LE(cdOffset + 42)
    const name = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8')

    if (wantedNames.has(name) && localHeaderOffset + 30 <= zipBuf.length) {
      const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26)
      const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28)
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen
      if (dataStart > zipBuf.length || dataStart + compSize > zipBuf.length) {
        cdOffset += 46 + nameLen + extraLen + commentLen
        continue
      }
      const compData = zipBuf.subarray(dataStart, dataStart + compSize)
      const remainingBudget = Math.min(20 * 1024 * 1024, maxTotalBytes - totalBytes)
      if (remainingBudget <= 0) break
      try {
        const buf =
          method === 0
            ? compData.length <= remainingBudget
              ? Buffer.from(compData)
              : null
            : method === 8
              ? zlib.inflateRawSync(compData, { maxOutputLength: remainingBudget })
              : null
        if (buf && buf.length > 0 && totalBytes + buf.length <= maxTotalBytes) {
          totalBytes += buf.length
          result.set(name, buf)
        }
      } catch {
        // skip corrupted or oversized media entry
      }
    }
    cdOffset += 46 + nameLen + extraLen + commentLen
  }
  return result
}

function parseAnkiApkg(
  zipBuf: Buffer,
  fallbackName: string,
  extractMedia = true
): { name: string; words: ParsedImportWord[]; mediaFiles?: Map<string, Buffer> } {
  const dbBuf =
    extractZipEntry(zipBuf, (n) => n === 'collection.anki21') ||
    extractZipEntry(zipBuf, (n) => n === 'collection.anki2')
  if (!dbBuf) {
    throw new Error('未在 .apkg 中找到 Anki 词库数据库（暂不支持新版 zstd anki21b 压缩包）')
  }

  // Build media index from Anki's JSON `media` manifest (entryKey -> original filename)
  const nameToZipKey = new Map<string, string>()
  if (extractMedia) {
    const mediaManifestBuf = extractZipEntry(zipBuf, (n) => n === 'media')
    if (mediaManifestBuf) {
      try {
        const parsedMedia = JSON.parse(mediaManifestBuf.toString('utf8')) as Record<string, string>
        for (const [zipKey, origName] of Object.entries(parsedMedia || {})) {
          const ext = path.extname(String(origName || '')).toLowerCase()
          if (ALLOWED_AUDIO_EXT.has(ext)) {
            nameToZipKey.set(origName, zipKey)
          }
        }
      } catch {
        // Anki 2.1.50+ protobuf media manifest or invalid JSON: proceed gracefully without audio
      }
    }
  }

  const tmpFile = path.join(
    os.tmpdir(),
    `vocap-anki-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`
  )
  fs.writeFileSync(tmpFile, dbBuf)

  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(tmpFile, { readOnly: true })
    let deckName = fallbackName
    try {
      const colRow = db.prepare('SELECT decks FROM col LIMIT 1').get() as
        { decks?: string } | undefined
      if (colRow?.decks) {
        const decks = JSON.parse(colRow.decks) as Record<string, { name?: string }>
        const nonDefault = Object.values(decks).find((d) => d?.name && d.name !== 'Default')
        if (nonDefault?.name) deckName = nonDefault.name
      }
    } catch {
      // keep fallback name
    }

    const rows = db.prepare('SELECT flds FROM notes').all() as Array<{ flds?: string }>
    const words: ParsedImportWord[] = []
    const neededZipKeys = new Set<string>()
    const zipKeyToSafeName = new Map<string, string>()

    const registerAudioRef = (origName: string): string => {
      const zipKey = nameToZipKey.get(origName)
      if (!zipKey) return ''
      const safe = sanitizeMediaFilename(`${zipKey}_${origName}`)
      if (!safe) return ''
      neededZipKeys.add(zipKey)
      zipKeyToSafeName.set(zipKey, safe)
      return safe
    }

    for (const r of rows) {
      if (words.length >= MAX_IMPORT_WORDS) break
      const rawFields = String(r.flds || '').split('\x1f')
      const fields = rawFields.map((f) => stripHtml(f))
      const front = (fields[0] || '').split('\n')[0]?.trim() || ''
      if (!front || front.length > 80) continue

      let us = ''
      let meaning = ''
      let exEn = ''
      let wordAudioSafe = ''
      let exAudioSafe = ''

      const frontSounds = extractSoundTags(rawFields[0] || '')
      if (frontSounds.length) {
        wordAudioSafe = registerAudioRef(frontSounds[0])
      }

      for (let i = 1; i < fields.length; i++) {
        const raw = rawFields[i] || ''
        const val = fields[i]
        const sounds = extractSoundTags(raw)
        if (!val) {
          if (!wordAudioSafe && sounds.length) {
            wordAudioSafe = registerAudioRef(sounds[0])
          } else if (!exAudioSafe && sounds.length) {
            exAudioSafe = registerAudioRef(sounds[0])
          }
          continue
        }
        if (!us && /^[/[].{1,48}[/\]]$/.test(val.split('\n')[0] || '')) {
          us = cleanPhonetic(val.split('\n')[0])
          if (!wordAudioSafe && sounds.length) {
            wordAudioSafe = registerAudioRef(sounds[0])
          }
        } else if (!meaning) {
          meaning = val
          if (!wordAudioSafe && sounds.length) {
            wordAudioSafe = registerAudioRef(sounds[0])
          }
        } else if (!exEn && /[A-Za-z]{3,}\s+[A-Za-z]{2,}/.test(val)) {
          exEn = val
          if (!exAudioSafe && sounds.length) {
            exAudioSafe = registerAudioRef(sounds[0])
          }
        } else if (!exAudioSafe && sounds.length) {
          exAudioSafe = registerAudioRef(sounds[0])
        }
      }

      words.push({
        w: front,
        us,
        uk: us,
        senses: parseSensesString(meaning),
        ex: exEn
          ? [
              {
                e: exEn,
                c: '',
                b: exAudioSafe ? 'Anki 原声例句' : 'Anki 例句',
                u: exAudioSafe ? `local-audio-pending://${exAudioSafe}` : '',
                i: ''
              }
            ]
          : [],
        phr: [],
        confuse: [],
        ...(wordAudioSafe ? { audioFile: wordAudioSafe } : {})
      })
    }

    let mediaFiles: Map<string, Buffer> | undefined
    if (extractMedia && neededZipKeys.size > 0) {
      const extracted = extractZipEntries(zipBuf, neededZipKeys)
      if (extracted.size > 0) {
        mediaFiles = new Map<string, Buffer>()
        for (const [zipKey, buf] of extracted.entries()) {
          const safe = zipKeyToSafeName.get(zipKey)
          if (safe) mediaFiles.set(safe, buf)
        }
      }
    }

    return { name: deckName, words, mediaFiles }
  } finally {
    try {
      db?.close()
    } catch {
      // ignore
    }
    try {
      fs.unlinkSync(tmpFile)
    } catch {
      // ignore
    }
  }
}

function dedupeWords(words: ParsedImportWord[]): ParsedImportWord[] {
  const byLower = new Map<string, ParsedImportWord>()
  const ordered: ParsedImportWord[] = []
  for (const item of words) {
    const cleanW = item.w.trim()
    if (!cleanW) continue
    const key = cleanW.toLowerCase()
    const existing = byLower.get(key)
    if (!existing) {
      const copy: ParsedImportWord = { ...item, w: cleanW }
      byLower.set(key, copy)
      ordered.push(copy)
    } else {
      if (!existing.us && item.us) existing.us = item.us
      if (!existing.uk && item.uk) existing.uk = item.uk
      if (!existing.senses.length && item.senses.length) existing.senses = item.senses
      if (!existing.ex.length && item.ex.length) existing.ex = item.ex
      if (!existing.phr.length && item.phr.length) existing.phr = item.phr
      if (!existing.audioFile && item.audioFile) existing.audioFile = item.audioFile
    }
  }
  return ordered
}

export function parseImportSource(params: {
  filePath?: string
  rawText?: string
  fileName?: string
  extractMedia?: boolean
}): ParsedImportBook {
  const filePath = params.filePath?.trim()
  const ext = path
    .extname(filePath || params.fileName || '')
    .toLowerCase()
    .replace(/^\./, '')
  const baseName = filePath
    ? path.basename(filePath, path.extname(filePath))
    : params.fileName
      ? path.basename(params.fileName, path.extname(params.fileName))
      : '自定义词书'

  if (ext === 'apkg') {
    if (!filePath) throw new Error('导入 Anki 牌组请选择本地 .apkg 文件')
    const buf = fs.readFileSync(filePath)
    const parsed = parseAnkiApkg(buf, baseName, params.extractMedia !== false)
    const words = dedupeWords(parsed.words)
    return {
      suggestedName: parsed.name || baseName,
      format: 'apkg',
      hasChapters: words.some((w) => !!w.chapter),
      words,
      mediaFiles: parsed.mediaFiles
    }
  }

  const text = filePath ? fs.readFileSync(filePath, 'utf8') : String(params.rawText || '')
  if (!text.trim()) {
    throw new Error('导入内容为空')
  }

  let format: LocalImportFormat
  let rawWords: ParsedImportWord[]

  if (ext === 'json' || ext === 'jsonl' || (!ext && /^[\s\uFEFF]*[[{]/.test(text))) {
    format = 'json'
    rawWords = parseJsonOrJsonl(text)
  } else if (ext === 'csv') {
    format = 'csv'
    rawWords = parseTabular(text, ',')
  } else if (ext === 'tsv') {
    format = 'tsv'
    rawWords = parseTabular(text, '\t')
  } else {
    format = 'txt'
    rawWords = parseTxt(text)
  }

  const words = dedupeWords(rawWords)
  if (!words.length) {
    throw new Error(
      '未能解析出有效单词，请检查文件格式（支持 TXT / CSV / TSV / JSON / JSONL / Anki .apkg）'
    )
  }

  return {
    suggestedName: baseName || '自定义词书',
    format,
    hasChapters: words.some((w) => !!w.chapter),
    words
  }
}
