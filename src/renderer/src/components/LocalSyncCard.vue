<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Cloud, FolderSync, KeyRound, Plug, RefreshCw, ShieldCheck } from '@lucide/vue'
import type { AppState, LocalSyncConfig, LocalSyncMode, LocalSyncStatus } from '@shared/types'
import { Button } from '@renderer/components/ui/button'
import { Badge } from '@renderer/components/ui/badge'
import { Card } from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'

const props = defineProps<{
  config: LocalSyncConfig
}>()

const emit = defineEmits<{
  saveConfig: [partial: Partial<LocalSyncConfig>]
  synced: [state: AppState]
}>()

const mode = ref<LocalSyncMode>(props.config.mode || 'off')
const webdavUrl = ref(props.config.webdavUrl || 'https://dav.jianguoyun.com/dav/Vocap/')
const webdavUser = ref(props.config.webdavUser || '')
const webdavFile = ref(props.config.webdavFile || 'vocap-sync.json')
const passwordInput = ref('')
const status = ref<LocalSyncStatus>({ hasPassword: false, passwordMask: '' })

const testing = ref(false)
const syncing = ref(false)
const msg = ref('')
const isErr = ref(false)

watch(
  () => props.config,
  (next) => {
    mode.value = next.mode || 'off'
    webdavUrl.value = next.webdavUrl || 'https://dav.jianguoyun.com/dav/Vocap/'
    webdavUser.value = next.webdavUser || ''
    webdavFile.value = next.webdavFile || 'vocap-sync.json'
  },
  { deep: true }
)

const lastSyncText = computed(() => {
  if (!props.config.lastSyncAt) return '尚未同步'
  const d = new Date(props.config.lastSyncAt)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
})

async function loadStatus(): Promise<void> {
  try {
    status.value = await window.api.localSyncGetStatus()
  } catch {
    // ignore
  }
}

function selectMode(next: LocalSyncMode): void {
  mode.value = next
  msg.value = ''
  isErr.value = false
  emit('saveConfig', { mode: next })
}

function saveWebdavFields(): void {
  emit('saveConfig', {
    mode: 'webdav',
    webdavUrl: webdavUrl.value.trim(),
    webdavUser: webdavUser.value.trim(),
    webdavFile: webdavFile.value.trim() || 'vocap-sync.json'
  })
}

async function savePassword(): Promise<void> {
  const pw = passwordInput.value.trim()
  status.value = await window.api.localSyncSetPassword(pw)
  passwordInput.value = ''
  isErr.value = false
  msg.value = status.value.hasPassword
    ? 'WebDAV 应用密码已加密存入系统钥匙串'
    : '已清除 WebDAV 密码'
}

async function testWebdav(): Promise<void> {
  if (testing.value) return
  saveWebdavFields()
  testing.value = true
  msg.value = '正在测试 WebDAV 连接…'
  isErr.value = false
  try {
    const res = await window.api.localSyncTestWebdav({
      webdavUrl: webdavUrl.value.trim(),
      webdavUser: webdavUser.value.trim(),
      password: passwordInput.value.trim() || undefined
    })
    isErr.value = !res.ok
    msg.value = res.message
  } catch (err) {
    isErr.value = true
    msg.value = err instanceof Error ? err.message : String(err)
  } finally {
    testing.value = false
  }
}

async function pickFolder(): Promise<void> {
  const res = await window.api.localSyncPickFolder()
  if (res.ok && !res.canceled && res.folderPath) {
    emit('saveConfig', { mode: 'folder', folderPath: res.folderPath })
    isErr.value = false
    msg.value = `已绑定同步目录：${res.folderPath}`
  }
}

async function syncNow(): Promise<void> {
  if (syncing.value) return
  syncing.value = true
  msg.value = '正在双向合并词书与 FSRS 进度…'
  isErr.value = false
  try {
    if (mode.value === 'webdav') {
      const nextLocalSync: LocalSyncConfig = {
        ...props.config,
        mode: 'webdav',
        webdavUrl: webdavUrl.value.trim(),
        webdavUser: webdavUser.value.trim(),
        webdavFile: webdavFile.value.trim() || 'vocap-sync.json'
      }
      await window.api.saveSettings({ localSync: nextLocalSync })
      emit('saveConfig', {
        mode: 'webdav',
        webdavUrl: nextLocalSync.webdavUrl,
        webdavUser: nextLocalSync.webdavUser,
        webdavFile: nextLocalSync.webdavFile
      })
      if (passwordInput.value.trim()) {
        status.value = await window.api.localSyncSetPassword(passwordInput.value.trim())
        passwordInput.value = ''
      }
    }
    const res = await window.api.localSyncNow()
    if (res.ok) {
      isErr.value = false
      msg.value = res.message || '跨设备双向同步完成'
      if (res.state) emit('synced', res.state)
    } else {
      isErr.value = true
      msg.value = res.error || '同步失败'
    }
  } catch (err) {
    isErr.value = true
    msg.value = err instanceof Error ? err.message : String(err)
  } finally {
    syncing.value = false
  }
}

onMounted(() => {
  void loadStatus()
})
</script>

<template>
  <Card class="space-y-2.5 p-3.5" data-card="local-sync">
    <div class="flex items-center justify-between gap-2">
      <span class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <FolderSync class="h-3.5 w-3.5 text-primary" />
        跨设备同步（WebDAV / 同步盘）
      </span>
      <Badge :variant="mode === 'off' ? 'outline' : 'success'" class="text-[10px]">
        {{ mode === 'webdav' ? 'WebDAV' : mode === 'folder' ? '同步目录' : '未启用' }}
      </Badge>
    </div>

    <p class="text-[11px] leading-relaxed text-muted-foreground">
      通过坚果云 / Alist / Nextcloud（WebDAV）或 iCloud Drive / OneDrive 目录同步本地词书与 FSRS
      曲线，按最新时间戳自动双向合并。
    </p>

    <div class="grid grid-cols-3 gap-1.5">
      <button
        type="button"
        data-local-sync-mode="off"
        class="rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer"
        :class="
          mode === 'off'
            ? 'border-primary/50 bg-primary/18 text-primary'
            : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
        "
        @click="selectMode('off')"
      >
        关闭
      </button>
      <button
        type="button"
        data-local-sync-mode="webdav"
        class="rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer"
        :class="
          mode === 'webdav'
            ? 'border-primary/50 bg-primary/18 text-primary'
            : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
        "
        @click="selectMode('webdav')"
      >
        WebDAV
      </button>
      <button
        type="button"
        data-local-sync-mode="folder"
        class="rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer"
        :class="
          mode === 'folder'
            ? 'border-emerald-400/50 bg-emerald-500/18 text-emerald-300'
            : 'border-contrast/10 bg-surface text-muted-foreground hover:text-foreground'
        "
        @click="selectMode('folder')"
      >
        同步文件夹
      </button>
    </div>

    <!-- WebDAV Settings -->
    <div v-if="mode === 'webdav'" class="space-y-2 pt-0.5">
      <div class="space-y-1">
        <label class="text-[10.5px] text-muted-foreground">WebDAV 目录地址</label>
        <Input
          v-model="webdavUrl"
          type="text"
          placeholder="https://dav.jianguoyun.com/dav/Vocap/"
          class="h-8 font-mono text-[11px]"
          @blur="saveWebdavFields"
        />
      </div>

      <div class="grid grid-cols-2 gap-1.5">
        <div class="space-y-1">
          <label class="text-[10.5px] text-muted-foreground">账号 / 邮箱</label>
          <Input
            v-model="webdavUser"
            type="text"
            placeholder="user@example.com"
            class="h-8 text-[11px]"
            @blur="saveWebdavFields"
          />
        </div>
        <div class="space-y-1">
          <label class="text-[10.5px] text-muted-foreground">同步文件名</label>
          <Input
            v-model="webdavFile"
            type="text"
            placeholder="vocap-sync.json"
            class="h-8 font-mono text-[11px]"
            @blur="saveWebdavFields"
          />
        </div>
      </div>

      <div class="space-y-1">
        <div class="flex items-center justify-between text-[10.5px] text-muted-foreground">
          <span class="flex items-center gap-1">
            <KeyRound class="h-3 w-3 text-primary" />
            应用专用密码
          </span>
          <span v-if="status.hasPassword" class="flex items-center gap-1 text-emerald-400">
            <ShieldCheck class="h-3 w-3" />
            已加密 ({{ status.passwordMask }})
          </span>
        </div>
        <div class="flex gap-1.5">
          <Input
            v-model="passwordInput"
            type="password"
            :placeholder="
              status.hasPassword ? '输入新密码可覆盖，留空保持当前' : '粘贴 WebDAV 应用密码'
            "
            class="h-8 flex-1 text-[11px]"
          />
          <Button variant="outline" size="sm" class="h-8 px-2.5 text-[11px]" @click="savePassword">
            保存
          </Button>
        </div>
      </div>

      <div class="flex gap-1.5 pt-0.5">
        <Button
          variant="outline"
          size="sm"
          class="flex-1"
          data-act="local-sync-test"
          :disabled="testing || syncing"
          @click="testWebdav"
        >
          <Plug class="h-3.5 w-3.5" />
          {{ testing ? '测试中…' : '测试连接' }}
        </Button>
        <Button
          variant="default"
          size="sm"
          class="flex-1"
          data-act="local-sync-now"
          :disabled="syncing || testing"
          @click="syncNow"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="syncing ? 'animate-spin' : ''" />
          {{ syncing ? '同步中…' : '立即同步' }}
        </Button>
      </div>
    </div>

    <!-- Sync Folder Settings -->
    <div v-else-if="mode === 'folder'" class="space-y-2 pt-0.5">
      <div
        class="rounded-lg border border-contrast/10 bg-well dark:bg-black/20 px-2.5 py-2 font-mono text-[10.5px] break-all text-foreground/85"
      >
        {{
          config.folderPath || '尚未选择文件夹（建议选 iCloud Drive / OneDrive / Dropbox 下目录）'
        }}
      </div>
      <div class="flex gap-1.5">
        <Button
          variant="outline"
          size="sm"
          class="flex-1"
          data-act="local-sync-pick-folder"
          :disabled="syncing"
          @click="pickFolder"
        >
          <Cloud class="h-3.5 w-3.5" />
          选择同步目录
        </Button>
        <Button
          variant="default"
          size="sm"
          class="flex-1"
          data-act="local-sync-now"
          :disabled="syncing || !config.folderPath"
          @click="syncNow"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="syncing ? 'animate-spin' : ''" />
          {{ syncing ? '同步中…' : '立即双向同步' }}
        </Button>
      </div>
    </div>

    <div
      v-if="mode !== 'off'"
      class="flex items-center justify-between text-[10.5px] text-muted-foreground"
    >
      <span>上次同步：{{ lastSyncText }}</span>
      <span class="font-mono text-[10px]">LWW 幂等合并</span>
    </div>

    <p
      v-if="msg"
      class="break-all text-[11px] leading-relaxed"
      :class="isErr ? 'text-rose-400' : 'text-emerald-400'"
    >
      {{ msg }}
    </p>
  </Card>
</template>
