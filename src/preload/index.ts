import { contextBridge, ipcRenderer } from 'electron'
import type {
  AccentType,
  AiProviderPreset,
  AiStoryLevel,
  AiStoryStyle,
  AiStreamEvent,
  AppState,
  DataSourceMode,
  EcdictProgressEvent,
  LexisApi,
  OverviewData,
  Settings,
  StudyPreferences,
  TtsConfig,
  TtsLang,
  UpdateCheckInfo,
  WordMark,
  WordMetaPatch,
  WordSense
} from '@shared/types'

function subscribe<T>(channel: string, fn: (data: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, data: T): void => fn(data)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: LexisApi = {
  getState: () => ipcRenderer.invoke('get-state'),
  getDetail: (id: number) => ipcRenderer.invoke('get-detail', id),
  lookupWord: (word: string) => ipcRenderer.invoke('lookup-word', word),
  getAudio: (id: number, kind: AccentType) => ipcRenderer.invoke('get-audio', { id, kind }),
  getAlphabet: (clipKey: string) => ipcRenderer.invoke('get-alphabet', clipKey),
  fetchRemoteAudio: (url: string) => ipcRenderer.invoke('fetch-remote-audio', url),
  synthesizeTts: (type: 1 | 2, content: string, word: string) =>
    ipcRenderer.invoke('synthesize-tts', { type, content, word }),
  setCollapsed: (v: boolean) => ipcRenderer.invoke('set-collapsed', v),
  wantMouse: (v: boolean) => ipcRenderer.invoke('want-mouse', v),
  mark: (id: number, word: string, mark: WordMark) =>
    ipcRenderer.invoke('mark', { id, word, mark }),
  fav: (id: number, on: boolean) => ipcRenderer.invoke('fav', { id, on }),
  saveSettings: (s: Partial<Settings>) => ipcRenderer.invoke('save-settings', s),
  loginSend: (phone: string) => ipcRenderer.invoke('login-send', phone),
  loginVerify: (phone: string, code: string) => ipcRenderer.invoke('login-verify', { phone, code }),
  logout: () => ipcRenderer.invoke('logout'),
  syncPull: () => ipcRenderer.invoke('sync-pull'),
  reportDuration: (start?: number, end?: number) =>
    ipcRenderer.invoke('report-duration', { start, end }),
  resize: (size: { w: number; h: number }) => ipcRenderer.invoke('bounds-resize', size),
  resetPosition: () => ipcRenderer.invoke('reset-position'),
  toggleBoss: () => ipcRenderer.invoke('toggle-boss'),
  quitApp: () => ipcRenderer.invoke('quit-app'),
  showContextMenu: () => ipcRenderer.invoke('show-context-menu'),
  openExternal: (url: string) => ipcRenderer.invoke('open-external', url),
  settingsOpen: (v: boolean) => ipcRenderer.send('settings-open', v),
  walkmanState: (active: boolean, playing: boolean) =>
    ipcRenderer.send('walkman-state', { active, playing }),
  setDragging: (v: boolean) => ipcRenderer.send('set-dragging', v),
  startWindowDrag: () => ipcRenderer.send('window-drag-start'),
  stepWindowDrag: () => ipcRenderer.send('window-drag-step'),
  fitCapsuleWidth: (width: number) => ipcRenderer.send('fit-capsule-width', width),
  getBounds: () => ipcRenderer.invoke('get-bounds'),
  moveWindow: (pos: { x: number; y: number }) => ipcRenderer.send('move-window', pos),
  setWindowBounds: (
    bounds: { x: number; y: number; width: number; height: number },
    persist?: boolean
  ) => ipcRenderer.send('set-window-bounds', bounds, !!persist),
  // Extended v3 endpoints
  getDashboard: () => ipcRenderer.invoke('get-dashboard'),
  getOverview: (opts?: { force?: boolean }) => ipcRenderer.invoke('get-overview', opts),
  exportOverview: () => ipcRenderer.invoke('export-overview'),
  signIn: () => ipcRenderer.invoke('sign-in'),
  updateDailyLearn: (dailyLearn: number) => ipcRenderer.invoke('update-daily-learn', dailyLearn),
  finishDailyPlan: (learnedToday: number) => ipcRenderer.invoke('finish-daily-plan', learnedToday),
  savePreferences: (prefs: Partial<StudyPreferences>) =>
    ipcRenderer.invoke('save-preferences', prefs),
  getWordbooks: () => ipcRenderer.invoke('get-wordbooks'),
  switchWordbook: (book: { id: number; code: string; name: string; version?: number }) =>
    ipcRenderer.invoke('switch-wordbook', book),
  cloudAddNewWord: (word: string) => ipcRenderer.invoke('cloud-add-new-word', word),
  prefetchWords: (ids: number[]) => ipcRenderer.send('prefetch-words', ids),
  // AI Local Enhancement Layer (BYOK)
  aiGetStatus: () => ipcRenderer.invoke('ai-get-status'),
  aiSetApiKey: (apiKey: string) => ipcRenderer.invoke('ai-set-api-key', apiKey),
  aiTestConnection: (override?: {
    baseUrl?: string
    model?: string
    apiKey?: string
    provider?: AiProviderPreset
  }) => ipcRenderer.invoke('ai-test-connection', override),
  aiClearCache: () => ipcRenderer.invoke('ai-clear-cache'),
  aiAbort: (requestId: string) => ipcRenderer.invoke('ai-abort', requestId),
  aiGetWordNote: (word: string) => ipcRenderer.invoke('ai-get-word-note', word),
  aiGenerateWordNote: (params: {
    requestId: string
    word: string
    senses: WordSense[]
    confuse: string[]
    force?: boolean
  }) => ipcRenderer.invoke('ai-generate-word-note', params),
  aiReviewSentence: (params: {
    requestId: string
    word: string
    senses: WordSense[]
    sentence: string
  }) => ipcRenderer.invoke('ai-review-sentence', params),
  aiSaveWordSentence: (params: { word: string; input: string; feedback: string }) =>
    ipcRenderer.invoke('ai-save-word-sentence', params),
  aiDeleteWordSentence: (params: { word: string; id: string }) =>
    ipcRenderer.invoke('ai-delete-word-sentence', params),
  aiListStories: () => ipcRenderer.invoke('ai-list-stories'),
  aiDeleteStory: (id: string) => ipcRenderer.invoke('ai-delete-story', id),
  aiGenerateStory: (params: {
    requestId: string
    words: Array<{ w: string; meaning?: string }>
    style: AiStoryStyle
    level: AiStoryLevel
  }) => ipcRenderer.invoke('ai-generate-story', params),
  aiContextLookup: (params: { requestId: string; text: string; focusWord?: string }) =>
    ipcRenderer.invoke('ai-context-lookup', params),
  aiListNotebook: () => ipcRenderer.invoke('ai-list-notebook'),
  aiAddNotebook: (item: {
    word: string
    phonetic?: string
    meaning: string
    contextSentence?: string
    note?: string
  }) => ipcRenderer.invoke('ai-add-notebook', item),
  aiRemoveNotebook: (id: string) => ipcRenderer.invoke('ai-remove-notebook', id),
  aiGetCoachReport: () => ipcRenderer.invoke('ai-get-coach-report'),
  aiGenerateCoachReport: (params: {
    requestId: string
    overview: OverviewData | null
    bookName: string
    learnedCount: number
    totalCount: number
    dailyGoal: number
    weakWords: Array<{ id: number; w: string; meaning?: string; mark: string }>
    favCount: number
  }) => ipcRenderer.invoke('ai-generate-coach-report', params),
  // Custom TTS & Free Edge-TTS Fallback
  ttsGetStatus: () => ipcRenderer.invoke('tts-get-status'),
  ttsSetApiKey: (apiKey: string) => ipcRenderer.invoke('tts-set-api-key', apiKey),
  ttsClearCache: () => ipcRenderer.invoke('tts-clear-cache'),
  ttsSynthesize: (params: {
    text: string
    lang: TtsLang
    rate?: number
    overrideConfig?: Partial<TtsConfig>
    overrideApiKey?: string
    skipCache?: boolean
  }) => ipcRenderer.invoke('tts-synthesize', params),
  ttsPrefetch: (params: { text: string; lang: TtsLang; rate?: number }) =>
    ipcRenderer.send('tts-prefetch', params),
  // Pluggable Data Source & Local SQLite Provider
  switchDataSource: (mode: DataSourceMode) => ipcRenderer.invoke('switch-data-source', mode),
  localPickImportFile: () => ipcRenderer.invoke('local-pick-import-file'),
  localPreviewImport: (params: { filePath?: string; rawText?: string; fileName?: string }) =>
    ipcRenderer.invoke('local-preview-import', params),
  localImportWordbook: (params: {
    filePath?: string
    rawText?: string
    fileName?: string
    name: string
    desc?: string
  }) => ipcRenderer.invoke('local-import-wordbook', params),
  localListWordbooks: () => ipcRenderer.invoke('local-list-wordbooks'),
  localSwitchWordbook: (bookId: number) => ipcRenderer.invoke('local-switch-wordbook', bookId),
  localDeleteWordbook: (bookId: number) => ipcRenderer.invoke('local-delete-wordbook', bookId),
  localExportWordbook: (bookId: number) => ipcRenderer.invoke('local-export-wordbook', bookId),
  localExportBackup: () => ipcRenderer.invoke('local-export-backup'),
  localImportBackup: () => ipcRenderer.invoke('local-import-backup'),
  localGetOpenCatalog: () => ipcRenderer.invoke('local-get-open-catalog'),
  localDownloadOpenBook: (id: string) => ipcRenderer.invoke('local-download-open-book', id),
  localEnrichBookEcdict: (bookId: number) => ipcRenderer.invoke('local-enrich-book-ecdict', bookId),
  localAddWord: (params: {
    word: string
    us?: string
    uk?: string
    senses?: WordSense[]
    example?: string
    exampleZh?: string
  }) => ipcRenderer.invoke('local-add-word', params),
  // Local Cross-Device Sync (WebDAV / Sync Folder)
  localSyncGetStatus: () => ipcRenderer.invoke('local-sync-get-status'),
  localSyncSetPassword: (password: string) =>
    ipcRenderer.invoke('local-sync-set-password', password),
  localSyncPickFolder: () => ipcRenderer.invoke('local-sync-pick-folder'),
  localSyncTestWebdav: (override?: {
    webdavUrl?: string
    webdavUser?: string
    password?: string
  }) => ipcRenderer.invoke('local-sync-test-webdav', override),
  localSyncNow: () => ipcRenderer.invoke('local-sync-now'),
  // App Update & Printable PDF Worksheet Export
  appCheckUpdate: (force?: boolean) => ipcRenderer.invoke('app-check-update', force),
  appGetUpdateStatus: () => ipcRenderer.invoke('app-get-update-status'),
  appDownloadUpdate: () => ipcRenderer.invoke('app-download-update'),
  appInstallUpdate: () => ipcRenderer.invoke('app-install-update'),
  appSkipUpdate: (version: string) => ipcRenderer.invoke('app-skip-update', version),
  setMenuBarTitle: (title: string) => ipcRenderer.send('set-menubar-title', title),
  exportDictationPdf: (params: {
    title: string
    subtitle?: string
    words: Array<{ w: string; us?: string; uk?: string; meaning: string }>
    includeAnswers?: boolean
    showPhonetics?: boolean
  }) => ipcRenderer.invoke('export-dictation-pdf', params),
  // General Dictionary & Offline MIT ECDICT
  dictGetStatus: () => ipcRenderer.invoke('dict-get-status'),
  dictDownloadEcdict: () => ipcRenderer.invoke('dict-download-ecdict'),
  dictCancelEcdict: () => ipcRenderer.invoke('dict-cancel-ecdict'),
  dictImportEcdictFile: () => ipcRenderer.invoke('dict-import-ecdict-file'),
  dictRemoveEcdict: () => ipcRenderer.invoke('dict-remove-ecdict'),
  // Events
  onInit: (fn: (state: AppState) => void) => subscribe<AppState>('init', fn),
  onWordsUpdated: (fn: (patches: WordMetaPatch[]) => void) =>
    subscribe<WordMetaPatch[]>('words-updated', fn),
  onCollapsed: (fn: (collapsed: boolean) => void) => subscribe<boolean>('collapsed', fn),
  onPause: (fn: (paused: boolean) => void) => subscribe<boolean>('pause', fn),
  onWalkmanCmd: (fn: (cmd: 'open' | 'toggle' | 'next' | 'prev') => void) =>
    subscribe<'open' | 'toggle' | 'next' | 'prev'>('walkman-cmd', fn),
  onOpenSettings: (fn: () => void) => subscribe<void>('open-settings', fn),
  onSelectSkin: (fn) => subscribe<Settings['skin']>('select-skin', fn),
  onPatchSettings: (fn) => subscribe<Partial<Settings>>('patch-settings', fn),
  onAiStream: (fn: (ev: AiStreamEvent) => void) => subscribe<AiStreamEvent>('ai-stream', fn),
  onOpenAiLookup: (fn: (text: string) => void) => subscribe<string>('open-ai-lookup', fn),
  onDictProgress: (fn: (ev: EcdictProgressEvent) => void) =>
    subscribe<EcdictProgressEvent>('dict-progress', fn),
  onUpdateStatus: (fn: (info: UpdateCheckInfo) => void) =>
    subscribe<UpdateCheckInfo>('update-status', fn)
}

contextBridge.exposeInMainWorld('api', api)
