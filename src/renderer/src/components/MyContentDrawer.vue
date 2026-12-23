<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { isRecordDueForReview } from '@shared/fsrs'
import {
  BookMarked,
  BookOpen,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Headphones,
  Keyboard,
  Library,
  PenTool,
  Play,
  Search,
  Sparkles,
  Star,
  X
} from '@lucide/vue'
import type { BookMeta, ChapterItem, ProgressState, WordItem } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Card } from '@renderer/components/ui/card'
import { useWindowDrag } from '@renderer/composables/useWindowDrag'
import type { WalkmanSource } from '@renderer/composables/useWalkman'
import type { WordbookTab } from './WordbookDrawer.vue'

const props = defineProps<{
  book: BookMeta
  words: WordItem[]
  chapters: ChapterItem[]
  progress: ProgressState
  aiEnabled?: boolean
  registerEscHandler: (fn: () => boolean) => () => void
}>()

const emit = defineEmits<{
  close: []
  openWalkman: [source: WalkmanSource, openSettings: boolean]
  openDictationUnits: []
  openDictationSource: [wordIds: number[], title: string]
  openWordbook: [tab: WordbookTab, dateFilter?: string | null]
  openFavQueue: []
  openSpell: []
  openAiStory: []
  openAiLookup: [initialTab: 'lookup' | 'notebook']
  openAiSettings: []
}>()

const sourcePickerFor = ref<'none' | 'walkman-review' | 'dictation-quiz'>('none')
const { onHeaderMouseDown } = useWindowDrag()
let unregisterEsc: (() => void) | null = null

onMounted(() => {
  unregisterEsc = props.registerEscHandler(() => {
    if (sourcePickerFor.value !== 'none') {
      sourcePickerFor.value = 'none'
      return true
    }
    return false
  })
})

onUnmounted(() => {
  unregisterEsc?.()
})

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

const todayList = computed(() => {
  const learned = props.progress.learned || {}
  const ts = todayStartTs()
  return learnedList.value.filter((w) => (learned[String(w.id)]?.at || 0) >= ts)
})

const reviewList = computed(() => {
  const learned = props.progress.learned || {}
  return learnedList.value.filter((w) => isRecordDueForReview(learned[String(w.id)]))
})

const previewCount = computed(() => {
  const learned = props.progress.learned || {}
  return Math.min(20, props.words.filter((w) => !learned[String(w.id)]).length)
})

const favCount = computed(() => Object.values(props.progress.favs || {}).filter(Boolean).length)

const reviewTotalBadge = computed(() => todayList.value.length + reviewList.value.length)

function openReviewPicker(target: 'walkman-review' | 'dictation-quiz'): void {
  sourcePickerFor.value = target
}

function closePicker(): void {
  sourcePickerFor.value = 'none'
}

function pickSource(kind: 'today' | 'review' | 'learned'): void {
  const target = sourcePickerFor.value
  sourcePickerFor.value = 'none'

  if (target === 'walkman-review') {
    emit('openWalkman', kind, true)
    return
  }
  if (target === 'dictation-quiz') {
    const list =
      kind === 'today' ? todayList.value : kind === 'review' ? reviewList.value : learnedList.value
    if (!list.length) return
    const title =
      kind === 'today'
        ? '随堂测 · 今日已学'
        : kind === 'review'
          ? '随堂测 · 今日复习'
          : '听写 · 全部已学'
    emit(
      'openDictationSource',
      list.map((w) => w.id),
      title
    )
  }
}
</script>

<template>
  <div class="lexis-drawer-surface fixed inset-0 z-30 flex flex-col overflow-hidden rounded-[22px]">
    <!-- Header -->
    <div
      class="lexis-topbar flex items-center justify-between border-b border-line px-3.5 py-3 cursor-grab active:cursor-grabbing"
      @mousedown="onHeaderMouseDown"
    >
      <div class="flex items-center gap-1.5">
        <Button variant="ghost" size="icon-sm" title="返回学习卡" @click="emit('close')">
          <ChevronLeft class="h-4 w-4" />
        </Button>
        <Library class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold tracking-tight">我的内容</h2>
      </div>
      <Button variant="ghost" size="icon-sm" data-act="close-my-content" @click="emit('close')">
        <X class="h-4 w-4" />
      </Button>
    </div>

    <!-- Body -->
    <div class="relative min-h-0 flex-1 overflow-hidden">
      <div class="lexis-scroll h-full space-y-3.5 overflow-y-auto p-4">
        <!-- Top 2-Column Feature Cards: 随身听 & 听写 (§1) -->
        <div class="grid grid-cols-2 gap-2.5">
          <!-- 随身听 Card -->
          <Card class="overflow-hidden border-primary/25 bg-primary/[0.06] p-3">
            <div class="mb-2.5 flex items-center gap-1.5">
              <div
                class="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/20 text-primary"
              >
                <Headphones class="h-3.5 w-3.5" />
              </div>
              <span class="text-xs font-semibold text-foreground">随身听</span>
            </div>

            <div class="space-y-1.5">
              <button
                type="button"
                class="flex w-full items-center justify-between rounded-lg border border-line bg-well px-2.5 py-2 text-left transition-colors hover:border-primary/45 cursor-pointer"
                data-act="mc-walkman-review"
                @click="openReviewPicker('walkman-review')"
              >
                <div>
                  <div class="text-xs font-medium text-foreground">回顾</div>
                  <div class="font-mono text-[10px] text-muted-foreground">
                    {{ reviewTotalBadge || learnedList.length }} 词
                  </div>
                </div>
                <Play class="h-3.5 w-3.5 fill-primary text-primary shrink-0" />
              </button>

              <button
                type="button"
                class="flex w-full items-center justify-between rounded-lg border border-line bg-well px-2.5 py-2 text-left transition-colors hover:border-primary/45 cursor-pointer"
                data-act="mc-walkman-preview"
                @click="emit('openWalkman', 'preview', true)"
              >
                <div>
                  <div class="text-xs font-medium text-foreground">预习</div>
                  <div class="font-mono text-[10px] text-muted-foreground">
                    {{ previewCount }} 词
                  </div>
                </div>
                <Play class="h-3.5 w-3.5 fill-primary text-primary shrink-0" />
              </button>
            </div>
          </Card>

          <!-- 听写 Card -->
          <Card class="overflow-hidden border-sky-400/25 bg-sky-500/[0.06] p-3">
            <div class="mb-2.5 flex items-center gap-1.5">
              <div
                class="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400"
              >
                <PenTool class="h-3.5 w-3.5" />
              </div>
              <span class="text-xs font-semibold text-foreground">听写</span>
            </div>

            <div class="space-y-1.5">
              <button
                type="button"
                class="flex w-full items-center justify-between rounded-lg border border-line bg-well px-2.5 py-2 text-left transition-colors hover:border-sky-400/50 cursor-pointer"
                data-act="mc-dictation-units"
                @click="emit('openDictationUnits')"
              >
                <div>
                  <div class="text-xs font-medium text-foreground">单元测</div>
                  <div class="font-mono text-[10px] text-muted-foreground">
                    {{ chapters.length }} 单元
                  </div>
                </div>
                <ChevronRight class="h-3.5 w-3.5 text-sky-400 shrink-0" />
              </button>

              <button
                type="button"
                class="flex w-full items-center justify-between rounded-lg border border-line bg-well px-2.5 py-2 text-left transition-colors hover:border-sky-400/50 cursor-pointer"
                data-act="mc-dictation-quiz"
                @click="openReviewPicker('dictation-quiz')"
              >
                <div>
                  <div class="text-xs font-medium text-foreground">随堂测</div>
                  <div class="font-mono text-[10px] text-muted-foreground">
                    {{ reviewTotalBadge || learnedList.length }} 词
                  </div>
                </div>
                <ChevronRight class="h-3.5 w-3.5 text-sky-400 shrink-0" />
              </button>
            </div>
          </Card>
        </div>

        <!-- AI Enhancement Strip (BYOK Local Layer) -->
        <Card
          v-if="aiEnabled"
          class="overflow-hidden border-violet-400/25 bg-violet-500/[0.06] p-3"
        >
          <div class="mb-2 flex items-center justify-between">
            <div class="flex items-center gap-1.5">
              <div
                class="flex h-6 w-6 items-center justify-center rounded-lg bg-violet-500/20 text-violet-300"
              >
                <Sparkles class="h-3.5 w-3.5" />
              </div>
              <span class="text-xs font-semibold text-foreground">AI 本地增强</span>
            </div>
            <Badge variant="secondary" class="text-[9.5px]">BYOK</Badge>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              class="flex items-center justify-between rounded-lg border border-line bg-well px-2.5 py-2 text-left transition-colors hover:border-violet-400/50 cursor-pointer"
              data-act="mc-ai-story"
              @click="emit('openAiStory')"
            >
              <div>
                <div class="text-xs font-medium text-foreground">串词短文</div>
                <div class="text-[10px] text-muted-foreground">今日词编短文</div>
              </div>
              <ChevronRight class="h-3.5 w-3.5 text-violet-300 shrink-0" />
            </button>

            <button
              type="button"
              class="flex items-center justify-between rounded-lg border border-line bg-well px-2.5 py-2 text-left transition-colors hover:border-violet-400/50 cursor-pointer"
              data-act="mc-ai-lookup"
              @click="emit('openAiLookup', 'lookup')"
            >
              <div>
                <div class="flex items-center gap-1 text-xs font-medium text-foreground">
                  <BookMarked class="h-3 w-3 text-violet-300" />
                  语境精讲
                </div>
                <div class="text-[10px] text-muted-foreground">剪贴板 · 生词本</div>
              </div>
              <ChevronRight class="h-3.5 w-3.5 text-violet-300 shrink-0" />
            </button>
          </div>
        </Card>

        <Card
          v-else
          class="flex items-center justify-between gap-2 border-line bg-contrast/[0.025] px-3 py-2.5"
        >
          <div class="flex items-center gap-2 min-w-0">
            <Sparkles class="h-3.5 w-3.5 text-primary shrink-0" />
            <div class="min-w-0">
              <div class="text-xs font-medium text-foreground">AI 本地增强（未开启）</div>
              <div class="truncate text-[10.5px] text-muted-foreground">
                接入自有 API 或本地 Ollama，解锁词源精讲、串词短文与划词生词本
              </div>
            </div>
          </div>
          <Button
            variant="soft"
            size="xs"
            class="shrink-0"
            data-act="mc-ai-setup"
            @click="emit('openAiSettings')"
          >
            去配置
          </Button>
        </Card>

        <!-- Content List (§1) -->
        <Card class="divide-y divide-line-soft overflow-hidden">
          <button
            type="button"
            class="flex w-full items-center justify-between px-3.5 py-3 text-left transition-colors hover:bg-item-hover cursor-pointer"
            data-act="mc-quick-lookup"
            @click="emit('openAiLookup', 'lookup')"
          >
            <div class="flex items-center gap-2.5">
              <Search class="h-4 w-4 text-emerald-400" />
              <div>
                <div class="text-[13px] font-medium text-foreground">快速查词 · 生词入本</div>
                <div class="text-[11px] text-muted-foreground">
                  免 AI 秒查 ECDICT / 有道，一键加入本地 FSRS 生词本
                </div>
              </div>
            </div>
            <ChevronRight class="h-4 w-4 text-muted-foreground" />
          </button>

          <button
            type="button"
            class="flex w-full items-center justify-between px-3.5 py-3 text-left transition-colors hover:bg-item-hover cursor-pointer"
            data-act="mc-spell"
            @click="emit('openSpell')"
          >
            <div class="flex items-center gap-2.5">
              <Keyboard class="h-4 w-4 text-primary" />
              <div>
                <div class="text-[13px] font-medium text-foreground">随手拼 · 盲打拼写</div>
                <div class="text-[11px] text-muted-foreground">
                  首字母 / 音节骨架 / 纯盲打，键盘过关自动结算
                </div>
              </div>
            </div>
            <ChevronRight class="h-4 w-4 text-muted-foreground" />
          </button>

          <button
            type="button"
            class="flex w-full items-center justify-between px-3.5 py-3 text-left transition-colors hover:bg-item-hover cursor-pointer"
            data-act="mc-wordbook"
            @click="emit('openWordbook', 'all', null)"
          >
            <div class="flex items-center gap-2.5">
              <BookOpen class="h-4 w-4 text-primary" />
              <div>
                <div class="text-[13px] font-medium text-foreground">在学词书</div>
                <div class="text-[11px] text-muted-foreground">{{ book.name }}</div>
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <Badge variant="secondary" class="font-mono text-[10.5px]"
                >{{ words.length }} 词</Badge
              >
              <ChevronRight class="h-4 w-4 text-muted-foreground" />
            </div>
          </button>

          <button
            type="button"
            class="flex w-full items-center justify-between px-3.5 py-3 text-left transition-colors hover:bg-item-hover cursor-pointer"
            data-act="mc-today-learned"
            @click="emit('openWordbook', 'reviewing', todayList.length ? '今天' : 'all')"
          >
            <div class="flex items-center gap-2.5">
              <Clock class="h-4 w-4 text-emerald-400" />
              <div>
                <div class="text-[13px] font-medium text-foreground">近日已学</div>
                <div class="text-[11px] text-muted-foreground">按学习日期分组查看与复习</div>
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <Badge variant="secondary" class="font-mono text-[10.5px]">
                今天 {{ todayList.length }} 词
              </Badge>
              <ChevronRight class="h-4 w-4 text-muted-foreground" />
            </div>
          </button>

          <button
            type="button"
            class="flex w-full items-center justify-between px-3.5 py-3 text-left transition-colors hover:bg-item-hover cursor-pointer"
            data-act="mc-all-learned"
            @click="emit('openWordbook', 'reviewing', 'all')"
          >
            <div class="flex items-center gap-2.5">
              <CalendarCheck class="h-4 w-4 text-sky-400" />
              <div>
                <div class="text-[13px] font-medium text-foreground">全部已学</div>
                <div class="text-[11px] text-muted-foreground">查看复习中、复习完成与已标熟词</div>
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <Badge variant="secondary" class="font-mono text-[10.5px]">
                {{ learnedList.length }} 词
              </Badge>
              <ChevronRight class="h-4 w-4 text-muted-foreground" />
            </div>
          </button>

          <button
            type="button"
            class="flex w-full items-center justify-between px-3.5 py-3 text-left transition-colors hover:bg-item-hover cursor-pointer"
            data-act="mc-favs"
            @click="emit('openFavQueue')"
          >
            <div class="flex items-center gap-2.5">
              <Star class="h-4 w-4 text-amber-400" />
              <div>
                <div class="text-[13px] font-medium text-foreground">收藏单词本</div>
                <div class="text-[11px] text-muted-foreground">切换到收藏队列或直接听词</div>
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <Badge variant="secondary" class="font-mono text-[10.5px]">{{ favCount }} 词</Badge>
              <ChevronRight class="h-4 w-4 text-muted-foreground" />
            </div>
          </button>
        </Card>
      </div>

      <!-- Shared Source Picker Sheet for 回顾 / 随堂测 (§1) -->
      <div
        v-if="sourcePickerFor !== 'none'"
        class="absolute inset-0 z-20 flex flex-col justify-end bg-scrim backdrop-blur-[1px]"
        @click.self="closePicker"
      >
        <div
          class="rounded-t-2xl border-t border-contrast/15 bg-sheet dark:bg-[#151822] p-4 shadow-2xl space-y-2.5"
        >
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-foreground">
              {{
                sourcePickerFor === 'walkman-review'
                  ? '随身听 · 选择回顾范围'
                  : '听写 · 选择随堂测范围'
              }}
            </span>
            <Button variant="ghost" size="icon-sm" @click="closePicker">
              <X class="h-3.5 w-3.5" />
            </Button>
          </div>

          <Card class="divide-y divide-line-soft overflow-hidden">
            <button
              type="button"
              class="flex w-full items-center justify-between px-3.5 py-3 text-left text-xs transition-colors hover:bg-item-hover cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="todayList.length === 0"
              data-act="picker-today"
              @click="pickSource('today')"
            >
              <span class="font-medium text-foreground">今日已学</span>
              <span class="font-mono text-muted-foreground">{{ todayList.length }} 词</span>
            </button>

            <button
              type="button"
              class="flex w-full items-center justify-between px-3.5 py-3 text-left text-xs transition-colors hover:bg-item-hover cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="reviewList.length === 0"
              data-act="picker-review"
              @click="pickSource('review')"
            >
              <span class="font-medium text-foreground">今日复习</span>
              <span class="font-mono text-muted-foreground">{{ reviewList.length }} 词</span>
            </button>

            <button
              v-if="todayList.length === 0 && reviewList.length === 0"
              type="button"
              class="flex w-full items-center justify-between px-3.5 py-3 text-left text-xs transition-colors hover:bg-item-hover cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
              :disabled="learnedList.length === 0"
              data-act="picker-learned"
              @click="pickSource('learned')"
            >
              <span class="font-medium text-foreground">全部已学（兜底）</span>
              <span class="font-mono text-muted-foreground">{{ learnedList.length }} 词</span>
            </button>
          </Card>
        </div>
      </div>
    </div>
  </div>
</template>
