import { ipcMain } from 'electron'
import type { TtsConfig, TtsLang } from '@shared/types'
import type { VocapStore } from './store'
import type { VocapAiStore } from './aiStore'
import type { VocapTtsService } from './ttsService'

export interface TtsIpcDeps {
  store: VocapStore
  aiStore: VocapAiStore
  ttsService: VocapTtsService
}

export function registerTtsIpc(deps: TtsIpcDeps): void {
  const { store, aiStore, ttsService } = deps

  ipcMain.handle('tts-get-status', () => ttsService.getPublicStatus())

  ipcMain.handle('tts-set-api-key', (_e, apiKey: string) => ttsService.setApiKey(apiKey))

  ipcMain.handle('tts-clear-cache', () => ttsService.clearCache())

  ipcMain.handle(
    'tts-synthesize',
    async (
      _e,
      params: {
        text: string
        lang: TtsLang
        rate?: number
        overrideConfig?: Partial<TtsConfig>
        overrideApiKey?: string
        skipCache?: boolean
      }
    ) => {
      const mergedConfig: TtsConfig = {
        ...store.settings.tts,
        ...(params.overrideConfig || {})
      }
      // Never leak stored TTS/AI keys to a different origin via overrideConfig unless caller supplied overrideApiKey
      let effectiveOverrideKey = params.overrideApiKey
      if (effectiveOverrideKey === undefined && params.overrideConfig) {
        const checkChangedOrigin = (nextUrl?: string, savedUrl?: string): boolean => {
          if (nextUrl === undefined || nextUrl.trim() === String(savedUrl || '').trim()) {
            return false
          }
          try {
            return new URL(nextUrl).origin !== new URL(String(savedUrl || '')).origin
          } catch {
            return true
          }
        }
        const originChanged =
          checkChangedOrigin(params.overrideConfig.baseUrl, store.settings.tts.baseUrl) ||
          checkChangedOrigin(params.overrideConfig.customUrl, store.settings.tts.customUrl)
        if (originChanged) {
          effectiveOverrideKey = ''
        }
      }
      return ttsService.synthesize({
        config: mergedConfig,
        aiApiKey: aiStore.getApiKey(),
        text: params.text,
        lang: params.lang || 'US',
        rate: params.rate ?? 1,
        overrideApiKey: effectiveOverrideKey,
        skipCache: params.skipCache
      })
    }
  )

  ipcMain.on('tts-prefetch', (_e, params: { text: string; lang: TtsLang; rate?: number }) => {
    if (!store.settings.tts?.enabled || !params?.text?.trim()) return
    void ttsService.synthesize({
      config: store.settings.tts,
      aiApiKey: aiStore.getApiKey(),
      text: params.text,
      lang: params.lang || 'US',
      rate: params.rate ?? 1
    })
  })
}
