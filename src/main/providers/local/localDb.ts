// Pure local SQLite (node:sqlite + WAL) storage engine for offline custom wordbooks, progress, and daily stats.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  BookMeta,
  CalendarDay,
  ChapterItem,
  DashboardData,
  DictLookupResult,
  FsrsCardState,
  FsrsState,
  LocalWordBookMeta,
  OverviewData,
  OverviewDurationDay,
  OverviewLearnDay,
  ProgressState,
  SignInResult,
  StudyPlan,
  WordDetail,
  WordExample,
  WordItem,
  WordMark,
  WordPhrase,
  WordSense
} from '@shared/types'
import {
  FSRS_DEFAULT_RETENTION,
  FSRS_MASTERED_STABILITY_DAYS,
  type FsrsScheduleOutcome,
  scheduleFsrs
} from '@shared/fsrs'
import type { ParsedImportBook } from './importer'
import { buildLookupCandidates, cleanLookupQuery } from '../../dictService'

function parseYmdToStartTs(ymd?: string | null): number {
  if (!ymd || !/^\d{8}$/.test(ymd)) return 0
  const y = Number(ymd.slice(0, 4))
  const m = Number(ymd.slice(4, 6)) - 1
  const d = Number(ymd.slice(6, 8))
  return new Date(y, m, d, 0, 0, 0, 0).getTime()
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatYmd(d: Date, sep = ''): string {
  return `${d.getFullYear()}${sep}${pad2(d.getMonth() + 1)}${sep}${pad2(d.getDate())}`
}

function ymdOffset(days: number, sep = ''): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return formatYmd(d, sep)
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export class LocalVocapDb {
  private db: DatabaseSync | null = null

  private dbPath(): string {
    return path.join(app.getPath('userData'), 'local', 'vocap.db')
  }

  private ensureDb(): DatabaseSync {
    if (this.db) return this.db
    const target = this.dbPath()
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const db = new DatabaseSync(target)
    db.exec('PRAGMA journal_mode = WAL;')
    db.exec('PRAGMA synchronous = NORMAL;')
    db.exec('PRAGMA foreign_keys = ON;')
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        desc TEXT NOT NULL DEFAULT '',
        source_format TEXT NOT NULL DEFAULT 'txt',
        word_count INTEGER NOT NULL DEFAULT 0,
        has_native_chapters INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chapters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        name TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chapters_book ON chapters(book_id, seq);
      CREATE TABLE IF NOT EXISTS words (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        chapter_id INTEGER,
        seq INTEGER NOT NULL,
        word TEXT NOT NULL,
        word_lower TEXT NOT NULL,
        us TEXT NOT NULL DEFAULT '',
        uk TEXT NOT NULL DEFAULT '',
        senses_json TEXT NOT NULL DEFAULT '[]',
        examples_json TEXT NOT NULL DEFAULT '[]',
        phrases_json TEXT NOT NULL DEFAULT '[]',
        confuse_json TEXT NOT NULL DEFAULT '[]',
        audio_file TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_words_book_seq ON words(book_id, seq);
      CREATE INDEX IF NOT EXISTS idx_words_lower ON words(word_lower);
      CREATE TABLE IF NOT EXISTS progress (
        word_id INTEGER PRIMARY KEY REFERENCES words(id) ON DELETE CASCADE,
        book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        mark TEXT,
        learned_at INTEGER,
        next_review_ymd TEXT,
        review_count INTEGER NOT NULL DEFAULT 0,
        fav INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        fsrs_state INTEGER NOT NULL DEFAULT 0,
        stability REAL NOT NULL DEFAULT 0,
        difficulty REAL NOT NULL DEFAULT 0,
        lapses INTEGER NOT NULL DEFAULT 0,
        due_at INTEGER,
        last_review_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_progress_book ON progress(book_id);
      CREATE TABLE IF NOT EXISTS daily_stats (
        ymd TEXT PRIMARY KEY,
        learn_num INTEGER NOT NULL DEFAULT 0,
        review_num INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        signed_in INTEGER NOT NULL DEFAULT 0
      );
    `)
    this.migrateFsrsColumns(db)
    this.migrateWordsColumns(db)
    this.db = db
    return db
  }

  private migrateWordsColumns(db: DatabaseSync): void {
    const cols = db.prepare('PRAGMA table_info(words)').all() as Array<{ name?: string }>
    const existing = new Set(cols.map((c) => String(c.name || '')))
    if (!existing.has('audio_file')) {
      db.exec("ALTER TABLE words ADD COLUMN audio_file TEXT NOT NULL DEFAULT '';")
    }
  }

  getMediaRootDir(): string {
    return path.join(app.getPath('userData'), 'local', 'media')
  }

  readLocalAudioBase64(relPath: string): string | null {
    const clean = String(relPath || '')
      .trim()
      .replace(/^local-audio:\/\//i, '')
      .replace(/^\/+/, '')
    if (!clean || clean.includes('..') || path.isAbsolute(clean)) return null
    const root = path.resolve(this.getMediaRootDir())
    const full = path.resolve(root, clean)
    if (!full.startsWith(root + path.sep)) return null
    try {
      if (!fs.existsSync(full)) return null
      const buf = fs.readFileSync(full)
      return buf.length >= 64 ? buf.toString('base64') : null
    } catch {
      return null
    }
  }

  private migrateFsrsColumns(db: DatabaseSync): void {
    const cols = db.prepare('PRAGMA table_info(progress)').all() as Array<{ name?: string }>
    const existing = new Set(cols.map((c) => String(c.name || '')))
    const additions: Array<[string, string]> = [
      ['fsrs_state', 'INTEGER NOT NULL DEFAULT 0'],
      ['stability', 'REAL NOT NULL DEFAULT 0'],
      ['difficulty', 'REAL NOT NULL DEFAULT 0'],
      ['lapses', 'INTEGER NOT NULL DEFAULT 0'],
      ['due_at', 'INTEGER'],
      ['last_review_at', 'INTEGER']
    ]
    for (const [col, def] of additions) {
      if (!existing.has(col)) {
        db.exec(`ALTER TABLE progress ADD COLUMN ${col} ${def};`)
      }
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_progress_due ON progress(book_id, due_at);')
  }

  private hydrateFsrsFromRow(row: Record<string, unknown>): FsrsCardState | null {
    const st = Number(row.fsrs_state || 0) as FsrsState
    const stability = Number(row.stability || 0)
    const difficulty = Number(row.difficulty || 0)
    const reps = Number(row.review_count || 0)
    const lapses = Number(row.lapses || 0)
    const dueAt = Number(row.due_at || 0)
    const lastReviewAt = Number(row.last_review_at || 0)
    if (st > 0 && stability > 0) {
      return {
        state: st,
        stability,
        difficulty: difficulty > 0 ? difficulty : 5,
        reps,
        lapses,
        dueAt,
        lastReviewAt: lastReviewAt || Number(row.learned_at || 0)
      }
    }
    // Graceful migration for legacy v1.2.0 rows created before FSRS columns existed
    const learnedAt = Number(row.learned_at || 0)
    if (learnedAt > 0) {
      const mark = String(row.mark || 'familiar')
      const legacyStab = mark === 'known' ? 10 : 3
      const legacyDiff = mark === 'known' ? 3.5 : 5
      const legacyDue =
        parseYmdToStartTs(row.next_review_ymd ? String(row.next_review_ymd) : null) ||
        learnedAt + legacyStab * 86_400_000
      return {
        state: 2,
        stability: legacyStab,
        difficulty: legacyDiff,
        reps: Math.max(1, reps),
        lapses,
        dueAt: legacyDue,
        lastReviewAt: learnedAt
      }
    }
    return null
  }

  close(): void {
    if (!this.db) return
    try {
      this.db.close()
    } catch {
      // ignore
    }
    this.db = null
  }

  getDbFileSize(): number {
    try {
      const p = this.dbPath()
      return fs.existsSync(p) ? fs.statSync(p).size : 0
    } catch {
      return 0
    }
  }

  getMeta(key: string, fallback = ''): string {
    const db = this.ensureDb()
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      { value?: string } | undefined
    return row?.value ?? fallback
  }

  setMeta(key: string, value: string): void {
    const db = this.ensureDb()
    db.prepare(
      'INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, value)
  }

  getActiveBookId(): number {
    const saved = Number(this.getMeta('active_book_id', '0'))
    if (saved > 0) {
      const books = this.listBooks()
      if (books.some((b) => b.id === saved)) return saved
      if (books.length) {
        this.setMeta('active_book_id', String(books[0].id))
        return books[0].id
      }
      return 0
    }
    const books = this.listBooks()
    if (books.length) {
      this.setMeta('active_book_id', String(books[0].id))
      return books[0].id
    }
    return 0
  }

  setActiveBookId(bookId: number): void {
    this.setMeta('active_book_id', String(bookId))
  }

  getDailyLearn(): number {
    const n = Number(this.getMeta('daily_learn', '20'))
    return Number.isFinite(n) && n >= 5 ? Math.min(200, Math.round(n)) : 20
  }

  setDailyLearn(n: number): number {
    const clamped = Math.max(5, Math.min(200, Math.round(n)))
    this.setMeta('daily_learn', String(clamped))
    return clamped
  }

  listBooks(): LocalWordBookMeta[] {
    const db = this.ensureDb()
    const rows = db
      .prepare(
        'SELECT id, code, name, desc, source_format, word_count, created_at, updated_at FROM books ORDER BY updated_at DESC, id DESC'
      )
      .all() as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: Number(r.id),
      code: String(r.code || ''),
      name: String(r.name || ''),
      desc: String(r.desc || ''),
      count: Number(r.word_count || 0),
      sourceFormat: String(r.source_format || 'txt'),
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0)
    }))
  }

  importBook(parsed: ParsedImportBook, name: string, desc = ''): LocalWordBookMeta {
    const db = this.ensureDb()
    const now = Date.now()
    const cleanName = name.trim() || parsed.suggestedName || '自定义词书'
    const code = `LOCAL_${now.toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`

    db.exec('BEGIN')
    try {
      const insertBook = db.prepare(
        'INSERT INTO books(code, name, desc, source_format, word_count, has_native_chapters, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      const bookRes = insertBook.run(
        code,
        cleanName,
        desc.trim(),
        parsed.format,
        parsed.words.length,
        parsed.hasChapters ? 1 : 0,
        now,
        now
      )
      const bookId = Number(bookRes.lastInsertRowid)

      const insertChap = db.prepare('INSERT INTO chapters(book_id, seq, name) VALUES (?, ?, ?)')
      const insertWord = db.prepare(
        `INSERT INTO words(book_id, chapter_id, seq, word, word_lower, us, uk, senses_json, examples_json, phrases_json, confuse_json, audio_file)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )

      // Persist extracted Anki embedded human audio files under userData/local/media/<bookId>/
      const savedMediaNames = new Set<string>()
      if (parsed.mediaFiles && parsed.mediaFiles.size > 0) {
        const bookMediaDir = path.resolve(this.getMediaRootDir(), String(bookId))
        fs.mkdirSync(bookMediaDir, { recursive: true })
        for (const [safeName, buf] of parsed.mediaFiles.entries()) {
          try {
            const cleanName = path.basename(safeName)
            const destPath = path.resolve(bookMediaDir, cleanName)
            if (!destPath.startsWith(bookMediaDir + path.sep)) continue
            fs.writeFileSync(destPath, buf)
            savedMediaNames.add(cleanName)
          } catch {
            // ignore individual media write error
          }
        }
      }

      const chapIdMap = new Map<string, number>()
      let chapSeq = 0

      parsed.words.forEach((item, idx) => {
        const chapName = parsed.hasChapters
          ? item.chapter || '未分组'
          : `Unit ${Math.floor(idx / 20) + 1}`
        let chapId = chapIdMap.get(chapName)
        if (chapId === undefined) {
          chapSeq += 1
          const cr = insertChap.run(bookId, chapSeq, chapName)
          chapId = Number(cr.lastInsertRowid)
          chapIdMap.set(chapName, chapId)
        }
        const resolvedEx = (item.ex || []).map((ex) => {
          if (typeof ex.u === 'string' && ex.u.startsWith('local-audio-pending://')) {
            const fname = ex.u.slice('local-audio-pending://'.length)
            return {
              ...ex,
              u: savedMediaNames.has(fname) ? `local-audio://${bookId}/${fname}` : ''
            }
          }
          return ex
        })
        const wordAudioRel =
          item.audioFile && savedMediaNames.has(item.audioFile) ? `${bookId}/${item.audioFile}` : ''
        insertWord.run(
          bookId,
          chapId,
          idx + 1,
          item.w,
          item.w.toLowerCase(),
          item.us || '',
          item.uk || item.us || '',
          JSON.stringify(item.senses || []),
          JSON.stringify(resolvedEx),
          JSON.stringify(item.phr || []),
          JSON.stringify(item.confuse || []),
          wordAudioRel
        )
      })

      db.exec('COMMIT')
      this.setActiveBookId(bookId)
      return {
        id: bookId,
        code,
        name: cleanName,
        desc: desc.trim(),
        count: parsed.words.length,
        sourceFormat: parsed.format,
        createdAt: now,
        updatedAt: now
      }
    } catch (err) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      throw err
    }
  }

  deleteBook(bookId: number): boolean {
    const db = this.ensureDb()
    const res = db.prepare('DELETE FROM books WHERE id = ?').run(bookId)
    if (this.getActiveBookId() === bookId) {
      const remaining = this.listBooks()
      this.setActiveBookId(remaining[0]?.id || 0)
    }
    try {
      const bookMediaDir = path.join(this.getMediaRootDir(), String(bookId))
      if (fs.existsSync(bookMediaDir)) {
        fs.rmSync(bookMediaDir, { recursive: true, force: true })
      }
    } catch {
      // ignore media cleanup error
    }
    return Number(res.changes || 0) > 0
  }

  loadActiveBookBundle(): {
    meta: BookMeta
    words: WordItem[]
    chapters: ChapterItem[]
    progress: ProgressState
  } {
    const db = this.ensureDb()
    const bookId = this.getActiveBookId()
    if (!bookId) {
      return {
        meta: { book: '', bookId: 0, name: '未导入本地词书', count: 0 },
        words: [],
        chapters: [],
        progress: {
          marks: {},
          learned: {},
          lastSync: '',
          favs: {},
          bookId: 0,
          bookCode: '',
          bookName: '',
          bookVersion: 1
        }
      }
    }

    const bookRow = db
      .prepare('SELECT id, code, name, word_count FROM books WHERE id = ?')
      .get(bookId) as Record<string, unknown> | undefined
    if (!bookRow) {
      this.setActiveBookId(0)
      return this.loadActiveBookBundle()
    }

    const chapRows = db
      .prepare('SELECT id, seq, name FROM chapters WHERE book_id = ? ORDER BY seq ASC')
      .all(bookId) as Array<Record<string, unknown>>
    const chapMap = new Map<number, ChapterItem>()
    const chapters: ChapterItem[] = []
    for (const c of chapRows) {
      const item: ChapterItem = {
        id: Number(c.id),
        name: String(c.name || ''),
        words: []
      }
      chapMap.set(item.id, item)
      chapters.push(item)
    }

    const wordRows = db
      .prepare(
        'SELECT id, chapter_id, word, us, uk, senses_json FROM words WHERE book_id = ? ORDER BY seq ASC'
      )
      .all(bookId) as Array<Record<string, unknown>>
    const words: WordItem[] = []
    for (const r of wordRows) {
      const wid = Number(r.id)
      const cid = Number(r.chapter_id || 0)
      const chap = chapMap.get(cid)
      if (chap) {
        chap.words.push(wid)
      }
      words.push({
        id: wid,
        w: String(r.word || ''),
        us: String(r.us || ''),
        uk: String(r.uk || ''),
        senses: safeJson<WordSense[]>(r.senses_json, []),
        root: null,
        syn: [],
        fam: [],
        zpk: ''
      })
    }

    const progRows = db
      .prepare(
        `SELECT word_id, mark, learned_at, next_review_ymd, review_count, fav,
                fsrs_state, stability, difficulty, lapses, due_at, last_review_at
         FROM progress WHERE book_id = ?`
      )
      .all(bookId) as Array<Record<string, unknown>>
    const marks: Record<string, WordMark> = {}
    const learned: ProgressState['learned'] = {}
    const favs: Record<string, boolean> = {}
    for (const p of progRows) {
      const key = String(p.word_id)
      if (p.mark) marks[key] = p.mark as WordMark
      const fsrs = this.hydrateFsrsFromRow(p)
      const learnedAt = Number(p.learned_at || 0)
      if (learnedAt > 0 || fsrs) {
        const mastered = !!(
          fsrs &&
          fsrs.state === 2 &&
          fsrs.stability >= FSRS_MASTERED_STABILITY_DAYS
        )
        learned[key] = {
          at: learnedAt,
          mark: (p.mark as WordMark) || 'familiar',
          rd: p.next_review_ymd ? String(p.next_review_ymd) : undefined,
          st: mastered ? 4 : 3,
          fsrs: fsrs || undefined
        }
      }
      if (Number(p.fav) === 1) favs[key] = true
    }

    const code = String(bookRow.code || '')
    const name = String(bookRow.name || '')
    return {
      meta: { book: code, bookId, name, count: words.length },
      words,
      chapters,
      progress: {
        marks,
        learned,
        lastSync: 'local-sqlite',
        favs,
        bookId,
        bookCode: code,
        bookName: name,
        bookVersion: 1
      }
    }
  }

  private computeOfflineConfuseWords(bookId: number, wordId: number, targetWord: string): string[] {
    const target = targetWord.trim().toLowerCase()
    if (target.length < 3 || /\s/.test(target)) return []
    const db = this.ensureDb()
    const rows = db
      .prepare('SELECT id, word, word_lower FROM words WHERE book_id = ? AND id != ?')
      .all(bookId, wordId) as Array<{ id: number; word: string; word_lower: string }>
    if (!rows.length) return []

    const levenshtein = (a: string, b: string): number => {
      if (Math.abs(a.length - b.length) > 3) return 4
      const m = a.length
      const n = b.length
      const dp = new Uint8Array(n + 1)
      for (let j = 0; j <= n; j++) dp[j] = j
      for (let i = 1; i <= m; i++) {
        let prev = dp[0]
        dp[0] = i
        let rowMin = i
        for (let j = 1; j <= n; j++) {
          const tmp = dp[j]
          const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
          dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
          if (dp[j] < rowMin) rowMin = dp[j]
          prev = tmp
        }
        if (rowMin > 3) return 4
      }
      return dp[n]
    }

    const scored: Array<{ w: string; score: number }> = []
    const seen = new Set<string>([target])
    for (const r of rows) {
      const cand = String(r.word_lower || '').trim()
      if (!cand || cand.length < 3 || /\s/.test(cand) || seen.has(cand)) continue
      const lenDiff = Math.abs(cand.length - target.length)
      if (lenDiff > 3) continue
      let sharedPrefix = 0
      const maxPref = Math.min(target.length, cand.length)
      while (
        sharedPrefix < maxPref &&
        target.charCodeAt(sharedPrefix) === cand.charCodeAt(sharedPrefix)
      ) {
        sharedPrefix++
      }
      const dist = levenshtein(target, cand)
      if (dist <= 2 || (sharedPrefix >= 4 && dist <= 3)) {
        seen.add(cand)
        const score = (4 - dist) * 10 + sharedPrefix * 2 - lenDiff
        scored.push({ w: String(r.word), score })
      }
    }
    scored.sort((a, b) => b.score - a.score)
    return scored.slice(0, 6).map((x) => x.w)
  }

  getWordAudioFile(wordId: number): string {
    const db = this.ensureDb()
    const r = db.prepare('SELECT audio_file FROM words WHERE id = ?').get(wordId) as
      { audio_file?: string } | undefined
    return String(r?.audio_file || '')
  }

  updateWordExamples(wordId: number, examples: WordExample[]): void {
    if (!examples.length) return
    const db = this.ensureDb()
    db.prepare('UPDATE words SET examples_json = ? WHERE id = ?').run(
      JSON.stringify(examples),
      wordId
    )
  }

  getWordDetail(wordId: number): (WordDetail & { word?: string }) | null {
    const db = this.ensureDb()
    const r = db
      .prepare(
        'SELECT id, book_id, word, us, uk, senses_json, examples_json, phrases_json, confuse_json FROM words WHERE id = ?'
      )
      .get(wordId) as Record<string, unknown> | undefined
    if (!r) return null
    const word = String(r.word || '')
    let confuse = safeJson<string[]>(r.confuse_json, [])
    if (!confuse.length && word) {
      confuse = this.computeOfflineConfuseWords(Number(r.book_id), Number(r.id), word)
    }
    return {
      id: Number(r.id),
      word,
      us: String(r.us || ''),
      uk: String(r.uk || ''),
      senses: safeJson<WordSense[]>(r.senses_json, []),
      ex: safeJson<WordExample[]>(r.examples_json, []),
      phrase: safeJson<WordPhrase[]>(r.phrases_json, []),
      confuse
    }
  }

  lookupWord(query: string): DictLookupResult | null {
    const clean = cleanLookupQuery(query)
    if (!clean) return null
    const low = clean.toLowerCase()
    const db = this.ensureDb()
    const stmt = db.prepare(
      'SELECT word, us, uk, senses_json FROM words WHERE word_lower = ? ORDER BY length(senses_json) DESC LIMIT 1'
    )
    for (const cand of buildLookupCandidates(clean)) {
      const r = stmt.get(cand) as Record<string, unknown> | undefined
      if (r) {
        const senses = safeJson<WordSense[]>(r.senses_json, [])
        if (senses.length || r.us || r.uk) {
          const w = String(r.word || clean)
          const wLow = w.toLowerCase()
          return {
            query: clean,
            word: w,
            lemma: wLow !== low && wLow !== `${low}.` ? wLow : undefined,
            us: String(r.us || ''),
            uk: String(r.uk || ''),
            senses,
            source: 'local-books'
          }
        }
      }
    }
    return null
  }

  markWord(
    wordId: number,
    mark: WordMark,
    desiredRetention = FSRS_DEFAULT_RETENTION,
    now = Date.now()
  ): FsrsScheduleOutcome | null {
    const db = this.ensureDb()
    const wRow = db.prepare('SELECT book_id FROM words WHERE id = ?').get(wordId) as
      { book_id?: number } | undefined
    if (!wRow?.book_id) return null
    const bookId = Number(wRow.book_id)
    const prev = db
      .prepare(
        `SELECT mark, learned_at, next_review_ymd, review_count, fav,
                fsrs_state, stability, difficulty, lapses, due_at, last_review_at
         FROM progress WHERE word_id = ?`
      )
      .get(wordId) as Record<string, unknown> | undefined

    const prevCard = prev ? this.hydrateFsrsFromRow(prev) : null
    const outcome = scheduleFsrs(prevCard, mark, desiredRetention, now)
    const wasGraduatedBefore = !!(prev?.learned_at && Number(prev.learned_at) > 0)
    const nextLearnedAt = wasGraduatedBefore
      ? Number(prev!.learned_at)
      : outcome.graduated
        ? now
        : null

    db.prepare(
      `INSERT INTO progress(
         word_id, book_id, mark, learned_at, next_review_ymd, review_count, fav, updated_at,
         fsrs_state, stability, difficulty, lapses, due_at, last_review_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(word_id) DO UPDATE SET
         mark = excluded.mark,
         learned_at = COALESCE(excluded.learned_at, progress.learned_at),
         next_review_ymd = excluded.next_review_ymd,
         review_count = excluded.review_count,
         updated_at = excluded.updated_at,
         fsrs_state = excluded.fsrs_state,
         stability = excluded.stability,
         difficulty = excluded.difficulty,
         lapses = excluded.lapses,
         due_at = excluded.due_at,
         last_review_at = excluded.last_review_at`
    ).run(
      wordId,
      bookId,
      mark,
      nextLearnedAt,
      outcome.dueYmd,
      outcome.card.reps,
      prev?.fav ? Number(prev.fav) : 0,
      now,
      outcome.card.state,
      outcome.card.stability,
      outcome.card.difficulty,
      outcome.card.lapses,
      outcome.card.dueAt,
      outcome.card.lastReviewAt
    )

    if (outcome.graduated) {
      const today = formatYmd(new Date(now), '-')
      const learnInc = wasGraduatedBefore ? 0 : 1
      const reviewInc = wasGraduatedBefore ? 1 : 0
      db.prepare(
        `INSERT INTO daily_stats(ymd, learn_num, review_num, duration_ms, signed_in)
         VALUES (?, ?, ?, 0, 1)
         ON CONFLICT(ymd) DO UPDATE SET
           learn_num = daily_stats.learn_num + excluded.learn_num,
           review_num = daily_stats.review_num + excluded.review_num,
           signed_in = 1`
      ).run(today, learnInc, reviewInc)
    }

    return outcome
  }

  toggleFav(wordId: number, on: boolean): boolean {
    const db = this.ensureDb()
    const wRow = db.prepare('SELECT book_id FROM words WHERE id = ?').get(wordId) as
      { book_id?: number } | undefined
    if (!wRow?.book_id) return false
    const now = Date.now()
    db.prepare(
      `INSERT INTO progress(word_id, book_id, fav, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(word_id) DO UPDATE SET fav = excluded.fav, updated_at = excluded.updated_at`
    ).run(wordId, Number(wRow.book_id), on ? 1 : 0, now)
    return !!on
  }

  addDuration(ms: number): void {
    if (!ms || ms < 5000) return
    const db = this.ensureDb()
    const today = formatYmd(new Date(), '-')
    const safeMs = Math.min(ms, 3 * 3600 * 1000)
    db.prepare(
      `INSERT INTO daily_stats(ymd, learn_num, review_num, duration_ms, signed_in)
       VALUES (?, 0, 0, ?, 0)
       ON CONFLICT(ymd) DO UPDATE SET duration_ms = daily_stats.duration_ms + excluded.duration_ms`
    ).run(today, Math.round(safeMs))
  }

  signInToday(): SignInResult {
    const db = this.ensureDb()
    const today = formatYmd(new Date(), '-')
    const prev = db.prepare('SELECT signed_in FROM daily_stats WHERE ymd = ?').get(today) as
      { signed_in?: number } | undefined
    const alreadySigned = Number(prev?.signed_in || 0) === 1
    if (!alreadySigned) {
      db.prepare(
        `INSERT INTO daily_stats(ymd, learn_num, review_num, duration_ms, signed_in)
         VALUES (?, 0, 0, 0, 1)
         ON CONFLICT(ymd) DO UPDATE SET signed_in = 1`
      ).run(today)
    }
    const dash = this.getDashboard()
    return {
      ok: true,
      alreadySigned,
      continuousDays: dash.sign_in.continuous_days,
      totalDays: dash.sign_in.total_days,
      message: alreadySigned
        ? `今日已完成本地打卡（已连续 ${dash.sign_in.continuous_days} 天）`
        : `本地打卡成功！已连续学习 ${dash.sign_in.continuous_days} 天`,
      calendar: dash.calendar
    }
  }

  getPlan(): StudyPlan {
    return {
      mainbook_type: 0,
      mainbook_id: this.getActiveBookId(),
      mainbook_chapter_nos: null,
      mainbook_daily_learn: this.getDailyLearn(),
      matebook_id: 0,
      matebook_daily_learn: 0,
      newword: 0,
      studymode: 1
    }
  }

  getDashboard(): DashboardData {
    const db = this.ensureDb()
    const rows = db
      .prepare('SELECT ymd, learn_num, review_num, duration_ms, signed_in FROM daily_stats')
      .all() as Array<Record<string, unknown>>
    const byYmd = new Map<
      string,
      { learn: number; review: number; durationMs: number; signedIn: boolean }
    >()
    let totalDays = 0
    let totalAmount = 0
    let totalDurationMs = 0
    for (const r of rows) {
      const ymd = String(r.ymd || '')
      const learn = Number(r.learn_num || 0)
      const review = Number(r.review_num || 0)
      const durationMs = Number(r.duration_ms || 0)
      const signedIn = Number(r.signed_in || 0) === 1 || learn > 0 || review > 0
      if (signedIn) totalDays += 1
      totalAmount += learn + review
      totalDurationMs += durationMs
      byYmd.set(ymd, { learn, review, durationMs, signedIn })
    }

    // Continuous streak ending today (or yesterday if not yet checked in today)
    let continuous = 0
    const todayYmd = ymdOffset(0, '-')
    const startOffset = byYmd.get(todayYmd)?.signedIn ? 0 : -1
    for (let d = startOffset; d >= -3650; d--) {
      if (byYmd.get(ymdOffset(d, '-'))?.signedIn) continuous += 1
      else break
    }

    const calendar: CalendarDay[] = []
    for (let d = -27; d <= 0; d++) {
      const dt = new Date()
      dt.setHours(0, 0, 0, 0)
      dt.setDate(dt.getDate() + d)
      const ymd = formatYmd(dt, '-')
      const rec = byYmd.get(ymd)
      const studied = (rec?.learn || 0) + (rec?.review || 0)
      calendar.push({
        date: ymd,
        timestamp: dt.getTime(),
        study: studied > 0 ? 1 : 0,
        sign_in: rec?.signedIn ? 1 : 0
      })
    }

    const todayRec = byYmd.get(todayYmd)
    const todayDurMs = todayRec?.durationMs || 0
    return {
      learn: {
        today: {
          amount: (todayRec?.learn || 0) + (todayRec?.review || 0),
          duration: Math.round(todayDurMs / 60000),
          durationInSec: Math.round(todayDurMs / 1000)
        },
        total: {
          amount: totalAmount,
          duration: Math.round(totalDurationMs / 60000),
          durationInSec: Math.round(totalDurationMs / 1000)
        }
      },
      sign_in: { continuous_days: continuous, total_days: totalDays },
      calendar,
      fetchedAt: Date.now()
    }
  }

  getOverview(): OverviewData {
    const db = this.ensureDb()
    const rows = db
      .prepare('SELECT ymd, learn_num, review_num, duration_ms FROM daily_stats')
      .all() as Array<Record<string, unknown>>

    const byYmd = new Map<string, { learn: number; review: number; min: number }>()
    const byYm = new Map<string, { learn: number; review: number; min: number }>()
    let totalDurationMs = 0

    for (const r of rows) {
      const ymd = String(r.ymd || '')
      const learn = Number(r.learn_num || 0)
      const review = Number(r.review_num || 0)
      const durMs = Number(r.duration_ms || 0)
      const min = Math.round(durMs / 60000)
      totalDurationMs += durMs
      byYmd.set(ymd, { learn, review, min })

      const ym = ymd.slice(0, 7)
      const prev = byYm.get(ym) || { learn: 0, review: 0, min: 0 }
      prev.learn += learn
      prev.review += review
      prev.min += min
      byYm.set(ym, prev)
    }

    const weekLearn: OverviewLearnDay[] = []
    const weekDuration: OverviewDurationDay[] = []
    for (let i = -6; i <= 0; i++) {
      const d = new Date()
      d.setDate(d.getDate() + i)
      const ymd = formatYmd(d, '-')
      const label = i === 0 ? '今日' : `${d.getMonth() + 1}-${d.getDate()}`
      const rec = byYmd.get(ymd)
      weekLearn.push({ date: label, learnNum: rec?.learn || 0, reviewNum: rec?.review || 0 })
      weekDuration.push({ date: label, duration: rec?.min || 0 })
    }

    const monthLearn: OverviewLearnDay[] = []
    const monthDuration: OverviewDurationDay[] = []
    const now = new Date()
    for (let m = 47; m >= 0; m--) {
      const d = new Date(now.getFullYear(), now.getMonth() - m, 1)
      const ym = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
      const label = m === 0 ? '本月' : `${d.getMonth() + 1}月`
      const rec = byYm.get(ym)
      monthLearn.push({ date: label, learnNum: rec?.learn || 0, reviewNum: rec?.review || 0 })
      monthDuration.push({ date: label, duration: rec?.min || 0 })
    }

    return {
      week: {
        learnList: weekLearn,
        durationList: weekDuration,
        totalDurationNum: Math.round(totalDurationMs / 60000),
        currentTimeMillis: Date.now()
      },
      month: {
        learnList: monthLearn,
        durationList: monthDuration
      },
      fetchedAt: Date.now()
    }
  }

  exportBookPayload(bookId: number): Record<string, unknown> | null {
    const db = this.ensureDb()
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId) as
      Record<string, unknown> | undefined
    if (!book) return null
    const chapRows = db
      .prepare('SELECT id, name FROM chapters WHERE book_id = ?')
      .all(bookId) as Array<{ id: number; name: string }>
    const chapName = new Map(chapRows.map((c) => [c.id, c.name]))
    const words = db
      .prepare('SELECT * FROM words WHERE book_id = ? ORDER BY seq ASC')
      .all(bookId) as Array<Record<string, unknown>>

    return {
      schema: 'vocap.local-book.v1',
      exportedAt: new Date().toISOString(),
      code: book.code,
      name: book.name,
      desc: book.desc,
      sourceFormat: book.source_format || 'json',
      words: words.map((w) => ({
        w: w.word,
        us: w.us,
        uk: w.uk,
        senses: safeJson<WordSense[]>(w.senses_json, []),
        ex: safeJson<WordExample[]>(w.examples_json, []),
        phr: safeJson<WordPhrase[]>(w.phrases_json, []),
        confuse: safeJson<string[]>(w.confuse_json, []),
        chapter: chapName.get(Number(w.chapter_id || 0)) || undefined
      }))
    }
  }

  exportFullBackupPayload(): Record<string, unknown> {
    const db = this.ensureDb()
    const books = this.listBooks().map((b) => this.exportBookPayload(b.id))
    const dailyStats = db
      .prepare(
        'SELECT ymd, learn_num, review_num, duration_ms, signed_in FROM daily_stats ORDER BY ymd ASC'
      )
      .all()
    const progress = db
      .prepare(
        `SELECT b.code AS book_code, b.name AS book_name, w.word, p.mark, p.learned_at, p.next_review_ymd,
                p.review_count, p.fav, p.updated_at, p.fsrs_state, p.stability, p.difficulty,
                p.lapses, p.due_at, p.last_review_at
         FROM progress p
         JOIN words w ON w.id = p.word_id
         JOIN books b ON b.id = p.book_id
         ORDER BY p.updated_at ASC`
      )
      .all()
    return {
      schema: 'vocap.local-backup.v2',
      exportedAt: new Date().toISOString(),
      dailyLearn: this.getDailyLearn(),
      books,
      progress,
      dailyStats
    }
  }

  enrichBookWithEcdict(
    bookId: number,
    lookupEcdict: (word: string) => DictLookupResult | null
  ): { checkedCount: number; updatedCount: number } {
    const db = this.ensureDb()
    const rows = db
      .prepare(
        `SELECT id, word, us, uk, senses_json FROM words
         WHERE book_id = ? AND (us = '' OR uk = '' OR senses_json = '[]' OR senses_json = '')`
      )
      .all(bookId) as Array<Record<string, unknown>>

    if (!rows.length) return { checkedCount: 0, updatedCount: 0 }

    const upd = db.prepare('UPDATE words SET us = ?, uk = ?, senses_json = ? WHERE id = ?')
    let updatedCount = 0

    db.exec('BEGIN')
    try {
      for (const r of rows) {
        const w = String(r.word || '').trim()
        if (!w) continue
        const hit = lookupEcdict(w)
        if (!hit) continue
        const curUs = String(r.us || '')
        const curUk = String(r.uk || '')
        const curSenses = safeJson<WordSense[]>(r.senses_json, [])
        const nextUs = curUs || hit.us || hit.uk || ''
        const nextUk = curUk || hit.uk || hit.us || ''
        const nextSenses = curSenses.length ? curSenses : hit.senses || []
        if (nextUs !== curUs || nextUk !== curUk || nextSenses.length !== curSenses.length) {
          upd.run(nextUs, nextUk, JSON.stringify(nextSenses), Number(r.id))
          updatedCount += 1
        }
      }
      db.exec('COMMIT')
    } catch (err) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      throw err
    }

    return { checkedCount: rows.length, updatedCount }
  }

  addWordToNotebook(params: {
    word: string
    us?: string
    uk?: string
    senses?: WordSense[]
    example?: string
    exampleZh?: string
  }): { bookId: number; wordId: number; added: boolean; bookName: string } {
    const cleanW = params.word.trim()
    if (!cleanW) throw new Error('单词不能为空')
    const db = this.ensureDb()
    const now = Date.now()
    const nbCode = 'LOCAL_NOTEBOOK'
    const nbName = '我的本地生词本'

    let bookRow = db
      .prepare('SELECT id, name, word_count FROM books WHERE code = ?')
      .get(nbCode) as { id?: number; name?: string; word_count?: number } | undefined

    if (!bookRow?.id) {
      const ins = db
        .prepare(
          'INSERT INTO books(code, name, desc, source_format, word_count, has_native_chapters, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)'
        )
        .run(nbCode, nbName, '随查随收的离线生词本，自动纳入 FSRS 复习队列', 'notebook', now, now)
      bookRow = { id: Number(ins.lastInsertRowid), name: nbName, word_count: 0 }
    }
    const bookId = Number(bookRow.id)
    const bookName = String(bookRow.name || nbName)
    const low = cleanW.toLowerCase()

    const existing = db
      .prepare(
        'SELECT id, us, uk, senses_json, examples_json FROM words WHERE book_id = ? AND word_lower = ?'
      )
      .get(bookId, low) as Record<string, unknown> | undefined

    const nextEx: WordExample[] = params.example?.trim()
      ? [
          {
            e: params.example.trim(),
            c: (params.exampleZh || '').trim(),
            b: '语境例句',
            u: '',
            i: ''
          }
        ]
      : []

    if (existing?.id) {
      const curUs = String(existing.us || '')
      const curUk = String(existing.uk || '')
      const curSenses = safeJson<WordSense[]>(existing.senses_json, [])
      const curEx = safeJson<WordExample[]>(existing.examples_json, [])
      const mergedUs = curUs || params.us || ''
      const mergedUk = curUk || params.uk || mergedUs
      const mergedSenses = curSenses.length ? curSenses : params.senses || []
      const mergedEx = curEx.length ? curEx : nextEx
      db.prepare(
        'UPDATE words SET us = ?, uk = ?, senses_json = ?, examples_json = ? WHERE id = ?'
      ).run(
        mergedUs,
        mergedUk,
        JSON.stringify(mergedSenses),
        JSON.stringify(mergedEx),
        Number(existing.id)
      )
      return { bookId, wordId: Number(existing.id), added: false, bookName }
    }

    const nextSeq = Number(bookRow.word_count || 0) + 1
    const chapName = `Unit ${Math.floor((nextSeq - 1) / 20) + 1}`
    let chapRow = db
      .prepare('SELECT id FROM chapters WHERE book_id = ? AND name = ?')
      .get(bookId, chapName) as { id?: number } | undefined
    if (!chapRow?.id) {
      const chapSeq = Math.floor((nextSeq - 1) / 20) + 1
      const cr = db
        .prepare('INSERT INTO chapters(book_id, seq, name) VALUES (?, ?, ?)')
        .run(bookId, chapSeq, chapName)
      chapRow = { id: Number(cr.lastInsertRowid) }
    }

    const res = db
      .prepare(
        `INSERT INTO words(book_id, chapter_id, seq, word, word_lower, us, uk, senses_json, examples_json, phrases_json, confuse_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]')`
      )
      .run(
        bookId,
        Number(chapRow.id),
        nextSeq,
        cleanW,
        low,
        params.us || '',
        params.uk || params.us || '',
        JSON.stringify(params.senses || []),
        JSON.stringify(nextEx)
      )
    db.prepare('UPDATE books SET word_count = ?, updated_at = ? WHERE id = ?').run(
      nextSeq,
      now,
      bookId
    )
    if (!this.getActiveBookId()) {
      this.setActiveBookId(bookId)
    }
    return { bookId, wordId: Number(res.lastInsertRowid), added: true, bookName }
  }

  importBackupPayload(payload: Record<string, unknown>): {
    importedBooks: number
    mergedProgress: number
    mergedDays: number
  } {
    const schema = String(payload.schema || '')
    if (!schema.startsWith('vocap.local-backup.') && !Array.isArray(payload.books)) {
      throw new Error('无效的 Vocap 本地备份文件格式')
    }
    const db = this.ensureDb()
    const now = Date.now()
    let importedBooks = 0
    let mergedProgress = 0
    let mergedDays = 0

    db.exec('BEGIN')
    try {
      if (typeof payload.dailyLearn === 'number' && payload.dailyLearn >= 5) {
        this.setDailyLearn(payload.dailyLearn)
      }

      const bookIdByCodeOrName = new Map<string, number>()
      const existingBooks = db.prepare('SELECT id, code, name FROM books').all() as Array<{
        id: number
        code: string
        name: string
      }>
      for (const b of existingBooks) {
        bookIdByCodeOrName.set(`code:${b.code}`, b.id)
        bookIdByCodeOrName.set(`name:${b.name}`, b.id)
      }

      const rawBooks = Array.isArray(payload.books) ? payload.books : []
      for (const rawBook of rawBooks) {
        if (!rawBook || typeof rawBook !== 'object') continue
        const bo = rawBook as Record<string, unknown>
        const bName = String(bo.name || '').trim()
        const bCode = String(bo.code || '').trim()
        const bDesc = String(bo.desc || '').trim()
        const bFmt = String(bo.sourceFormat || 'json')
        const rawWords = Array.isArray(bo.words) ? bo.words : []
        if (!bName || !rawWords.length) continue

        let bookId =
          (bCode ? bookIdByCodeOrName.get(`code:${bCode}`) : undefined) ??
          bookIdByCodeOrName.get(`name:${bName}`)

        if (!bookId) {
          const finalCode =
            bCode ||
            `LOCAL_${now.toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`
          const hasCh = rawWords.some(
            (w) => !!(w && typeof w === 'object' && (w as Record<string, unknown>).chapter)
          )
          const insB = db
            .prepare(
              'INSERT INTO books(code, name, desc, source_format, word_count, has_native_chapters, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)'
            )
            .run(finalCode, bName, bDesc, bFmt, hasCh ? 1 : 0, now, now)
          bookId = Number(insB.lastInsertRowid)
          bookIdByCodeOrName.set(`code:${finalCode}`, bookId)
          bookIdByCodeOrName.set(`name:${bName}`, bookId)
          importedBooks += 1
        }

        const existingWords = new Set(
          (
            db.prepare('SELECT word_lower FROM words WHERE book_id = ?').all(bookId) as Array<{
              word_lower: string
            }>
          ).map((r) => r.word_lower)
        )
        const chapMap = new Map<string, number>()
        const existingChaps = db
          .prepare('SELECT id, name FROM chapters WHERE book_id = ?')
          .all(bookId) as Array<{ id: number; name: string }>
        for (const ch of existingChaps) chapMap.set(ch.name, ch.id)

        let seq = existingWords.size
        let chapSeq = existingChaps.length
        const insChap = db.prepare('INSERT INTO chapters(book_id, seq, name) VALUES (?, ?, ?)')
        const insWord = db.prepare(
          `INSERT INTO words(book_id, chapter_id, seq, word, word_lower, us, uk, senses_json, examples_json, phrases_json, confuse_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )

        for (const rw of rawWords) {
          if (!rw || typeof rw !== 'object') continue
          const wo = rw as Record<string, unknown>
          const w = String(wo.w || '').trim()
          if (!w) continue
          const low = w.toLowerCase()
          if (existingWords.has(low)) continue
          existingWords.add(low)
          seq += 1

          const chapName =
            String(wo.chapter || '').trim() || `Unit ${Math.floor((seq - 1) / 20) + 1}`
          let chapId = chapMap.get(chapName)
          if (chapId === undefined) {
            chapSeq += 1
            const cr = insChap.run(bookId, chapSeq, chapName)
            chapId = Number(cr.lastInsertRowid)
            chapMap.set(chapName, chapId)
          }

          insWord.run(
            bookId,
            chapId,
            seq,
            w,
            low,
            String(wo.us || ''),
            String(wo.uk || wo.us || ''),
            JSON.stringify(Array.isArray(wo.senses) ? wo.senses : []),
            JSON.stringify(Array.isArray(wo.ex) ? wo.ex : []),
            JSON.stringify(Array.isArray(wo.phr) ? wo.phr : []),
            JSON.stringify(Array.isArray(wo.confuse) ? wo.confuse : [])
          )
        }
        db.prepare('UPDATE books SET word_count = ?, updated_at = ? WHERE id = ?').run(
          seq,
          now,
          bookId
        )
      }

      // Merge FSRS progress (Last-Write-Wins by updated_at / last_review_at; fav OR-preserved)
      const rawProg = Array.isArray(payload.progress) ? payload.progress : []
      const findWord = db.prepare('SELECT id FROM words WHERE book_id = ? AND word_lower = ?')
      const getLocalProg = db.prepare('SELECT updated_at, fav FROM progress WHERE word_id = ?')
      const upsertProg = db.prepare(
        `INSERT INTO progress(
           word_id, book_id, mark, learned_at, next_review_ymd, review_count, fav, updated_at,
           fsrs_state, stability, difficulty, lapses, due_at, last_review_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(word_id) DO UPDATE SET
           mark = excluded.mark,
           learned_at = excluded.learned_at,
           next_review_ymd = excluded.next_review_ymd,
           review_count = excluded.review_count,
           fav = excluded.fav,
           updated_at = excluded.updated_at,
           fsrs_state = excluded.fsrs_state,
           stability = excluded.stability,
           difficulty = excluded.difficulty,
           lapses = excluded.lapses,
           due_at = excluded.due_at,
           last_review_at = excluded.last_review_at`
      )

      for (const rp of rawProg) {
        if (!rp || typeof rp !== 'object') continue
        const po = rp as Record<string, unknown>
        const bCode = String(po.book_code || '')
        const bName = String(po.book_name || '')
        const word = String(po.word || '')
          .trim()
          .toLowerCase()
        if (!word) continue
        const bookId =
          (bCode ? bookIdByCodeOrName.get(`code:${bCode}`) : undefined) ??
          (bName ? bookIdByCodeOrName.get(`name:${bName}`) : undefined)
        if (!bookId) continue
        const wRow = findWord.get(bookId, word) as { id?: number } | undefined
        if (!wRow?.id) continue
        const wordId = Number(wRow.id)
        const remoteUpdated = Number(po.updated_at || po.last_review_at || po.learned_at || 0)
        const localRow = getLocalProg.get(wordId) as
          { updated_at?: number; fav?: number } | undefined
        const localUpdated = Number(localRow?.updated_at || 0)

        if (!localRow || remoteUpdated > localUpdated) {
          upsertProg.run(
            wordId,
            bookId,
            po.mark ? String(po.mark) : null,
            po.learned_at ? Number(po.learned_at) : null,
            po.next_review_ymd ? String(po.next_review_ymd) : null,
            Number(po.review_count || 0),
            Number(po.fav || 0),
            remoteUpdated || now,
            Number(po.fsrs_state || 0),
            Number(po.stability || 0),
            Number(po.difficulty || 0),
            Number(po.lapses || 0),
            po.due_at ? Number(po.due_at) : null,
            po.last_review_at ? Number(po.last_review_at) : null
          )
          mergedProgress += 1
        }
      }

      // Merge daily_stats idempotently (MAX per day prevents double-counting across repeated syncs)
      const rawStats = Array.isArray(payload.dailyStats) ? payload.dailyStats : []
      const upsertStat = db.prepare(
        `INSERT INTO daily_stats(ymd, learn_num, review_num, duration_ms, signed_in)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(ymd) DO UPDATE SET
           learn_num = MAX(daily_stats.learn_num, excluded.learn_num),
           review_num = MAX(daily_stats.review_num, excluded.review_num),
           duration_ms = MAX(daily_stats.duration_ms, excluded.duration_ms),
           signed_in = MAX(daily_stats.signed_in, excluded.signed_in)`
      )
      for (const rs of rawStats) {
        if (!rs || typeof rs !== 'object') continue
        const so = rs as Record<string, unknown>
        const ymd = String(so.ymd || '').trim()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue
        upsertStat.run(
          ymd,
          Number(so.learn_num || 0),
          Number(so.review_num || 0),
          Number(so.duration_ms || 0),
          Number(so.signed_in || 0) ? 1 : 0
        )
        mergedDays += 1
      }

      db.exec('COMMIT')
    } catch (err) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore
      }
      throw err
    }

    if (!this.getActiveBookId()) {
      const books = this.listBooks()
      if (books.length) this.setActiveBookId(books[0].id)
    }

    return { importedBooks, mergedProgress, mergedDays }
  }
}
