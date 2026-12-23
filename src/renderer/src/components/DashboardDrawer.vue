<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  BarChart3,
  BookMarked,
  CalendarCheck2,
  CheckCircle2,
  ChevronRight,
  Clock,
  Flame,
  Library,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  X
} from '@lucide/vue'
import type {
  BookMeta,
  DashboardData,
  LocalWordBookMeta,
  ProviderCapabilities,
  RemoteWordBook,
  SessionPublic,
  SignInResult,
  StudyPlan
} from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Card } from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'
import { Progress } from '@renderer/components/ui/progress'
import { Separator } from '@renderer/components/ui/separator'
import { buildRecentCalendar, formatDurationMinutes } from '@renderer/utils/date'
import { useWindowDrag } from '@renderer/composables/useWindowDrag'

const props = defineProps<{
  capabilities: ProviderCapabilities
  session: SessionPublic | null
  plan: StudyPlan | null
  dashboard: DashboardData | null
  book: BookMeta
  localBooks: LocalWordBookMeta[]
  learnedCount: number
  totalCount: number
  learnedToday: number
  syncing: boolean
  signingIn: boolean
  lastSignIn: SignInResult | null
  remoteBooks: RemoteWordBook[]
  booksLoading: boolean
  switchingBookId: number | null
  registerEscHandler: (fn: () => boolean) => () => void
}>()

const emit = defineEmits<{
  close: []
  sync: []
  signIn: []
  updateDailyGoal: [count: number]
  finishDaily: []
  loadWordbooks: []
  switchBook: [book: RemoteWordBook]
  switchLocalBook: [bookId: number]
  openLocalImport: []
  openOverview: []
}>()

const dailyInput = ref(String(props.plan?.mainbook_daily_learn || 10))
const savingGoal = ref(false)
const catalogOpen = ref(false)
const bookSearch = ref('')
const bookFilter = ref<'all' | 'mine' | 'custom' | 'studied'>(props.session ? 'mine' : 'all')
const { onHeaderMouseDown } = useWindowDrag()
let unregisterEsc: (() => void) | null = null

onMounted(() => {
  unregisterEsc = props.registerEscHandler(() => {
    if (catalogOpen.value) {
      catalogOpen.value = false
      return true
    }
    return false
  })
})

onUnmounted(() => {
  unregisterEsc?.()
})

watch(
  () => props.plan?.mainbook_daily_learn,
  (val) => {
    if (val) dailyInput.value = String(val)
  }
)

const isLocal = computed(() => props.capabilities.mode === 'local')
const canAct = computed(() => isLocal.value || !!props.session)
const dailyGoal = computed(() => props.plan?.mainbook_daily_learn || 10)
const bookPct = computed(() =>
  props.totalCount ? Math.round((props.learnedCount / props.totalCount) * 100) : 0
)

const calendarCells = computed(() => buildRecentCalendar(props.dashboard?.calendar, 28))
const signedInToday = computed(() => {
  if (props.lastSignIn?.ok) return true
  const todayCell = calendarCells.value[calendarCells.value.length - 1]
  return !!todayCell?.signedIn
})

const matchedBooks = computed(() => {
  const q = bookSearch.value.trim().toLowerCase()
  return props.remoteBooks.filter((b) => {
    const tags = b.myTags || []
    if (!q) {
      if (bookFilter.value === 'mine' && tags.length === 0 && b.code !== 'V3_NEW_WORD') return false
      if (bookFilter.value === 'custom' && !tags.includes('自制') && b.src !== 1) return false
      if (bookFilter.value === 'studied' && !tags.includes('学过')) return false
    } else {
      if (bookFilter.value === 'custom' && !tags.includes('自制') && b.src !== 1) return false
      if (bookFilter.value === 'studied' && !tags.includes('学过')) return false
    }
    if (!q) return true
    return (
      b.name.toLowerCase().includes(q) ||
      b.code.toLowerCase().includes(q) ||
      String(b.id).includes(q) ||
      (b.desc || '').toLowerCase().includes(q)
    )
  })
})

const filteredBooks = computed(() => matchedBooks.value.slice(0, 50))

const PRESETS = [5, 10, 15, 20, 30]

async function applyGoal(n: number): Promise<void> {
  if (!Number.isFinite(n) || n < 5 || n > 200) return
  savingGoal.value = true
  dailyInput.value = String(n)
  emit('updateDailyGoal', n)
  setTimeout(() => {
    savingGoal.value = false
  }, 400)
}

function toggleCatalog(): void {
  catalogOpen.value = !catalogOpen.value
  if (catalogOpen.value && props.remoteBooks.length === 0) {
    emit('loadWordbooks')
  }
}
</script>

<template>
  <div class="lexis-drawer-surface fixed inset-0 z-30 flex flex-col overflow-hidden rounded-[22px]">
    <!-- Header -->
    <div
      class="lexis-topbar flex items-center justify-between border-b border-line px-4 py-3 cursor-grab active:cursor-grabbing"
      @mousedown="onHeaderMouseDown"
    >
      <div class="flex items-center gap-2">
        <CalendarCheck2 class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold tracking-tight">我的学习 &amp; 签到</h2>
      </div>
      <div class="flex items-center gap-1">
        <Button
          v-if="!isLocal"
          variant="ghost"
          size="icon-sm"
          :disabled="syncing"
          title="从云端拉取最新进度与统计"
          @click="emit('sync')"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="syncing ? 'animate-spin' : ''" />
        </Button>
        <Button variant="ghost" size="icon-sm" data-act="close-dashboard" @click="emit('close')">
          <X class="h-4 w-4" />
        </Button>
      </div>
    </div>

    <!-- Scrollable content -->
    <div class="lexis-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
      <!-- Sign-in Hero Card -->
      <Card
        class="border-primary/25 bg-gradient-to-br from-primary/[0.14] via-primary/[0.05] to-transparent p-3.5"
      >
        <div class="flex items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Flame class="h-4 w-4 text-primary" />
              <span>连续签到 {{ dashboard?.sign_in?.continuous_days ?? 0 }} 天</span>
            </div>
            <p class="mt-0.5 text-[11px] text-muted-foreground">
              累计签到 {{ dashboard?.sign_in?.total_days ?? 0 }} 天
              <template v-if="lastSignIn?.totalCoins">
                · 酷币 {{ lastSignIn.totalCoins }}
              </template>
            </p>
          </div>
          <Button
            :variant="signedInToday ? 'outline' : 'default'"
            size="sm"
            data-act="sign-in"
            :disabled="signingIn || !canAct"
            @click="emit('signIn')"
          >
            <CheckCircle2 v-if="signedInToday" class="h-3.5 w-3.5 text-emerald-400" />
            <Sparkles v-else class="h-3.5 w-3.5" />
            {{
              signingIn ? '签到中…' : signedInToday ? '今日已签' : isLocal ? '本地打卡' : '立即签到'
            }}
          </Button>
        </div>
        <p v-if="!canAct" class="mt-2 text-[11px] text-amber-300/80">
          登录云端账号后可一键签到，或切换至「纯本地词库」进行离线打卡统计。
        </p>
        <p v-else-if="lastSignIn?.message" class="mt-2 text-[11px] text-primary/90">
          {{ lastSignIn.message }}
          <template v-if="lastSignIn.coin">（+{{ lastSignIn.coin }} 酷币）</template>
        </p>
      </Card>

      <!-- Stats Overview Entry & 2x2 Metrics -->
      <div class="space-y-2">
        <button
          type="button"
          data-act="open-overview"
          class="group flex w-full items-center justify-between rounded-xl border border-line bg-surface px-3 py-2 text-left transition-colors hover:border-primary/35 hover:bg-primary/[0.08]"
          @click="emit('openOverview')"
        >
          <div class="flex items-center gap-2">
            <BarChart3 class="h-3.5 w-3.5 text-primary" />
            <span class="text-xs font-medium text-foreground">概览 · 学习轨迹</span>
          </div>
          <span
            class="flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors group-hover:text-primary"
          >
            周/月趋势
            <ChevronRight class="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>

        <div class="grid grid-cols-2 gap-2">
          <Card class="p-3">
            <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Target class="h-3.5 w-3.5 text-primary" />
              今日学习
            </div>
            <div class="mt-1.5 flex items-baseline gap-1 font-mono tabular-nums">
              <span class="text-lg font-bold text-foreground">{{ learnedToday }}</span>
              <span class="text-xs text-muted-foreground">/ {{ dailyGoal }} 词</span>
            </div>
          </Card>

          <Card class="p-3">
            <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <BookMarked class="h-3.5 w-3.5 text-emerald-400" />
              词书进度
            </div>
            <div class="mt-1.5 flex items-baseline gap-1 font-mono tabular-nums">
              <span class="text-lg font-bold text-foreground">{{ learnedCount }}</span>
              <span class="text-xs text-muted-foreground">/ {{ totalCount }}</span>
            </div>
            <Progress :model-value="bookPct" class="mt-1.5 h-1" />
          </Card>

          <Card class="p-3">
            <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Clock class="h-3.5 w-3.5 text-sky-400" />
              今日时长
            </div>
            <div class="mt-1.5 font-mono text-base font-semibold tabular-nums text-foreground">
              {{
                formatDurationMinutes(
                  dashboard?.learn?.today?.duration,
                  dashboard?.learn?.today?.durationInSec
                )
              }}
            </div>
          </Card>

          <Card class="p-3">
            <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Clock class="h-3.5 w-3.5 text-violet-400" />
              累计时长
            </div>
            <div class="mt-1.5 font-mono text-base font-semibold tabular-nums text-foreground">
              {{
                formatDurationMinutes(
                  dashboard?.learn?.total?.duration,
                  dashboard?.learn?.total?.durationInSec
                )
              }}
            </div>
          </Card>
        </div>
      </div>

      <!-- 28-day Sign-in & Study Calendar -->
      <Card class="p-3">
        <div class="mb-2 flex items-center justify-between">
          <span class="text-xs font-medium text-foreground">近 28 天签到与学习记录</span>
          <div class="flex items-center gap-2 text-[10px] text-muted-foreground">
            <span class="inline-flex items-center gap-1">
              <span class="h-2 w-2 rounded-sm bg-primary" />
              签到
            </span>
            <span class="inline-flex items-center gap-1">
              <span class="h-2 w-2 rounded-sm bg-emerald-400" />
              学习
            </span>
          </div>
        </div>

        <div class="grid grid-cols-7 gap-1.5">
          <div
            v-for="cell in calendarCells"
            :key="cell.date"
            :title="`${cell.date}${cell.signedIn ? ' · 已签到' : ''}${cell.studied ? ' · 已学习' : ''}`"
            class="relative flex h-8 flex-col items-center justify-center rounded-lg border font-mono text-[11px] tabular-nums transition-colors"
            :class="[
              cell.signedIn
                ? 'border-primary/45 bg-primary/18 text-primary font-semibold'
                : cell.studied
                  ? 'border-emerald-500/35 bg-emerald-500/14 text-emerald-200'
                  : 'border-line-soft bg-contrast/[0.03] text-muted-foreground/75',
              cell.isToday ? 'ring-1 ring-contrast/60' : ''
            ]"
          >
            <span>{{ cell.dayNum }}</span>
            <span
              v-if="cell.studied"
              class="absolute bottom-1 h-1 w-1 rounded-full bg-emerald-400"
            />
          </div>
        </div>
      </Card>

      <!-- Daily Plan Adjustment -->
      <Card class="space-y-2.5 p-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium text-foreground">调整每日新学目标</span>
          <Badge variant="outline" class="font-mono">当前 {{ dailyGoal }} 词/天</Badge>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <Button
            v-for="n in PRESETS"
            :key="n"
            :variant="dailyGoal === n ? 'default' : 'outline'"
            size="xs"
            class="min-w-[42px] font-mono"
            :disabled="savingGoal"
            @click="applyGoal(n)"
          >
            {{ n }}
          </Button>
        </div>
        <div class="flex items-center gap-2">
          <Input
            v-model="dailyInput"
            type="number"
            min="5"
            max="200"
            placeholder="自定义 (5-200)"
            class="h-7 flex-1 font-mono"
          />
          <Button
            variant="soft"
            size="xs"
            :disabled="savingGoal"
            @click="applyGoal(Number(dailyInput))"
          >
            保存计划
          </Button>
        </div>
      </Card>

      <Separator />

      <!-- Local Wordbooks Card (Local Mode) -->
      <Card v-if="isLocal" class="space-y-2.5 p-3">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Library class="h-3.5 w-3.5 text-primary" />
              <span class="truncate">本地词书：{{ book.name }}</span>
            </div>
            <p class="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
              本机 SQLite · 共 {{ localBooks.length }} 本 · 当前 {{ book.count }} 词
            </p>
          </div>
          <Button variant="soft" size="xs" @click="emit('openLocalImport')">管理 / 导入</Button>
        </div>
        <div v-if="localBooks.length > 1" class="space-y-1.5 pt-1">
          <div
            v-for="lb in localBooks"
            :key="lb.id"
            class="flex items-center justify-between gap-2 rounded-lg border border-contrast/[0.06] bg-contrast/[0.03] px-2.5 py-1.5"
          >
            <div class="min-w-0 flex-1">
              <div class="truncate text-xs font-medium text-foreground/90">{{ lb.name }}</div>
              <div class="font-mono text-[10px] text-muted-foreground">
                {{ lb.sourceFormat.toUpperCase() }} · {{ lb.count }} 词
              </div>
            </div>
            <Badge v-if="lb.id === book.bookId" variant="success">在学</Badge>
            <Button
              v-else
              variant="outline"
              size="xs"
              class="h-6 px-2 text-[10.5px]"
              @click="emit('switchLocalBook', lb.id)"
            >
              切换
            </Button>
          </div>
        </div>
      </Card>

      <!-- Current Book & Online Catalog Preview (Cloud Mode) -->
      <Card v-else class="space-y-2.5 p-3">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Library class="h-3.5 w-3.5 text-primary" />
              <span class="truncate">当前词书：{{ book.name }}</span>
            </div>
            <p class="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
              {{ book.book || '未加载' }} · ID {{ book.bookId || '-' }} · 共 {{ book.count }} 词
            </p>
          </div>
          <Button variant="outline" size="xs" @click="toggleCatalog">
            {{ catalogOpen ? '收起目录' : '在线词库' }}
          </Button>
        </div>

        <div v-if="catalogOpen" class="space-y-2 pt-1">
          <div class="flex flex-wrap items-center gap-1">
            <Button
              v-for="[k, label] in [
                ['mine', '我的'],
                ['custom', '自制'],
                ['studied', '学过'],
                ['all', '全部']
              ]"
              :key="k"
              :variant="bookFilter === k ? 'default' : 'outline'"
              size="xs"
              class="h-6 px-2 text-[10.5px]"
              @click="bookFilter = k as 'all' | 'mine' | 'custom' | 'studied'"
            >
              {{ label }}
            </Button>
            <span class="ml-auto font-mono text-[10px] text-muted-foreground">
              共 {{ matchedBooks.length }} 本
            </span>
          </div>

          <div class="lexis-search relative">
            <Search
              class="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground"
            />
            <Input
              v-model="bookSearch"
              placeholder="搜词书名 / 自制词书 / code…"
              class="h-7 pl-8 text-xs"
            />
          </div>

          <div v-if="booksLoading" class="py-4 text-center text-xs text-muted-foreground">
            正在拉取全量词库目录…
          </div>
          <div
            v-else-if="filteredBooks.length"
            class="max-h-48 space-y-1.5 overflow-y-auto lexis-scroll pr-1"
          >
            <div
              v-for="b in filteredBooks"
              :key="`${b.code}-${b.id}`"
              class="flex items-center justify-between gap-2 rounded-lg border border-line-soft bg-contrast/[0.03] px-2.5 py-1.5"
            >
              <div class="min-w-0 flex-1">
                <div class="truncate text-xs font-medium text-foreground/90">{{ b.name }}</div>
                <div class="font-mono text-[10px] text-muted-foreground">
                  {{ b.code }} · ID {{ b.id }} · {{ b.count }} 词
                </div>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <Badge v-if="b.code === 'V3_NEW_WORD'" variant="info">生词本</Badge>
                <Badge v-else-if="b.myTags?.includes('自制') || b.src === 1" variant="default">
                  自制
                </Badge>
                <Badge v-else-if="b.myTags?.includes('口令')" variant="info">口令</Badge>
                <Badge v-else-if="b.myTags?.includes('学过')" variant="secondary">学过</Badge>
                <Badge
                  v-if="
                    b.code === 'V3_NEW_WORD'
                      ? book.book === 'V3_NEW_WORD'
                      : b.id === book.bookId && b.code === book.book
                  "
                  variant="success"
                >
                  在学
                </Badge>
                <Badge v-else-if="b.url === '*' && b.code !== 'V3_NEW_WORD'" variant="outline">
                  不可切换
                </Badge>
                <Button
                  v-else
                  variant="outline"
                  size="xs"
                  data-act="switch-book"
                  class="h-6 px-2 text-[10.5px]"
                  :disabled="switchingBookId !== null"
                  @click="emit('switchBook', b)"
                >
                  {{
                    switchingBookId === b.id
                      ? b.code === 'V3_NEW_WORD'
                        ? '同步中…'
                        : '下载中…'
                      : '切换'
                  }}
                </Button>
              </div>
            </div>
          </div>
          <p v-else class="py-3 text-center text-[11px] text-muted-foreground">
            未找到匹配词书（可切到「全部」搜索全库）
          </p>
          <p class="text-[10px] leading-relaxed text-muted-foreground/80">
            点击「切换」即刻从云端下载词书包并缓存在本机（支持官方词书与自制词书）。
          </p>
        </div>
      </Card>
    </div>
  </div>
</template>
