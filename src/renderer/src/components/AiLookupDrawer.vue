<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, watch, type ComputedRef } from 'vue'
import {
  BookmarkCheck,
  BookmarkPlus,
  BookMarked,
  ChevronLeft,
  Cloud,
  Headphones,
  PenTool,
  Search,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X
} from '@lucide/vue'
import type {
  AccentType,
  AiLookupResult,
  AiNotebookItem,
  DictLookupResult,
  DictLookupSource,
  WordItem
} from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Card } from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@renderer/components/ui/tabs'
import { useWindowDrag } from '@renderer/composables/useWindowDrag'
import { useAiStream } from '@renderer/composables/useAiStream'
import { useAudio } from '@renderer/composables/useAudio'
import AiMarkdownView from './AiMarkdownView.vue'
import WordLookupPopover from './WordLookupPopover.vue'

const props = defineProps<{
  accent: AccentType
  aiEnabled?: boolean
  initialText?: string
  initialTab?: 'lookup' | 'notebook'
  showBack?: boolean
}>()

const emit = defineEmits<{
  back: []
  close: []
  openAiSettings: []
  openWalkmanWords: [words: WordItem[], title: string]
  openDictationWords: [words: WordItem[], title: string]
}>()

const { onHeaderMouseDown } = useWindowDrag()
const stream = useAiStream('lookup')
const audio = useAudio()

const isMac = computed(
  () => typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
)

const activeTab = ref<'lookup' | 'notebook'>(props.initialTab || 'lookup')
const inputText = ref(props.initialText || '')
const focusWord = ref('')
const lastResult = ref<AiLookupResult | null>(null)
const notebook = ref<AiNotebookItem[]>([])
const searchQuery = ref('')
const lookedUp = ref<DictLookupResult | null>(null)
const lookupLoading = ref(false)
const selectedToken = ref<string | null>(null)

// Instant AI-free dictionary lookup result
const cloudSignedIn = inject<ComputedRef<boolean>>(
  'cloudSignedIn',
  computed(() => false)
)
const instantResult = ref<DictLookupResult | null>(null)
const instantLoading = ref(false)
const instantAddedMap = ref<Record<string, 'added' | 'exists'>>({})
const cloudAddedMap = ref<Record<string, 'saving' | 'added' | 'exists' | 'error'>>({})
const cloudErrorMap = ref<Record<string, string>>({})

const SOURCE_LABELS: Record<DictLookupSource, string> = {
  book: '在学词书',
  'local-books': '本地词库',
  ecdict: 'ECDICT 离线',
  cloud: '云端词典',
  youdao: '有道词典'
}

function extractSingleLookupTerm(raw: string): string | null {
  const clean = raw
    .trim()
    .replace(/^[^a-zA-Z]+|[^a-zA-Z'.-]+$/g, '')
    .trim()
  if (!clean || clean.length > 48) return null
  const words = clean.split(/\s+/)
  if (words.length > 3) return null
  if (!/[a-zA-Z]/.test(clean)) return null
  return clean
}

let instantLookupSeq = 0

async function runInstantLookup(raw: string): Promise<void> {
  const mySeq = ++instantLookupSeq
  const term = focusWord.value.trim() || extractSingleLookupTerm(raw)
  if (!term) {
    instantResult.value = null
    instantLoading.value = false
    return
  }
  instantLoading.value = true
  try {
    const hit = await window.api.lookupWord(term)
    if (mySeq !== instantLookupSeq) return
    instantResult.value = hit || {
      query: term,
      word: term,
      us: '',
      uk: '',
      senses: []
    }
  } finally {
    if (mySeq === instantLookupSeq) {
      instantLoading.value = false
    }
  }
}

async function addInstantToLocalBook(hit: DictLookupResult): Promise<void> {
  const key = (hit.word || hit.query).toLowerCase()
  const res = await window.api.localAddWord({
    word: hit.word || hit.query,
    us: hit.us,
    uk: hit.uk,
    senses: (hit.senses || []).map((s) => ({ p: s.p || '', i: s.i || '' }))
  })
  if (res.ok) {
    instantAddedMap.value = {
      ...instantAddedMap.value,
      [key]: res.added ? 'added' : 'exists'
    }
  }
}

async function addExtractedToLocalBook(word: string, meaning: string): Promise<void> {
  const key = word.toLowerCase()
  const res = await window.api.localAddWord({
    word,
    senses: meaning ? [{ p: '', i: meaning }] : []
  })
  if (res.ok) {
    instantAddedMap.value = {
      ...instantAddedMap.value,
      [key]: res.added ? 'added' : 'exists'
    }
  }
}

function shortCloudErr(word: string): string {
  const msg = cloudErrorMap.value[word.toLowerCase()] || ''
  if (msg.includes('写回')) return '写回已关'
  if (msg.includes('未收录')) return '未收录'
  return '同步失败'
}

async function addWordToCloudBook(word: string): Promise<void> {
  const key = word.toLowerCase()
  if (
    cloudAddedMap.value[key] === 'saving' ||
    cloudAddedMap.value[key] === 'added' ||
    cloudAddedMap.value[key] === 'exists'
  ) {
    return
  }
  cloudAddedMap.value = { ...cloudAddedMap.value, [key]: 'saving' }
  const res = await window.api.cloudAddNewWord(word)
  if (!res.ok) {
    cloudErrorMap.value = { ...cloudErrorMap.value, [key]: res.error || '同步失败' }
  }
  cloudAddedMap.value = {
    ...cloudAddedMap.value,
    [key]: res.ok ? (res.alreadyExists ? 'exists' : 'added') : 'error'
  }
}

async function onClickLookupWord(raw: string): Promise<void> {
  const clean = raw.trim()
  if (!clean) return
  const low = clean.toLowerCase()
  selectedToken.value = low
  lookedUp.value = { query: clean, word: clean, us: '', uk: '', senses: [] }
  lookupLoading.value = true
  void audio.speak(clean, props.accent, `ai-lookup-tap:${low}`)
  try {
    const hit = await window.api.lookupWord(clean)
    if (selectedToken.value !== low) return
    if (hit) lookedUp.value = hit
  } finally {
    if (selectedToken.value === low) lookupLoading.value = false
  }
}

const notebookWordSet = computed(
  () => new Set(notebook.value.map((item) => item.word.toLowerCase()))
)

const filteredNotebook = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return notebook.value
  return notebook.value.filter(
    (x) =>
      x.word.toLowerCase().includes(q) ||
      x.meaning.toLowerCase().includes(q) ||
      (x.contextSentence || '').toLowerCase().includes(q)
  )
})

const displayText = computed(() => {
  if (stream.streaming.value || stream.text.value) return stream.text.value
  return lastResult.value?.raw || ''
})

function notebookToExternalWords(items: AiNotebookItem[]): WordItem[] {
  return items.map((item, idx) => ({
    id: -(idx + 1),
    w: item.word,
    us: item.phonetic || '',
    uk: item.phonetic || '',
    senses: [{ p: '', i: item.meaning || '（AI 生词本）' }],
    root: null,
    syn: [],
    fam: [],
    zpk: ''
  }))
}

async function runLookup(): Promise<void> {
  const clean = inputText.value.trim()
  if (!clean) return
  activeTab.value = 'lookup'
  lastResult.value = null
  // Always run instant local/ECDICT/Youdao dictionary lookup when input is a word/short term (zero AI needed)
  void runInstantLookup(clean)
  if (!props.aiEnabled) {
    stream.cancel()
    stream.text.value = ''
    stream.error.value = ''
    return
  }
  const reqId = stream.begin('lookup')
  try {
    const res = await window.api.aiContextLookup({
      requestId: reqId,
      text: clean,
      focusWord: focusWord.value.trim() || undefined
    })
    if (stream.activeRequestId.value !== reqId) return
    if (res.ok && res.result) {
      lastResult.value = res.result
      stream.text.value = res.result.raw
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

async function addToNotebook(word: string, meaning: string): Promise<void> {
  const ctx =
    inputText.value.trim().length > word.length + 4 ? inputText.value.trim().slice(0, 280) : ''
  notebook.value = await window.api.aiAddNotebook({
    word,
    meaning,
    contextSentence: ctx
  })
}

async function removeNotebookItem(id: string): Promise<void> {
  notebook.value = await window.api.aiRemoveNotebook(id)
}

function sendNotebookToWalkman(): void {
  const list = filteredNotebook.value
  if (!list.length) return
  emit('openWalkmanWords', notebookToExternalWords(list), `AI 生词本 (${list.length} 词)`)
}

function sendNotebookToDictation(): void {
  const list = filteredNotebook.value
  if (!list.length) return
  emit('openDictationWords', notebookToExternalWords(list), `AI 生词本听写 (${list.length} 词)`)
}

watch(
  () => props.initialText,
  (val) => {
    if (val && val.trim()) {
      inputText.value = val.trim()
      focusWord.value = ''
      activeTab.value = 'lookup'
      void runLookup()
    }
  }
)

onMounted(async () => {
  notebook.value = await window.api.aiListNotebook()
  if (props.initialText?.trim()) {
    inputText.value = props.initialText.trim()
    activeTab.value = 'lookup'
    void runLookup()
  }
})

onUnmounted(() => {
  stream.cancel()
  audio.stop()
})
</script>

<template>
  <div
    class="lexis-drawer-surface fixed inset-0 z-30 flex flex-col overflow-hidden rounded-[22px]"
    data-drawer="ai-lookup"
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
        <BookMarked class="h-4 w-4 text-primary shrink-0" />
        <h2 class="text-sm font-semibold tracking-tight truncate">
          {{ aiEnabled ? '快查 · 语境精讲 · 生词本' : '极速查词 · 生词本' }}
        </h2>
      </div>
      <Button variant="ghost" size="icon-sm" data-act="close-ai-lookup" @click="emit('close')">
        <X class="h-4 w-4" />
      </Button>
    </div>

    <!-- Tabs -->
    <div class="px-4 pt-3">
      <Tabs
        :model-value="activeTab"
        @update:model-value="(v) => (activeTab = v as 'lookup' | 'notebook')"
      >
        <TabsList class="grid w-full grid-cols-2">
          <TabsTrigger value="lookup" data-act="ai-lookup-tab">
            {{ aiEnabled ? '快查 / 精讲' : '极速查词' }}
          </TabsTrigger>
          <TabsTrigger value="notebook" data-act="ai-notebook-tab">
            AI 生词本 ({{ notebook.length }})
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>

    <!-- Tab 1: Context Lookup -->
    <div
      v-if="activeTab === 'lookup'"
      class="lexis-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3"
    >
      <Card class="space-y-2 p-3">
        <textarea
          v-model="inputText"
          rows="3"
          data-act="ai-lookup-input"
          placeholder="粘贴或输入英文单词、长难句、文档段落或报错信息…"
          class="lexis-scroll w-full resize-none rounded-lg border border-contrast/10 bg-well dark:bg-black/30 px-2.5 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
          @keydown.meta.enter="runLookup"
          @keydown.ctrl.enter="runLookup"
        />
        <div class="flex gap-1.5">
          <Input
            v-model="focusWord"
            type="text"
            placeholder="重点追问句中某个词（可选）"
            class="flex-1 text-xs"
            @keydown.enter="runLookup"
          />
          <Button
            v-if="stream.streaming.value"
            variant="outline"
            size="sm"
            class="shrink-0"
            @click="stream.cancel()"
          >
            <Square class="h-3.5 w-3.5 fill-current" />
            停止
          </Button>
          <Button
            v-else
            variant="default"
            size="sm"
            class="shrink-0"
            data-act="ai-lookup-submit"
            :disabled="!inputText.trim()"
            @click="runLookup"
          >
            <Sparkles v-if="aiEnabled" class="h-3.5 w-3.5" />
            <Search v-else class="h-3.5 w-3.5" />
            {{ aiEnabled ? '精讲' : '查词' }}
          </Button>
        </div>
        <p class="text-[10.5px] text-muted-foreground">
          快捷方式：任意软件复制英文后按
          <kbd
            class="rounded bg-contrast/10 px-1 py-0.5 font-mono text-[10px] text-foreground/85"
            >{{ isMac ? '⌘⇧E' : 'Ctrl+Shift+E' }}</kbd
          >
          免 AI 秒查 ECDICT / 有道并一键加入本地 FSRS 生词本。
        </p>
      </Card>

      <!-- Instant AI-free Dictionary Card -->
      <Card
        v-if="instantLoading || instantResult"
        data-card="instant-lookup-result"
        class="space-y-2 border-emerald-400/25 bg-emerald-500/[0.05] p-3"
      >
        <div v-if="instantLoading && !instantResult" class="text-xs text-muted-foreground">
          正在从离线词典 / 在线词典查询…
        </div>
        <template v-else-if="instantResult">
          <div class="flex items-start justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-base font-bold text-foreground">{{ instantResult.query }}</span>
              <span
                v-if="
                  instantResult.lemma && instantResult.lemma !== instantResult.query.toLowerCase()
                "
                class="text-[11px] text-muted-foreground"
              >
                → {{ instantResult.word }}
              </span>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/12 px-1.5 py-0.5 font-mono text-[10.5px] text-primary hover:bg-primary/20 cursor-pointer"
                @click="
                  audio.speak(
                    instantResult.query,
                    'UK',
                    `instant-uk:${instantResult.query}`,
                    instantResult.lemma
                  )
                "
              >
                <span>英</span>
                <span v-if="instantResult.uk || instantResult.us">
                  /{{ instantResult.uk || instantResult.us }}/
                </span>
                <Volume2 class="h-2.5 w-2.5" />
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md border border-contrast/12 bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                @click="
                  audio.speak(
                    instantResult.query,
                    'US',
                    `instant-us:${instantResult.query}`,
                    instantResult.lemma
                  )
                "
              >
                <span>美</span>
                <Volume2 class="h-2.5 w-2.5 text-primary" />
              </button>
              <Badge v-if="instantResult.source" variant="secondary" class="text-[9.5px]">
                {{ SOURCE_LABELS[instantResult.source] }}
              </Badge>
            </div>
          </div>

          <div v-if="instantResult.senses.length" class="space-y-1">
            <div
              v-for="(s, idx) in instantResult.senses.slice(0, 5)"
              :key="idx"
              class="text-xs leading-relaxed text-foreground/90"
            >
              <span v-if="s.p" class="mr-1.5 font-serif italic text-primary">{{ s.p }}</span>
              <span>{{ s.i }}</span>
            </div>
          </div>
          <p v-else class="text-[11px] text-muted-foreground">
            未在离线词典或在线词典中查到该词释义；可在「偏好」页一键安装 77 万词 ECDICT 离线大词库。
          </p>

          <div class="flex flex-wrap items-center gap-1.5 pt-1">
            <Button
              v-if="cloudSignedIn"
              variant="default"
              size="xs"
              class="h-7 px-2.5 text-[11px]"
              data-act="instant-add-cloud"
              :title="
                cloudErrorMap[(instantResult.word || instantResult.query).toLowerCase()] ||
                '同步加入云端默认生词本'
              "
              :disabled="
                cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                  'saving' ||
                cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                  'added' ||
                cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                  'exists'
              "
              @click="addWordToCloudBook(instantResult.word || instantResult.query)"
            >
              <BookmarkCheck
                v-if="
                  cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                    'added' ||
                  cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                    'exists'
                "
                class="h-3 w-3"
              />
              <Cloud v-else class="h-3 w-3" />
              {{
                cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                'saving'
                  ? '同步中…'
                  : cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                      'added'
                    ? '已入云端生词本 ✓'
                    : cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                        'exists'
                      ? '已在云端生词本'
                      : cloudAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                          'error'
                        ? shortCloudErr(instantResult.word || instantResult.query)
                        : '加入云端生词本'
              }}
            </Button>
            <Button
              :variant="cloudSignedIn ? 'outline' : 'default'"
              size="xs"
              class="h-7 px-2.5 text-[11px]"
              data-act="instant-add-local"
              :disabled="
                !!instantAddedMap[(instantResult.word || instantResult.query).toLowerCase()]
              "
              @click="addInstantToLocalBook(instantResult)"
            >
              <BookmarkCheck
                v-if="instantAddedMap[(instantResult.word || instantResult.query).toLowerCase()]"
                class="h-3 w-3"
              />
              <BookmarkPlus v-else class="h-3 w-3" />
              {{
                instantAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                'added'
                  ? '已加入本地生词本 ✓'
                  : instantAddedMap[(instantResult.word || instantResult.query).toLowerCase()] ===
                      'exists'
                    ? '已在本地生词本'
                    : '加入本地 FSRS 生词本'
              }}
            </Button>
            <Button
              v-if="instantResult.senses.length"
              variant="outline"
              size="xs"
              class="h-7 px-2 text-[11px]"
              :disabled="
                notebookWordSet.has((instantResult.word || instantResult.query).toLowerCase())
              "
              @click="
                addToNotebook(
                  instantResult.word || instantResult.query,
                  instantResult.senses.map((s) => `${s.p ? s.p + ' ' : ''}${s.i}`).join('；')
                )
              "
            >
              {{
                notebookWordSet.has((instantResult.word || instantResult.query).toLowerCase())
                  ? '已存 AI 本'
                  : '+ AI 本'
              }}
            </Button>
          </div>
        </template>
      </Card>

      <!-- Hint to optionally enable AI when off -->
      <Card
        v-if="!aiEnabled"
        class="flex items-center justify-between gap-2 border-line bg-surface px-3 py-2.5"
      >
        <div class="min-w-0 text-[11px] text-muted-foreground">
          当前为<span class="font-medium text-foreground">免 AI 极速词典模式</span
          >；如需长难句语法拆解与段落精讲，可开启 AI 增强。
        </div>
        <Button
          variant="soft"
          size="xs"
          class="shrink-0"
          data-act="lookup-open-ai-settings"
          @click="emit('openAiSettings')"
        >
          配置 AI
        </Button>
      </Card>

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

      <AiMarkdownView
        v-if="displayText || stream.streaming.value"
        :text="displayText"
        :streaming="stream.streaming.value"
        :selected-word="selectedToken"
        :playing-key="audio.playingKey.value"
        :sentence-audio-pattern="/高频搭配与例句/"
        :exclude-title-pattern="
          !stream.streaming.value && lastResult?.extractedWords?.length
            ? /收录|词汇|生词|关键词/
            : undefined
        "
        @click-word="onClickLookupWord"
        @speak-sentence="(text, key) => audio.speak(text, accent, key)"
      />

      <!-- Extracted vocabulary chips to save into local AI notebook -->
      <Card
        v-if="!stream.streaming.value && lastResult?.extractedWords?.length"
        class="space-y-2 border-primary/25 bg-primary/[0.05] p-3"
      >
        <div class="flex items-center justify-between text-[11px] font-semibold text-primary">
          <span>一键收入本地 AI 生词本（不污染官方词书）</span>
          <Badge variant="secondary" class="text-[9.5px]">
            {{ lastResult.extractedWords.length }} 词
          </Badge>
        </div>

        <div class="space-y-1.5">
          <div
            v-for="item in lastResult.extractedWords"
            :key="item.word"
            class="flex items-center justify-between gap-2 rounded-lg border border-line bg-well px-2.5 py-2"
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="font-mono text-xs font-semibold text-foreground">{{ item.word }}</span>
                <button
                  type="button"
                  class="text-primary/80 hover:text-primary cursor-pointer"
                  title="朗读发音"
                  @click="audio.speak(item.word, accent, `lookup-w:${item.word}`)"
                >
                  <Volume2 class="h-3 w-3" />
                </button>
              </div>
              <div class="truncate text-[11px] text-muted-foreground">{{ item.meaning }}</div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <Button
                v-if="cloudSignedIn"
                variant="outline"
                size="xs"
                class="h-6 px-1.5 text-[10px]"
                :data-act="`ai-add-cloud-${item.word}`"
                :disabled="
                  cloudAddedMap[item.word.toLowerCase()] === 'saving' ||
                  cloudAddedMap[item.word.toLowerCase()] === 'added' ||
                  cloudAddedMap[item.word.toLowerCase()] === 'exists'
                "
                :title="cloudErrorMap[item.word.toLowerCase()] || '同步加入云端默认生词本'"
                @click="addWordToCloudBook(item.word)"
              >
                {{
                  cloudAddedMap[item.word.toLowerCase()] === 'saving'
                    ? '…'
                    : cloudAddedMap[item.word.toLowerCase()] === 'added' ||
                        cloudAddedMap[item.word.toLowerCase()] === 'exists'
                      ? '已入云本'
                      : cloudAddedMap[item.word.toLowerCase()] === 'error'
                        ? shortCloudErr(item.word)
                        : '+ 云本'
                }}
              </Button>
              <Button
                variant="outline"
                size="xs"
                class="h-6 px-1.5 text-[10px]"
                :disabled="!!instantAddedMap[item.word.toLowerCase()]"
                title="加入本地 FSRS 生词本"
                @click="addExtractedToLocalBook(item.word, item.meaning)"
              >
                {{ instantAddedMap[item.word.toLowerCase()] ? '已入本地' : '+ FSRS' }}
              </Button>
              <Button
                variant="soft"
                size="xs"
                class="h-6 px-2 text-[10.5px]"
                :data-act="`ai-add-nb-${item.word}`"
                :disabled="notebookWordSet.has(item.word.toLowerCase())"
                @click="addToNotebook(item.word, item.meaning)"
              >
                <BookmarkCheck
                  v-if="notebookWordSet.has(item.word.toLowerCase())"
                  class="h-3 w-3 text-emerald-400"
                />
                <BookmarkPlus v-else class="h-3 w-3" />
                {{ notebookWordSet.has(item.word.toLowerCase()) ? '已收录' : '收录' }}
              </Button>
            </div>
          </div>
        </div>
      </Card>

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

    <!-- Tab 2: Local AI Notebook -->
    <div v-else class="flex min-h-0 flex-1 flex-col px-4 py-3">
      <div class="mb-2.5 space-y-2">
        <div class="relative">
          <Search
            class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            v-model="searchQuery"
            type="text"
            placeholder="搜索 AI 生词本或原句语境…"
            class="pl-8 text-xs"
          />
        </div>
        <div class="grid grid-cols-2 gap-2">
          <Button
            variant="soft"
            size="sm"
            data-act="ai-nb-walkman"
            :disabled="!filteredNotebook.length"
            @click="sendNotebookToWalkman"
          >
            <Headphones class="h-3.5 w-3.5" />
            随身听 ({{ filteredNotebook.length }})
          </Button>
          <Button
            variant="outline"
            size="sm"
            data-act="ai-nb-dictation"
            :disabled="!filteredNotebook.length"
            @click="sendNotebookToDictation"
          >
            <PenTool class="h-3.5 w-3.5 text-sky-400" />
            本地听写
          </Button>
        </div>
      </div>

      <div class="lexis-scroll min-h-0 flex-1 space-y-2 overflow-y-auto">
        <div
          v-if="!filteredNotebook.length"
          class="rounded-xl border border-line-soft bg-contrast/[0.03] px-4 py-10 text-center text-xs text-muted-foreground"
        >
          {{
            notebook.length
              ? '没有匹配的生词记录'
              : '本地 AI 生词本为空；在「语境精讲」中点击收录即可保存原句与词义，随时送入随身听/听写。'
          }}
        </div>

        <Card
          v-for="item in filteredNotebook"
          :key="item.id"
          class="space-y-1.5 p-3 hover:border-contrast/15"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="text-sm font-semibold text-foreground">{{ item.word }}</span>
                <button
                  type="button"
                  class="text-primary/85 hover:text-primary cursor-pointer"
                  title="朗读发音"
                  @click="audio.speak(item.word, accent, `nb:${item.id}`)"
                >
                  <Volume2 class="h-3.5 w-3.5" />
                </button>
              </div>
              <p class="mt-0.5 text-xs text-foreground/85">{{ item.meaning }}</p>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <Button
                v-if="cloudSignedIn"
                variant="outline"
                size="xs"
                class="h-6 px-1.5 text-[10px]"
                :data-act="`ai-nb-add-cloud-${item.word}`"
                :title="cloudErrorMap[item.word.toLowerCase()] || '同步加入云端默认生词本'"
                :disabled="
                  cloudAddedMap[item.word.toLowerCase()] === 'saving' ||
                  cloudAddedMap[item.word.toLowerCase()] === 'added' ||
                  cloudAddedMap[item.word.toLowerCase()] === 'exists'
                "
                @click="addWordToCloudBook(item.word)"
              >
                {{
                  cloudAddedMap[item.word.toLowerCase()] === 'saving'
                    ? '…'
                    : cloudAddedMap[item.word.toLowerCase()] === 'added' ||
                        cloudAddedMap[item.word.toLowerCase()] === 'exists'
                      ? '已入云本'
                      : cloudAddedMap[item.word.toLowerCase()] === 'error'
                        ? shortCloudErr(item.word)
                        : '+ 云本'
                }}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                class="h-6 w-6 shrink-0 text-muted-foreground hover:text-rose-400"
                title="从 AI 生词本移除"
                @click="removeNotebookItem(item.id)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <p
            v-if="item.contextSentence"
            class="rounded-md bg-well px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground"
          >
            {{ item.contextSentence }}
          </p>
        </Card>
      </div>
    </div>
  </div>
</template>
