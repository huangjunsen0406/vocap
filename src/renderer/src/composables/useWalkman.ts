import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import type {
  AccentType,
  AppState,
  WalkmanConfig,
  WalkmanMode,
  WordDetail,
  WordItem
} from '@shared/types'
import { isRecordDueForReview } from '@shared/fsrs'
import { useAudio } from './useAudio'
import { splitSyllables } from '@renderer/utils/syllables'

export type WalkmanSource = 'today' | 'review' | 'learned' | 'preview' | 'favs' | 'custom'
export type WalkmanStage =
  | 'idle'
  | 'normal'
  | 'slow'
  | 'spell'
  | 'repeat'
  | 'meaning'
  | 'example'
  | 'example-slow'
  | 'example-zh'

export interface WalkmanOpenOptions {
  initialSource?: WalkmanSource
  customWordIds?: number[]
  externalWords?: WordItem[]
  customTitle?: string
}

export const WALKMAN_MODE_META: Record<
  WalkmanMode,
  { title: string; short: string; desc: string }
> = {
  basic: { title: '基础模式', short: '基础', desc: '单词 + 释义' },
  advanced: { title: '进阶模式', short: '进阶', desc: '单词 + 原声例句' },
  fast: { title: '速刷模式', short: '速刷', desc: '仅快速刷单词' }
}

export function useWalkman(deps: {
  state: Ref<AppState | null>
  ensureDetail: (id: number) => Promise<WordDetail | null>
}) {
  const audio = useAudio()

  // Whether a Walkman session is active (survives minimizing to the floating capsule)
  const active = ref(false)
  const source = ref<WalkmanSource>('today')
  const customWordIds = ref<number[]>([])
  const externalWords = ref<WordItem[]>([])
  const customTitle = ref<string>('')
  const index = ref(0)
  const isPlaying = ref(false)
  const blindMode = ref(false)
  const stage = ref<WalkmanStage>('idle')
  const activeLetterIdx = ref(-1)
  const currentDetail = ref<WordDetail | null>(null)

  // Sleep timer (0 = off, 15/30/45/60)
  const timerMinutes = ref(0)
  const timerEndsAt = ref(0)
  const timerRemainLabel = ref('')
  let timerCheck: ReturnType<typeof setInterval> | null = null
  let runToken = 0

  const todayStartTs = (): number => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }

  const words = computed(() => deps.state.value?.words || [])
  const progress = computed(() => deps.state.value?.progress)
  const accent = computed<AccentType>(() => deps.state.value?.settings.accent || 'US')
  const exRate = computed<number>(() => deps.state.value?.settings.exRate || 1)
  const config = computed<WalkmanConfig>(
    () =>
      deps.state.value?.settings.walkman || {
        mode: 'basic',
        baseSpell: true,
        baseSlowWord: true,
        advSpell: false,
        advSentenceSlow: false,
        advWordInterpret: false,
        advExampleZh: true,
        fastPlayCount: 2,
        fastPlaySpeed: 1,
        autoNext: true
      }
  )

  const wordById = computed(() => {
    const m = new Map<number, WordItem>()
    for (const w of words.value) m.set(w.id, w)
    return m
  })

  const learnedList = computed(() => {
    const learned = progress.value?.learned || {}
    return words.value
      .filter((w) => !!learned[String(w.id)])
      .sort((a, b) => (learned[String(b.id)]?.at || 0) - (learned[String(a.id)]?.at || 0))
  })

  const todayList = computed(() => {
    const learned = progress.value?.learned || {}
    const ts = todayStartTs()
    return learnedList.value.filter((w) => (learned[String(w.id)]?.at || 0) >= ts)
  })

  const reviewList = computed(() => {
    const learned = progress.value?.learned || {}
    return learnedList.value.filter((w) => isRecordDueForReview(learned[String(w.id)]))
  })

  const previewList = computed(() => {
    const learned = progress.value?.learned || {}
    return words.value.filter((w) => !learned[String(w.id)]).slice(0, 20)
  })

  const favList = computed(() => {
    const favs = progress.value?.favs || {}
    return words.value.filter((w) => !!favs[String(w.id)])
  })

  const customList = computed(() => {
    if (externalWords.value.length) return externalWords.value
    if (!customWordIds.value.length) return []
    return customWordIds.value.map((id) => wordById.value.get(id)).filter((w): w is WordItem => !!w)
  })

  const playlist = computed<WordItem[]>(() => {
    if (source.value === 'custom') return customList.value
    if (source.value === 'today') return todayList.value
    if (source.value === 'review') return reviewList.value
    if (source.value === 'learned') return learnedList.value
    if (source.value === 'favs') return favList.value
    return previewList.value
  })

  const activeWord = computed<WordItem | null>(() => {
    if (!playlist.value.length) return null
    const safeIdx = Math.min(index.value, playlist.value.length - 1)
    return playlist.value[safeIdx] || null
  })

  const mainExample = computed(() => currentDetail.value?.ex?.[0] || null)
  const wordChars = computed(() => (activeWord.value?.w || '').split(''))
  const syllableText = computed(() => {
    const w = activeWord.value?.w || ''
    const s = splitSyllables(w)
    return s !== w ? s : ''
  })
  const isFav = computed(() =>
    activeWord.value ? !!progress.value?.favs?.[String(activeWord.value.id)] : false
  )

  const pipelineSteps = computed<Array<{ key: string; label: string; active: boolean }>>(() => {
    const cfg = config.value
    const st = stage.value
    if (cfg.mode === 'fast') {
      const cnt = cfg.fastPlayCount === 0 ? '无限循环' : `×${cfg.fastPlayCount}`
      return [
        {
          key: 'normal',
          label: `速刷单词 ${cnt} · ${cfg.fastPlaySpeed}×`,
          active: st === 'normal'
        }
      ]
    }
    if (cfg.mode === 'basic') {
      const items: Array<{ key: string; label: string; active: boolean }> = [
        { key: 'normal', label: '读词', active: st === 'normal' }
      ]
      if (cfg.baseSlowWord) {
        items.push({ key: 'slow', label: '慢速', active: st === 'slow' })
      }
      if (cfg.baseSpell) {
        items.push({ key: 'spell', label: '拼读', active: st === 'spell' || st === 'repeat' })
      }
      items.push({ key: 'meaning', label: '释义', active: st === 'meaning' })
      return items
    }
    const items: Array<{ key: string; label: string; active: boolean }> = [
      { key: 'normal', label: '读词', active: st === 'normal' }
    ]
    if (cfg.advSpell) {
      items.push({ key: 'spell', label: '拼读', active: st === 'spell' || st === 'repeat' })
    }
    if (cfg.advWordInterpret) {
      items.push({ key: 'meaning', label: '释义', active: st === 'meaning' })
    }
    items.push({ key: 'example', label: '例句', active: st === 'example' })
    if (cfg.advSentenceSlow) {
      items.push({ key: 'example-slow', label: '慢例句', active: st === 'example-slow' })
    }
    if (cfg.advExampleZh) {
      items.push({ key: 'example-zh', label: '译文', active: st === 'example-zh' })
    }
    return items
  })

  const stageLabel = computed(() => {
    switch (stage.value) {
      case 'normal':
        return config.value.mode === 'fast'
          ? `速刷单词 ${config.value.fastPlaySpeed}×`
          : '正常语速读词'
      case 'slow':
        return '慢速读词 0.72×'
      case 'spell':
        return '逐字母拼读'
      case 'repeat':
        return '拼后复读单词'
      case 'meaning':
        return '官方语音 · 释义'
      case 'example':
        return '影视原声例句'
      case 'example-slow':
        return '慢速重播例句'
      case 'example-zh':
        return '官方语音 · 例句译文'
      default:
        return isPlaying.value
          ? '准备播放…'
          : `${WALKMAN_MODE_META[config.value.mode].title} · 已暂停`
    }
  })

  // Pass verbatim senses[0].i (exact match to official mobile Interpret2 payload)
  // so /v3/speech/synthesizer hits the server's pre-generated 96kbps studio cache
  // instead of falling back to low-bitrate 32kbps on-the-fly TTS.
  const meaningForTts = computed(() => {
    const senses = activeWord.value?.senses || []
    return senses.find((s) => s.i?.trim())?.i.trim() || ''
  })

  function sleep(ms: number, token: number): Promise<boolean> {
    return new Promise((resolve) => {
      setTimeout(() => resolve(token === runToken && isPlaying.value), ms)
    })
  }

  function stopPlayback(): void {
    runToken += 1
    isPlaying.value = false
    stage.value = 'idle'
    activeLetterIdx.value = -1
    audio.stop()
  }

  function stopAndExit(): void {
    stopPlayback()
    setSleepTimer(0)
    active.value = false
  }

  async function runSpellOut(w: WordItem, myToken: number): Promise<boolean> {
    interface SpellStep {
      clip: string
      charIdx: number
    }
    const tokens: Array<Array<{ ch: string; idx: number }>> = []
    let current: Array<{ ch: string; idx: number }> = []
    for (let i = 0; i < w.w.length; i++) {
      const ch = w.w[i]
      if (/[a-zA-Z]/.test(ch)) {
        current.push({ ch: ch.toLowerCase(), idx: i })
      } else if (/[\s/-]/.test(ch) && current.length) {
        tokens.push(current)
        current = []
      }
    }
    if (current.length) tokens.push(current)

    const totalLetters = tokens.reduce((sum, t) => sum + t.length, 0)
    if (totalLetters < 2 || totalLetters > 24) return true

    const steps: SpellStep[] = []
    for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
      const tok = tokens[tIdx]
      const len = tok.length
      for (let j = 0; j < len; j++) {
        const { ch, idx } = tok[j]
        let prefix: 1 | 2 | 3 | 4
        if (j === 0 && tIdx === 0) {
          prefix = 1
        } else if (j === len - 1) {
          prefix = 3
        } else if (j === len - 2) {
          prefix = 4
        } else {
          prefix = 2
        }
        steps.push({ clip: `${prefix}_${ch}`, charIdx: idx })
      }
      if (tIdx < tokens.length - 1) {
        steps.push({ clip: 'space', charIdx: -1 })
      }
    }

    await audio.preloadAlphabet(steps.map((s) => s.clip))
    if (myToken !== runToken || !isPlaying.value) return false

    stage.value = 'spell'
    for (let i = 0; i < steps.length; i++) {
      if (myToken !== runToken || !isPlaying.value) return false
      const s = steps[i]
      activeLetterIdx.value = s.charIdx
      await audio.playAlphabetEnded(s.clip, accent.value, `wm-ch:${w.id}:${i}`)
      if (myToken !== runToken || !isPlaying.value) return false
    }
    activeLetterIdx.value = -1
    if (!(await sleep(180, myToken))) return false

    stage.value = 'repeat'
    await audio.playWordEnded(w, accent.value, 1, `wm-r:${w.id}`)
    if (myToken !== runToken || !isPlaying.value) return false
    return sleep(260, myToken)
  }

  async function runLoop(myToken: number): Promise<void> {
    try {
      while (myToken === runToken && isPlaying.value) {
        const w = activeWord.value
        if (!w) {
          return
        }
        const detail = w.id > 0 ? await deps.ensureDetail(w.id) : null
        if (myToken !== runToken || !isPlaying.value) return
        currentDetail.value = detail

        const cfg = config.value

        if (cfg.mode === 'fast') {
          stage.value = 'normal'
          const speed = Number(cfg.fastPlaySpeed) || 1
          if (cfg.fastPlayCount === 0) {
            while (myToken === runToken && isPlaying.value && activeWord.value?.id === w.id) {
              await audio.playWordEnded(w, accent.value, speed, `wm-fast:${w.id}`)
              if (myToken !== runToken || !isPlaying.value) return
              if (!(await sleep(360, myToken))) return
            }
            continue
          } else {
            for (let r = 0; r < cfg.fastPlayCount; r++) {
              await audio.playWordEnded(w, accent.value, speed, `wm-fast:${w.id}:${r}`)
              if (myToken !== runToken || !isPlaying.value) return
              if (!(await sleep(300, myToken))) return
            }
          }
        } else if (cfg.mode === 'basic') {
          stage.value = 'normal'
          await audio.playWordEnded(w, accent.value, 1, `wm-n:${w.id}`)
          if (myToken !== runToken || !isPlaying.value) return
          if (!(await sleep(240, myToken))) return

          if (cfg.baseSlowWord) {
            stage.value = 'slow'
            await audio.playWordEnded(w, accent.value, 0.72, `wm-s:${w.id}`)
            if (myToken !== runToken || !isPlaying.value) return
            if (!(await sleep(260, myToken))) return
          }

          if (cfg.baseSpell) {
            if (!(await runSpellOut(w, myToken))) return
          }

          if (meaningForTts.value) {
            stage.value = 'meaning'
            await audio.speakChineseEnded(meaningForTts.value, `wm-zh:${w.id}`, w.w, 1)
            if (myToken !== runToken || !isPlaying.value) return
            if (!(await sleep(320, myToken))) return
          }
        } else {
          stage.value = 'normal'
          await audio.playWordEnded(w, accent.value, 1, `wm-n:${w.id}`)
          if (myToken !== runToken || !isPlaying.value) return
          if (!(await sleep(240, myToken))) return

          if (cfg.advSpell) {
            if (!(await runSpellOut(w, myToken))) return
          }

          if (cfg.advWordInterpret && meaningForTts.value) {
            stage.value = 'meaning'
            await audio.speakChineseEnded(meaningForTts.value, `wm-zh:${w.id}`, w.w, 1)
            if (myToken !== runToken || !isPlaying.value) return
            if (!(await sleep(260, myToken))) return
          }

          const ex = detail?.ex?.[0]
          const exUrl = ex?.u
            ? /^(https?:\/\/|local-audio:\/\/)/i.test(ex.u)
              ? ex.u
              : `https://hwstatic.beingfine.cn${ex.u}`
            : ''
          if (exUrl || ex?.e) {
            stage.value = 'example'
            if (exUrl) {
              const played = await audio.playUrlEnded(
                exUrl,
                exRate.value,
                `wm-ex:${w.id}`,
                ex?.e,
                accent.value
              )
              if (!played && ex?.e && myToken === runToken && isPlaying.value) {
                await audio.speakSentenceEnded(ex.e, accent.value, exRate.value, `wm-ex:${w.id}`)
              }
            } else if (ex?.e) {
              await audio.speakSentenceEnded(ex.e, accent.value, exRate.value, `wm-ex:${w.id}`)
            }
            if (myToken !== runToken || !isPlaying.value) return
            if (!(await sleep(280, myToken))) return

            if (cfg.advSentenceSlow) {
              stage.value = 'example-slow'
              if (exUrl) {
                const played = await audio.playUrlEnded(
                  exUrl,
                  0.75,
                  `wm-exs:${w.id}`,
                  ex?.e,
                  accent.value
                )
                if (!played && ex?.e && myToken === runToken && isPlaying.value) {
                  await audio.speakSentenceEnded(ex.e, accent.value, 0.75, `wm-exs:${w.id}`)
                }
              } else if (ex?.e) {
                await audio.speakSentenceEnded(ex.e, accent.value, 0.75, `wm-exs:${w.id}`)
              }
              if (myToken !== runToken || !isPlaying.value) return
              if (!(await sleep(280, myToken))) return
            }
          }

          if (cfg.advExampleZh && ex?.c) {
            stage.value = 'example-zh'
            await audio.speakChineseEnded(ex.c, `wm-exzh:${w.id}`, w.w, 2)
            if (myToken !== runToken || !isPlaying.value) return
            if (!(await sleep(360, myToken))) return
          }
        }

        if (!(await sleep(500, myToken))) return

        if (cfg.autoNext && playlist.value.length > 1) {
          index.value = (index.value + 1) % playlist.value.length
        } else if (!cfg.autoNext) {
          return
        }
      }
    } finally {
      // Ensure UI play state can never get stuck showing orange Pause if loop exits
      if (myToken === runToken) {
        isPlaying.value = false
        stage.value = 'idle'
        activeLetterIdx.value = -1
      }
    }
  }

  function startPlayback(): void {
    if (!playlist.value.length) return
    active.value = true
    audio.stop()
    runToken += 1
    isPlaying.value = true
    void runLoop(runToken)
  }

  function togglePlay(): void {
    if (isPlaying.value) {
      stopPlayback()
      return
    }
    startPlayback()
  }

  function toggleBlindMode(): void {
    blindMode.value = !blindMode.value
  }

  function restartCurrentIfPlaying(): void {
    if (!isPlaying.value) return
    stopPlayback()
    startPlayback()
  }

  function step(delta: number): void {
    if (!playlist.value.length) return
    const wasPlaying = isPlaying.value
    stopPlayback()
    index.value = (index.value + delta + playlist.value.length) % playlist.value.length
    if (wasPlaying) {
      startPlayback()
    }
  }

  function jumpTo(i: number): void {
    if (!playlist.value.length) return
    const wasPlaying = isPlaying.value
    stopPlayback()
    index.value = Math.max(0, Math.min(i, playlist.value.length - 1))
    if (wasPlaying) {
      startPlayback()
    }
  }

  function selectSource(next: WalkmanSource): void {
    const wasPlaying = isPlaying.value
    stopPlayback()
    source.value = next
    index.value = 0
    if (wasPlaying && playlist.value.length) {
      startPlayback()
    }
  }

  function configureSession(opts: WalkmanOpenOptions = {}): void {
    // If re-opening an already-active session with no explicit override, preserve current playback & position!
    const hasExplicitOverride =
      !!opts.customWordIds?.length || !!opts.externalWords?.length || opts.initialSource != null
    if (active.value && !hasExplicitOverride) {
      return
    }

    stopPlayback()
    if (opts.externalWords?.length) {
      externalWords.value = [...opts.externalWords]
      customWordIds.value = []
      customTitle.value = opts.customTitle || 'AI 生词本'
      source.value = 'custom'
    } else if (opts.customWordIds?.length) {
      externalWords.value = []
      customWordIds.value = [...opts.customWordIds]
      customTitle.value = opts.customTitle || '随身听'
      source.value = 'custom'
    } else {
      externalWords.value = []
      customWordIds.value = []
      customTitle.value = ''
      source.value =
        opts.initialSource ||
        (todayList.value.length ? 'today' : learnedList.value.length ? 'learned' : 'preview')
    }
    index.value = 0
    active.value = true
  }

  function setSleepTimer(mins: number): void {
    timerMinutes.value = mins
    if (timerCheck) {
      clearInterval(timerCheck)
      timerCheck = null
    }
    if (mins <= 0) {
      timerEndsAt.value = 0
      timerRemainLabel.value = ''
      return
    }
    timerEndsAt.value = Date.now() + mins * 60 * 1000
    const updateRemain = (): void => {
      const left = timerEndsAt.value - Date.now()
      if (left <= 0) {
        stopPlayback()
        setSleepTimer(0)
        return
      }
      const m = Math.ceil(left / 60000)
      timerRemainLabel.value = `${m}m`
    }
    updateRemain()
    timerCheck = setInterval(updateRemain, 15000)
  }

  function playActiveWordOnce(): void {
    const w = activeWord.value
    if (!w) return
    void audio.playWord(w, accent.value)
  }

  function playMainExampleOnce(): void {
    const w = activeWord.value
    const ex = mainExample.value
    if (!w || (!ex?.u && !ex?.e)) return
    if (ex.u) {
      const exUrl = /^(https?:\/\/|local-audio:\/\/)/i.test(ex.u)
        ? ex.u
        : `https://hwstatic.beingfine.cn${ex.u}`
      void audio.playUrl(exUrl, exRate.value, `wm-ex-tap:${w.id}`, ex.e, accent.value)
    } else {
      void audio.speak(ex.e, accent.value, `wm-ex-tap:${w.id}`)
    }
  }

  watch(
    () => activeWord.value?.id,
    async (id) => {
      if (id == null || id <= 0) {
        currentDetail.value = null
        return
      }
      const d = await deps.ensureDetail(id)
      if (activeWord.value?.id !== id) return
      currentDetail.value = d
    },
    { immediate: true }
  )

  onUnmounted(() => {
    stopPlayback()
    if (timerCheck) clearInterval(timerCheck)
  })

  return {
    active,
    source,
    customTitle,
    index,
    isPlaying,
    blindMode,
    stage,
    activeLetterIdx,
    currentDetail,
    timerMinutes,
    timerRemainLabel,
    accent,
    exRate,
    config,
    todayList,
    reviewList,
    previewList,
    learnedList,
    favList,
    playlist,
    activeWord,
    mainExample,
    wordChars,
    syllableText,
    isFav,
    pipelineSteps,
    stageLabel,
    configureSession,
    startPlayback,
    stopPlayback,
    stopAndExit,
    togglePlay,
    toggleBlindMode,
    restartCurrentIfPlaying,
    step,
    jumpTo,
    selectSource,
    setSleepTimer,
    playActiveWordOnce,
    playMainExampleOnce
  }
}

export type WalkmanController = ReturnType<typeof useWalkman>
