// Multi-provider BYOK TTS service (OpenAI-compatible / GPT-SoVITS api_v2 / Custom HTTP / Free Edge-TTS fallback)
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { MsEdgeTTS, OUTPUT_FORMAT, ProsodyOptions } from 'msedge-tts'
import type { TtsConfig, TtsLang, TtsPublicStatus, TtsSpeakResult } from '@shared/types'
import { deleteSecret, readSecretString, writeSecretString } from './secretStorage'

const MAX_CACHE_BYTES = 150 * 1024 * 1024 // 150 MB
const PRUNE_TARGET_BYTES = 120 * 1024 * 1024 // prune down to 120 MB
const EXT_TO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm'
}

function maskSecret(key: string): string {
  const s = key.trim()
  if (!s) return ''
  if (s.length <= 8) return `${s.slice(0, 2)}••••`
  return `${s.slice(0, 4)}••••${s.slice(-4)}`
}

function isLocalUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return (
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1' ||
      u.hostname === '::1' ||
      u.hostname.endsWith('.local')
    )
  } catch {
    return false
  }
}

function detectAudioFormat(buf: Buffer, contentType?: string): { mime: string; ext: string } {
  if (buf.length >= 4) {
    const ascii4 = buf.subarray(0, 4).toString('ascii')
    if (ascii4 === 'RIFF') return { mime: 'audio/wav', ext: '.wav' }
    if (ascii4 === 'OggS') return { mime: 'audio/ogg', ext: '.ogg' }
    if (ascii4 === 'fLaC') return { mime: 'audio/flac', ext: '.flac' }
    if (ascii4.startsWith('ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) {
      return { mime: 'audio/mpeg', ext: '.mp3' }
    }
  }
  const ct = (contentType || '').toLowerCase()
  if (ct.includes('wav')) return { mime: 'audio/wav', ext: '.wav' }
  if (ct.includes('ogg')) return { mime: 'audio/ogg', ext: '.ogg' }
  if (ct.includes('aac') || ct.includes('mp4')) return { mime: 'audio/aac', ext: '.aac' }
  if (ct.includes('flac')) return { mime: 'audio/flac', ext: '.flac' }
  if (ct.includes('webm')) return { mime: 'audio/webm', ext: '.webm' }
  return { mime: 'audio/mpeg', ext: '.mp3' }
}

function clampRate(rate?: number): number {
  const n = Number(rate)
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.max(0.5, Math.min(2.0, Math.round(n * 100) / 100))
}

function rateToEdgeProsody(rate: number): string {
  const pct = Math.round((rate - 1) * 100)
  return `${pct >= 0 ? '+' : ''}${pct}%`
}

function normalizeOpenAiSpeechEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (!clean) return ''
  if (clean.endsWith('/audio/speech')) return clean
  return `${clean}/audio/speech`
}

function parseHeaders(raw: string, vars: Record<string, string>): Record<string, string> {
  const trimmed = raw.trim()
  if (!trimmed) return {}
  const interpolateRaw = (s: string): string =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => vars[k] ?? '')
  const interpolateJson = (s: string): string =>
    s.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => escapeJsonStringInner(vars[k] ?? ''))

  try {
    const parsed = JSON.parse(interpolateJson(trimmed)) as Record<string, unknown>
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed)) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          out[k] = String(v)
        }
      }
      return out
    }
  } catch {
    // fall back to Header: Value lines
  }

  const out: Record<string, string> = {}
  for (const line of trimmed.split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const k = line.slice(0, idx).trim()
    const v = interpolateRaw(line.slice(idx + 1).trim())
    if (k && v) out[k] = v
  }
  return out
}

function escapeJsonStringInner(s: string): string {
  return JSON.stringify(s).slice(1, -1)
}

function renderTemplate(template: string, vars: Record<string, string>, jsonSafe: boolean): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => {
    const val = vars[k] ?? ''
    return jsonSafe ? escapeJsonStringInner(val) : encodeURIComponent(val)
  })
}

function extractAudioFromJson(json: unknown): { base64?: string; url?: string } {
  if (!json || typeof json !== 'object') return {}
  const obj = json as Record<string, unknown>
  const nested =
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null

  const b64 =
    obj.audio_base64 ??
    obj.audio ??
    obj.base64 ??
    nested?.audio_base64 ??
    nested?.audio ??
    nested?.base64
  if (typeof b64 === 'string' && b64.length > 64) {
    return { base64: b64.replace(/^data:audio\/[^;]+;base64,/, '') }
  }
  const url = obj.audio_url ?? obj.url ?? nested?.audio_url ?? nested?.url
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    return { url }
  }
  return {}
}

export class VocapTtsService {
  private cachedApiKey: string | null = null
  private inFlight = new Map<string, Promise<TtsSpeakResult>>()
  private writesSincePrune = 0
  private lastPruneAt = 0

  private cacheDir(): string {
    return path.join(app.getPath('userData'), 'cache', 'tts')
  }

  private ensureCacheDir(): void {
    fs.mkdirSync(this.cacheDir(), { recursive: true })
  }

  getApiKey(): string {
    if (this.cachedApiKey !== null) return this.cachedApiKey
    const raw = readSecretString('tts')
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

  setApiKey(apiKey: string): TtsPublicStatus {
    const clean = String(apiKey || '').trim()
    this.cachedApiKey = clean
    if (!clean) {
      deleteSecret('tts')
      return this.getPublicStatus()
    }
    try {
      writeSecretString('tts', JSON.stringify({ apiKey: clean }))
    } catch (err) {
      console.error('[ttsService] failed writing apiKey:', err)
    }
    return this.getPublicStatus()
  }

  getPublicStatus(): TtsPublicStatus {
    const key = this.getApiKey()
    let cacheFiles = 0
    let cacheBytes = 0
    try {
      const dir = this.cacheDir()
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          const st = fs.statSync(path.join(dir, f))
          if (st.isFile()) {
            cacheFiles += 1
            cacheBytes += st.size
          }
        }
      }
    } catch {
      // ignore
    }
    return {
      hasApiKey: !!key,
      apiKeyMask: maskSecret(key),
      cacheFiles,
      cacheBytes
    }
  }

  clearCache(): TtsPublicStatus {
    try {
      const dir = this.cacheDir()
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          try {
            fs.unlinkSync(path.join(dir, f))
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
    return this.getPublicStatus()
  }

  private readCache(hash: string): { audioBase64: string; mime: string } | null {
    const dir = this.cacheDir()
    for (const [ext, mime] of Object.entries(EXT_TO_MIME)) {
      const p = path.join(dir, `${hash}${ext}`)
      if (fs.existsSync(p)) {
        try {
          const buf = fs.readFileSync(p)
          if (buf.length > 64) {
            // Touch mtime for LRU freshness
            const now = new Date()
            fs.utimes(p, now, now, () => {})
            return { audioBase64: buf.toString('base64'), mime }
          }
        } catch {
          // ignore corrupted entry
        }
      }
    }
    return null
  }

  private writeCache(hash: string, buf: Buffer, ext: string): void {
    try {
      this.ensureCacheDir()
      fs.writeFileSync(path.join(this.cacheDir(), `${hash}${ext}`), buf)
      this.writesSincePrune += 1
      const now = Date.now()
      if (this.writesSincePrune >= 20 || now - this.lastPruneAt >= 5 * 60_000) {
        this.writesSincePrune = 0
        this.lastPruneAt = now
        void this.pruneCacheIfNeeded()
      }
    } catch {
      // non-fatal cache write failure
    }
  }

  private async pruneCacheIfNeeded(): Promise<void> {
    try {
      const dir = this.cacheDir()
      const names = await fs.promises.readdir(dir)
      const files: Array<{ p: string; size: number; mtime: number }> = []
      let total = 0
      for (const name of names) {
        const p = path.join(dir, name)
        try {
          const st = await fs.promises.stat(p)
          if (st.isFile()) {
            files.push({ p, size: st.size, mtime: st.mtimeMs })
            total += st.size
          }
        } catch {
          // ignore
        }
      }
      if (total <= MAX_CACHE_BYTES) return
      files.sort((a, b) => a.mtime - b.mtime)
      for (const f of files) {
        if (total <= PRUNE_TARGET_BYTES) break
        try {
          await fs.promises.unlink(f.p)
          total -= f.size
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  private pickEdgeVoice(cfg: TtsConfig, lang: TtsLang): string {
    if (lang === 'UK') return cfg.edgeVoiceUk || 'en-GB-SoniaNeural'
    if (lang === 'ZH') return cfg.edgeVoiceZh || 'zh-CN-XiaoxiaoNeural'
    return cfg.edgeVoiceUs || 'en-US-AvaMultilingualNeural'
  }

  private pickPrimaryVoice(cfg: TtsConfig, lang: TtsLang): string {
    if (cfg.mode === 'edge') return this.pickEdgeVoice(cfg, lang)
    if (lang === 'UK') return cfg.voiceUk?.trim() || cfg.voiceUs?.trim() || 'fable'
    if (lang === 'ZH') return cfg.voiceZh?.trim() || cfg.voiceUs?.trim() || 'nova'
    return cfg.voiceUs?.trim() || 'alloy'
  }

  private cacheKeyFor(
    cfg: TtsConfig,
    mode: TtsConfig['mode'],
    text: string,
    lang: TtsLang,
    rate: number
  ): string {
    const payload =
      mode === 'edge'
        ? { m: 'edge', v: this.pickEdgeVoice(cfg, lang), r: rate, t: text }
        : mode === 'openai'
          ? {
              m: 'openai',
              u: normalizeOpenAiSpeechEndpoint(cfg.baseUrl),
              mod: cfg.model.trim(),
              v: this.pickPrimaryVoice(cfg, lang),
              r: rate,
              t: text
            }
          : mode === 'gpt-sovits'
            ? {
                m: 'sovits',
                u: cfg.sovitsUrl.trim(),
                ref: cfg.sovitsRefAudio.trim(),
                pl: cfg.sovitsPromptLang,
                mt: cfg.sovitsMediaType,
                l: lang,
                r: rate,
                t: text
              }
            : {
                m: 'custom',
                u: cfg.customUrl.trim(),
                meth: cfg.customMethod,
                v: this.pickPrimaryVoice(cfg, lang),
                b: cfg.customBody,
                l: lang,
                r: rate,
                t: text
              }
    return crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex')
  }

  private async runEdgeTts(
    text: string,
    voice: string,
    rate: number
  ): Promise<{ buf: Buffer; mime: string; ext: string }> {
    const tts = new MsEdgeTTS()
    const timeoutMs = 15_000
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      const workPromise = (async (): Promise<{ buf: Buffer; mime: string; ext: string }> => {
        await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)
        const prosody = new ProsodyOptions()
        prosody.rate = rateToEdgeProsody(rate)
        const { audioStream } = tts.toStream(text, prosody)
        const chunks: Buffer[] = []
        for await (const chunk of audioStream) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        }
        const buf = Buffer.concat(chunks)
        if (buf.length < 128) {
          throw new Error('Edge-TTS 返回音频为空')
        }
        return { buf, mime: 'audio/mpeg', ext: '.mp3' }
      })()
      // Attach no-op rejection handler so closing the socket on timeout never triggers UnhandledPromiseRejection
      workPromise.catch(() => {})
      return await Promise.race([
        workPromise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Edge-TTS 合成超时')), timeoutMs)
        })
      ])
    } finally {
      if (timer) clearTimeout(timer)
      try {
        tts.close()
      } catch {
        // ignore
      }
    }
  }

  private async runOpenAiTts(
    cfg: TtsConfig,
    apiKey: string,
    text: string,
    lang: TtsLang,
    rate: number
  ): Promise<{ buf: Buffer; mime: string; ext: string }> {
    const endpoint = normalizeOpenAiSpeechEndpoint(cfg.baseUrl)
    if (!endpoint) throw new Error('请填写 TTS Base URL')
    const model = cfg.model.trim() || 'tts-1'
    const voice = this.pickPrimaryVoice(cfg, lang)
    const allowNoKey = cfg.preset === 'local-openai' || isLocalUrl(endpoint)
    if (!apiKey && !allowNoKey) {
      throw new Error('请填写 TTS API Key（或勾选复用 AI Key）')
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        model,
        input: text,
        voice,
        speed: rate,
        response_format: 'mp3'
      })
    })
    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`)
    }
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 128) throw new Error('TTS 返回音频为空')
    const fmt = detectAudioFormat(buf, res.headers.get('content-type') || undefined)
    return { buf, ...fmt }
  }

  private async runGptSovitsTts(
    cfg: TtsConfig,
    text: string,
    lang: TtsLang,
    rate: number
  ): Promise<{ buf: Buffer; mime: string; ext: string }> {
    const base = cfg.sovitsUrl.trim().replace(/\/+$/, '')
    if (!base) throw new Error('请填写 GPT-SoVITS 服务地址')
    if (!cfg.sovitsRefAudio.trim()) {
      throw new Error('请填写 GPT-SoVITS 参考音频路径 (ref_audio_path)')
    }
    const endpoint = base.endsWith('/tts') ? base : `${base}/tts`
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(35_000),
      body: JSON.stringify({
        text,
        text_lang: lang === 'ZH' ? 'zh' : 'en',
        ref_audio_path: cfg.sovitsRefAudio.trim(),
        prompt_text: cfg.sovitsPromptText.trim(),
        prompt_lang: cfg.sovitsPromptLang || 'en',
        media_type: cfg.sovitsMediaType || 'wav',
        speed_factor: rate
      })
    })
    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      throw new Error(`GPT-SoVITS HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`)
    }
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 128) throw new Error('GPT-SoVITS 返回音频为空')
    const fmt = detectAudioFormat(buf, res.headers.get('content-type') || undefined)
    return { buf, ...fmt }
  }

  private async runCustomHttpTts(
    cfg: TtsConfig,
    apiKey: string,
    text: string,
    lang: TtsLang,
    rate: number
  ): Promise<{ buf: Buffer; mime: string; ext: string }> {
    const rawUrl = cfg.customUrl.trim()
    if (!rawUrl) throw new Error('请填写自定义 TTS 接口 URL')
    const vars: Record<string, string> = {
      text,
      voice: this.pickPrimaryVoice(cfg, lang),
      lang: lang === 'ZH' ? 'zh' : lang === 'UK' ? 'en-GB' : 'en-US',
      speed: String(rate),
      apiKey
    }
    const url = renderTemplate(rawUrl, vars, false)
    const headers = parseHeaders(cfg.customHeaders, vars)
    if (apiKey && !Object.keys(headers).some((k) => k.toLowerCase() === 'authorization')) {
      headers.Authorization = `Bearer ${apiKey}`
    }

    const method = cfg.customMethod === 'GET' ? 'GET' : 'POST'
    let body: string | undefined
    if (method === 'POST') {
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json'
      }
      body = renderTemplate(cfg.customBody || '{"text":"{{text}}"}', vars, true)
    }

    const res = await fetch(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(35_000)
    })
    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      throw new Error(`自定义 TTS HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`)
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase()
    if (ct.includes('application/json') || ct.includes('text/json')) {
      const json = (await res.json()) as unknown
      const extracted = extractAudioFromJson(json)
      if (extracted.base64) {
        const buf = Buffer.from(extracted.base64, 'base64')
        if (buf.length < 128) throw new Error('返回 JSON 中的 base64 音频无效')
        const fmt = detectAudioFormat(buf)
        return { buf, ...fmt }
      }
      if (extracted.url) {
        const audioRes = await fetch(extracted.url, { signal: AbortSignal.timeout(20_000) })
        if (!audioRes.ok) throw new Error(`拉取返回音频 URL 失败 (${audioRes.status})`)
        const buf = Buffer.from(await audioRes.arrayBuffer())
        if (buf.length < 128) throw new Error('返回音频 URL 内容为空')
        const fmt = detectAudioFormat(buf, audioRes.headers.get('content-type') || undefined)
        return { buf, ...fmt }
      }
      throw new Error('自定义接口返回 JSON 中未找到 audio_base64 / audio_url 字段')
    }

    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length < 128) throw new Error('自定义 TTS 返回音频为空')
    const fmt = detectAudioFormat(buf, ct)
    return { buf, ...fmt }
  }

  private engineLabel(cfg: TtsConfig): string {
    if (cfg.mode === 'edge') return 'Edge-TTS'
    if (cfg.mode === 'gpt-sovits') return 'GPT-SoVITS'
    if (cfg.preset === '302ai') return '302.AI'
    if (cfg.preset === '302ai-sf') return '302.AI · SiliconFlow'
    if (cfg.preset === 'siliconflow') return '硅基流动'
    if (cfg.preset === 'openai') return 'OpenAI TTS'
    if (cfg.preset === 'local-openai') return '本地 OpenAI-TTS'
    if (cfg.preset === 'indextts2') return 'IndexTTS2'
    return '自定义 HTTP TTS'
  }

  async synthesize(params: {
    config: TtsConfig
    aiApiKey: string
    text: string
    lang: TtsLang
    rate?: number
    overrideApiKey?: string
    skipCache?: boolean
  }): Promise<TtsSpeakResult> {
    const cleanText = String(params.text || '')
      .trim()
      .slice(0, 1500)
    if (!cleanText) return { ok: false, error: '合成文本为空' }
    const cfg = params.config
    const rate = clampRate(params.rate)
    const primaryKey = this.cacheKeyFor(cfg, cfg.mode, cleanText, params.lang, rate)

    if (!params.skipCache) {
      const hit = this.readCache(primaryKey)
      if (hit) {
        return {
          ok: true,
          audioBase64: hit.audioBase64,
          mime: hit.mime,
          engine: `${this.engineLabel(cfg)} (缓存)`,
          cached: true,
          latencyMs: 0
        }
      }
      const existing = this.inFlight.get(primaryKey)
      if (existing) return existing
    }

    const task = (async (): Promise<TtsSpeakResult> => {
      const start = Date.now()
      const resolvedKey =
        params.overrideApiKey !== undefined
          ? params.overrideApiKey.trim()
          : cfg.reuseAiKey && cfg.mode === 'openai'
            ? params.aiApiKey.trim() || this.getApiKey()
            : this.getApiKey()

      let primaryError: string
      try {
        let out: { buf: Buffer; mime: string; ext: string }
        if (cfg.mode === 'edge') {
          out = await this.runEdgeTts(cleanText, this.pickEdgeVoice(cfg, params.lang), rate)
        } else if (cfg.mode === 'openai') {
          out = await this.runOpenAiTts(cfg, resolvedKey, cleanText, params.lang, rate)
        } else if (cfg.mode === 'gpt-sovits') {
          out = await this.runGptSovitsTts(cfg, cleanText, params.lang, rate)
        } else {
          out = await this.runCustomHttpTts(cfg, resolvedKey, cleanText, params.lang, rate)
        }

        if (!params.skipCache) {
          this.writeCache(primaryKey, out.buf, out.ext)
        }
        return {
          ok: true,
          audioBase64: out.buf.toString('base64'),
          mime: out.mime,
          engine: this.engineLabel(cfg),
          cached: false,
          fallbackUsed: false,
          latencyMs: Date.now() - start
        }
      } catch (err) {
        primaryError = err instanceof Error ? err.message : String(err)
      }

      // Automatic Edge-TTS fallback when primary custom/cloud TTS fails
      if (cfg.mode !== 'edge' && cfg.fallbackEdge !== false) {
        const edgeKey = this.cacheKeyFor(cfg, 'edge', cleanText, params.lang, rate)
        if (!params.skipCache) {
          const edgeHit = this.readCache(edgeKey)
          if (edgeHit) {
            return {
              ok: true,
              audioBase64: edgeHit.audioBase64,
              mime: edgeHit.mime,
              engine: 'Edge-TTS (兜底缓存)',
              cached: true,
              fallbackUsed: true,
              latencyMs: Date.now() - start,
              error: primaryError
            }
          }
        }
        try {
          const out = await this.runEdgeTts(cleanText, this.pickEdgeVoice(cfg, params.lang), rate)
          if (!params.skipCache) {
            this.writeCache(edgeKey, out.buf, out.ext)
          }
          return {
            ok: true,
            audioBase64: out.buf.toString('base64'),
            mime: out.mime,
            engine: 'Edge-TTS (自动兜底)',
            cached: false,
            fallbackUsed: true,
            latencyMs: Date.now() - start,
            error: primaryError
          }
        } catch (edgeErr) {
          const edgeMsg = edgeErr instanceof Error ? edgeErr.message : String(edgeErr)
          return {
            ok: false,
            error: `主 TTS 失败 (${primaryError})；Edge-TTS 兜底失败 (${edgeMsg})`
          }
        }
      }

      return { ok: false, error: primaryError || 'TTS 合成失败' }
    })()

    if (!params.skipCache) {
      this.inFlight.set(primaryKey, task)
    }
    try {
      return await task
    } finally {
      if (this.inFlight.get(primaryKey) === task) {
        this.inFlight.delete(primaryKey)
      }
    }
  }
}
