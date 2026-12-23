import { onUnmounted, ref } from 'vue'
import type { AiStreamKind } from '@shared/types'

let seq = 0

export function nextAiRequestId(prefix: string): string {
  seq += 1
  return `${prefix}-${Date.now()}-${seq}`
}

export function useAiStream(kind: AiStreamKind) {
  const streaming = ref(false)
  const text = ref('')
  const error = ref('')
  const activeRequestId = ref<string | null>(null)

  const off = window.api.onAiStream((ev) => {
    if (ev.kind !== kind || !activeRequestId.value || ev.requestId !== activeRequestId.value) {
      return
    }
    if (ev.delta) {
      text.value += ev.delta
    }
    if (ev.error) {
      error.value = ev.error
    }
    if (ev.done) {
      streaming.value = false
    }
  })

  function begin(prefix: string): string {
    cancel()
    const id = nextAiRequestId(prefix)
    activeRequestId.value = id
    streaming.value = true
    text.value = ''
    error.value = ''
    return id
  }

  function finish(finalError?: string, requestId?: string): void {
    if (requestId && activeRequestId.value !== requestId) return
    streaming.value = false
    if (finalError) error.value = finalError
  }

  function cancel(): void {
    if (activeRequestId.value) {
      const old = activeRequestId.value
      activeRequestId.value = null
      streaming.value = false
      void window.api.aiAbort(old)
    }
  }

  onUnmounted(() => {
    cancel()
    off()
  })

  return {
    streaming,
    text,
    error,
    activeRequestId,
    begin,
    finish,
    cancel
  }
}
