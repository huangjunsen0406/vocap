<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Skin } from '@shared/skins'
import {
  BarChart3,
  BookOpen,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Headphones,
  Keyboard,
  Library,
  Plus,
  Settings as SettingsIcon,
  Sparkles,
  Star,
  Volume2
} from '@lucide/vue'
import type {
  AccentType,
  AiConfig,
  BookMeta,
  DataSourceMode,
  DetailTab,
  FsrsPreviewMap,
  QueueScope,
  SpellHintMode,
  StudyKeybindings,
  StudyMode,
  WordDetail,
  WordItem,
  WordMark
} from '@shared/types'
import type { QuizState } from '@renderer/composables/useLexisApp'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@renderer/components/ui/tabs'
import { splitSyllables } from '@renderer/utils/syllables'
import { formatKeyLabel, normalizeKeybindings } from '@renderer/utils/keybindings'
import { useWindowDrag } from '@renderer/composables/useWindowDrag'
import WordDetailTabs from './WordDetailTabs.vue'
import QuizPanel from './QuizPanel.vue'
import SpellPanel from './SpellPanel.vue'

const props = defineProps<{
  skin: Skin
  word: WordItem | null
  bookWords?: WordItem[]
  detail: WordDetail | null
  detailLoading?: boolean
  loggedIn: boolean
  dataSource: DataSourceMode
  book: BookMeta
  mode: StudyMode
  tab: DetailTab
  queueScope: QueueScope
  revealed: boolean
  quiz: QuizState | null
  fav: boolean
  favCount: number
  learnedCount: number
  totalCount: number
  dailyGoal: number
  dailyTarget: number
  learnedToday: number
  dueReviewCount?: number
  fsrsPreview?: FsrsPreviewMap | null
  dailyCompleted: boolean
  signedInToday: boolean
  accent: AccentType
  exRate: number
  showExampleImage: boolean
  playingKey: string | null
  aiConfig?: AiConfig
  keybindings?: StudyKeybindings
  spellHintMode?: SpellHintMode
  spellSound?: boolean
  isCardActive?: boolean
  queueIndex: number
  queueLength: number
  registerEscHandler?: (fn: () => boolean) => () => void
}>()

const emit = defineEmits<{
  'update:mode': [mode: StudyMode]
  'update:tab': [tab: DetailTab]
  'update:scope': [scope: QueueScope]
  'update:spellHintMode': [mode: SpellHintMode]
  'update:spellSound': [enabled: boolean]
  reveal: []
  pickQuiz: [index: number]
  mark: [mark: WordMark]
  next: []
  toggleFav: []
  openMyContent: []
  openWordbook: []
  openDashboard: []
  openWalkman: []
  openSettings: []
  openAiSettings: []
  openAiStory: []
  switchToLocal: []
  switchToCloud: []
  collapse: []
  playWord: [accent: AccentType]
  playUrl: [url: string, key: string, fallbackText?: string]
  speak: [text: string, key: string, lemma?: string, accentOverride?: AccentType]
  finishDaily: []
  addExtraDaily: []
}>()

const showRail = computed(() => props.skin === 'dingtalk')

const syllableText = computed(() => {
  if (!props.word) return ''
  const s = splitSyllables(props.word.w)
  return s !== props.word.w ? s : ''
})

const phoneticButtons = computed(() => {
  const w = props.word
  if (!w) return []
  const usPhon = w.us || w.uk || ''
  const ukPhon = w.uk || w.us || ''
  const sameIpa = !!usPhon && usPhon === ukPhon
  const order: AccentType[] = props.accent === 'UK' ? ['UK', 'US'] : ['US', 'UK']

  return order.map((kind, idx) => {
    const isPrimary = idx === 0
    const ipa = kind === 'UK' ? ukPhon : usPhon
    return {
      kind,
      label: kind === 'UK' ? '英' : '美',
      dataSay: kind === 'UK' ? 'uk' : 'us',
      ipa: isPrimary || !sameIpa ? ipa : '',
      isPrimary
    }
  })
})

const scopeLabel = computed(() => {
  if (props.queueScope === 'daily') {
    if (props.dailyCompleted) return `今日已完成 ${props.learnedToday}/${props.dailyTarget} ✓`
    if ((props.dueReviewCount || 0) > 0) {
      if (props.learnedToday >= props.dailyTarget) {
        return `待复习 ${props.dueReviewCount}`
      }
      return `复习 ${props.dueReviewCount} · 新 ${props.learnedToday}/${props.dailyTarget}`
    }
    return `今日 ${props.learnedToday}/${props.dailyTarget}`
  }
  if (props.queueScope === 'favs') return `收藏 ${props.favCount}`
  return `全书 ${props.learnedCount}/${props.totalCount}`
})

function cycleScope(): void {
  const order: QueueScope[] = ['daily', 'favs', 'all']
  const next = order[(order.indexOf(props.queueScope) + 1) % order.length]
  if (next === 'favs' && props.favCount === 0) {
    emit('update:scope', 'all')
    return
  }
  emit('update:scope', next)
}

const { onHeaderMouseDown } = useWindowDrag()

const isMac = computed(
  () => typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
)

const kb = computed(() => normalizeKeybindings(props.keybindings))
const keyHint = (action: keyof Omit<StudyKeybindings, 'preset'>, compact = true): string =>
  formatKeyLabel(kb.value[action], isMac.value, compact)
const spellSolved = ref(false)
watch(
  () => [props.word?.id, props.mode],
  () => {
    spellSolved.value = false
  }
)

const stackMarkHints = computed(() =>
  (['known', 'familiar', 'fuzzy', 'unknown', 'next'] as const).some(
    (action) => keyHint(action).length > 2
  )
)
</script>

<template>
  <div class="lexis-card-surface fixed inset-0 flex flex-col overflow-hidden rounded-[22px]">
    <!-- Header (draggable empty area) -->
    <div
      class="lexis-learning-header px-4 pt-3.5 pb-2 cursor-grab active:cursor-grabbing"
      @mousedown="onHeaderMouseDown"
    >
      <!-- Micro utility bar -->
      <div class="lexis-learning-toolbar mb-2 flex items-center justify-between gap-1.5">
        <div class="flex min-w-0 items-center gap-1.5">
          <span v-if="showRail" class="mr-2 text-[13px] font-semibold text-primary">Vocap</span>
          <button
            type="button"
            class="cursor-pointer rounded-full focus:outline-none"
            data-act="book-badge"
            title="打开在学词书词表"
            @click="emit('openWordbook')"
          >
            <Badge
              variant="secondary"
              class="max-w-[108px] gap-1 truncate text-[10px] hover:border-primary/40"
            >
              <BookOpen class="h-2.5 w-2.5 text-primary shrink-0" />
              <span class="truncate">{{ book.name }}</span>
            </Badge>
          </button>
          <button
            v-if="totalCount > 0"
            type="button"
            class="rounded-md border px-1.5 py-0.5 font-mono text-[10px] tabular-nums transition-colors cursor-pointer shrink-0"
            :class="
              queueScope === 'daily' && dailyCompleted
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:border-emerald-400/60'
                : 'border-contrast/10 bg-surface text-muted-foreground hover:border-contrast/20 hover:text-foreground'
            "
            title="点击切换学习队列（今日计划 / 收藏 / 全部）"
            @click="cycleScope"
          >
            {{ scopeLabel }}
          </button>
        </div>

        <div class="flex items-center gap-0 shrink-0">
          <div class="lexis-learning-actions contents" role="group" aria-label="学习工具">
            <Button
              variant="ghost"
              size="icon-sm"
              data-act="my-content"
              title="我的内容（随身听 / 听写 / 在学词书）"
              @click="emit('openMyContent')"
            >
              <Library class="h-3.5 w-3.5 text-primary" />
              <span v-if="showRail">内容</span>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              data-act="walkman"
              title="随身听"
              @click="emit('openWalkman')"
            >
              <Headphones class="h-3.5 w-3.5" />
              <span v-if="showRail">随身听</span>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              data-act="fav"
              :aria-pressed="fav"
              :disabled="showRail && !word"
              :class="fav ? 'text-primary hover:text-primary' : ''"
              title="收藏单词 (S)"
              @click="emit('toggleFav')"
            >
              <Star class="h-3.5 w-3.5" :class="fav ? 'fill-primary' : ''" />
              <span v-if="showRail">{{ fav ? '已收藏' : '收藏' }}</span>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              data-act="dashboard"
              class="relative"
              title="我的学习与签到日历"
              @click="emit('openDashboard')"
            >
              <BarChart3 class="h-3.5 w-3.5" />
              <span v-if="showRail">统计</span>
              <span
                v-if="!signedInToday"
                class="lexis-unread absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-primary"
              />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              data-act="settings"
              title="设置与同步"
              @click="emit('openSettings')"
            >
              <SettingsIcon class="h-3.5 w-3.5" />
              <span v-if="showRail">设置</span>
            </Button>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            data-act="collapse"
            title="收起为悬浮胶囊"
            @click="emit('collapse')"
          >
            <ChevronDown class="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <!-- Word Hero -->
      <div v-if="word">
        <div
          v-if="mode === 'spell' && !spellSolved"
          class="flex items-center gap-2 py-0.5 text-foreground/90"
        >
          <Keyboard class="h-5 w-5 text-primary shrink-0" />
          <span class="text-base font-semibold tracking-tight">随手拼 · 盲打拼写</span>
        </div>
        <div v-else class="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h1
            class="text-[28px] font-bold tracking-tight leading-tight text-foreground select-text"
          >
            {{ word.w }}
          </h1>
          <span v-if="syllableText" class="text-xs tracking-wider text-muted-foreground/70">
            {{ syllableText }}
          </span>
        </div>

        <div class="mt-1.5 flex flex-wrap items-center gap-2">
          <button
            v-for="item in phoneticButtons"
            :key="item.kind"
            type="button"
            :data-say="item.dataSay"
            class="inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-xs transition-colors cursor-pointer"
            :class="
              playingKey === `word:${word.id}:${item.kind}`
                ? 'border-primary/60 bg-primary/20 text-primary'
                : item.isPrimary
                  ? 'border-primary/25 bg-primary/[0.08] text-foreground/90 hover:border-primary/45'
                  : 'border-line bg-surface text-muted-foreground hover:border-contrast/20 hover:text-foreground'
            "
            :title="`播放${item.label}音 (${item.kind})`"
            @click="emit('playWord', item.kind)"
          >
            <span
              class="rounded px-1 text-[9.5px] font-medium"
              :class="
                item.isPrimary ? 'bg-primary/20 text-primary' : 'bg-contrast/10 text-contrast/70'
              "
            >
              {{ item.label }}
            </span>
            <span v-if="item.ipa" class="font-mono text-[11.5px]">/{{ item.ipa }}/</span>
            <Volume2 class="h-3 w-3 text-primary" />
          </button>
        </div>
      </div>
    </div>

    <!-- Daily plan completed banner -->
    <div
      v-if="word && dailyCompleted && queueScope === 'daily'"
      data-banner="daily-completed"
      class="mx-4 mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1.5"
    >
      <span class="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-emerald-200">
        <CheckCheck class="h-3.5 w-3.5 text-emerald-400 shrink-0" />
        <span class="truncate">今日新学计划已完成（{{ learnedToday }} 词）</span>
      </span>
      <div class="ml-auto flex flex-wrap items-center gap-1 shrink-0">
        <Button
          variant="outline"
          size="xs"
          class="h-6 border-emerald-400/35 px-1.5 text-[10.5px] text-emerald-200"
          @click="emit('addExtraDaily')"
        >
          <Plus class="h-2.5 w-2.5" />
          加量 {{ dailyGoal }}
        </Button>
        <Button
          v-if="aiConfig?.enabled"
          variant="soft"
          size="xs"
          class="h-6 px-1.5 text-[10.5px]"
          data-act="banner-ai-story"
          @click="emit('openAiStory')"
        >
          <Sparkles class="h-2.5 w-2.5" />
          AI 串词
        </Button>
        <Button
          variant="soft"
          size="xs"
          class="h-6 px-1.5 text-[10.5px]"
          @click="emit('openWalkman')"
        >
          随身听
        </Button>
      </div>
    </div>

    <!-- Mode Switcher (shadcn-vue Tabs) -->
    <div v-if="word" class="px-4 pt-1">
      <Tabs
        :model-value="mode"
        @update:model-value="(val) => emit('update:mode', val as StudyMode)"
      >
        <TabsList class="grid w-full grid-cols-4">
          <TabsTrigger value="browse" data-mode="browse">浏览</TabsTrigger>
          <TabsTrigger value="recall" data-mode="recall">回忆</TabsTrigger>
          <TabsTrigger value="quiz" data-mode="quiz">选义</TabsTrigger>
          <TabsTrigger value="spell" data-mode="spell">拼写</TabsTrigger>
        </TabsList>
      </Tabs>
    </div>

    <!-- Main Body -->
    <QuizPanel v-if="mode === 'quiz' && word" :quiz="quiz" @pick="(i) => emit('pickQuiz', i)" />
    <SpellPanel
      v-else-if="mode === 'spell' && word"
      :word="word"
      :detail="detail"
      :accent="accent"
      :hint-mode="spellHintMode || 'first'"
      :sound-enabled="spellSound !== false"
      :fsrs-preview="fsrsPreview"
      :active="!!isCardActive"
      @complete="(m) => emit('mark', m)"
      @play-word="(acc) => emit('playWord', acc)"
      @update:hint-mode="(m) => emit('update:spellHintMode', m)"
      @update:sound-enabled="(v) => emit('update:spellSound', v)"
      @update:solved="(v) => (spellSolved = v)"
    />
    <WordDetailTabs
      v-else-if="word"
      :word="word"
      :book-words="bookWords"
      :detail="detail"
      :detail-loading="detailLoading"
      :mode="mode"
      :tab="tab"
      :revealed="revealed"
      :accent="accent"
      :ex-rate="exRate"
      :show-example-image="showExampleImage"
      :playing-key="playingKey"
      :ai-config="aiConfig"
      :register-esc-handler="registerEscHandler"
      @update:tab="(t) => emit('update:tab', t)"
      @reveal="emit('reveal')"
      @play-url="(url, key, fallbackText) => emit('playUrl', url, key, fallbackText)"
      @speak="(text, key, lemma, acc) => emit('speak', text, key, lemma, acc)"
      @open-ai-settings="emit('openAiSettings')"
    />
    <div
      v-else
      data-state="empty-book"
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
    >
      <div
        class="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/15 text-primary"
      >
        <BookOpen class="h-5 w-5" />
      </div>
      <template v-if="dataSource === 'local'">
        <p class="text-sm font-semibold text-foreground">纯本地离线词库模式</p>
        <p class="text-xs leading-relaxed text-muted-foreground">
          支持免登录导入 TXT / CSV / TSV / JSON / Anki (.apkg)
          词库，所有词条与学习进度安全保存在本机 SQLite。
        </p>
        <div class="mt-1 flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="default"
            size="sm"
            data-act="welcome-local-import"
            @click="emit('openSettings')"
          >
            导入本地词书
          </Button>
          <Button variant="outline" size="sm" @click="emit('switchToCloud')"> 切回云端账号 </Button>
        </div>
      </template>
      <template v-else-if="!loggedIn">
        <p class="text-sm font-semibold text-foreground">选择学习词源</p>
        <p class="text-xs leading-relaxed text-muted-foreground">
          Vocap
          不内置任何词库素材。你可以登录账号同步在学词书，或切换纯本地离线模式直接导入自定义词库。
        </p>
        <div class="mt-1 flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="default"
            size="sm"
            data-act="welcome-login"
            @click="emit('openSettings')"
          >
            登录云端账号
          </Button>
          <Button
            variant="soft"
            size="sm"
            data-act="welcome-use-local"
            @click="emit('switchToLocal')"
          >
            使用纯本地词库
          </Button>
        </div>
      </template>
      <template v-else-if="book.book === 'V3_NEW_WORD'">
        <p class="text-sm font-semibold text-foreground">云端生词本暂无词条</p>
        <p class="text-xs leading-relaxed text-muted-foreground">
          在背词或查词时点击星标（☆）或「+
          云生词本」，词条会自动同步到这里；也可以随时切换其他词书。
        </p>
        <div class="mt-1 flex items-center gap-2">
          <Button variant="soft" size="sm" @click="emit('openDashboard')">切换词书</Button>
        </div>
      </template>
      <template v-else>
        <p class="text-sm font-semibold text-foreground">尚未加载词书</p>
        <p class="text-xs leading-relaxed text-muted-foreground">
          正在为你同步账号在学词书；若为全新账号，可前往「在线词库」选择一本开始学习。
        </p>
        <div class="mt-1 flex items-center gap-2">
          <Button variant="soft" size="sm" @click="emit('openDashboard')">选择词书</Button>
        </div>
      </template>
    </div>

    <!-- Footer Mark Bar (hidden in Spell mode where SpellPanel handles settlement) -->
    <div v-if="word && mode !== 'spell'" class="border-t border-line bg-footer px-3.5 py-2.5">
      <div
        class="grid grid-cols-5 gap-1.5"
        :class="{ 'lexis-long-hints': showRail && stackMarkHints }"
      >
        <Button
          variant="outline"
          size="sm"
          data-mark="known"
          class="px-1 border-emerald-500/20 bg-emerald-500/[0.08] text-emerald-300 hover:border-emerald-400/40 hover:bg-emerald-500/20"
          :class="fsrsPreview ? 'h-10 flex-col gap-0 py-0.5' : 'h-8 gap-1'"
          :title="`熟 (${fsrsPreview ? `FSRS ${fsrsPreview.known.label}后复习` : '标熟 · 不再复习'}${kb.known ? `, 快捷键 ${keyHint('known', false)}` : ''})`"
          @click="emit('mark', 'known')"
        >
          <span class="flex items-center gap-0.5 leading-tight">
            <span>熟</span>
            <kbd
              v-if="mode !== 'quiz' && keyHint('known')"
              class="font-mono text-[9px] opacity-60"
              >{{ keyHint('known') }}</kbd
            >
          </span>
          <span
            v-if="fsrsPreview"
            data-fsrs-hint="known"
            class="font-mono text-[9px] leading-tight text-emerald-300/75"
          >
            {{ fsrsPreview.known.label }}
          </span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-mark="familiar"
          class="px-1 border-sky-500/20 bg-sky-500/[0.08] text-sky-300 hover:border-sky-400/40 hover:bg-sky-500/20"
          :class="fsrsPreview ? 'h-10 flex-col gap-0 py-0.5' : 'h-8 gap-1'"
          :title="`认识 (${fsrsPreview ? `FSRS ${fsrsPreview.familiar.label}后复习` : '+1天'}${kb.familiar ? `, 快捷键 ${keyHint('familiar', false)}` : ''})`"
          @click="emit('mark', 'familiar')"
        >
          <span class="flex items-center gap-0.5 leading-tight">
            <span>认识</span>
            <kbd
              v-if="mode !== 'quiz' && keyHint('familiar')"
              class="font-mono text-[9px] opacity-60"
              >{{ keyHint('familiar') }}</kbd
            >
          </span>
          <span
            v-if="fsrsPreview"
            data-fsrs-hint="familiar"
            class="font-mono text-[9px] leading-tight text-sky-300/75"
          >
            {{ fsrsPreview.familiar.label }}
          </span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-mark="fuzzy"
          class="px-1 border-amber-500/20 bg-amber-500/[0.08] text-amber-300 hover:border-amber-400/40 hover:bg-amber-500/20"
          :class="fsrsPreview ? 'h-10 flex-col gap-0 py-0.5' : 'h-8 gap-1'"
          :title="`模糊 (${fsrsPreview ? (fsrsPreview.fuzzy.graduated ? `FSRS ${fsrsPreview.fuzzy.label}后复习` : '稍后巩固') : '队尾重练'}${kb.fuzzy ? `, 快捷键 ${keyHint('fuzzy', false)}` : ''})`"
          @click="emit('mark', 'fuzzy')"
        >
          <span class="flex items-center gap-0.5 leading-tight">
            <span>模糊</span>
            <kbd
              v-if="mode !== 'quiz' && keyHint('fuzzy')"
              class="font-mono text-[9px] opacity-60"
              >{{ keyHint('fuzzy') }}</kbd
            >
          </span>
          <span
            v-if="fsrsPreview"
            data-fsrs-hint="fuzzy"
            class="font-mono text-[9px] leading-tight text-amber-300/75"
          >
            {{ fsrsPreview.fuzzy.label }}
          </span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-mark="unknown"
          class="px-1 border-rose-500/20 bg-rose-500/[0.08] text-rose-300 hover:border-rose-400/40 hover:bg-rose-500/20"
          :class="fsrsPreview ? 'h-10 flex-col gap-0 py-0.5' : 'h-8 gap-0.5'"
          :title="`不认识 (${fsrsPreview ? '稍后重练' : '队尾重练'}${kb.unknown ? `, 快捷键 ${keyHint('unknown', false)}` : ''})`"
          @click="emit('mark', 'unknown')"
        >
          <span class="flex items-center gap-0.5 leading-tight">
            <span>不认识</span>
            <kbd
              v-if="mode !== 'quiz' && keyHint('unknown')"
              class="font-mono text-[9px] opacity-60"
              >{{ keyHint('unknown') }}</kbd
            >
          </span>
          <span
            v-if="fsrsPreview"
            data-fsrs-hint="unknown"
            class="font-mono text-[9px] leading-tight text-rose-300/75"
          >
            {{ fsrsPreview.unknown.label }}
          </span>
        </Button>
        <Button
          variant="soft"
          size="sm"
          data-mark="next"
          class="gap-0.5 px-1 font-semibold"
          :class="fsrsPreview ? 'h-10' : 'h-8'"
          :title="`下一词 (${kb.next ? keyHint('next', false) : 'Enter / →'})`"
          @click="emit('next')"
        >
          <span>下一词</span>
          <kbd v-if="keyHint('next')" class="font-mono text-[9.5px] opacity-65">{{
            keyHint('next')
          }}</kbd>
          <ChevronRight v-else class="h-3 w-3" />
        </Button>
      </div>
    </div>
  </div>
</template>
