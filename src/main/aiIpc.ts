import { ipcMain } from 'electron'
import type {
  AiCoachReport,
  AiLookupResult,
  AiProviderPreset,
  AiStory,
  AiStoryLevel,
  AiStoryStyle,
  AiStreamEvent,
  AiWordNote,
  OverviewData,
  WordSense
} from '@shared/types'
import type { VocapStore } from './store'
import { VocapAiStore } from './aiStore'
import { VocapAiClient } from './aiClient'
import {
  AI_WORD_NOTE_PROMPT_VERSION,
  buildCoachMessages,
  buildContextLookupMessages,
  buildSentenceReviewMessages,
  buildStoryMessages,
  buildWordNoteMessages,
  extractFamilyWords,
  extractStructuredWordData,
  parseLookupExtractedWords,
  parseMarkdownSections,
  parseStoryOutput,
  stripThinkingTags
} from './aiPrompts'

export interface AiIpcDeps {
  store: VocapStore
  aiStore: VocapAiStore
  aiClient: VocapAiClient
  sendStream: (ev: AiStreamEvent) => void
}

export function registerAiIpc(deps: AiIpcDeps): void {
  const { store, aiStore, aiClient, sendStream } = deps

  const getRuntimeAiCfg = () => ({
    ...store.settings.ai,
    apiKey: aiStore.getApiKey()
  })

  ipcMain.handle('ai-get-status', () => aiStore.getPublicStatus())

  ipcMain.handle('ai-set-api-key', (_e, apiKey: string) => aiStore.setApiKey(apiKey))

  ipcMain.handle(
    'ai-test-connection',
    async (
      _e,
      override?: {
        baseUrl?: string
        model?: string
        apiKey?: string
        provider?: AiProviderPreset
      }
    ) => {
      const cfg = getRuntimeAiCfg()
      const targetUrl = override?.baseUrl ?? cfg.baseUrl
      let sameOrigin = true
      if (override?.baseUrl !== undefined && override.baseUrl.trim() !== cfg.baseUrl.trim()) {
        try {
          sameOrigin = new URL(override.baseUrl).origin === new URL(cfg.baseUrl).origin
        } catch {
          sameOrigin = false
        }
      }
      return aiClient.testConnection({
        baseUrl: targetUrl,
        model: override?.model ?? cfg.model,
        apiKey: override?.apiKey !== undefined ? override.apiKey : sameOrigin ? cfg.apiKey : '',
        provider: override?.provider ?? cfg.provider
      })
    }
  )

  ipcMain.handle('ai-clear-cache', () => aiStore.clearCaches())

  ipcMain.handle('ai-abort', (_e, requestId: string) => {
    if (requestId) aiClient.abort(requestId)
  })

  // ---------------- Word Deep Note ----------------
  ipcMain.handle('ai-get-word-note', (_e, word: string) => aiStore.getWordNote(word))

  ipcMain.handle(
    'ai-generate-word-note',
    async (
      _e,
      params: {
        requestId: string
        word: string
        senses: WordSense[]
        confuse: string[]
        force?: boolean
      }
    ): Promise<{ ok: boolean; note?: AiWordNote; cached?: boolean; error?: string }> => {
      const cleanWord = String(params.word || '').trim()
      if (!cleanWord) return { ok: false, error: '无效词条' }

      const existing = aiStore.getWordNote(cleanWord)
      if (
        !params.force &&
        existing &&
        existing.raw &&
        existing.promptVersion === AI_WORD_NOTE_PROMPT_VERSION
      ) {
        return { ok: true, note: existing, cached: true }
      }

      const cfg = getRuntimeAiCfg()
      try {
        const res = await aiClient.streamChat({
          requestId: params.requestId,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          provider: cfg.provider,
          messages: buildWordNoteMessages({
            word: cleanWord,
            senses: params.senses || [],
            confuse: params.confuse || [],
            userContext: cfg.userContext
          }),
          temperature: 0.4,
          maxTokens: 1500,
          onDelta: (delta) => {
            sendStream({ requestId: params.requestId, kind: 'word-note', delta })
          }
        })
        if (res.aborted) {
          return { ok: false, error: '已取消' }
        }
        const cleanedText = stripThinkingTags(res.text)
        const sections = parseMarkdownSections(cleanedText)
        const structured = extractStructuredWordData(sections)
        const note: AiWordNote = {
          word: cleanWord,
          promptVersion: AI_WORD_NOTE_PROMPT_VERSION,
          model: cfg.model,
          raw: cleanedText,
          sections,
          familyWords: extractFamilyWords(sections),
          structured,
          savedSentences: existing?.savedSentences || [],
          updatedAt: Date.now()
        }
        aiStore.saveWordNote(note)
        sendStream({ requestId: params.requestId, kind: 'word-note', done: true, payload: note })
        return { ok: true, note, cached: false }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendStream({ requestId: params.requestId, kind: 'word-note', error: message, done: true })
        return { ok: false, error: message }
      }
    }
  )

  // ---------------- Micro Sentence Review ----------------
  ipcMain.handle(
    'ai-review-sentence',
    async (
      _e,
      params: {
        requestId: string
        word: string
        senses: WordSense[]
        sentence: string
      }
    ): Promise<{ ok: boolean; feedback?: string; error?: string }> => {
      const sentence = String(params.sentence || '').trim()
      if (!sentence) return { ok: false, error: '请输入一句英文或中英混写造句' }

      const cfg = getRuntimeAiCfg()
      try {
        const res = await aiClient.streamChat({
          requestId: params.requestId,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          provider: cfg.provider,
          messages: buildSentenceReviewMessages({
            word: params.word,
            senses: params.senses || [],
            sentence,
            userContext: cfg.userContext
          }),
          temperature: 0.45,
          maxTokens: 900,
          onDelta: (delta) => {
            sendStream({ requestId: params.requestId, kind: 'sentence-review', delta })
          }
        })
        if (res.aborted) return { ok: false, error: '已取消' }
        const feedback = stripThinkingTags(res.text)
        sendStream({
          requestId: params.requestId,
          kind: 'sentence-review',
          done: true,
          payload: feedback
        })
        return { ok: true, feedback }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendStream({
          requestId: params.requestId,
          kind: 'sentence-review',
          error: message,
          done: true
        })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    'ai-save-word-sentence',
    (_e, params: { word: string; input: string; feedback: string }) =>
      aiStore.addWordSentence(params.word, params.input, params.feedback)
  )

  ipcMain.handle('ai-delete-word-sentence', (_e, params: { word: string; id: string }) =>
    aiStore.deleteWordSentence(params.word, params.id)
  )

  // ---------------- Micro Story Generator ----------------
  ipcMain.handle('ai-list-stories', () => aiStore.listStories())

  ipcMain.handle('ai-delete-story', (_e, id: string) => aiStore.deleteStory(id))

  ipcMain.handle(
    'ai-generate-story',
    async (
      _e,
      params: {
        requestId: string
        words: Array<{ w: string; meaning?: string }>
        style: AiStoryStyle
        level: AiStoryLevel
      }
    ): Promise<{ ok: boolean; story?: AiStory; error?: string }> => {
      const list = (params.words || []).filter((x) => x.w?.trim()).slice(0, 20)
      if (!list.length) return { ok: false, error: '请至少选择 1 个目标单词' }

      const cfg = getRuntimeAiCfg()
      try {
        const res = await aiClient.streamChat({
          requestId: params.requestId,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          provider: cfg.provider,
          messages: buildStoryMessages({
            words: list,
            style: params.style,
            level: params.level,
            userContext: cfg.userContext
          }),
          temperature: 0.7,
          maxTokens: 2048,
          onDelta: (delta) => {
            sendStream({ requestId: params.requestId, kind: 'story', delta })
          }
        })
        if (res.aborted) return { ok: false, error: '已取消' }
        const cleanedText = stripThinkingTags(res.text)
        const parsed = parseStoryOutput(cleanedText)
        if (!parsed.english) {
          const msg =
            '模型未返回有效短文正文（可能是思维链模型耗尽输出额度），请重试或切换非推理模型'
          sendStream({ requestId: params.requestId, kind: 'story', error: msg, done: true })
          return { ok: false, error: msg }
        }
        const story: AiStory = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: parsed.title,
          words: list.map((x) => x.w),
          style: params.style,
          level: params.level,
          english: parsed.english,
          chinese: parsed.chinese,
          raw: cleanedText,
          model: cfg.model,
          createdAt: Date.now()
        }
        aiStore.saveStory(story)
        sendStream({ requestId: params.requestId, kind: 'story', done: true, payload: story })
        return { ok: true, story }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendStream({ requestId: params.requestId, kind: 'story', error: message, done: true })
        return { ok: false, error: message }
      }
    }
  )

  // ---------------- Clipboard / Context Lookup + Local AI Notebook ----------------
  ipcMain.handle(
    'ai-context-lookup',
    async (
      _e,
      params: { requestId: string; text: string; focusWord?: string }
    ): Promise<{ ok: boolean; result?: AiLookupResult; error?: string }> => {
      const clean = String(params.text || '').trim()
      if (!clean) return { ok: false, error: '请粘贴或输入要精讲的英文单词或句子' }

      const cfg = getRuntimeAiCfg()
      try {
        const res = await aiClient.streamChat({
          requestId: params.requestId,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          provider: cfg.provider,
          messages: buildContextLookupMessages({
            text: clean,
            focusWord: params.focusWord,
            userContext: cfg.userContext
          }),
          temperature: 0.35,
          maxTokens: 1400,
          onDelta: (delta) => {
            sendStream({ requestId: params.requestId, kind: 'lookup', delta })
          }
        })
        if (res.aborted) return { ok: false, error: '已取消' }
        const cleanedText = stripThinkingTags(res.text)
        const result: AiLookupResult = {
          input: clean,
          focusWord: params.focusWord?.trim() || undefined,
          raw: cleanedText,
          extractedWords: parseLookupExtractedWords(cleanedText),
          model: cfg.model,
          createdAt: Date.now()
        }
        sendStream({ requestId: params.requestId, kind: 'lookup', done: true, payload: result })
        return { ok: true, result }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendStream({ requestId: params.requestId, kind: 'lookup', error: message, done: true })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle('ai-list-notebook', () => aiStore.listNotebook())

  ipcMain.handle(
    'ai-add-notebook',
    (
      _e,
      item: {
        word: string
        phonetic?: string
        meaning: string
        contextSentence?: string
        note?: string
      }
    ) => aiStore.addNotebook(item)
  )

  ipcMain.handle('ai-remove-notebook', (_e, id: string) => aiStore.removeNotebook(id))

  // ---------------- Study Coach Report ----------------
  ipcMain.handle('ai-get-coach-report', () => aiStore.getCoachReport())

  ipcMain.handle(
    'ai-generate-coach-report',
    async (
      _e,
      params: {
        requestId: string
        overview: OverviewData | null
        bookName: string
        learnedCount: number
        totalCount: number
        dailyGoal: number
        weakWords: Array<{ id: number; w: string; meaning?: string; mark: string }>
        favCount: number
      }
    ): Promise<{ ok: boolean; report?: AiCoachReport; error?: string }> => {
      const cfg = getRuntimeAiCfg()
      try {
        const res = await aiClient.streamChat({
          requestId: params.requestId,
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          provider: cfg.provider,
          messages: buildCoachMessages({
            overview: params.overview,
            bookName: params.bookName,
            learnedCount: params.learnedCount,
            totalCount: params.totalCount,
            dailyGoal: params.dailyGoal,
            weakWords: params.weakWords || [],
            favCount: params.favCount,
            userContext: cfg.userContext
          }),
          temperature: 0.45,
          maxTokens: 1400,
          onDelta: (delta) => {
            sendStream({ requestId: params.requestId, kind: 'coach', delta })
          }
        })
        if (res.aborted) return { ok: false, error: '已取消' }
        const report: AiCoachReport = {
          raw: stripThinkingTags(res.text),
          model: cfg.model,
          weakWords: (params.weakWords || []).slice(0, 25).map((x) => ({ id: x.id, w: x.w })),
          createdAt: Date.now()
        }
        aiStore.saveCoachReport(report)
        sendStream({ requestId: params.requestId, kind: 'coach', done: true, payload: report })
        return { ok: true, report }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendStream({ requestId: params.requestId, kind: 'coach', error: message, done: true })
        return { ok: false, error: message }
      }
    }
  )
}
