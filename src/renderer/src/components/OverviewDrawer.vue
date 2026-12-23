<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  AlertCircle,
  BarChart3,
  ChevronLeft,
  Clock,
  Headphones,
  LogIn,
  PenTool,
  RefreshCw,
  Sparkles,
  Square,
  X
} from '@lucide/vue'
import type {
  AiCoachReport,
  BookMeta,
  DataSourceMode,
  OverviewData,
  OverviewDurationDay,
  OverviewLearnDay,
  ProgressState,
  SessionPublic,
  WordItem
} from '@shared/types'
import type { ToastTone } from '@renderer/composables/useLexisApp'
import { Button } from '@renderer/components/ui/button'
import { Card } from '@renderer/components/ui/card'
import { useWindowDrag } from '@renderer/composables/useWindowDrag'
import { useAiStream } from '@renderer/composables/useAiStream'
import AiMarkdownView from './AiMarkdownView.vue'

const props = defineProps<{
  session: SessionPublic | null
  dataSource?: DataSourceMode
  book?: BookMeta
  words?: WordItem[]
  progress?: ProgressState
  dailyGoal?: number
  learnedCount?: number
  favCount?: number
  aiEnabled?: boolean
  showBack?: boolean
}>()

const emit = defineEmits<{
  back: []
  close: []
  openSettings: []
  openAiSettings: []
  openWalkmanIds: [wordIds: number[], title: string]
  openDictationIds: [wordIds: number[], title: string]
  toast: [message: string, tone?: ToastTone]
}>()

const { onHeaderMouseDown } = useWindowDrag()
const coachStream = useAiStream('coach')
const coachReport = ref<AiCoachReport | null>(null)

const weakWordItems = computed(() => {
  const marks = props.progress?.marks || {}
  return (props.words || [])
    .filter((w) => {
      const m = marks[String(w.id)]
      return m === 'fuzzy' || m === 'unknown'
    })
    .slice(0, 25)
    .map((w) => ({
      id: w.id,
      w: w.w,
      meaning: w.senses?.[0]?.i || '',
      mark: marks[String(w.id)] || 'fuzzy'
    }))
})

const coachDisplayText = computed(() => {
  if (coachStream.streaming.value || coachStream.text.value) return coachStream.text.value
  return coachReport.value?.raw || ''
})

async function generateCoachReport(): Promise<void> {
  const reqId = coachStream.begin('coach')
  try {
    const plainOverview = data.value
      ? (JSON.parse(JSON.stringify(data.value)) as OverviewData)
      : null
    const plainWeak = weakWordItems.value.map((x) => ({
      id: x.id,
      w: x.w,
      meaning: x.meaning,
      mark: x.mark
    }))
    const res = await window.api.aiGenerateCoachReport({
      requestId: reqId,
      overview: plainOverview,
      bookName: props.book?.name || '',
      learnedCount: props.learnedCount ?? 0,
      totalCount: props.words?.length ?? 0,
      dailyGoal: props.dailyGoal ?? 10,
      weakWords: plainWeak,
      favCount: props.favCount ?? 0
    })
    if (coachStream.activeRequestId.value !== reqId) return
    if (res.ok && res.report) {
      coachReport.value = res.report
      coachStream.text.value = res.report.raw
      coachStream.finish(undefined, reqId)
    } else if (res.error && res.error !== '已取消') {
      coachStream.finish(res.error, reqId)
    } else {
      coachStream.finish(undefined, reqId)
    }
  } catch (err) {
    if (coachStream.activeRequestId.value !== reqId) return
    coachStream.finish(err instanceof Error ? err.message : String(err), reqId)
  }
}

function drillWeakInWalkman(): void {
  const ids = weakWordItems.value.map((x) => x.id)
  if (!ids.length) return
  emit('openWalkmanIds', ids, `顽固词特训 (${ids.length} 词)`)
}

function drillWeakInDictation(): void {
  const ids = weakWordItems.value.map((x) => x.id)
  if (!ids.length) return
  emit('openDictationIds', ids, `顽固词听写 (${ids.length} 词)`)
}

const isLocal = computed(() => props.dataSource === 'local')
const hasOverviewAccess = computed(() => isLocal.value || !!props.session?.uid)

const loading = ref(false)
const error = ref<string | null>(null)
const data = ref<OverviewData | null>(null)

// Each chart card manages its own independent week/month tab & active selection
const learnRange = ref<'week' | 'month'>('week')
const durationRange = ref<'week' | 'month'>('week')
const selectedLearnIdx = ref(0)
const selectedDurationIdx = ref(0)

const learnItems = computed<OverviewLearnDay[]>(() => {
  if (!data.value) return []
  return learnRange.value === 'week'
    ? data.value.week.learnList
    : data.value.month.learnList.slice(-6)
})

const durationItems = computed<OverviewDurationDay[]>(() => {
  if (!data.value) return []
  return durationRange.value === 'week'
    ? data.value.week.durationList
    : data.value.month.durationList.slice(-6)
})

watch(
  learnItems,
  (list) => {
    selectedLearnIdx.value = Math.max(0, list.length - 1)
  },
  { immediate: true }
)

watch(
  durationItems,
  (list) => {
    selectedDurationIdx.value = Math.max(0, list.length - 1)
  },
  { immediate: true }
)

// ---------- Bar chart layout (单词输入量) ----------
const BAR_SVG_W = 340
const BAR_SVG_H = 166
const BAR_TOP_Y = 24
const BAR_BASE_Y = 136
const BAR_USABLE_H = BAR_BASE_Y - BAR_TOP_Y - 6
const BAR_LABEL_Y = 155
const BAR_WIDTH = 9
const BAR_SEG_GAP = 3

interface BarSlot {
  idx: number
  date: string
  learnNum: number
  reviewNum: number
  total: number
  cx: number
  colX: number
  colW: number
  learnH: number
  learnY: number
  reviewH: number
  reviewY: number
  topY: number
  selected: boolean
}

const barSlots = computed<BarSlot[]>(() => {
  const list = learnItems.value
  const count = list.length
  if (!count) return []
  const padX = 12
  const colW = (BAR_SVG_W - padX * 2) / count
  const maxTotal = Math.max(...list.map((d) => d.learnNum + d.reviewNum), 0)

  return list.map((d, idx) => {
    const cx = padX + colW * (idx + 0.5)
    const colX = padX + colW * idx
    const learn = Math.max(0, d.learnNum)
    const review = Math.max(0, d.reviewNum)
    const total = learn + review
    let learnH = 0
    let reviewH = 0

    if (total > 0 && maxTotal > 0) {
      if (learn > 0 && review > 0) {
        const rawTotal = Math.min(BAR_USABLE_H, Math.max(19, (total / maxTotal) * BAR_USABLE_H))
        const usable = Math.max(14, rawTotal - BAR_SEG_GAP)
        learnH = Math.max(7, (learn / total) * usable)
        reviewH = Math.max(7, usable - learnH)
        if (learnH + reviewH + BAR_SEG_GAP > BAR_USABLE_H) {
          const scale = (BAR_USABLE_H - BAR_SEG_GAP) / (learnH + reviewH)
          learnH *= scale
          reviewH *= scale
        }
      } else if (learn > 0) {
        learnH = Math.min(BAR_USABLE_H, Math.max(8, (learn / maxTotal) * BAR_USABLE_H))
      } else if (review > 0) {
        reviewH = Math.min(BAR_USABLE_H, Math.max(8, (review / maxTotal) * BAR_USABLE_H))
      }
    }

    const learnY = BAR_BASE_Y - learnH
    const reviewY = learnH > 0 ? learnY - BAR_SEG_GAP - reviewH : BAR_BASE_Y - reviewH
    const topY = reviewH > 0 ? reviewY : learnH > 0 ? learnY : BAR_BASE_Y

    return {
      idx,
      date: d.date,
      learnNum: learn,
      reviewNum: review,
      total,
      cx,
      colX,
      colW,
      learnH,
      learnY,
      reviewH,
      reviewY,
      topY,
      selected: idx === selectedLearnIdx.value
    }
  })
})

const selectedLearn = computed<OverviewLearnDay | null>(
  () => learnItems.value[selectedLearnIdx.value] ?? null
)

const learnSummaryLabels = computed(() => {
  const list = learnItems.value
  const item = selectedLearn.value
  const isLatest = list.length > 0 && selectedLearnIdx.value === list.length - 1
  if (learnRange.value === 'week') {
    if (isLatest || !item || item.date === '今日') {
      return { learn: '当日学习', review: '当日复习' }
    }
    return { learn: `${item.date} 学习`, review: `${item.date} 复习` }
  }
  if (isLatest || !item || item.date === '本月') {
    return { learn: '当月学习', review: '当月复习' }
  }
  return { learn: `${item.date}月学习`, review: `${item.date}月复习` }
})

// ---------- Line chart layout (学习时长) ----------
const LINE_SVG_W = 340
const LINE_SVG_H = 168
const LINE_TOP_Y = 26
const LINE_BASE_Y = 138
const LINE_USABLE_H = LINE_BASE_Y - LINE_TOP_Y - 6
const LINE_LABEL_Y = 157

interface LinePoint {
  idx: number
  date: string
  duration: number
  cx: number
  cy: number
  colX: number
  colW: number
  selected: boolean
}

const linePoints = computed<LinePoint[]>(() => {
  const list = durationItems.value
  const count = list.length
  if (!count) return []
  const padX = 14
  const colW = (LINE_SVG_W - padX * 2) / count
  const maxVal = Math.max(...list.map((d) => d.duration), 0)

  return list.map((d, idx) => {
    const cx = padX + colW * (idx + 0.5)
    const colX = padX + colW * idx
    const duration = Math.max(0, d.duration)
    const cy = maxVal > 0 ? LINE_BASE_Y - (duration / maxVal) * LINE_USABLE_H : LINE_BASE_Y
    return {
      idx,
      date: d.date,
      duration,
      cx,
      cy,
      colX,
      colW,
      selected: idx === selectedDurationIdx.value
    }
  })
})

const lineHasPositive = computed(() => linePoints.value.some((p) => p.duration > 0))

const polylinePoints = computed(() =>
  linePoints.value.map((p) => `${p.cx.toFixed(1)},${p.cy.toFixed(1)}`).join(' ')
)

const areaPolygonPoints = computed(() => {
  const pts = linePoints.value
  if (pts.length < 2) return ''
  const first = pts[0]
  const last = pts[pts.length - 1]
  return `${first.cx.toFixed(1)},${LINE_BASE_Y} ${polylinePoints.value} ${last.cx.toFixed(1)},${LINE_BASE_Y}`
})

const selectedDuration = computed<OverviewDurationDay | null>(
  () => durationItems.value[selectedDurationIdx.value] ?? null
)

const durationSummaryLabel = computed(() => {
  const list = durationItems.value
  const item = selectedDuration.value
  const isLatest = list.length > 0 && selectedDurationIdx.value === list.length - 1
  if (durationRange.value === 'week') {
    if (isLatest || !item || item.date === '今日') return '当日时长'
    return `${item.date} 时长`
  }
  if (isLatest || !item || item.date === '本月') return '当月学习'
  return `${item.date}月学习`
})

const totalDurationNum = computed(() => data.value?.week.totalDurationNum ?? 0)

async function fetchOverview(force = false): Promise<void> {
  if (!hasOverviewAccess.value) {
    data.value = null
    error.value = null
    return
  }
  loading.value = true
  error.value = null
  try {
    const res = await window.api.getOverview({ force })
    if (res.ok && res.data) {
      data.value = res.data
      if (force) {
        emit('toast', '概览数据已更新', 'success')
      }
    } else {
      if (res.data) {
        data.value = res.data
      }
      const msg = res.error || '加载学习轨迹失败'
      error.value = msg
      emit('toast', `获取概览失败：${msg}`, 'error')
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    error.value = msg
    emit('toast', `获取概览失败：${msg}`, 'error')
  } finally {
    loading.value = false
  }
}

watch([() => props.session?.uid, () => props.dataSource], () => {
  if (hasOverviewAccess.value) {
    void fetchOverview(false)
  } else {
    data.value = null
    error.value = null
  }
})

onMounted(async () => {
  if (hasOverviewAccess.value) {
    void fetchOverview(false)
  }
  if (props.aiEnabled) {
    coachReport.value = await window.api.aiGetCoachReport()
  }
})

function handleBack(): void {
  if (props.showBack) {
    emit('back')
  } else {
    emit('close')
  }
}
</script>

<template>
  <div
    class="lexis-drawer-surface fixed inset-0 z-30 flex flex-col overflow-hidden rounded-[22px]"
    data-drawer="overview"
  >
    <!-- Header -->
    <div
      class="lexis-topbar flex items-center justify-between border-b border-line px-3.5 py-3 cursor-grab active:cursor-grabbing"
      @mousedown="onHeaderMouseDown"
    >
      <div class="flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon-sm"
          data-act="back-overview"
          title="返回"
          @click="handleBack"
        >
          <ChevronLeft class="h-4 w-4" />
        </Button>
        <h2 class="text-sm font-semibold tracking-tight">概览</h2>
      </div>
      <div class="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          data-act="refresh-overview"
          :disabled="!hasOverviewAccess || loading"
          title="刷新学习轨迹"
          @click="fetchOverview(true)"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="loading ? 'animate-spin' : ''" />
        </Button>
        <Button variant="ghost" size="icon-sm" data-act="close-overview" @click="emit('close')">
          <X class="h-4 w-4" />
        </Button>
      </div>
    </div>

    <!-- Scrollable content -->
    <div class="lexis-scroll min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5">
      <!-- Unauthenticated empty state -->
      <Card
        v-if="!hasOverviewAccess"
        data-state="overview-guest"
        class="flex flex-col items-center justify-center px-5 py-10 text-center"
      >
        <div
          class="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-primary/30 bg-primary/15 text-primary"
        >
          <BarChart3 class="h-5 w-5" />
        </div>
        <p class="text-sm font-semibold text-foreground">登录后查看学习轨迹</p>
        <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          登录云端账号后，可同步近一周与近六个月的单词输入量和学习时长趋势图，或切换至「纯本地词库」离线统计。
        </p>
        <Button size="sm" class="mt-4" data-act="overview-goto-login" @click="emit('openSettings')">
          <LogIn class="h-3.5 w-3.5" />
          前往登录
        </Button>
      </Card>

      <!-- Initial loading skeleton -->
      <template v-else-if="loading && !data">
        <div v-for="n in 2" :key="n" class="space-y-2">
          <div class="h-4 w-24 animate-pulse rounded bg-contrast/[0.08]" />
          <Card class="space-y-3 p-3.5">
            <div class="mx-auto flex w-40 justify-center gap-6">
              <div class="h-4 w-14 animate-pulse rounded bg-contrast/[0.08]" />
              <div class="h-4 w-14 animate-pulse rounded bg-contrast/[0.06]" />
            </div>
            <div class="flex h-[160px] items-end justify-around px-3 pb-3">
              <div
                v-for="bar in 7"
                :key="bar"
                class="w-2.5 animate-pulse rounded-full bg-contrast/[0.07]"
                :style="{ height: `${24 + ((bar * 19) % 72)}px` }"
              />
            </div>
            <div class="grid grid-cols-2 gap-3 border-t border-line-soft pt-3">
              <div class="space-y-1.5">
                <div class="h-3 w-12 animate-pulse rounded bg-contrast/[0.06]" />
                <div class="h-6 w-16 animate-pulse rounded bg-contrast/[0.09]" />
              </div>
              <div class="space-y-1.5">
                <div class="h-3 w-12 animate-pulse rounded bg-contrast/[0.06]" />
                <div class="h-6 w-16 animate-pulse rounded bg-contrast/[0.09]" />
              </div>
            </div>
          </Card>
        </div>
      </template>

      <!-- Full error state (when no cached data available) -->
      <Card
        v-else-if="error && !data"
        data-state="overview-error"
        class="flex flex-col items-center justify-center px-5 py-9 text-center"
      >
        <div
          class="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-rose-500/30 bg-rose-500/15 text-rose-400"
        >
          <AlertCircle class="h-5 w-5" />
        </div>
        <p class="text-sm font-medium text-foreground">获取学习轨迹失败</p>
        <p class="mt-1 max-w-[260px] break-all text-xs text-muted-foreground">{{ error }}</p>
        <Button
          variant="outline"
          size="sm"
          class="mt-4"
          data-act="overview-retry"
          @click="fetchOverview(true)"
        >
          <RefreshCw class="h-3.5 w-3.5" />
          重试
        </Button>
      </Card>

      <!-- Main charts view -->
      <template v-else-if="data">
        <!-- Non-blocking error notice if refresh failed while stale data is visible -->
        <div
          v-if="error"
          data-state="overview-stale-error"
          class="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200"
        >
          <span class="truncate">刷新失败（{{ error }}），当前显示上次数据</span>
          <Button
            variant="ghost"
            size="xs"
            class="h-6 shrink-0 px-2 text-[11px] text-rose-200 hover:bg-rose-500/20"
            @click="fetchOverview(true)"
          >
            重试
          </Button>
        </div>

        <!-- Card 1: 单词输入量 -->
        <section class="space-y-2" data-card="word-input">
          <div class="flex items-center gap-1.5 px-0.5">
            <svg
              class="h-3.5 w-3.5 shrink-0 text-amber-400"
              viewBox="0 0 16 16"
              fill="currentColor"
              aria-hidden="true"
            >
              <rect x="2" y="3" width="12" height="2" rx="1" />
              <rect x="2" y="7" width="8.5" height="2" rx="1" />
              <rect x="2" y="11" width="5" height="2" rx="1" />
            </svg>
            <h3 class="text-[13px] font-semibold text-foreground">单词输入量</h3>
          </div>

          <Card class="border-line bg-contrast/[0.035] p-3.5">
            <!-- Range Tabs -->
            <div class="flex items-center justify-center gap-7">
              <button
                type="button"
                data-act="learn-tab-week"
                class="relative pb-2 text-xs font-medium transition-colors"
                :class="
                  learnRange === 'week'
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:text-foreground/80'
                "
                @click="learnRange = 'week'"
              >
                最近一周
                <span
                  v-if="learnRange === 'week'"
                  class="absolute bottom-0 left-1/2 h-[2.5px] w-4 -translate-x-1/2 rounded-full bg-amber-400"
                />
              </button>
              <button
                type="button"
                data-act="learn-tab-month"
                class="relative pb-2 text-xs font-medium transition-colors"
                :class="
                  learnRange === 'month'
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:text-foreground/80'
                "
                @click="learnRange = 'month'"
              >
                按月查看
                <span
                  v-if="learnRange === 'month'"
                  class="absolute bottom-0 left-1/2 h-[2.5px] w-4 -translate-x-1/2 rounded-full bg-amber-400"
                />
              </button>
            </div>

            <!-- Legend -->
            <div
              class="mt-1 flex items-center justify-end gap-3 text-[10.5px] text-muted-foreground"
            >
              <span class="inline-flex items-center gap-1">
                <span class="h-2 w-2 rounded-full bg-amber-400" />
                学习
              </span>
              <span class="inline-flex items-center gap-1">
                <span class="h-2 w-2 rounded-full bg-violet-400" />
                复习
              </span>
            </div>

            <!-- Stacked Bar SVG -->
            <div class="mt-1">
              <svg
                :viewBox="`0 0 ${BAR_SVG_W} ${BAR_SVG_H}`"
                class="h-[166px] w-full select-none overflow-visible"
                role="img"
                aria-label="单词输入量柱状图"
              >
                <!-- Baseline -->
                <line
                  x1="8"
                  :y1="BAR_BASE_Y"
                  :x2="BAR_SVG_W - 8"
                  :y2="BAR_BASE_Y"
                  stroke="var(--line)"
                  stroke-width="1"
                />

                <template v-if="barSlots.length">
                  <g
                    v-for="slot in barSlots"
                    :key="`bar-${learnRange}-${slot.idx}-${slot.date}`"
                    class="cursor-pointer"
                    @click="selectedLearnIdx = slot.idx"
                  >
                    <!-- Subtle vertical guide line -->
                    <line
                      :x1="slot.cx"
                      :y1="BAR_TOP_Y - 12"
                      :x2="slot.cx"
                      :y2="BAR_BASE_Y"
                      :stroke="slot.selected ? 'var(--chart-guide-selected)' : 'var(--chart-guide)'"
                      stroke-width="1"
                    />

                    <!-- Learn segment (bottom) -->
                    <rect
                      v-if="slot.learnH > 0"
                      :x="slot.cx - BAR_WIDTH / 2"
                      :y="slot.learnY"
                      :width="BAR_WIDTH"
                      :height="slot.learnH"
                      :rx="BAR_WIDTH / 2"
                      fill="var(--chart-learn)"
                      :fill-opacity="slot.selected ? 1 : 0.42"
                      class="transition-all duration-150"
                    />

                    <!-- Review segment (top) -->
                    <rect
                      v-if="slot.reviewH > 0"
                      :x="slot.cx - BAR_WIDTH / 2"
                      :y="slot.reviewY"
                      :width="BAR_WIDTH"
                      :height="slot.reviewH"
                      :rx="BAR_WIDTH / 2"
                      fill="var(--chart-review)"
                      :fill-opacity="slot.selected ? 1 : 0.42"
                      class="transition-all duration-150"
                    />

                    <!-- Value label on selected bar (or when non-zero & selected) -->
                    <text
                      v-if="slot.selected && slot.total > 0"
                      :x="slot.cx"
                      :y="Math.max(12, slot.topY - 7)"
                      text-anchor="middle"
                      fill="var(--chart-value)"
                      font-size="10.5"
                      font-weight="600"
                      class="font-mono tabular-nums"
                    >
                      {{ slot.total }}
                    </text>

                    <!-- X-axis date label -->
                    <text
                      :x="slot.cx"
                      :y="BAR_LABEL_Y"
                      text-anchor="middle"
                      :fill="slot.selected ? 'var(--chart-learn)' : 'var(--chart-label)'"
                      :font-weight="slot.selected ? 600 : 400"
                      font-size="10"
                      class="font-mono"
                    >
                      {{ slot.date }}
                    </text>

                    <!-- Full-column interactive hit target -->
                    <rect
                      :x="slot.colX"
                      y="0"
                      :width="slot.colW"
                      :height="BAR_SVG_H"
                      fill="transparent"
                    />
                  </g>
                </template>
                <text
                  v-else
                  :x="BAR_SVG_W / 2"
                  :y="BAR_BASE_Y - 46"
                  text-anchor="middle"
                  fill="var(--chart-axis)"
                  font-size="11"
                >
                  暂无学习记录
                </text>
              </svg>
            </div>

            <!-- Summary footer -->
            <div class="mt-2.5 grid grid-cols-2 gap-3 border-t border-line-soft pt-3">
              <div>
                <div class="text-[11px] text-muted-foreground">{{ learnSummaryLabels.learn }}</div>
                <div class="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
                  <span class="text-xl font-bold text-foreground" data-val="learn-count">
                    {{ selectedLearn?.learnNum ?? 0 }}
                  </span>
                  <span class="text-[11px] text-muted-foreground">词</span>
                </div>
              </div>
              <div>
                <div class="text-[11px] text-muted-foreground">{{ learnSummaryLabels.review }}</div>
                <div class="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
                  <span class="text-xl font-bold text-foreground" data-val="review-count">
                    {{ selectedLearn?.reviewNum ?? 0 }}
                  </span>
                  <span class="text-[11px] text-muted-foreground">词</span>
                </div>
              </div>
            </div>
          </Card>
        </section>

        <!-- Card 2: 学习时长 -->
        <section class="space-y-2" data-card="study-duration">
          <div class="flex items-center gap-1.5 px-0.5">
            <Clock class="h-3.5 w-3.5 text-rose-400" />
            <h3 class="text-[13px] font-semibold text-foreground">学习时长</h3>
          </div>

          <Card class="border-line bg-contrast/[0.035] p-3.5">
            <!-- Range Tabs -->
            <div class="flex items-center justify-center gap-7">
              <button
                type="button"
                data-act="duration-tab-week"
                class="relative pb-2 text-xs font-medium transition-colors"
                :class="
                  durationRange === 'week'
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:text-foreground/80'
                "
                @click="durationRange = 'week'"
              >
                最近一周
                <span
                  v-if="durationRange === 'week'"
                  class="absolute bottom-0 left-1/2 h-[2.5px] w-4 -translate-x-1/2 rounded-full bg-amber-400"
                />
              </button>
              <button
                type="button"
                data-act="duration-tab-month"
                class="relative pb-2 text-xs font-medium transition-colors"
                :class="
                  durationRange === 'month'
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:text-foreground/80'
                "
                @click="durationRange = 'month'"
              >
                按月查看
                <span
                  v-if="durationRange === 'month'"
                  class="absolute bottom-0 left-1/2 h-[2.5px] w-4 -translate-x-1/2 rounded-full bg-amber-400"
                />
              </button>
            </div>

            <!-- Line Chart SVG -->
            <div class="mt-2">
              <svg
                :viewBox="`0 0 ${LINE_SVG_W} ${LINE_SVG_H}`"
                class="h-[168px] w-full select-none overflow-visible"
                role="img"
                aria-label="学习时长折线图"
              >
                <defs>
                  <linearGradient id="lexisDurationArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="var(--chart-learn)" stop-opacity="0.16" />
                    <stop offset="100%" stop-color="var(--chart-learn)" stop-opacity="0" />
                  </linearGradient>
                </defs>

                <!-- Baseline -->
                <line
                  x1="8"
                  :y1="LINE_BASE_Y"
                  :x2="LINE_SVG_W - 8"
                  :y2="LINE_BASE_Y"
                  stroke="var(--line)"
                  stroke-width="1"
                />

                <template v-if="linePoints.length">
                  <!-- Vertical guide lines -->
                  <line
                    v-for="pt in linePoints"
                    :key="`guide-${durationRange}-${pt.idx}`"
                    :x1="pt.cx"
                    :y1="LINE_TOP_Y - 12"
                    :x2="pt.cx"
                    :y2="LINE_BASE_Y"
                    :stroke="pt.selected ? 'var(--chart-guide-selected)' : 'var(--chart-guide)'"
                    stroke-width="1"
                  />

                  <!-- Subtle gradient fill beneath line -->
                  <polygon
                    v-if="lineHasPositive && areaPolygonPoints"
                    :points="areaPolygonPoints"
                    fill="url(#lexisDurationArea)"
                  />

                  <!-- Connecting polyline -->
                  <polyline
                    v-if="linePoints.length >= 2"
                    :points="polylinePoints"
                    fill="none"
                    stroke="var(--chart-trend)"
                    stroke-width="1.6"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />

                  <!-- Points + labels + hit targets -->
                  <g
                    v-for="pt in linePoints"
                    :key="`pt-${durationRange}-${pt.idx}-${pt.date}`"
                    class="cursor-pointer"
                    @click="selectedDurationIdx = pt.idx"
                  >
                    <!-- Selected outer glow -->
                    <circle
                      v-if="pt.selected"
                      :cx="pt.cx"
                      :cy="pt.cy"
                      r="7.5"
                      fill="var(--chart-learn)"
                      fill-opacity="0.22"
                    />

                    <!-- Data point dot -->
                    <circle
                      :cx="pt.cx"
                      :cy="pt.cy"
                      :r="pt.selected ? 4 : 2.8"
                      :fill="
                        pt.selected
                          ? 'var(--chart-learn)'
                          : pt.duration > 0
                            ? 'rgba(148, 163, 184, 0.85)'
                            : 'rgba(148, 163, 184, 0.45)'
                      "
                      class="transition-all duration-150"
                    />

                    <!-- Value label above dot -->
                    <text
                      :x="pt.cx"
                      :y="Math.max(12, pt.cy - 9)"
                      text-anchor="middle"
                      :fill="pt.selected ? 'var(--chart-learn)' : 'var(--chart-label)'"
                      :font-size="pt.selected ? 10.5 : 9.5"
                      :font-weight="pt.selected ? 600 : 400"
                      class="font-mono tabular-nums"
                    >
                      {{ pt.duration }}
                    </text>

                    <!-- X-axis date label -->
                    <text
                      :x="pt.cx"
                      :y="LINE_LABEL_Y"
                      text-anchor="middle"
                      :fill="pt.selected ? 'var(--chart-learn)' : 'var(--chart-label)'"
                      :font-weight="pt.selected ? 600 : 400"
                      font-size="10"
                      class="font-mono"
                    >
                      {{ pt.date }}
                    </text>

                    <!-- Full-column interactive hit target -->
                    <rect
                      :x="pt.colX"
                      y="0"
                      :width="pt.colW"
                      :height="LINE_SVG_H"
                      fill="transparent"
                    />
                  </g>
                </template>
                <text
                  v-else
                  :x="LINE_SVG_W / 2"
                  :y="LINE_BASE_Y - 46"
                  text-anchor="middle"
                  fill="var(--chart-axis)"
                  font-size="11"
                >
                  暂无时长记录
                </text>
              </svg>
            </div>

            <!-- Summary footer -->
            <div class="mt-2.5 grid grid-cols-2 gap-3 border-t border-line-soft pt-3">
              <div>
                <div class="text-[11px] text-muted-foreground">{{ durationSummaryLabel }}</div>
                <div class="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
                  <span class="text-xl font-bold text-foreground" data-val="duration-current">
                    {{ selectedDuration?.duration ?? 0 }}
                  </span>
                  <span class="text-[11px] text-muted-foreground">分钟</span>
                </div>
              </div>
              <div>
                <div class="text-[11px] text-muted-foreground">总时长</div>
                <div class="mt-1 flex items-baseline gap-1 font-mono tabular-nums">
                  <span class="text-xl font-bold text-foreground" data-val="duration-total">
                    {{ totalDurationNum }}
                  </span>
                  <span class="text-[11px] text-muted-foreground">分钟</span>
                </div>
              </div>
            </div>
          </Card>
        </section>
      </template>

      <!-- AI Study Coach & Weak Words Drill (BYOK Local Layer) -->
      <section v-if="aiEnabled" class="space-y-2 pt-1" data-panel="ai-coach">
        <div class="flex items-center justify-between px-0.5">
          <div class="flex items-center gap-1.5">
            <Sparkles class="h-3.5 w-3.5 text-primary" />
            <h3 class="text-[13px] font-semibold text-foreground">AI 学习复盘</h3>
          </div>
          <Button
            v-if="coachStream.streaming.value"
            variant="outline"
            size="xs"
            class="h-6 px-2 text-[10.5px]"
            @click="coachStream.cancel()"
          >
            <Square class="h-2.5 w-2.5 fill-current" />
            停止
          </Button>
          <Button
            v-else
            variant="soft"
            size="xs"
            class="h-6 px-2 text-[10.5px]"
            data-act="ai-generate-coach"
            @click="generateCoachReport"
          >
            <Sparkles class="h-3 w-3" />
            {{ coachDisplayText ? '重新复盘' : '生成本周复盘' }}
          </Button>
        </div>

        <Card class="space-y-2.5 p-3">
          <div
            v-if="coachStream.error.value"
            class="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-300"
          >
            <span class="min-w-0 flex-1 break-words">{{ coachStream.error.value }}</span>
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
            v-if="coachDisplayText || coachStream.streaming.value"
            :text="coachDisplayText"
            :streaming="coachStream.streaming.value"
            compact
          />
          <p v-else class="text-xs leading-relaxed text-muted-foreground">
            结合脱敏后的周/月学习轨迹与本机「模糊/不认识」标记（当前共
            {{ weakWordItems.length }} 个顽固词），生成节奏诊断与薄弱词突破建议。
          </p>

          <div
            v-if="weakWordItems.length"
            class="grid grid-cols-2 gap-2 border-t border-line-soft pt-2.5"
          >
            <Button
              variant="soft"
              size="xs"
              class="h-7 text-[11px]"
              data-act="coach-drill-walkman"
              @click="drillWeakInWalkman"
            >
              <Headphones class="h-3 w-3" />
              顽固词随身听 ({{ weakWordItems.length }})
            </Button>
            <Button
              variant="outline"
              size="xs"
              class="h-7 text-[11px]"
              data-act="coach-drill-dictation"
              @click="drillWeakInDictation"
            >
              <PenTool class="h-3 w-3 text-sky-400" />
              顽固词听写
            </Button>
          </div>
        </Card>
      </section>
    </div>
  </div>
</template>
