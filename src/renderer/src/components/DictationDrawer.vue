<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { isRecordDueForReview } from '@shared/fsrs'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Headphones,
  ListMusic,
  Pause,
  PenTool,
  Play,
  RotateCcw,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
  Star,
  Volume2,
  X
} from '@lucide/vue'
import type {
  AccentType,
  ChapterItem,
  DictationConfig,
  DictationMode,
  ProgressState,
  WordItem
} from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Card } from '@renderer/components/ui/card'
import { Switch } from '@renderer/components/ui/switch'
import { useAudio } from '@renderer/composables/useAudio'
import { useWindowDrag } from '@renderer/composables/useWindowDrag'
import { splitSyllables } from '@renderer/utils/syllables'
import VinylDisc from './VinylDisc.vue'
import LessonSelector from './LessonSelector.vue'

export type DictationInitialStep = 'source' | 'units' | 'setup'

const props = withDefaults(
  defineProps<{
    words: WordItem[]
    chapters: ChapterItem[]
    progress: ProgressState
    accent: AccentType
    config: DictationConfig
    initialStep?: DictationInitialStep
    customWordIds?: number[]
    externalWords?: WordItem[]
    customTitle?: string
    showBack?: boolean
    registerEscHandler: (fn: () => boolean) => () => void
  }>(),
  {
    initialStep: 'source',
    customWordIds: undefined,
    externalWords: undefined,
    customTitle: undefined,
    showBack: false
  }
)

const emit = defineEmits<{
  close: []
  back: []
  updateConfig: [partial: Partial<DictationConfig>]
  toggleFav: [id: number]
}>()

const audio = useAudio()
const { onHeaderMouseDown } = useWindowDrag()

const todayStartTs = (): number => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

const wordById = computed(() => {
  const m = new Map<number, WordItem>()
  for (const w of props.words) m.set(w.id, w)
  for (const w of props.externalWords || []) m.set(w.id, w)
  return m
})

const learnedList = computed(() => {
  const learned = props.progress.learned || {}
  return props.words
    .filter((w) => !!learned[String(w.id)])
    .sort((a, b) => (learned[String(b.id)]?.at || 0) - (learned[String(a.id)]?.at || 0))
})

const todayList = computed(() => {
  const learned = props.progress.learned || {}
  const ts = todayStartTs()
  return learnedList.value.filter((w) => (learned[String(w.id)]?.at || 0) >= ts)
})

const reviewList = computed(() => {
  const learned = props.progress.learned || {}
  return learnedList.value.filter((w) => isRecordDueForReview(learned[String(w.id)]))
})

type Step = 'source' | 'units' | 'setup' | 'playing'

const initialExternalIds = computed(() =>
  props.externalWords?.length ? props.externalWords.map((w) => w.id) : props.customWordIds || []
)

const step = ref<Step>(initialExternalIds.value.length ? 'setup' : props.initialStep)
const prevStepBeforeSetup = ref<'source' | 'units' | 'external'>(
  initialExternalIds.value.length ? 'external' : props.initialStep === 'units' ? 'units' : 'source'
)

const selectedIds = ref<number[]>(
  initialExternalIds.value.length ? [...initialExternalIds.value] : []
)
const sessionTitle = ref<string>(props.customTitle || '听写')
const shuffledIds = ref<number[]>([])
const index = ref(0)
const isPlaying = ref(false)
const revealed = ref(false)
const finished = ref(false)
const currentRound = ref(0)
const activeSubPanel = ref<'none' | 'settings' | 'playlist'>('none')
const exitConfirmOpen = ref(false)
const exitAction = ref<'back' | 'close'>('back')
let runToken = 0

const playlist = computed<WordItem[]>(() =>
  shuffledIds.value.map((id) => wordById.value.get(id)).filter((w): w is WordItem => !!w)
)

const activeWord = computed<WordItem | null>(() => playlist.value[index.value] || null)

const isFav = computed(() =>
  activeWord.value ? !!props.progress.favs?.[String(activeWord.value.id)] : false
)

const syllableText = computed(() => {
  const w = activeWord.value?.w || ''
  const s = splitSyllables(w)
  return s !== w ? s : ''
})

// Pass verbatim senses[0].i to hit official pre-generated 96kbps studio TTS cache
const meaningForTts = computed(() => {
  const senses = activeWord.value?.senses || []
  return senses.find((s) => s.i?.trim())?.i.trim() || ''
})

const playUnitLabel = computed(() => (props.config.mode === 'pronunciation' ? '单词' : '释义'))

const vinylSubtitle = computed(() => {
  if (finished.value) return '本轮听写已完成'
  const modeTxt = props.config.mode === 'pronunciation' ? '听发音写单词' : '听释义写单词'
  if (!isPlaying.value) return `${modeTxt} · 已暂停`
  return `${modeTxt} · 第 ${Math.max(currentRound.value, 1)}/${props.config.playCount} 遍`
})

function shuffleIds(ids: number[]): number[] {
  const arr = [...ids]
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function stopPlayback(): void {
  runToken += 1
  isPlaying.value = false
  audio.stop()
}

function waitInterruptible(ms: number, myToken: number): Promise<boolean> {
  return new Promise((resolve) => {
    const started = Date.now()
    const tick = (): void => {
      if (myToken !== runToken || !isPlaying.value) {
        resolve(false)
        return
      }
      const left = ms - (Date.now() - started)
      if (left <= 0) {
        resolve(true)
        return
      }
      setTimeout(tick, Math.min(140, left))
    }
    tick()
  })
}

async function runDictationLoop(myToken: number): Promise<void> {
  try {
    while (myToken === runToken && isPlaying.value) {
      const w = activeWord.value
      if (!w) {
        stopPlayback()
        return
      }

      const totalRepeats = props.config.playCount
      const gapMs = props.config.intervalSec * 1000

      for (let round = 1; round <= totalRepeats; round++) {
        if (myToken !== runToken || !isPlaying.value) return
        currentRound.value = round

        if (props.config.mode === 'pronunciation') {
          const ok = await audio.playWordEnded(w, props.accent, 1, `dict-w:${w.id}:${round}`)
          if (!ok || myToken !== runToken || !isPlaying.value) return
        } else {
          const zh = meaningForTts.value || w.senses?.[0]?.i || w.w
          const ok = await audio.speakChineseEnded(zh, `dict-m:${w.id}:${round}`, w.w, 1)
          if (!ok || myToken !== runToken || !isPlaying.value) return
        }

        if (!(await waitInterruptible(gapMs, myToken))) return
      }

      if (props.config.autoNext) {
        if (index.value < playlist.value.length - 1) {
          index.value += 1
          revealed.value = false
          currentRound.value = 0
        } else {
          finished.value = true
          stopPlayback()
          return
        }
      } else {
        stopPlayback()
        return
      }
    }
  } finally {
    if (myToken === runToken && isPlaying.value) {
      isPlaying.value = false
    }
  }
}

function startSession(): void {
  if (!selectedIds.value.length) return
  stopPlayback()
  shuffledIds.value = shuffleIds(selectedIds.value)
  index.value = 0
  revealed.value = false
  finished.value = false
  currentRound.value = 0
  activeSubPanel.value = 'none'
  step.value = 'playing'
  runToken += 1
  isPlaying.value = true
  void runDictationLoop(runToken)
}

function togglePlay(): void {
  if (finished.value) {
    startSession()
    return
  }
  if (isPlaying.value) {
    stopPlayback()
    return
  }
  if (!playlist.value.length) return
  audio.stop()
  runToken += 1
  isPlaying.value = true
  void runDictationLoop(runToken)
}

function stepWord(delta: number): void {
  if (!playlist.value.length) return
  const wasPlaying = isPlaying.value
  stopPlayback()
  finished.value = false
  currentRound.value = 0
  revealed.value = false
  index.value = (index.value + delta + playlist.value.length) % playlist.value.length
  if (wasPlaying) {
    runToken += 1
    isPlaying.value = true
    void runDictationLoop(runToken)
  }
}

function jumpTo(i: number): void {
  const wasPlaying = isPlaying.value
  stopPlayback()
  finished.value = false
  currentRound.value = 0
  revealed.value = false
  index.value = i
  activeSubPanel.value = 'none'
  if (wasPlaying) {
    runToken += 1
    isPlaying.value = true
    void runDictationLoop(runToken)
  }
}

function pickSource(kind: 'today' | 'review' | 'learned'): void {
  const list =
    kind === 'today' ? todayList.value : kind === 'review' ? reviewList.value : learnedList.value
  if (!list.length) return
  selectedIds.value = list.map((w) => w.id)
  sessionTitle.value =
    kind === 'today'
      ? '随堂测 · 今日已学'
      : kind === 'review'
        ? '随堂测 · 今日复习'
        : '听写 · 全部已学'
  prevStepBeforeSetup.value = 'source'
  step.value = 'setup'
}

function openUnitsFromSource(): void {
  step.value = 'units'
}

function onUnitsConfirmed(wordIds: number[], chapterIds: number[]): void {
  selectedIds.value = wordIds
  if (chapterIds.length === 1) {
    const ch = props.chapters.find((c) => c.id === chapterIds[0])
    sessionTitle.value = ch ? `单元测 · ${ch.name}` : '单元测'
  } else {
    sessionTitle.value = `单元测 · ${chapterIds.length} 个单元`
  }
  prevStepBeforeSetup.value = 'units'
  step.value = 'setup'
}

function setMode(m: DictationMode): void {
  emit('updateConfig', { mode: m })
}

function toggleSubPanel(panel: 'settings' | 'playlist'): void {
  activeSubPanel.value = activeSubPanel.value === panel ? 'none' : panel
}

function closeSubPanel(): void {
  activeSubPanel.value = 'none'
}

function leaveDirectly(action: 'back' | 'close'): void {
  stopPlayback()
  exitConfirmOpen.value = false
  if (action === 'back' && props.showBack) {
    emit('back')
  } else {
    emit('close')
  }
}

function requestLeave(action: 'back' | 'close'): void {
  if (step.value === 'playing' && !finished.value) {
    stopPlayback()
    exitAction.value = action
    exitConfirmOpen.value = true
    return
  }
  if (action === 'back' && step.value === 'setup' && prevStepBeforeSetup.value !== 'external') {
    step.value = prevStepBeforeSetup.value
    return
  }
  leaveDirectly(action)
}

function confirmExit(): void {
  leaveDirectly(exitAction.value)
}

function cancelExit(): void {
  exitConfirmOpen.value = false
}

function handleDictationKeydown(ev: KeyboardEvent): void {
  if (step.value !== 'playing' || exitConfirmOpen.value) return
  const tag = (ev.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return

  if (ev.code === 'Space') {
    ev.preventDefault()
    togglePlay()
  } else if (ev.key === 'ArrowRight') {
    ev.preventDefault()
    stepWord(1)
  } else if (ev.key === 'ArrowLeft') {
    ev.preventDefault()
    stepWord(-1)
  } else if (ev.key.toLowerCase() === 'v') {
    ev.preventDefault()
    revealed.value = !revealed.value
  }
}

let unregisterEsc: (() => void) | null = null

onMounted(() => {
  unregisterEsc = props.registerEscHandler(() => {
    if (exitConfirmOpen.value) {
      exitConfirmOpen.value = false
      return true
    }
    if (activeSubPanel.value !== 'none') {
      activeSubPanel.value = 'none'
      return true
    }
    if (step.value === 'playing' && !finished.value) {
      requestLeave('back')
      return true
    }
    if (step.value === 'setup' && prevStepBeforeSetup.value !== 'external') {
      step.value = prevStepBeforeSetup.value
      return true
    }
    return false
  })
  window.addEventListener('keydown', handleDictationKeydown)
})

onUnmounted(() => {
  unregisterEsc?.()
  window.removeEventListener('keydown', handleDictationKeydown)
  stopPlayback()
})
</script>

<template>
  <div class="lexis-drawer-surface fixed inset-0 z-30 flex flex-col overflow-hidden rounded-[22px]">
    <!-- STEP 1: 随堂测来源选择 (§3.2) -->
    <template v-if="step === 'source'">
      <div
        class="lexis-topbar flex items-center justify-between border-b border-line px-3.5 py-3 cursor-grab active:cursor-grabbing"
        @mousedown="onHeaderMouseDown"
      >
        <div class="flex items-center gap-1.5">
          <Button variant="ghost" size="icon-sm" title="返回" @click="requestLeave('back')">
            <ChevronLeft class="h-4 w-4" />
          </Button>
          <PenTool class="h-4 w-4 text-primary" />
          <h2 class="text-sm font-semibold tracking-tight">听写 · 随堂测</h2>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          data-act="close-dictation"
          @click="requestLeave('close')"
        >
          <X class="h-4 w-4" />
        </Button>
      </div>

      <div class="lexis-scroll flex-1 space-y-3 overflow-y-auto p-4">
        <p class="text-xs text-muted-foreground">
          选择本轮听写词表范围，听写过程将随机打乱顺序，且不计入服务端成绩。
        </p>

        <Card class="divide-y divide-line-soft overflow-hidden">
          <button
            type="button"
            class="flex w-full items-center justify-between px-4 py-3.5 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 hover:bg-item-hover"
            :disabled="todayList.length === 0"
            data-act="dictation-src-today"
            @click="pickSource('today')"
          >
            <div>
              <div class="text-sm font-medium text-foreground">今日已学</div>
              <div class="mt-0.5 text-[11px] text-muted-foreground">
                {{ todayList.length ? '巩固今天刚学过的单词' : '今天还没有新学记录' }}
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <Badge variant="secondary" class="font-mono">{{ todayList.length }} 词</Badge>
              <ChevronRight class="h-4 w-4 text-muted-foreground" />
            </div>
          </button>

          <button
            type="button"
            class="flex w-full items-center justify-between px-4 py-3.5 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 hover:bg-item-hover"
            :disabled="reviewList.length === 0"
            data-act="dictation-src-review"
            @click="pickSource('review')"
          >
            <div>
              <div class="text-sm font-medium text-foreground">今日复习</div>
              <div class="mt-0.5 text-[11px] text-muted-foreground">
                {{ reviewList.length ? '抽测今日待复习词表' : '今日暂无待复习任务' }}
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <Badge variant="secondary" class="font-mono">{{ reviewList.length }} 词</Badge>
              <ChevronRight class="h-4 w-4 text-muted-foreground" />
            </div>
          </button>

          <button
            type="button"
            class="flex w-full items-center justify-between px-4 py-3.5 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 hover:bg-item-hover"
            :disabled="learnedList.length === 0"
            data-act="dictation-src-learned"
            @click="pickSource('learned')"
          >
            <div>
              <div class="text-sm font-medium text-foreground">全部已学</div>
              <div class="mt-0.5 text-[11px] text-muted-foreground">从当前词书所有已学词中抽测</div>
            </div>
            <div class="flex items-center gap-1.5">
              <Badge variant="secondary" class="font-mono">{{ learnedList.length }} 词</Badge>
              <ChevronRight class="h-4 w-4 text-muted-foreground" />
            </div>
          </button>
        </Card>

        <button
          type="button"
          class="flex w-full items-center justify-between rounded-xl border border-primary/25 bg-primary/[0.08] px-4 py-3 text-left transition-colors hover:border-primary/45 cursor-pointer"
          data-act="dictation-open-units"
          @click="openUnitsFromSource"
        >
          <div class="flex items-center gap-2.5">
            <BookOpen class="h-4 w-4 text-primary" />
            <div>
              <div class="text-xs font-semibold text-foreground">按单元筛选（单元测）</div>
              <div class="text-[11px] text-muted-foreground">
                共 {{ chapters.length }} 个 Lesson，支持多选并自动去重
              </div>
            </div>
          </div>
          <ChevronRight class="h-4 w-4 text-primary" />
        </button>
      </div>
    </template>

    <!-- STEP 2: 单元测（按单元筛选, §3.3） -->
    <LessonSelector
      v-else-if="step === 'units'"
      :chapters="chapters"
      :words="words"
      title="听写 · 按单元筛选"
      confirm-text="确定"
      @cancel="requestLeave('back')"
      @close="requestLeave('close')"
      @confirm="onUnitsConfirmed"
    />

    <!-- STEP 3: 听写设置 (§3.4) -->
    <template v-else-if="step === 'setup'">
      <div
        class="lexis-topbar flex items-center justify-between border-b border-line px-3.5 py-3 cursor-grab active:cursor-grabbing"
        @mousedown="onHeaderMouseDown"
      >
        <div class="flex min-w-0 items-center gap-1.5">
          <Button variant="ghost" size="icon-sm" title="返回" @click="requestLeave('back')">
            <ChevronLeft class="h-4 w-4" />
          </Button>
          <PenTool class="h-4 w-4 text-primary shrink-0" />
          <h2 class="truncate text-sm font-semibold tracking-tight">{{ sessionTitle }}</h2>
          <Badge variant="secondary" class="font-mono text-[10.5px] shrink-0">
            {{ selectedIds.length }} 词
          </Badge>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          data-act="close-dictation"
          @click="requestLeave('close')"
        >
          <X class="h-4 w-4" />
        </Button>
      </div>

      <div class="lexis-scroll flex-1 space-y-3.5 overflow-y-auto p-4">
        <!-- Mode toggle -->
        <div>
          <div class="mb-2 text-xs font-medium text-muted-foreground">听写模式</div>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              class="rounded-xl border p-3 text-left transition-colors cursor-pointer"
              :class="
                config.mode === 'pronunciation'
                  ? 'border-primary/60 bg-primary/15 text-foreground'
                  : 'border-contrast/10 bg-contrast/[0.03] text-muted-foreground hover:border-contrast/20'
              "
              data-act="dictation-mode-pron"
              @click="setMode('pronunciation')"
            >
              <div class="flex items-center gap-1.5 text-xs font-semibold">
                <Headphones class="h-3.5 w-3.5 text-primary" />
                听发音
              </div>
              <div class="mt-1 text-[11px] opacity-80">写单词 / 释义</div>
            </button>

            <button
              type="button"
              class="rounded-xl border p-3 text-left transition-colors cursor-pointer"
              :class="
                config.mode === 'meaning'
                  ? 'border-primary/60 bg-primary/15 text-foreground'
                  : 'border-contrast/10 bg-contrast/[0.03] text-muted-foreground hover:border-contrast/20'
              "
              data-act="dictation-mode-meaning"
              @click="setMode('meaning')"
            >
              <div class="flex items-center gap-1.5 text-xs font-semibold">
                <Volume2 class="h-3.5 w-3.5 text-primary" />
                听释义
              </div>
              <div class="mt-1 text-[11px] opacity-80">听中文写单词（官方 TTS）</div>
            </button>
          </div>
        </div>

        <!-- Repeat & Interval & Auto-next -->
        <Card class="divide-y divide-line-soft">
          <div class="flex items-center justify-between px-3.5 py-3 text-xs">
            <span>{{ playUnitLabel }}播放次数</span>
            <div class="flex gap-1.5">
              <Button
                v-for="n in [1, 2, 3] as const"
                :key="n"
                :variant="config.playCount === n ? 'default' : 'outline'"
                size="xs"
                class="min-w-[34px]"
                @click="emit('updateConfig', { playCount: n })"
              >
                {{ n }} 次
              </Button>
            </div>
          </div>

          <div class="flex items-center justify-between px-3.5 py-3 text-xs">
            <span>{{ playUnitLabel }}播放间隔</span>
            <div class="flex gap-1">
              <Button
                v-for="sec in [2, 4, 6, 8] as const"
                :key="sec"
                :variant="config.intervalSec === sec ? 'default' : 'outline'"
                size="xs"
                class="min-w-[34px]"
                @click="emit('updateConfig', { intervalSec: sec })"
              >
                {{ sec }}秒
              </Button>
            </div>
          </div>

          <div class="flex items-center justify-between px-3.5 py-3 text-xs">
            <div>
              <div>自动播放下一词</div>
              <div class="text-[10.5px] text-muted-foreground">当前词播完设定次数后自动切换</div>
            </div>
            <Switch
              :model-value="config.autoNext"
              @update:model-value="(v) => emit('updateConfig', { autoNext: !!v })"
            />
          </div>
        </Card>

        <div class="pt-1 text-center">
          <Button
            variant="default"
            size="lg"
            class="h-10 w-full gap-1.5 font-semibold"
            :disabled="selectedIds.length === 0"
            data-act="dictation-start"
            @click="startSession"
          >
            <Shuffle class="h-4 w-4" />
            准备好纸笔，开始听写
          </Button>
          <p class="mt-2 text-[11px] text-muted-foreground">
            单词将会随机播放 · 本地练习不上传成绩
          </p>
        </div>
      </div>
    </template>

    <!-- STEP 4: 听写页 (§3.5) -->
    <template v-else>
      <!-- Header -->
      <div
        class="lexis-topbar flex items-center justify-between border-b border-line px-3.5 py-3 cursor-grab active:cursor-grabbing"
        @mousedown="onHeaderMouseDown"
      >
        <div class="flex min-w-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon-sm"
            data-act="dictation-back"
            title="返回"
            @click="requestLeave('back')"
          >
            <ChevronLeft class="h-4 w-4" />
          </Button>
          <Badge variant="secondary" class="font-mono tabular-nums shrink-0">
            {{ index + 1 }}/{{ playlist.length }}
          </Badge>
          <h2 class="truncate text-sm font-semibold tracking-tight">听写</h2>
        </div>

        <div class="flex items-center gap-0.5 shrink-0">
          <Button
            v-if="activeWord"
            variant="ghost"
            size="icon-sm"
            :class="isFav ? 'text-primary' : ''"
            title="收藏单词"
            @click="emit('toggleFav', activeWord.id)"
          >
            <Star class="h-3.5 w-3.5" :class="isFav ? 'fill-primary' : ''" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            :class="activeSubPanel === 'settings' ? 'text-primary' : ''"
            title="听写设置"
            data-act="dictation-open-settings"
            @click="toggleSubPanel('settings')"
          >
            <Settings2 class="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            data-act="close-dictation"
            @click="requestLeave('close')"
          >
            <X class="h-4 w-4" />
          </Button>
        </div>
      </div>

      <!-- Stage -->
      <div class="relative min-h-0 flex-1 overflow-hidden">
        <div class="lexis-scroll flex h-full flex-col justify-center px-4 py-4">
          <!-- Finished state -->
          <div v-if="finished" class="flex flex-col items-center gap-3 text-center">
            <div
              class="flex h-14 w-14 items-center justify-center rounded-full border border-emerald-500/35 bg-emerald-500/15"
            >
              <CheckCircle2 class="h-7 w-7 text-emerald-400" />
            </div>
            <div>
              <div class="text-base font-semibold text-foreground">本轮听写已完成</div>
              <div class="mt-1 text-xs text-muted-foreground">
                共听写 {{ playlist.length }} 词，可打开词表核对答案
              </div>
            </div>
            <div class="mt-2 flex items-center gap-2">
              <Button variant="outline" size="sm" @click="toggleSubPanel('playlist')">
                <ListMusic class="mr-1 h-3.5 w-3.5" />
                核对答案
              </Button>
              <Button variant="default" size="sm" @click="startSession">
                <RotateCcw class="mr-1 h-3.5 w-3.5" />
                打乱重测
              </Button>
            </div>
          </div>

          <!-- Revealed answer card (👁 clicked) -->
          <div v-else-if="revealed && activeWord" class="space-y-3">
            <div class="flex items-center justify-between">
              <Badge variant="outline" class="text-[10.5px] text-primary border-primary/40">
                已显示答案 · 再次点击眼睛隐藏
              </Badge>
              <span class="font-mono text-[11px] text-muted-foreground">
                第 {{ Math.max(currentRound, 1) }}/{{ config.playCount }} 遍
              </span>
            </div>

            <Card class="px-4 py-4">
              <div class="flex flex-wrap items-baseline gap-2">
                <span class="text-[28px] font-bold tracking-tight text-primary">
                  {{ activeWord.w }}
                </span>
                <span v-if="syllableText" class="text-xs text-muted-foreground/75">
                  {{ syllableText }}
                </span>
              </div>

              <div class="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-md border border-primary/25 bg-primary/10 px-2 py-0.5 text-[11px] text-primary cursor-pointer"
                  @click="audio.playWord(activeWord, accent)"
                >
                  <span>{{ accent === 'UK' ? '英' : '美' }}</span>
                  <span class="font-mono">
                    /{{
                      accent === 'UK'
                        ? activeWord.uk || activeWord.us
                        : activeWord.us || activeWord.uk
                    }}/
                  </span>
                  <Volume2 class="h-3 w-3" />
                </button>
              </div>

              <div class="mt-3 space-y-1.5 border-t border-line-soft pt-3">
                <div
                  v-for="(s, idx) in (activeWord.senses || []).slice(0, 4)"
                  :key="idx"
                  class="flex items-baseline gap-2 text-[13px] leading-relaxed"
                >
                  <span v-if="s.p" class="font-serif text-[11px] italic text-primary shrink-0">
                    {{ s.p }}
                  </span>
                  <span class="text-foreground/92">{{ s.i }}</span>
                </div>
              </div>
            </Card>
          </div>

          <!-- Default vinyl disc stage -->
          <VinylDisc
            v-else
            :playing="isPlaying"
            :total-dots="config.playCount"
            :filled-dots="currentRound"
            :subtitle="vinylSubtitle"
          />
        </div>

        <!-- Backdrop for Inline Settings / Playlist Sheet -->
        <div
          v-if="activeSubPanel !== 'none'"
          class="absolute inset-0 z-20 flex flex-col justify-end bg-scrim backdrop-blur-[1px]"
          @click.self="closeSubPanel"
        >
          <!-- Inline Settings Sheet -->
          <div
            v-if="activeSubPanel === 'settings'"
            class="rounded-t-2xl border-t border-contrast/15 bg-sheet p-4 shadow-2xl space-y-3"
          >
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold">听写播放设置</span>
              <Button variant="ghost" size="icon-sm" @click="closeSubPanel">
                <X class="h-3.5 w-3.5" />
              </Button>
            </div>

            <div class="grid grid-cols-2 gap-1.5">
              <Button
                :variant="config.mode === 'pronunciation' ? 'default' : 'outline'"
                size="xs"
                @click="setMode('pronunciation')"
              >
                听发音（写单词/释义）
              </Button>
              <Button
                :variant="config.mode === 'meaning' ? 'default' : 'outline'"
                size="xs"
                @click="setMode('meaning')"
              >
                听释义（写单词）
              </Button>
            </div>

            <div class="flex items-center justify-between text-xs">
              <span>{{ playUnitLabel }}播放次数</span>
              <div class="flex gap-1">
                <Button
                  v-for="n in [1, 2, 3] as const"
                  :key="n"
                  :variant="config.playCount === n ? 'default' : 'outline'"
                  size="xs"
                  @click="emit('updateConfig', { playCount: n })"
                >
                  {{ n }}
                </Button>
              </div>
            </div>

            <div class="flex items-center justify-between text-xs">
              <span>{{ playUnitLabel }}播放间隔</span>
              <div class="flex gap-1">
                <Button
                  v-for="sec in [2, 4, 6, 8] as const"
                  :key="sec"
                  :variant="config.intervalSec === sec ? 'default' : 'outline'"
                  size="xs"
                  @click="emit('updateConfig', { intervalSec: sec })"
                >
                  {{ sec }}s
                </Button>
              </div>
            </div>

            <div class="flex items-center justify-between text-xs">
              <span>自动播放下一词</span>
              <Switch
                :model-value="config.autoNext"
                @update:model-value="(v) => emit('updateConfig', { autoNext: !!v })"
              />
            </div>

            <Button variant="default" size="sm" class="w-full" @click="closeSubPanel">完成</Button>
          </div>

          <!-- Inline Shuffled Playlist / Answer Check Sheet -->
          <div
            v-else-if="activeSubPanel === 'playlist'"
            class="flex max-h-[75%] flex-col rounded-t-2xl border-t border-contrast/15 bg-sheet shadow-2xl"
          >
            <div class="flex items-center justify-between border-b border-line px-4 py-2.5">
              <span class="text-xs font-semibold">本轮随机词表（{{ playlist.length }} 词）</span>
              <Button variant="ghost" size="icon-sm" @click="closeSubPanel">
                <X class="h-3.5 w-3.5" />
              </Button>
            </div>
            <div
              class="lexis-scroll flex-1 divide-y divide-contrast/[0.05] overflow-y-auto px-3 py-1"
            >
              <button
                v-for="(w, i) in playlist"
                :key="w.id"
                type="button"
                class="flex w-full items-center justify-between gap-2 py-2 text-left text-xs hover:text-primary cursor-pointer"
                :class="i === index ? 'text-primary font-semibold' : 'text-foreground/90'"
                @click="jumpTo(i)"
              >
                <div class="flex min-w-0 items-center gap-2">
                  <Play v-if="i === index" class="h-3 w-3 fill-primary text-primary shrink-0" />
                  <span v-else class="w-4 font-mono text-[10px] text-muted-foreground">{{
                    i + 1
                  }}</span>
                  <span class="truncate">{{ w.w }}</span>
                </div>
                <span class="max-w-[180px] truncate text-[11px] text-muted-foreground">
                  {{ w.senses?.[0]?.i || '' }}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Bottom Official Transport Bar (§3.5): 列表 / 上一词 / 暂停·播放 / 下一词 / 👁 -->
      <div class="flex items-center justify-between border-t border-line bg-well px-4 py-2.5">
        <Button
          variant="ghost"
          size="icon"
          :class="activeSubPanel === 'playlist' ? 'text-primary' : ''"
          title="查看本轮词表 / 核对答案"
          @click="toggleSubPanel('playlist')"
        >
          <ListMusic class="h-4 w-4" />
        </Button>

        <div class="flex items-center gap-3">
          <Button variant="ghost" size="icon" title="上一词" @click="stepWord(-1)">
            <SkipBack class="h-4 w-4" />
          </Button>
          <Button
            variant="default"
            size="lg"
            data-act="dictation-play"
            class="h-10 w-10 rounded-full p-0 shadow-md"
            :title="isPlaying ? '暂停' : '播放'"
            @click="togglePlay"
          >
            <Pause v-if="isPlaying" class="h-4 w-4 fill-current" />
            <Play v-else class="h-4 w-4 translate-x-0.5 fill-current" />
          </Button>
          <Button variant="ghost" size="icon" title="下一词" @click="stepWord(1)">
            <SkipForward class="h-4 w-4" />
          </Button>
        </div>

        <Button
          variant="ghost"
          size="icon"
          data-act="dictation-reveal"
          :class="revealed ? 'text-primary' : ''"
          :title="revealed ? '隐藏答案' : '显示单词 + 音标 + 释义'"
          @click="revealed = !revealed"
        >
          <Eye v-if="revealed" class="h-4 w-4" />
          <EyeOff v-else class="h-4 w-4" />
        </Button>
      </div>

      <!-- Exit Confirmation Dialog (§3.5) -->
      <div
        v-if="exitConfirmOpen"
        class="absolute inset-0 z-40 flex items-center justify-center bg-scrim dark:bg-black/65 px-6 backdrop-blur-xs"
      >
        <div
          class="lexis-dialog w-full max-w-[300px] rounded-2xl border border-contrast/15 bg-popover dark:bg-[#181b25] p-5 text-center shadow-2xl"
        >
          <div
            class="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-primary/15 text-primary"
          >
            <AlertTriangle class="h-5 w-5" />
          </div>
          <h3 class="text-sm font-semibold text-foreground">确认离开吗？</h3>
          <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            下次进入听写时，单词将再次被打乱顺序
          </p>
          <div class="mt-4 grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              size="sm"
              data-act="dictation-confirm-exit"
              @click="confirmExit"
            >
              确认离开
            </Button>
            <Button
              variant="default"
              size="sm"
              data-act="dictation-cancel-exit"
              @click="cancelExit"
            >
              我再想想
            </Button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
