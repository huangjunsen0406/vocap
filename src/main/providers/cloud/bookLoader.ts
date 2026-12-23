// Pure-Node runtime wordbook (.db.zip) & entry (.zpk) decoder — zero native addons.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import type {
  BookMeta,
  ChapterItem,
  WordDetail,
  WordExample,
  WordItem,
  WordPhrase,
  WordSense
} from '@shared/types'
import { IV } from './sync'

const CDN_BASE = 'https://hwstatic.beingfine.cn'
const CDN_UA = 'okhttp/4.12.0 bbdc/5.11.10'

// Wordbook SQLCipher v4 custom parameters verified against live app databases
const DB_PASS = 'arsenal iscool'
const DB_PAGE_SIZE = 1024
const DB_RESERVED = 48
const DB_KDF_ITER = 4000
const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'ascii')

export interface ParsedWordbook {
  meta: BookMeta
  words: WordItem[]
  chapters: ChapterItem[]
  hasNativeChapters: boolean
  mainWordMap: Record<string, string>
}

export interface DecodedZpk {
  detail: WordDetail
  audioUs?: Buffer
  audioUk?: Buffer
}

// ---------- Minimal pure-Node ZIP extractor (Central Directory aware) ----------
export function extractDbFromZip(zipBuf: Buffer): Buffer {
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from tail
  const minPos = Math.max(0, zipBuf.length - 65557)
  let eocdPos = -1
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i
      break
    }
  }
  if (eocdPos < 0) {
    throw new Error('Invalid ZIP archive: EOCD not found')
  }

  const totalEntries = zipBuf.readUInt16LE(eocdPos + 10)
  const cdOffset = zipBuf.readUInt32LE(eocdPos + 16)

  interface ZipEntry {
    name: string
    method: number
    compSize: number
    localHeaderOffset: number
  }

  const entries: ZipEntry[] = []
  let pos = cdOffset
  for (let idx = 0; idx < totalEntries && pos + 46 <= zipBuf.length; idx++) {
    if (zipBuf.readUInt32LE(pos) !== 0x02014b50) break
    const method = zipBuf.readUInt16LE(pos + 10)
    const compSize = zipBuf.readUInt32LE(pos + 20)
    const nameLen = zipBuf.readUInt16LE(pos + 28)
    const extraLen = zipBuf.readUInt16LE(pos + 30)
    const commentLen = zipBuf.readUInt16LE(pos + 32)
    const localHeaderOffset = zipBuf.readUInt32LE(pos + 42)
    const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
    entries.push({ name, method, compSize, localHeaderOffset })
    pos += 46 + nameLen + extraLen + commentLen
  }

  const target =
    entries.find((e) => !e.name.endsWith('/') && e.name.toLowerCase().endsWith('.db')) ||
    entries.find((e) => !e.name.endsWith('/'))
  if (!target) {
    throw new Error('ZIP archive contains no database file')
  }

  const lh = target.localHeaderOffset
  if (lh + 30 > zipBuf.length || zipBuf.readUInt32LE(lh) !== 0x04034b50) {
    throw new Error('Invalid ZIP local file header')
  }
  const lhNameLen = zipBuf.readUInt16LE(lh + 26)
  const lhExtraLen = zipBuf.readUInt16LE(lh + 28)
  const dataStart = lh + 30 + lhNameLen + lhExtraLen
  if (dataStart > zipBuf.length || dataStart + target.compSize > zipBuf.length) {
    throw new Error('Invalid ZIP entry bounds')
  }
  const compressed = zipBuf.subarray(dataStart, dataStart + target.compSize)

  if (target.method === 0) {
    if (compressed.length > 128 * 1024 * 1024) {
      throw new Error('ZIP entry exceeds maximum allowed size')
    }
    return Buffer.from(compressed)
  }
  if (target.method === 8) {
    return zlib.inflateRawSync(compressed, { maxOutputLength: 128 * 1024 * 1024 })
  }
  throw new Error(`Unsupported ZIP compression method: ${target.method}`)
}

// ---------- Pure-Node SQLCipher decryptor (page=1024, iter=4000, HMAC-SHA1) ----------
export function decryptSqlCipherDb(raw: Buffer): Buffer {
  if (raw.length < DB_PAGE_SIZE || raw.length % DB_PAGE_SIZE !== 0) {
    throw new Error(`Unexpected encrypted DB size: ${raw.length}`)
  }
  if (raw.subarray(0, 16).equals(SQLITE_HEADER)) {
    return raw
  }

  const salt = raw.subarray(0, 16)
  const key = crypto.pbkdf2Sync(DB_PASS, salt, DB_KDF_ITER, 32, 'sha1')
  const hmacSalt = Buffer.alloc(16)
  for (let i = 0; i < 16; i++) {
    hmacSalt[i] = salt[i] ^ 0x3a
  }
  const hmacKey = crypto.pbkdf2Sync(key, hmacSalt, 2, 32, 'sha1')

  const pageCount = raw.length / DB_PAGE_SIZE
  const out = Buffer.alloc(raw.length)
  const pageNumBuf = Buffer.alloc(4)

  for (let p = 0; p < pageCount; p++) {
    const pageStart = p * DB_PAGE_SIZE
    const page = raw.subarray(pageStart, pageStart + DB_PAGE_SIZE)
    const offset = p === 0 ? 16 : 0
    const ctLen = DB_PAGE_SIZE - DB_RESERVED - offset
    const ct = page.subarray(offset, offset + ctLen)
    const iv = page.subarray(DB_PAGE_SIZE - DB_RESERVED, DB_PAGE_SIZE - DB_RESERVED + 16)
    const mac = page.subarray(DB_PAGE_SIZE - DB_RESERVED + 16, DB_PAGE_SIZE - DB_RESERVED + 36)

    pageNumBuf.writeUInt32LE(p + 1, 0)
    const hmac = crypto.createHmac('sha1', hmacKey)
    hmac.update(ct)
    hmac.update(iv)
    hmac.update(pageNumBuf)
    const calc = hmac.digest()
    if (!crypto.timingSafeEqual(mac, calc)) {
      throw new Error(`Wordbook DB HMAC check failed on page ${p + 1}`)
    }

    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv)
    decipher.setAutoPadding(false)
    const pt = Buffer.concat([decipher.update(ct), decipher.final()])

    if (p === 0) {
      SQLITE_HEADER.copy(out, 0)
      pt.copy(out, 16)
    } else {
      pt.copy(out, pageStart)
    }
    // Reserved 48 bytes stay zeroed (already 0 in Buffer.alloc)
  }

  return out
}

// ---------- Virtual chapters helper for chapterless / custom wordbooks ----------
function buildVirtualChapters(words: WordItem[], chunkSize = 20): ChapterItem[] {
  const out: ChapterItem[] = []
  for (let i = 0; i < words.length; i += chunkSize) {
    const idx = Math.floor(i / chunkSize) + 1
    const slice = words.slice(i, i + chunkSize)
    out.push({
      id: idx,
      name: `List ${idx}`,
      words: slice.map((w) => w.id)
    })
  }
  return out
}

// ---------- Read plain SQLite buffer via Node built-in node:sqlite ----------
export function parseWordbookDb(
  plainDbBuf: Buffer,
  tmpDir: string,
  meta: { bookId: number; code: string; name: string; version?: number }
): ParsedWordbook {
  fs.mkdirSync(tmpDir, { recursive: true })
  const tmpFile = path.join(
    tmpDir,
    `book-${meta.code.replace(/[^A-Za-z0-9_-]/g, '_')}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.db`
  )
  fs.writeFileSync(tmpFile, plainDbBuf)

  const db = new DatabaseSync(tmpFile, { readOnly: true })
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>
    const tableNames = tables.map((t) => String(t.name))

    const exactName = `LangEasyLexisV3_${meta.code}`
    const wordTable =
      tableNames.find((n) => n.toLowerCase() === exactName.toLowerCase()) ||
      tableNames.find((n) => n.startsWith('LangEasyLexisV3_')) ||
      tableNames.find((n) => n !== 'chapter' && !n.startsWith('sqlite_'))

    if (!wordTable) {
      throw new Error(`No word table found in wordbook DB (${tableNames.join(', ')})`)
    }

    const safeTable = wordTable.replace(/"/g, '""')
    const cols = db.prepare(`PRAGMA table_info("${safeTable}")`).all() as Array<{ name: string }>
    const colSet = new Set(cols.map((c) => c.name.toLowerCase()))

    const hasMainWord = colSet.has('main_word')
    const hasSeqBook = colSet.has('seq_book')
    const hasZpk = colSet.has('zpk')

    const selectSql = `SELECT id, word${hasMainWord ? ', main_word' : ''}${hasZpk ? ', zpk' : ''} FROM "${safeTable}" ORDER BY ${hasSeqBook ? 'seq_book ASC, ' : ''}id ASC`
    const rows = db.prepare(selectSql).all() as Array<{
      id: number
      word: string
      main_word?: string
      zpk?: string
    }>

    const words: WordItem[] = []
    const mainWordMap: Record<string, string> = {}
    for (const r of rows) {
      const id = Number(r.id)
      const w = String(r.word || '').trim()
      if (!id || !w) continue
      const mw = String(r.main_word || '').trim()
      if (mw && mw !== w) {
        mainWordMap[String(id)] = mw
      }
      words.push({
        id,
        w,
        us: '',
        uk: '',
        senses: [],
        root: null,
        syn: [],
        fam: [],
        zpk: String(r.zpk || '')
      })
    }

    let chapters: ChapterItem[] = []
    let hasNativeChapters = false
    if (tableNames.includes('chapter')) {
      const chRows = db
        .prepare('SELECT id, name, words FROM chapter ORDER BY id ASC')
        .all() as Array<{ id: number; name: string; words: string }>
      for (const ch of chRows) {
        const ids = String(ch.words || '')
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
        if (!ids.length) continue
        chapters.push({
          id: Number(ch.id),
          name: String(ch.name || `Unit ${ch.id}`),
          words: ids
        })
      }
      hasNativeChapters = chapters.length > 0
    }

    if (!chapters.length && words.length) {
      chapters = buildVirtualChapters(words, 20)
    }

    return {
      meta: {
        book: meta.code,
        name: meta.name || meta.code,
        bookId: meta.bookId,
        count: words.length,
        version: meta.version
      },
      words,
      chapters,
      hasNativeChapters,
      mainWordMap
    }
  } finally {
    try {
      db.close()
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

export async function downloadAndParseWordbook(
  meta: { bookId: number; code: string; name: string; version?: number },
  tmpDir: string
): Promise<ParsedWordbook> {
  const version = Math.max(1, Number(meta.version) || 1)
  const url = `${CDN_BASE}/dicts/v3/${encodeURIComponent(meta.code)}/${version}/LangEasyLexisV3_${encodeURIComponent(meta.code)}.db.zip`
  const res = await fetch(url, {
    headers: { 'User-Agent': CDN_UA },
    signal: AbortSignal.timeout(30000)
  })
  if (!res.ok) {
    throw new Error(`下载词书失败 (HTTP ${res.status})`)
  }
  const zipBuf = Buffer.from(await res.arrayBuffer())
  const encryptedDb = extractDbFromZip(zipBuf)
  const plainDb = decryptSqlCipherDb(encryptedDb)
  return parseWordbookDb(plainDb, tmpDir, { ...meta, version })
}

// ---------- Minimal pure-Node Protobuf & ZPK decoder ----------
function readVarint(buf: Buffer, offset: number): [number, number] {
  let val = 0
  let shift = 0
  let i = offset
  while (i < buf.length) {
    const byte = buf[i++]
    val += (byte & 0x7f) * 2 ** shift
    if ((byte & 0x80) === 0) {
      return [val, i]
    }
    shift += 7
  }
  throw new Error('Unexpected EOF reading protobuf varint')
}

function parseProtobuf(buf: Buffer): Map<number, Buffer[]> {
  const fields = new Map<number, Buffer[]>()
  let i = 0
  while (i < buf.length) {
    const [tag, next] = readVarint(buf, i)
    i = next
    const fieldNum = Math.floor(tag / 8)
    const wireType = tag & 7
    if (wireType === 2) {
      const [len, dataStart] = readVarint(buf, i)
      i = dataStart
      const slice = buf.subarray(i, i + len)
      i += len
      const arr = fields.get(fieldNum) || []
      arr.push(slice)
      fields.set(fieldNum, arr)
    } else if (wireType === 0) {
      const [, after] = readVarint(buf, i)
      i = after
    } else if (wireType === 5) {
      i += 4
    } else if (wireType === 1) {
      i += 8
    } else {
      break
    }
  }
  return fields
}

function unpadPkcs7(buf: Buffer): Buffer {
  if (!buf.length) return buf
  const pad = buf[buf.length - 1]
  if (pad < 1 || pad > 16 || pad > buf.length) return buf
  for (let i = buf.length - pad; i < buf.length; i++) {
    if (buf[i] !== pad) return buf
  }
  return buf.subarray(0, buf.length - pad)
}

interface ZpkBaseJson {
  us_pron?: string
  uk_pron?: string
  interpret?: string
  interpret_v2?: Array<{ p?: string; d?: Array<{ i?: string }> }>
  example?: string
  phrase?: Array<{ p?: Array<{ en?: string; cn?: string; fid?: string }> }>
  confuse?: string[]
}

export function decryptZpk(data: Buffer, wordId: number, candidateKeys: string[]): DecodedZpk {
  const outer = parseProtobuf(data)
  const ct = outer.get(1)?.[0]
  if (!ct || !ct.length) {
    throw new Error('Invalid ZPK payload')
  }

  let baseJson: ZpkBaseJson | null = null
  let mediaFields: Map<number, Buffer[]> | null = null

  const uniqueKeys = Array.from(new Set(candidateKeys.map((k) => k.trim()).filter(Boolean)))
  for (const wordKey of uniqueKeys) {
    try {
      const aesKey = Buffer.from(crypto.createHash('md5').update(wordKey, 'utf8').digest('hex'))
      const decipher = crypto.createDecipheriv('aes-256-cbc', aesKey, IV)
      decipher.setAutoPadding(false)
      const pt = unpadPkcs7(Buffer.concat([decipher.update(ct), decipher.final()]))
      const inner = parseProtobuf(pt)
      const baseBuf = inner.get(1)?.[0]
      if (!baseBuf) continue
      const parsed = JSON.parse(baseBuf.toString('utf8')) as ZpkBaseJson
      baseJson = parsed
      const mediaBuf = inner.get(2)?.[0]
      mediaFields = mediaBuf ? parseProtobuf(mediaBuf) : new Map()
      break
    } catch {
      // try next candidate key (main_word / word / lowercase)
    }
  }

  if (!baseJson) {
    throw new Error(`Failed decrypting ZPK for wordId=${wordId}`)
  }

  const senses: WordSense[] = []
  for (const s of baseJson.interpret_v2 || []) {
    const items = (s.d || []).map((d) => String(d.i || '').trim()).filter(Boolean)
    if (items.length) {
      senses.push({ p: String(s.p || ''), i: items.join('；') })
    }
  }
  if (!senses.length && baseJson.interpret) {
    senses.push({ p: '', i: String(baseJson.interpret).trim() })
  }

  const ex: WordExample[] = []
  if (baseJson.example) {
    try {
      const ej = JSON.parse(baseJson.example) as {
        data?: Array<{
          g?: Array<{
            s?: Array<{
              e?: string
              c?: string
              b?: string
              u?: string
              i?: string
              t?: string
            }>
          }>
        }>
      }
      for (const block of ej.data || []) {
        for (const g of block.g || []) {
          for (const s of g.s || []) {
            const e = String(s.e || '')
              .replace(/<\/?b>/gi, '')
              .trim()
            if (!e) continue
            ex.push({
              e,
              c: String(s.c || ''),
              b: String(s.b || ''),
              u: String(s.u || ''),
              i: String(s.i || ''),
              tv: String(s.t || '')
            })
            if (ex.length >= 6) break
          }
          if (ex.length >= 6) break
        }
        if (ex.length >= 6) break
      }
    } catch {
      // ignore malformed example JSON
    }
  }

  const phrase: WordPhrase[] = []
  for (const grp of baseJson.phrase || []) {
    for (const it of grp.p || []) {
      const en = String(it.en || '').trim()
      if (!en) continue
      phrase.push({
        en,
        cn: String(it.cn || ''),
        fid: String(it.fid || '')
      })
      if (phrase.length >= 8) break
    }
    if (phrase.length >= 8) break
  }

  const confuse = Array.isArray(baseJson.confuse)
    ? baseJson.confuse.map((c) => String(c || '').trim()).filter(Boolean)
    : []

  const audioUs = mediaFields?.get(1)?.[0]
  const audioUk = mediaFields?.get(2)?.[0]
  const au: WordDetail['au'] = {}
  if (audioUs && audioUs.length > 64) au.us = `${wordId}.us.mp3`
  if (audioUk && audioUk.length > 64) au.uk = `${wordId}.uk.mp3`

  const detail: WordDetail = {
    id: wordId,
    us: String(baseJson.us_pron || ''),
    uk: String(baseJson.uk_pron || ''),
    senses,
    ex,
    phrase,
    confuse,
    au: au.us || au.uk ? au : undefined
  }

  return {
    detail,
    audioUs: audioUs && audioUs.length > 64 ? audioUs : undefined,
    audioUk: audioUk && audioUk.length > 64 ? audioUk : undefined
  }
}

export async function fetchAndDecodeZpk(
  zpkName: string,
  wordId: number,
  candidateKeys: string[]
): Promise<DecodedZpk | null> {
  if (!zpkName) return null
  const url = `${CDN_BASE}/r/${encodeURIComponent(zpkName)}.zpk`
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': CDN_UA },
        signal: AbortSignal.timeout(15000)
      })
      if (res.status === 404 || res.status === 403) return null
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < 32) return null
      return decryptZpk(buf, wordId, candidateKeys)
    } catch {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
      }
    }
  }
  return null
}
