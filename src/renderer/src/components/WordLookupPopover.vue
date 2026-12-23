<script setup lang="ts">
import { computed, inject, ref, watch, type ComputedRef } from 'vue'
import { BookmarkCheck, BookmarkPlus, Cloud, Volume2, X } from '@lucide/vue'
import type { AccentType, DictLookupResult, DictLookupSource } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Card } from '@renderer/components/ui/card'

const props = defineProps<{
  lookedUp: DictLookupResult | null
  loading?: boolean
}>()

const emit = defineEmits<{
  close: []
  speak: [text: string, key: string, lemma?: string, accentOverride?: AccentType]
}>()

const SOURCE_LABELS: Record<DictLookupSource, string> = {
  book: '词书',
  'local-books': '本地词库',
  ecdict: 'ECDICT 离线',
  cloud: '云端词典',
  youdao: '有道词典'
}

const cloudSignedIn = inject<ComputedRef<boolean>>(
  'cloudSignedIn',
  computed(() => false)
)

const saving = ref(false)
const savedState = ref<'idle' | 'added' | 'exists'>('idle')
const cloudSaving = ref(false)
const cloudSavedState = ref<'idle' | 'added' | 'exists' | 'error'>('idle')
const cloudErrorMsg = ref('')

watch(
  () => props.lookedUp?.query,
  () => {
    savedState.value = 'idle'
    saving.value = false
    cloudSavedState.value = 'idle'
    cloudSaving.value = false
    cloudErrorMsg.value = ''
  }
)

async function addToLocalNotebook(): Promise<void> {
  if (!props.lookedUp || saving.value) return
  const targetQuery = props.lookedUp.query
  saving.value = true
  try {
    const res = await window.api.localAddWord({
      word: props.lookedUp.word || props.lookedUp.query,
      us: props.lookedUp.us,
      uk: props.lookedUp.uk,
      senses: (props.lookedUp.senses || []).map((s) => ({ p: s.p || '', i: s.i || '' }))
    })
    if (props.lookedUp?.query !== targetQuery) return
    if (res.ok) {
      savedState.value = res.added ? 'added' : 'exists'
    }
  } finally {
    if (props.lookedUp?.query === targetQuery) {
      saving.value = false
    }
  }
}

async function addToCloudNotebook(): Promise<void> {
  if (!props.lookedUp || cloudSaving.value) return
  const targetQuery = props.lookedUp.query
  cloudSaving.value = true
  cloudErrorMsg.value = ''
  try {
    const res = await window.api.cloudAddNewWord(props.lookedUp.word || props.lookedUp.query)
    if (props.lookedUp?.query !== targetQuery) return
    if (res.ok) {
      cloudSavedState.value = res.alreadyExists ? 'exists' : 'added'
    } else {
      cloudSavedState.value = 'error'
      cloudErrorMsg.value = res.error || '加入失败'
    }
  } finally {
    if (props.lookedUp?.query === targetQuery) {
      cloudSaving.value = false
    }
  }
}
</script>

<template>
  <Card
    v-if="lookedUp"
    data-panel="word-lookup-popover"
    class="lexis-popover sticky bottom-0 z-10 border-primary/35 bg-popover/96 p-3 shadow-xl backdrop-blur-md"
  >
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-sm font-bold text-foreground">{{ lookedUp.query }}</span>
          <span
            v-if="lookedUp.lemma && lookedUp.lemma !== lookedUp.query.toLowerCase()"
            class="text-[10.5px] text-muted-foreground"
          >
            → {{ lookedUp.word }}
          </span>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/12 px-1.5 py-0.5 font-mono text-[10.5px] text-primary hover:bg-primary/20 cursor-pointer"
            @click="emit('speak', lookedUp.query, `tap-uk:${lookedUp.query}`, lookedUp.lemma, 'UK')"
          >
            <span>英</span>
            <span v-if="lookedUp.uk || lookedUp.us">/{{ lookedUp.uk || lookedUp.us }}/</span>
            <Volume2 class="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-md border border-contrast/12 bg-contrast/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer"
            @click="emit('speak', lookedUp.query, `tap-us:${lookedUp.query}`, lookedUp.lemma, 'US')"
          >
            <span>美</span>
            <Volume2 class="h-2.5 w-2.5 text-primary" />
          </button>
          <span
            v-if="lookedUp.source"
            data-lookup-source="true"
            class="rounded bg-contrast/[0.06] px-1.5 py-0.5 text-[9.5px] text-muted-foreground/85"
          >
            {{ SOURCE_LABELS[lookedUp.source] }}
          </span>
          <button
            v-if="cloudSignedIn"
            type="button"
            data-act="popover-add-cloud-word"
            :disabled="cloudSaving || cloudSavedState === 'added' || cloudSavedState === 'exists'"
            class="inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer disabled:cursor-default"
            :class="
              cloudSavedState === 'added' || cloudSavedState === 'exists'
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                : cloudSavedState === 'error'
                  ? 'border-rose-400/40 bg-rose-500/15 text-rose-300'
                  : 'border-primary/30 bg-primary/10 text-primary hover:bg-primary/20'
            "
            :title="cloudErrorMsg || '同步加入云端默认生词本'"
            @click="addToCloudNotebook"
          >
            <BookmarkCheck
              v-if="cloudSavedState === 'added' || cloudSavedState === 'exists'"
              class="h-2.5 w-2.5"
            />
            <Cloud v-else class="h-2.5 w-2.5" />
            <span>{{
              cloudSaving
                ? '同步中…'
                : cloudSavedState === 'added'
                  ? '已入云本'
                  : cloudSavedState === 'exists'
                    ? '已在云本'
                    : cloudSavedState === 'error'
                      ? cloudErrorMsg.includes('写回')
                        ? '写回已关'
                        : cloudErrorMsg.includes('未收录')
                          ? '云本未收录'
                          : '同步失败'
                      : '云生词本'
            }}</span>
          </button>
          <button
            type="button"
            data-act="popover-add-local-word"
            :disabled="saving || savedState !== 'idle'"
            class="inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer disabled:cursor-default"
            :class="
              savedState !== 'idle'
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                : 'border-contrast/12 bg-contrast/[0.05] text-muted-foreground hover:border-primary/40 hover:text-primary'
            "
            title="加入本地 FSRS 生词本（随时切换本地模式复习）"
            @click="addToLocalNotebook"
          >
            <BookmarkCheck v-if="savedState !== 'idle'" class="h-2.5 w-2.5" />
            <BookmarkPlus v-else class="h-2.5 w-2.5" />
            <span>{{
              savedState === 'added' ? '已入本' : savedState === 'exists' ? '已在生词本' : '生词本'
            }}</span>
          </button>
        </div>
        <div v-if="lookedUp.senses.length" class="mt-1.5 space-y-0.5">
          <div
            v-for="(s, idx) in lookedUp.senses.slice(0, 3)"
            :key="idx"
            class="text-xs leading-snug text-foreground/88"
          >
            <span v-if="s.p" class="mr-1 font-serif italic text-primary">{{ s.p }}</span>
            <span>{{ s.i }}</span>
          </div>
        </div>
        <p v-else-if="loading" class="mt-1 text-[11px] text-muted-foreground">正在查询释义…</p>
        <p v-else-if="lookedUp.error" class="mt-1 text-[11px] text-amber-300/90">
          {{ lookedUp.error }}
        </p>
        <p v-else class="mt-1 text-[11px] text-muted-foreground">
          已尝试播放发音（当前词库未收录该词）
        </p>
      </div>
      <Button variant="ghost" size="icon-sm" class="h-6 w-6 shrink-0" @click="emit('close')">
        <X class="h-3.5 w-3.5" />
      </Button>
    </div>
  </Card>
</template>
