<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { CheckCircle2, ChevronRight, Eye, Flame, Lightbulb, Volume2, VolumeX } from '@lucide/vue'
import type {
  AccentType,
  FsrsPreviewMap,
  SpellHintMode,
  WordDetail,
  WordItem,
  WordMark
} from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Card } from '@renderer/components/ui/card'
import { splitSyllables } from '@renderer/utils/syllables'

const props = defineProps<{
  word: WordItem
  detail: WordDetail | null
  accent: AccentType
  hintMode: SpellHintMode
  soundEnabled: boolean
  fsrsPreview?: FsrsPreviewMap | null
  active: boolean
}>()

const emit = defineEmits<{
  complete: [mark: WordMark]
  playWord: [accent: AccentType]
  'update:hintMode': [mode: SpellHintMode]
  'update:soundEnabled': [enabled: boolean]
  'update:solved': [solved: boolean]
}>()

interface SlotDescriptor {
  char: string
  isLetter: boolean
  letterIndex: number // 0..N-1 for letters, -1 for auto-filled punctuation/spaces
}

const HINT_OPTIONS: Array<{ value: SpellHintMode; label: string }> = [
  { value: 'first', label: '首字母' },
  { value: 'skeleton', label: '音节骨架' },
  { value: 'blind', label: '纯盲打' }
]

const typedLetters = ref('')
const wrongFlash = ref(false)
const mistakes = ref(0)
const usedHint = ref(false)
const gaveUp = ref(false)
const solved = ref(false)
const streak = ref(0)
const settledMark = ref<WordMark | null>(null)

let wrongTimer: ReturnType<typeof setTimeout> | null = null
let advanceTimer: ReturnType<typeof setTimeout> | null = null
let audioCtx: AudioContext | null = null

const slots = computed<SlotDescriptor[]>(() => {
  const raw = props.word.w.trim()
  const out: SlotDescriptor[] = []
  let lIdx = 0
  for (const ch of raw) {
    if (/[A-Za-z]/.test(ch)) {
      out.push({ char: ch, isLetter: true, letterIndex: lIdx++ })
    } else {
      out.push({ char: ch, isLetter: false, letterIndex: -1 })
    }
  }
  return out
})

const targetLetters = computed(() =>
  slots.value
    .filter((s) => s.isLetter)
    .map((s) => s.char)
    .join('')
)

const syllableHint = computed(() => {
  const s = splitSyllables(props.word.w)
  return s !== props.word.w ? s : ''
})

const slotSizeClass = computed(() => {
  const len = slots.value.length
  if (len <= 8) return 'h-10 w-8 text-base'
  if (len <= 10) return 'h-9 w-7 text-sm'
  if (len <= 13) return 'h-8 w-6 text-xs'
  return 'h-7 w-5 text-[11px]'
})

const mainExample = computed<{ en: string; zh: string } | null>(() => {
  const ex = props.detail?.ex?.[0]
  if (ex?.e) return { en: ex.e, zh: ex.c || '' }
  const rootEx = props.word.root?.ex
  if (rootEx) {
    const [en, ...zh] = rootEx.split('\n')
    if (en?.trim()) return { en: en.trim(), zh: zh.join(' ').trim() }
  }
  return null
})

// Split example sentence around occurrences of the target word for clean Cloze masking
const clozeParts = computed<Array<{ text: string; isTarget: boolean }>>(() => {
  const ex = mainExample.value?.en
  if (!ex) return []
  const w = props.word.w.trim()
  if (!w) return [{ text: ex, isTarget: false }]
  const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(\\b${escaped}[a-z]*\\b)`, 'gi')
  const out: Array<{ text: string; isTarget: boolean }> = []
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(ex)) !== null) {
    if (m.index > last) out.push({ text: ex.slice(last, m.index), isTarget: false })
    out.push({ text: m[0], isTarget: true })
    last = m.index + m[0].length
  }
  if (last < ex.length) out.push({ text: ex.slice(last), isTarget: false })
  return out.length ? out : [{ text: ex, isTarget: false }]
})

const liveTypedDisplay = computed(() => {
  const n = typedLetters.value.length
  if (!n) return ''
  let out = ''
  let seen = 0
  for (const s of slots.value) {
    if (!s.isLetter) {
      if (seen > 0 && (seen < n || seen === targetLetters.value.length)) {
        out += s.char
      }
    } else if (s.letterIndex < n) {
      out += typedLetters.value[s.letterIndex]
      seen += 1
    } else {
      break
    }
  }
  return out
})

const settlementSummary = computed(() => {
  const m = settledMark.value
  if (!m) return ''
  if (gaveUp.value) {
    return props.fsrsPreview ? '已展示拼写 · FSRS 将安排重练' : '已展示拼写 · 将加入队尾重练'
  }
  const nextLabel = props.fsrsPreview?.[m]?.label
  if (m === 'familiar') {
    return nextLabel
      ? `一次盲打拼对 · FSRS 安排 ${nextLabel}后复习`
      : '一次盲打拼对 · 已标记「认识」'
  }
  return nextLabel
    ? `巩固完成（失误 ${mistakes.value} 次）· FSRS ${nextLabel === '巩固' ? '稍后巩固' : `安排 ${nextLabel}后复习`}`
    : `巩固完成（失误 ${mistakes.value} 次）· 已标记「模糊」`
})

function playTone(freq: number, durSec: number, gainVal = 0.035): void {
  if (!props.soundEnabled) return
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) return
    if (!audioCtx) audioCtx = new AudioCtor()
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    const osc = audioCtx.createOscillator()
    const gain = audioCtx.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq
    gain.gain.setValueAtTime(gainVal, audioCtx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + durSec)
    osc.connect(gain)
    gain.connect(audioCtx.destination)
    osc.start()
    osc.stop(audioCtx.currentTime + durSec)
  } catch {
    // ignore Web Audio errors
  }
}

function clearTimers(): void {
  if (wrongTimer) {
    clearTimeout(wrongTimer)
    wrongTimer = null
  }
  if (advanceTimer) {
    clearTimeout(advanceTimer)
    advanceTimer = null
  }
}

function resetForWord(): void {
  clearTimers()
  typedLetters.value = ''
  wrongFlash.value = false
  mistakes.value = 0
  usedHint.value = false
  gaveUp.value = false
  solved.value = false
  settledMark.value = null
  emit('update:solved', false)
}

function getGhostHint(slot: SlotDescriptor): string {
  if (!slot.isLetter) return slot.char
  const total = targetLetters.value.length
  if (props.hintMode === 'blind') return ''
  if (props.hintMode === 'first') return slot.letterIndex === 0 ? slot.char : ''
  // skeleton mode: reveal start, end, and every 3rd letter subtly
  if (slot.letterIndex === 0 || slot.letterIndex === total - 1 || slot.letterIndex % 3 === 0) {
    return slot.char
  }
  return ''
}

function commitCompletion(): void {
  if (!settledMark.value) return
  const m = settledMark.value
  settledMark.value = null
  clearTimers()
  emit('complete', m)
}

function finishWord(isGiveUp: boolean): void {
  if (solved.value) return
  solved.value = true
  gaveUp.value = isGiveUp
  typedLetters.value = targetLetters.value
  emit('update:solved', true)

  const cleanPass = !isGiveUp && mistakes.value === 0 && !usedHint.value
  const mark: WordMark = isGiveUp ? 'unknown' : cleanPass ? 'familiar' : 'fuzzy'
  settledMark.value = mark

  if (cleanPass) {
    streak.value += 1
    playTone(784, 0.08, 0.04)
    setTimeout(() => playTone(1046, 0.13, 0.045), 65)
  } else if (!isGiveUp) {
    streak.value = 0
    playTone(660, 0.09, 0.035)
  } else {
    streak.value = 0
  }

  emit('playWord', props.accent)

  // Auto-advance smoothly on solved words (give-up waits for Enter / click so user can inspect)
  if (!isGiveUp) {
    advanceTimer = setTimeout(
      () => {
        advanceTimer = null
        commitCompletion()
      },
      cleanPass ? 900 : 1150
    )
  }
}

function handleLetter(ch: string): void {
  if (solved.value) return
  const target = targetLetters.value
  const expected = target[typedLetters.value.length]
  if (!expected) return

  if (ch.toLowerCase() === expected.toLowerCase()) {
    typedLetters.value += expected
    wrongFlash.value = false
    playTone(580 + typedLetters.value.length * 22, 0.04, 0.03)
    if (typedLetters.value.length === target.length) {
      finishWord(false)
    }
  } else {
    mistakes.value += 1
    wrongFlash.value = true
    playTone(195, 0.09, 0.045)
    if (wrongTimer) clearTimeout(wrongTimer)
    wrongTimer = setTimeout(() => {
      wrongFlash.value = false
    }, 360)
  }
}

function peekNextLetter(): void {
  if (solved.value) return
  const target = targetLetters.value
  if (typedLetters.value.length >= target.length) return
  usedHint.value = true
  typedLetters.value += target[typedLetters.value.length]
  wrongFlash.value = false
  playTone(520, 0.04, 0.025)
  if (typedLetters.value.length === target.length) {
    finishWord(false)
  }
}

function revealAll(): void {
  if (solved.value) return
  finishWord(true)
}

function handleKeydown(ev: KeyboardEvent): void {
  if (!props.active) return
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return
  const tag = (ev.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

  if (ev.key === 'Tab') {
    ev.preventDefault()
    peekNextLetter()
    return
  }
  if (ev.key === 'Backspace') {
    if (!solved.value && typedLetters.value.length > 0) {
      ev.preventDefault()
      typedLetters.value = typedLetters.value.slice(0, -1)
      wrongFlash.value = false
    }
    return
  }
  if (ev.key === 'Enter') {
    if (solved.value) {
      ev.preventDefault()
      commitCompletion()
    }
    return
  }
  if (ev.code === 'Space') {
    ev.preventDefault()
    emit('playWord', props.accent)
    return
  }
  if (/^[a-zA-Z]$/.test(ev.key)) {
    ev.preventDefault()
    handleLetter(ev.key)
  }
}

watch(
  () => props.word.id,
  () => {
    resetForWord()
  },
  { immediate: true }
)

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onUnmounted(() => {
  clearTimers()
  window.removeEventListener('keydown', handleKeydown)
  if (audioCtx) {
    void audioCtx.close().catch(() => {})
    audioCtx = null
  }
})
</script>

<template>
  <div
    data-panel="spell-panel"
    class="lexis-scroll flex min-h-0 flex-1 flex-col justify-between gap-2.5 overflow-y-auto px-4 py-3 select-none"
  >
    <div class="space-y-3">
      <!-- Hint mode strip + keyboard tick sound toggle + streak -->
      <div class="flex items-center justify-between gap-2">
        <div
          class="inline-flex items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5"
        >
          <button
            v-for="opt in HINT_OPTIONS"
            :key="opt.value"
            type="button"
            :data-spell-hint="opt.value"
            class="rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer"
            :class="
              hintMode === opt.value
                ? 'bg-primary/20 text-primary'
                : 'text-muted-foreground hover:text-foreground'
            "
            @click="emit('update:hintMode', opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>

        <div class="flex items-center gap-1.5">
          <span
            v-if="streak >= 2"
            class="inline-flex items-center gap-0.5 rounded-md bg-primary/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-primary"
          >
            <Flame class="h-3 w-3" />
            连对 {{ streak }}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            class="h-7 w-7 text-muted-foreground hover:text-foreground"
            :title="soundEnabled ? '关闭按键提示音' : '开启按键提示音'"
            @click="emit('update:soundEnabled', !soundEnabled)"
          >
            <Volume2 v-if="soundEnabled" class="h-3.5 w-3.5 text-primary/80" />
            <VolumeX v-else class="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <!-- Meaning Prompt Card -->
      <Card class="space-y-1.5 px-3.5 py-3 text-center">
        <div v-if="word.senses?.length" class="space-y-1">
          <div
            v-for="(s, idx) in word.senses.slice(0, 2)"
            :key="idx"
            class="flex items-baseline justify-center gap-1.5 text-[13.5px] leading-snug"
          >
            <span v-if="s.p" class="font-serif text-[11px] italic text-primary shrink-0">
              {{ s.p }}
            </span>
            <span class="font-medium text-foreground/95">{{ s.i }}</span>
          </div>
        </div>
        <div v-else class="text-xs text-muted-foreground">听发音盲打拼写当前单词</div>

        <div
          class="flex items-center justify-center gap-2 pt-0.5 text-[11px] text-muted-foreground"
        >
          <span>{{ targetLetters.length }} 字母</span>
          <template v-if="hintMode === 'skeleton' && syllableHint">
            <span>·</span>
            <span class="font-mono text-foreground/70">{{
              syllableHint.replace(/[a-zA-Z]/g, '·')
            }}</span>
          </template>
          <template v-if="solved">
            <span>·</span>
            <span class="font-mono font-semibold text-emerald-300">{{ word.w }}</span>
          </template>
        </div>
      </Card>

      <!-- Letter Slots Typing Area -->
      <div class="space-y-2 py-1">
        <div
          data-spell-slots="true"
          class="flex flex-wrap items-center justify-center"
          :class="[slots.length > 8 ? 'gap-1' : 'gap-1.5', wrongFlash ? 'spell-shake' : '']"
        >
          <template v-for="(slot, sIdx) in slots" :key="sIdx">
            <!-- Fixed punctuation / space separator (auto-skipped while typing) -->
            <span
              v-if="!slot.isLetter"
              class="flex items-center justify-center font-mono text-sm font-semibold text-muted-foreground/75"
              :class="slot.char === ' ' ? 'w-3' : 'px-0.5'"
            >
              {{ slot.char }}
            </span>

            <!-- Interactive Letter Box -->
            <div
              v-else
              class="flex items-center justify-center rounded-lg border font-mono font-bold transition-all"
              :class="[
                slotSizeClass,
                solved && !gaveUp
                  ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                  : solved && gaveUp
                    ? 'border-amber-400/50 bg-amber-500/12 text-amber-200'
                    : wrongFlash && slot.letterIndex === typedLetters.length
                      ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                      : slot.letterIndex < typedLetters.length
                        ? 'border-emerald-500/45 bg-emerald-500/[0.08] text-foreground'
                        : slot.letterIndex === typedLetters.length
                          ? 'border-primary bg-primary/[0.1] text-muted-foreground ring-2 ring-primary/30'
                          : 'border-contrast/12 bg-surface text-muted-foreground/60'
              ]"
            >
              <template v-if="slot.letterIndex < typedLetters.length">
                {{ typedLetters[slot.letterIndex] }}
              </template>
              <span v-else-if="getGhostHint(slot)" class="opacity-35">
                {{ getGhostHint(slot) }}
              </span>
              <span v-else class="h-0.5 w-2 rounded-full bg-contrast/20" />
            </div>
          </template>
        </div>

        <p data-spell-status class="min-h-[16px] text-center text-[11px]">
          <span v-if="wrongFlash" class="text-rose-300">字母不对，再试一次或按 Tab 提示</span>
          <span v-else-if="solved && !gaveUp" class="text-emerald-300 font-medium">
            拼写正确！按 Enter 立即切下一词
          </span>
          <span v-else-if="solved && gaveUp" class="text-amber-300">
            记住拼写后按 Enter，稍后会再考一遍
          </span>
          <span v-else class="text-muted-foreground">
            直接敲键盘盲打 · <kbd class="font-mono text-foreground/80">Tab</kbd> 提示 ·
            <kbd class="font-mono text-foreground/80">Space</kbd> 重听
          </span>
        </p>
      </div>

      <!-- Context Cloze Example -->
      <Card v-if="mainExample" class="px-3 py-2.5 text-xs leading-relaxed">
        <p class="text-foreground/92">
          <template v-for="(part, pIdx) in clozeParts" :key="pIdx">
            <strong
              v-if="part.isTarget && solved"
              class="font-semibold text-emerald-300 underline decoration-emerald-400/60 underline-offset-2"
            >
              {{ part.text }}
            </strong>
            <span
              v-else-if="part.isTarget"
              class="mx-0.5 inline-block min-w-[3.2em] border-b-[1.5px] border-dashed border-primary/75 px-1 text-center font-mono text-primary"
            >
              {{ liveTypedDisplay || '\u00a0' }}
            </span>
            <span v-else>{{ part.text }}</span>
          </template>
        </p>
        <p v-if="mainExample.zh" class="mt-1 text-[11.5px] text-muted-foreground">
          {{ mainExample.zh }}
        </p>
      </Card>
    </div>

    <!-- Bottom Controls / FSRS Settlement -->
    <div class="border-t border-line pt-2.5">
      <div v-if="!solved" class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="xs"
            data-spell-peek="true"
            class="h-7 px-2.5 text-[11px]"
            @click="peekNextLetter"
          >
            <Lightbulb class="h-3 w-3 text-primary" />
            提示一格
            <kbd class="ml-0.5 font-mono text-[9.5px] opacity-65">Tab</kbd>
          </Button>
          <Button
            variant="outline"
            size="xs"
            data-spell-reveal="true"
            class="h-7 px-2.5 text-[11px]"
            @click="revealAll"
          >
            <Eye class="h-3 w-3" />
            看拼写
          </Button>
        </div>
        <span class="font-mono text-[11px] text-muted-foreground">失误 {{ mistakes }} 次</span>
      </div>

      <div v-else class="flex items-center justify-between gap-2">
        <span
          class="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium"
          :class="gaveUp ? 'text-amber-300' : 'text-emerald-300'"
        >
          <CheckCircle2 v-if="!gaveUp" class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">{{ settlementSummary }}</span>
        </span>
        <Button
          variant="soft"
          size="xs"
          data-spell-continue="true"
          class="h-7 shrink-0 px-3 font-semibold"
          @click="commitCompletion"
        >
          {{ gaveUp ? '加入重练' : '下一词' }}
          <ChevronRight class="h-3 w-3" />
        </Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes spell-shake {
  0%,
  100% {
    transform: translateX(0);
  }
  20% {
    transform: translateX(-5px);
  }
  40% {
    transform: translateX(5px);
  }
  60% {
    transform: translateX(-4px);
  }
  80% {
    transform: translateX(4px);
  }
}

.spell-shake {
  animation: spell-shake 0.28s ease-in-out;
}
</style>
