<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  ChevronsUpDown,
  Eye,
  Film,
  Loader2,
  Network,
  Sparkles,
  Square,
  Volume2,
  X
} from '@lucide/vue'
import type {
  AccentType,
  AiConfig,
  AiMorphemePart,
  AiRelatedWord,
  AiWordNote,
  DetailTab,
  DictLookupResult,
  StudyMode,
  WordDetail,
  WordItem
} from '@shared/types'
import { Tabs, TabsList, TabsTrigger } from '@renderer/components/ui/tabs'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Card } from '@renderer/components/ui/card'
import { parseRootHighlight, tokenizeSentence } from '@renderer/utils/syllables'
import {
  analyzeWordMorphemes,
  findRootRelatedWords,
  getRootDefinition
} from '@renderer/utils/morphemes'
import { nextAiRequestId } from '@renderer/composables/useAiStream'
import AiWordLabTab from './AiWordLabTab.vue'
import WordLookupPopover from './WordLookupPopover.vue'

const props = defineProps<{
  word: WordItem
  bookWords?: WordItem[]
  detail: WordDetail | null
  detailLoading?: boolean
  mode: StudyMode
  tab: DetailTab
  revealed: boolean
  accent: AccentType
  exRate: number
  showExampleImage: boolean
  playingKey: string | null
  aiConfig?: AiConfig
  registerEscHandler?: (fn: () => boolean) => () => void
}>()

const emit = defineEmits<{
  'update:tab': [tab: DetailTab]
  reveal: []
  playUrl: [url: string, key: string, fallbackText?: string]
  speak: [text: string, key: string, lemma?: string, accentOverride?: AccentType]
  openAiSettings: []
}>()

const lookedUp = ref<DictLookupResult | null>(null)
const lookupLoading = ref(false)
const selectedToken = ref<string | null>(null)
const phrasesExpanded = ref(false)
const examplesExpanded = ref(false)
const selectedRootToken = ref<string | null>(null)
const cachedAiNote = ref<AiWordNote | null>(null)
const aiEnrichLoading = ref(false)

function closeLookup(): void {
  lookedUp.value = null
  lookupLoading.value = false
  selectedToken.value = null
}

let unregisterEsc: (() => void) | null = null

onMounted(() => {
  if (props.registerEscHandler) {
    unregisterEsc = props.registerEscHandler(() => {
      if (lookedUp.value) {
        closeLookup()
        return true
      }
      if (selectedRootToken.value) {
        selectedRootToken.value = null
        return true
      }
      return false
    })
  }
})

onUnmounted(() => {
  unregisterEsc?.()
})

let aiNoteLoadSeq = 0

async function loadCachedAiNote(w: string): Promise<void> {
  const mySeq = ++aiNoteLoadSeq
  cachedAiNote.value = null
  if (!w) return
  try {
    const note = await window.api.aiGetWordNote(w)
    if (mySeq !== aiNoteLoadSeq) return
    cachedAiNote.value = note
  } catch {
    // non-fatal
  }
}

watch(
  () => props.word.w,
  (w) => {
    phrasesExpanded.value = false
    examplesExpanded.value = false
    selectedRootToken.value = null
    aiEnrichLoading.value = false
    void loadCachedAiNote(w)
  },
  { immediate: true }
)

watch(
  () => [props.word.id, props.tab],
  () => {
    closeLookup()
    if (props.tab === 'senses' && props.word.w) {
      void loadCachedAiNote(props.word.w)
    }
  }
)

async function onClickWordToken(raw: string): Promise<void> {
  const clean = raw.trim()
  if (!clean) return
  const low = clean.toLowerCase()
  selectedToken.value = low
  lookedUp.value = { query: clean, word: clean, us: '', uk: '', senses: [] }
  lookupLoading.value = true
  emit('speak', clean, `tap:${low}`)
  try {
    const hit = await window.api.lookupWord(clean)
    if (selectedToken.value !== low) return
    if (hit) {
      lookedUp.value = hit
    }
  } finally {
    if (selectedToken.value === low) lookupLoading.value = false
  }
}

const examples = computed(() => props.detail?.ex || [])
const confuseWords = computed(() => props.detail?.confuse || [])
const rootHlSegments = computed(() => parseRootHighlight(props.word.root?.hl || ''))

const showFullOverview = computed(() => props.mode !== 'recall' || props.revealed)

const primaryMeaning = computed(() => props.word.senses?.[0]?.i || '')

const collocations = computed<Array<{ en: string; cn: string; fid?: string }>>(() => {
  if (props.detail?.phrase?.length) {
    return props.detail.phrase.map((p) => ({ en: p.en, cn: p.cn, fid: p.fid }))
  }
  if (cachedAiNote.value?.structured?.collocations?.length) {
    return cachedAiNote.value.structured.collocations.map((c) => ({ en: c.en, cn: c.cn }))
  }
  return []
})

const visibleCollocations = computed(() =>
  phrasesExpanded.value ? collocations.value : collocations.value.slice(0, 2)
)

const visibleExamples = computed(() =>
  examplesExpanded.value ? examples.value : examples.value.slice(0, 1)
)

const offlineMorpheme = computed(() => analyzeWordMorphemes(props.word.w, primaryMeaning.value))

const morphemeParts = computed<AiMorphemePart[]>(() => {
  if (cachedAiNote.value?.structured?.morphemes?.length) {
    return cachedAiNote.value.structured.morphemes
  }
  if (offlineMorpheme.value?.parts?.length) {
    return offlineMorpheme.value.parts
  }
  const r = props.word.root
  if (r && (r.pre || r.root || r.suf)) {
    const list: AiMorphemePart[] = []
    if (r.pre) list.push({ text: r.pre, meaning: '前缀', role: 'prefix' })
    if (r.root) list.push({ text: r.root, meaning: '词根', role: 'root' })
    if (r.suf) list.push({ text: r.suf, meaning: '后缀', role: 'suffix' })
    if (list.length >= 2) return list
  }
  return []
})

const morphemeSummary = computed(() => {
  if (cachedAiNote.value?.structured?.morphemeSummary) {
    return cachedAiNote.value.structured.morphemeSummary
  }
  return offlineMorpheme.value?.summary || ''
})

const primaryRootPart = computed(
  () => morphemeParts.value.find((p) => p.role === 'root') || morphemeParts.value[0] || null
)

const activeRootToken = computed(() => selectedRootToken.value || '')

const activeRootInfo = computed(() => {
  const tok = activeRootToken.value
  if (!tok) return null
  const def = getRootDefinition(tok)
  const matchedPart = morphemeParts.value.find(
    (p) => p.text.toLowerCase() === tok.toLowerCase() || p.role === 'root'
  )
  return {
    token: tok.replace(/^-+|-+$/g, ''),
    meaning: def?.meaning || matchedPart?.meaning || ''
  }
})

const rootRelatedWords = computed(() => {
  const tok = activeRootToken.value || primaryRootPart.value?.text || ''
  if (!tok) return []
  return findRootRelatedWords(tok, props.word.w, props.bookWords || [], 12)
})

const etymologyText = computed(() => {
  if (cachedAiNote.value?.structured?.etymology) {
    return cachedAiNote.value.structured.etymology
  }
  if (props.word.root?.mem) return props.word.root.mem
  return offlineMorpheme.value?.etymologyHint || ''
})

const derivativesList = computed<AiRelatedWord[]>(() => {
  if (cachedAiNote.value?.structured?.derivatives?.length) {
    return cachedAiNote.value.structured.derivatives
  }
  if (props.word.fam?.length) {
    return props.word.fam.slice(0, 5).map((f) => ({ word: f.w, pos: '', meaning: f.i }))
  }
  // Offline fallback: same-root words from current wordbook that carry definitions
  const tok = primaryRootPart.value?.text
  if (!tok) return []
  return findRootRelatedWords(tok, props.word.w, props.bookWords || [], 6)
    .filter((r) => r.meaning)
    .slice(0, 4)
    .map((r) => ({ word: r.word, pos: r.pos, meaning: r.meaning }))
})

const synonymsList = computed<AiRelatedWord[]>(() => {
  if (cachedAiNote.value?.structured?.synonyms?.length) {
    return cachedAiNote.value.structured.synonyms
  }
  if (props.word.syn?.length) {
    return props.word.syn.slice(0, 4).map((s) => ({ word: s.i, pos: s.pos, meaning: '' }))
  }
  return []
})

const antonymsList = computed<AiRelatedWord[]>(() => {
  if (cachedAiNote.value?.structured?.antonyms?.length) {
    return cachedAiNote.value.structured.antonyms
  }
  return []
})

const relationColumnsCount = computed(() => {
  let n = 0
  if (derivativesList.value.length) n += 1
  if (synonymsList.value.length) n += 1
  if (antonymsList.value.length) n += 1
  return n
})

const relationGridClass = computed(() => {
  if (relationColumnsCount.value >= 3) return 'grid-cols-3'
  if (relationColumnsCount.value === 2) return 'grid-cols-2'
  return 'grid-cols-1'
})

const hasStructuredAi = computed(() => {
  const st = cachedAiNote.value?.structured
  return Boolean(
    st &&
    (st.morphemes?.length ||
      st.etymology ||
      st.derivatives?.length ||
      st.synonyms?.length ||
      st.antonyms?.length)
  )
})

async function quickEnrichWithAi(): Promise<void> {
  if (!props.aiConfig?.enabled || aiEnrichLoading.value) return
  const targetWord = props.word.w
  if (!targetWord) return
  aiEnrichLoading.value = true
  try {
    const reqId = nextAiRequestId('word-note')
    const plainSenses = (props.word.senses || props.detail?.senses || []).map((s) => ({
      p: String(s.p || ''),
      i: String(s.i || '')
    }))
    const plainConfuse = (props.detail?.confuse || []).map((c) => String(c))
    const res = await window.api.aiGenerateWordNote({
      requestId: reqId,
      word: targetWord,
      senses: plainSenses,
      confuse: plainConfuse,
      force: false
    })
    if (props.word.w === targetWord && res.ok && res.note) {
      cachedAiNote.value = res.note
    }
  } finally {
    if (props.word.w === targetWord) {
      aiEnrichLoading.value = false
    }
  }
}

function toggleRootTree(part: AiMorphemePart): void {
  if (part.role === 'connector') return
  const clean = part.text.trim()
  if (selectedRootToken.value === clean) {
    selectedRootToken.value = null
  } else {
    selectedRootToken.value = clean
  }
}

function morphemeChipClass(part: AiMorphemePart): string {
  const isSelected = selectedRootToken.value === part.text.trim()
  if (part.role === 'root') {
    return isSelected
      ? 'border-primary/60 bg-primary/22 text-foreground ring-1 ring-primary/40 cursor-pointer'
      : 'border-sky-500/30 bg-sky-500/[0.11] text-foreground hover:border-primary/50 hover:bg-primary/15 cursor-pointer'
  }
  if (part.role === 'prefix') {
    return isSelected
      ? 'border-sky-400/60 bg-sky-500/20 text-foreground ring-1 ring-sky-400/40 cursor-pointer'
      : 'border-sky-500/22 bg-sky-500/[0.08] text-foreground hover:border-sky-400/45 cursor-pointer'
  }
  if (part.role === 'suffix') {
    return isSelected
      ? 'border-emerald-400/60 bg-emerald-500/20 text-foreground ring-1 ring-emerald-400/40 cursor-pointer'
      : 'border-emerald-500/25 bg-emerald-500/[0.09] text-foreground hover:border-emerald-400/45 cursor-pointer'
  }
  return 'border-line-soft bg-contrast/[0.05] text-muted-foreground'
}

const hasRootData = computed(
  () =>
    !!(
      props.word.root &&
      (props.word.root.hl ||
        props.word.root.pre ||
        props.word.root.root ||
        props.word.root.suf ||
        props.word.root.mem)
    )
)
const hasFamData = computed(() => (props.word.fam?.length || 0) > 0)
const hasSynData = computed(() => (props.word.syn?.length || 0) > 0)

const tabItems = computed<Array<{ value: DetailTab; label: string }>>(() => {
  const list: Array<{ value: DetailTab; label: string }> = [
    { value: 'senses', label: '总览' },
    { value: 'ex', label: examples.value.length ? `例句 ${examples.value.length}` : '例句' }
  ]
  if (collocations.value.length) {
    list.push({ value: 'phr', label: `搭配 ${collocations.value.length}` })
  }
  if (hasRootData.value) list.push({ value: 'root', label: '词根' })
  if (hasFamData.value) list.push({ value: 'fam', label: '派生' })
  if (hasSynData.value || confuseWords.value.length) {
    list.push({ value: 'syn', label: hasSynData.value ? '近义' : '易混' })
  }
  if (props.aiConfig?.enabled) list.push({ value: 'ai', label: 'AI 精讲' })
  return list
})

const tabGridClass = computed(() => {
  const len = tabItems.value.length
  if (len <= 2) return 'grid-cols-2'
  if (len === 3) return 'grid-cols-3'
  if (len === 4) return 'grid-cols-4'
  if (len === 5) return 'grid-cols-5'
  if (len === 6) return 'grid-cols-6'
  return 'grid-cols-7'
})

watch(tabItems, (items) => {
  if (!items.some((t) => t.value === props.tab)) {
    emit('update:tab', 'senses')
  }
})

const fallbackExample = computed(() => {
  const raw = props.word.root?.ex || ''
  if (!raw) return null
  const [en, ...zh] = raw.split('\n')
  return { en, zh: zh.join(' ') }
})

function hasValidStill(img?: string): boolean {
  return !!img && img !== '*' && img.includes('/')
}

function playExampleAudio(ex: { u?: string; e: string }, key: string): void {
  if (ex.u) {
    const url = /^(https?:\/\/|local-audio:\/\/)/i.test(ex.u)
      ? ex.u
      : `https://hwstatic.beingfine.cn${ex.u}`
    emit('playUrl', url, key, ex.e)
  } else {
    emit('speak', ex.e, key)
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="px-4 pt-2">
      <Tabs :model-value="tab" @update:model-value="(val) => emit('update:tab', val as DetailTab)">
        <TabsList class="grid w-full bg-contrast/[0.045] p-0.5" :class="tabGridClass">
          <TabsTrigger
            v-for="item in tabItems"
            :key="item.value"
            :value="item.value"
            :data-tab="item.value"
            class="px-1 py-1 text-[11px] data-[state=active]:bg-primary/18 data-[state=active]:text-primary"
          >
            {{ item.label }}
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>

    <div class="lexis-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
      <!-- Unified Overview Flow (Senses + Collocations + Example + Morphemes/Etymology + 3-Col Relations) -->
      <div v-if="tab === 'senses'" class="space-y-2.5">
        <!-- 1. Senses -->
        <div
          v-if="!word.senses?.length"
          class="rounded-xl border border-line-soft bg-contrast/[0.03] px-3 py-5 text-center text-xs text-muted-foreground"
        >
          {{ detail ? '该词条暂无释义（可查看例句或开启 AI 精讲补充）' : '正在加载词条释义…' }}
        </div>
        <div
          v-for="(s, idx) in word.senses || []"
          :key="idx"
          class="lexis-definition flex items-start gap-2.5 rounded-xl border border-line-soft bg-contrast/[0.03] px-3 py-2.5 transition-all"
        >
          <Badge variant="default" class="mt-0.5 min-w-[34px] justify-center font-serif italic">
            {{ s.p || '释义' }}
          </Badge>
          <span
            class="flex-1 text-[13.5px] leading-relaxed text-foreground/92 transition-all duration-200"
            :class="mode === 'recall' && !revealed ? 'blur-[6px] opacity-45 select-none' : ''"
          >
            {{ s.i }}
          </span>
        </div>

        <!-- Recall reveal gate -->
        <div
          v-if="mode === 'recall' && !revealed"
          class="flex flex-col items-center gap-2.5 pt-3 text-center"
        >
          <p class="text-[11.5px] text-muted-foreground">先在脑海回忆词义，再揭晓答案</p>
          <Button variant="soft" size="sm" data-act="reveal" class="px-5" @click="emit('reveal')">
            <Eye class="h-3.5 w-3.5" />
            看答案
            <kbd class="ml-1 rounded bg-primary/20 px-1 py-0.5 text-[9.5px] font-mono">Space</kbd>
          </Button>
        </div>

        <!-- Rich flow sections (shown in Browse mode or after Recall reveal) -->
        <template v-else-if="showFullOverview">
          <!-- 2. Fixed Collocations -->
          <div
            v-if="collocations.length"
            data-section="collocations"
            class="rounded-xl border border-line-soft bg-contrast/[0.03] px-3 py-2.5"
          >
            <div class="mb-1.5 flex items-center justify-between gap-2">
              <button
                type="button"
                class="flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                @click="collocations.length > 2 && (phrasesExpanded = !phrasesExpanded)"
              >
                <span>固定搭配</span>
                <ChevronsUpDown v-if="collocations.length > 2" class="h-3 w-3 opacity-70" />
              </button>
              <button
                v-if="collocations.length > 2"
                type="button"
                class="text-[10.5px] text-muted-foreground/80 transition-colors hover:text-primary cursor-pointer"
                @click="phrasesExpanded = !phrasesExpanded"
              >
                {{ phrasesExpanded ? '收起' : `全部 ${collocations.length}` }}
              </button>
            </div>
            <div class="space-y-1.5">
              <div
                v-for="(c, ci) in visibleCollocations"
                :key="ci"
                class="flex items-baseline justify-between gap-2"
              >
                <div class="min-w-0 flex-1 text-[12.5px] leading-snug">
                  <span class="font-semibold text-foreground/95">
                    <template v-for="(tok, sIdx) in tokenizeSentence(c.en, word.w)" :key="sIdx">
                      <span
                        v-if="tok.isWord"
                        class="rounded px-0.5 -mx-0.5 transition-colors cursor-pointer hover:bg-primary/20 hover:text-primary"
                        :class="
                          selectedToken === tok.text.toLowerCase()
                            ? 'bg-primary/20 text-primary'
                            : ''
                        "
                        @click.stop="onClickWordToken(tok.text)"
                        >{{ tok.text }}</span><span v-else>{{ tok.text }}</span>
                    </template>
                  </span>
                  <span v-if="c.cn" class="ml-1.5 text-[12px] text-muted-foreground">{{
                    c.cn
                  }}</span>
                </div>
                <button
                  type="button"
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground/75 transition-colors hover:bg-primary/15 hover:text-primary cursor-pointer"
                  :class="
                    playingKey === `ov-phr:${word.id}:${ci}` ? 'bg-primary/20 text-primary' : ''
                  "
                  title="朗读搭配"
                  @click.stop="emit('speak', c.en, `ov-phr:${word.id}:${ci}`)"
                >
                  <Square
                    v-if="playingKey === `ov-phr:${word.id}:${ci}`"
                    class="h-2.5 w-2.5 fill-current"
                  />
                  <Volume2 v-else class="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>

          <!-- 3. Featured Example(s) -->
          <div
            v-if="examples.length || fallbackExample"
            data-section="overview-examples"
            class="rounded-xl border border-line-soft bg-contrast/[0.03] px-3 py-2.5"
          >
            <div class="mb-1.5 flex items-center justify-between gap-2">
              <button
                type="button"
                class="flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                @click="examples.length > 1 && (examplesExpanded = !examplesExpanded)"
              >
                <span>例句</span>
                <ChevronsUpDown v-if="examples.length > 1" class="h-3 w-3 opacity-70" />
              </button>
              <button
                v-if="examples.length > 1"
                type="button"
                class="text-[10.5px] text-muted-foreground/80 transition-colors hover:text-primary cursor-pointer"
                @click="examplesExpanded = !examplesExpanded"
              >
                {{ examplesExpanded ? '收起' : `全部 ${examples.length} 条` }}
              </button>
            </div>

            <div v-if="examples.length" class="space-y-2.5">
              <div
                v-for="(x, xi) in visibleExamples"
                :key="xi"
                class="flex items-start gap-2"
                :class="xi > 0 ? 'border-t border-line-soft pt-2' : ''"
              >
                <button
                  type="button"
                  class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/[0.08] text-primary transition-colors hover:bg-primary/20 cursor-pointer"
                  :class="
                    playingKey === `ov-ex:${word.id}:${xi}`
                      ? 'bg-primary/25 ring-1 ring-primary/45'
                      : ''
                  "
                  :title="x.u ? '播放原声例句' : '朗读例句'"
                  @click.stop="playExampleAudio(x, `ov-ex:${word.id}:${xi}`)"
                >
                  <Square
                    v-if="playingKey === `ov-ex:${word.id}:${xi}`"
                    class="h-2.5 w-2.5 fill-current"
                  />
                  <Volume2 v-else class="h-3 w-3" />
                </button>
                <div class="min-w-0 flex-1">
                  <p class="text-[12.5px] leading-relaxed text-foreground/92">
                    <template v-for="(tok, sIdx) in tokenizeSentence(x.e, word.w)" :key="sIdx">
                      <span
                        v-if="tok.isWord"
                        class="rounded px-0.5 -mx-0.5 transition-colors cursor-pointer hover:bg-primary/20 hover:text-primary"
                        :class="[
                          tok.isTarget ? 'font-semibold text-primary' : '',
                          selectedToken === tok.text.toLowerCase()
                            ? 'bg-primary/25 text-primary underline decoration-primary/70 underline-offset-2'
                            : ''
                        ]"
                        title="点击查词并播放发音"
                        @click.stop="onClickWordToken(tok.text)"
                        >{{ tok.text }}</span><span v-else>{{ tok.text }}</span>
                    </template>
                  </p>
                  <p v-if="x.c" class="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
                    {{ x.c }}
                  </p>
                </div>
              </div>
            </div>

            <div v-else-if="fallbackExample" class="flex items-start gap-2">
              <button
                type="button"
                class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/[0.08] text-primary transition-colors hover:bg-primary/20 cursor-pointer"
                title="朗读例句"
                @click.stop="emit('speak', fallbackExample.en, `ov-fb:${word.id}`)"
              >
                <Volume2 class="h-3 w-3" />
              </button>
              <div class="min-w-0 flex-1">
                <p class="text-[12.5px] leading-relaxed text-foreground/92">
                  {{ fallbackExample.en }}
                </p>
                <p v-if="fallbackExample.zh" class="mt-0.5 text-[11.5px] text-muted-foreground">
                  {{ fallbackExample.zh }}
                </p>
              </div>
            </div>
          </div>

          <!-- 4. Morpheme Breakdown Blocks + Etymology + Interactive Root Tree -->
          <div
            v-if="morphemeParts.length || etymologyText"
            data-section="morphemes"
            class="rounded-xl border border-line-soft bg-contrast/[0.03] px-3 py-2.5"
          >
            <div v-if="morphemeParts.length" class="space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div
                  class="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground"
                >
                  <span>构词拆分</span>
                  <span class="text-[10px] font-normal opacity-75">（点击词根看关联词）</span>
                </div>
                <Badge
                  v-if="cachedAiNote?.structured?.morphemes?.length"
                  variant="default"
                  class="px-1.5 py-0 text-[9.5px]"
                >
                  AI
                </Badge>
              </div>

              <div class="flex flex-wrap items-center gap-1.5">
                <template v-for="(part, pi) in morphemeParts" :key="pi">
                  <span v-if="pi > 0" class="text-[11px] font-medium text-muted-foreground/65"
                    >+</span
                  >
                  <button
                    type="button"
                    class="flex flex-col items-center rounded-lg border px-2.5 py-1 text-center transition-all"
                    :class="morphemeChipClass(part)"
                    :disabled="part.role === 'connector'"
                    :title="
                      part.role === 'connector'
                        ? '连接元音'
                        : `点击查看含「${part.text}」的同源关联词`
                    "
                    @click="toggleRootTree(part)"
                  >
                    <span class="font-mono text-[12px] font-bold leading-tight tracking-tight">
                      {{ part.text }}
                    </span>
                    <span class="mt-0.5 text-[9.5px] leading-tight text-muted-foreground">
                      {{ part.meaning }}
                    </span>
                  </button>
                </template>
                <template v-if="morphemeSummary">
                  <span class="text-[11px] text-muted-foreground/70">→</span>
                  <span
                    class="rounded-lg border border-primary/25 bg-primary/[0.1] px-2 py-1 text-[11px] font-semibold text-primary"
                  >
                    {{ morphemeSummary }}
                  </span>
                </template>
              </div>
            </div>

            <!-- Interactive Root Tree Panel (expanded on clicking any root/affix chip) -->
            <div
              v-if="activeRootInfo"
              data-section="root-tree"
              class="mt-2.5 rounded-lg border border-primary/25 bg-primary/[0.06] px-2.5 py-2"
            >
              <div class="mb-1.5 flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                  <Network class="h-3 w-3 shrink-0" />
                  <span>词根树 · {{ activeRootInfo.token }}</span>
                  <span v-if="activeRootInfo.meaning" class="font-normal text-muted-foreground">
                    {{ activeRootInfo.meaning }}
                  </span>
                </div>
                <button
                  type="button"
                  class="rounded p-0.5 text-muted-foreground hover:bg-contrast/10 hover:text-foreground cursor-pointer"
                  title="收起词根树"
                  @click="selectedRootToken = null"
                >
                  <X class="h-3 w-3" />
                </button>
              </div>
              <div v-if="rootRelatedWords.length" class="flex flex-wrap gap-1.5">
                <button
                  v-for="rw in rootRelatedWords"
                  :key="rw.word"
                  type="button"
                  class="inline-flex items-center gap-1 rounded-md border border-line-soft bg-contrast/[0.04] px-2 py-1 text-left text-[11px] transition-colors hover:border-primary/40 hover:bg-primary/12 cursor-pointer"
                  @click="onClickWordToken(rw.word)"
                >
                  <span class="font-semibold text-sky-300">{{ rw.word }}</span>
                  <span
                    v-if="rw.meaning"
                    class="max-w-[110px] truncate text-[10px] text-muted-foreground"
                  >
                    {{ rw.meaning }}
                  </span>
                  <Volume2 class="h-2.5 w-2.5 shrink-0 text-muted-foreground/70" />
                </button>
              </div>
              <p v-else class="text-[11px] text-muted-foreground">
                当前词书中暂未找到其他共享「{{ activeRootInfo.token }}」词根的词条
              </p>
            </div>

            <!-- Etymology summary -->
            <p
              v-if="etymologyText"
              class="text-[11.5px] leading-relaxed text-muted-foreground"
              :class="morphemeParts.length ? 'mt-2 border-t border-line-soft pt-2' : ''"
            >
              <span class="font-medium text-foreground/75">词源：</span>
              <template v-for="(tok, sIdx) in tokenizeSentence(etymologyText, word.w)" :key="sIdx">
                <span
                  v-if="tok.isWord"
                  class="rounded px-0.5 -mx-0.5 transition-colors cursor-pointer hover:bg-primary/20 hover:text-primary"
                  :class="
                    selectedToken === tok.text.toLowerCase() ? 'bg-primary/20 text-primary' : ''
                  "
                  @click.stop="onClickWordToken(tok.text)"
                  >{{ tok.text }}</span><span v-else>{{ tok.text }}</span>
              </template>
            </p>
          </div>

          <!-- 5. Derivatives / Synonyms / Antonyms (Blue / Green / Amber adaptive 1-3 col card) -->
          <div
            v-if="relationColumnsCount > 0"
            data-section="word-relations"
            class="rounded-xl border border-line-soft bg-contrast/[0.03] px-3 py-2.5"
          >
            <div class="grid gap-3" :class="relationGridClass">
              <!-- Column 1: Derivatives (Sky Blue) -->
              <div v-if="derivativesList.length" class="min-w-0 space-y-2">
                <div class="text-[10.5px] font-medium text-muted-foreground">派生词</div>
                <div class="space-y-1.5">
                  <div v-for="(d, di) in derivativesList" :key="di" class="min-w-0">
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        class="truncate text-[12.5px] font-semibold text-sky-300 hover:underline cursor-pointer"
                        @click.stop="onClickWordToken(d.word)"
                      >
                        {{ d.word }}
                      </button>
                      <button
                        type="button"
                        class="shrink-0 text-sky-300/75 transition-colors hover:text-sky-300 cursor-pointer"
                        title="发音"
                        @click.stop="emit('speak', d.word, `rel-der:${d.word}`)"
                      >
                        <Volume2 class="h-3 w-3" />
                      </button>
                    </div>
                    <div
                      v-if="d.pos || d.meaning"
                      class="mt-0.5 flex items-baseline gap-1 text-[11px] leading-snug text-muted-foreground"
                    >
                      <span
                        v-if="d.pos"
                        class="shrink-0 rounded bg-contrast/[0.08] px-1 py-0 text-[9.5px] font-serif italic text-foreground/75"
                      >
                        {{ d.pos }}
                      </span>
                      <span class="line-clamp-2">{{ d.meaning }}</span>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Column 2: Synonyms (Emerald Green) -->
              <div
                v-if="synonymsList.length"
                class="min-w-0 space-y-2"
                :class="derivativesList.length ? 'border-l border-line-soft pl-2.5' : ''"
              >
                <div class="text-[10.5px] font-medium text-muted-foreground">近义</div>
                <div class="space-y-1.5">
                  <div v-for="(sy, si) in synonymsList" :key="si" class="min-w-0">
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        class="truncate text-[12.5px] font-semibold text-emerald-300 hover:underline cursor-pointer"
                        @click.stop="onClickWordToken(sy.word)"
                      >
                        {{ sy.word }}
                      </button>
                      <button
                        type="button"
                        class="shrink-0 text-emerald-300/75 transition-colors hover:text-emerald-300 cursor-pointer"
                        title="发音"
                        @click.stop="emit('speak', sy.word, `rel-syn:${sy.word}`)"
                      >
                        <Volume2 class="h-3 w-3" />
                      </button>
                    </div>
                    <p
                      v-if="sy.meaning"
                      class="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground"
                    >
                      {{ sy.meaning }}
                    </p>
                  </div>
                </div>
              </div>

              <!-- Column 3: Antonyms (Amber Orange) -->
              <div
                v-if="antonymsList.length"
                class="min-w-0 space-y-2"
                :class="
                  derivativesList.length || synonymsList.length
                    ? 'border-l border-line-soft pl-2.5'
                    : ''
                "
              >
                <div class="text-[10.5px] font-medium text-muted-foreground">反义</div>
                <div class="space-y-1.5">
                  <div v-for="(an, ai) in antonymsList" :key="ai" class="min-w-0">
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        class="truncate text-[12.5px] font-semibold text-amber-300 hover:underline cursor-pointer"
                        @click.stop="onClickWordToken(an.word)"
                      >
                        {{ an.word }}
                      </button>
                      <button
                        type="button"
                        class="shrink-0 text-amber-300/75 transition-colors hover:text-amber-300 cursor-pointer"
                        title="发音"
                        @click.stop="emit('speak', an.word, `rel-ant:${an.word}`)"
                      >
                        <Volume2 class="h-3 w-3" />
                      </button>
                    </div>
                    <p
                      v-if="an.meaning"
                      class="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground"
                    >
                      {{ an.meaning }}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 6. Confusable Words (Compact pills) -->
          <div
            v-if="confuseWords.length"
            class="flex flex-wrap items-center gap-1.5 rounded-xl border border-line-soft bg-contrast/[0.025] px-3 py-2"
          >
            <span class="text-[10.5px] font-medium text-muted-foreground">易混：</span>
            <button
              v-for="cw in confuseWords.slice(0, 6)"
              :key="cw"
              type="button"
              class="inline-flex items-center gap-1 rounded-full border border-line-soft bg-contrast/[0.04] px-2 py-0.5 font-mono text-[11px] text-foreground/88 transition-colors hover:border-primary/40 hover:text-primary cursor-pointer"
              @click.stop="onClickWordToken(cw)"
            >
              {{ cw }}
              <Volume2 class="h-2.5 w-2.5 opacity-65" />
            </button>
          </div>

          <!-- 7. Subtle One-Click AI Enrich Trigger (when AI is enabled & structured data not yet cached) -->
          <div v-if="aiConfig?.enabled && !hasStructuredAi" class="flex justify-center pt-0.5">
            <button
              type="button"
              :disabled="aiEnrichLoading"
              class="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/[0.07] px-3 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/15 disabled:opacity-60 cursor-pointer"
              @click="quickEnrichWithAi"
            >
              <Loader2 v-if="aiEnrichLoading" class="h-3 w-3 animate-spin" />
              <Sparkles v-else class="h-3 w-3" />
              <span>{{
                aiEnrichLoading ? '正在生成构词、词源与近反义…' : 'AI 补全构词拆分、词源与近反义'
              }}</span>
            </button>
          </div>
        </template>
      </div>

      <!-- Examples (Full List) -->
      <div v-else-if="tab === 'ex'" class="space-y-2.5">
        <template v-if="examples.length">
          <Card
            v-for="(x, i) in examples"
            :key="i"
            class="relative overflow-hidden p-3 transition-colors hover:border-contrast/15"
          >
            <img
              v-if="showExampleImage && hasValidStill(x.i)"
              :src="`https://hwstatic.beingfine.cn/${x.i}`"
              :alt="x.b || word.w"
              loading="lazy"
              class="mb-2.5 h-24 w-full rounded-lg object-cover opacity-90"
            />
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div
                  v-if="x.b"
                  class="mb-1.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-primary/90"
                >
                  <Film class="h-3 w-3 shrink-0" />
                  <span class="truncate">{{ x.b }}</span>
                </div>
                <p class="text-[13px] leading-relaxed text-foreground/95">
                  <template v-for="(tok, sIdx) in tokenizeSentence(x.e, word.w)" :key="sIdx">
                    <span
                      v-if="tok.isWord"
                      class="rounded px-0.5 -mx-0.5 transition-colors cursor-pointer hover:bg-primary/20 hover:text-primary"
                      :class="[
                        tok.isTarget ? 'font-semibold text-primary' : '',
                        selectedToken === tok.text.toLowerCase()
                          ? 'bg-primary/25 text-primary underline decoration-primary/70 underline-offset-2'
                          : ''
                      ]"
                      title="点击查词并播放发音"
                      @click.stop="onClickWordToken(tok.text)"
                    >
                      {{ tok.text }}
                    </span>
                    <span v-else>{{ tok.text }}</span>
                  </template>
                </p>
                <p v-if="x.c" class="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {{ x.c }}
                </p>
              </div>
              <Button
                v-if="x.u || x.e"
                variant="outline"
                size="icon"
                class="h-7 w-7 shrink-0 rounded-full border-primary/30 text-primary hover:bg-primary/20"
                :class="
                  playingKey === `ex:${word.id}:${i}` ? 'bg-primary/25 ring-1 ring-primary/50' : ''
                "
                :title="x.u ? '播放原声例句' : '朗读例句'"
                @click="playExampleAudio(x, `ex:${word.id}:${i}`)"
              >
                <Square v-if="playingKey === `ex:${word.id}:${i}`" class="h-3 w-3 fill-current" />
                <Volume2 v-else class="h-3.5 w-3.5" />
              </Button>
            </div>
          </Card>
          <p class="pt-0.5 text-center text-[10.5px] text-muted-foreground/75">
            点击例句任意单词可查词发音 · 共 {{ examples.length }} 条 · 语速 {{ exRate }}×
          </p>
        </template>

        <template v-else-if="fallbackExample">
          <Card class="border-l-2 border-l-primary/70 p-3">
            <p class="text-[13px] leading-relaxed text-foreground/92">
              <template
                v-for="(tok, sIdx) in tokenizeSentence(fallbackExample.en, word.w)"
                :key="sIdx"
              >
                <span
                  v-if="tok.isWord"
                  class="rounded px-0.5 -mx-0.5 transition-colors cursor-pointer hover:bg-primary/20 hover:text-primary"
                  :class="[
                    tok.isTarget ? 'font-semibold text-primary' : '',
                    selectedToken === tok.text.toLowerCase()
                      ? 'bg-primary/25 text-primary underline decoration-primary/70 underline-offset-2'
                      : ''
                  ]"
                  title="点击查词并播放发音"
                  @click.stop="onClickWordToken(tok.text)"
                >
                  {{ tok.text }}
                </span>
                <span v-else>{{ tok.text }}</span>
              </template>
            </p>
            <p v-if="fallbackExample.zh" class="mt-1 text-xs text-muted-foreground">
              {{ fallbackExample.zh }}
            </p>
            <Button
              variant="soft"
              size="xs"
              class="mt-2.5"
              @click="emit('speak', fallbackExample.en, `tts:${word.id}`)"
            >
              <Volume2 class="h-3 w-3" />
              朗读例句
            </Button>
          </Card>
        </template>

        <div
          v-else-if="detailLoading"
          class="flex items-center justify-center gap-1.5 py-8 text-xs text-muted-foreground"
        >
          <span
            class="h-3 w-3 animate-spin rounded-full border-2 border-primary/40 border-t-primary"
          />
          <span>正在加载双语例句…</span>
        </div>
        <div v-else class="py-8 text-center text-xs text-muted-foreground">该词暂无例句</div>
      </div>

      <!-- Phrases (Full List) -->
      <div v-else-if="tab === 'phr'" class="space-y-2">
        <template v-if="collocations.length">
          <Card
            v-for="(p, i) in collocations"
            :key="i"
            class="flex items-center justify-between gap-2.5 px-3 py-2.5 hover:border-contrast/15"
          >
            <div class="min-w-0 flex-1">
              <p class="text-[13px] font-medium text-foreground/95">
                <template v-for="(tok, sIdx) in tokenizeSentence(p.en, word.w)" :key="sIdx">
                  <span
                    v-if="tok.isWord"
                    class="rounded px-0.5 -mx-0.5 transition-colors cursor-pointer hover:bg-primary/20 hover:text-primary"
                    :class="[
                      tok.isTarget ? 'font-semibold text-primary' : '',
                      selectedToken === tok.text.toLowerCase()
                        ? 'bg-primary/25 text-primary underline decoration-primary/70 underline-offset-2'
                        : ''
                    ]"
                    title="点击查词并播放发音"
                    @click.stop="onClickWordToken(tok.text)"
                  >
                    {{ tok.text }}
                  </span>
                  <span v-else>{{ tok.text }}</span>
                </template>
              </p>
              <p v-if="p.cn" class="mt-0.5 text-xs text-muted-foreground">{{ p.cn }}</p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <Button
                variant="outline"
                size="icon-sm"
                class="rounded-full border-primary/30 text-primary hover:bg-primary/20"
                :class="
                  playingKey === `phr-tts:${word.id}:${i}`
                    ? 'bg-primary/25 ring-1 ring-primary/50'
                    : ''
                "
                :title="`朗读词组 (${accent})`"
                @click="emit('speak', p.en, `phr-tts:${word.id}:${i}`)"
              >
                <Square
                  v-if="playingKey === `phr-tts:${word.id}:${i}`"
                  class="h-2.5 w-2.5 fill-current"
                />
                <Volume2 v-else class="h-3 w-3" />
              </Button>
              <Button
                v-if="p.fid"
                variant="ghost"
                size="icon-sm"
                class="rounded-full text-muted-foreground hover:bg-contrast/10 hover:text-primary"
                :class="playingKey === `phr-ex:${word.id}:${i}` ? 'bg-primary/20 text-primary' : ''"
                title="播放含该词组的影视原声例句"
                @click="
                  emit(
                    'playUrl',
                    `https://hwstatic.beingfine.cn/sentence/audio/${p.fid}.mp3`,
                    `phr-ex:${word.id}:${i}`,
                    p.en
                  )
                "
              >
                <Square
                  v-if="playingKey === `phr-ex:${word.id}:${i}`"
                  class="h-2.5 w-2.5 fill-current"
                />
                <Film v-else class="h-3 w-3" />
              </Button>
            </div>
          </Card>
          <p class="pt-0.5 text-center text-[10.5px] text-muted-foreground/75">
            点击词组任意单词可查词发音 · 共 {{ collocations.length }} 条
          </p>
        </template>
        <div v-else class="py-8 text-center text-xs text-muted-foreground">该词暂无词组搭配</div>
      </div>

      <!-- Word Root -->
      <div v-else-if="tab === 'root'" class="space-y-2">
        <template
          v-if="
            word.root &&
            (word.root.hl || word.root.pre || word.root.root || word.root.suf || word.root.mem)
          "
        >
          <Card v-if="rootHlSegments.length" class="px-3.5 py-2.5">
            <div class="text-[10.5px] text-muted-foreground">结构拆分</div>
            <div class="mt-1 font-mono text-base tracking-wide text-foreground">
              <template v-for="(seg, i) in rootHlSegments" :key="i">
                <span v-if="seg.highlight" class="font-bold text-primary">{{ seg.text }}</span>
                <span v-else>{{ seg.text }}</span>
              </template>
            </div>
          </Card>

          <Card v-if="word.root.pre" class="flex items-start gap-2.5 px-3 py-2.5">
            <Badge variant="info" class="mt-0.5 shrink-0">前缀</Badge>
            <span class="text-xs leading-relaxed text-foreground/90">{{ word.root.pre }}</span>
          </Card>

          <Card v-if="word.root.root" class="flex items-start gap-2.5 px-3 py-2.5">
            <Badge variant="default" class="mt-0.5 shrink-0">词根</Badge>
            <span class="text-xs leading-relaxed text-foreground/90">{{ word.root.root }}</span>
          </Card>

          <Card v-if="word.root.suf" class="flex items-start gap-2.5 px-3 py-2.5">
            <Badge variant="success" class="mt-0.5 shrink-0">后缀</Badge>
            <span class="text-xs leading-relaxed text-foreground/90">{{ word.root.suf }}</span>
          </Card>

          <Card v-if="word.root.mem" class="border-primary/25 bg-primary/[0.07] px-3 py-2.5">
            <div class="mb-1 text-[10.5px] font-medium text-primary">词源记忆</div>
            <p class="text-xs leading-relaxed text-foreground/90">{{ word.root.mem }}</p>
          </Card>
        </template>
        <div v-else class="py-8 text-center text-xs text-muted-foreground">
          该词暂无词根拆解数据
        </div>
      </div>

      <!-- Word Family -->
      <div v-else-if="tab === 'fam'" class="space-y-2">
        <template v-if="word.fam?.length">
          <Card
            v-for="(f, i) in word.fam"
            :key="i"
            class="flex items-center justify-between gap-2 px-3 py-2.5 hover:border-contrast/15"
          >
            <div class="min-w-0 flex-1">
              <div class="text-[13px] font-semibold text-primary">{{ f.w }}</div>
              <div class="mt-0.5 text-xs text-foreground/85">{{ f.i }}</div>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              class="shrink-0"
              title="朗读派生词"
              @click="emit('speak', f.w, `fam:${f.w}`)"
            >
              <Volume2 class="h-3.5 w-3.5" />
            </Button>
          </Card>
        </template>
        <div v-else class="py-8 text-center text-xs text-muted-foreground">暂无派生词记录</div>
      </div>

      <!-- AI Deep Word Lab & Micro Sentence -->
      <AiWordLabTab
        v-else-if="tab === 'ai' && aiConfig?.enabled"
        :word="word"
        :detail="detail"
        :ai-config="aiConfig"
        :accent="accent"
        :playing-key="playingKey"
        :register-esc-handler="registerEscHandler"
        @speak="(text, key, lemma, acc) => emit('speak', text, key, lemma, acc)"
        @open-ai-settings="emit('openAiSettings')"
      />

      <!-- Synonyms & Confusable -->
      <div v-else class="space-y-3">
        <div v-if="word.syn?.length" class="space-y-2">
          <div class="text-[11px] font-medium text-muted-foreground">近义表达</div>
          <Card v-for="(s, i) in word.syn" :key="i" class="flex items-center gap-2.5 px-3 py-2">
            <Badge variant="default" class="font-serif italic">{{ s.pos }}</Badge>
            <span class="text-xs text-foreground/90">{{ s.i }}</span>
          </Card>
        </div>

        <div v-if="confuseWords.length" class="space-y-2">
          <div class="text-[11px] font-medium text-muted-foreground">形近 / 易混词（点击发音）</div>
          <div class="flex flex-wrap gap-1.5">
            <Button
              v-for="cw in confuseWords"
              :key="cw"
              variant="outline"
              size="xs"
              class="rounded-full font-mono text-[11.5px]"
              @click="emit('speak', cw, `confuse:${cw}`)"
            >
              <Volume2 class="h-3 w-3 text-primary/80" />
              {{ cw }}
            </Button>
          </div>
        </div>

        <div
          v-if="!word.syn?.length && !confuseWords.length"
          class="rounded-lg bg-contrast/[0.03] px-3 py-6 text-center text-xs text-muted-foreground"
        >
          该词暂无形近或易混词
        </div>
      </div>

      <!-- Tap-to-lookup mini dictionary popover (shared across Overview, Examples & Phrases) -->
      <WordLookupPopover
        v-if="tab === 'senses' || tab === 'ex' || tab === 'phr'"
        class="mt-2.5"
        :looked-up="lookedUp"
        :loading="lookupLoading"
        @close="closeLookup"
        @speak="(text, key, lemma, acc) => emit('speak', text, key, lemma, acc)"
      />
    </div>
  </div>
</template>
