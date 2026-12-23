// Zero-dependency OpenAI-compatible SSE client supporting cloud APIs and local Ollama / LM Studio.
import type { AiProviderPreset } from '@shared/types'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface AiStreamOptions {
  requestId: string
  baseUrl: string
  apiKey: string
  model: string
  provider?: AiProviderPreset
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  onDelta?: (chunk: string) => void
}

function normalizeEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (!clean) return ''
  if (clean.endsWith('/chat/completions')) return clean
  return `${clean}/chat/completions`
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

function formatHttpError(status: number, bodyText: string, endpoint: string): string {
  let detail: string
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string }; message?: string }
    detail = parsed?.error?.message || parsed?.message || ''
  } catch {
    detail = bodyText.slice(0, 140).trim()
  }
  if (status === 401) return `API Key 无效或未授权 (401)${detail ? `：${detail}` : ''}`
  if (status === 402) return `账户余额不足 (402)${detail ? `：${detail}` : ''}`
  if (status === 403) return `接口拒绝访问 (403)${detail ? `：${detail}` : ''}`
  if (status === 404) {
    return `模型名或接口地址不存在 (404) — 请检查 Base URL (${endpoint}) 与 Model`
  }
  if (status === 429) return `请求频率超限或额度受限 (429)${detail ? `：${detail}` : ''}`
  return `请求失败 (HTTP ${status})${detail ? `：${detail}` : ''}`
}

function formatNetworkError(err: unknown, endpoint: string): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return '已取消请求'
    const msg = `${err.message} ${String((err as { cause?: unknown }).cause || '')}`
    if (msg.includes('ECONNREFUSED')) {
      return `无法连接到 ${endpoint}（请确认本地模型服务如 Ollama 已启动）`
    }
    if (msg.includes('ENOTFOUND') || msg.includes('getaddrinfo')) {
      return `无法解析域名，请检查网络或 Base URL`
    }
    if (msg.includes('timeout') || msg.includes('ETIMEDOUT')) {
      return '模型响应超时，请重试或换用更快模型'
    }
    return err.message
  }
  return String(err)
}

export class VocapAiClient {
  private controllers = new Map<string, AbortController>()

  abort(requestId: string): void {
    const ctrl = this.controllers.get(requestId)
    if (ctrl) {
      this.controllers.delete(requestId)
      try {
        ctrl.abort()
      } catch {
        // ignore
      }
    }
  }

  abortAll(): void {
    for (const [id, ctrl] of this.controllers.entries()) {
      this.controllers.delete(id)
      try {
        ctrl.abort()
      } catch {
        // ignore
      }
    }
  }

  async streamChat(opts: AiStreamOptions): Promise<{ text: string; aborted?: boolean }> {
    const endpoint = normalizeEndpoint(opts.baseUrl)
    if (!endpoint) throw new Error('请先在设置 → AI 中填写 Base URL')
    const model = opts.model.trim()
    if (!model) throw new Error('请先在设置 → AI 中填写模型名称（Model）')

    const key = opts.apiKey.trim()
    const allowNoKey = opts.provider === 'ollama' || isLocalUrl(endpoint)
    if (!key && !allowNoKey) {
      throw new Error('请先在设置 → AI 中填写 API Key（本地 Ollama 可留空）')
    }

    // Abort any previous request sharing the same requestId
    this.abort(opts.requestId)
    const controller = new AbortController()
    this.controllers.set(opts.requestId, controller)

    const timeoutMs = opts.timeoutMs ?? 60_000
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json'
    }
    if (key) {
      headers.Authorization = `Bearer ${key}`
    }

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages: opts.messages,
          temperature: opts.temperature ?? 0.5,
          max_tokens: opts.maxTokens ?? 1024,
          stream: true
        })
      })

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '')
        throw new Error(formatHttpError(res.status, bodyText, endpoint))
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase()
      if (!res.body || contentType.includes('application/json')) {
        // Non-streaming JSON fallback
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string }; text?: string }>
        }
        const full = json?.choices?.[0]?.message?.content || json?.choices?.[0]?.text || ''
        if (full) opts.onDelta?.(full)
        return { text: full }
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let buffer = ''
      let fullText = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() ?? ''

        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line || line.startsWith(':')) continue
          if (!line.startsWith('data:')) continue
          const dataStr = line.slice(5).trim()
          if (dataStr === '[DONE]') {
            void reader.cancel().catch(() => {})
            return { text: fullText }
          }
          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{
                delta?: { content?: string | null }
                message?: { content?: string | null }
              }>
            }
            const chunk =
              parsed?.choices?.[0]?.delta?.content ?? parsed?.choices?.[0]?.message?.content ?? ''
            if (chunk) {
              fullText += chunk
              opts.onDelta?.(chunk)
            }
          } catch {
            // ignore incomplete / non-JSON comment chunks
          }
        }
      }

      // Flush trailing line if server omitted final newline
      const tail = buffer.trim()
      if (tail.startsWith('data:')) {
        const dataStr = tail.slice(5).trim()
        if (dataStr && dataStr !== '[DONE]') {
          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{ delta?: { content?: string | null } }>
            }
            const chunk = parsed?.choices?.[0]?.delta?.content ?? ''
            if (chunk) {
              fullText += chunk
              opts.onDelta?.(chunk)
            }
          } catch {
            // ignore
          }
        }
      }

      return { text: fullText }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        if (timedOut) throw new Error('模型响应超时，请重试或检查网络', { cause: err })
        return { text: '', aborted: true }
      }
      throw new Error(formatNetworkError(err, endpoint), { cause: err })
    } finally {
      clearTimeout(timer)
      if (this.controllers.get(opts.requestId) === controller) {
        this.controllers.delete(opts.requestId)
      }
    }
  }

  async testConnection(opts: {
    baseUrl: string
    apiKey: string
    model: string
    provider?: AiProviderPreset
  }): Promise<{ ok: boolean; latencyMs?: number; reply?: string; error?: string }> {
    const start = Date.now()
    const reqId = `ping-${start}`
    try {
      const res = await this.streamChat({
        requestId: reqId,
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        model: opts.model,
        provider: opts.provider,
        messages: [
          { role: 'system', content: 'Reply with a single word: OK' },
          { role: 'user', content: 'ping' }
        ],
        temperature: 0,
        maxTokens: 16,
        timeoutMs: 20_000
      })
      return {
        ok: true,
        latencyMs: Date.now() - start,
        reply: res.text.trim().slice(0, 40) || 'OK'
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }
}
