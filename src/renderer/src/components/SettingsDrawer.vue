<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  ArrowUpRight,
  Cloud,
  CloudUpload,
  Database,
  Download,
  HardDrive,
  Keyboard,
  LogOut,
  Monitor,
  Power,
  RefreshCw,
  RotateCcw,
  Settings as SettingsIcon,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  Volume2,
  X
} from '@lucide/vue'
import type {
  AccentType,
  AiConfig,
  AppState,
  BookMeta,
  CacheStats,
  DataSourceMode,
  LocalSyncConfig,
  LocalWordBookMeta,
  ProviderCapabilities,
  SessionPublic,
  Settings,
  StudyKeybindings,
  StudyPlan,
  StudyPreferences,
  TtsConfig,
  UpdateCheckInfo
} from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Card } from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@renderer/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import type { FsrsBookStats } from '@shared/fsrs'
import { formatBytes } from '@renderer/utils/date'
import { useWindowDrag } from '@renderer/composables/useWindowDrag'
import { eventToGlobalAccelerator, formatGlobalAccelerator } from '@renderer/utils/keybindings'
import SkinPicker from './SkinPicker.vue'
import AiSettingsTab from './AiSettingsTab.vue'
import TtsSettingsTab from './TtsSettingsTab.vue'
import StudyKeybindingsCard from './StudyKeybindingsCard.vue'
import LocalSourcePanel from './LocalSourcePanel.vue'
import DictSettingsCard from './DictSettingsCard.vue'

const props = defineProps<{
  settings: Settings
  capabilities: ProviderCapabilities
  preferences: StudyPreferences
  session: SessionPublic | null
  plan: StudyPlan | null
  book: BookMeta
  localBooks: LocalWordBookMeta[]
  fsrsStats?: FsrsBookStats
  cache: CacheStats
  learnedCount: number
  totalCount: number
  syncing: boolean
  appVersion?: string
  initialTab?: 'account' | 'window' | 'prefs' | 'ai' | 'tts'
}>()

const emit = defineEmits<{
  close: []
  previewSettings: [partial: Partial<Settings>]
  saveSettings: [partial: Partial<Settings>]
  savePreferences: [partial: Partial<StudyPreferences>]
  switchDataSource: [mode: DataSourceMode]
  switchLocalBook: [bookId: number]
  deleteLocalBook: [bookId: number]
  localImported: [state: AppState]
  sync: []
  logout: []
  loginSuccess: [session: SessionPublic]
}>()

function onOpacityPreview(key: 'capsuleOpacity' | 'cardOpacity', values?: number[]): void {
  const pct = values?.[0]
  if (typeof pct !== 'number') return
  emit('previewSettings', { [key]: Math.round(pct) / 100 })
}

function onOpacityCommit(key: 'capsuleOpacity' | 'cardOpacity', values?: number[]): void {
  const pct = values?.[0]
  if (typeof pct !== 'number') return
  emit('saveSettings', { [key]: Math.round(pct) / 100 })
}

const activeTab = ref(props.initialTab || 'account')
watch(
  () => props.initialTab,
  (next) => {
    if (next) activeTab.value = next
  }
)
const showRail = computed(() => props.settings.skin === 'dingtalk')
const exporting = ref(false)
const exportMsg = ref('')
const exportErr = ref(false)
const { onHeaderMouseDown } = useWindowDrag()
const phone = ref('')
const code = ref('')
const loginMsg = ref('')
const loginErr = ref(false)
const sendingCode = ref(false)
const loggingIn = ref(false)
const countdown = ref(0)
let countdownTimer: ReturnType<typeof setInterval> | null = null

const isLocal = computed(() => props.capabilities.mode === 'local')
const cacheSummary = computed(() => {
  if (isLocal.value) {
    return `${formatBytes(props.cache.audio)} SQLite · ${props.localBooks.length} 本本地词书`
  }
  return props.cache.audio || props.cache.words
    ? `${formatBytes(props.cache.audio)} 音频 · ${props.cache.words} 词已缓存`
    : '按需拉取并缓存至本机'
})

const isMac = computed(
  () => typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
)
const isLinux = computed(
  () => typeof navigator !== 'undefined' && /linux/i.test(navigator.platform || navigator.userAgent)
)

const DEFAULT_WALKMAN_SHORTCUT = 'CommandOrControl+Alt+W'
const recordingWalkmanKey = ref(false)
const walkmanShortcutLabel = computed(() =>
  formatGlobalAccelerator(props.settings.walkmanShortcut || DEFAULT_WALKMAN_SHORTCUT, isMac.value)
)

function stopWalkmanKeyRecord(): void {
  recordingWalkmanKey.value = false
  window.removeEventListener('keydown', onWalkmanShortcutRecord, true)
}

function onWalkmanShortcutRecord(ev: KeyboardEvent): void {
  if (!recordingWalkmanKey.value) return
  ev.preventDefault()
  ev.stopPropagation()
  ev.stopImmediatePropagation()
  if (ev.key === 'Escape') {
    stopWalkmanKeyRecord()
    return
  }
  const accel = eventToGlobalAccelerator(ev)
  if (!accel) return
  stopWalkmanKeyRecord()
  emit('saveSettings', { walkmanShortcut: accel, enableWalkmanShortcut: true })
}

function toggleWalkmanKeyRecord(): void {
  if (recordingWalkmanKey.value) {
    stopWalkmanKeyRecord()
    return
  }
  recordingWalkmanKey.value = true
  window.addEventListener('keydown', onWalkmanShortcutRecord, true)
}

function resetWalkmanShortcut(): void {
  stopWalkmanKeyRecord()
  emit('saveSettings', { walkmanShortcut: DEFAULT_WALKMAN_SHORTCUT, enableWalkmanShortcut: true })
}

const prefItems: Array<{ key: keyof StudyPreferences; label: string; desc: string }> = [
  { key: 'auto_pronounce', label: '学习时自动发音', desc: '切词时自动朗读单词发音' },
  { key: 'sentence_translation', label: '显示例句中文翻译', desc: '默认展示原声例句中文字幕' },
  { key: 'split_word_when_study', label: '学习时展示音节拆分', desc: '辅助拼读记忆长单词' },
  { key: 'listen_word_choice_quiz', label: '开启听音选义题型', desc: '强化听力词汇反应速度' },
  { key: 'choice_quiz_detail', label: '选择题易混词辨析', desc: '答错后展示混淆项辨析' },
  { key: 'spelling_quiz_learn', label: '新学词拼写测验', desc: '新学流程中加入拼写考察' },
  { key: 'spelling_quiz_review', label: '复习词拼写测验', desc: '复习流程中加入拼写考察' },
  {
    key: 'auto_pronounce_sent_sentence',
    label: '自动播放例句原声',
    desc: '展开例句卡片时自动播放'
  },
  { key: 'spelling_practice', label: '拼写练习模式', desc: '允许使用完整拼写练习' }
]

async function exportOverview(): Promise<void> {
  if (exporting.value) return
  exporting.value = true
  exportErr.value = false
  exportMsg.value = '正在获取概览数据…'
  try {
    const res = await window.api.exportOverview()
    if (res.ok && res.canceled) {
      exportMsg.value = ''
    } else if (res.ok) {
      exportMsg.value = `已导出：${res.path}`
      exportErr.value = false
    } else {
      exportMsg.value = `导出失败：${res.error || '未知错误'}`
      exportErr.value = true
    }
  } catch (err) {
    exportMsg.value = `导出失败：${err instanceof Error ? err.message : String(err)}`
    exportErr.value = true
  } finally {
    exporting.value = false
  }
}

async function sendCode(): Promise<void> {
  const p = phone.value.trim()
  if (!/^1\d{10}$/.test(p)) {
    loginMsg.value = '请输入正确的 11 位手机号'
    loginErr.value = true
    return
  }
  sendingCode.value = true
  loginErr.value = false
  loginMsg.value = '正在发送验证码…'
  try {
    const res = await window.api.loginSend(p)
    if (res.rc === 200) {
      loginMsg.value = '验证码已发送，请查收短信'
      countdown.value = 60
      if (countdownTimer) clearInterval(countdownTimer)
      countdownTimer = setInterval(() => {
        countdown.value -= 1
        if (countdown.value <= 0 && countdownTimer) {
          clearInterval(countdownTimer)
          countdownTimer = null
        }
      }, 1000)
    } else {
      loginErr.value = true
      loginMsg.value = `发送失败：${res.msg || `rc ${res.rc}`}`
    }
  } catch (err) {
    loginErr.value = true
    loginMsg.value = `网络异常：${String(err)}`
  } finally {
    sendingCode.value = false
  }
}

async function doLogin(): Promise<void> {
  const p = phone.value.trim()
  const c = code.value.trim()
  if (!/^1\d{10}$/.test(p) || c.length < 4) {
    loginErr.value = true
    loginMsg.value = '请填写手机号和短信验证码'
    return
  }
  loggingIn.value = true
  loginErr.value = false
  loginMsg.value = '正在登录并同步计划…'
  try {
    const res = await window.api.loginVerify(p, c)
    if (res.ok && res.session) {
      loginMsg.value = '登录成功！'
      code.value = ''
      emit('loginSuccess', res.session)
    } else {
      loginErr.value = true
      loginMsg.value = `登录失败：${res.msg || '验证码错误或已过期'}`
    }
  } catch (err) {
    loginErr.value = true
    loginMsg.value = `登录异常：${String(err)}`
  } finally {
    loggingIn.value = false
  }
}

function togglePref(key: keyof StudyPreferences, checked: boolean): void {
  emit('savePreferences', { [key]: checked ? '1' : '0' } as Partial<StudyPreferences>)
}

function saveAiConfig(partial: Partial<AiConfig>): void {
  emit('saveSettings', { ai: { ...props.settings.ai, ...partial } })
}

function saveTtsConfig(partial: Partial<TtsConfig>): void {
  emit('saveSettings', { tts: { ...props.settings.tts, ...partial } })
}

function saveKeybindings(kb: StudyKeybindings): void {
  emit('saveSettings', { keybindings: kb })
}

function saveLocalSync(partial: Partial<LocalSyncConfig>): void {
  emit('saveSettings', { localSync: { ...props.settings.localSync, ...partial } })
}

const updateInfo = ref<UpdateCheckInfo | null>(null)
const checkingUpdate = ref(false)
const updateCheckedNotice = ref(false)
const updateActionBusy = ref(false)
const updateActionErr = ref('')
let unsubUpdateStatus: (() => void) | null = null

const updateProgressPct = computed(() =>
  Math.round(updateInfo.value?.downloadProgress?.percent || 0)
)
const updateSpeedLabel = computed(() => {
  const bps = updateInfo.value?.downloadProgress?.bytesPerSecond || 0
  return bps > 0 ? `${formatBytes(bps)}/s` : ''
})
const showUpdateBanner = computed(() => {
  const u = updateInfo.value
  if (!u) return false
  return Boolean(u.hasUpdate || u.downloading || u.downloaded || u.error || updateActionErr.value)
})

async function runCheckUpdate(force = false): Promise<void> {
  if (checkingUpdate.value) return
  checkingUpdate.value = true
  updateCheckedNotice.value = false
  updateActionErr.value = ''
  try {
    const info = await window.api.appCheckUpdate(force)
    if (info) {
      updateInfo.value = info
      if (force && !info.hasUpdate && !info.error) {
        updateCheckedNotice.value = true
        setTimeout(() => {
          updateCheckedNotice.value = false
        }, 2500)
      }
    }
  } catch {
    // silent
  } finally {
    checkingUpdate.value = false
  }
}

async function startDownloadUpdate(): Promise<void> {
  if (updateActionBusy.value) return
  updateActionBusy.value = true
  updateActionErr.value = ''
  try {
    const res = await window.api.appDownloadUpdate()
    if (!res.ok && res.error) {
      updateActionErr.value = res.error
    }
  } finally {
    updateActionBusy.value = false
  }
}

async function startInstallUpdate(): Promise<void> {
  if (updateActionBusy.value) return
  updateActionBusy.value = true
  updateActionErr.value = ''
  try {
    const res = await window.api.appInstallUpdate()
    if (!res.ok && res.error) {
      updateActionErr.value = res.error
    }
  } finally {
    updateActionBusy.value = false
  }
}

async function skipCurrentUpdate(): Promise<void> {
  const ver = updateInfo.value?.latestVersion
  if (!ver) return
  updateActionErr.value = ''
  updateInfo.value = await window.api.appSkipUpdate(ver)
}

function openReleaseUrl(): void {
  if (updateInfo.value?.releaseUrl) {
    void window.api.openExternal(updateInfo.value.releaseUrl)
  }
}

function resetPos(): void {
  void window.api.resetPosition()
}

function quitApp(): void {
  void window.api.quitApp()
}

onMounted(() => {
  unsubUpdateStatus = window.api.onUpdateStatus((info) => {
    updateInfo.value = info
    if (!info.checking) checkingUpdate.value = false
  })
  void window.api.appGetUpdateStatus().then((info) => {
    if (info) updateInfo.value = info
  })
  if (props.settings.checkUpdates !== false) {
    void runCheckUpdate(false)
  }
})

onUnmounted(() => {
  if (countdownTimer) clearInterval(countdownTimer)
  stopWalkmanKeyRecord()
  unsubUpdateStatus?.()
})
</script>

<template>
  <div
    class="lexis-settings lexis-drawer-surface fixed inset-0 z-30 flex flex-col overflow-hidden rounded-[22px]"
  >
    <!-- Header -->
    <div
      class="lexis-topbar flex items-center justify-between border-b border-line px-4 py-3 cursor-grab active:cursor-grabbing"
      @mousedown="onHeaderMouseDown"
    >
      <div class="flex items-center gap-2">
        <SettingsIcon class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold tracking-tight">偏好与设置</h2>
      </div>
      <Button variant="ghost" size="icon-sm" data-act="close-settings" @click="emit('close')">
        <X class="h-4 w-4" />
      </Button>
    </div>

    <Tabs
      v-model="activeTab"
      :orientation="showRail ? 'vertical' : 'horizontal'"
      class="lexis-settings-tabs flex min-h-0 flex-1 flex-col"
    >
      <div class="lexis-settings-nav px-4 pt-3">
        <TabsList class="grid w-full grid-cols-5" aria-label="设置分类">
          <TabsTrigger value="account" data-act="settings-tab-account" class="px-1 text-[11.5px]">
            <Database v-if="showRail" />
            词源
          </TabsTrigger>
          <TabsTrigger
            value="window"
            data-settings-tab="window"
            data-act="settings-tab-window"
            class="px-1 text-[11.5px]"
          >
            <Monitor v-if="showRail" />
            窗口外观
          </TabsTrigger>
          <TabsTrigger value="prefs" class="px-1 text-[11.5px]">
            <SlidersHorizontal v-if="showRail" />
            偏好
          </TabsTrigger>
          <TabsTrigger value="ai" data-act="settings-tab-ai" class="px-1 text-[11.5px]">
            <Sparkles v-if="showRail" />
            AI
          </TabsTrigger>
          <TabsTrigger value="tts" data-act="settings-tab-tts" class="px-1 text-[11.5px]">
            <Volume2 v-if="showRail" />
            语音
          </TabsTrigger>
        </TabsList>
      </div>

      <div :key="activeTab" class="lexis-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <!-- Tab 1: Data Source & Account -->
        <TabsContent value="account" class="space-y-3">
          <!-- One-click Pluggable Data Source Switcher -->
          <Card class="space-y-2 border-primary/20 bg-primary/[0.05] p-3">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-foreground">数据底座（一键切换）</span>
              <Badge :variant="isLocal ? 'success' : 'secondary'" class="text-[10px]">
                {{ isLocal ? '纯本地离线' : '云端账号' }}
              </Badge>
            </div>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-act="source-cloud"
                class="flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer"
                :class="
                  !isLocal
                    ? 'border-primary/50 bg-primary/18 text-primary'
                    : 'border-contrast/10 bg-contrast/[0.03] text-muted-foreground hover:text-foreground'
                "
                @click="emit('switchDataSource', 'cloud')"
              >
                <Cloud class="h-3.5 w-3.5" />
                云端账号同步
              </button>
              <button
                type="button"
                data-act="source-local"
                class="flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer"
                :class="
                  isLocal
                    ? 'border-emerald-400/50 bg-emerald-500/18 text-emerald-300'
                    : 'border-contrast/10 bg-contrast/[0.03] text-muted-foreground hover:text-foreground'
                "
                @click="emit('switchDataSource', 'local')"
              >
                <Database class="h-3.5 w-3.5" />
                纯本地词库
              </button>
            </div>
            <p class="text-[10.5px] leading-snug text-muted-foreground">
              两套底座数据独立隔离、互不污染；AI 深度精讲与 TTS 语音缓存跨底座共享。
            </p>
          </Card>

          <template v-if="isLocal">
            <LocalSourcePanel
              :books="localBooks"
              :active-book="book"
              :fsrs-retention="settings.fsrsRetention ?? 0.9"
              :fsrs-queue-order="settings.fsrsQueueOrder ?? 'mix'"
              :fsrs-stats="fsrsStats"
              :local-sync="settings.localSync"
              @switch-book="(id) => emit('switchLocalBook', id)"
              @delete-book="(id) => emit('deleteLocalBook', id)"
              @imported="(st) => emit('localImported', st)"
              @update-fsrs="(partial) => emit('saveSettings', partial)"
              @update-local-sync="saveLocalSync"
            />
          </template>

          <template v-else-if="session">
            <Card class="space-y-3 p-3.5">
              <div class="flex items-center justify-between gap-2.5">
                <div class="flex min-w-0 items-center gap-2.5">
                  <div
                    class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/20 text-primary"
                  >
                    <UserCheck class="h-4 w-4" />
                  </div>
                  <div class="min-w-0">
                    <div class="truncate text-sm font-semibold text-foreground">
                      {{ session.nick || '已登录用户' }}
                    </div>
                    <div class="font-mono text-[11px] text-muted-foreground">
                      UID {{ session.uid }}
                    </div>
                  </div>
                </div>
                <Badge variant="success">已连接</Badge>
              </div>

              <div class="grid grid-cols-2 gap-2 text-xs">
                <div class="rounded-lg bg-surface px-2.5 py-2">
                  <div class="text-[10.5px] text-muted-foreground">每日新学计划</div>
                  <div class="mt-0.5 font-mono font-semibold text-foreground">
                    {{ plan ? `${plan.mainbook_daily_learn} 词 / 天` : '待同步' }}
                  </div>
                </div>
                <div class="rounded-lg bg-surface px-2.5 py-2">
                  <div class="text-[10.5px] text-muted-foreground">已学 / 词书总词</div>
                  <div class="mt-0.5 font-mono font-semibold text-foreground">
                    {{ learnedCount }} / {{ totalCount }}
                  </div>
                </div>
              </div>

              <div
                class="flex items-center justify-between rounded-lg bg-contrast/[0.03] px-2.5 py-2"
              >
                <div class="pr-2">
                  <div class="text-xs font-medium text-foreground">自动同步到云端</div>
                  <div class="text-[10.5px] text-muted-foreground">
                    开启后背词进度、计划、时长与今日完成自动写回账号；关闭则仅存本机、不改动云端
                  </div>
                </div>
                <Switch
                  :model-value="settings.cloudWriteSync !== false"
                  @update:model-value="(v) => emit('saveSettings', { cloudWriteSync: !!v })"
                />
              </div>

              <div class="flex items-center gap-2 pt-1">
                <Button
                  variant="soft"
                  size="sm"
                  class="flex-1"
                  data-act="sync"
                  :disabled="syncing"
                  @click="emit('sync')"
                >
                  <RefreshCw class="h-3.5 w-3.5" :class="syncing ? 'animate-spin' : ''" />
                  {{ syncing ? '拉取中…' : '从云端拉取最新' }}
                </Button>
                <Button variant="destructive" size="sm" data-act="logout" @click="emit('logout')">
                  <LogOut class="h-3.5 w-3.5" />
                  退出登录
                </Button>
              </div>
            </Card>
          </template>

          <template v-else>
            <Card class="space-y-3 p-3.5">
              <div>
                <h3 class="text-xs font-semibold text-foreground">短信验证码登录</h3>
                <p class="mt-0.5 text-[11px] text-muted-foreground">
                  登录后可从个人账号按需加载词书，并同步学习计划、已学进度、签到与统计轨迹。
                </p>
              </div>

              <div class="space-y-2">
                <Input
                  id="phone"
                  v-model="phone"
                  type="text"
                  placeholder="请输入 11 位手机号"
                  maxlength="11"
                />
                <div class="flex gap-2">
                  <Input
                    id="code"
                    v-model="code"
                    type="text"
                    placeholder="6 位短信验证码"
                    maxlength="6"
                    class="flex-1"
                  />
                  <Button
                    variant="outline"
                    size="default"
                    data-act="send-code"
                    :disabled="sendingCode || countdown > 0"
                    @click="sendCode"
                  >
                    {{ countdown > 0 ? `${countdown}s` : '获取验证码' }}
                  </Button>
                </div>
              </div>

              <Button
                variant="default"
                size="default"
                class="w-full"
                data-act="do-login"
                :disabled="loggingIn"
                @click="doLogin"
              >
                {{ loggingIn ? '登录中…' : '登录并同步' }}
              </Button>

              <p
                v-if="loginMsg"
                id="loginmsg"
                class="text-[11px]"
                :class="loginErr ? 'text-rose-400' : 'text-emerald-400'"
              >
                {{ loginMsg }}
              </p>
            </Card>
          </template>

          <Card class="flex items-center justify-between px-3 py-2.5 text-xs">
            <span class="flex items-center gap-1.5 text-muted-foreground">
              <HardDrive class="h-3.5 w-3.5 text-primary" />
              {{ isLocal ? '本机 SQLite 存储' : '本地离线缓存' }}
            </span>
            <span class="font-mono text-[11px] text-foreground/85">{{ cacheSummary }}</span>
          </Card>

          <Card class="space-y-2 p-3">
            <Button
              variant="soft"
              size="sm"
              class="w-full"
              data-act="export-overview"
              :disabled="exporting || (!session && !isLocal)"
              @click="exportOverview"
            >
              <Download class="h-3.5 w-3.5" :class="exporting ? 'animate-pulse' : ''" />
              {{ exporting ? '正在导出…' : '导出概览数据（JSON）' }}
            </Button>
            <p
              v-if="exportMsg"
              class="break-all text-[11px] leading-relaxed"
              :class="exportErr ? 'text-rose-400' : 'text-emerald-400'"
            >
              {{ exportMsg }}
            </p>
            <p class="text-[11px] leading-relaxed text-muted-foreground">
              {{
                session || isLocal
                  ? '导出「概览」学习轨迹：最近一周 + 近 48 个月的单词输入量、学习时长与汇总，可交给 AI 分析。'
                  : '登录后（或切至纯本地词库）可导出学习轨迹数据。'
              }}
            </p>
          </Card>

          <Card class="space-y-1.5 p-3 text-[11px] leading-relaxed text-muted-foreground">
            <div class="flex items-center gap-1.5 font-medium text-foreground/90">
              <ShieldCheck class="h-3.5 w-3.5 text-emerald-400" />
              隐私与安全说明
            </div>
            <p>
              本应用为非官方开源客户端，不内置任何词库或音频素材；会话凭据经系统加密存储（钥匙串 /
              DPAPI）保存在本机，无任何遥测或第三方中转。
            </p>
          </Card>
        </TabsContent>

        <!-- Tab 2: Window & Interaction -->
        <TabsContent value="window" class="space-y-2">
          <Card class="p-3">
            <SkinPicker
              :model-value="settings.skin"
              @update:model-value="(skin) => emit('saveSettings', { skin })"
            />
          </Card>

          <!-- Opacity Sliders -->
          <Card class="space-y-3 p-3">
            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-foreground">悬浮胶囊透明度</span>
                <span class="font-mono text-[11px] tabular-nums text-primary">
                  {{ Math.round((settings.capsuleOpacity ?? 0.82) * 100) }}%
                </span>
              </div>
              <Slider
                :model-value="[Math.round((settings.capsuleOpacity ?? 0.82) * 100)]"
                :min="25"
                :max="100"
                :step="1"
                @update:model-value="(v) => onOpacityPreview('capsuleOpacity', v)"
                @value-commit="(v) => onOpacityCommit('capsuleOpacity', v)"
              />
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-foreground">展开卡片透明度</span>
                <span class="font-mono text-[11px] tabular-nums text-primary">
                  {{ Math.round((settings.cardOpacity ?? 0.92) * 100) }}%
                </span>
              </div>
              <Slider
                :model-value="[Math.round((settings.cardOpacity ?? 0.92) * 100)]"
                :min="45"
                :max="100"
                :step="1"
                @update:model-value="(v) => onOpacityPreview('cardOpacity', v)"
                @value-commit="(v) => onOpacityCommit('cardOpacity', v)"
              />
            </div>

            <div class="space-y-1.5 border-t border-line-soft pt-2.5">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-foreground">胶囊文字配色</span>
                <span class="text-[10px] text-muted-foreground">
                  {{
                    (settings.capsuleTextColor ?? 'auto') === 'auto'
                      ? '浅色低透明自动切亮白'
                      : settings.capsuleTextColor === 'light'
                        ? '始终高对比亮白字'
                        : '始终深黑字（适配浅底）'
                  }}
                </span>
              </div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="opt in [
                    { id: 'auto', label: '自动' },
                    { id: 'light', label: '亮白字' },
                    { id: 'dark', label: '深黑字' }
                  ] as const"
                  :key="opt.id"
                  type="button"
                  :data-capsule-text-opt="opt.id"
                  class="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    (settings.capsuleTextColor ?? 'auto') === opt.id
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
                  "
                  @click="emit('saveSettings', { capsuleTextColor: opt.id })"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </Card>

          <Card class="divide-y divide-line-soft overflow-hidden">
            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">悬停自动展开</div>
                <div class="text-[10.5px] text-muted-foreground">
                  关闭时点击展开、按住直接拖动胶囊；开启时停留 0.45s 展开
                </div>
              </div>
              <Switch
                :model-value="settings.hoverExpand || settings.passThrough"
                :disabled="settings.passThrough"
                @update:model-value="(v) => emit('saveSettings', { hoverExpand: !!v })"
              />
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">收起时鼠标穿透</div>
                <div class="text-[10.5px] text-muted-foreground">
                  点击穿透到底层应用（自动启用悬停展开）
                </div>
              </div>
              <Switch
                :model-value="settings.passThrough"
                @update:model-value="(v) => emit('saveSettings', { passThrough: !!v })"
              />
            </div>

            <div class="space-y-2 px-3 py-2.5">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <div class="text-xs font-medium text-foreground">悬浮胶囊显示内容</div>
                  <div class="text-[10.5px] text-muted-foreground">
                    可单独隐藏释义当微型回忆条，或全关极简摸鱼（右键浮窗也可切换）
                  </div>
                </div>
              </div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  data-act="toggle-capsule-phonetic"
                  class="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    settings.capsuleShowPhonetic !== false
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
                  "
                  @click="
                    emit('saveSettings', {
                      capsuleShowPhonetic: settings.capsuleShowPhonetic === false,
                      capsuleWordOnly:
                        settings.capsuleShowPhonetic !== false &&
                        settings.capsuleShowMeaning === false
                    })
                  "
                >
                  {{ settings.capsuleShowPhonetic !== false ? '✓ 音标' : '音标' }}
                </button>
                <button
                  type="button"
                  data-act="toggle-capsule-meaning"
                  class="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    settings.capsuleShowMeaning !== false
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
                  "
                  @click="
                    emit('saveSettings', {
                      capsuleShowMeaning: settings.capsuleShowMeaning === false,
                      capsuleWordOnly:
                        settings.capsuleShowPhonetic === false &&
                        settings.capsuleShowMeaning !== false
                    })
                  "
                >
                  {{ settings.capsuleShowMeaning !== false ? '✓ 中文释义' : '中文释义' }}
                </button>
                <button
                  type="button"
                  data-act="toggle-capsule-progress"
                  class="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    settings.capsuleShowProgress !== false
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
                  "
                  @click="
                    emit('saveSettings', {
                      capsuleShowProgress: settings.capsuleShowProgress === false
                    })
                  "
                >
                  {{ settings.capsuleShowProgress !== false ? '✓ 词书进度' : '词书进度' }}
                </button>
              </div>
            </div>

            <div v-if="isMac" class="space-y-2 px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">macOS 顶部菜单栏显示单词</div>
                <div class="text-[10.5px] text-muted-foreground">
                  在系统顶部状态栏同步展示当前词条，无痕轻量背词
                </div>
              </div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="opt in [
                    { id: 'off', label: '关闭' },
                    { id: 'word', label: '仅英文单词' },
                    { id: 'word-meaning', label: '单词 + 释义' }
                  ] as const"
                  :key="opt.id"
                  type="button"
                  :data-act="`menubar-mode-${opt.id}`"
                  class="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    (settings.macMenuBarMode ?? 'off') === opt.id
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
                  "
                  @click="emit('saveSettings', { macMenuBarMode: opt.id })"
                >
                  {{ opt.label }}
                </button>
              </div>
              <div
                v-if="(settings.macMenuBarMode ?? 'off') !== 'off'"
                class="flex items-center justify-between pt-1"
              >
                <span class="text-[11px] text-muted-foreground">
                  收起态隐藏桌面胶囊（仅保留顶部菜单栏）
                </span>
                <Switch
                  :model-value="settings.hideCapsuleInMenuBar === true"
                  @update:model-value="(v) => emit('saveSettings', { hideCapsuleInMenuBar: !!v })"
                />
              </div>
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">随身听桌面歌词条</div>
                <div class="text-[10.5px] text-muted-foreground">
                  开启后随身听收起为胶囊时实时滚动双语例句；关闭仅保留单词条
                </div>
              </div>
              <Switch
                :model-value="settings.walkmanLyricsBar !== false"
                @update:model-value="(v) => emit('saveSettings', { walkmanLyricsBar: !!v })"
              />
            </div>

            <div class="space-y-2 px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">轻节律微复习提醒</div>
                <div class="text-[10.5px] text-muted-foreground">
                  收起态且有到期复习词时，按间隔柔和呼吸点亮胶囊圆点，不弹窗打扰
                </div>
              </div>
              <div class="grid grid-cols-4 gap-1.5">
                <button
                  v-for="opt in [
                    { v: 0, label: '关闭' },
                    { v: 30, label: '30 分钟' },
                    { v: 45, label: '45 分钟' },
                    { v: 60, label: '60 分钟' }
                  ]"
                  :key="opt.v"
                  type="button"
                  :data-act="`review-pulse-${opt.v}`"
                  class="rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    (settings.reviewPulseMinutes ?? 0) === opt.v
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
                  "
                  @click="emit('saveSettings', { reviewPulseMinutes: opt.v })"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <div class="space-y-2 px-3 py-2.5">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <div class="text-xs font-medium text-foreground">随身听快速开启快捷键</div>
                  <div class="text-[10.5px] text-muted-foreground">
                    全局一键唤起随身听并开始播放（点击右侧热键可自定义组合键）
                  </div>
                </div>
                <Switch
                  data-act="toggle-walkman-launch-shortcut"
                  :model-value="settings.enableWalkmanShortcut !== false"
                  @update:model-value="(v) => emit('saveSettings', { enableWalkmanShortcut: !!v })"
                />
              </div>
              <div
                v-if="settings.enableWalkmanShortcut !== false"
                class="flex items-center justify-between gap-2 pt-0.5"
              >
                <span class="text-[10.5px] text-muted-foreground">
                  {{
                    recordingWalkmanKey
                      ? '请按下组合键（需含 ⌘/Ctrl 或 ⌥/Alt，Esc 取消）…'
                      : '当前快捷键'
                  }}
                </span>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-act="record-walkman-shortcut"
                    class="rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer"
                    :class="
                      recordingWalkmanKey
                        ? 'border-primary bg-primary/15 text-primary animate-pulse'
                        : 'border-contrast/15 bg-surface text-foreground hover:border-primary/45'
                    "
                    @click="toggleWalkmanKeyRecord"
                  >
                    {{ recordingWalkmanKey ? '等待按键…' : walkmanShortcutLabel }}
                  </button>
                  <button
                    v-if="
                      (settings.walkmanShortcut || DEFAULT_WALKMAN_SHORTCUT) !==
                      DEFAULT_WALKMAN_SHORTCUT
                    "
                    type="button"
                    class="text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer"
                    title="恢复默认快捷键"
                    @click="resetWalkmanShortcut"
                  >
                    重置
                  </button>
                </div>
              </div>
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">随身听全局媒体热键</div>
                <div class="text-[10.5px] text-muted-foreground">
                  切不出窗口时用
                  {{ isMac ? '⌘⌥Space / ← / →' : 'Ctrl+Alt+Space / ← / →' }} 控播切词（未开启时按
                  {{ isMac ? '⌘⌥Space' : 'Ctrl+Alt+Space' }} 可原地开播）
                </div>
              </div>
              <Switch
                data-act="toggle-walkman-hotkeys"
                :model-value="!!settings.walkmanGlobalHotkeys"
                @update:model-value="(v) => emit('saveSettings', { walkmanGlobalHotkeys: !!v })"
              />
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">启动静默检查更新</div>
                <div class="text-[10.5px] text-muted-foreground">
                  有新版仅在底部与托盘显示柔和徽章，绝不弹窗打扰
                </div>
              </div>
              <Switch
                data-act="toggle-check-updates"
                :model-value="settings.checkUpdates !== false"
                @update:model-value="(v) => emit('saveSettings', { checkUpdates: !!v })"
              />
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">防截屏 / 防录屏</div>
                <div class="text-[10.5px] text-muted-foreground">开启后共享屏幕与截图隐藏浮窗</div>
              </div>
              <Switch
                :model-value="settings.contentProtection"
                @update:model-value="(v) => emit('saveSettings', { contentProtection: !!v })"
              />
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">显示例句影视剧照</div>
                <div class="text-[10.5px] text-muted-foreground">
                  在原声例句卡片顶部显示电影剧照
                </div>
              </div>
              <Switch
                :model-value="settings.showExampleImage"
                @update:model-value="(v) => emit('saveSettings', { showExampleImage: !!v })"
              />
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">切词自动发音</div>
                <div class="text-[10.5px] text-muted-foreground">
                  展开卡切到下一词时自动播放读音
                </div>
              </div>
              <Switch
                :model-value="settings.autoPronounce"
                @update:model-value="(v) => emit('saveSettings', { autoPronounce: !!v })"
              />
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">展开学习卡自动发音</div>
                <div class="text-[10.5px] text-muted-foreground">
                  点击悬浮胶囊展开学习卡时自动朗读当前单词
                </div>
              </div>
              <Switch
                data-act="toggle-auto-pronounce-expand"
                :model-value="!!settings.autoPronounceOnExpand"
                @update:model-value="(v) => emit('saveSettings', { autoPronounceOnExpand: !!v })"
              />
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">离开电脑暂停轮播</div>
                <div class="text-[10.5px] text-muted-foreground">
                  空闲超过 {{ settings.idleSeconds }}s 自动暂停
                </div>
              </div>
              <Switch
                :model-value="settings.pauseWhenIdle"
                @update:model-value="(v) => emit('saveSettings', { pauseWhenIdle: !!v })"
              />
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">全屏演示时自动隐藏</div>
                <div class="text-[10.5px] text-muted-foreground">检测到全屏应用时暂时隐藏浮窗</div>
              </div>
              <Switch
                :model-value="settings.autoHideFullscreen"
                @update:model-value="(v) => emit('saveSettings', { autoHideFullscreen: !!v })"
              />
            </div>

            <div v-if="isMac" class="flex items-center justify-between px-3 py-2.5">
              <div>
                <div class="text-xs font-medium text-foreground">在程序坞 (Dock) 显示图标</div>
                <div class="text-[10.5px] text-muted-foreground">
                  开启时可在 Dock 栏和强制退出中找到 Vocap
                </div>
              </div>
              <Switch
                :model-value="settings.showInDock !== false"
                @update:model-value="(v) => emit('saveSettings', { showInDock: !!v })"
              />
            </div>

            <div v-if="!isLinux" class="flex items-center justify-between px-3 py-2.5">
              <div class="text-xs font-medium text-foreground">开机自动启动</div>
              <Switch
                :model-value="settings.autoStart"
                @update:model-value="(v) => emit('saveSettings', { autoStart: !!v })"
              />
            </div>
          </Card>

          <!-- Selects -->
          <Card class="divide-y divide-line-soft overflow-hidden">
            <div class="flex items-center justify-between px-3 py-2.5">
              <span class="text-xs font-medium text-foreground">胶囊轮播间隔</span>
              <Select
                :model-value="String(settings.interval)"
                @update:model-value="(v) => emit('saveSettings', { interval: Number(v) })"
              >
                <SelectTrigger class="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="n in [5, 8, 12, 20, 30]" :key="n" :value="String(n)">
                    {{ n }} 秒
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <span class="text-xs font-medium text-foreground">默认发音口音</span>
              <Select
                :model-value="settings.accent"
                @update:model-value="(v) => emit('saveSettings', { accent: v as AccentType })"
              >
                <SelectTrigger class="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="US">美音 (US)</SelectItem>
                  <SelectItem value="UK">英音 (UK)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div class="flex items-center justify-between px-3 py-2.5">
              <span class="text-xs font-medium text-foreground">原声例句语速</span>
              <Select
                :model-value="String(settings.exRate)"
                @update:model-value="(v) => emit('saveSettings', { exRate: Number(v) })"
              >
                <SelectTrigger class="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0.75">0.75× 慢速</SelectItem>
                  <SelectItem value="1">1.0× 正常</SelectItem>
                  <SelectItem value="1.25">1.25× 快速</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </Card>

          <!-- Study Keybindings (Vocap Default / Mobile QWE / Custom Recorder) -->
          <StudyKeybindingsCard
            :keybindings="settings.keybindings"
            :is-mac="isMac"
            @save-keybindings="saveKeybindings"
          />

          <!-- Shortcuts & Position -->
          <Card class="divide-y divide-line-soft overflow-hidden text-xs">
            <div class="flex items-center justify-between px-3 py-2.5">
              <span class="flex items-center gap-1.5 text-muted-foreground">
                <Keyboard class="h-3.5 w-3.5 text-primary" />
                老板键显隐
              </span>
              <Badge variant="outline" class="font-mono">{{
                isMac ? '⌘⇧B' : 'Ctrl+Shift+B'
              }}</Badge>
            </div>
            <div class="flex items-center justify-between px-3 py-2.5">
              <span class="flex items-center gap-1.5 text-muted-foreground">
                <Keyboard class="h-3.5 w-3.5 text-primary" />
                剪贴板极速查词 / AI 精讲
              </span>
              <Badge variant="outline" class="font-mono">{{
                isMac ? '⌘⇧E' : 'Ctrl+Shift+E'
              }}</Badge>
            </div>
            <div
              v-if="settings.enableWalkmanShortcut !== false"
              class="flex items-center justify-between px-3 py-2.5"
            >
              <span class="flex items-center gap-1.5 text-muted-foreground">
                <Keyboard class="h-3.5 w-3.5 text-primary" />
                快速开启随身听
              </span>
              <Badge variant="outline" class="font-mono">{{ walkmanShortcutLabel }}</Badge>
            </div>
            <div class="flex items-center justify-between px-3 py-2.5">
              <span class="text-muted-foreground">
                复位到右下角 ({{ isMac ? '⌘⇧L' : 'Ctrl+Shift+L' }})
              </span>
              <Button variant="outline" size="xs" @click="resetPos">
                <RotateCcw class="h-3 w-3" />
                立即复位
              </Button>
            </div>
            <div class="flex items-center justify-between px-3 py-2.5">
              <span class="text-muted-foreground">退出 Vocap（也支持右键浮窗菜单）</span>
              <Badge variant="outline" class="font-mono">{{ isMac ? '⌘Q' : 'Ctrl+Q' }}</Badge>
            </div>
          </Card>
        </TabsContent>

        <!-- Tab 3: Study Preferences & General Dictionary -->
        <TabsContent value="prefs" class="space-y-3">
          <DictSettingsCard
            :online-dict-fallback="settings.onlineDictFallback ?? true"
            @update:online-dict-fallback="(v) => emit('saveSettings', { onlineDictFallback: v })"
          />

          <div
            v-if="!isLocal"
            class="flex items-center justify-between rounded-xl border border-primary/20 bg-primary/[0.07] px-3 py-2 text-[11px]"
          >
            <span class="flex items-center gap-1.5 text-foreground/90">
              <SlidersHorizontal class="h-3.5 w-3.5 text-primary shrink-0" />
              更改后自动上报至云端学习偏好（关闭写回时仅保存在本机）
            </span>
            <Badge variant="default" class="shrink-0">v3</Badge>
          </div>

          <Card class="divide-y divide-line-soft overflow-hidden">
            <div
              v-for="item in prefItems"
              :key="item.key"
              class="flex items-center justify-between gap-3 px-3 py-2.5"
            >
              <div class="min-w-0">
                <div class="text-xs font-medium text-foreground">{{ item.label }}</div>
                <div class="text-[10.5px] text-muted-foreground">{{ item.desc }}</div>
              </div>
              <Switch
                :model-value="preferences[item.key] === '1'"
                @update:model-value="(v) => togglePref(item.key, !!v)"
              />
            </div>
          </Card>

          <Button variant="soft" size="sm" class="w-full" @click="emit('savePreferences', {})">
            <CloudUpload class="h-3.5 w-3.5" />
            立即全量上报学习偏好
          </Button>
        </TabsContent>

        <!-- Tab 4: AI Enhancement (BYOK) -->
        <TabsContent value="ai">
          <AiSettingsTab :config="settings.ai" :is-mac="isMac" @save-ai="saveAiConfig" />
        </TabsContent>

        <!-- Tab 5: Custom TTS & Edge-TTS Fallback -->
        <TabsContent value="tts">
          <TtsSettingsTab
            :config="settings.tts"
            :default-accent="settings.accent"
            @save-tts="saveTtsConfig"
          />
        </TabsContent>
      </div>
    </Tabs>

    <!-- In-App Auto-Update Banner (visible when an update is available, downloading, ready, or errored) -->
    <div
      v-if="showUpdateBanner && updateInfo"
      class="space-y-2 border-t border-line bg-surface px-4 py-2.5"
    >
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-1.5 text-xs">
          <Badge variant="success" class="shrink-0 font-mono text-[10px]">
            v{{ updateInfo.latestVersion }}
          </Badge>
          <span class="truncate font-medium text-foreground">
            {{
              updateInfo.downloaded
                ? '更新包已下载就绪，可重启安装'
                : updateInfo.downloading
                  ? `正在下载更新… ${updateProgressPct}%`
                  : updateInfo.hasUpdate
                    ? '发现新版本 Vocap'
                    : '检查更新提示'
            }}
          </span>
        </div>
        <span
          v-if="updateInfo.downloading && updateSpeedLabel"
          class="shrink-0 font-mono text-[10px] text-muted-foreground"
        >
          {{ updateSpeedLabel }}
        </span>
      </div>

      <div
        v-if="updateInfo.downloading"
        class="h-1.5 w-full overflow-hidden rounded-full bg-contrast/10"
      >
        <div
          class="h-full rounded-full bg-primary transition-all duration-200"
          :style="{ width: `${Math.max(4, updateProgressPct)}%` }"
        />
      </div>

      <p
        v-if="updateActionErr || updateInfo.error"
        class="text-[10.5px] leading-snug text-rose-400"
      >
        {{ updateActionErr || updateInfo.error }}
      </p>

      <div class="flex flex-wrap items-center gap-1.5">
        <Button
          v-if="updateInfo.downloaded"
          size="xs"
          class="h-7 px-2.5 text-[11px]"
          :disabled="updateActionBusy"
          data-act="update-install-btn"
          @click="startInstallUpdate"
        >
          <RefreshCw class="h-3 w-3" />
          重启并安装
        </Button>
        <Button
          v-else-if="updateInfo.hasUpdate && updateInfo.canAutoUpdate"
          size="xs"
          class="h-7 px-2.5 text-[11px]"
          :disabled="updateInfo.downloading || updateActionBusy"
          data-act="update-download-btn"
          @click="startDownloadUpdate"
        >
          <Download class="h-3 w-3" />
          {{ updateInfo.downloading ? `下载中 ${updateProgressPct}%` : '应用内下载更新' }}
        </Button>
        <Button
          v-if="updateInfo.releaseUrl"
          variant="outline"
          size="xs"
          class="h-7 px-2 text-[11px]"
          @click="openReleaseUrl"
        >
          Release 页
          <ArrowUpRight class="h-3 w-3" />
        </Button>
        <Button
          v-if="updateInfo.hasUpdate && !updateInfo.downloading"
          variant="ghost"
          size="xs"
          class="ml-auto h-7 px-2 text-[11px] text-muted-foreground"
          @click="skipCurrentUpdate"
        >
          忽略此版
        </Button>
      </div>
    </div>

    <!-- Persistent Footer with Version, Silent Update Badge & Quit App -->
    <div class="flex items-center justify-between gap-2 border-t border-line bg-footer px-4 py-2.5">
      <div class="flex min-w-0 items-center gap-1.5">
        <span class="font-mono text-[11px] text-muted-foreground">
          Vocap {{ appVersion ? `v${appVersion}` : '' }}
        </span>
        <button
          v-if="updateInfo?.hasUpdate && !updateInfo.downloading && !updateInfo.downloaded"
          type="button"
          data-act="update-badge"
          class="inline-flex items-center gap-0.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
          :title="
            updateInfo.canAutoUpdate
              ? '点击开始应用内下载更新'
              : '点击前往 GitHub Releases 下载新版'
          "
          @click="updateInfo.canAutoUpdate ? startDownloadUpdate() : openReleaseUrl()"
        >
          <span>新版 v{{ updateInfo.latestVersion }}</span>
          <ArrowUpRight class="h-2.5 w-2.5" />
        </button>
        <button
          v-else
          type="button"
          data-act="check-update-btn"
          class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-muted-foreground/80 hover:bg-item-hover hover:text-foreground cursor-pointer"
          title="检查新版本（支持应用内下载与安装）"
          :disabled="checkingUpdate || updateInfo?.downloading"
          @click="runCheckUpdate(true)"
        >
          <RefreshCw class="h-2.5 w-2.5" :class="checkingUpdate ? 'animate-spin' : ''" />
          <span v-if="updateCheckedNotice" class="text-emerald-400">已是最新</span>
        </button>
      </div>
      <Button
        variant="outline"
        size="xs"
        data-act="quit-app"
        class="h-7 shrink-0 border-rose-500/25 bg-rose-500/[0.08] px-2.5 text-rose-300 hover:border-rose-400/50 hover:bg-rose-500/20 hover:text-rose-200"
        :title="`退出 Vocap (${isMac ? '⌘Q' : 'Ctrl+Q'})`"
        @click="quitApp"
      >
        <Power class="h-3 w-3" />
        退出 Vocap
      </Button>
    </div>
  </div>
</template>
