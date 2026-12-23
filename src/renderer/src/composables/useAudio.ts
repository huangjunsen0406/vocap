import { ref } from 'vue'
import type { AccentType, DataSourceMode, TtsConfig, TtsLang, WordItem } from '@shared/types'

const MAX_AUDIO_CACHE_ENTRIES = 180
const base64Cache = new Map<string, string>()
const alphabetCache = new Map<string, string>()
const remoteCache = new Map<string, string>()
const ttsCache = new Map<string, string>()

function cacheSetBounded(map: Map<string, string>, key: string, value: string): void {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  if (map.size > MAX_AUDIO_CACHE_ENTRIES) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}
const playingKey = ref<string | null>(null)
let currentTtsConfig: TtsConfig | null = null
let currentDataSource: DataSourceMode = 'cloud'
let activeAudio: HTMLAudioElement | null = null
let activeUtterance: SpeechSynthesisUtterance | null = null
let activeCancel: (() => void) | null = null
let genCounter = 0

export function syncAudioTtsConfig(cfg?: TtsConfig | null): void {
  currentTtsConfig = cfg ? { ...cfg } : null
}

export function syncAudioDataSource(mode?: DataSourceMode): void {
  const next: DataSourceMode = mode === 'local' ? 'local' : 'cloud'
  if (next !== currentDataSource) {
    currentDataSource = next
    base64Cache.clear()
    alphabetCache.clear()
  }
}

function stopCurrent(): void {
  genCounter += 1
  if (activeCancel) {
    const cancel = activeCancel
    activeCancel = null
    cancel()
  }
  if (activeAudio) {
    try {
      activeAudio.pause()
      activeAudio.currentTime = 0
    } catch {
      // ignore
    }
    activeAudio = null
  }
  activeUtterance = null
  try {
    speechSynthesis.cancel()
  } catch {
    // ignore
  }
  playingKey.value = null
}

function playDataAudio(
  b64: string,
  rate: number,
  key: string,
  waitForEnd = false,
  mime = 'audio/mpeg'
): Promise<boolean> {
  const myGen = genCounter
  return new Promise((resolve) => {
    const audio = new Audio(`data:${mime || 'audio/mpeg'};base64,${b64}`)
    audio.volume = 1
    audio.playbackRate = Number(rate) || 1
    activeAudio = audio
    playingKey.value = key

    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      if (activeCancel === onAbort) activeCancel = null
      if (playingKey.value === key) playingKey.value = null
      resolve(ok)
    }

    const onAbort = (): void => {
      try {
        audio.pause()
      } catch {
        // ignore
      }
      finish(false)
    }
    activeCancel = onAbort

    audio.onended = () => finish(genCounter === myGen)
    audio.onerror = () => finish(false)

    audio
      .play()
      .then(() => {
        if (!waitForEnd) resolve(true)
      })
      .catch(() => finish(false))
  })
}

function officialSpeechUrl(text: string, accent: AccentType): string {
  const dir = accent === 'UK' ? 'UK/UK-speech' : 'US/US-speech'
  const clean = text.trim().toLowerCase()
  return `https://hwstatic.beingfine.cn/speeches/${dir}/${encodeURIComponent(clean)}.mp3`
}

async function fetchCachedRemote(url: string): Promise<string | null> {
  const cached = remoteCache.get(url)
  if (cached) return cached
  const b64 = await window.api.fetchRemoteAudio(url)
  if (b64) cacheSetBounded(remoteCache, url, b64)
  return b64 ?? null
}

const UK_PREFERRED_VOICES = ['Martha', 'Serena', 'Kate', 'Shelley', 'Stephanie', 'Daniel', 'Arthur']
const US_PREFERRED_VOICES = ['Samantha', 'Nicky', 'Ava', 'Allison', 'Shelley', 'Alex', 'Aaron']
const ZH_PREFERRED_VOICES = ['Tingting', 'Ting-Ting', 'Meijia', 'Sinji', 'Yu-shu']

function pickVoice(langType: AccentType | 'ZH'): SpeechSynthesisVoice | null {
  try {
    const voices = speechSynthesis.getVoices()
    if (!voices.length) return null
    if (langType === 'ZH') {
      const zhVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('zh'))
      for (const name of ZH_PREFERRED_VOICES) {
        const hit = zhVoices.find((v) => v.name.toLowerCase().includes(name.toLowerCase()))
        if (hit) return hit
      }
      return zhVoices[0] || null
    }
    const targetLang = langType === 'UK' ? 'en-gb' : 'en-us'
    const preferred = langType === 'UK' ? UK_PREFERRED_VOICES : US_PREFERRED_VOICES
    const langVoices = voices.filter((v) => v.lang.toLowerCase().replace('_', '-') === targetLang)
    for (const name of preferred) {
      const hit = langVoices.find((v) => v.name.toLowerCase().includes(name.toLowerCase()))
      if (hit) return hit
    }
    return langVoices[0] || null
  } catch {
    return null
  }
}

function speakTtsPromise(
  text: string,
  langType: AccentType | 'ZH',
  rate: number,
  key: string
): Promise<boolean> {
  const myGen = genCounter
  const clean = text.trim()
  if (!clean) return Promise.resolve(false)
  return new Promise((resolve) => {
    let settled = false
    let startTimer: ReturnType<typeof setTimeout> | null = null
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      if (startTimer) {
        clearTimeout(startTimer)
        startTimer = null
      }
      if (activeCancel === onAbort) activeCancel = null
      if (activeUtterance === utteranceRef) activeUtterance = null
      if (playingKey.value === key) playingKey.value = null
      resolve(ok)
    }
    const onAbort = (): void => {
      try {
        speechSynthesis.cancel()
      } catch {
        // ignore
      }
      finish(false)
    }
    activeCancel = onAbort

    let utteranceRef: SpeechSynthesisUtterance | null = null
    const beginSpeak = (): void => {
      if (settled || genCounter !== myGen) {
        finish(false)
        return
      }
      try {
        const u = new SpeechSynthesisUtterance(clean)
        utteranceRef = u
        // Hold strong reference so Chromium never garbage-collects mid-speech and drops onend
        activeUtterance = u
        u.lang = langType === 'ZH' ? 'zh-CN' : langType === 'UK' ? 'en-GB' : 'en-US'
        const voice = pickVoice(langType)
        if (voice) u.voice = voice
        u.rate = rate
        playingKey.value = key
        u.onend = () => finish(genCounter === myGen)
        u.onerror = () => finish(false)
        if (speechSynthesis.paused) {
          speechSynthesis.resume()
        }
        speechSynthesis.speak(u)
      } catch {
        finish(false)
      }
    }

    try {
      const wasBusy = speechSynthesis.speaking || speechSynthesis.pending
      if (wasBusy) {
        speechSynthesis.cancel()
        // Chromium on macOS can silently drop speak() if called synchronously right after cancel()
        startTimer = setTimeout(beginSpeak, 45)
      } else {
        beginSpeak()
      }
    } catch {
      finish(false)
    }
  })
}

async function resolveWordBase64(word: WordItem, accent: AccentType): Promise<string | null> {
  const kind: AccentType = accent === 'UK' ? 'UK' : 'US'
  if (word.id > 0) {
    const cacheKey = `${currentDataSource}:${word.id}:${kind}`
    const cached = base64Cache.get(cacheKey)
    if (cached) return cached
    const b64 = await window.api.getAudio(word.id, kind)
    if (b64) {
      cacheSetBounded(base64Cache, cacheKey, b64)
      return b64
    }
  }
  if (currentDataSource === 'local') return null
  return fetchCachedRemote(officialSpeechUrl(word.w, kind))
}

async function tryCustomTts(
  text: string,
  lang: TtsLang,
  rate: number,
  key: string,
  waitForEnd: boolean
): Promise<boolean> {
  const clean = text.trim()
  if (!clean || !currentTtsConfig?.enabled) return false
  const myGen = genCounter
  playingKey.value = key
  try {
    const res = await window.api.ttsSynthesize({ text: clean, lang, rate })
    if (genCounter !== myGen) {
      if (playingKey.value === key) playingKey.value = null
      return false
    }
    if (res?.ok && res.audioBase64) {
      // Rate is already applied during TTS synthesis; play back at 1x to avoid double scaling
      return playDataAudio(res.audioBase64, 1, key, waitForEnd, res.mime || 'audio/mpeg')
    }
  } catch {
    // fall through to native TTS fallback
  }
  if (playingKey.value === key) playingKey.value = null
  return false
}

export function useAudio() {
  async function playWord(word: WordItem, accent: AccentType = 'US'): Promise<void> {
    const kind: AccentType = accent === 'UK' ? 'UK' : 'US'
    const playId = `word:${word.id}:${kind}`
    stopCurrent()
    const myGen = genCounter
    if (currentTtsConfig?.enabled && currentTtsConfig.overrideWordAudio) {
      const ok = await tryCustomTts(word.w, kind, 1, playId, false)
      if (ok || genCounter !== myGen) return
    }
    const b64 = await resolveWordBase64(word, kind)
    if (genCounter !== myGen) return
    if (b64) {
      await playDataAudio(b64, 1, playId, false)
      return
    }
    if (
      currentTtsConfig?.enabled &&
      (currentDataSource === 'local' || currentTtsConfig.useForPhrases)
    ) {
      const ok = await tryCustomTts(word.w, kind, 1, playId, false)
      if (ok || genCounter !== myGen) return
    }
    void speakTtsPromise(word.w, kind, 0.92, playId)
  }

  // Sequential helper for Walkman: waits until playback finishes (returns false if cancelled)
  async function playWordEnded(
    word: WordItem,
    accent: AccentType,
    rate = 1,
    key = `wm-word:${word.id}`
  ): Promise<boolean> {
    const kind: AccentType = accent === 'UK' ? 'UK' : 'US'
    const myGen = genCounter
    if (currentTtsConfig?.enabled && currentTtsConfig.overrideWordAudio) {
      const ok = await tryCustomTts(word.w, kind, rate, key, true)
      if (ok || genCounter !== myGen) return ok
    }
    const b64 = await resolveWordBase64(word, kind)
    if (genCounter !== myGen) return false
    if (b64) {
      return playDataAudio(b64, rate, key, true)
    }
    if (
      currentTtsConfig?.enabled &&
      (currentDataSource === 'local' || currentTtsConfig.useForPhrases)
    ) {
      const ok = await tryCustomTts(word.w, kind, rate, key, true)
      if (ok || genCounter !== myGen) return ok
    }
    return speakTtsPromise(word.w, kind, Math.max(0.6, rate * 0.92), key)
  }

  async function fetchCachedAlphabet(clipKey: string): Promise<string | null> {
    const cached = alphabetCache.get(clipKey)
    if (cached) return cached
    const b64 = await window.api.getAlphabet(clipKey)
    if (b64) cacheSetBounded(alphabetCache, clipKey, b64)
    return b64 ?? null
  }

  async function preloadAlphabet(clipKeys: string[]): Promise<void> {
    const missing = Array.from(new Set(clipKeys)).filter((k) => !alphabetCache.has(k))
    if (!missing.length) return
    await Promise.all(missing.map((k) => fetchCachedAlphabet(k)))
  }

  // Official studio female 4-intonation letter bank (assets/alphabet/{1..4}_{a..z}.mp3 & space.mp3)
  async function playAlphabetEnded(
    clipKey: string,
    accent: AccentType,
    key = `wm-alpha:${clipKey}`
  ): Promise<boolean> {
    const clean = clipKey.trim().toLowerCase()
    if (clean === 'space') return true
    const ch = clean.slice(-1)
    const kind: AccentType = accent === 'UK' ? 'UK' : 'US'
    const myGen = genCounter
    if (
      currentTtsConfig?.enabled &&
      (currentTtsConfig.useForWalkmanSpell || currentDataSource === 'local') &&
      /^[a-z]$/.test(ch)
    ) {
      const ok = await tryCustomTts(ch, kind, 1.0, key, true)
      if (ok || genCounter !== myGen) return ok
    }
    if (currentDataSource !== 'local') {
      const b64 = await fetchCachedAlphabet(clean)
      if (genCounter !== myGen) return false
      if (b64) {
        return playDataAudio(b64, 1.0, key, true)
      }
    }
    if (!/^[a-z]$/.test(ch)) return true
    return speakTtsPromise(ch, kind, 1.0, key)
  }

  async function playLetterEnded(
    letter: string,
    accent: AccentType,
    key = `wm-letter:${letter}`,
    variant: 1 | 2 | 3 | 4 = 2
  ): Promise<boolean> {
    const ch = letter.toLowerCase()
    if (!/^[a-z]$/.test(ch)) return true
    return playAlphabetEnded(`${variant}_${ch}`, accent, key)
  }

  async function playUrlEnded(
    url: string,
    rate: number,
    key: string,
    fallbackText?: string,
    fallbackAccent: AccentType = 'US'
  ): Promise<boolean> {
    const myGen = genCounter
    if (currentTtsConfig?.enabled && currentTtsConfig.overrideExampleAudio && fallbackText) {
      const ok = await tryCustomTts(fallbackText, fallbackAccent, rate, key, true)
      if (ok || genCounter !== myGen) return ok
      return speakTtsPromise(
        fallbackText,
        fallbackAccent,
        Math.max(0.6, Math.min(1.6, rate * 0.94)),
        key
      )
    }
    if (!url) return false
    const b64 = await fetchCachedRemote(url)
    if (genCounter !== myGen) return false
    if (!b64) return false
    return playDataAudio(b64, rate, key, true)
  }

  async function speakChineseEnded(
    text: string,
    key = 'wm-zh',
    word = '',
    type: 1 | 2 = 1
  ): Promise<boolean> {
    const clean = text.trim()
    if (!clean) return true
    const myGen = genCounter
    if (
      currentTtsConfig?.enabled &&
      (currentTtsConfig.useForWalkmanZh || currentDataSource === 'local')
    ) {
      const ok = await tryCustomTts(clean, 'ZH', 1.0, key, true)
      if (ok || genCounter !== myGen) return ok
    }
    if (currentDataSource !== 'local') {
      const cacheKey = `${type}:${clean}`
      try {
        let b64: string | null = ttsCache.get(cacheKey) ?? null
        if (!b64) {
          b64 = await window.api.synthesizeTts(type, clean, word)
          if (b64) cacheSetBounded(ttsCache, cacheKey, b64)
        }
        if (genCounter !== myGen) return false
        if (b64) {
          return playDataAudio(b64, 1, key, true)
        }
      } catch {
        // fall back to custom/Edge or native zh-CN TTS when guest/offline
      }
    }
    if (currentTtsConfig?.enabled && currentTtsConfig.useForPhrases) {
      const ok = await tryCustomTts(clean, 'ZH', 1.0, key, true)
      if (ok || genCounter !== myGen) return ok
    }
    return speakTtsPromise(clean, 'ZH', 1.02, key)
  }

  async function playUrl(
    url: string,
    rate: number,
    key: string,
    fallbackText?: string,
    fallbackAccent: AccentType = 'US'
  ): Promise<void> {
    if (!url) return
    if (playingKey.value === key) {
      stopCurrent()
      return
    }
    stopCurrent()
    const myGen = genCounter
    playingKey.value = key
    if (currentTtsConfig?.enabled && currentTtsConfig.overrideExampleAudio && fallbackText) {
      const ok = await tryCustomTts(fallbackText, fallbackAccent, rate, key, false)
      if (ok || genCounter !== myGen) return
    }
    const b64 = await fetchCachedRemote(url)
    if (genCounter !== myGen) return
    if (b64) {
      await playDataAudio(b64, rate, key, false)
      return
    }
    playingKey.value = null
    if (fallbackText) {
      if (currentTtsConfig?.enabled && currentTtsConfig.useForPhrases) {
        const ok = await tryCustomTts(fallbackText, fallbackAccent, rate, key, false)
        if (ok || genCounter !== myGen) return
      }
      void speakTtsPromise(fallbackText, fallbackAccent, 0.92, key)
    }
  }

  function stemCandidates(word: string, lemma?: string): string[] {
    const low = word.trim().toLowerCase()
    const out: string[] = []
    const push = (w?: string): void => {
      const c = (w || '').trim().toLowerCase()
      if (c && c !== low && c.length >= 2 && !out.includes(c)) out.push(c)
    }
    push(lemma)
    if (low.endsWith('ies') && low.length > 4) push(`${low.slice(0, -3)}y`)
    if (low.endsWith('ied') && low.length > 4) push(`${low.slice(0, -3)}y`)
    if (low.endsWith('es') && low.length > 3) {
      push(low.slice(0, -2))
      push(low.slice(0, -1))
    } else if (low.endsWith('s') && low.length > 3) {
      push(low.slice(0, -1))
    }
    if (low.endsWith('ed') && low.length > 4) {
      push(low.slice(0, -1))
      push(low.slice(0, -2))
    }
    if (low.endsWith('ing') && low.length > 5) {
      push(low.slice(0, -3))
      push(`${low.slice(0, -3)}e`)
    }
    return out
  }

  // Plays official CDN UK/US audio for words (trying lemma/stems), or Custom/Edge-TTS for AI content & phrases, then falls back to system TTS
  async function speak(
    text: string,
    accent: AccentType = 'US',
    key = 'tts',
    lemma?: string
  ): Promise<void> {
    const clean = text.trim()
    if (!clean) return
    if (playingKey.value === key) {
      stopCurrent()
      return
    }
    stopCurrent()
    const myGen = genCounter
    playingKey.value = key
    const kind: AccentType = accent === 'UK' ? 'UK' : 'US'
    const isAiKey = key.startsWith('ai-') || key.startsWith('story-')
    const isSingleWord = clean.length <= 40 && !/[.!?。]/.test(clean) && !/\s/.test(clean)

    if (isSingleWord) {
      if (
        currentTtsConfig?.enabled &&
        (currentTtsConfig.overrideWordAudio || currentDataSource === 'local')
      ) {
        const ok = await tryCustomTts(clean, kind, 1, key, false)
        if (ok || genCounter !== myGen) return
      }
      if (currentDataSource !== 'local') {
        const b64 = await fetchCachedRemote(officialSpeechUrl(clean, kind))
        if (genCounter !== myGen) return
        if (b64) {
          await playDataAudio(b64, 1, key, false)
          return
        }
        for (const cand of stemCandidates(clean, lemma)) {
          const candB64 = await fetchCachedRemote(officialSpeechUrl(cand, kind))
          if (genCounter !== myGen) return
          if (candB64) {
            await playDataAudio(candB64, 1, key, false)
            return
          }
        }
      }
      if (
        currentTtsConfig?.enabled &&
        (isAiKey ? currentTtsConfig.useForAiContent : currentTtsConfig.useForPhrases)
      ) {
        const ok = await tryCustomTts(clean, kind, 1, key, false)
        if (ok || genCounter !== myGen) return
      }
    } else {
      // Multi-word phrase or sentence
      if (
        currentDataSource !== 'local' &&
        !isAiKey &&
        clean.length <= 40 &&
        !/[.!?。]/.test(clean)
      ) {
        const b64 = await fetchCachedRemote(officialSpeechUrl(clean, kind))
        if (genCounter !== myGen) return
        if (b64) {
          await playDataAudio(b64, 1, key, false)
          return
        }
      }
      const wantCustom =
        currentTtsConfig?.enabled &&
        (currentDataSource === 'local' ||
          (isAiKey ? currentTtsConfig.useForAiContent : currentTtsConfig.useForPhrases))
      if (wantCustom) {
        const ok = await tryCustomTts(clean, kind, 1, key, false)
        if (ok || genCounter !== myGen) return
      }
    }

    if (genCounter !== myGen) return
    playingKey.value = null
    void speakTtsPromise(clean, kind, 0.92, key)
  }

  async function speakSentenceEnded(
    text: string,
    accent: AccentType = 'US',
    rate = 1,
    key = 'ai-story-tts'
  ): Promise<boolean> {
    const clean = text.trim()
    if (!clean) return true
    const kind: AccentType = accent === 'UK' ? 'UK' : 'US'
    const myGen = genCounter
    if (
      currentTtsConfig?.enabled &&
      (currentTtsConfig.useForAiContent || currentDataSource === 'local')
    ) {
      const ok = await tryCustomTts(clean, kind, rate, key, true)
      if (ok || genCounter !== myGen) return ok
    }
    return speakTtsPromise(clean, kind, Math.max(0.6, Math.min(1.6, rate * 0.94)), key)
  }

  function playBase64(b64: string, mime = 'audio/mpeg', key = 'tts-preview'): Promise<boolean> {
    stopCurrent()
    return playDataAudio(b64, 1, key, false, mime)
  }

  function getGeneration(): number {
    return genCounter
  }

  return {
    playingKey,
    playWord,
    playWordEnded,
    preloadAlphabet,
    playAlphabetEnded,
    playLetterEnded,
    playUrlEnded,
    speakChineseEnded,
    speakSentenceEnded,
    playUrl,
    playBase64,
    speak,
    stop: stopCurrent,
    getGeneration
  }
}
