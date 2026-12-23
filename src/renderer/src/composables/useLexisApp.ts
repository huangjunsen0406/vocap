import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import type {
  AppState,
  DataSourceMode,
  DetailTab,
  FsrsPreviewMap,
  LearnedRecord,
  QueueScope,
  RemoteWordBook,
  Settings,
  SignInResult,
  StudyMode,
  StudyPreferences,
  WalkmanConfig,
  WordDetail,
  WordItem,
  WordMark,
  WordMetaPatch
} from '@shared/types'
import {
  computeFsrsBookStats,
  isRecordDueForReview,
  previewFsrsButtons,
  type FsrsBookStats
} from '@shared/fsrs'
import { syncAudioDataSource, syncAudioTtsConfig, useAudio } from './useAudio'
import { useWalkman } from './useWalkman'
import {
  eventToKeyToken,
  matchActionForToken,
  normalizeKeybindings
} from '@renderer/utils/keybindings'

export interface QuizOption {
  wordId: number
  word: string
  p: string
  i: string
  right: boolean
  isConfuse: boolean
}

export interface QuizState {
  forId: number
  opts: QuizOption[]
  answer: number
  picked: number | null
  hasConfuse: boolean
}

export type ActiveDrawer =
  | 'none'
  | 'my-content'
  | 'walkman'
  | 'dictation'
  | 'wordbook'
  | 'dashboard'
  | 'overview'
  | 'settings'
  | 'ai-story'
  | 'ai-lookup'
export type ToastTone = 'default' | 'success' | 'warning' | 'error'

export interface WalkmanLaunchOpts {
  initialSource?: 'today' | 'review' | 'learned' | 'preview' | 'favs' | 'custom'
  customWordIds?: number[]
  externalWords?: WordItem[]
  customTitle?: string
  openSettings?: boolean
}

export interface DictationLaunchOpts {
  initialStep?: 'source' | 'units' | 'setup'
  customWordIds?: number[]
  externalWords?: WordItem[]
  customTitle?: string
}

export interface AiLookupLaunchOpts {
  initialText?: string
  initialTab?: 'lookup' | 'notebook'
  seq?: number
}

export interface WordbookLaunchOpts {
  initialTab?: 'all' | 'unlearned' | 'reviewing' | 'mastered' | 'known'
  initialDateFilter?: string | null
}

function reviewSortTime(rec: LearnedRecord | undefined): number {
  if (rec?.fsrs?.dueAt) return rec.fsrs.dueAt
  if (rec?.rd && /^\d{8}$/.test(rec.rd)) {
    return new Date(
      Number(rec.rd.slice(0, 4)),
      Number(rec.rd.slice(4, 6)) - 1,
      Number(rec.rd.slice(6, 8))
    ).getTime()
  }
  return Number.MAX_SAFE_INTEGER
}

export function useLexisApp() {
  const audio = useAudio()

  const state = ref<AppState | null>(null)
  const collapsed = ref(true)
  const paused = ref(false)
  const capsuleHovered = ref(false)
  const mode = ref<StudyMode>('recall')
  const tab = ref<DetailTab>('senses')
  const queueScope = ref<QueueScope>('daily')
  const activeDrawer = ref<ActiveDrawer>('none')
  const drawerStack = ref<ActiveDrawer[]>([])
  const walkmanLaunch = ref<WalkmanLaunchOpts>({})
  const dictationLaunch = ref<DictationLaunchOpts>({})
  const wordbookLaunch = ref<WordbookLaunchOpts>({})
  const aiLookupLaunch = ref<AiLookupLaunchOpts>({ initialTab: 'lookup', seq: 0 })
  const settingsInitialTab = ref<'account' | 'window' | 'prefs' | 'ai' | 'tts'>('account')
  const escHandlers: Array<() => boolean> = []
  let settingsSaveGen = 0

  const queue = ref<number[]>([])
  const idx = ref(0)
  const revealed = ref(false)
  const quiz = ref<QuizState | null>(null)
  const dailyCompleted = ref(false)
  const extraDailyBonus = ref(0)

  const detailMap = reactive<Record<number, WordDetail | null>>({})
  const detailLoading = reactive<Record<number, boolean>>({})

  const syncing = ref(false)
  const signingIn = ref(false)
  const lastSignIn = ref<SignInResult | null>(null)
  const remoteBooks = ref<RemoteWordBook[]>([])
  const booksLoading = ref(false)
  const switchingBookId = ref<number | null>(null)

  const toast = ref<{ message: string; tone: ToastTone; visible: boolean }>({
    message: '',
    tone: 'default',
    visible: false
  })
  let toastTimer: ReturnType<typeof setTimeout> | null = null
  let quizAdvanceTimer: ReturnType<typeof setTimeout> | null = null
  let rotateTimer: ReturnType<typeof setInterval> | null = null
  let durationTimer: ReturnType<typeof setInterval> | null = null
  let lastRotateAt = Date.now()
  let sessionStart = Date.now()

  const wordById = computed(() => {
    const map = new Map<number, WordItem>()
    for (const w of state.value?.words || []) {
      map.set(w.id, w)
    }
    return map
  })

  const wordByLower = computed(() => {
    const map = new Map<string, WordItem>()
    for (const w of state.value?.words || []) {
      map.set(w.w.toLowerCase(), w)
    }
    return map
  })

  const currentWord = computed<WordItem | null>(() => {
    if (!state.value || !state.value.words.length) return null
    const id = queue.value[idx.value]
    if (id != null) {
      return wordById.value.get(id) || state.value.words[0] || null
    }
    return state.value.words[0] || null
  })

  const currentDetail = computed<WordDetail | null>(() => {
    const w = currentWord.value
    if (!w) return null
    return detailMap[w.id] ?? null
  })

  const currentDetailLoading = computed<boolean>(() => {
    const w = currentWord.value
    if (!w) return false
    return !!detailLoading[w.id]
  })

  const availableDetailTabs = computed<DetailTab[]>(() => {
    const w = currentWord.value
    const list: DetailTab[] = ['senses', 'ex', 'phr']
    if (w?.root && (w.root.hl || w.root.pre || w.root.root || w.root.suf || w.root.mem)) {
      list.push('root')
    }
    if ((w?.fam?.length || 0) > 0) list.push('fam')
    list.push('syn')
    if (state.value?.settings.ai?.enabled) list.push('ai')
    return list
  })

  const totalWordsCount = computed(() => state.value?.words.length || 0)
  const totalLearnedCount = computed(() => {
    const learned = state.value?.progress.learned || {}
    let count = 0
    for (const w of state.value?.words || []) {
      const rec = learned[String(w.id)]
      if (rec && rec.at > 0) count++
    }
    return count
  })
  const favCount = computed(
    () => Object.values(state.value?.progress.favs || {}).filter(Boolean).length
  )
  const dailyGoal = computed(() => state.value?.plan?.mainbook_daily_learn || 10)
  const dailyTarget = computed(() => dailyGoal.value + extraDailyBonus.value)

  const learnedTodayCount = computed(() => {
    const learned = state.value?.progress.learned || {}
    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)
    const startTs = startOfDay.getTime()
    const cloudMode = state.value?.capabilities?.mode !== 'local'
    let count = 0
    for (const w of state.value?.words || []) {
      const rec = learned[String(w.id)]
      if (!rec || rec.at < startTs) continue
      // Official cloud app does not count directly mastered (st=9 / 标熟) words toward today's new-word quota.
      if (cloudMode && rec.st === 9) continue
      count++
    }
    return count
  })

  const isLocalMode = computed(() => state.value?.capabilities?.mode === 'local')

  const dueReviewIds = computed<number[]>(() => {
    if (!state.value) return []
    const learned = state.value.progress.learned || {}
    const now = Date.now()
    const dueWords = state.value.words.filter((w) =>
      isRecordDueForReview(learned[String(w.id)], now)
    )
    // 云端账号模式的已学词只有 rd（官方到期日），本地模式使用 FSRS dueAt。
    // 两种模式都优先安排 Learning/Relearning 中的卡片，再按到期时间从早到晚复习。
    dueWords.sort((a, b) => {
      const ra = learned[String(a.id)]
      const rb = learned[String(b.id)]
      const fa = ra?.fsrs
      const fb = rb?.fsrs
      const pa = fa && (fa.state === 1 || fa.state === 3) ? 0 : 1
      const pb = fb && (fb.state === 1 || fb.state === 3) ? 0 : 1
      if (pa !== pb) return pa - pb
      return reviewSortTime(ra) - reviewSortTime(rb)
    })
    return dueWords.map((w) => w.id)
  })

  const dueReviewCount = computed(() => dueReviewIds.value.length)

  const fsrsStats = computed<FsrsBookStats>(() => {
    if (!state.value || !isLocalMode.value) {
      return { dueCount: 0, learningCount: 0, reviewCount: 0, masteredCount: 0, avgDifficulty: 0 }
    }
    return computeFsrsBookStats(
      state.value.words.map((w) => w.id),
      state.value.progress.learned || {}
    )
  })

  const currentFsrsPreview = computed<FsrsPreviewMap | null>(() => {
    if (!state.value || !isLocalMode.value || !currentWord.value) return null
    const rec = state.value.progress.learned?.[String(currentWord.value.id)]
    return previewFsrsButtons(rec?.fsrs, state.value.settings.fsrsRetention)
  })

  const dailyRemaining = computed(() => {
    const words = state.value?.words || []
    const learned = state.value?.progress.learned || {}
    const unlearned = words.filter((w) => {
      const rec = learned[String(w.id)]
      return !rec || rec.at === 0
    })
    return Math.min(unlearned.length, Math.max(dailyTarget.value - learnedTodayCount.value, 0))
  })

  function isFav(id: number): boolean {
    return !!state.value?.progress.favs?.[String(id)]
  }

  function showToast(message: string, tone: ToastTone = 'default'): void {
    toast.value = { message, tone, visible: true }
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toast.value.visible = false
    }, 1800)
  }

  function registerEscHandler(fn: () => boolean): () => void {
    escHandlers.push(fn)
    return () => {
      const i = escHandlers.lastIndexOf(fn)
      if (i >= 0) escHandlers.splice(i, 1)
    }
  }

  function applyWordPatches(patches: WordMetaPatch[]): void {
    if (!state.value || !patches.length) return
    let activeUpdated = false
    for (const p of patches) {
      const target = wordById.value.get(p.id)
      if (!target) continue
      if (p.us) target.us = p.us
      if (p.uk) target.uk = p.uk
      if (p.senses?.length) target.senses = p.senses
      if (currentWord.value?.id === p.id) {
        activeUpdated = true
      }
    }
    if (activeUpdated && mode.value === 'quiz' && currentWord.value) {
      quiz.value = buildQuizFor(currentWord.value)
    }
  }

  function prefetchUpcoming(count = 6): void {
    if (!queue.value.length) return
    const ids: number[] = []
    for (let step = 0; step < Math.min(count, queue.value.length); step++) {
      const wid = queue.value[(idx.value + step) % queue.value.length]
      if (wid != null) ids.push(wid)
    }
    if (ids.length) {
      window.api.prefetchWords(ids)
    }
  }

  const detailPromises = new Map<number, Promise<WordDetail | null>>()
  let markingWordId: number | null = null
  let isUnmounted = false

  async function ensureDetail(id: number): Promise<WordDetail | null> {
    if (id <= 0) return null
    if (detailMap[id] !== undefined) return detailMap[id]
    const inFlight = detailPromises.get(id)
    if (inFlight) return inFlight
    detailLoading[id] = true
    const task = (async (): Promise<WordDetail | null> => {
      try {
        const d = await window.api.getDetail(id)
        detailMap[id] = d || null
        if (d) {
          applyWordPatches([
            {
              id: d.id,
              us: d.us,
              uk: d.uk,
              senses: d.senses
            }
          ])
        }
        return detailMap[id]
      } catch {
        detailMap[id] = null
        return null
      } finally {
        detailLoading[id] = false
        detailPromises.delete(id)
      }
    })()
    detailPromises.set(id, task)
    return task
  }

  function rebuildQueue(preserveCurrent = false): void {
    if (!state.value) return
    const prevId = preserveCurrent ? currentWord.value?.id : undefined
    const words = state.value.words
    const learned = state.value.progress.learned || {}
    const favs = state.value.progress.favs || {}

    let nextIds: number[]
    dailyCompleted.value = false

    if (queueScope.value === 'favs') {
      const starred = words.filter((w) => favs[String(w.id)])
      nextIds = starred.length ? starred.map((w) => w.id) : words.map((w) => w.id)
    } else if (queueScope.value === 'all') {
      nextIds = words.map((w) => w.id)
    } else {
      const dueIds = dueReviewIds.value
      const dueSet = new Set(dueIds)
      const remaining = dailyRemaining.value
      const newIds =
        remaining > 0
          ? words
              .filter((w) => {
                if (dueSet.has(w.id)) return false
                const rec = learned[String(w.id)]
                return !rec || rec.at === 0
              })
              .slice(0, remaining)
              .map((w) => w.id)
          : []

      if (dueIds.length > 0 || newIds.length > 0) {
        const order = state.value.settings.fsrsQueueOrder || 'mix'
        if (order === 'review-first') {
          nextIds = [...dueIds, ...newIds]
        } else if (order === 'new-first') {
          nextIds = [...newIds, ...dueIds]
        } else {
          // Interleave smoothly (2 due reviews : 1 new word) to keep recall engaging
          nextIds = []
          let ri = 0
          let ni = 0
          while (ri < dueIds.length || ni < newIds.length) {
            if (ri < dueIds.length) nextIds.push(dueIds[ri++])
            if (ri < dueIds.length) nextIds.push(dueIds[ri++])
            if (ni < newIds.length) nextIds.push(newIds[ni++])
          }
        }
      } else {
        dailyCompleted.value = words.length > 0
        const learnedWords = words
          .filter((w) => (learned[String(w.id)]?.at || 0) > 0)
          .sort((a, b) => {
            const ra = learned[String(a.id)]
            const rb = learned[String(b.id)]
            const ta = Math.max(ra?.reviewedAt || 0, ra?.at || 0)
            const tb = Math.max(rb?.reviewedAt || 0, rb?.at || 0)
            return tb - ta
          })
        nextIds = learnedWords.length ? learnedWords.map((w) => w.id) : words.map((w) => w.id)
      }
    }

    queue.value = nextIds
    if (prevId != null) {
      const existing = nextIds.indexOf(prevId)
      idx.value = existing >= 0 ? existing : 0
    } else {
      idx.value = 0
    }
    revealed.value = false
    quiz.value = null
  }

  function addExtraDaily(): void {
    const step = Math.max(dailyGoal.value, 5)
    // Raise target above current learnedTodayCount by one batch (e.g. +10 words)
    const base = Math.max(dailyTarget.value, learnedTodayCount.value)
    extraDailyBonus.value = base + step - dailyGoal.value
    queueScope.value = 'daily'
    rebuildQueue(false)
    showToast(`已加量 ${step} 个新词，继续加油！`, 'success')
  }

  function normalizeMeaningText(raw: string): string {
    return String(raw || '')
      .toLowerCase()
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/[\s，,；;、。.:：!！?？'"“”‘’\-—…/\\]+/g, '')
      .trim()
  }

  function extractMeaningTokens(raw: string): string[] {
    const stripped = String(raw || '')
      .toLowerCase()
      .replace(/[（(][^）)]*[）)]/g, '')
    const parts = stripped
      .split(/[；;，,、/]+/)
      .map((s) => s.replace(/[\s。.:：!！?？'"“”‘’\-—…]+/g, '').trim())
      .filter((s) => s.length >= 1)
    return Array.from(new Set(parts))
  }

  function buildQuizFor(w: WordItem): QuizState {
    const words = state.value?.words || []
    const detail = detailMap[w.id]
    const picks: Array<{ item: WordItem; isConfuse: boolean }> = []
    const usedIds = new Set<number>([w.id])

    const targetPrimaryNorm = normalizeMeaningText(w.senses?.[0]?.i || '')
    const usedPrimaryNorms = new Set<string>(targetPrimaryNorm ? [targetPrimaryNorm] : [])
    const usedTokens = new Set<string>()
    for (const s of w.senses || []) {
      for (const tok of extractMeaningTokens(s.i)) {
        usedTokens.add(tok)
      }
    }

    const hasMeaningConflict = (item: WordItem, strict = true): boolean => {
      const firstText = item.senses?.[0]?.i || ''
      const firstNorm = normalizeMeaningText(firstText)
      if (!firstNorm) return true
      if (usedPrimaryNorms.has(firstNorm)) return true
      if (!strict) return false
      if (
        targetPrimaryNorm &&
        (item.senses || []).some((s) => normalizeMeaningText(s.i) === targetPrimaryNorm)
      ) {
        return true
      }
      const toks = extractMeaningTokens(firstText)
      return toks.some((t) => usedTokens.has(t))
    }

    const acceptPick = (item: WordItem, isConfuse: boolean): void => {
      usedIds.add(item.id)
      const firstText = item.senses?.[0]?.i || ''
      const firstNorm = normalizeMeaningText(firstText)
      if (firstNorm) usedPrimaryNorms.add(firstNorm)
      for (const tok of extractMeaningTokens(firstText)) {
        usedTokens.add(tok)
      }
      picks.push({ item, isConfuse })
    }

    // 1. Prioritize real confusable words from decrypted zpk details (skipping identical/synonym meanings like I vs me)
    if (detail?.confuse?.length) {
      for (const cw of detail.confuse) {
        if (picks.length >= 3) break
        const candidate = wordByLower.value.get(cw.toLowerCase())
        if (
          candidate &&
          !usedIds.has(candidate.id) &&
          candidate.senses?.length &&
          !hasMeaningConflict(candidate, true)
        ) {
          acceptPick(candidate, true)
        }
      }
    }

    // 2. Fill remaining distractors preferring same POS, then random words, deduplicating meanings
    const targetPos = w.senses?.[0]?.p || ''
    const samePosPool = words.filter(
      (x) => !usedIds.has(x.id) && x.senses?.length && x.senses[0].p === targetPos
    )
    const fallbackPool = words.filter((x) => !usedIds.has(x.id) && x.senses?.length)

    while (picks.length < 3 && samePosPool.length) {
      const r = Math.floor(Math.random() * samePosPool.length)
      const chosen = samePosPool.splice(r, 1)[0]
      if (!usedIds.has(chosen.id) && !hasMeaningConflict(chosen, true)) {
        acceptPick(chosen, false)
      }
    }

    while (picks.length < 3 && fallbackPool.length) {
      const r = Math.floor(Math.random() * fallbackPool.length)
      const chosen = fallbackPool.splice(r, 1)[0]
      if (!usedIds.has(chosen.id) && !hasMeaningConflict(chosen, true)) {
        acceptPick(chosen, false)
      }
    }

    // 3. Last-resort fill for tiny decks (< 4 distinct meanings): avoid exact primary duplicates at minimum
    if (picks.length < 3) {
      const relaxedPool = words.filter(
        (x) => !usedIds.has(x.id) && x.senses?.length && !hasMeaningConflict(x, false)
      )
      while (picks.length < 3 && relaxedPool.length) {
        const r = Math.floor(Math.random() * relaxedPool.length)
        const chosen = relaxedPool.splice(r, 1)[0]
        if (!usedIds.has(chosen.id) && !hasMeaningConflict(chosen, false)) {
          acceptPick(chosen, false)
        }
      }
    }

    const opts: QuizOption[] = [
      {
        wordId: w.id,
        word: w.w,
        p: w.senses?.[0]?.p || '',
        i: w.senses?.[0]?.i || '',
        right: true,
        isConfuse: false
      },
      ...picks.map(({ item, isConfuse }) => ({
        wordId: item.id,
        word: item.w,
        p: item.senses?.[0]?.p || '',
        i: item.senses?.[0]?.i || '',
        right: false,
        isConfuse
      }))
    ]

    for (let i = opts.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[opts[i], opts[j]] = [opts[j], opts[i]]
    }

    return {
      forId: w.id,
      opts,
      answer: opts.findIndex((o) => o.right),
      picked: null,
      hasConfuse: picks.some((p) => p.isConfuse)
    }
  }

  function ensureQuiz(): void {
    const w = currentWord.value
    if (!w || mode.value !== 'quiz') return
    if (!quiz.value || quiz.value.forId !== w.id) {
      quiz.value = buildQuizFor(w)
    }
  }

  function nextWord(requeue = false): void {
    if (!queue.value.length) return
    if (quizAdvanceTimer) {
      clearTimeout(quizAdvanceTimer)
      quizAdvanceTimer = null
    }
    const w = currentWord.value
    if (requeue && w) {
      queue.value = [...queue.value, w.id]
    }
    idx.value = (idx.value + 1) % queue.value.length
    revealed.value = false
    quiz.value = null
    lastRotateAt = Date.now()
  }

  function prevWord(): void {
    if (!queue.value.length) return
    idx.value = (idx.value - 1 + queue.value.length) % queue.value.length
    revealed.value = false
    quiz.value = null
    lastRotateAt = Date.now()
  }

  let autoReportedFinishKey = ''

  function autoReportDailyFinishIfNeeded(): void {
    if (!state.value) return
    const now = new Date()
    const p = (n: number): string => String(n).padStart(2, '0')
    const dayKey = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}:${state.value.book.bookId || state.value.book.book}`
    if (autoReportedFinishKey === dayKey) return
    if (isLocalMode.value) {
      autoReportedFinishKey = dayKey
      void window.api
        .finishDailyPlan(learnedTodayCount.value)
        .then(() => refreshDashboard())
        .catch(() => {})
      return
    }
    if (!state.value.session || state.value.settings.cloudWriteSync === false) return
    autoReportedFinishKey = dayKey
    void window.api
      .finishDailyPlan(learnedTodayCount.value)
      .then((res) => {
        if (res.ok) {
          void refreshDashboard()
        } else {
          autoReportedFinishKey = ''
        }
      })
      .catch(() => {
        autoReportedFinishKey = ''
      })
  }

  async function markWord(mark: WordMark): Promise<void> {
    const w = currentWord.value
    if (!w || !state.value) return
    if (markingWordId !== null) return
    markingWordId = w.id
    let res: Awaited<ReturnType<typeof window.api.mark>>
    try {
      res = await window.api.mark(w.id, w.w, mark)
    } finally {
      markingWordId = null
    }
    if (!state.value) return
    state.value.progress = res.progress
    if (currentWord.value?.id !== w.id) return

    if (isLocalMode.value) {
      const graduated = res.graduated ?? (mark === 'known' || mark === 'familiar')
      const label = res.intervalLabel || ''
      const markTitle =
        mark === 'known'
          ? '熟'
          : mark === 'familiar'
            ? '认识'
            : mark === 'fuzzy'
              ? '模糊'
              : '不认识'
      if (graduated) {
        showToast(
          label ? `已标记「${markTitle}」· FSRS ${label}后复习` : `已标记「${markTitle}」`,
          'success'
        )
        if (queueScope.value === 'daily') {
          const remaining = queue.value.filter((id) => id !== w.id)
          if (remaining.length > 0) {
            queue.value = remaining
            idx.value = idx.value % remaining.length
            revealed.value = false
            quiz.value = null
            return
          }
          dailyCompleted.value = true
          showToast('今日复习与新学计划已完成 🎉', 'success')
          autoReportDailyFinishIfNeeded()
          rebuildQueue(false)
          return
        }
        nextWord(false)
        return
      }

      // Intra-session short-term consolidation (re-insert N cards ahead)
      const gap = res.requeueGap || (mark === 'unknown' ? 3 : 6)
      showToast(
        mark === 'fuzzy' ? `标记「模糊」· ${gap} 词后再次巩固` : `标记「不认识」· ${gap} 词后重练`,
        'warning'
      )
      if (queueScope.value === 'daily' && queue.value.length > 1) {
        const rest = queue.value.filter((id) => id !== w.id)
        const insertAt = Math.min(rest.length, idx.value + gap)
        rest.splice(insertAt, 0, w.id)
        queue.value = rest
        idx.value = idx.value % rest.length
        revealed.value = false
        quiz.value = null
        lastRotateAt = Date.now()
        return
      }
      nextWord(true)
      return
    }

    if (mark === 'known' || mark === 'familiar') {
      const intervalHint = res.intervalLabel || (mark === 'known' ? '标熟' : '1天')
      showToast(
        mark === 'known'
          ? intervalHint === '标熟'
            ? '已标熟并同步（不再复习）'
            : `已标记「熟」并同步 (+${intervalHint})`
          : `已标记「认识」并同步 (+${intervalHint})`,
        'success'
      )
      if (queueScope.value === 'daily') {
        const remaining = queue.value.filter((id) => id !== w.id)
        if (remaining.length > 0) {
          queue.value = remaining
          idx.value = idx.value % remaining.length
          revealed.value = false
          quiz.value = null
          return
        }
        dailyCompleted.value = true
        showToast(
          state.value?.session && state.value?.settings.cloudWriteSync !== false
            ? '今日计划已完成并自动同步 🎉'
            : '今日计划已完成 🎉',
          'success'
        )
        autoReportDailyFinishIfNeeded()
        rebuildQueue(false)
        return
      }
      nextWord(false)
    } else {
      showToast(
        mark === 'fuzzy' ? '标记「模糊」，稍后巩固' : '标记「不认识」，加入队尾重练',
        'warning'
      )
      nextWord(true)
    }
  }

  async function pickQuizOption(optionIndex: number): Promise<void> {
    if (!quiz.value || quiz.value.picked !== null) return
    const w = currentWord.value
    if (!w) return
    quiz.value.picked = optionIndex
    const isCorrect = optionIndex === quiz.value.answer
    if (isCorrect) {
      const res = await window.api.mark(w.id, w.w, 'familiar')
      if (state.value) state.value.progress = res.progress
    }
    if (currentWord.value?.id !== w.id || !quiz.value) return
    quizAdvanceTimer = setTimeout(
      () => {
        quizAdvanceTimer = null
        if (currentWord.value?.id !== w.id) return
        if (isCorrect && queueScope.value === 'daily') {
          const remaining = queue.value.filter((id) => id !== w.id)
          if (remaining.length > 0) {
            queue.value = remaining
            idx.value = idx.value % remaining.length
            quiz.value = null
            return
          }
          dailyCompleted.value = true
          showToast(
            !isLocalMode.value &&
              state.value?.session &&
              state.value?.settings.cloudWriteSync !== false
              ? '今日计划已完成并自动同步 🎉'
              : '今日计划已完成 🎉',
            'success'
          )
          autoReportDailyFinishIfNeeded()
          rebuildQueue(false)
          return
        }
        nextWord(!isCorrect)
      },
      isCorrect ? 650 : 1200
    )
  }

  async function toggleFavById(id: number): Promise<void> {
    if (!state.value || id <= 0) return
    const nextVal = !isFav(id)
    const on = await window.api.fav(id, nextVal)
    if (on) {
      state.value.progress.favs[String(id)] = true
    } else {
      delete state.value.progress.favs[String(id)]
    }
    const syncCloudFav =
      !isLocalMode.value && !!state.value.session && state.value.settings.cloudWriteSync
    showToast(
      on
        ? syncCloudFav
          ? '已加入云端生词本 ★'
          : '已加入收藏 ★'
        : syncCloudFav
          ? '已移出云端生词本'
          : '已取消收藏'
    )
  }

  async function toggleFav(): Promise<void> {
    const w = currentWord.value
    if (!w) return
    await toggleFavById(w.id)
  }

  function setMode(nextMode: StudyMode): void {
    mode.value = nextMode
    revealed.value = false
    quiz.value = null
    if (nextMode === 'quiz') {
      ensureQuiz()
    }
  }

  function setQueueScope(scope: QueueScope): void {
    if (scope === 'favs' && favCount.value === 0) {
      showToast('还没有收藏的单词，先点 ★ 收藏吧', 'warning')
      return
    }
    queueScope.value = scope
    rebuildQueue(false)
    const label = scope === 'daily' ? '今日计划' : scope === 'favs' ? '收藏单词' : '全部词表'
    showToast(`已切换队列：${label}`)
  }

  const walkman = useWalkman({ state, ensureDetail })

  function openDrawer(drawer: ActiveDrawer, pushHistory = false): void {
    if (pushHistory && activeDrawer.value !== 'none' && activeDrawer.value !== drawer) {
      drawerStack.value = [...drawerStack.value, activeDrawer.value]
    } else if (!pushHistory) {
      drawerStack.value = []
    }
    activeDrawer.value = drawer
    if (drawer === 'dashboard') {
      void refreshDashboard()
    }
  }

  function openWalkman(opts: WalkmanLaunchOpts = {}, pushHistory = false): void {
    walkmanLaunch.value = { ...opts }
    walkman.configureSession(opts)
    openDrawer('walkman', pushHistory)
  }

  function minimizeWalkmanToCapsule(): void {
    walkman.active.value = true
    walkmanLaunch.value = { ...walkmanLaunch.value, openSettings: false }
    void window.api.setCollapsed(true)
  }

  function exitWalkman(goBack = true): void {
    walkman.stopAndExit()
    if (goBack) {
      goBackDrawer()
    } else {
      closeDrawer()
    }
  }

  function openDictation(opts: DictationLaunchOpts = {}, pushHistory = false): void {
    if (walkman.isPlaying.value) walkman.stopPlayback()
    dictationLaunch.value = { ...opts }
    openDrawer('dictation', pushHistory)
  }

  function openWordbook(opts: WordbookLaunchOpts = {}, pushHistory = false): void {
    wordbookLaunch.value = { ...opts }
    openDrawer('wordbook', pushHistory)
  }

  function openOverview(pushHistory = true): void {
    openDrawer('overview', pushHistory)
  }

  function openSettingsTab(
    initialTab: 'account' | 'window' | 'prefs' | 'ai' | 'tts' = 'account',
    pushHistory = false
  ): void {
    settingsInitialTab.value = initialTab
    openDrawer('settings', pushHistory)
  }

  function openAiStory(pushHistory = true): void {
    openDrawer('ai-story', pushHistory)
  }

  function openAiLookup(
    initialText = '',
    initialTab: 'lookup' | 'notebook' = 'lookup',
    pushHistory = false
  ): void {
    aiLookupLaunch.value = {
      initialText,
      initialTab,
      seq: (aiLookupLaunch.value.seq || 0) + 1
    }
    openDrawer('ai-lookup', pushHistory)
  }

  function goBackDrawer(): void {
    if (drawerStack.value.length > 0) {
      const prev = drawerStack.value[drawerStack.value.length - 1]
      drawerStack.value = drawerStack.value.slice(0, -1)
      activeDrawer.value = prev
      return
    }
    activeDrawer.value = 'none'
  }

  function closeDrawer(): void {
    drawerStack.value = []
    activeDrawer.value = 'none'
  }

  function previewSettings(partial: Partial<Settings>): void {
    if (!state.value) return
    state.value.settings = { ...state.value.settings, ...partial }
  }

  async function saveSettings(partial: Partial<Settings>): Promise<void> {
    if (!state.value) return
    // Optimistically apply locally right away so rapid toggles never overwrite each other
    const cur = state.value.settings
    const nextSettings: Settings = {
      ...cur,
      ...partial,
      walkman: partial.walkman ? { ...cur.walkman, ...partial.walkman } : cur.walkman,
      dictation: partial.dictation ? { ...cur.dictation, ...partial.dictation } : cur.dictation,
      ai: partial.ai ? { ...cur.ai, ...partial.ai } : cur.ai,
      tts: partial.tts ? { ...cur.tts, ...partial.tts } : cur.tts,
      keybindings: partial.keybindings
        ? { ...cur.keybindings, ...partial.keybindings }
        : cur.keybindings,
      localSync: partial.localSync ? { ...cur.localSync, ...partial.localSync } : cur.localSync
    }
    state.value.settings = nextSettings
    const myGen = ++settingsSaveGen
    // Send full merged nested objects when updated so main process doesn't get stale partial merges
    const payload: Partial<Settings> = {
      ...partial,
      ...(partial.walkman ? { walkman: { ...nextSettings.walkman } } : {}),
      ...(partial.dictation ? { dictation: { ...nextSettings.dictation } } : {}),
      ...(partial.ai ? { ai: { ...nextSettings.ai } } : {}),
      ...(partial.tts ? { tts: { ...nextSettings.tts } } : {}),
      ...(partial.keybindings ? { keybindings: { ...nextSettings.keybindings } } : {}),
      ...(partial.localSync ? { localSync: { ...nextSettings.localSync } } : {})
    }
    const updated = await window.api.saveSettings(payload)
    // Only commit returned state if no newer local update has happened in the meantime
    if (state.value && myGen === settingsSaveGen) {
      state.value.settings = updated
    }
    if (partial.fsrsQueueOrder && isLocalMode.value && queueScope.value === 'daily') {
      rebuildQueue(true)
    }
  }

  function updateWalkmanConfig(partial: Partial<WalkmanConfig>): void {
    if (!state.value) return
    const nextWalkman: WalkmanConfig = { ...state.value.settings.walkman, ...partial }
    void saveSettings({ walkman: nextWalkman })
    walkman.restartCurrentIfPlaying()
  }

  async function syncNow(): Promise<void> {
    if (syncing.value) return
    syncing.value = true
    try {
      const r = await window.api.syncPull()
      if (state.value) {
        if (r.plan?.ok && r.plan.plan) state.value.plan = r.plan.plan
        if (r.dashboard) state.value.dashboard = r.dashboard
        if (r.progress) state.value.progress = r.progress
      }
      if (r.plan?.ok) {
        rebuildQueue(true)
        showToast('同步成功，计划与进度已更新', 'success')
      } else {
        showToast(`同步失败：${r.plan?.error || '未登录或网络异常'}`, 'error')
      }
    } finally {
      syncing.value = false
    }
  }

  function clearDetailCache(): void {
    detailPromises.clear()
    for (const k of Object.keys(detailMap)) {
      delete detailMap[Number(k)]
    }
    for (const k of Object.keys(detailLoading)) {
      delete detailLoading[Number(k)]
    }
  }

  function applyStateSnapshot(next: AppState, preserveCurrent = false): void {
    const prevMode = state.value?.settings.dataSource
    const prevBookKey = `${state.value?.book.book}:${state.value?.book.bookId}`
    const nextBookKey = `${next.book.book}:${next.book.bookId}`
    if (prevMode !== next.settings.dataSource || prevBookKey !== nextBookKey) {
      clearDetailCache()
      extraDailyBonus.value = 0
    }
    state.value = next
    if (typeof next.collapsed === 'boolean') {
      collapsed.value = next.collapsed
    }
    rebuildQueue(preserveCurrent)
    if (next.capabilities.hasRemoteCatalog) {
      prefetchUpcoming(8)
    }
  }

  async function switchDataSource(mode: DataSourceMode): Promise<boolean> {
    if (walkman.isPlaying.value) walkman.stopAndExit()
    audio.stop()
    const res = await window.api.switchDataSource(mode)
    if (res.ok && res.state) {
      applyStateSnapshot(res.state, false)
      showToast(
        mode === 'local' ? '已切换至「纯本地离线词库」底座' : '已切换至「云端账号同步」底座',
        'success'
      )
      return true
    }
    showToast(`切换底座失败：${res.error || '请重试'}`, 'error')
    return false
  }

  async function switchLocalWordbook(bookId: number): Promise<boolean> {
    if (walkman.active.value) walkman.stopAndExit()
    audio.stop()
    const res = await window.api.localSwitchWordbook(bookId)
    if (res.ok && res.state) {
      applyStateSnapshot(res.state, false)
      showToast(`已切换本地词书：${res.state.book.name}（${res.state.words.length} 词）`, 'success')
      return true
    }
    showToast(`切换失败：${res.error || '请重试'}`, 'error')
    return false
  }

  async function deleteLocalWordbook(bookId: number): Promise<boolean> {
    if (walkman.active.value) walkman.stopAndExit()
    audio.stop()
    const res = await window.api.localDeleteWordbook(bookId)
    if (res.ok && res.state) {
      applyStateSnapshot(res.state, false)
      showToast('已删除该本地词书')
      return true
    }
    showToast(`删除失败：${res.error || '请重试'}`, 'error')
    return false
  }

  function applyImportedState(next: AppState): void {
    applyStateSnapshot(next, false)
  }

  async function refreshDashboard(): Promise<void> {
    if (!state.value) return
    if (state.value.capabilities.hasAccount && !state.value.session) return
    const r = await window.api.getDashboard()
    if (r.ok && r.data && state.value) {
      state.value.dashboard = r.data
    }
  }

  async function triggerSignIn(): Promise<SignInResult> {
    signingIn.value = true
    try {
      const res = await window.api.signIn()
      lastSignIn.value = res
      if (res.ok) {
        if (state.value?.dashboard) {
          if (res.continuousDays != null) {
            state.value.dashboard.sign_in.continuous_days = res.continuousDays
          }
          if (res.totalDays != null) {
            state.value.dashboard.sign_in.total_days = res.totalDays
          }
          if (res.calendar) {
            state.value.dashboard.calendar = res.calendar
          }
        }
        showToast(res.message || '签到成功', 'success')
      } else {
        showToast(res.message || '签到失败', 'error')
      }
      return res
    } finally {
      signingIn.value = false
    }
  }

  async function updateDailyGoal(count: number): Promise<boolean> {
    const res = await window.api.updateDailyLearn(count)
    if (res.ok && res.plan && state.value) {
      state.value.plan = res.plan
      rebuildQueue(false)
      showToast(`每日新学已调整为 ${res.plan.mainbook_daily_learn} 词`, 'success')
      return true
    }
    showToast(`调整失败：${res.error || '请稍后重试'}`, 'error')
    return false
  }

  async function reportFinishDaily(): Promise<void> {
    const res = await window.api.finishDailyPlan(learnedTodayCount.value)
    if (res.ok) {
      showToast('已上报完成今日学习计划 🎉', 'success')
      await refreshDashboard()
    } else {
      showToast(res.error || '上报失败', 'error')
    }
  }

  async function savePreferences(partial: Partial<StudyPreferences>): Promise<void> {
    if (!state.value) return
    const res = await window.api.savePreferences(partial)
    state.value.preferences = res.preferences
    if (res.synced) {
      showToast('学习偏好已同步至云端', 'success')
    } else if (res.ok) {
      showToast('学习偏好已保存本地')
    } else {
      showToast(`云端同步失败：${res.error || '已保存在本地'}`, 'warning')
    }
  }

  async function loadWordbooks(): Promise<void> {
    if (booksLoading.value) return
    booksLoading.value = true
    try {
      const res = await window.api.getWordbooks()
      if (res.ok) {
        remoteBooks.value = res.books
      } else {
        showToast(`获取词库目录失败：${res.error || ''}`, 'error')
      }
    } finally {
      booksLoading.value = false
    }
  }

  async function switchWordbook(book: RemoteWordBook): Promise<void> {
    if (switchingBookId.value !== null) return
    if (book.url === '*' && book.code !== 'V3_NEW_WORD') {
      showToast('该词书暂不支持切换', 'warning')
      return
    }
    switchingBookId.value = book.id
    if (walkman.active.value) walkman.stopAndExit()
    audio.stop()
    showToast(book.code === 'V3_NEW_WORD' ? '正在同步云端生词本…' : `正在下载词书「${book.name}」…`)
    try {
      const res = await window.api.switchWordbook({
        id: book.id,
        code: book.code,
        name: book.name,
        version: book.version || 1
      })
      if (res.ok && res.state) {
        applyStateSnapshot(res.state, false)
        showToast(`已切换词书：${book.name}（${res.state.words.length} 词）`, 'success')
      } else {
        showToast(`切换失败：${res.error || '请稍后重试'}`, 'error')
      }
    } finally {
      switchingBookId.value = null
    }
  }

  async function logout(): Promise<void> {
    if (walkman.active.value) walkman.stopAndExit()
    audio.stop()
    await window.api.logout()
    const fresh = await window.api.getState()
    applyStateSnapshot(fresh, false)
    showToast('已退出登录')
  }

  async function onLoginSuccess(session: NonNullable<AppState['session']>): Promise<void> {
    if (!state.value) return
    state.value.session = session
    const fresh = await window.api.getState()
    applyStateSnapshot(fresh, false)
    if (fresh.book?.name && fresh.words.length > 0) {
      closeDrawer()
      showToast(`已同步在学词书：${fresh.book.name}（${fresh.words.length} 词）`, 'success')
    } else {
      await syncNow()
    }
  }

  // Keep audio engine synced with latest custom TTS settings & active data source
  watch(
    () => state.value?.settings.tts,
    (tts) => {
      syncAudioTtsConfig(tts)
    },
    { immediate: true, deep: true }
  )
  watch(
    () => state.value?.settings.dataSource,
    (mode) => {
      syncAudioDataSource(mode)
    },
    { immediate: true }
  )

  // Keep main process informed when a drawer overlay is open so hover won't auto-collapse
  watch(activeDrawer, (drawer) => {
    window.api.settingsOpen(drawer !== 'none')
  })

  // Keep main process tray menu & duration tracking synced with global Walkman state
  watch(
    [() => walkman.active.value, () => walkman.isPlaying.value],
    ([isActive, playing]) => {
      window.api.walkmanState(isActive, playing)
    },
    { immediate: true }
  )

  // Load zpk detail lazily & build quiz / optional auto-pronounce when currentWord changes
  watch(
    () => currentWord.value?.id,
    async (id) => {
      if (!walkman.isPlaying.value) {
        audio.stop()
      }
      if (id == null) return
      prefetchUpcoming(6)
      const detail = await ensureDetail(id)
      // Rebuild quiz once detail loads if confuse distractors weren't loaded yet
      if (mode.value === 'quiz' && currentWord.value?.id === id) {
        if (
          !quiz.value ||
          quiz.value.forId !== id ||
          (detail?.confuse?.length && !quiz.value.hasConfuse)
        ) {
          quiz.value = buildQuizFor(currentWord.value)
        }
      }
      if (
        !collapsed.value &&
        activeDrawer.value === 'none' &&
        !walkman.isPlaying.value &&
        state.value?.settings.autoPronounce &&
        currentWord.value?.id === id
      ) {
        void audio.playWord(currentWord.value, state.value.settings.accent)
      }
    },
    { immediate: true }
  )

  watch(mode, (m) => {
    if (!walkman.isPlaying.value) {
      audio.stop()
    }
    if (m === 'quiz') ensureQuiz()
    if (m === 'spell' && currentWord.value && !collapsed.value && activeDrawer.value === 'none') {
      void audio.playWord(currentWord.value, state.value?.settings.accent || 'US')
    }
  })

  watch(tab, () => {
    if (!walkman.isPlaying.value) {
      audio.stop()
    }
  })

  // Keyboard shortcuts (layered Esc + capsule Walkman controls + learning card shortcuts)
  function handleKeydown(ev: KeyboardEvent): void {
    if (collapsed.value) {
      if (walkman.active.value) {
        if (ev.code === 'Space') {
          ev.preventDefault()
          walkman.togglePlay()
        } else if (ev.key === 'ArrowRight') {
          ev.preventDefault()
          walkman.step(1)
        } else if (ev.key === 'ArrowLeft') {
          ev.preventDefault()
          walkman.step(-1)
        }
      }
      return
    }

    if (ev.key === 'Escape') {
      ev.preventDefault()
      // 1. Give the topmost mounted component / sub-panel first chance to handle Esc
      for (let i = escHandlers.length - 1; i >= 0; i--) {
        if (escHandlers[i]()) return
      }
      // 2. Otherwise go back one drawer level (never auto-collapses the root LearningCard!)
      if (activeDrawer.value !== 'none') {
        goBackDrawer()
      }
      return
    }
    if (activeDrawer.value !== 'none') return
    const tag = (ev.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    if (ev.metaKey || ev.ctrlKey) return

    const w = currentWord.value
    if (!w) return

    // In Spell mode, yield keyboard keys (letters / Space / Tab / Enter / Backspace) to SpellPanel
    if (mode.value === 'spell') return

    const token = eventToKeyToken(ev)
    if (!token) return

    // In 4-choice quiz mode, digits 1-4 always select options 1-4
    if (mode.value === 'quiz' && !ev.altKey && ['1', '2', '3', '4'].includes(token)) {
      ev.preventDefault()
      void pickQuizOption(Number(token) - 1)
      return
    }

    const kb = normalizeKeybindings(state.value?.settings.keybindings)
    const action = matchActionForToken(token, kb)

    if (action === 'known' || action === 'familiar' || action === 'fuzzy' || action === 'unknown') {
      ev.preventDefault()
      void markWord(action)
      return
    }
    if (action === 'pronounce') {
      ev.preventDefault()
      if (token === 'Space' && mode.value === 'recall' && !revealed.value) {
        revealed.value = true
      } else {
        void audio.playWord(w, state.value?.settings.accent || 'US')
      }
      return
    }
    if (action === 'next') {
      ev.preventDefault()
      if (mode.value === 'recall' && !revealed.value) {
        revealed.value = true
      } else {
        nextWord(false)
      }
      return
    }
    if (action === 'prev') {
      ev.preventDefault()
      prevWord()
      return
    }
    if (action === 'fav') {
      ev.preventDefault()
      void toggleFav()
      return
    }
    if (action === 'toggleExamples') {
      ev.preventDefault()
      if (mode.value === 'recall' && !revealed.value) {
        revealed.value = true
      }
      tab.value = tab.value === 'ex' ? 'senses' : 'ex'
      return
    }
    if (action === 'openWalkman') {
      ev.preventDefault()
      openWalkman({})
      if (!walkman.isPlaying.value && walkman.playlist.value.length > 0) {
        walkman.startPlayback()
      }
      return
    }
    if (action === 'prevTab' || action === 'nextTab') {
      ev.preventDefault()
      if (mode.value === 'recall' && !revealed.value) {
        revealed.value = true
      }
      const tabs = availableDetailTabs.value
      const curIdx = Math.max(0, tabs.indexOf(tab.value))
      const delta = action === 'nextTab' ? 1 : -1
      tab.value = tabs[(curIdx + delta + tabs.length) % tabs.length]
      return
    }

    // Ergonomic fallbacks when ArrowRight / Enter / ArrowLeft aren't rebound to another action
    if (token === 'Enter' || token === 'ArrowRight') {
      ev.preventDefault()
      if (mode.value === 'recall' && !revealed.value) {
        revealed.value = true
      } else {
        nextWord(false)
      }
    } else if (token === 'ArrowLeft') {
      ev.preventDefault()
      prevWord()
    }
  }

  let offInit: (() => void) | null = null
  let offWordsUpdated: (() => void) | null = null
  let offCollapsed: (() => void) | null = null
  let offPause: (() => void) | null = null
  let offWalkmanCmd: (() => void) | null = null
  let offOpenSettings: (() => void) | null = null
  let offSelectSkin: (() => void) | null = null
  let offPatchSettings: (() => void) | null = null
  let offOpenAiLookup: (() => void) | null = null

  onMounted(async () => {
    offInit = window.api.onInit((st) => {
      applyStateSnapshot(st, true)
    })
    offWordsUpdated = window.api.onWordsUpdated((patches) => {
      applyWordPatches(patches)
    })
    offCollapsed = window.api.onCollapsed((v) => {
      const wasCollapsed = collapsed.value
      collapsed.value = v
      if (v) {
        activeDrawer.value = 'none'
        drawerStack.value = []
        if (state.value?.settings.passThrough) {
          void window.api.wantMouse(false)
        }
      } else if (walkman.active.value) {
        // Expanding from the Walkman floating capsule returns directly to Walkman without interrupting audio or reopening settings
        walkmanLaunch.value = { ...walkmanLaunch.value, openSettings: false }
        activeDrawer.value = 'walkman'
      } else if (wasCollapsed && state.value?.settings.autoPronounceOnExpand) {
        // Defer one tick so global shortcuts (e.g. Walkman / AI Lookup / Settings) that expand
        // the window and immediately switch drawers do not trigger a phantom card pronunciation.
        const targetId = currentWord.value?.id
        setTimeout(() => {
          if (
            !collapsed.value &&
            activeDrawer.value === 'none' &&
            !walkman.active.value &&
            !walkman.isPlaying.value &&
            state.value?.settings.autoPronounceOnExpand &&
            currentWord.value &&
            currentWord.value.id === targetId
          ) {
            void audio.playWord(currentWord.value, state.value.settings.accent)
          }
        }, 60)
      }
    })
    offPause = window.api.onPause((p) => {
      paused.value = p
    })
    offWalkmanCmd = window.api.onWalkmanCmd((cmd) => {
      if (cmd === 'open') {
        if (!walkman.active.value) {
          openWalkman({})
          if (!walkman.isPlaying.value && walkman.playlist.value.length > 0) {
            walkman.startPlayback()
          }
        } else if (activeDrawer.value !== 'walkman') {
          walkmanLaunch.value = { ...walkmanLaunch.value, openSettings: false }
          openDrawer('walkman', false)
        } else {
          walkman.togglePlay()
        }
        return
      }
      if (cmd === 'toggle') {
        if (!walkman.active.value) {
          walkman.configureSession({})
          if (walkman.playlist.value.length > 0) {
            walkman.startPlayback()
          }
        } else {
          walkman.togglePlay()
        }
      } else if (cmd === 'next') {
        walkman.step(1)
      } else if (cmd === 'prev') {
        walkman.step(-1)
      }
    })
    offOpenSettings = window.api.onOpenSettings(() => {
      openSettingsTab('account', false)
    })
    offOpenAiLookup = window.api.onOpenAiLookup((text) => {
      openAiLookup(text, 'lookup', false)
    })
    offSelectSkin = window.api.onSelectSkin((skin) => {
      if (state.value?.settings.skin !== skin) void saveSettings({ skin })
    })
    offPatchSettings = window.api.onPatchSettings((partial) => {
      if (partial && Object.keys(partial).length) void saveSettings(partial)
    })

    const initial = await window.api.getState()
    if (isUnmounted) return
    state.value = initial
    if (typeof state.value.collapsed === 'boolean') {
      collapsed.value = state.value.collapsed
    }
    rebuildQueue(false)

    window.addEventListener('keydown', handleKeydown)

    // Capsule word rotation interval (disabled whenever Walkman is active!)
    rotateTimer = setInterval(() => {
      if (
        !state.value ||
        !collapsed.value ||
        paused.value ||
        capsuleHovered.value ||
        activeDrawer.value !== 'none' ||
        walkman.active.value
      ) {
        return
      }
      const every = Math.max(2, Number(state.value.settings.interval) || 8) * 1000
      if (Date.now() - lastRotateAt < every) return
      lastRotateAt = Date.now()
      if (queue.value.length > 0) {
        idx.value = (idx.value + 1) % queue.value.length
        revealed.value = false
      }
    }, 1000)

    // Duration report every 5 minutes (cloud when logged in, local always)
    durationTimer = setInterval(() => {
      if (!state.value) return
      if (state.value.capabilities.hasAccount && !state.value.session) return
      const now = Date.now()
      if (now - sessionStart > 60000) {
        void window.api.reportDuration(sessionStart, now).catch(() => {})
        sessionStart = now
      }
    }, 300000)
  })

  onUnmounted(() => {
    isUnmounted = true
    offInit?.()
    offWordsUpdated?.()
    offCollapsed?.()
    offPause?.()
    offWalkmanCmd?.()
    offOpenSettings?.()
    offSelectSkin?.()
    offPatchSettings?.()
    offOpenAiLookup?.()
    window.removeEventListener('keydown', handleKeydown)
    if (rotateTimer) clearInterval(rotateTimer)
    if (durationTimer) clearInterval(durationTimer)
    if (toastTimer) clearTimeout(toastTimer)
    if (quizAdvanceTimer) clearTimeout(quizAdvanceTimer)
  })

  return {
    state,
    collapsed,
    paused,
    capsuleHovered,
    mode,
    tab,
    queueScope,
    activeDrawer,
    drawerStack,
    walkmanLaunch,
    dictationLaunch,
    wordbookLaunch,
    aiLookupLaunch,
    settingsInitialTab,
    queue,
    idx,
    revealed,
    quiz,
    dailyCompleted,
    currentWord,
    currentDetail,
    currentDetailLoading,
    totalWordsCount,
    totalLearnedCount,
    favCount,
    dailyGoal,
    dailyTarget,
    learnedTodayCount,
    dailyRemaining,
    dueReviewCount,
    currentFsrsPreview,
    fsrsStats,
    ensureDetail,
    addExtraDaily,
    toggleFavById,
    syncing,
    signingIn,
    lastSignIn,
    remoteBooks,
    booksLoading,
    switchingBookId,
    toast,
    audio,
    walkman,
    registerEscHandler,
    isFav,
    showToast,
    setMode,
    setQueueScope,
    openDrawer,
    openWalkman,
    minimizeWalkmanToCapsule,
    exitWalkman,
    updateWalkmanConfig,
    openDictation,
    openWordbook,
    openOverview,
    openSettingsTab,
    openAiStory,
    openAiLookup,
    goBackDrawer,
    closeDrawer,
    nextWord,
    prevWord,
    markWord,
    pickQuizOption,
    toggleFav,
    previewSettings,
    saveSettings,
    syncNow,
    refreshDashboard,
    triggerSignIn,
    updateDailyGoal,
    reportFinishDaily,
    savePreferences,
    loadWordbooks,
    switchWordbook,
    switchDataSource,
    switchLocalWordbook,
    deleteLocalWordbook,
    applyImportedState,
    logout,
    onLoginSuccess
  }
}
