<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { AlertTriangle, ChevronDown, ChevronUp, Keyboard, RotateCcw, X } from '@lucide/vue'
import type { StudyKeyAction, StudyKeyPreset, StudyKeybindings } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Card } from '@renderer/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import {
  STUDY_KEY_ACTIONS,
  STUDY_KEY_PRESETS,
  eventToKeyToken,
  findKeyConflicts,
  formatKeyLabel,
  normalizeKeybindings
} from '@renderer/utils/keybindings'

const props = defineProps<{
  keybindings?: StudyKeybindings
  isMac: boolean
}>()

const emit = defineEmits<{
  saveKeybindings: [kb: StudyKeybindings]
}>()

const kb = computed(() => normalizeKeybindings(props.keybindings))
const conflicts = computed(() => findKeyConflicts(kb.value))
const hasConflict = computed(() => Object.values(conflicts.value).some(Boolean))

const expanded = ref(kb.value.preset !== 'default')
const recordingAction = ref<StudyKeyAction | null>(null)

function stopRecording(): void {
  recordingAction.value = null
  window.removeEventListener('keydown', onRecordKeydown, true)
}

function onRecordKeydown(ev: KeyboardEvent): void {
  if (!recordingAction.value) return
  ev.preventDefault()
  ev.stopPropagation()
  ev.stopImmediatePropagation()
  if (ev.key === 'Escape') {
    stopRecording()
    return
  }
  const token = eventToKeyToken(ev)
  if (!token) return
  const act = recordingAction.value
  const next: StudyKeybindings = {
    ...kb.value,
    preset: 'custom',
    [act]: token
  }
  stopRecording()
  emit('saveKeybindings', next)
}

function startRecording(action: StudyKeyAction): void {
  if (recordingAction.value === action) {
    stopRecording()
    return
  }
  stopRecording()
  recordingAction.value = action
  window.addEventListener('keydown', onRecordKeydown, true)
}

function clearAction(action: StudyKeyAction): void {
  stopRecording()
  emit('saveKeybindings', {
    ...kb.value,
    preset: 'custom',
    [action]: ''
  })
}

function onSelectPreset(raw: unknown): void {
  stopRecording()
  const val = String(raw || 'default') as StudyKeyPreset
  if (val === 'default' || val === 'mobile') {
    emit('saveKeybindings', { ...STUDY_KEY_PRESETS[val].bindings })
    if (val === 'mobile') expanded.value = true
  } else {
    expanded.value = true
    emit('saveKeybindings', { ...kb.value, preset: 'custom' })
  }
}

function resetToDefault(): void {
  stopRecording()
  emit('saveKeybindings', { ...STUDY_KEY_PRESETS.default.bindings })
}

const presetSummary = computed(() => {
  if (kb.value.preset === 'mobile') return STUDY_KEY_PRESETS.mobile.desc
  if (kb.value.preset === 'default') return STUDY_KEY_PRESETS.default.desc
  return `认识 ${formatKeyLabel(kb.value.familiar, props.isMac, true) || '-'} · 模糊 ${formatKeyLabel(kb.value.fuzzy, props.isMac, true) || '-'} · 不认识 ${formatKeyLabel(kb.value.unknown, props.isMac, true) || '-'} · 熟 ${formatKeyLabel(kb.value.known, props.isMac, true) || '-'}`
})

onUnmounted(() => {
  stopRecording()
})
</script>

<template>
  <Card class="space-y-2.5 p-3 text-xs" data-panel="study-keybindings">
    <div class="flex items-center justify-between gap-2">
      <span class="flex items-center gap-1.5 font-medium text-foreground">
        <Keyboard class="h-3.5 w-3.5 text-primary shrink-0" />
        学习快捷键方案
      </span>
      <Select :model-value="kb.preset" @update:model-value="onSelectPreset">
        <SelectTrigger class="h-7 w-44 text-[11px]" data-act="keybind-preset">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="default">Vocap 默认 (1-4)</SelectItem>
          <SelectItem value="mobile">移动端键位 (Q/W/E)</SelectItem>
          <SelectItem value="custom">自定义按键</SelectItem>
        </SelectContent>
      </Select>
    </div>

    <p class="text-[10.5px] leading-relaxed text-muted-foreground">
      {{ presetSummary }}
    </p>

    <div
      v-if="hasConflict"
      class="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[10.5px] text-amber-200"
    >
      <AlertTriangle class="h-3.5 w-3.5 shrink-0" />
      <span>存在重复绑定的按键，请修改标黄项以免互相覆盖。</span>
    </div>

    <div class="flex items-center justify-between border-t border-line-soft pt-2">
      <button
        type="button"
        class="flex items-center gap-1 text-[11px] font-medium text-primary hover:text-primary/85 cursor-pointer"
        data-act="keybind-toggle-list"
        @click="expanded = !expanded"
      >
        <ChevronUp v-if="expanded" class="h-3.5 w-3.5" />
        <ChevronDown v-else class="h-3.5 w-3.5" />
        {{ expanded ? '收起按键自定义' : '逐项自定义按键' }}
      </button>
      <Button
        v-if="kb.preset !== 'default'"
        variant="ghost"
        size="xs"
        class="h-6 px-2 text-[10.5px] text-muted-foreground hover:text-foreground"
        @click="resetToDefault"
      >
        <RotateCcw class="h-3 w-3" />
        恢复默认
      </Button>
    </div>

    <div v-if="expanded" class="divide-y divide-contrast/[0.05] border-t border-line-soft pt-1">
      <div
        v-for="item in STUDY_KEY_ACTIONS"
        :key="item.action"
        class="flex items-center justify-between gap-2 py-1.5"
      >
        <div class="min-w-0">
          <div class="text-[11.5px] text-foreground/92">{{ item.label }}</div>
          <div class="truncate text-[10px] text-muted-foreground">{{ item.hint }}</div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button
            type="button"
            class="min-w-[68px] rounded-md border px-2 py-1 text-center font-mono text-[10.5px] transition-colors cursor-pointer"
            :class="
              recordingAction === item.action
                ? 'border-primary bg-primary/20 text-primary animate-pulse'
                : conflicts[item.action]
                  ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                  : kb[item.action]
                    ? 'border-contrast/12 bg-contrast/[0.05] text-foreground hover:border-primary/45'
                    : 'border-dashed border-contrast/10 bg-transparent text-muted-foreground hover:border-contrast/25'
            "
            :data-keybind-action="item.action"
            title="点击后直接按键盘录制（支持 Alt+键，Esc 取消）"
            @click="startRecording(item.action)"
          >
            {{
              recordingAction === item.action
                ? '请按键…'
                : formatKeyLabel(kb[item.action], isMac, false)
            }}
          </button>
          <button
            v-if="kb[item.action]"
            type="button"
            class="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-contrast/10 hover:text-foreground cursor-pointer"
            title="清空该快捷键"
            @click="clearAction(item.action)"
          >
            <X class="h-3 w-3" />
          </button>
        </div>
      </div>
      <p class="pt-2 text-[10px] text-muted-foreground">
        点击右侧按键框后直接按键盘即可录制（支持组合 {{ isMac ? '⌥ Option' : 'Alt' }} + 按键，按 Esc
        取消）。选义模式下数字键 1–4 始终对应选项 1–4。
      </p>
    </div>
  </Card>
</template>
