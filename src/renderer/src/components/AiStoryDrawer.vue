<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { isRecordDueForReview } from '@shared/fsrs'
import { ChevronLeft, Eye, EyeOff, History, Play, Sparkles, Square, Trash2, X } from '@lucide/vue'
import type {
  AccentType,
  AiStory,
  AiStoryLevel,
  AiStoryStyle,
  DictLookupResult,
  ProgressState,
  WordItem
} from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Card } from '@renderer/components/ui/card'
import { useWindowDrag } from '@renderer/composables/useWindowDrag'
import { useAiStream } from '@renderer/composables/useAiStream'
import { useAudio } from '@renderer/composables/useAudio'
import AiMarkdownView from './AiMarkdownView.vue'
import WordLookupPopover from './WordLookupPopover.vue'

const props = defineProps<{
  words: WordItem[]
  progress: ProgressState
  accent: AccentType
  showBack?: boolean
  registerEscHandler?: (fn: () => boolean) => () => void
}>()

const emit = defineEmits<{
  back: []
  close: []
  openAiSettings: []
}>()

const { onHeaderMouseDown } = useWindowDrag()
const stream = useAiStream('story')
const audio = useAudio()

type WordSource = 'today' | 'review' | 'weak' | 'favs' | 'preview'
const source = ref<WordSource>('today')
const style = ref<AiStoryStyle>('story')
const level = ref<AiStoryLevel>('medium')
const showZh = ref(true)
const showHistory = ref(false)
const stories = ref<AiStory[]>([])
const activeStory = ref<AiStory | null>(null)
const playRate = ref<0.75 | 1 | 1.25>(1)
const readingStory = ref(false)
const readStatusMsg = ref('')
let readGen = 0

const lookedUp = ref<DictLookupResult | null>(null)
const lookupLoading = ref(false)
const selectedToken = ref<string | null>(null)

const STYLE_OPTIONS: Array<{ value: AiStoryStyle; label: string }> = [
  { value: 'story', label: '微故事' },
  { value: 'dialogue', label: '日常对话' },
  { value: 'tech', label: '科技职场' },
  { value: 'workplace', label: '商务邮件' },
  { value: 'exam', label: '考试阅读' }
]

const LEVEL_OPTIONS: Array<{ value: AiStoryLevel; label: string }> = [
  { value: 'easy', label: '基础' },
  { value: 'medium', label: '标准' },
  { value: 'hard', label: '进阶' }
]

const todayStartTs = (): number => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

const learnedList = computed(() => {
  const learned = props.progress.learned || {}
  return props.words
    .filter((w) => !!learned[String(w.id)])
    .sort((a, b) => (learned[String(b.id)]?.at || 0) - (learned[String(a.id)]?.at || 0))
})

const todayWords = computed(() => {
  const learned = props.progress.learned || {}
  const ts = todayStartTs()
  return learnedList.value.filter((w) => (learned[String(w.id)]?.at || 0) >= ts)
})

const reviewWords = computed(() => {
  const learned = props.progress.learned || {}
  return learnedList.value.filter((w) => isRecordDueForReview(learned[String(w.id)]))
})

const weakWords = computed(() => {
  const marks = props.progress.marks || {}
  const learned = props.progress.learned || {}
  return props.words
    .filter((w) => {
      const m = marks[String(w.id)]
      const fsrs = learned[String(w.id)]?.fsrs
      return (
        m === 'fuzzy' ||
        m === 'unknown' ||
        (fsrs ? fsrs.lapses >= 1 || fsrs.difficulty >= 7.2 : false)
      )
    })
    .sort((a, b) => {
      const fa = learned[String(a.id)]?.fsrs
      const fb = learned[String(b.id)]?.fsrs
      const lapDiff = (fb?.lapses || 0) - (fa?.lapses || 0)
      if (lapDiff !== 0) return lapDiff
      return (fb?.difficulty || 0) - (fa?.difficulty || 0)
    })
})

const favWords = computed(() => {
  const favs = props.progress.favs || {}
  return props.words.filter((w) => !!favs[String(w.id)])
})

const previewWords = computed(() => {
  const learned = props.progress.learned || {}
  const unlearned = props.words.filter((w) => !learned[String(w.id)]).slice(0, 12)
  return unlearned.length ? unlearned : props.words.slice(0, 12)
})

const sourceOptions = computed<Array<{ value: WordSource; label: string; count: number }>>(() => [
  { value: 'today', label: '今日已学', count: todayWords.value.length },
  { value: 'review', label: '今日复习', count: reviewWords.value.length },
  { value: 'weak', label: '顽固词', count: weakWords.value.length },
  { value: 'favs', label: '收藏', count: favWords.value.length },
  { value: 'preview', label: '预习词', count: previewWords.value.length }
])

const selectedWords = computed(() => {
  const raw =
    source.value === 'today'
      ? todayWords.value
      : source.value === 'review'
        ? reviewWords.value
        : source.value === 'weak'
          ? weakWords.value
          : source.value === 'favs'
            ? favWords.value
            : previewWords.value
  return raw.slice(0, 15)
})

const targetWordSet = computed(() => {
  const set = new Set<string>()
  for (const w of activeStory.value?.words || []) {
    const low = w.toLowerCase()
    set.add(low)
    if (low.length > 3) {
      set.add(`${low}s`)
      set.add(`${low}es`)
      set.add(`${low}ed`)
      set.add(`${low}d`)
      set.add(`${low}ing`)
    }
  }
  return set
})

function tokenizeParagraph(
  text: string
): Array<{ text: string; isWord: boolean; isTarget: boolean }> {
  const tokens: Array<{ text: string; isWord: boolean; isTarget: boolean }> = []
  const re = /[A-Za-z][A-Za-z'-]*/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      tokens.push({ text: text.slice(last, m.index), isWord: false, isTarget: false })
    }
    const word = m[0]
    const low = word.toLowerCase()
    const isTarget =
      targetWordSet.value.has(low) ||
      (activeStory.value?.words || []).some(
        (tw) => tw.length >= 4 && low.startsWith(tw.toLowerCase().slice(0, -1))
      )
    tokens.push({ text: word, isWord: true, isTarget })
    last = re.lastIndex
  }
  if (last < text.length) {
    tokens.push({ text: text.slice(last), isWord: false, isTarget: false })
  }
  return tokens
}

const englishParagraphs = computed(() =>
  (activeStory.value?.english || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
)

const chineseParagraphs = computed(() =>
  (activeStory.value?.chinese || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
)

async function onClickWord(raw: string): Promise<void> {
  const clean = raw.trim()
  if (!clean) return
  const low = clean.toLowerCase()
  selectedToken.value = low
  lookedUp.value = { query: clean, word: clean, us: '', uk: '', senses: [] }
  lookupLoading.value = true
  void audio.speak(clean, props.accent, `story-tap:${low}`)
  try {
    const hit = await window.api.lookupWord(clean)
    if (selectedToken.value !== low) return
    if (hit) lookedUp.value = hit
  } finally {
    if (selectedToken.value === low) lookupLoading.value = false
  }
}

function stopReading(): void {
  readGen += 1
  readingStory.value = false
  readStatusMsg.value = ''
  audio.stop()
}

async function toggleReadStory(): Promise<void> {
  if (readingStory.value) {
    stopReading()
    return
  }
  const en = activeStory.value?.english?.trim() || activeStory.value?.raw?.trim() || ''
  if (!en) {
    readStatusMsg.value = '当前短文暂无正文内容，请点击上方按钮重新生成。'
    return
  }
  const sentences = en
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!sentences.length) {
    readStatusMsg.value = '未找到可朗读的英文句子，请重新生成。'
    return
  }

  readStatusMsg.value = ''
  audio.stop()
  const myGen = ++readGen
  readingStory.value = true
  try {
    let anyPlayed = false
    for (let i = 0; i < sentences.length; i++) {
      if (myGen !== readGen) break
      // Pre-synthesize the next sentence in background for zero-gap playback
      if (i + 1 < sentences.length) {
        window.api.ttsPrefetch({
          text: sentences[i + 1],
          lang: props.accent,
          rate: playRate.value
        })
      }
      const ok = await audio.speakSentenceEnded(
        sentences[i],
        props.accent,
        playRate.value,
        `story-read:${i}`
      )
      if (ok) anyPlayed = true
      if (!ok || myGen !== readGen) break
    }
    if (myGen === readGen && !anyPlayed) {
      readStatusMsg.value =
        '语音朗读未响应，请前往「设置 → 语音」试听或切换 Edge-TTS / 自定义 TTS。'
    }
  } finally {
    if (myGen === readGen) {
      readingStory.value = false
    }
  }
}

function cycleRate(): void {
  const order: Array<0.75 | 1 | 1.25> = [0.75, 1, 1.25]
  playRate.value = order[(order.indexOf(playRate.value) + 1) % order.length]
}

async function generateStory(): Promise<void> {
  const list = selectedWords.value
  if (!list.length) return
  stopReading()
  lookedUp.value = null
  showHistory.value = false
  activeStory.value = null

  const reqId = stream.begin('story')
  try {
    const res = await window.api.aiGenerateStory({
      requestId: reqId,
      words: list.map((w) => ({
        w: w.w,
        meaning: w.senses?.[0] ? `${w.senses[0].p ? `${w.senses[0].p} ` : ''}${w.senses[0].i}` : ''
      })),
      style: style.value,
      level: level.value
    })
    if (stream.activeRequestId.value !== reqId) return
    if (res.ok && res.story) {
      activeStory.value = res.story
      stories.value = await window.api.aiListStories()
      stream.finish(undefined, reqId)
    } else if (res.error && res.error !== '已取消') {
      stream.finish(res.error, reqId)
    } else {
      stream.finish(undefined, reqId)
    }
  } catch (err) {
    if (stream.activeRequestId.value !== reqId) return
    stream.finish(err instanceof Error ? err.message : String(err), reqId)
  }
}

async function removeStory(id: string): Promise<void> {
  stories.value = await window.api.aiDeleteStory(id)
  if (activeStory.value?.id === id) {
    activeStory.value = stories.value[0] || null
  }
}

let unregisterEsc: (() => void) | null = null

onMounted(async () => {
  // Auto-pick the first non-empty source so users can generate immediately
  if (!todayWords.value.length) {
    if (weakWords.value.length) source.value = 'weak'
    else if (reviewWords.value.length) source.value = 'review'
    else if (favWords.value.length) source.value = 'favs'
    else source.value = 'preview'
  }
  stories.value = await window.api.aiListStories()
  if (stories.value.length) {
    activeStory.value = stories.value[0]
  }
  if (props.registerEscHandler) {
    unregisterEsc = props.registerEscHandler(() => {
      if (lookedUp.value) {
        lookedUp.value = null
        selectedToken.value = null
        return true
      }
      if (showHistory.value) {
        showHistory.value = false
        return true
      }
      return false
    })
  }
})

onUnmounted(() => {
  stopReading()
  stream.cancel()
  unregisterEsc?.()
})
</script>

<template>
  <div
    class="lexis-drawer-surface fixed inset-0 z-30 flex flex-col overflow-hidden rounded-[22px]"
    data-drawer="ai-story"
  >
    <!-- Header -->
    <div
      class="lexis-topbar flex items-center justify-between border-b border-line px-3.5 py-3 cursor-grab active:cursor-grabbing"
      @mousedown="onHeaderMouseDown"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <Button
          v-if="showBack"
          variant="ghost"
          size="icon-sm"
          title="返回上一页"
          @click="emit('back')"
        >
          <ChevronLeft class="h-4 w-4" />
        </Button>
        <Sparkles class="h-4 w-4 text-primary shrink-0" />
        <h2 class="text-sm font-semibold tracking-tight truncate">AI 串词短文</h2>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <Button
          variant="ghost"
          size="xs"
          class="h-7 px-2 text-[11px]"
          :class="showHistory ? 'bg-primary/15 text-primary' : 'text-muted-foreground'"
          @click="showHistory = !showHistory"
        >
          <History class="h-3.5 w-3.5" />
          历史 {{ stories.length }}
        </Button>
        <Button variant="ghost" size="icon-sm" @click="emit('close')">
          <X class="h-4 w-4" />
        </Button>
      </div>
    </div>

    <!-- History View -->
    <div v-if="showHistory" class="lexis-scroll min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
      <div v-if="!stories.length" class="py-12 text-center text-xs text-muted-foreground">
        还没有历史串词短文
      </div>
      <Card
        v-for="item in stories"
        :key="item.id"
        class="p-3 transition-colors hover:border-primary/35 cursor-pointer"
        @click="
          () => {
            activeStory = item
            showHistory = false
          }
        "
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="truncate text-xs font-semibold text-foreground">{{ item.title }}</div>
            <div class="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
              <Badge variant="secondary" class="text-[9.5px]">{{ item.words.length }} 词</Badge>
              <span>{{ new Date(item.createdAt).toLocaleString() }}</span>
            </div>
            <p class="mt-1.5 line-clamp-2 text-[11px] text-muted-foreground">{{ item.english }}</p>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            class="h-6 w-6 shrink-0 text-muted-foreground hover:text-rose-400"
            @click.stop="removeStory(item.id)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </Button>
        </div>
      </Card>
    </div>

    <!-- Main Builder + Reader -->
    <div v-else class="lexis-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
      <!-- Config card -->
      <Card class="space-y-2.5 p-3">
        <!-- Source pills -->
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="opt in sourceOptions"
            :key="opt.value"
            type="button"
            class="rounded-full border px-2.5 py-1 text-[11px] transition-colors cursor-pointer"
            :class="
              source === opt.value
                ? 'border-primary/50 bg-primary/18 text-primary font-medium'
                : 'border-contrast/10 bg-contrast/[0.03] text-muted-foreground hover:text-foreground'
            "
            @click="source = opt.value"
          >
            {{ opt.label }} <span class="font-mono text-[10px] opacity-80">{{ opt.count }}</span>
          </button>
        </div>

        <!-- Style & Level -->
        <div class="flex flex-wrap items-center gap-1.5">
          <button
            v-for="st in STYLE_OPTIONS"
            :key="st.value"
            type="button"
            class="rounded-md border px-2 py-0.5 text-[10.5px] transition-colors cursor-pointer"
            :class="
              style === st.value
                ? 'border-primary/45 bg-primary/15 text-primary'
                : 'border-line bg-contrast/[0.03] text-muted-foreground hover:text-foreground'
            "
            @click="style = st.value"
          >
            {{ st.label }}
          </button>
          <span class="mx-0.5 text-contrast/15">|</span>
          <button
            v-for="lv in LEVEL_OPTIONS"
            :key="lv.value"
            type="button"
            class="rounded-md border px-2 py-0.5 text-[10.5px] transition-colors cursor-pointer"
            :class="
              level === lv.value
                ? 'border-sky-400/45 bg-sky-500/15 text-sky-300'
                : 'border-line bg-contrast/[0.03] text-muted-foreground hover:text-foreground'
            "
            @click="level = lv.value"
          >
            {{ lv.label }}
          </button>
        </div>

        <!-- Preview selected words -->
        <div v-if="selectedWords.length" class="flex flex-wrap gap-1">
          <span
            v-for="w in selectedWords"
            :key="w.id"
            class="rounded bg-contrast/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/85"
          >
            {{ w.w }}
          </span>
        </div>
        <p v-else class="text-[11px] text-muted-foreground">
          当前范围暂无单词，请切换其他词源（如「预习词」）或先加载词书。
        </p>

        <div class="flex gap-2">
          <Button
            v-if="stream.streaming.value"
            variant="outline"
            size="sm"
            class="w-full"
            @click="stream.cancel()"
          >
            <Square class="h-3.5 w-3.5 fill-current" />
            停止生成
          </Button>
          <Button
            v-else
            variant="default"
            size="sm"
            class="w-full"
            data-act="ai-generate-story"
            :disabled="!selectedWords.length"
            @click="generateStory"
          >
            <Sparkles class="h-3.5 w-3.5" />
            串起这 {{ selectedWords.length }} 个词生成情景短文
          </Button>
        </div>
      </Card>

      <!-- Error -->
      <div
        v-if="stream.error.value"
        class="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300"
      >
        <span class="min-w-0 flex-1 break-words">{{ stream.error.value }}</span>
        <Button
          variant="ghost"
          size="xs"
          class="h-6 shrink-0 text-rose-200"
          @click="emit('openAiSettings')"
        >
          检查配置
        </Button>
      </div>

      <!-- Streaming preview -->
      <AiMarkdownView v-if="stream.streaming.value" :text="stream.text.value" :streaming="true" />

      <!-- Completed Story Reader -->
      <Card v-else-if="activeStory" class="space-y-3 p-3.5" data-panel="ai-story-reader">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="text-sm font-bold leading-snug text-foreground">{{ activeStory.title }}</h3>
            <p class="mt-0.5 text-[10.5px] text-muted-foreground">
              嵌入 {{ activeStory.words.length }} 个目标词 · 点击任意英文词可查词发音
            </p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <Button
              variant="outline"
              size="xs"
              class="h-7 px-2 font-mono text-[10.5px]"
              title="切换朗读语速"
              @click="cycleRate"
            >
              {{ playRate }}×
            </Button>
            <Button variant="soft" size="xs" class="h-7 px-2 text-[11px]" @click="toggleReadStory">
              <Square v-if="readingStory" class="h-3 w-3 fill-current" />
              <Play v-else class="h-3 w-3 fill-current" />
              {{ readingStory ? '停止' : '朗读' }}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              class="h-7 w-7"
              :title="showZh ? '隐藏中文译文（盲读）' : '显示中文译文'"
              @click="showZh = !showZh"
            >
              <EyeOff v-if="showZh" class="h-3.5 w-3.5" />
              <Eye v-else class="h-3.5 w-3.5 text-primary" />
            </Button>
          </div>
        </div>

        <!-- English paragraphs with target highlight + tap to lookup -->
        <div
          v-if="englishParagraphs.length"
          class="space-y-2.5 text-[13px] leading-[1.7] text-foreground/94"
        >
          <p v-for="(para, pIdx) in englishParagraphs" :key="pIdx">
            <template v-for="(tok, tIdx) in tokenizeParagraph(para)" :key="tIdx">
              <span
                v-if="tok.isWord"
                class="rounded px-0.5 -mx-0.5 transition-colors cursor-pointer hover:bg-primary/20 hover:text-primary"
                :class="[
                  tok.isTarget ? 'bg-primary/15 font-semibold text-primary' : '',
                  selectedToken === tok.text.toLowerCase()
                    ? 'underline decoration-primary underline-offset-2'
                    : ''
                ]"
                @click="onClickWord(tok.text)"
              >
                {{ tok.text }}
              </span>
              <span v-else>{{ tok.text }}</span>
            </template>
          </p>
        </div>
        <p
          v-else
          class="rounded-lg bg-contrast/[0.03] px-3 py-4 text-center text-xs text-muted-foreground"
        >
          该条历史短文未能解析出英文正文，请点击上方按钮重新生成。
        </p>

        <p v-if="readStatusMsg" class="text-[11px] text-amber-300/90">{{ readStatusMsg }}</p>

        <!-- Chinese Translation -->
        <div
          v-if="showZh && chineseParagraphs.length"
          class="space-y-1.5 border-t border-line pt-2.5 text-xs leading-relaxed text-muted-foreground"
        >
          <p v-for="(para, idx) in chineseParagraphs" :key="idx">{{ para }}</p>
        </div>
      </Card>

      <!-- Mini tap-to-lookup popover (UK + US official audio) -->
      <WordLookupPopover
        :looked-up="lookedUp"
        :loading="lookupLoading"
        @close="
          () => {
            lookedUp = null
            lookupLoading = false
            selectedToken = null
          }
        "
        @speak="(text, key, lemma, acc) => audio.speak(text, acc || accent, key, lemma)"
      />
    </div>
  </div>
</template>
