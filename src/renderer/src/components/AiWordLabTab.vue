<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { BookmarkPlus, PenLine, RefreshCw, Send, Sparkles, Square, Trash2 } from '@lucide/vue'
import type {
  AccentType,
  AiConfig,
  AiWordNote,
  DictLookupResult,
  WordDetail,
  WordItem
} from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Card } from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'
import { useAiStream } from '@renderer/composables/useAiStream'
import AiMarkdownView from './AiMarkdownView.vue'
import WordLookupPopover from './WordLookupPopover.vue'

const props = defineProps<{
  word: WordItem
  detail: WordDetail | null
  aiConfig: AiConfig
  accent: AccentType
  playingKey?: string | null
  registerEscHandler?: (fn: () => boolean) => () => void
}>()

const emit = defineEmits<{
  speak: [text: string, key: string, lemma?: string, accentOverride?: AccentType]
  openAiSettings: []
}>()

const note = ref<AiWordNote | null>(null)
const loadingCache = ref(false)
const sentenceInput = ref('')
const lastReviewedInput = ref('')
const lastFeedback = ref('')
const savedHint = ref(false)
const lookedUp = ref<DictLookupResult | null>(null)
const lookupLoading = ref(false)
const selectedToken = ref<string | null>(null)

const noteStream = useAiStream('word-note')
const sentStream = useAiStream('sentence-review')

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
      return false
    })
  }
})

onUnmounted(() => {
  unregisterEsc?.()
})

async function onClickWord(raw: string): Promise<void> {
  const clean = raw.trim()
  if (!clean) return
  const low = clean.toLowerCase()
  selectedToken.value = low
  lookedUp.value = { query: clean, word: clean, us: '', uk: '', senses: [] }
  lookupLoading.value = true
  emit('speak', clean, `ai-tap:${low}`)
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

function onSpeakSentence(text: string, key: string): void {
  emit('speak', text, key)
}

const displayNoteText = computed(() => {
  if (noteStream.streaming.value || noteStream.text.value) return noteStream.text.value
  return note.value?.raw || ''
})

const displayFeedbackText = computed(() => {
  if (sentStream.streaming.value || sentStream.text.value) return sentStream.text.value
  return lastFeedback.value
})

async function loadCacheForWord(wordText: string): Promise<void> {
  noteStream.cancel()
  sentStream.cancel()
  closeLookup()
  noteStream.text.value = ''
  noteStream.error.value = ''
  sentStream.text.value = ''
  sentStream.error.value = ''
  lastFeedback.value = ''
  lastReviewedInput.value = ''
  sentenceInput.value = ''
  savedHint.value = false

  loadingCache.value = true
  try {
    const cached = await window.api.aiGetWordNote(wordText)
    if (props.word.w !== wordText) return
    note.value = cached
    if (!cached?.raw && props.aiConfig.enabled && props.aiConfig.autoGenerateWordTab) {
      void generateNote(false)
    }
  } finally {
    loadingCache.value = false
  }
}

watch(
  () => props.word.w,
  (w) => {
    if (w) void loadCacheForWord(w)
  },
  { immediate: true }
)

async function generateNote(force = false): Promise<void> {
  const targetWord = props.word.w
  if (!targetWord) return
  const reqId = noteStream.begin('word-note')
  const plainSenses = (props.word.senses || props.detail?.senses || []).map((s) => ({
    p: String(s.p || ''),
    i: String(s.i || '')
  }))
  const plainConfuse = (props.detail?.confuse || []).map((c) => String(c))
  try {
    const res = await window.api.aiGenerateWordNote({
      requestId: reqId,
      word: targetWord,
      senses: plainSenses,
      confuse: plainConfuse,
      force
    })
    if (props.word.w !== targetWord || noteStream.activeRequestId.value !== reqId) return
    if (res.ok && res.note) {
      note.value = res.note
      noteStream.text.value = res.note.raw
      noteStream.finish(undefined, reqId)
    } else if (res.error && res.error !== '已取消') {
      noteStream.finish(res.error, reqId)
    } else {
      noteStream.finish(undefined, reqId)
    }
  } catch (err) {
    if (props.word.w !== targetWord || noteStream.activeRequestId.value !== reqId) return
    noteStream.finish(err instanceof Error ? err.message : String(err), reqId)
  }
}

async function submitSentence(): Promise<void> {
  const clean = sentenceInput.value.trim()
  if (!clean || sentStream.streaming.value) return
  const targetWord = props.word.w
  lastReviewedInput.value = clean
  lastFeedback.value = ''
  savedHint.value = false

  const reqId = sentStream.begin('sentence-review')
  const plainSenses = (props.word.senses || props.detail?.senses || []).map((s) => ({
    p: String(s.p || ''),
    i: String(s.i || '')
  }))
  try {
    const res = await window.api.aiReviewSentence({
      requestId: reqId,
      word: targetWord,
      senses: plainSenses,
      sentence: clean
    })
    if (props.word.w !== targetWord || sentStream.activeRequestId.value !== reqId) return
    if (res.ok && res.feedback) {
      lastFeedback.value = res.feedback
      sentStream.text.value = res.feedback
      sentStream.finish(undefined, reqId)
    } else if (res.error && res.error !== '已取消') {
      sentStream.finish(res.error, reqId)
    } else {
      sentStream.finish(undefined, reqId)
    }
  } catch (err) {
    if (props.word.w !== targetWord || sentStream.activeRequestId.value !== reqId) return
    sentStream.finish(err instanceof Error ? err.message : String(err), reqId)
  }
}

async function saveCurrentSentence(): Promise<void> {
  if (!lastReviewedInput.value || !displayFeedbackText.value) return
  const updated = await window.api.aiSaveWordSentence({
    word: props.word.w,
    input: lastReviewedInput.value,
    feedback: displayFeedbackText.value
  })
  if (updated) {
    note.value = updated
    savedHint.value = true
  }
}

async function removeSavedSentence(id: string): Promise<void> {
  const updated = await window.api.aiDeleteWordSentence({ word: props.word.w, id })
  if (updated) note.value = updated
}
</script>

<template>
  <div class="space-y-3" data-panel="ai-word-lab">
    <!-- Top action bar -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5 min-w-0">
        <Sparkles class="h-3.5 w-3.5 text-primary shrink-0" />
        <span class="text-xs font-semibold text-foreground truncate">AI 词条深度精讲</span>
        <Badge
          v-if="note?.raw && !noteStream.streaming.value"
          variant="secondary"
          class="text-[9.5px]"
        >
          已缓存
        </Badge>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <Button
          v-if="noteStream.streaming.value"
          variant="outline"
          size="xs"
          class="h-6 px-2 text-[10.5px]"
          @click="noteStream.cancel()"
        >
          <Square class="h-2.5 w-2.5 fill-current" />
          停止
        </Button>
        <Button
          v-else-if="displayNoteText"
          variant="ghost"
          size="xs"
          class="h-6 px-2 text-[10.5px] text-muted-foreground hover:text-foreground"
          title="重新生成并覆盖本机缓存"
          @click="generateNote(true)"
        >
          <RefreshCw class="h-3 w-3" />
          重生成
        </Button>
      </div>
    </div>

    <!-- Error banner -->
    <div
      v-if="noteStream.error.value"
      class="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300"
    >
      <span class="min-w-0 flex-1 break-words">{{ noteStream.error.value }}</span>
      <Button
        variant="ghost"
        size="xs"
        class="h-6 shrink-0 text-rose-200 hover:bg-rose-500/20"
        @click="emit('openAiSettings')"
      >
        检查配置
      </Button>
    </div>

    <!-- Empty prompt to generate -->
    <Card
      v-if="!displayNoteText && !noteStream.streaming.value && !loadingCache"
      class="space-y-2.5 border-primary/20 bg-primary/[0.05] p-3.5 text-center"
    >
      <p class="text-xs leading-relaxed text-foreground/88">
        按需生成「<strong class="text-primary">{{ word.w }}</strong
        >」的核心意象、词源拆解、同源词族、易混辨析与专属场景例句，生成后永久缓存在本机。
      </p>
      <Button
        variant="default"
        size="sm"
        class="w-full"
        data-act="ai-generate-word-note"
        @click="generateNote(false)"
      >
        <Sparkles class="h-3.5 w-3.5" />
        生成 AI 深度精讲
      </Button>
    </Card>

    <!-- Streamed / Cached Word Deep Note -->
    <AiMarkdownView
      v-if="displayNoteText || noteStream.streaming.value"
      :text="displayNoteText"
      :streaming="noteStream.streaming.value"
      :selected-word="selectedToken"
      :playing-key="playingKey"
      :sentence-audio-pattern="/场景例句/"
      @click-word="onClickWord"
      @speak-sentence="onSpeakSentence"
    />

    <p
      v-if="displayNoteText && !noteStream.streaming.value"
      class="text-center text-[10.5px] text-muted-foreground/75"
    >
      点击卡片中任意英文单词可查词并播放官方发音
    </p>

    <!-- Embedded 15s Micro Sentence Practice -->
    <Card class="space-y-2.5 border-contrast/[0.09] bg-contrast/[0.025] p-3">
      <div class="flex items-center justify-between">
        <span class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <PenLine class="h-3.5 w-3.5 text-primary" />
          15 秒微造句
        </span>
        <span class="text-[10px] text-muted-foreground">支持中英混写</span>
      </div>

      <div class="flex gap-1.5">
        <Input
          v-model="sentenceInput"
          type="text"
          data-act="ai-sentence-input"
          :placeholder="`用 ${word.w} 写半句话，AI 秒改地道表达…`"
          class="flex-1 text-xs"
          @keydown.enter="submitSentence"
        />
        <Button
          v-if="sentStream.streaming.value"
          variant="outline"
          size="icon-sm"
          class="h-8 w-8 shrink-0"
          title="停止生成"
          @click="sentStream.cancel()"
        >
          <Square class="h-3 w-3 fill-current" />
        </Button>
        <Button
          v-else
          variant="soft"
          size="icon-sm"
          class="h-8 w-8 shrink-0"
          data-act="ai-sentence-submit"
          :disabled="!sentenceInput.trim()"
          title="发送 AI 点评"
          @click="submitSentence"
        >
          <Send class="h-3.5 w-3.5" />
        </Button>
      </div>

      <p v-if="sentStream.error.value" class="text-[11px] text-rose-400">
        {{ sentStream.error.value }}
      </p>

      <div v-if="displayFeedbackText || sentStream.streaming.value" class="space-y-2 pt-0.5">
        <AiMarkdownView
          :text="displayFeedbackText"
          :streaming="sentStream.streaming.value"
          :selected-word="selectedToken"
          :playing-key="playingKey"
          :sentence-audio-pattern="/地道表达/"
          compact
          @click-word="onClickWord"
          @speak-sentence="onSpeakSentence"
        />
        <div
          v-if="!sentStream.streaming.value && displayFeedbackText"
          class="flex items-center justify-end gap-1.5"
        >
          <Button
            variant="outline"
            size="xs"
            class="h-6 px-2 text-[10.5px]"
            data-act="ai-save-sentence"
            :disabled="savedHint"
            @click="saveCurrentSentence"
          >
            <BookmarkPlus class="h-3 w-3 text-primary" />
            {{ savedHint ? '已收藏到本词笔记' : '收藏这条改写' }}
          </Button>
        </div>
      </div>

      <!-- Saved micro-sentences -->
      <div v-if="note?.savedSentences?.length" class="space-y-1.5 border-t border-line-soft pt-2">
        <div class="text-[10.5px] font-medium text-muted-foreground">
          已收藏造句（{{ note.savedSentences.length }}）
        </div>
        <div
          v-for="item in note.savedSentences"
          :key="item.id"
          class="rounded-lg border border-line-soft bg-well px-2.5 py-2 text-[11px] space-y-1"
        >
          <div class="flex items-start justify-between gap-2">
            <span class="font-medium text-foreground/92 break-words">{{ item.input }}</span>
            <button
              type="button"
              class="text-muted-foreground hover:text-rose-400 cursor-pointer shrink-0"
              title="删除收藏"
              @click="removeSavedSentence(item.id)"
            >
              <Trash2 class="h-3 w-3" />
            </button>
          </div>
          <p class="whitespace-pre-line text-[10.5px] leading-relaxed text-muted-foreground">
            {{ item.feedback }}
          </p>
        </div>
      </div>
    </Card>

    <!-- Tap-to-lookup mini dictionary popover (same as Examples tab) -->
    <WordLookupPopover
      :looked-up="lookedUp"
      :loading="lookupLoading"
      @close="closeLookup"
      @speak="(text, key, lemma, acc) => emit('speak', text, key, lemma, acc)"
    />
  </div>
</template>
