import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { resolveSkin } from '@shared/skins'
import type {
  DashboardData,
  ProgressState,
  SessionPrivate,
  SessionPublic,
  Settings,
  StudyPlan,
  StudyPreferences
} from '@shared/types'
import { encodeDeviceInfo, generateUdid } from './providers/cloud/sync'

export interface DeviceIdentity {
  udid: string
  device: string
  createdAt: string
}

export const DEFAULT_WALKMAN: Settings['walkman'] = {
  mode: 'basic',
  baseSpell: true,
  baseSlowWord: true,
  advSpell: false,
  advSentenceSlow: false,
  advWordInterpret: false,
  advExampleZh: true,
  fastPlayCount: 2,
  fastPlaySpeed: 1,
  autoNext: true
}

export const DEFAULT_DICTATION: Settings['dictation'] = {
  mode: 'pronunciation',
  playCount: 2,
  intervalSec: 2,
  autoNext: true
}

export const DEFAULT_AI_CONFIG: Settings['ai'] = {
  enabled: false,
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  userContext: '',
  autoGenerateWordTab: false,
  lookupShortcut: 'CommandOrControl+Shift+E',
  enableLookupShortcut: true
}

export const DEFAULT_TTS_CONFIG: Settings['tts'] = {
  enabled: true,
  preset: 'edge',
  mode: 'edge',
  baseUrl: 'https://api.302.ai/v1',
  model: 'tts-1',
  reuseAiKey: false,
  voiceUs: 'alloy',
  voiceUk: 'fable',
  voiceZh: 'nova',
  sovitsUrl: 'http://127.0.0.1:9880',
  sovitsRefAudio: '',
  sovitsPromptText: '',
  sovitsPromptLang: 'en',
  sovitsMediaType: 'wav',
  customUrl: 'http://127.0.0.1:8002/tts',
  customMethod: 'POST',
  customHeaders: '{\n  "Content-Type": "application/json"\n}',
  customBody: '{\n  "text": "{{text}}",\n  "spk_audio_prompt": "{{voice}}"\n}',
  fallbackEdge: true,
  edgeVoiceUs: 'en-US-AvaMultilingualNeural',
  edgeVoiceUk: 'en-GB-SoniaNeural',
  edgeVoiceZh: 'zh-CN-XiaoxiaoNeural',
  useForAiContent: true,
  useForPhrases: true,
  overrideWordAudio: false,
  overrideExampleAudio: false,
  useForWalkmanZh: false,
  useForWalkmanSpell: false
}

export const DEFAULT_KEYBINDINGS: Settings['keybindings'] = {
  preset: 'default',
  known: '1',
  familiar: '2',
  fuzzy: '3',
  unknown: '4',
  pronounce: 'Space',
  next: 'ArrowRight',
  prev: 'ArrowLeft',
  fav: 'S',
  toggleExamples: '',
  prevTab: '',
  nextTab: '',
  openWalkman: ''
}

export const DEFAULT_LOCAL_SYNC: Settings['localSync'] = {
  mode: 'off',
  webdavUrl: 'https://dav.jianguoyun.com/dav/Vocap/',
  webdavUser: '',
  webdavFile: 'vocap-sync.json',
  folderPath: '',
  lastSyncAt: 0
}

export const DEFAULT_SETTINGS: Settings = {
  settingsVersion: 15,
  skin: 'default',
  dataSource: 'cloud',
  fsrsRetention: 0.9,
  fsrsQueueOrder: 'mix',
  onlineDictFallback: true,
  spellHintMode: 'first',
  spellSound: true,
  capsuleWordOnly: false,
  capsuleShowPhonetic: true,
  capsuleShowMeaning: true,
  capsuleShowProgress: true,
  macMenuBarMode: 'off',
  hideCapsuleInMenuBar: false,
  walkmanLyricsBar: true,
  reviewPulseMinutes: 0,
  walkmanGlobalHotkeys: false,
  enableWalkmanShortcut: true,
  walkmanShortcut: 'CommandOrControl+Alt+W',
  checkUpdates: true,
  skippedUpdateVersion: '',
  localSync: { ...DEFAULT_LOCAL_SYNC },
  passThrough: false,
  hoverExpand: false,
  capsuleOpacity: 0.82,
  cardOpacity: 0.92,
  capsuleTextColor: 'auto',
  cardWidth: 420,
  cardHeight: 640,
  interval: 8,
  accent: 'US',
  exRate: 1,
  bossKey: 'CommandOrControl+Shift+B',
  contentProtection: false,
  pauseWhenIdle: true,
  idleSeconds: 180,
  autoStart: false,
  autoHideFullscreen: false,
  showInDock: true,
  showExampleImage: false,
  autoPronounce: false,
  autoPronounceOnExpand: false,
  cloudWriteSync: true,
  walkman: { ...DEFAULT_WALKMAN },
  dictation: { ...DEFAULT_DICTATION },
  ai: { ...DEFAULT_AI_CONFIG },
  tts: { ...DEFAULT_TTS_CONFIG },
  keybindings: { ...DEFAULT_KEYBINDINGS }
}

export const DEFAULT_PROGRESS: ProgressState = {
  marks: {},
  learned: {},
  lastSync: '1999-01-01 01:01:01',
  favs: {},
  bookId: 0,
  bookCode: '',
  bookName: '',
  bookVersion: 1,
  cloudNewWords: {},
  cloudNewWordsSyncTime: '1999-01-01 01:01:01'
}

export const DEFAULT_PREFERENCES: StudyPreferences = {
  sentence_translation: '1',
  split_word_when_study: '1',
  listen_word_choice_quiz: '1',
  group_word_quantity: '10,20',
  auto_pronounce_sent_sentence: '1',
  choice_quiz_detail: '1',
  study_mode: 'concise',
  assist_memory_tags: 'p,v,d,w,n,s',
  split_word_when_spell: '1',
  review_mode: '0',
  spelling_quiz_learn: '1',
  summary_word_quantity: '10,20',
  spelling_quiz_review: '1',
  auto_pronounce_lexis_sentence: '0',
  spelling_practice: '1',
  first_review_time: '1',
  auto_pronounce: '1'
}

export class VocapStore {
  settings: Settings = { ...DEFAULT_SETTINGS }
  progress: ProgressState = { ...DEFAULT_PROGRESS }
  session: SessionPrivate | null = null
  plan: StudyPlan | null = null
  preferences: StudyPreferences = { ...DEFAULT_PREFERENCES }
  dashboard: DashboardData | null = null
  deviceIdentity: DeviceIdentity = {
    udid: '',
    device: '',
    createdAt: ''
  }

  private filePath(name: string): string {
    return path.join(app.getPath('userData'), name)
  }

  private readJson<T>(name: string, fallback: T): T {
    try {
      return JSON.parse(fs.readFileSync(this.filePath(name), 'utf8')) as T
    } catch {
      return fallback
    }
  }

  private writeJson(name: string, data: unknown, mode?: number): void {
    try {
      const target = this.filePath(name)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, JSON.stringify(data, null, 2), { encoding: 'utf8', mode })
      if (mode && process.platform !== 'win32') {
        try {
          fs.chmodSync(target, mode)
        } catch {
          // ignore
        }
      }
    } catch (err) {
      console.error(`[store] failed writing ${name}:`, err)
    }
  }

  private loadSession(): SessionPrivate | null {
    const encPath = this.filePath('session.enc')
    const plainPath = this.filePath('session.json')

    if (fs.existsSync(encPath)) {
      try {
        if (safeStorage.isEncryptionAvailable()) {
          const buf = fs.readFileSync(encPath)
          const text = safeStorage.decryptString(buf)
          return JSON.parse(text) as SessionPrivate
        }
      } catch {
        // fall through to plain fallback
      }
    }

    if (fs.existsSync(plainPath)) {
      const plain = this.readJson<SessionPrivate | null>('session.json', null)
      if (plain && safeStorage.isEncryptionAvailable()) {
        // Migrate plaintext session into OS keychain / DPAPI encrypted storage
        this.session = plain
        this.saveSession()
      }
      return plain
    }

    return null
  }

  load(): void {
    const rawSettings = this.readJson<Partial<Settings> & { theme?: string }>('settings.json', {})
    const { theme: legacyTheme, ...cleanRaw } = rawSettings
    const resolvedSkin = cleanRaw.skin
      ? resolveSkin(cleanRaw.skin)
      : legacyTheme === 'light'
        ? 'light'
        : 'default'
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...cleanRaw,
      skin: resolvedSkin,
      walkman: { ...DEFAULT_WALKMAN, ...(cleanRaw.walkman || {}) },
      dictation: { ...DEFAULT_DICTATION, ...(cleanRaw.dictation || {}) },
      ai: { ...DEFAULT_AI_CONFIG, ...(cleanRaw.ai || {}) },
      tts: { ...DEFAULT_TTS_CONFIG, ...(cleanRaw.tts || {}) },
      keybindings: { ...DEFAULT_KEYBINDINGS, ...(cleanRaw.keybindings || {}) },
      localSync: { ...DEFAULT_LOCAL_SYNC, ...(cleanRaw.localSync || {}) }
    }
    const ver = Number(rawSettings.settingsVersion ?? 1)
    let migrated = false
    if (ver < 2) {
      this.settings.passThrough = false
      migrated = true
    }
    if (ver < 3) {
      this.settings.autoHideFullscreen = false
      migrated = true
    }
    if (ver < 4) {
      if (typeof rawSettings.cloudWriteSync !== 'boolean') {
        this.settings.cloudWriteSync = true
      }
      migrated = true
    }
    if (ver < 5) {
      if (typeof rawSettings.showInDock !== 'boolean') {
        this.settings.showInDock = true
      }
      migrated = true
    }
    if (ver < 6) {
      this.settings.ai = { ...DEFAULT_AI_CONFIG, ...(rawSettings.ai || {}) }
      migrated = true
    }
    if (ver < 7) {
      this.settings.tts = { ...DEFAULT_TTS_CONFIG, ...(rawSettings.tts || {}) }
      migrated = true
    }
    if (ver < 8) {
      this.settings.keybindings = { ...DEFAULT_KEYBINDINGS, ...(rawSettings.keybindings || {}) }
      migrated = true
    }
    if (ver < 9) {
      if (rawSettings.dataSource !== 'cloud' && rawSettings.dataSource !== 'local') {
        this.settings.dataSource = 'cloud'
      }
      migrated = true
    }
    if (ver < 10) {
      if (
        typeof rawSettings.fsrsRetention !== 'number' ||
        rawSettings.fsrsRetention < 0.75 ||
        rawSettings.fsrsRetention > 0.97
      ) {
        this.settings.fsrsRetention = 0.9
      }
      if (
        rawSettings.fsrsQueueOrder !== 'mix' &&
        rawSettings.fsrsQueueOrder !== 'review-first' &&
        rawSettings.fsrsQueueOrder !== 'new-first'
      ) {
        this.settings.fsrsQueueOrder = 'mix'
      }
      migrated = true
    }
    if (ver < 11) {
      if (typeof rawSettings.onlineDictFallback !== 'boolean') {
        this.settings.onlineDictFallback = true
      }
      migrated = true
    }
    if (ver < 12) {
      if (
        rawSettings.spellHintMode !== 'first' &&
        rawSettings.spellHintMode !== 'skeleton' &&
        rawSettings.spellHintMode !== 'blind'
      ) {
        this.settings.spellHintMode = 'first'
      }
      if (typeof rawSettings.spellSound !== 'boolean') {
        this.settings.spellSound = true
      }
      migrated = true
    }
    if (ver < 13) {
      if (typeof rawSettings.capsuleWordOnly !== 'boolean') {
        this.settings.capsuleWordOnly = false
      }
      if (typeof rawSettings.walkmanGlobalHotkeys !== 'boolean') {
        this.settings.walkmanGlobalHotkeys = false
      }
      if (typeof rawSettings.checkUpdates !== 'boolean') {
        this.settings.checkUpdates = true
      }
      this.settings.localSync = { ...DEFAULT_LOCAL_SYNC, ...(rawSettings.localSync || {}) }
      migrated = true
    }
    if (ver < 14) {
      this.settings.skin = resolvedSkin
      migrated = true
    }
    if (ver < 15) {
      const legacyWordOnly = this.settings.capsuleWordOnly === true
      if (typeof rawSettings.capsuleShowPhonetic !== 'boolean') {
        this.settings.capsuleShowPhonetic = !legacyWordOnly
      }
      if (typeof rawSettings.capsuleShowMeaning !== 'boolean') {
        this.settings.capsuleShowMeaning = !legacyWordOnly
      }
      if (typeof rawSettings.capsuleShowProgress !== 'boolean') {
        this.settings.capsuleShowProgress = true
      }
      migrated = true
    }
    if (migrated) {
      this.settings.settingsVersion = 15
      this.saveSettings()
    }

    const rawProgress = this.readJson<Partial<ProgressState>>('progress.json', {})
    this.progress = {
      ...DEFAULT_PROGRESS,
      ...rawProgress,
      marks: rawProgress.marks || {},
      learned: rawProgress.learned || {},
      favs: rawProgress.favs || {},
      cloudNewWords: rawProgress.cloudNewWords || {},
      cloudNewWordsSyncTime: rawProgress.cloudNewWordsSyncTime || '1999-01-01 01:01:01'
    }

    this.session = this.loadSession()
    this.plan = this.readJson<StudyPlan | null>('plan.json', null)
    this.preferences = {
      ...DEFAULT_PREFERENCES,
      ...this.readJson<Partial<StudyPreferences>>('preferences.json', {})
    }
    this.dashboard = this.readJson<DashboardData | null>('dashboard.json', null)

    const rawDevice = this.readJson<Partial<DeviceIdentity> | null>('device.json', null)
    if (rawDevice?.udid && rawDevice?.device) {
      this.deviceIdentity = {
        udid: rawDevice.udid,
        device: rawDevice.device,
        createdAt: rawDevice.createdAt || new Date().toISOString()
      }
    } else {
      this.deviceIdentity = {
        udid: generateUdid(),
        device: encodeDeviceInfo(),
        createdAt: new Date().toISOString()
      }
      this.writeJson('device.json', this.deviceIdentity)
    }
  }

  getPublicSession(): SessionPublic | null {
    if (!this.session) return null
    return {
      uid: this.session.uid,
      phone: this.session.phone,
      nick: this.session.nick
    }
  }

  saveSettings(): void {
    this.writeJson('settings.json', this.settings)
  }

  saveProgress(): void {
    this.writeJson('progress.json', this.progress)
  }

  saveSession(): void {
    const encPath = this.filePath('session.enc')
    const plainPath = this.filePath('session.json')

    if (!this.session) {
      for (const p of [encPath, plainPath]) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p)
        } catch {
          // ignore
        }
      }
      return
    }

    try {
      if (safeStorage.isEncryptionAvailable()) {
        fs.mkdirSync(path.dirname(encPath), { recursive: true })
        const encrypted = safeStorage.encryptString(JSON.stringify(this.session))
        fs.writeFileSync(encPath, encrypted, { mode: 0o600 })
        if (process.platform !== 'win32') {
          try {
            fs.chmodSync(encPath, 0o600)
          } catch {
            // ignore
          }
        }
        if (fs.existsSync(plainPath)) {
          try {
            fs.unlinkSync(plainPath)
          } catch {
            // ignore
          }
        }
        return
      }
    } catch {
      // fall back to 0600 file when OS keyring is unavailable
    }

    this.writeJson('session.json', this.session, 0o600)
  }

  savePlan(): void {
    this.writeJson('plan.json', this.plan)
  }

  savePreferences(): void {
    this.writeJson('preferences.json', this.preferences)
  }

  saveDashboard(): void {
    this.writeJson('dashboard.json', this.dashboard)
  }
}
