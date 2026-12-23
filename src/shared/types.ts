import type { Skin } from './skins'

export interface WordSense {
  p: string
  i: string
}

export interface WordRoot {
  hl: string
  pre: string
  root: string
  suf: string
  mem: string
  ex: string
}

export interface WordSynonym {
  pos: string
  i: string
}

export interface WordFamily {
  w: string
  i: string
}

export interface WordItem {
  id: number
  w: string
  us: string
  uk: string
  senses: WordSense[]
  root: WordRoot | null
  syn: WordSynonym[]
  fam: WordFamily[]
  zpk: string
}

export interface WordExample {
  e: string
  c: string
  b: string
  u: string
  i: string
  tv?: string
}

export interface WordPhrase {
  en: string
  cn: string
  fid: string
}

export interface WordDetail {
  id: number
  us: string
  uk: string
  senses: WordSense[]
  ex: WordExample[]
  phrase: WordPhrase[]
  confuse: string[]
  au?: {
    us?: string
    uk?: string
  }
}

export interface ChapterItem {
  id: number
  name: string
  words: number[]
}

export interface BookMeta {
  book: string
  name: string
  bookId: number
  count: number
  version?: number
  hasNativeChapters?: boolean
}

export interface WordMetaPatch {
  id: number
  us: string
  uk: string
  senses: WordSense[]
}

export type AccentType = 'US' | 'UK'
export type StudyMode = 'browse' | 'recall' | 'quiz' | 'spell'
export type SpellHintMode = 'first' | 'skeleton' | 'blind'
export type CapsuleTextMode = 'auto' | 'light' | 'dark'
export type DetailTab = 'senses' | 'ex' | 'phr' | 'root' | 'fam' | 'syn' | 'ai'
export type WordMark = 'known' | 'familiar' | 'fuzzy' | 'unknown'
export type QueueScope = 'daily' | 'favs' | 'all'

export type DictLookupSource = 'book' | 'local-books' | 'ecdict' | 'cloud' | 'youdao'

export interface DictLookupResult {
  query: string
  word: string
  lemma?: string
  us: string
  uk: string
  senses: WordSense[]
  source?: DictLookupSource
  error?: string
}

export interface EcdictStatus {
  installed: boolean
  wordCount: number
  dbBytes: number
  downloading: boolean
  phase?: 'idle' | 'downloading' | 'indexing' | 'done' | 'error'
  percent?: number
  message?: string
}

export interface EcdictProgressEvent {
  phase: 'downloading' | 'indexing' | 'done' | 'error'
  downloadedBytes: number
  totalBytes: number
  indexedWords: number
  percent: number
  message?: string
}

export type WalkmanMode = 'basic' | 'advanced' | 'fast'
export type DictationMode = 'pronunciation' | 'meaning'

export interface WalkmanConfig {
  mode: WalkmanMode
  // 基础模式：单词 + 词义
  baseSpell: boolean
  baseSlowWord: boolean
  // 进阶模式：单词 + 例句
  advSpell: boolean
  advSentenceSlow: boolean
  advWordInterpret: boolean
  advExampleZh: boolean
  // 速刷模式：仅单词
  fastPlayCount: 1 | 2 | 3 | 0 // 0 = 无限循环当前词
  fastPlaySpeed: 0.8 | 1 | 1.2 | 1.4
  // 通用
  autoNext: boolean
}

export interface DictationConfig {
  mode: DictationMode
  playCount: 1 | 2 | 3
  intervalSec: 2 | 4 | 6 | 8
  autoNext: boolean
}

export type AiProviderPreset =
  'deepseek' | 'openai' | 'siliconflow' | 'openrouter' | 'gemini' | 'ollama' | 'custom'

export type AiStoryStyle = 'dialogue' | 'tech' | 'workplace' | 'exam' | 'story'
export type AiStoryLevel = 'easy' | 'medium' | 'hard'
export type AiStreamKind = 'word-note' | 'sentence-review' | 'story' | 'lookup' | 'coach'

export interface AiConfig {
  enabled: boolean
  provider: AiProviderPreset
  baseUrl: string
  model: string
  userContext: string
  autoGenerateWordTab: boolean
  lookupShortcut: string
  enableLookupShortcut: boolean
}

export interface AiPublicStatus {
  hasApiKey: boolean
  apiKeyMask: string
  cacheStats: {
    wordNotes: number
    stories: number
    notebook: number
    hasCoach: boolean
  }
}

export interface AiSection {
  title: string
  body: string
}

export interface AiSavedSentence {
  id: string
  input: string
  feedback: string
  createdAt: number
}

export interface AiMorphemePart {
  text: string
  meaning: string
  role: 'prefix' | 'root' | 'connector' | 'suffix'
}

export interface AiRelatedWord {
  word: string
  pos?: string
  meaning: string
}

export interface AiWordStructured {
  morphemes?: AiMorphemePart[]
  morphemeSummary?: string
  etymology?: string
  collocations?: Array<{ en: string; cn: string }>
  derivatives?: AiRelatedWord[]
  synonyms?: AiRelatedWord[]
  antonyms?: AiRelatedWord[]
}

export interface AiWordNote {
  word: string
  promptVersion: number
  model: string
  raw: string
  sections: AiSection[]
  familyWords: string[]
  structured?: AiWordStructured
  savedSentences: AiSavedSentence[]
  updatedAt: number
}

export interface AiStory {
  id: string
  title: string
  words: string[]
  style: AiStoryStyle
  level: AiStoryLevel
  english: string
  chinese: string
  raw: string
  model: string
  createdAt: number
}

export interface AiNotebookItem {
  id: string
  word: string
  phonetic?: string
  meaning: string
  contextSentence?: string
  note?: string
  createdAt: number
}

export interface AiLookupExtractedWord {
  word: string
  meaning: string
}

export interface AiLookupResult {
  input: string
  focusWord?: string
  raw: string
  extractedWords: AiLookupExtractedWord[]
  model: string
  createdAt: number
}

export interface AiCoachReport {
  raw: string
  model: string
  weakWords: Array<{ id: number; w: string }>
  createdAt: number
}

export interface AiStreamEvent {
  requestId: string
  kind: AiStreamKind
  delta?: string
  done?: boolean
  error?: string
  payload?: unknown
}

export type TtsProviderPreset =
  | 'edge'
  | '302ai'
  | '302ai-sf'
  | 'siliconflow'
  | 'openai'
  | 'local-openai'
  | 'gpt-sovits'
  | 'indextts2'
  | 'custom-http'

export type TtsMode = 'edge' | 'openai' | 'gpt-sovits' | 'custom-http'
export type TtsLang = 'US' | 'UK' | 'ZH'

export interface TtsConfig {
  enabled: boolean
  preset: TtsProviderPreset
  mode: TtsMode
  // OpenAI-compatible (/audio/speech)
  baseUrl: string
  model: string
  reuseAiKey: boolean
  voiceUs: string
  voiceUk: string
  voiceZh: string
  // GPT-SoVITS api_v2
  sovitsUrl: string
  sovitsRefAudio: string
  sovitsPromptText: string
  sovitsPromptLang: 'en' | 'zh'
  sovitsMediaType: 'wav' | 'ogg' | 'aac'
  // Custom HTTP template (IndexTTS2 / Fish Audio / Azure / ElevenLabs / etc.)
  customUrl: string
  customMethod: 'POST' | 'GET'
  customHeaders: string
  customBody: string
  // Fallback Edge-TTS & scope switches
  fallbackEdge: boolean
  edgeVoiceUs: string
  edgeVoiceUk: string
  edgeVoiceZh: string
  useForAiContent: boolean
  useForPhrases: boolean
  overrideWordAudio: boolean
  overrideExampleAudio?: boolean
  useForWalkmanZh: boolean
  useForWalkmanSpell: boolean
}

export interface TtsPublicStatus {
  hasApiKey: boolean
  apiKeyMask: string
  cacheFiles: number
  cacheBytes: number
}

export interface TtsSpeakResult {
  ok: boolean
  audioBase64?: string
  mime?: string
  engine?: string
  cached?: boolean
  fallbackUsed?: boolean
  latencyMs?: number
  error?: string
}

export type StudyKeyPreset = 'default' | 'mobile' | 'custom'

export type StudyKeyAction =
  | 'known'
  | 'familiar'
  | 'fuzzy'
  | 'unknown'
  | 'pronounce'
  | 'next'
  | 'prev'
  | 'fav'
  | 'toggleExamples'
  | 'prevTab'
  | 'nextTab'
  | 'openWalkman'

export interface StudyKeybindings {
  preset: StudyKeyPreset
  known: string
  familiar: string
  fuzzy: string
  unknown: string
  pronounce: string
  next: string
  prev: string
  fav: string
  toggleExamples: string
  prevTab: string
  nextTab: string
  openWalkman: string
}

export type DataSourceMode = 'cloud' | 'local'
export type LocalSyncMode = 'off' | 'webdav' | 'folder'

export interface OpenWordBookItem {
  id: string
  name: string
  category: string
  desc: string
  approxCount: number
  file: string
  source: string
}

export interface LocalSyncConfig {
  mode: LocalSyncMode
  webdavUrl: string
  webdavUser: string
  webdavFile: string
  folderPath: string
  lastSyncAt: number
}

export interface LocalSyncStatus {
  hasPassword: boolean
  passwordMask: string
}

export interface LocalSyncResult {
  ok: boolean
  lastSyncAt?: number
  importedBooks?: number
  mergedProgress?: number
  mergedDays?: number
  message?: string
  error?: string
  state?: AppState
}

export interface UpdateDownloadProgress {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
}

export interface UpdateCheckInfo {
  currentVersion: string
  latestVersion: string
  hasUpdate: boolean
  releaseUrl: string
  releaseNotes?: string
  checkedAt: number
  isPackaged?: boolean
  canAutoUpdate?: boolean
  checking?: boolean
  downloading?: boolean
  downloaded?: boolean
  downloadProgress?: UpdateDownloadProgress | null
  skippedVersion?: string
  error?: string | null
}

export type FsrsState = 0 | 1 | 2 | 3 // 0=New, 1=Learning, 2=Review, 3=Relearning
export type FsrsQueueOrder = 'mix' | 'review-first' | 'new-first'

export interface FsrsCardState {
  state: FsrsState
  stability: number
  difficulty: number
  reps: number
  lapses: number
  dueAt: number
  lastReviewAt: number
}

export interface FsrsMarkPreview {
  days: number
  label: string
  graduated: boolean
}

export type FsrsPreviewMap = Record<WordMark, FsrsMarkPreview>

export interface ProviderCapabilities {
  mode: DataSourceMode
  hasAccount: boolean
  canImportBook: boolean
  hasCloudSync: boolean
  hasRemoteCatalog: boolean
}

export interface LocalWordBookMeta {
  id: number
  code: string
  name: string
  desc: string
  count: number
  sourceFormat: string
  createdAt: number
  updatedAt: number
}

export interface ImportWordbookSampleItem {
  w: string
  us?: string
  uk?: string
  meaning?: string
  example?: string
  chapter?: string
}

export interface ImportWordbookPreview {
  ok: boolean
  canceled?: boolean
  filePath?: string
  suggestedName?: string
  format?: 'txt' | 'csv' | 'tsv' | 'json' | 'apkg'
  totalCount?: number
  hasChapters?: boolean
  sample?: ImportWordbookSampleItem[]
  error?: string
}

export interface ImportWordbookResult {
  ok: boolean
  book?: LocalWordBookMeta
  state?: AppState
  error?: string
}

export type MacMenuBarMode = 'off' | 'word' | 'word-meaning'

export interface Settings {
  settingsVersion?: number
  skin: Skin
  dataSource: DataSourceMode
  fsrsRetention: number
  fsrsQueueOrder: FsrsQueueOrder
  onlineDictFallback: boolean
  spellHintMode: SpellHintMode
  spellSound: boolean
  capsuleWordOnly: boolean
  capsuleShowPhonetic?: boolean
  capsuleShowMeaning?: boolean
  capsuleShowProgress?: boolean
  macMenuBarMode?: MacMenuBarMode
  hideCapsuleInMenuBar?: boolean
  walkmanLyricsBar?: boolean
  reviewPulseMinutes?: number
  walkmanGlobalHotkeys: boolean
  enableWalkmanShortcut?: boolean
  walkmanShortcut?: string
  checkUpdates: boolean
  skippedUpdateVersion?: string
  localSync: LocalSyncConfig
  passThrough: boolean
  hoverExpand: boolean
  capsuleOpacity: number
  cardOpacity: number
  capsuleTextColor?: CapsuleTextMode
  cardWidth?: number
  cardHeight?: number
  interval: number
  accent: AccentType
  exRate: number
  bossKey: string
  contentProtection: boolean
  pauseWhenIdle: boolean
  idleSeconds: number
  autoStart: boolean
  autoHideFullscreen: boolean
  showInDock: boolean
  showExampleImage: boolean
  autoPronounce: boolean
  autoPronounceOnExpand?: boolean
  cloudWriteSync: boolean
  walkman: WalkmanConfig
  dictation: DictationConfig
  ai: AiConfig
  tts: TtsConfig
  keybindings: StudyKeybindings
}

export interface LearnedRecord {
  at: number
  mark: WordMark | 'server'
  rd?: string
  st?: number
  reviewedAt?: number
  lt?: string
  pr?: number
  du?: number
  ef?: number
  zu?: string
  fsrs?: FsrsCardState
}

export interface CloudNewWordEntry {
  wi: number
  wd: string
  zu: string
  ut: string
}

export interface ProgressState {
  marks: Record<string, WordMark>
  learned: Record<string, LearnedRecord>
  lastSync: string
  favs: Record<string, boolean>
  bookId: number
  bookCode: string
  bookName?: string
  bookVersion?: number
  cloudNewWords?: Record<string, CloudNewWordEntry>
  cloudNewWordsSyncTime?: string
  pendingProcess?: Record<string, Record<string, unknown>>
}

export interface SessionPublic {
  uid: string
  phone: string
  nick: string
}

export interface SessionPrivate extends SessionPublic {
  token: string
  secret: string
  udid?: string
  device?: string
  at?: string
}

export interface StudyPlan {
  mainbook_type: number
  mainbook_id: number
  mainbook_chapter_nos: string | null
  mainbook_daily_learn: number
  matebook_id: number
  matebook_daily_learn: number
  newword: number
  studymode: number
}

export interface LearnMetric {
  amount: number
  duration: number
  durationInSec: number
}

export interface CalendarDay {
  date: string
  timestamp: number
  study: number
  sign_in: number
}

export interface DashboardData {
  learn: {
    today: LearnMetric
    total: LearnMetric
  }
  sign_in: {
    total_days: number
    continuous_days: number
  }
  calendar: CalendarDay[]
  fetchedAt?: number
}

export interface OverviewLearnDay {
  date: string
  learnNum: number
  reviewNum: number
}

export interface OverviewDurationDay {
  date: string
  duration: number
}

export interface OverviewData {
  week: {
    learnList: OverviewLearnDay[]
    durationList: OverviewDurationDay[]
    totalDurationNum: number
    currentTimeMillis: number
  }
  month: {
    learnList: OverviewLearnDay[]
    durationList: OverviewDurationDay[]
  }
  fetchedAt: number
}

export interface SignInResult {
  ok: boolean
  rc?: number
  alreadySigned?: boolean
  coin?: number
  totalCoins?: number
  continuousDays?: number
  totalDays?: number
  message?: string
  calendar?: CalendarDay[]
}

export interface StudyPreferences {
  sentence_translation: '0' | '1'
  split_word_when_study: '0' | '1'
  listen_word_choice_quiz: '0' | '1'
  group_word_quantity: string
  auto_pronounce_sent_sentence: '0' | '1'
  choice_quiz_detail: '0' | '1'
  study_mode: string
  assist_memory_tags: string
  split_word_when_spell: '0' | '1'
  review_mode: string
  spelling_quiz_learn: '0' | '1'
  summary_word_quantity: string
  spelling_quiz_review: '0' | '1'
  auto_pronounce_lexis_sentence: '0' | '1'
  spelling_practice: '0' | '1'
  first_review_time: string
  auto_pronounce: '0' | '1'
}

export interface RemoteWordBook {
  id: number
  code: string
  name: string
  desc?: string
  count: number
  cover?: string
  url?: string
  version?: number
  forSale?: number
  purchased?: number
  lvl1TagId?: number
  src?: number
  myTags?: string[]
}

export interface CacheStats {
  audio: number
  words: number
}

export interface AppState {
  settings: Settings
  capabilities: ProviderCapabilities
  progress: ProgressState
  session: SessionPublic | null
  plan: StudyPlan | null
  preferences: StudyPreferences
  dashboard: DashboardData | null
  book: BookMeta
  words: WordItem[]
  chapters: ChapterItem[]
  localBooks: LocalWordBookMeta[]
  cache: CacheStats
  collapsed?: boolean
  appVersion?: string
}

export interface SyncPullResult {
  plan: {
    ok: boolean
    plan?: StudyPlan | null
    error?: string
  }
  stats: {
    today?: LearnMetric
    total?: LearnMetric
  } | null
  dashboard: DashboardData | null
  progress: ProgressState
}

export interface MarkResult {
  mark: WordMark
  progress: ProgressState
  intervalDays?: number
  intervalLabel?: string
  requeueGap?: number
  graduated?: boolean
}

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface LexisApi {
  getState: () => Promise<AppState>
  getDetail: (id: number) => Promise<WordDetail | null>
  lookupWord: (word: string) => Promise<DictLookupResult | null>
  getAudio: (id: number, kind: AccentType) => Promise<string | null>
  getAlphabet: (clipKey: string) => Promise<string | null>
  fetchRemoteAudio: (url: string) => Promise<string | null>
  synthesizeTts: (type: 1 | 2, content: string, word: string) => Promise<string | null>
  setCollapsed: (v: boolean) => Promise<void>
  wantMouse: (v: boolean) => Promise<void>
  mark: (id: number, word: string, mark: WordMark) => Promise<MarkResult>
  fav: (id: number, on: boolean) => Promise<boolean>
  saveSettings: (s: Partial<Settings>) => Promise<Settings>
  loginSend: (phone: string) => Promise<{ rc: number; msg: string }>
  loginVerify: (
    phone: string,
    code: string
  ) => Promise<{ ok: boolean; msg?: string; session?: SessionPublic }>
  logout: () => Promise<boolean>
  syncPull: () => Promise<SyncPullResult>
  reportDuration: (
    start?: number,
    end?: number
  ) => Promise<{ ok: boolean; skipped?: boolean; rc?: number; error?: string }>
  resize: (size: { w: number; h: number }) => Promise<void>
  resetPosition: () => Promise<void>
  toggleBoss: () => Promise<void>
  quitApp: () => Promise<void>
  showContextMenu: () => Promise<void>
  openExternal: (url: string) => Promise<void>
  settingsOpen: (v: boolean) => void
  walkmanState: (active: boolean, playing: boolean) => void
  setDragging: (v: boolean) => void
  startWindowDrag: () => void
  stepWindowDrag: () => void
  fitCapsuleWidth: (width: number) => void
  getBounds: () => Promise<WindowBounds | null>
  moveWindow: (pos: { x: number; y: number }) => void
  setWindowBounds: (bounds: WindowBounds, persist?: boolean) => void
  // Extended v3 capabilities (docs/FRONTEND.md §7)
  getDashboard: () => Promise<{ ok: boolean; data?: DashboardData | null; error?: string }>
  getOverview: (opts?: {
    force?: boolean
  }) => Promise<{ ok: boolean; data?: OverviewData | null; error?: string }>
  exportOverview: () => Promise<{
    ok: boolean
    canceled?: boolean
    path?: string
    error?: string
  }>
  signIn: () => Promise<SignInResult>
  updateDailyLearn: (
    dailyLearn: number
  ) => Promise<{ ok: boolean; plan?: StudyPlan | null; error?: string }>
  finishDailyPlan: (learnedToday: number) => Promise<{ ok: boolean; error?: string }>
  savePreferences: (
    prefs: Partial<StudyPreferences>
  ) => Promise<{ ok: boolean; preferences: StudyPreferences; synced: boolean; error?: string }>
  getWordbooks: () => Promise<{ ok: boolean; books: RemoteWordBook[]; error?: string }>
  switchWordbook: (book: {
    id: number
    code: string
    name: string
    version?: number
  }) => Promise<{ ok: boolean; error?: string; state?: AppState }>
  cloudAddNewWord: (word: string) => Promise<{
    ok: boolean
    word?: string
    wordId?: number
    added?: boolean
    alreadyExists?: boolean
    syncedCloud?: boolean
    error?: string
  }>
  prefetchWords: (ids: number[]) => void
  // AI Local Enhancement Layer (BYOK)
  aiGetStatus: () => Promise<AiPublicStatus>
  aiSetApiKey: (apiKey: string) => Promise<AiPublicStatus>
  aiTestConnection: (override?: {
    baseUrl?: string
    model?: string
    apiKey?: string
    provider?: AiProviderPreset
  }) => Promise<{ ok: boolean; latencyMs?: number; reply?: string; error?: string }>
  aiClearCache: () => Promise<AiPublicStatus>
  aiAbort: (requestId: string) => Promise<void>
  aiGetWordNote: (word: string) => Promise<AiWordNote | null>
  aiGenerateWordNote: (params: {
    requestId: string
    word: string
    senses: WordSense[]
    confuse: string[]
    force?: boolean
  }) => Promise<{ ok: boolean; note?: AiWordNote; cached?: boolean; error?: string }>
  aiReviewSentence: (params: {
    requestId: string
    word: string
    senses: WordSense[]
    sentence: string
  }) => Promise<{ ok: boolean; feedback?: string; error?: string }>
  aiSaveWordSentence: (params: {
    word: string
    input: string
    feedback: string
  }) => Promise<AiWordNote | null>
  aiDeleteWordSentence: (params: { word: string; id: string }) => Promise<AiWordNote | null>
  aiListStories: () => Promise<AiStory[]>
  aiDeleteStory: (id: string) => Promise<AiStory[]>
  aiGenerateStory: (params: {
    requestId: string
    words: Array<{ w: string; meaning?: string }>
    style: AiStoryStyle
    level: AiStoryLevel
  }) => Promise<{ ok: boolean; story?: AiStory; error?: string }>
  aiContextLookup: (params: {
    requestId: string
    text: string
    focusWord?: string
  }) => Promise<{ ok: boolean; result?: AiLookupResult; error?: string }>
  aiListNotebook: () => Promise<AiNotebookItem[]>
  aiAddNotebook: (item: {
    word: string
    phonetic?: string
    meaning: string
    contextSentence?: string
    note?: string
  }) => Promise<AiNotebookItem[]>
  aiRemoveNotebook: (id: string) => Promise<AiNotebookItem[]>
  aiGetCoachReport: () => Promise<AiCoachReport | null>
  aiGenerateCoachReport: (params: {
    requestId: string
    overview: OverviewData | null
    bookName: string
    learnedCount: number
    totalCount: number
    dailyGoal: number
    weakWords: Array<{ id: number; w: string; meaning?: string; mark: string }>
    favCount: number
  }) => Promise<{ ok: boolean; report?: AiCoachReport; error?: string }>
  // Custom TTS & Free Edge-TTS Fallback
  ttsGetStatus: () => Promise<TtsPublicStatus>
  ttsSetApiKey: (apiKey: string) => Promise<TtsPublicStatus>
  ttsClearCache: () => Promise<TtsPublicStatus>
  ttsSynthesize: (params: {
    text: string
    lang: TtsLang
    rate?: number
    overrideConfig?: Partial<TtsConfig>
    overrideApiKey?: string
    skipCache?: boolean
  }) => Promise<TtsSpeakResult>
  ttsPrefetch: (params: { text: string; lang: TtsLang; rate?: number }) => void
  // Pluggable Data Source & Local SQLite Provider
  switchDataSource: (
    mode: DataSourceMode
  ) => Promise<{ ok: boolean; state?: AppState; error?: string }>
  localPickImportFile: () => Promise<ImportWordbookPreview>
  localPreviewImport: (params: {
    filePath?: string
    rawText?: string
    fileName?: string
  }) => Promise<ImportWordbookPreview>
  localImportWordbook: (params: {
    filePath?: string
    rawText?: string
    fileName?: string
    name: string
    desc?: string
  }) => Promise<ImportWordbookResult>
  localListWordbooks: () => Promise<LocalWordBookMeta[]>
  localSwitchWordbook: (
    bookId: number
  ) => Promise<{ ok: boolean; state?: AppState; error?: string }>
  localDeleteWordbook: (
    bookId: number
  ) => Promise<{ ok: boolean; state?: AppState; error?: string }>
  localExportWordbook: (
    bookId: number
  ) => Promise<{ ok: boolean; canceled?: boolean; path?: string; error?: string }>
  localExportBackup: () => Promise<{
    ok: boolean
    canceled?: boolean
    path?: string
    error?: string
  }>
  localImportBackup: () => Promise<{
    ok: boolean
    canceled?: boolean
    importedBooks?: number
    mergedProgress?: number
    mergedDays?: number
    state?: AppState
    error?: string
  }>
  localGetOpenCatalog: () => Promise<OpenWordBookItem[]>
  localDownloadOpenBook: (id: string) => Promise<ImportWordbookResult & { enrichedCount?: number }>
  localEnrichBookEcdict: (bookId: number) => Promise<{
    ok: boolean
    checkedCount?: number
    updatedCount?: number
    state?: AppState
    error?: string
  }>
  localAddWord: (params: {
    word: string
    us?: string
    uk?: string
    senses?: WordSense[]
    example?: string
    exampleZh?: string
  }) => Promise<{
    ok: boolean
    added?: boolean
    bookName?: string
    state?: AppState
    error?: string
  }>
  // Local Cross-Device Sync (WebDAV / Sync Folder)
  localSyncGetStatus: () => Promise<LocalSyncStatus>
  localSyncSetPassword: (password: string) => Promise<LocalSyncStatus>
  localSyncPickFolder: () => Promise<{ ok: boolean; canceled?: boolean; folderPath?: string }>
  localSyncTestWebdav: (override?: {
    webdavUrl?: string
    webdavUser?: string
    password?: string
  }) => Promise<{ ok: boolean; message: string }>
  localSyncNow: () => Promise<LocalSyncResult>
  // App Update & Printable PDF Worksheet Export
  appCheckUpdate: (force?: boolean) => Promise<UpdateCheckInfo | null>
  appGetUpdateStatus: () => Promise<UpdateCheckInfo>
  appDownloadUpdate: () => Promise<{ ok: boolean; error?: string }>
  appInstallUpdate: () => Promise<{ ok: boolean; error?: string }>
  appSkipUpdate: (version: string) => Promise<UpdateCheckInfo>
  setMenuBarTitle: (title: string) => void
  onUpdateStatus: (fn: (info: UpdateCheckInfo) => void) => () => void
  exportDictationPdf: (params: {
    title: string
    subtitle?: string
    words: Array<{ w: string; us?: string; uk?: string; meaning: string }>
    includeAnswers?: boolean
    showPhonetics?: boolean
  }) => Promise<{
    ok: boolean
    canceled?: boolean
    path?: string
    enrichedCount?: number
    missingCount?: number
    error?: string
  }>
  // General Dictionary & Offline MIT ECDICT
  dictGetStatus: () => Promise<EcdictStatus>
  dictDownloadEcdict: () => Promise<{ ok: boolean; status?: EcdictStatus; error?: string }>
  dictCancelEcdict: () => Promise<boolean>
  dictImportEcdictFile: () => Promise<{
    ok: boolean
    canceled?: boolean
    status?: EcdictStatus
    error?: string
  }>
  dictRemoveEcdict: () => Promise<{ ok: boolean; status?: EcdictStatus }>
  // Main -> renderer events (return unsubscribe function)
  onInit: (fn: (state: AppState) => void) => () => void
  onWordsUpdated: (fn: (patches: WordMetaPatch[]) => void) => () => void
  onCollapsed: (fn: (collapsed: boolean) => void) => () => void
  onPause: (fn: (paused: boolean) => void) => () => void
  onWalkmanCmd: (fn: (cmd: 'open' | 'toggle' | 'next' | 'prev') => void) => () => void
  onOpenSettings: (fn: () => void) => () => void
  onSelectSkin: (fn: (skin: Skin) => void) => () => void
  onPatchSettings: (fn: (partial: Partial<Settings>) => void) => () => void
  onAiStream: (fn: (ev: AiStreamEvent) => void) => () => void
  onOpenAiLookup: (fn: (text: string) => void) => () => void
  onDictProgress: (fn: (ev: EcdictProgressEvent) => void) => () => void
}
