// Unified general English-Chinese dictionary fallback & offline MIT ECDICT SQLite engine.
// Zero external dependencies (uses Node 22+ built-in node:sqlite & fetch).
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import type { DictLookupResult, EcdictProgressEvent, EcdictStatus, WordSense } from '@shared/types'

const ECDICT_DOWNLOAD_URLS = [
  'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv',
  'https://ghfast.top/https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv'
]

const DOT_ABBREV_SET = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'st',
  'prof',
  'jr',
  'sr',
  'vs',
  'etc',
  'eg',
  'ie',
  'am',
  'pm',
  'no',
  'inc',
  'ltd',
  'co',
  'dept',
  'fig',
  'vol'
])

const IRREGULAR_LEMMAS: Record<string, string> = {
  am: 'be',
  is: 'be',
  are: 'be',
  was: 'be',
  were: 'be',
  been: 'be',
  being: 'be',
  has: 'have',
  had: 'have',
  does: 'do',
  did: 'do',
  done: 'do',
  went: 'go',
  gone: 'go',
  took: 'take',
  taken: 'take',
  said: 'say',
  made: 'make',
  saw: 'see',
  seen: 'see',
  came: 'come',
  knew: 'know',
  known: 'know',
  got: 'get',
  gotten: 'get',
  gave: 'give',
  given: 'give',
  found: 'find',
  thought: 'think',
  told: 'tell',
  became: 'become',
  left: 'leave',
  felt: 'feel',
  brought: 'bring',
  began: 'begin',
  begun: 'begin',
  kept: 'keep',
  held: 'hold',
  wrote: 'write',
  written: 'write',
  stood: 'stand',
  heard: 'hear',
  meant: 'mean',
  met: 'meet',
  ran: 'run',
  paid: 'pay',
  sat: 'sit',
  spoke: 'speak',
  spoken: 'speak',
  led: 'lead',
  understood: 'understand',
  bought: 'buy',
  built: 'build',
  fell: 'fall',
  fallen: 'fall',
  sent: 'send',
  spent: 'spend',
  flew: 'fly',
  flown: 'fly',
  grew: 'grow',
  grown: 'grow',
  wore: 'wear',
  worn: 'wear',
  chose: 'choose',
  chosen: 'choose',
  broke: 'break',
  broken: 'break',
  drove: 'drive',
  driven: 'drive',
  ate: 'eat',
  eaten: 'eat',
  drank: 'drink',
  drunk: 'drink',
  sang: 'sing',
  sung: 'sing',
  swam: 'swim',
  swum: 'swim',
  better: 'good',
  best: 'good',
  worse: 'bad',
  worst: 'bad',
  more: 'much',
  most: 'much',
  less: 'little',
  least: 'little',
  children: 'child',
  men: 'man',
  women: 'woman',
  people: 'person',
  teeth: 'tooth',
  feet: 'foot',
  mice: 'mouse',
  lives: 'life',
  knives: 'knife',
  wives: 'wife'
}

export function cleanLookupQuery(rawWord: string): string {
  const trimmed = String(rawWord || '').trim()
  // Preserve single leading/trailing hyphen on affixes like "-ese" or "Sino-"
  const edgeTrimmed = trimmed.replace(/^[^A-Za-z-]+|[^A-Za-z.-]+$/g, '')
  if (/^(-[A-Za-z]{2,}|[A-Za-z]{2,}-)$/.test(edgeTrimmed)) {
    return edgeTrimmed
  }
  return trimmed
    .replace(/^[^A-Za-z]+|[^A-Za-z.]+$/g, '')
    .replace(/\.+$/, (m) => (m.length === 1 ? '.' : ''))
    .trim()
}

export function buildLookupCandidates(rawWord: string): string[] {
  const cleaned = cleanLookupQuery(rawWord)
  if (!cleaned) return []
  const low = cleaned.toLowerCase()
  const baseNoHyphen = low.replace(/^-|-$/g, '')
  const baseNoDot = baseNoHyphen.replace(/\.$/, '')
  const out: string[] = []
  const push = (w: string): void => {
    const c = w.trim().toLowerCase()
    if (c && c.length >= 2 && !out.includes(c)) out.push(c)
  }

  push(low)
  if (baseNoHyphen !== low) push(baseNoHyphen)
  if (baseNoDot !== baseNoHyphen) push(baseNoDot)
  if (DOT_ABBREV_SET.has(baseNoDot)) {
    push(`${baseNoDot}.`)
  }

  // Irregular verb/noun/adjective forms
  const irr = IRREGULAR_LEMMAS[baseNoDot]
  if (irr) push(irr)

  // Contraction stem (e.g., "don't" -> "do", "you're" -> "you")
  if (baseNoDot.includes("'")) {
    const left = baseNoDot.split("'")[0]
    if (left.length >= 2) push(left)
  }

  if (baseNoDot.endsWith('ies') && baseNoDot.length > 4) push(`${baseNoDot.slice(0, -3)}y`)
  if (baseNoDot.endsWith('ied') && baseNoDot.length > 4) push(`${baseNoDot.slice(0, -3)}y`)
  if (baseNoDot.endsWith('es') && baseNoDot.length > 3) {
    push(baseNoDot.slice(0, -2))
    push(baseNoDot.slice(0, -1))
  } else if (baseNoDot.endsWith('s') && baseNoDot.length > 3) {
    push(baseNoDot.slice(0, -1))
  }
  if (baseNoDot.endsWith('ed') && baseNoDot.length > 4) {
    push(baseNoDot.slice(0, -1))
    const base = baseNoDot.slice(0, -2)
    push(base)
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      push(base.slice(0, -1))
    }
  }
  if (baseNoDot.endsWith('ing') && baseNoDot.length > 5) {
    const base = baseNoDot.slice(0, -3)
    push(base)
    push(`${base}e`)
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      push(base.slice(0, -1))
    }
  }
  if (baseNoDot.endsWith('er') && baseNoDot.length > 4) {
    const base = baseNoDot.slice(0, -2)
    push(base)
    push(`${base}e`)
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      push(base.slice(0, -1))
    }
  }
  if (baseNoDot.endsWith('est') && baseNoDot.length > 5) {
    const base = baseNoDot.slice(0, -3)
    push(base)
    push(`${base}e`)
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      push(base.slice(0, -1))
    }
  }

  return out.slice(0, 8)
}

function parseCsvLine(line: string): string[] {
  const cols: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += ch
      }
    } else if (ch === '"' && cur.length === 0) {
      inQuotes = true
    } else if (ch === ',') {
      cols.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  cols.push(cur)
  return cols
}

function parseChineseSenses(raw: string): WordSense[] {
  const normalized = String(raw || '')
    .replace(/\\r\\n|\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim()
  if (!normalized) return []

  const rawLines = normalized
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)

  // Prefer standard dictionary lines; only keep "[网络]" entries if nothing else exists
  const nonWeb = rawLines.filter((l) => !/^\[网络\]/.test(l))
  const lines = nonWeb.length ? nonWeb : rawLines

  const senses: WordSense[] = []
  for (const line of lines) {
    const parts = line
      .split(
        /(?=(?:^|[;；]\s*)(?:n|v|vt|vi|adj|adv|prep|conj|pron|int|art|aux|num|pl|abbr|suf|pref)\.\s*)/i
      )
      .map((s) => s.replace(/^[;；\s]+/, '').trim())
      .filter(Boolean)
    for (const part of parts) {
      const m = part.match(/^([a-z]{1,6}\.)\s*(.+)$/i)
      if (m) {
        senses.push({ p: m[1].toLowerCase(), i: m[2].trim() })
      } else {
        senses.push({ p: '', i: part })
      }
      if (senses.length >= 6) return senses
    }
  }
  return senses
}

function cleanIpa(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^[/[\s]+|[/\]\s]+$/g, '')
    .trim()
}

export class GeneralDictService {
  private ecdictDb: DatabaseSync | null = null
  private cache: Record<string, DictLookupResult> = {}
  private cacheLoaded = false
  private downloading = false
  private currentAbort: AbortController | null = null
  private lastPhase: EcdictStatus['phase'] = 'idle'
  private lastPercent = 0
  private lastMessage = ''

  private ecdictPath(): string {
    return path.join(app.getPath('userData'), 'local', 'ecdict.db')
  }

  private cachePath(): string {
    return path.join(app.getPath('userData'), 'cache', 'general-dict-cache.json')
  }

  private ensureCacheLoaded(): void {
    if (this.cacheLoaded) return
    this.cacheLoaded = true
    try {
      const p = this.cachePath()
      if (fs.existsSync(p)) {
        this.cache = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, DictLookupResult>
      }
    } catch {
      this.cache = {}
    }
  }

  private saveCache(): void {
    try {
      const p = this.cachePath()
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, JSON.stringify(this.cache), 'utf8')
    } catch {
      // ignore
    }
  }

  private openEcdict(): DatabaseSync | null {
    if (this.ecdictDb) return this.ecdictDb
    const p = this.ecdictPath()
    if (!fs.existsSync(p)) return null
    try {
      this.ecdictDb = new DatabaseSync(p, { readOnly: true })
      return this.ecdictDb
    } catch {
      return null
    }
  }

  close(): void {
    if (this.ecdictDb) {
      try {
        this.ecdictDb.close()
      } catch {
        // ignore
      }
      this.ecdictDb = null
    }
  }

  getEcdictStatus(): EcdictStatus {
    const p = this.ecdictPath()
    let installed = false
    let wordCount = 0
    let dbBytes = 0
    if (fs.existsSync(p)) {
      try {
        dbBytes = fs.statSync(p).size
        const db = this.openEcdict()
        if (db) {
          const metaRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('word_count') as
            { value?: string } | undefined
          if (metaRow?.value) {
            wordCount = Number(metaRow.value) || 0
          } else {
            const cntRow = db.prepare('SELECT COUNT(*) AS c FROM entries').get() as
              { c?: number } | undefined
            wordCount = Number(cntRow?.c || 0)
          }
          installed = wordCount > 0
        }
      } catch {
        installed = false
      }
    }
    return {
      installed,
      wordCount,
      dbBytes,
      downloading: this.downloading,
      phase: this.downloading ? this.lastPhase : installed ? 'done' : this.lastPhase,
      percent: this.downloading ? this.lastPercent : installed ? 100 : 0,
      message: this.lastMessage || undefined
    }
  }

  lookupCache(rawWord: string): DictLookupResult | null {
    this.ensureCacheLoaded()
    const q = cleanLookupQuery(rawWord)
    if (!q) return null
    const low = q.toLowerCase()
    for (const cand of buildLookupCandidates(q)) {
      const hit = this.cache[cand]
      if (hit && hit.senses?.length) {
        return {
          ...hit,
          query: q,
          lemma: hit.word.toLowerCase() !== low ? hit.word.toLowerCase() : hit.lemma
        }
      }
    }
    return null
  }

  lookupEcdict(rawWord: string): DictLookupResult | null {
    const db = this.openEcdict()
    if (!db) return null
    const q = cleanLookupQuery(rawWord)
    if (!q) return null
    const low = q.toLowerCase()
    const candidates = buildLookupCandidates(q)

    const stmt = db.prepare(
      `SELECT word, phonetic, translation, exchange
       FROM entries
       WHERE word_lower = ?
       ORDER BY (CASE WHEN translation != '' THEN 0 ELSE 1 END) ASC,
                (CASE WHEN frq > 0 THEN frq ELSE 999999 END) ASC
       LIMIT 3`
    )

    for (const cand of candidates) {
      const rows = stmt.all(cand) as Array<{
        word?: string
        phonetic?: string
        translation?: string
        exchange?: string
      }>
      for (const row of rows) {
        const senses = parseChineseSenses(row.translation || '')
        if (senses.length) {
          const w = String(row.word || cand)
          const ipa = cleanIpa(row.phonetic)
          return {
            query: q,
            word: w,
            lemma:
              w.toLowerCase() !== low && w.toLowerCase() !== `${low}.`
                ? w.toLowerCase()
                : undefined,
            us: ipa,
            uk: ipa,
            senses,
            source: 'ecdict'
          }
        }
        // Follow ECDICT lemma link `0:<lemma>` when inflected entry has empty translation
        const exch = String(row.exchange || '')
        const mLemma = exch.match(/(?:^|\/)0:([^/]+)/)
        if (mLemma?.[1]) {
          const lemmaCand = mLemma[1].trim().toLowerCase()
          if (lemmaCand && !candidates.includes(lemmaCand)) {
            const lemmaRows = stmt.all(lemmaCand) as Array<{
              word?: string
              phonetic?: string
              translation?: string
            }>
            for (const lr of lemmaRows) {
              const ls = parseChineseSenses(lr.translation || '')
              if (ls.length) {
                const lw = String(lr.word || lemmaCand)
                const ipa = cleanIpa(row.phonetic || lr.phonetic)
                return {
                  query: q,
                  word: lw,
                  lemma: lw.toLowerCase() !== low ? lw.toLowerCase() : undefined,
                  us: ipa,
                  uk: ipa,
                  senses: ls,
                  source: 'ecdict'
                }
              }
            }
          }
        }
      }
    }
    return null
  }

  async lookupOnlineYoudao(rawWord: string): Promise<DictLookupResult | null> {
    const cached = this.lookupCache(rawWord)
    if (cached) return cached

    const q = cleanLookupQuery(rawWord)
    if (!q) return null
    const low = q.toLowerCase()
    const baseNoHyphen = low.replace(/^-|-$/g, '')
    const baseNoDot = baseNoHyphen.replace(/\.$/, '')
    const tryQueries: string[] = [q]
    if (baseNoHyphen !== low && !tryQueries.includes(baseNoHyphen)) {
      tryQueries.push(baseNoHyphen)
    }
    if (DOT_ABBREV_SET.has(baseNoDot)) {
      if (!tryQueries.includes(`${baseNoDot}.`)) tryQueries.push(`${baseNoDot}.`)
      if (!tryQueries.includes(baseNoDot)) tryQueries.push(baseNoDot)
    }

    // 1. Youdao jsonapi_s (returns UK/US phonetics + POS + full Chinese senses)
    for (const term of Array.from(new Set(tryQueries))) {
      try {
        const url = `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&q=${encodeURIComponent(term)}`
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(5000)
        })
        if (res.ok) {
          const json = (await res.json()) as {
            ec?: {
              word?: {
                'return-phrase'?: string
                ukphone?: string
                usphone?: string
                trs?: Array<{ pos?: string; tran?: string }>
              }
            }
          }
          const ecWord = json?.ec?.word
          const trs = Array.isArray(ecWord?.trs) ? ecWord.trs : []
          const senses: WordSense[] = []
          for (const tr of trs) {
            const tran = String(tr?.tran || '').trim()
            if (!tran) continue
            const pos = String(tr?.pos || '').trim()
            senses.push({ p: pos, i: tran })
            if (senses.length >= 5) break
          }
          if (senses.length) {
            const matchedWord = String(ecWord?.['return-phrase'] || term).trim() || q
            const uk = cleanIpa(ecWord?.ukphone)
            const us = cleanIpa(ecWord?.usphone || uk)
            const result: DictLookupResult = {
              query: q,
              word: matchedWord,
              lemma:
                matchedWord.toLowerCase() !== low && matchedWord.toLowerCase() !== `${low}.`
                  ? matchedWord.toLowerCase()
                  : undefined,
              us,
              uk: uk || us,
              senses,
              source: 'youdao'
            }
            this.putCache(low, matchedWord.toLowerCase(), result)
            return result
          }
        }
      } catch {
        // try next fallback
      }
    }

    // 2. Youdao suggest endpoint (great for abbreviations like Mr / Mrs / Dr / proper nouns)
    try {
      const url = `https://dict.youdao.com/suggest?num=5&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(baseNoDot)}`
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(5000)
      })
      if (res.ok) {
        const json = (await res.json()) as {
          data?: { entries?: Array<{ entry?: string; explain?: string }> }
        }
        const entries = Array.isArray(json?.data?.entries) ? json.data.entries : []
        const exact = entries.find((e) => {
          const el = String(e.entry || '')
            .trim()
            .toLowerCase()
          return el === low || el === baseNoDot || el === `${baseNoDot}.`
        })
        if (exact?.explain) {
          const senses = parseChineseSenses(exact.explain)
          if (senses.length) {
            const matchedWord = String(exact.entry || q).trim()
            const result: DictLookupResult = {
              query: q,
              word: matchedWord,
              us: '',
              uk: '',
              senses,
              source: 'youdao'
            }
            this.putCache(low, matchedWord.toLowerCase(), result)
            return result
          }
        }
      }
    } catch {
      // ignore network timeout
    }

    return null
  }

  private putCache(low: string, matchedLow: string, result: DictLookupResult): void {
    this.ensureCacheLoaded()
    this.cache[matchedLow] = { ...result, query: result.word, lemma: undefined }
    if (low !== matchedLow) {
      this.cache[low] = result
    }
    this.saveCache()
  }

  cancelDownload(): boolean {
    if (!this.downloading || !this.currentAbort) return false
    this.currentAbort.abort()
    return true
  }

  removeEcdict(): EcdictStatus {
    this.cancelDownload()
    this.close()
    const p = this.ecdictPath()
    for (const f of [p, `${p}-wal`, `${p}-shm`]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f)
      } catch {
        // ignore
      }
    }
    this.lastPhase = 'idle'
    this.lastPercent = 0
    this.lastMessage = ''
    return this.getEcdictStatus()
  }

  private emitProgress(
    onProgress: ((ev: EcdictProgressEvent) => void) | undefined,
    ev: EcdictProgressEvent
  ): void {
    this.lastPhase = ev.phase
    this.lastPercent = ev.percent
    this.lastMessage = ev.message || ''
    onProgress?.(ev)
  }

  async downloadEcdict(
    onProgress?: (ev: EcdictProgressEvent) => void
  ): Promise<{ ok: boolean; status?: EcdictStatus; error?: string }> {
    if (this.downloading) {
      return { ok: false, error: '离线词典正在下载或构建索引中，请稍候' }
    }
    this.downloading = true
    const ac = new AbortController()
    this.currentAbort = ac

    const localDir = path.dirname(this.ecdictPath())
    fs.mkdirSync(localDir, { recursive: true })
    const tmpCsv = path.join(localDir, 'ecdict.download.tmp.csv')

    try {
      let response: Response | null = null
      let lastErr = ''
      for (const url of ECDICT_DOWNLOAD_URLS) {
        if (ac.signal.aborted) throw new Error('已取消下载')
        try {
          this.emitProgress(onProgress, {
            phase: 'downloading',
            downloadedBytes: 0,
            totalBytes: 66_000_000,
            indexedWords: 0,
            percent: 1,
            message: '正在连接开源 ECDICT 词典源…'
          })
          const connectTimer = setTimeout(() => {
            if (!ac.signal.aborted) {
              connectAc.abort()
            }
          }, 15_000)
          const connectAc = new AbortController()
          const onUserAbort = (): void => connectAc.abort()
          ac.signal.addEventListener('abort', onUserAbort, { once: true })
          try {
            const r = await fetch(url, {
              headers: { 'User-Agent': 'Vocap/1.3' },
              signal: connectAc.signal
            })
            clearTimeout(connectTimer)
            if (r.ok && r.body) {
              response = r
              break
            }
            lastErr = `HTTP ${r.status}`
          } finally {
            clearTimeout(connectTimer)
            ac.signal.removeEventListener('abort', onUserAbort)
          }
        } catch (err) {
          if (ac.signal.aborted) throw new Error('已取消下载', { cause: err })
          lastErr = err instanceof Error ? err.message : String(err)
        }
      }

      if (!response || !response.body) {
        throw new Error(
          `无法下载 ECDICT 词典（${lastErr || '网络异常'}），可尝试手动下载 ecdict.csv 后点击「导入本地文件」`
        )
      }

      const totalBytes = Number(response.headers.get('content-length') || 66_009_548)
      const ws = fs.createWriteStream(tmpCsv)
      let streamError: Error | null = null
      ws.on('error', (err) => {
        streamError = err
      })
      const reader = response.body.getReader()
      let downloadedBytes = 0
      let lastReportAt = 0

      try {
        while (true) {
          if (streamError) throw streamError
          const { done, value } = await reader.read()
          if (done) break
          if (ac.signal.aborted) {
            void reader.cancel().catch(() => {})
            ws.destroy()
            throw new Error('已取消下载')
          }
          if (value) {
            downloadedBytes += value.byteLength
            if (!ws.write(value)) {
              await new Promise<void>((resolve, reject) => {
                if (streamError) {
                  reject(streamError)
                  return
                }
                const cleanup = (): void => {
                  ws.off('drain', onDrain)
                  ws.off('error', onErr)
                  ws.off('close', onClose)
                }
                const onDrain = (): void => {
                  cleanup()
                  resolve()
                }
                const onErr = (e: Error): void => {
                  cleanup()
                  reject(e)
                }
                const onClose = (): void => {
                  cleanup()
                  resolve()
                }
                ws.once('drain', onDrain)
                ws.once('error', onErr)
                ws.once('close', onClose)
              })
            }
            const now = Date.now()
            if (now - lastReportAt >= 200) {
              lastReportAt = now
              const pct = Math.min(55, Math.max(1, Math.round((downloadedBytes / totalBytes) * 55)))
              this.emitProgress(onProgress, {
                phase: 'downloading',
                downloadedBytes,
                totalBytes,
                indexedWords: 0,
                percent: pct,
                message: `正在下载 ECDICT（${(downloadedBytes / 1048576).toFixed(1)} / ${(totalBytes / 1048576).toFixed(1)} MB）`
              })
            }
          }
        }
      } finally {
        if (!ws.destroyed && !ws.writableEnded) {
          await new Promise<void>((resolve) => {
            const onDone = (): void => {
              ws.off('error', onDone)
              ws.off('close', onDone)
              resolve()
            }
            ws.once('error', onDone)
            ws.once('close', onDone)
            ws.end(onDone)
          })
        }
      }

      const status = await this.indexEcdictCsvFile(tmpCsv, onProgress, ac.signal, 55)
      return { ok: true, status }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.emitProgress(onProgress, {
        phase: 'error',
        downloadedBytes: 0,
        totalBytes: 0,
        indexedWords: 0,
        percent: 0,
        message: msg
      })
      return { ok: false, error: msg }
    } finally {
      this.downloading = false
      this.currentAbort = null
      try {
        if (fs.existsSync(tmpCsv)) fs.unlinkSync(tmpCsv)
      } catch {
        // ignore
      }
    }
  }

  async importEcdictFromFile(
    filePath: string,
    onProgress?: (ev: EcdictProgressEvent) => void
  ): Promise<{ ok: boolean; status?: EcdictStatus; error?: string }> {
    if (this.downloading) {
      return { ok: false, error: '离线词典正在构建中，请稍候' }
    }
    this.downloading = true
    const ac = new AbortController()
    this.currentAbort = ac

    try {
      const ext = path.extname(filePath).toLowerCase()
      if (ext === '.db' || ext === '.sqlite' || ext === '.sqlite3') {
        const status = this.importFromExistingSqlite(filePath, onProgress)
        return { ok: true, status }
      }
      const status = await this.indexEcdictCsvFile(filePath, onProgress, ac.signal, 5)
      return { ok: true, status }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.emitProgress(onProgress, {
        phase: 'error',
        downloadedBytes: 0,
        totalBytes: 0,
        indexedWords: 0,
        percent: 0,
        message: msg
      })
      return { ok: false, error: msg }
    } finally {
      this.downloading = false
      this.currentAbort = null
    }
  }

  private importFromExistingSqlite(
    srcPath: string,
    onProgress?: (ev: EcdictProgressEvent) => void
  ): EcdictStatus {
    this.emitProgress(onProgress, {
      phase: 'indexing',
      downloadedBytes: 0,
      totalBytes: 0,
      indexedWords: 0,
      percent: 15,
      message: '正在读取 SQLite 词典库并构建索引…'
    })
    const src = new DatabaseSync(srcPath, { readOnly: true })
    const targetPath = this.ecdictPath()
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    const tmpDb = `${targetPath}.tmp`
    let dst: DatabaseSync | null = null
    let count = 0
    let succeeded = false
    try {
      const tables = src
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all() as Array<{
        name?: string
      }>
      const tableNames = new Set(tables.map((t) => String(t.name || '')))
      const srcTable = tableNames.has('stardict')
        ? 'stardict'
        : tableNames.has('entries')
          ? 'entries'
          : ''
      if (!srcTable) {
        throw new Error('未在 SQLite 文件中找到 ECDICT 表（stardict 或 entries）')
      }

      try {
        if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb)
      } catch {
        // ignore
      }

      dst = new DatabaseSync(tmpDb)
      dst.exec(`
        PRAGMA journal_mode = MEMORY;
        PRAGMA synchronous = OFF;
        PRAGMA temp_store = MEMORY;
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE entries (
          word_lower TEXT NOT NULL,
          word TEXT NOT NULL,
          phonetic TEXT NOT NULL DEFAULT '',
          translation TEXT NOT NULL DEFAULT '',
          exchange TEXT NOT NULL DEFAULT '',
          frq INTEGER NOT NULL DEFAULT 0
        );
      `)
      const ins = dst.prepare(
        'INSERT INTO entries(word_lower, word, phonetic, translation, exchange, frq) VALUES (?, ?, ?, ?, ?, ?)'
      )
      const rows = src
        .prepare(`SELECT word, phonetic, translation, exchange, frq FROM ${srcTable}`)
        .iterate() as Iterable<{
        word?: string
        phonetic?: string
        translation?: string
        exchange?: string
        frq?: number
      }>
      dst.exec('BEGIN')
      for (const r of rows) {
        const w = String(r.word || '').trim()
        const tr = String(r.translation || '').trim()
        if (!w || (!tr && !r.exchange)) continue
        ins.run(
          w.toLowerCase(),
          w,
          String(r.phonetic || ''),
          tr,
          String(r.exchange || ''),
          Number(r.frq || 0)
        )
        count += 1
        if (count % 20_000 === 0) {
          dst.exec('COMMIT; BEGIN;')
          this.emitProgress(onProgress, {
            phase: 'indexing',
            downloadedBytes: 0,
            totalBytes: 0,
            indexedWords: count,
            percent: Math.min(88, 15 + Math.round((count / 770_000) * 70)),
            message: `已导入 ${count.toLocaleString()} 条词目…`
          })
        }
      }
      dst.exec('COMMIT')
      dst.exec('CREATE INDEX idx_entries_lower ON entries(word_lower);')
      dst.prepare('INSERT INTO meta(key, value) VALUES (?, ?)').run('word_count', String(count))
      dst.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
      succeeded = true
    } finally {
      try {
        src.close()
      } catch {
        // ignore
      }
      if (dst) {
        try {
          dst.close()
        } catch {
          // ignore
        }
      }
      if (!succeeded) {
        try {
          if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb)
        } catch {
          // ignore
        }
      }
    }

    if (count === 0) {
      try {
        fs.unlinkSync(tmpDb)
      } catch {
        // ignore
      }
      throw new Error('SQLite 词典中未找到有效中文释义词条')
    }

    this.swapEcdictDb(tmpDb)
    const status = this.getEcdictStatus()
    this.emitProgress(onProgress, {
      phase: 'done',
      downloadedBytes: 0,
      totalBytes: 0,
      indexedWords: status.wordCount,
      percent: 100,
      message: `离线词典已就绪（共 ${status.wordCount.toLocaleString()} 词）`
    })
    return status
  }

  private async indexEcdictCsvFile(
    csvPath: string,
    onProgress: ((ev: EcdictProgressEvent) => void) | undefined,
    signal: AbortSignal,
    basePct: number
  ): Promise<EcdictStatus> {
    const fileSize = fs.statSync(csvPath).size
    const targetPath = this.ecdictPath()
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    const tmpDb = `${targetPath}.tmp`
    try {
      if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb)
    } catch {
      // ignore
    }

    const dst = new DatabaseSync(tmpDb)
    let count = 0
    let bytesRead = 0
    let lastReportAt = 0

    try {
      dst.exec(`
        PRAGMA journal_mode = MEMORY;
        PRAGMA synchronous = OFF;
        PRAGMA temp_store = MEMORY;
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE entries (
          word_lower TEXT NOT NULL,
          word TEXT NOT NULL,
          phonetic TEXT NOT NULL DEFAULT '',
          translation TEXT NOT NULL DEFAULT '',
          exchange TEXT NOT NULL DEFAULT '',
          frq INTEGER NOT NULL DEFAULT 0
        );
      `)
      const ins = dst.prepare(
        'INSERT INTO entries(word_lower, word, phonetic, translation, exchange, frq) VALUES (?, ?, ?, ?, ?, ?)'
      )

      const rs = fs.createReadStream(csvPath, { encoding: 'utf8', highWaterMark: 256 * 1024 })
      const rl = readline.createInterface({ input: rs, crlfDelay: Infinity })

      let headerChecked = false
      let idxWord = 0
      let idxPhonetic = 1
      let idxTranslation = 3
      let idxFrq = 9
      let idxExchange = 10

      dst.exec('BEGIN')
      for await (const rawLine of rl) {
        if (signal.aborted) {
          rl.close()
          rs.destroy()
          throw new Error('已取消构建')
        }
        bytesRead += Buffer.byteLength(rawLine, 'utf8') + 1
        const line = rawLine.trim()
        if (!line) continue

        if (!headerChecked) {
          headerChecked = true
          const head = parseCsvLine(line.replace(/^\uFEFF/, '')).map((h) => h.trim().toLowerCase())
          if (head.includes('word') && head.includes('translation')) {
            idxWord = head.indexOf('word')
            idxPhonetic = head.indexOf('phonetic')
            idxTranslation = head.indexOf('translation')
            idxFrq = head.indexOf('frq')
            idxExchange = head.indexOf('exchange')
            continue
          }
        }

        const cols = parseCsvLine(line)
        const w = (cols[idxWord] || '').trim()
        if (!w || w.length > 64) continue
        const translation = (idxTranslation >= 0 ? cols[idxTranslation] || '' : '').trim()
        const exchange = (idxExchange >= 0 ? cols[idxExchange] || '' : '').trim()
        if (!translation && !exchange) continue
        const phonetic = (idxPhonetic >= 0 ? cols[idxPhonetic] || '' : '').trim()
        const frq = idxFrq >= 0 ? Number(cols[idxFrq] || 0) || 0 : 0

        ins.run(w.toLowerCase(), w, phonetic, translation, exchange, frq)
        count += 1

        if (count % 10_000 === 0) {
          dst.exec('COMMIT; BEGIN;')
          const now = Date.now()
          if (now - lastReportAt >= 200) {
            lastReportAt = now
            const ratio = fileSize > 0 ? Math.min(1, bytesRead / fileSize) : 0.5
            const pct = Math.min(92, Math.round(basePct + ratio * (92 - basePct)))
            this.emitProgress(onProgress, {
              phase: 'indexing',
              downloadedBytes: bytesRead,
              totalBytes: fileSize,
              indexedWords: count,
              percent: pct,
              message: `正在写入本地 SQLite 索引（已处理 ${count.toLocaleString()} 词）…`
            })
          }
        }
      }
      dst.exec('COMMIT')

      if (count === 0) {
        throw new Error('未解析到有效的 ECDICT 词条，请确认文件是 ecdict.csv')
      }

      this.emitProgress(onProgress, {
        phase: 'indexing',
        downloadedBytes: fileSize,
        totalBytes: fileSize,
        indexedWords: count,
        percent: 95,
        message: '正在建立高速查词索引…'
      })
      dst.exec('CREATE INDEX idx_entries_lower ON entries(word_lower);')
      dst.prepare('INSERT INTO meta(key, value) VALUES (?, ?)').run('word_count', String(count))
      dst.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
    } catch (err) {
      try {
        dst.close()
      } catch {
        // ignore
      }
      try {
        if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb)
      } catch {
        // ignore
      }
      throw err
    }

    dst.close()
    this.swapEcdictDb(tmpDb)
    const status = this.getEcdictStatus()
    this.emitProgress(onProgress, {
      phase: 'done',
      downloadedBytes: fileSize,
      totalBytes: fileSize,
      indexedWords: status.wordCount,
      percent: 100,
      message: `离线词典已就绪（共 ${status.wordCount.toLocaleString()} 词）`
    })
    return status
  }

  private swapEcdictDb(tmpDb: string): void {
    this.close()
    const target = this.ecdictPath()
    for (const f of [target, `${target}-wal`, `${target}-shm`]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f)
      } catch {
        // ignore
      }
    }
    fs.renameSync(tmpDb, target)
  }
}
