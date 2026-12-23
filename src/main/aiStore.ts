import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AiCoachReport,
  AiNotebookItem,
  AiPublicStatus,
  AiStory,
  AiWordNote
} from '@shared/types'
import { parseStoryOutput } from './aiPrompts'
import { deleteSecret, readSecretString, writeSecretString } from './secretStorage'

const MAX_STORIES = 30
const MAX_NOTEBOOK = 500

function maskSecret(key: string): string {
  const s = key.trim()
  if (!s) return ''
  if (s.length <= 8) return `${s.slice(0, 2)}••••`
  return `${s.slice(0, 4)}••••${s.slice(-4)}`
}

function safeWordFileName(word: string): string {
  const lower = word.trim().toLowerCase()
  const slug = lower.replace(/[^a-z0-9_-]/g, '_').slice(0, 48)
  const hash = crypto.createHash('sha1').update(lower).digest('hex').slice(0, 8)
  return `${slug || 'w'}_${hash}.json`
}

export class VocapAiStore {
  private cachedApiKey: string | null = null

  private rootDir(): string {
    return path.join(app.getPath('userData'), 'ai')
  }

  private wordNotesDir(): string {
    return path.join(this.rootDir(), 'word-notes')
  }

  private storiesPath(): string {
    return path.join(this.rootDir(), 'stories.json')
  }

  private notebookPath(): string {
    return path.join(this.rootDir(), 'notebook.json')
  }

  private coachPath(): string {
    return path.join(this.rootDir(), 'coach-latest.json')
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.wordNotesDir(), { recursive: true })
  }

  private readJson<T>(filePath: string, fallback: T): T {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T
    } catch {
      return fallback
    }
  }

  private writeJson(filePath: string, data: unknown, mode?: number): void {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode })
      if (mode && process.platform !== 'win32') {
        try {
          fs.chmodSync(tmpPath, mode)
        } catch {
          // ignore chmod failures on restricted FS
        }
      }
      fs.renameSync(tmpPath, filePath)
    } catch (err) {
      console.error(`[aiStore] failed writing ${path.basename(filePath)}:`, err)
    }
  }

  getApiKey(): string {
    if (this.cachedApiKey !== null) return this.cachedApiKey
    const raw = readSecretString('ai')
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { apiKey?: string }
        this.cachedApiKey = String(parsed.apiKey || '').trim()
        return this.cachedApiKey
      } catch {
        // ignore malformed payload
      }
    }
    this.cachedApiKey = ''
    return ''
  }

  setApiKey(apiKey: string): AiPublicStatus {
    const clean = String(apiKey || '').trim()
    this.cachedApiKey = clean
    if (!clean) {
      deleteSecret('ai')
      return this.getPublicStatus()
    }
    try {
      writeSecretString('ai', JSON.stringify({ apiKey: clean }))
    } catch (err) {
      console.error('[aiStore] failed writing ai apiKey:', err)
    }
    return this.getPublicStatus()
  }

  getWordNote(word: string): AiWordNote | null {
    const clean = word.trim()
    if (!clean) return null
    const p = path.join(this.wordNotesDir(), safeWordFileName(clean))
    if (!fs.existsSync(p)) return null
    return this.readJson<AiWordNote | null>(p, null)
  }

  saveWordNote(note: AiWordNote): AiWordNote {
    this.ensureDirs()
    const p = path.join(this.wordNotesDir(), safeWordFileName(note.word))
    this.writeJson(p, note)
    return note
  }

  addWordSentence(word: string, input: string, feedback: string): AiWordNote | null {
    const existing = this.getWordNote(word)
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      input: input.trim(),
      feedback: feedback.trim(),
      createdAt: Date.now()
    }
    const next: AiWordNote = existing
      ? {
          ...existing,
          savedSentences: [entry, ...(existing.savedSentences || [])].slice(0, 20),
          updatedAt: Date.now()
        }
      : {
          word: word.trim(),
          promptVersion: 0,
          model: '',
          raw: '',
          sections: [],
          familyWords: [],
          savedSentences: [entry],
          updatedAt: Date.now()
        }
    return this.saveWordNote(next)
  }

  deleteWordSentence(word: string, id: string): AiWordNote | null {
    const existing = this.getWordNote(word)
    if (!existing) return null
    const next: AiWordNote = {
      ...existing,
      savedSentences: (existing.savedSentences || []).filter((s) => s.id !== id),
      updatedAt: Date.now()
    }
    return this.saveWordNote(next)
  }

  listStories(): AiStory[] {
    const rawList = this.readJson<AiStory[]>(this.storiesPath(), [])
    // Auto-recover any older archived story whose english body failed previous strict heading match
    let dirty = false
    const hydrated = rawList.map((s) => {
      if (!s.english?.trim() && s.raw?.trim()) {
        const reparsed = parseStoryOutput(s.raw)
        if (reparsed.english) {
          dirty = true
          return {
            ...s,
            title: s.title === 'Vocap Micro Story' ? reparsed.title : s.title,
            english: reparsed.english,
            chinese: s.chinese || reparsed.chinese
          }
        }
      }
      return s
    })
    if (dirty) {
      this.writeJson(this.storiesPath(), hydrated)
    }
    return hydrated
  }

  saveStory(story: AiStory): AiStory[] {
    this.ensureDirs()
    const list = [story, ...this.listStories().filter((s) => s.id !== story.id)].slice(
      0,
      MAX_STORIES
    )
    this.writeJson(this.storiesPath(), list)
    return list
  }

  deleteStory(id: string): AiStory[] {
    const list = this.listStories().filter((s) => s.id !== id)
    this.writeJson(this.storiesPath(), list)
    return list
  }

  listNotebook(): AiNotebookItem[] {
    return this.readJson<AiNotebookItem[]>(this.notebookPath(), [])
  }

  addNotebook(item: {
    word: string
    phonetic?: string
    meaning: string
    contextSentence?: string
    note?: string
  }): AiNotebookItem[] {
    this.ensureDirs()
    const cleanWord = item.word.trim()
    if (!cleanWord) return this.listNotebook()
    const key = cleanWord.toLowerCase()
    const prev = this.listNotebook()
    const existing = prev.find((x) => x.word.toLowerCase() === key)
    const entry: AiNotebookItem = {
      id: existing?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      word: cleanWord,
      phonetic: item.phonetic?.trim() || existing?.phonetic || '',
      meaning: item.meaning.trim() || existing?.meaning || '',
      contextSentence: item.contextSentence?.trim() || existing?.contextSentence || '',
      note: item.note?.trim() || existing?.note || '',
      createdAt: Date.now()
    }
    const next = [entry, ...prev.filter((x) => x.word.toLowerCase() !== key)].slice(0, MAX_NOTEBOOK)
    this.writeJson(this.notebookPath(), next)
    return next
  }

  removeNotebook(id: string): AiNotebookItem[] {
    const next = this.listNotebook().filter((x) => x.id !== id)
    this.writeJson(this.notebookPath(), next)
    return next
  }

  getCoachReport(): AiCoachReport | null {
    const p = this.coachPath()
    if (!fs.existsSync(p)) return null
    return this.readJson<AiCoachReport | null>(p, null)
  }

  saveCoachReport(report: AiCoachReport): AiCoachReport {
    this.ensureDirs()
    this.writeJson(this.coachPath(), report)
    return report
  }

  clearCaches(): AiPublicStatus {
    // Clear AI-generated caches (word notes, stories, coach); preserve user's API key & AI notebook
    try {
      if (fs.existsSync(this.wordNotesDir())) {
        for (const f of fs.readdirSync(this.wordNotesDir())) {
          if (f.endsWith('.json')) {
            fs.unlinkSync(path.join(this.wordNotesDir(), f))
          }
        }
      }
      if (fs.existsSync(this.storiesPath())) fs.unlinkSync(this.storiesPath())
      if (fs.existsSync(this.coachPath())) fs.unlinkSync(this.coachPath())
    } catch {
      // ignore cleanup errors
    }
    return this.getPublicStatus()
  }

  getPublicStatus(): AiPublicStatus {
    const key = this.getApiKey()
    let wordNotes = 0
    try {
      if (fs.existsSync(this.wordNotesDir())) {
        wordNotes = fs.readdirSync(this.wordNotesDir()).filter((f) => f.endsWith('.json')).length
      }
    } catch {
      // ignore
    }
    return {
      hasApiKey: !!key,
      apiKeyMask: maskSecret(key),
      cacheStats: {
        wordNotes,
        stories: this.listStories().length,
        notebook: this.listNotebook().length,
        hasCoach: fs.existsSync(this.coachPath())
      }
    }
  }
}
