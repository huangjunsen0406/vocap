import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  screen,
  session,
  shell,
  Tray
} from 'electron'
import type { SaveDialogOptions } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { isLightSkin, resolveSkin, SKINS } from '@shared/skins'
import type {
  AccentType,
  AppState,
  CalendarDay,
  CloudNewWordEntry,
  DashboardData,
  DataSourceMode,
  LearnedRecord,
  OverviewData,
  RemoteWordBook,
  Settings,
  SignInResult,
  StudyPreferences,
  UpdateCheckInfo,
  WordMark,
  WordSense
} from '@shared/types'
import { VocapAssets } from './providers/cloud/assets'
import { LexisClient } from './providers/cloud/sync'
import { LocalVocabProvider } from './providers/local/localProvider'
import { LocalSyncService } from './providers/local/localSync'
import { fetchOpenWordbookText, OPEN_WORDBOOK_CATALOG } from './providers/local/openCatalog'
import { CLOUD_CAPABILITIES, LOCAL_CAPABILITIES } from './providers/types'
import { DEFAULT_AI_CONFIG, DEFAULT_PROGRESS, DEFAULT_SETTINGS, VocapStore } from './store'
import { VocapAiStore } from './aiStore'
import { VocapAiClient } from './aiClient'
import { registerAiIpc } from './aiIpc'
import { VocapTtsService } from './ttsService'
import { registerTtsIpc } from './ttsIpc'
import { buildOverviewExport } from './overview-export'
import { buildLookupCandidates, cleanLookupQuery, GeneralDictService } from './dictService'
import {
  checkGitHubUpdate,
  downloadAppUpdate,
  getUpdateStatus,
  initUpdateService,
  installAppUpdate,
  skipAppUpdate
} from './updateService'
import { exportWorksheetPdf } from './pdfExport'
import {
  configureMacKeychainPolicyBeforeReady,
  migrateLegacyMacKeychainSecrets
} from './secretStorage'

// Keep userData path consistent ('vocap') across platforms while displaying 'Vocap' in OS menus, Dock, and Force Quit
const hasCustomUserData = process.argv.some((a) => a.startsWith('--user-data-dir'))
if (!hasCustomUserData) {
  app.setPath('userData', path.join(app.getPath('appData'), 'vocap'))
}
app.setName('Vocap')
configureMacKeychainPolicyBeforeReady()
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-transparent-visuals')
}

const isHeadlessSnap = !app.isPackaged && Boolean(process.env.SNAP)
const gotSingleInstanceLock = isHeadlessSnap ? true : app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

const CAPSULE_MIN_W = 104
const CAPSULE_MAX_W = 640
const CAPSULE_H = 46
const EXPANDED_DEFAULT = { w: 420, h: 640 }
const EXPANDED_MIN_W = 390
const EXPANDED_MIN_H = 500
const EXPANDED_MAX_W = 860
const EXPANDED_MAX_H = 980
const MARGIN = 18

let capsuleWidth = 360
let lastAppliedCapsuleWidth = 360
const collapsedSize = (): { w: number; h: number } => ({ w: capsuleWidth, h: CAPSULE_H })

function clampExpandedSize(
  rawW?: number,
  rawH?: number,
  display?: Electron.Display
): { w: number; h: number } {
  const wa = (display || screen.getPrimaryDisplay()).workArea
  const maxW = Math.max(EXPANDED_MIN_W, Math.min(EXPANDED_MAX_W, wa.width - 24))
  const maxH = Math.max(EXPANDED_MIN_H, Math.min(EXPANDED_MAX_H, wa.height - 24))
  const w = Math.max(EXPANDED_MIN_W, Math.min(maxW, Math.round(Number(rawW) || EXPANDED_DEFAULT.w)))
  const h = Math.max(EXPANDED_MIN_H, Math.min(maxH, Math.round(Number(rawH) || EXPANDED_DEFAULT.h)))
  return { w, h }
}

function expandedSize(display?: Electron.Display): { w: number; h: number } {
  return clampExpandedSize(store.settings.cardWidth, store.settings.cardHeight, display)
}

const MARK_SCHEDULE: Record<WordMark, number> = {
  known: 7,
  familiar: 1,
  fuzzy: 1,
  unknown: 0
}

let win: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let quitDurationFlushed = false
const approvedImportPaths = new Set<string>()

function isSafeExternalUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  try {
    const u = new URL(raw.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:'
  } catch {
    return false
  }
}

function sameOriginUrl(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin
  } catch {
    return false
  }
}

const store = new VocapStore()
const aiStore = new VocapAiStore()
const aiClient = new VocapAiClient()
const ttsService = new VocapTtsService()
const localProvider = new LocalVocabProvider()
const localSync = new LocalSyncService()
const dictService = new GeneralDictService()
let assets: VocapAssets
let latestUpdateInfo: UpdateCheckInfo | null = null

function isLocalMode(): boolean {
  return store.settings.dataSource === 'local'
}
let cachedCatalog: RemoteWordBook[] = []
let bootstrapPromise: Promise<void> | null = null

let collapsed = true
let hideByBoss = false
let overlayOpen = false
let nativeDialogOpen = false
let walkmanActive = false
let walkmanPlaying = false
let isDragging = false
let lastMovedX: number | null = null
let lastMovedY: number | null = null
let dragSession: {
  cursorX: number
  cursorY: number
  winX: number
  winY: number
  width: number
  height: number
} | null = null
let registeredBossKey: string | null = null
let registeredAiLookupKey: string | null = null
let registeredWalkmanLaunchKey: string | null = null
let registeredWalkmanHotkeys: string[] = []
let animTimer: NodeJS.Timeout | null = null
let customAnchor: { left: number; right: number; bottom: number; align: 'left' | 'right' } | null =
  null

// Active studying duration tracking (only when expanded & visible)
let activeMs = 0
let activeSince = 0
let sessionNewMarks = 0
let sessionReviewMarks = 0
let lastTick = Date.now()

const OVERVIEW_CACHE_TTL_MS = 60_000
let overviewCache: { uid: string; data: OverviewData; at: number } | null = null

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function fmtDateTime(d: Date, compact = false): string {
  const date = `${d.getFullYear()}${compact ? '' : '-'}${pad2(d.getMonth() + 1)}${compact ? '' : '-'}${pad2(d.getDate())}`
  const time = `${pad2(d.getHours())}${compact ? '' : ':'}${pad2(d.getMinutes())}${compact ? '' : ':'}${pad2(d.getSeconds())}`
  return compact ? date + time : `${date} ${time}`
}

function ymdPlus(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`
}

function createClient(): LexisClient {
  const clientUid = store.session?.uid || ''
  const onOverwrite = (sec: { token: string; secret: string }): void => {
    if (store.session && clientUid && store.session.uid === clientUid) {
      store.session.token = sec.token
      store.session.secret = sec.secret
      store.saveSession()
    }
  }
  if (!store.session) {
    return new LexisClient({
      uid: '0',
      udid: store.deviceIdentity.udid,
      device: store.deviceIdentity.device
    })
  }
  return new LexisClient({
    token: store.session.token,
    secret: store.session.secret,
    uid: store.session.uid,
    umid: '',
    udid: store.session.udid || store.deviceIdentity.udid,
    device: store.session.device || store.deviceIdentity.device,
    onSecurityOverwrite: onOverwrite
  })
}

function defaultAnchorBounds(size: { w: number; h: number }): Electron.Rectangle {
  const display = screen.getPrimaryDisplay()
  const wa = display.workArea
  const b = display.bounds
  // On macOS (especially multi-monitor or auto-hide Dock), workArea may omit the Dock
  // at launch time when the Dock is currently on another screen. Reserve safe bottom
  // clearance so the floating capsule never starts buried behind the Dock.
  const bottomInset = Math.max(0, b.y + b.height - (wa.y + wa.height))
  const bottomMargin =
    process.platform === 'darwin' && bottomInset < 72 ? Math.max(MARGIN, 96 - bottomInset) : MARGIN
  return {
    x: Math.round(wa.x + wa.width - size.w - MARGIN),
    y: Math.round(wa.y + wa.height - size.h - bottomMargin),
    width: size.w,
    height: size.h
  }
}

function reclampWindowToWorkArea(): void {
  if (!win || win.isDestroyed() || isDragging || animTimer) return
  const size = collapsed ? collapsedSize() : expandedSize()
  if (!customAnchor) {
    applyWindowBounds(defaultAnchorBounds(size))
    return
  }
  const [curX, curY] = win.getPosition()
  const display = screen.getDisplayNearestPoint({
    x: curX + Math.round(size.w / 2),
    y: curY + Math.round(size.h / 2)
  })
  const wa = display.workArea
  const clampedX = Math.max(wa.x + 8, Math.min(curX, wa.x + wa.width - size.w - 8))
  const clampedY = Math.max(wa.y + 8, Math.min(curY, wa.y + wa.height - size.h - 8))
  if (clampedX !== curX || clampedY !== curY) {
    applyWindowBounds({ x: clampedX, y: clampedY, width: size.w, height: size.h })
    const centerX = clampedX + size.w / 2
    customAnchor = {
      left: clampedX,
      right: clampedX + size.w,
      bottom: clampedY + size.h,
      align: centerX < wa.x + wa.width / 2 ? 'left' : 'right'
    }
  }
}

function targetBounds(size: { w: number; h: number }): Electron.Rectangle {
  if (!customAnchor) {
    return defaultAnchorBounds(size)
  }
  const refX = customAnchor.align === 'left' ? customAnchor.left : customAnchor.right
  const display = screen.getDisplayNearestPoint({
    x: refX,
    y: customAnchor.bottom
  })
  const wa = display.workArea
  let x =
    customAnchor.align === 'left'
      ? Math.round(customAnchor.left)
      : Math.round(customAnchor.right - size.w)
  let y = Math.round(customAnchor.bottom - size.h)
  x = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - size.w - 8))
  y = Math.max(wa.y + 8, Math.min(y, wa.y + wa.height - size.h - 8))
  return { x, y, width: size.w, height: size.h }
}

function uniqueFilePath(dir: string, stem: string, ext: string): string {
  const first = path.join(dir, `${stem}${ext}`)
  if (!fs.existsSync(first)) return first
  for (let i = 2; i < 1000; i++) {
    const cand = path.join(dir, `${stem}-${i}${ext}`)
    if (!fs.existsSync(cand)) return cand
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`)
}

async function runSaveDialog(opts: SaveDialogOptions): Promise<Electron.SaveDialogReturnValue> {
  nativeDialogOpen = true
  try {
    // On macOS, our main window is a non-activating panel (`type: 'panel'`), so explicitly
    // activate the app before opening a standalone NSSavePanel; otherwise Finder opens behind
    // the frontmost app and blocks waiting for user input.
    if (process.platform === 'darwin') {
      app.focus({ steal: true })
      return await dialog.showSaveDialog(opts)
    }
    if (!win || win.isDestroyed()) {
      return await dialog.showSaveDialog(opts)
    }
    return await dialog.showSaveDialog(win, opts)
  } finally {
    nativeDialogOpen = false
    keepTopmost()
  }
}

async function runOpenDialog(
  opts: Electron.OpenDialogOptions
): Promise<Electron.OpenDialogReturnValue> {
  nativeDialogOpen = true
  try {
    if (process.platform === 'darwin') {
      app.focus({ steal: true })
      return await dialog.showOpenDialog(opts)
    }
    if (!win || win.isDestroyed()) {
      return await dialog.showOpenDialog(opts)
    }
    return await dialog.showOpenDialog(win, opts)
  } finally {
    nativeDialogOpen = false
    keepTopmost()
  }
}

function send(channel: string, data: unknown): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, data)
  }
}

function buildState(): AppState {
  if (isLocalMode()) {
    return {
      settings: store.settings,
      capabilities: LOCAL_CAPABILITIES,
      progress: localProvider.getProgress(),
      session: null,
      plan: localProvider.getPlan(),
      preferences: store.preferences,
      dashboard: localProvider.getDashboardSnapshot(),
      book: localProvider.getBookMeta(),
      words: localProvider.getWords(),
      chapters: localProvider.getChapters(),
      localBooks: localProvider.getLocalBooks(),
      cache: localProvider.getCacheStats(),
      collapsed,
      appVersion: app.getVersion()
    }
  }
  return {
    settings: store.settings,
    capabilities: CLOUD_CAPABILITIES,
    progress: store.progress,
    session: store.getPublicSession(),
    plan: store.plan,
    preferences: store.preferences,
    dashboard: store.dashboard,
    book: assets.getBookMeta(),
    words: assets.getWords(),
    chapters: assets.getChapters(),
    localBooks: [],
    cache: assets.getCacheStats(),
    collapsed,
    appVersion: app.getVersion()
  }
}

function setIgnoreMouse(ignore: boolean): void {
  if (win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(ignore, { forward: true })
  }
}

function updateCustomAnchor(x: number, y: number, width: number, height: number): void {
  const display = screen.getDisplayNearestPoint({
    x: x + Math.round(width / 2),
    y: y + Math.round(height / 2)
  })
  const wa = display.workArea
  const centerX = x + width / 2
  customAnchor = {
    left: x,
    right: x + width,
    bottom: y + height,
    align: centerX < wa.x + wa.width / 2 ? 'left' : 'right'
  }
}

function applyWindowBounds(rect: Electron.Rectangle): void {
  if (!win || win.isDestroyed()) return
  const target: Electron.Rectangle = {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  }
  lastMovedX = null
  lastMovedY = null
  // Keep resizable=false permanently: in Electron's NativeWindowViews::SetBounds,
  // !CanResize() updates min/max constraints directly to target.size() before calling
  // widget()->SetBounds, whereas toggling setResizable(false) re-reads DPI-rounded GetSize().
  win.setBounds(target, false)
  if (collapsed) {
    lastAppliedCapsuleWidth = target.width
  }
}

function applyCapsuleWidthBounds(): void {
  if (!win || win.isDestroyed() || !collapsed || isDragging) return
  const nextW = capsuleWidth
  const [curX, curY] = win.getPosition()
  const display = screen.getDisplayNearestPoint({
    x: curX + Math.round(nextW / 2),
    y: curY + Math.round(CAPSULE_H / 2)
  })
  const wa = display.workArea
  let nextX: number
  if (!customAnchor) {
    nextX = Math.round(wa.x + wa.width - nextW - MARGIN)
  } else if (customAnchor.align === 'left') {
    nextX = Math.round(customAnchor.left)
  } else {
    nextX = Math.round(customAnchor.right - nextW)
  }
  nextX = Math.max(wa.x + 8, Math.min(nextX, wa.x + wa.width - nextW - 8))
  applyWindowBounds({ x: nextX, y: curY, width: nextW, height: CAPSULE_H })
  if (customAnchor) {
    customAnchor = {
      ...customAnchor,
      left: nextX,
      right: nextX + nextW
    }
  }
}

function animateTo(expandedTarget: boolean): void {
  if (!win || win.isDestroyed()) return
  if (animTimer) {
    clearTimeout(animTimer)
    animTimer = null
  }
  const [fromX, fromY] = win.getPosition()
  const expSize = expandedSize()
  const fromSize = expandedTarget ? collapsedSize() : expSize
  const from = { x: fromX, y: fromY, width: fromSize.w, height: fromSize.h }
  const to = targetBounds(expandedTarget ? expSize : collapsedSize())
  lastMovedX = null
  lastMovedY = null
  const steps = 10
  let i = 0
  const tick = (): void => {
    if (!win || win.isDestroyed()) return
    i++
    const t = i / steps
    const ease = 1 - Math.pow(1 - t, 3)
    const stepRect = {
      x: Math.round(from.x + (to.x - from.x) * ease),
      y: Math.round(from.y + (to.y - from.y) * ease),
      width: Math.round(from.width + (to.width - from.width) * ease),
      height: Math.round(from.height + (to.height - from.height) * ease)
    }
    win.setBounds(stepRect, false)
    if (i < steps) {
      animTimer = setTimeout(tick, 12)
    } else {
      animTimer = null
      if (!expandedTarget) {
        lastAppliedCapsuleWidth = to.width
      }
      // Snap to the latest measured capsuleWidth reported during the collapse animation
      if (!expandedTarget && collapsed) {
        applyCapsuleWidthBounds()
      }
    }
  }
  tick()
}

function shouldHideCapsuleInMenuBar(): boolean {
  return (
    process.platform === 'darwin' &&
    Boolean(store.settings.macMenuBarMode && store.settings.macMenuBarMode !== 'off') &&
    store.settings.hideCapsuleInMenuBar === true
  )
}

function syncMenuBarWindowVisibility(): void {
  if (!win || win.isDestroyed() || hideByBoss) return
  if (collapsed && shouldHideCapsuleInMenuBar()) {
    if (win.isVisible()) win.hide()
  } else if (!win.isVisible()) {
    win.showInactive()
    keepTopmost()
  }
}

function setCollapsed(nextCollapsed: boolean): void {
  if (collapsed === nextCollapsed) return
  collapsed = nextCollapsed
  if (!nextCollapsed && win && !win.isDestroyed()) {
    if (!win.isVisible() && !hideByBoss) {
      win.show()
      keepTopmost()
    }
    animateTo(true)
    win.focus()
  } else {
    animateTo(false)
    if (shouldHideCapsuleInMenuBar() && win && !win.isDestroyed()) {
      setTimeout(() => {
        if (collapsed && shouldHideCapsuleInMenuBar() && win && !win.isDestroyed()) {
          win.hide()
        }
      }, 160)
    }
  }
  send('collapsed', nextCollapsed)
  updateTrayMenu()
}

function toggleVisible(force?: boolean): void {
  if (!win || win.isDestroyed()) return
  const show = typeof force === 'boolean' ? force : !win.isVisible()
  hideByBoss = !show
  if (show) {
    win.showInactive()
    keepTopmost()
  } else {
    win.hide()
  }
  updateTrayMenu()
}

function displayLooksFullscreen(): boolean {
  try {
    const d = screen.getPrimaryDisplay()
    return d.workArea.y <= d.bounds.y + 1 && d.workArea.height >= d.bounds.height - 1
  } catch {
    return false
  }
}

function registerBossShortcut(): void {
  if (registeredBossKey) {
    try {
      globalShortcut.unregister(registeredBossKey)
    } catch {
      // ignore
    }
    registeredBossKey = null
  }
  const key = store.settings.bossKey || DEFAULT_SETTINGS.bossKey
  try {
    if (globalShortcut.register(key, () => toggleVisible())) {
      registeredBossKey = key
    }
  } catch (err) {
    console.warn('[shortcut] failed registering bossKey:', key, err)
  }
}

async function openAiLookupFromClipboard(): Promise<void> {
  const raw = await Promise.resolve(clipboard.readText())
  const text = String(raw || '')
    .trim()
    .slice(0, 1200)
  showAndFocusApp(true)
  send('open-ai-lookup', text)
}

function registerAiLookupShortcut(): void {
  if (registeredAiLookupKey) {
    try {
      globalShortcut.unregister(registeredAiLookupKey)
    } catch {
      // ignore
    }
    registeredAiLookupKey = null
  }
  if (store.settings.ai?.enableLookupShortcut === false) return
  const key = store.settings.ai?.lookupShortcut || DEFAULT_AI_CONFIG.lookupShortcut
  try {
    if (globalShortcut.register(key, () => openAiLookupFromClipboard())) {
      registeredAiLookupKey = key
    }
  } catch (err) {
    console.warn('[shortcut] failed registering aiLookupShortcut:', key, err)
  }
}

function registerWalkmanLaunchShortcut(): void {
  if (registeredWalkmanLaunchKey) {
    try {
      globalShortcut.unregister(registeredWalkmanLaunchKey)
    } catch {
      // ignore
    }
    registeredWalkmanLaunchKey = null
  }
  if (store.settings.enableWalkmanShortcut === false) return
  const key = (
    store.settings.walkmanShortcut ||
    DEFAULT_SETTINGS.walkmanShortcut ||
    'CommandOrControl+Alt+W'
  ).trim()
  if (!key) return
  try {
    if (
      globalShortcut.register(key, () => {
        showAndFocusApp(true)
        send('walkman-cmd', 'open')
      })
    ) {
      registeredWalkmanLaunchKey = key
    }
  } catch (err) {
    console.warn('[shortcut] failed registering walkmanShortcut:', key, err)
  }
}

function registerWalkmanGlobalHotkeys(): void {
  for (const key of registeredWalkmanHotkeys) {
    try {
      globalShortcut.unregister(key)
    } catch {
      // ignore
    }
  }
  registeredWalkmanHotkeys = []
  if (!store.settings.walkmanGlobalHotkeys) return
  const bindings: Array<{ key: string; cmd: 'toggle' | 'next' | 'prev' }> = [
    { key: 'CommandOrControl+Alt+Space', cmd: 'toggle' },
    { key: 'CommandOrControl+Alt+Right', cmd: 'next' },
    { key: 'CommandOrControl+Alt+Left', cmd: 'prev' }
  ]
  for (const b of bindings) {
    try {
      if (globalShortcut.register(b.key, () => send('walkman-cmd', b.cmd))) {
        registeredWalkmanHotkeys.push(b.key)
      }
    } catch (err) {
      console.warn('[shortcut] failed registering walkman hotkey:', b.key, err)
    }
  }
}

function applySideEffects(syncLoginItem = false): void {
  if (!win || win.isDestroyed()) return
  win.setContentProtection(!!store.settings.contentProtection)
  if (
    (syncLoginItem || store.settings.autoStart) &&
    (process.platform === 'darwin' || process.platform === 'win32')
  ) {
    try {
      if (store.settings.autoStart) {
        app.setLoginItemSettings({ openAtLogin: true })
      } else {
        app.setLoginItemSettings({ openAtLogin: false })
      }
    } catch {
      // sandboxed or restricted environments may reject login item settings
    }
  }
  registerBossShortcut()
  registerAiLookupShortcut()
  registerWalkmanLaunchShortcut()
  registerWalkmanGlobalHotkeys()
  if (collapsed) {
    setIgnoreMouse(!!store.settings.passThrough)
  }
  if (
    process.platform === 'darwin' &&
    tray &&
    (!store.settings.macMenuBarMode || store.settings.macMenuBarMode === 'off')
  ) {
    tray.setTitle('')
  }
  syncMenuBarWindowVisibility()
  syncDockVisibility()
  updateTrayMenu()
}

function parseCompactLt(lt?: unknown): number | null {
  if (typeof lt === 'string' && /^\d{14}$/.test(lt)) {
    return new Date(
      Number(lt.slice(0, 4)),
      Number(lt.slice(4, 6)) - 1,
      Number(lt.slice(6, 8)),
      Number(lt.slice(8, 10)),
      Number(lt.slice(10, 12)),
      Number(lt.slice(12, 14))
    ).getTime()
  }
  return null
}

function parseServerTime(ut?: unknown, lt?: unknown): number {
  if (typeof ut === 'string') {
    const m = ut.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
    if (m) {
      return new Date(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6])
      ).getTime()
    }
  }
  const fromLt = parseCompactLt(lt)
  if (fromLt != null) return fromLt
  return Date.now()
}

function prefetchActiveQueue(limit = 16): void {
  const words = assets.getWords()
  if (!words.length) return
  const learned = store.progress.learned || {}
  const unlearned = words.filter((w) => !learned[String(w.id)]).slice(0, limit)
  const targets = unlearned.length ? unlearned : words.slice(0, limit)
  assets.enqueuePrefetch(targets.map((w) => w.id))
}

function isDownloadableBook(b: RemoteWordBook): boolean {
  return !!b.code && b.code !== 'V3_NEW_WORD' && b.url !== '*'
}

async function fetchCatalogWithOrder(): Promise<{
  books: RemoteWordBook[]
  studiedCodes: string[]
  customCodes: string[]
}> {
  try {
    const c = createClient()
    const r = await c.wordbooks(!!store.session)
    if (r.rc === 200 && r.books.length) {
      cachedCatalog = r.books
      return {
        books: r.books,
        studiedCodes: r.studiedCodes || [],
        customCodes: r.customCodes || []
      }
    }
  } catch {
    // ignore transient catalog fetch errors
  }
  return { books: cachedCatalog, studiedCodes: [], customCodes: [] }
}

async function fetchAllProcessDiff(): Promise<{
  diff: Array<Record<string, unknown>>
  syncTime?: string
  latestBookId: number
}> {
  if (!store.session) return { diff: [], latestBookId: 0 }
  await flushPendingProcess()
  try {
    const c = createClient()
    const r = await c.pullProcess('')
    if (r.rc !== 200 || !Array.isArray(r.body?.diff)) {
      return { diff: [], latestBookId: 0 }
    }
    let bestTime = 0
    let bestBookId = 0
    for (const d of r.body.diff) {
      const bi = Number(d.bi)
      if (!Number.isFinite(bi) || bi <= 0) continue
      const ts = parseServerTime(d.ut, d.lt)
      if (ts >= bestTime) {
        bestTime = ts
        bestBookId = bi
      }
    }
    return {
      diff: r.body.diff,
      syncTime: typeof r.body.sync_time === 'string' ? r.body.sync_time : undefined,
      latestBookId: bestBookId
    }
  } catch {
    return { diff: [], latestBookId: 0 }
  }
}

function applyLearnedDiff(
  diff: Array<Record<string, unknown>>,
  syncTime?: string,
  isFullPull = false
): number {
  const bookId = String(store.progress.bookId || '')
  const isNewWordBook = store.progress.bookCode === 'V3_NEW_WORD'
  const pendingMap = store.progress.pendingProcess || {}
  const seenKeys = new Set<string>()
  let applied = 0
  for (const d of diff) {
    const st = Number(d.st)
    const wi = d.wi
    const bi = d.bi
    if (st >= 3 && wi && (isNewWordBook || !bi || !bookId || String(bi) === bookId)) {
      const key = String(wi)
      seenKeys.add(key)
      const lt = typeof d.lt === 'string' && /^\d{14}$/.test(d.lt) ? d.lt : undefined
      const utMs = parseServerTime(d.ut, d.lt)
      const firstAt = (lt ? parseCompactLt(lt) : null) ?? utMs
      const rd = typeof d.rd === 'string' ? d.rd : undefined
      const prRaw = d.pr !== undefined && d.pr !== null && d.pr !== '' ? Number(d.pr) : NaN
      const pr = Number.isFinite(prRaw) ? Math.max(0, Math.floor(prRaw)) : undefined
      const duRaw = d.du !== undefined && d.du !== null && d.du !== '' ? Number(d.du) : NaN
      const du = Number.isFinite(duRaw) && duRaw > 0 ? Math.round(duRaw) : undefined
      const efRaw = d.ef !== undefined && d.ef !== null && d.ef !== '' ? Number(d.ef) : NaN
      const ef = Number.isFinite(efRaw) && efRaw > 0 ? efRaw : undefined
      const zu = typeof d.zu === 'string' && d.zu.trim() ? d.zu.trim() : undefined

      const prev = store.progress.learned[key]
      // Only defer to local optimistic values while this word is still queued in pendingProcess.
      // Otherwise, server pullProcess is the source of truth (prevents dropped uploads from
      // permanently diverging PC vs mobile review/learn queues).
      const hasPendingLocal = Boolean(pendingMap[key])
      const useServerFields = !hasPendingLocal || !prev
      // Keep `at` as first-learned timestamp so reviewing due words never inflates today's new-word count.
      const at = lt ? firstAt : prev && prev.at > 0 ? Math.min(prev.at, firstAt) : firstAt
      const reviewedAt =
        utMs > at || (pr ?? 0) > 0 ? Math.max(prev?.reviewedAt || 0, utMs) : prev?.reviewedAt
      const resolvedMark: LearnedRecord['mark'] =
        st === 9 ? 'known' : !prev || prev.mark === 'server' ? 'server' : prev.mark
      const merged: LearnedRecord = {
        ...(prev || {}),
        at,
        mark: resolvedMark,
        rd: useServerFields ? (rd ?? prev?.rd) : (prev?.rd ?? rd),
        st: useServerFields ? st : (prev?.st ?? st)
      }
      if (reviewedAt) merged.reviewedAt = reviewedAt
      if (lt || prev?.lt) merged.lt = lt ?? prev?.lt
      const nextPr = useServerFields ? (pr ?? prev?.pr) : (prev?.pr ?? pr)
      const nextDu = useServerFields ? (du ?? prev?.du) : (prev?.du ?? du)
      const nextEf = useServerFields ? (ef ?? prev?.ef) : (prev?.ef ?? ef)
      if (nextPr !== undefined) merged.pr = nextPr
      if (nextDu !== undefined) merged.du = nextDu
      if (nextEf !== undefined) merged.ef = nextEf
      if (zu || prev?.zu) merged.zu = zu ?? prev?.zu
      store.progress.learned[key] = merged
      applied += 1
    }
  }
  // On a full cloud pull (with cloudWriteSync enabled), prune phantom local entries in the active
  // book that were never persisted on the server and are not awaiting upload in pendingProcess.
  if (isFullPull && !isNewWordBook && store.settings.cloudWriteSync && diff.length > 0) {
    for (const key of Object.keys(store.progress.learned)) {
      if (seenKeys.has(key) || pendingMap[key]) continue
      const numId = Number(key)
      if (Number.isFinite(numId) && assets?.getWord(numId)) {
        delete store.progress.learned[key]
      }
    }
  }
  if (syncTime) {
    store.progress.lastSync = syncTime
  }
  store.saveProgress()
  return applied
}

function applyNewWordsDiff(
  diff: Array<Record<string, unknown>>,
  syncTime?: string,
  replaceAll = false
): number {
  const prevCloud = store.progress.cloudNewWords || {}
  const prevKeys = new Set(Object.keys(prevCloud))
  const latestByKey = new Map<
    string,
    { entry: CloudNewWordEntry; oc: number; ts: number; seq: number }
  >()

  if (!replaceAll) {
    for (const [key, entry] of Object.entries(prevCloud)) {
      latestByKey.set(key, {
        entry,
        oc: 1,
        ts: parseServerTime(entry.ut),
        seq: -1
      })
    }
  }

  let seq = 0
  for (const d of diff) {
    const wi = Number(d.wi)
    if (!Number.isFinite(wi) || wi <= 0) continue
    const key = String(wi)
    const wd = typeof d.wd === 'string' ? d.wd.trim() : ''
    const zu = typeof d.zu === 'string' ? d.zu.trim() : ''
    const ut = typeof d.ut === 'string' ? d.ut.trim() : ''
    const oc = Number(d.oc)
    const ts = ut ? parseServerTime(ut) : 0
    const cur = latestByKey.get(key)
    if (!cur || ts > cur.ts || (ts === cur.ts && seq >= cur.seq)) {
      latestByKey.set(key, {
        entry: {
          wi,
          wd: wd || cur?.entry.wd || '',
          zu: zu || cur?.entry.zu || '',
          ut: ut || cur?.entry.ut || ''
        },
        oc: Number.isFinite(oc) ? oc : 1,
        ts,
        seq
      })
    }
    seq += 1
  }

  const nextCloud: Record<string, CloudNewWordEntry> = {}
  const deletedKeys = new Set<string>()
  for (const [key, item] of latestByKey.entries()) {
    if (item.oc === 3) {
      deletedKeys.add(key)
    } else if (item.entry.wd) {
      nextCloud[key] = item.entry
    }
  }

  store.progress.cloudNewWords = nextCloud
  for (const key of Object.keys(nextCloud)) {
    store.progress.favs[key] = true
  }
  for (const key of deletedKeys) {
    delete store.progress.favs[key]
  }
  if (replaceAll) {
    for (const key of prevKeys) {
      if (!nextCloud[key]) {
        delete store.progress.favs[key]
      }
    }
  }
  if (syncTime) {
    store.progress.cloudNewWordsSyncTime = syncTime
  }
  store.saveProgress()
  return Object.keys(nextCloud).length
}

function reloadVirtualNewWordBook(): void {
  assets.loadVirtualWordbook(
    {
      bookId: store.progress.bookId || 0,
      code: 'V3_NEW_WORD',
      name: store.progress.bookName || '生词本'
    },
    Object.values(store.progress.cloudNewWords || {})
  )
}

async function ensureNewWordZpks(): Promise<void> {
  const map = store.progress.cloudNewWords || {}
  const missing = Object.values(map).filter((e) => !e.zu && e.wd)
  if (!missing.length) return
  try {
    const c = createClient()
    let updated = false
    for (let i = 0; i < missing.length; i += 8) {
      const batch = missing.slice(i, i + 8)
      const r = await c.zpksByWords(batch.map((e) => e.wd.toLowerCase()))
      if (r.rc !== 200 || !r.zpks.length) continue
      const byWord = new Map<string, string>()
      for (const z of r.zpks) {
        if (z.word && z.zpk) byWord.set(z.word.toLowerCase(), z.zpk)
      }
      for (const item of batch) {
        const zpk = byWord.get(item.wd.toLowerCase())
        if (zpk && map[String(item.wi)]) {
          map[String(item.wi)].zu = zpk
          updated = true
        }
      }
    }
    if (updated) {
      store.saveProgress()
    }
  } catch {
    // non-fatal
  }
}

async function pullNewWords(full = true): Promise<{ ok: boolean; count: number }> {
  if (!store.session) {
    return { ok: false, count: Object.keys(store.progress.cloudNewWords || {}).length }
  }
  try {
    const c = createClient()
    const r = await c.pullNewWords(
      store.progress.bookCode || '',
      full ? '1999-01-01 01:01:01' : store.progress.cloudNewWordsSyncTime
    )
    if (r.rc !== 200 || !r.body || !Array.isArray(r.body.diff)) {
      return { ok: false, count: Object.keys(store.progress.cloudNewWords || {}).length }
    }
    const count = applyNewWordsDiff(
      r.body.diff,
      typeof r.body.sync_time === 'string' ? r.body.sync_time : undefined,
      full
    )
    if (store.progress.bookCode === 'V3_NEW_WORD') {
      await ensureNewWordZpks()
      reloadVirtualNewWordBook()
      prefetchActiveQueue(16)
    }
    return { ok: true, count }
  } catch {
    return { ok: false, count: Object.keys(store.progress.cloudNewWords || {}).length }
  }
}

async function switchToWordbook(
  meta: { id: number; code: string; name: string; version?: number },
  syncCloud = true,
  preloadedProcess?: { diff: Array<Record<string, unknown>>; syncTime?: string }
): Promise<{ ok: boolean; error?: string; state?: AppState }> {
  if (!meta.code) {
    return { ok: false, error: '无效的词书代码' }
  }

  if (meta.code === 'V3_NEW_WORD') {
    if (!store.session) {
      return { ok: false, error: '请先登录云端账号后再切换生词本' }
    }
    store.progress.bookId = meta.id || 0
    store.progress.bookCode = 'V3_NEW_WORD'
    store.progress.bookName = meta.name || '生词本'
    store.progress.bookVersion = 1
    store.saveProgress()

    await pullNewWords(true)
    await ensureNewWordZpks()
    reloadVirtualNewWordBook()

    if (preloadedProcess && preloadedProcess.diff.length > 0) {
      applyLearnedDiff(preloadedProcess.diff, preloadedProcess.syncTime)
    } else {
      await pullLearned()
    }

    prefetchActiveQueue(16)
    const st = buildState()
    send('init', st)
    return { ok: true, state: st }
  }

  const r = await assets.ensureBook({
    bookId: meta.id,
    code: meta.code,
    name: meta.name,
    version: meta.version
  })
  if (!r.ok) {
    return { ok: false, error: r.error || '加载词书失败' }
  }
  store.progress.bookId = meta.id
  store.progress.bookCode = meta.code
  store.progress.bookName = meta.name
  store.progress.bookVersion = meta.version || 1
  store.saveProgress()

  if (store.session) {
    if (syncCloud && store.settings.cloudWriteSync) {
      try {
        const c = createClient()
        await c.addUserWordbook(meta.code, meta.version || 1)
      } catch {
        // non-fatal
      }
    }
    if (preloadedProcess && preloadedProcess.diff.length > 0) {
      applyLearnedDiff(preloadedProcess.diff, preloadedProcess.syncTime, true)
      await pullPlan(true)
    } else {
      await pullPlan(false)
    }
  }

  prefetchActiveQueue(16)
  const st = buildState()
  send('init', st)
  return { ok: true, state: st }
}

async function syncAccountActiveBook(forceRedetect = false): Promise<void> {
  if (!store.session) return
  if (bootstrapPromise) return bootstrapPromise
  bootstrapPromise = (async () => {
    try {
      const [{ books, studiedCodes, customCodes }, proc] = await Promise.all([
        fetchCatalogWithOrder(),
        fetchAllProcessDiff(),
        pullNewWords(true)
      ])

      if (!forceRedetect && store.progress.bookCode === 'V3_NEW_WORD') {
        const nwBook = books.find((b) => b.code === 'V3_NEW_WORD')
        await switchToWordbook(
          {
            id: nwBook?.id ?? store.progress.bookId ?? 0,
            code: 'V3_NEW_WORD',
            name: nwBook?.name || store.progress.bookName || '生词本',
            version: 1
          },
          false,
          proc
        )
        return
      }

      const downloadable = books.filter(isDownloadableBook)
      if (!downloadable.length) return

      const byCode = new Map<string, RemoteWordBook>()
      for (const b of downloadable) byCode.set(b.code, b)

      const firstFromCodes = (codes: string[]): RemoteWordBook | undefined => {
        for (const code of codes) {
          const hit = byCode.get(code)
          if (hit) return hit
        }
        return undefined
      }

      const localId = !forceRedetect ? store.progress.bookId : 0
      const localCode = !forceRedetect ? store.progress.bookCode : ''

      const picked =
        (localId ? downloadable.find((b) => b.id === localId) : undefined) ||
        (localCode ? byCode.get(localCode) : undefined) ||
        (proc.latestBookId ? downloadable.find((b) => b.id === proc.latestBookId) : undefined) ||
        firstFromCodes(studiedCodes) ||
        firstFromCodes(customCodes)

      if (!picked) return

      const alreadySame =
        assets.hasLoadedBook() &&
        assets.getBookMeta().book === picked.code &&
        assets.getBookMeta().bookId === picked.id
      if (alreadySame) {
        if (proc.diff.length > 0) {
          applyLearnedDiff(proc.diff, proc.syncTime, true)
          await pullPlan(true)
        } else {
          await pullPlan(false)
        }
        prefetchActiveQueue(16)
        send('init', buildState())
        return
      }

      await switchToWordbook(
        {
          id: picked.id,
          code: picked.code,
          name: picked.name,
          version: picked.version || 1
        },
        false,
        proc
      )
    } finally {
      bootstrapPromise = null
    }
  })()
  return bootstrapPromise
}

// ---------------- Sync operations ----------------
async function pullLearned(): Promise<{ ok: boolean; count?: number }> {
  if (!store.session || !store.progress.bookCode) return { ok: false }
  await flushPendingProcess()
  try {
    const c = createClient()
    const r = await c.pullProcess(store.progress.bookCode)
    if (r.rc !== 200 || !r.body || !Array.isArray(r.body.diff)) {
      return { ok: false }
    }
    applyLearnedDiff(
      r.body.diff,
      typeof r.body.sync_time === 'string' ? r.body.sync_time : undefined,
      true
    )
    return { ok: true, count: r.body.diff.length }
  } catch {
    return { ok: false }
  }
}

async function pullDashboard(): Promise<{
  ok: boolean
  data?: DashboardData | null
  error?: string
}> {
  if (!store.session) return { ok: false, data: store.dashboard, error: '未登录' }
  try {
    const c = createClient()
    const r = await c.dashboard()
    if (r.rc !== 200 || !r.data) {
      return {
        ok: false,
        data: store.dashboard,
        error: r.err?.user_msg || `rc ${r.rc}`
      }
    }
    store.dashboard = r.data
    store.saveDashboard()
    return { ok: true, data: r.data }
  } catch (err) {
    return { ok: false, data: store.dashboard, error: String(err) }
  }
}

async function pullOverview(force = false): Promise<{
  ok: boolean
  data?: OverviewData | null
  error?: string
}> {
  const uid = store.session?.uid
  if (!uid) {
    return { ok: false, data: null, error: '未登录' }
  }
  if (
    !force &&
    overviewCache &&
    overviewCache.uid === uid &&
    Date.now() - overviewCache.at < OVERVIEW_CACHE_TTL_MS
  ) {
    return { ok: true, data: overviewCache.data }
  }
  try {
    const c = createClient()
    const r = await c.overview()
    if (!r.ok || !r.data) {
      return {
        ok: false,
        data: overviewCache?.uid === uid ? overviewCache.data : null,
        error: r.error || '获取概览失败'
      }
    }
    overviewCache = { uid, data: r.data, at: Date.now() }
    return { ok: true, data: r.data }
  } catch (err) {
    return {
      ok: false,
      data: overviewCache?.uid === uid ? overviewCache.data : null,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

interface OverviewExportResult {
  ok: boolean
  canceled?: boolean
  path?: string
  error?: string
}

async function pullPlan(
  skipLearned = false
): Promise<{ ok: boolean; plan?: AppState['plan']; error?: string }> {
  if (!store.session) return { ok: false, error: '未登录' }
  const targetBookId = store.progress.bookId || store.plan?.mainbook_id || 0
  if (!targetBookId) return { ok: false, error: '尚未选择词书' }
  try {
    const c = createClient()
    const r = await c.studyPlan(targetBookId)
    if (r.rc !== 200 || !r.plan) {
      return { ok: false, error: r.err?.user_msg || `rc ${r.rc}` }
    }
    store.plan = r.plan
    store.savePlan()
    if (!skipLearned) {
      await pullLearned()
    }
    return { ok: true, plan: r.plan }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}

async function pushNewWordChange(
  wordId: number,
  word: string,
  add: boolean,
  zuOverride?: string
): Promise<boolean> {
  if (!store.session || !store.settings.cloudWriteSync) return false
  try {
    const c = createClient()
    const ut = fmtDateTime(new Date(), false)
    const zu =
      zuOverride ||
      assets?.getWord(wordId)?.zpk ||
      store.progress.cloudNewWords?.[String(wordId)]?.zu ||
      `0_${wordId}_139_${Math.floor(Date.now() / 1000)}`
    const rec: Array<Record<string, unknown>> = [
      add
        ? {
            wd: word,
            wi: wordId,
            zu,
            oc: '1',
            ut
          }
        : {
            wd: word,
            wi: wordId,
            zu,
            oc: '3',
            se: '*',
            ut
          }
    ]
    const r = await c.uploadNewWords(
      rec,
      store.progress.bookCode || '',
      store.progress.cloudNewWordsSyncTime
    )
    if (r.rc === 200) {
      if (typeof r.body?.sync_time === 'string') {
        store.progress.cloudNewWordsSyncTime = r.body.sync_time
        store.saveProgress()
      }
      return true
    }
    return false
  } catch {
    return false
  }
}

function buildCloudProcessUpdate(
  wordId: number,
  word: string,
  mark: WordMark,
  prev?: LearnedRecord
): {
  record: LearnedRecord
  payload: Record<string, unknown>
  days: number
  intervalLabel: string
  isReview: boolean
} {
  const now = new Date()
  const nowMs = now.getTime()
  const isReview = (prev?.at || 0) > 0
  const ut = fmtDateTime(now, false)
  const lt = isReview ? prev?.lt || fmtDateTime(new Date(prev!.at), true) : fmtDateTime(now, true)
  const zu = prev?.zu || assets?.getWord(wordId)?.zpk || `0_${wordId}_1_${Math.floor(nowMs / 1000)}`

  if (mark === 'known') {
    const record: LearnedRecord = {
      ...(prev || {}),
      at: isReview ? prev!.at : nowMs,
      mark: 'known',
      rd: '20990101',
      st: 9,
      lt,
      pr: 0,
      du: 0,
      ef: 0,
      zu,
      ...(isReview ? { reviewedAt: nowMs } : {})
    }
    const payload: Record<string, unknown> = {
      ut,
      wd: word,
      st: 9,
      rd: '20990101',
      pr: 0,
      du: 0,
      ef: '0.00',
      cf: 0,
      wi: wordId,
      zu,
      lt,
      tp: 10701,
      dh: '',
      rh: '',
      ah: '',
      ft: 0,
      bt: 0,
      bi: store.progress.bookId || store.plan?.mainbook_id || 0
    }
    return { record, payload, days: 0, intervalLabel: '标熟', isReview }
  }

  const prevPr = prev?.pr ?? 0
  const prevDu = prev?.du && prev.du > 0 ? prev.du : 1
  const prevEf = prev?.ef && prev.ef >= 1.3 ? prev.ef : 2.5

  let days: number
  let nextPr: number
  let nextEf: number
  let tp: number
  let dh: string
  let rh: string
  let ah: string

  if (isReview) {
    nextPr = prevPr + 1
    nextEf = Math.min(2.8, Math.round((prevEf + 0.15) * 100) / 100)
    days =
      prevPr === 0
        ? Math.max(4, Math.round(prevDu * nextEf))
        : Math.min(180, Math.max(prevDu + 1, Math.round(prevDu * nextEf)))
    tp = 10002
    dh = '0,20+1'
    rh = '0A'
    ah = '0,0'
  } else {
    days = MARK_SCHEDULE[mark] ?? 1
    nextPr = 0
    nextEf = 2.5
    tp = 10001
    dh = '0'
    rh = '4'
    ah = '4'
  }

  const rd = ymdPlus(days)
  const record: LearnedRecord = {
    ...(prev || {}),
    at: isReview ? prev!.at : nowMs,
    mark,
    rd,
    st: 3,
    lt,
    pr: nextPr,
    du: days,
    ef: nextEf,
    zu,
    ...(isReview ? { reviewedAt: nowMs } : {})
  }
  const payload: Record<string, unknown> = {
    ut,
    wd: word,
    st: 3,
    rd,
    pr: nextPr,
    du: days,
    ef: nextEf.toFixed(2),
    cf: 1,
    wi: wordId,
    zu,
    lt,
    tp,
    dh,
    rh,
    ah,
    ft: 1,
    bt: 0,
    bi: store.progress.bookId || store.plan?.mainbook_id || 0
  }
  return { record, payload, days, intervalLabel: `${days}天`, isReview }
}

let processFlushPromise: Promise<void> | null = null
let processFlushTimer: NodeJS.Timeout | null = null
let processRetryDelayMs = 3000

function clearProcessFlushTimer(): void {
  if (processFlushTimer) {
    clearTimeout(processFlushTimer)
    processFlushTimer = null
  }
}

function scheduleProcessFlush(delayMs = 450): void {
  clearProcessFlushTimer()
  processFlushTimer = setTimeout(() => {
    processFlushTimer = null
    void flushPendingProcess()
  }, delayMs)
}

function enqueueProcessUpload(wordId: number, payload: Record<string, unknown>): void {
  if (!store.session || !store.settings.cloudWriteSync || !store.progress.bookCode) return
  if (!store.progress.pendingProcess) {
    store.progress.pendingProcess = {}
  }
  store.progress.pendingProcess[String(wordId)] = payload
  scheduleProcessFlush(450)
}

// Serialized, durable batch uploader: prevents concurrent 30134 ("数据同步中") collisions
// when marking words rapidly (e.g. 650ms auto-advance in Quiz mode) and retries failed batches.
async function flushPendingProcess(): Promise<void> {
  if (processFlushPromise) return processFlushPromise
  if (!store.session || !store.settings.cloudWriteSync || !store.progress.bookCode) return

  const task = (async (): Promise<void> => {
    clearProcessFlushTimer()
    const startUid = store.session?.uid
    while (store.session && store.session.uid === startUid && store.settings.cloudWriteSync) {
      const pending = store.progress.pendingProcess
      if (!pending) break
      const keys = Object.keys(pending)
      if (!keys.length) break

      const batchKeys = keys.slice(0, 20)
      const batchPayloads: Array<Record<string, unknown>> = []
      const sentUtByKey = new Map<string, unknown>()
      for (const k of batchKeys) {
        const rec = pending[k]
        if (!rec) continue
        batchPayloads.push(rec)
        sentUtByKey.set(k, rec.ut)
      }
      if (!batchPayloads.length) break

      try {
        const c = createClient()
        const r = await c.uploadProcess(
          batchPayloads,
          store.progress.bookCode,
          store.progress.lastSync
        )
        if (r.rc === 200) {
          if (store.session?.uid !== startUid) break
          const curPending = store.progress.pendingProcess || {}
          for (const [k, sentUt] of sentUtByKey.entries()) {
            if (curPending[k] && curPending[k].ut === sentUt) {
              delete curPending[k]
            }
          }
          if (typeof r.body?.sync_time === 'string') {
            store.progress.lastSync = r.body.sync_time
          }
          store.saveProgress()
          processRetryDelayMs = 3000
          continue
        }
        // Server returned non-200 (e.g. persistent 30134): keep queued and retry with backoff
        const wait = processRetryDelayMs
        processRetryDelayMs = Math.min(30_000, processRetryDelayMs * 2)
        scheduleProcessFlush(wait)
        break
      } catch {
        const wait = processRetryDelayMs
        processRetryDelayMs = Math.min(30_000, processRetryDelayMs * 2)
        scheduleProcessFlush(wait)
        break
      }
    }
  })()

  processFlushPromise = task
  try {
    await task
  } finally {
    if (processFlushPromise === task) {
      processFlushPromise = null
    }
  }
}

async function pushDuration(
  ms: number,
  startedAt: number
): Promise<{ rc?: number; ok: boolean; skipped?: boolean }> {
  if (!store.session || !store.settings.cloudWriteSync) return { ok: true, skipped: true }
  if (!ms || ms < 5000) return { ok: true, skipped: true }
  const c = createClient()
  const dur = Math.min(ms, 3 * 3600 * 1000)
  const totalMarks = sessionNewMarks + sessionReviewMarks
  const rdu =
    totalMarks > 0 && sessionReviewMarks > 0
      ? Math.round((dur * sessionReviewMarks) / totalMarks)
      : 0
  const ldu = Math.max(0, dur - rdu)
  const s = new Date(startedAt)
  const e = new Date(startedAt + dur)
  const bt = fmtDateTime(s, true)
  const et = fmtDateTime(e, true)
  const rec = {
    ui: Number(store.session.uid),
    bt,
    et,
    ld: et.slice(0, 8),
    adu: dur,
    ldu,
    rdu,
    idu: 0,
    epdu: 0,
    fcdu: 0,
    spdu: 0,
    ssndu: 0,
    ssfdu: 0,
    lsdu: 0,
    rsdu: 0
  }
  const r = await c.uploadDuration(rec)
  return { ok: r.rc === 200, rc: r.rc }
}

async function doSignIn(): Promise<SignInResult> {
  if (!store.session) {
    return { ok: false, message: '请先登录账号后再签到' }
  }
  try {
    const c = createClient()
    const r = await c.signIn()
    if (r.rc !== 200) {
      return {
        ok: false,
        rc: r.rc,
        message: r.err?.user_msg || `签到失败 (rc ${r.rc})`
      }
    }
    const body = r.body as {
      reward?: {
        available?: number
        reward_data?: {
          coin?: number
          total?: number
          continuous_days?: number
          user_message?: string
        }
      }
      dashboard_calendar?: CalendarDay[]
      dashboard_sign_in?: {
        total_days?: number
        continuous_days?: number
      }
    }
    const rd = body.reward?.reward_data
    const signInSummary = body.dashboard_sign_in
    const calendar = body.dashboard_calendar
    if (store.dashboard && signInSummary) {
      store.dashboard.sign_in = {
        total_days: signInSummary.total_days ?? store.dashboard.sign_in.total_days,
        continuous_days: signInSummary.continuous_days ?? store.dashboard.sign_in.continuous_days
      }
      if (Array.isArray(calendar)) {
        store.dashboard.calendar = calendar
      }
      store.dashboard.fetchedAt = Date.now()
      store.saveDashboard()
    }
    const msg = rd?.user_message || (body.reward?.available === 0 ? '今日已签到' : '签到成功')
    return {
      ok: true,
      rc: 200,
      alreadySigned: body.reward?.available === 0 || msg.includes('已签到'),
      coin: rd?.coin ?? 0,
      totalCoins: rd?.total ?? 0,
      continuousDays: signInSummary?.continuous_days ?? rd?.continuous_days ?? 0,
      totalDays: signInSummary?.total_days ?? 0,
      message: msg,
      calendar
    }
  } catch (err) {
    return { ok: false, message: String(err) }
  }
}

// ---------------- Window, Dock, Menu & Tray ----------------
function quitAppCleanly(): void {
  isQuitting = true
  app.quit()
}

function resetWindowPosition(): void {
  customAnchor = null
  store.settings.cardWidth = EXPANDED_DEFAULT.w
  store.settings.cardHeight = EXPANDED_DEFAULT.h
  store.saveSettings()
  if (win && !win.isDestroyed()) {
    applyWindowBounds(defaultAnchorBounds(collapsed ? collapsedSize() : EXPANDED_DEFAULT))
  }
}

function showAndFocusApp(expand = false): void {
  if (!win || win.isDestroyed()) return
  hideByBoss = false
  setIgnoreMouse(false)
  if (!win.isVisible()) {
    win.show()
  }
  keepTopmost()
  if (expand && collapsed) {
    setCollapsed(false)
  } else {
    win.focus()
  }
  updateTrayMenu()
}

function openSettingsView(): void {
  showAndFocusApp(true)
  send('open-settings', undefined)
}

function loadAppIcon(): Electron.NativeImage {
  const candidates = [
    app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.png')
      : path.join(app.getAppPath(), 'resources', 'icon.png'),
    path.join(app.getAppPath(), 'resources', 'icon.png')
  ]
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return nativeImage.createFromPath(p)
    }
  }
  return nativeImage.createEmpty()
}

function keepTopmost(): void {
  if (!win || win.isDestroyed()) return
  if (process.platform === 'darwin') {
    // Layer 4 (floating + 1): sits above normal & fullscreen apps (0) and level-3 palettes,
    // while staying below Dock (20), Spotlight (23), Menubar (24), menus (101), and screenshot overlays (1000+).
    win.setAlwaysOnTop(true, 'floating', 1)
    if (win.setVisibleOnAllWorkspaces) {
      win.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    }
  } else if (process.platform === 'win32') {
    win.setAlwaysOnTop(true, 'floating')
  } else {
    win.setAlwaysOnTop(true, 'floating')
  }
}

function createWindow(): void {
  const bounds = targetBounds(collapsed ? collapsedSize() : expandedSize())
  const appIcon = loadAppIcon()
  win = new BrowserWindow({
    ...bounds,
    ...(appIcon.isEmpty() ? {} : { icon: appIcon }),
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    ...(process.platform === 'win32' ? { thickFrame: false } : {}),
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    roundedCorners: false,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: process.platform !== 'darwin',
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  })

  win.setHasShadow(false)
  if (process.platform === 'win32') {
    win.setMinimumSize(bounds.width, bounds.height)
    win.setMaximumSize(bounds.width, bounds.height)
  }
  win.on('will-resize', (ev) => {
    ev.preventDefault()
  })
  keepTopmost()
  win.showInactive()

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const mod = process.platform === 'darwin' ? input.meta : input.control
    if (!mod || input.alt) return
    const key = input.key.toLowerCase()
    if (!input.shift && key === 'q') {
      event.preventDefault()
      quitAppCleanly()
    } else if (!input.shift && key === ',') {
      event.preventDefault()
      openSettingsView()
    } else if (process.platform === 'darwin' && win && !win.isDestroyed()) {
      // Non-activating macOS panel does not take over the top menu bar, so dispatch standard edit shortcuts directly
      if (!input.shift && key === 'c') {
        event.preventDefault()
        win.webContents.copy()
      } else if (!input.shift && key === 'v') {
        event.preventDefault()
        win.webContents.paste()
      } else if (!input.shift && key === 'x') {
        event.preventDefault()
        win.webContents.cut()
      } else if (!input.shift && key === 'a') {
        event.preventDefault()
        win.webContents.selectAll()
      } else if (!input.shift && key === 'z') {
        event.preventDefault()
        win.webContents.undo()
      } else if (input.shift && key === 'z') {
        event.preventDefault()
        win.webContents.redo()
      }
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  win.on('closed', () => {
    win = null
  })

  win.on('blur', () => {
    if (
      !collapsed &&
      !overlayOpen &&
      !nativeDialogOpen &&
      !isDragging &&
      !isHeadlessSnap &&
      !store.settings.hoverExpand &&
      !store.settings.passThrough
    ) {
      setCollapsed(true)
    }
  })

  win.webContents.on('did-finish-load', () => {
    send('init', buildState())
    send('collapsed', collapsed)
    if (!isLocalMode()) {
      if (store.session) {
        Promise.allSettled([
          assets.hasLoadedBook() ? pullPlan() : syncAccountActiveBook(true),
          pullDashboard()
        ]).then(() => {
          if (assets.hasLoadedBook()) {
            prefetchActiveQueue(16)
          }
          send('init', buildState())
        })
      } else if (assets.hasLoadedBook()) {
        prefetchActiveQueue(16)
      }
    }
    if (store.settings.passThrough) {
      setIgnoreMouse(true)
    }

    // Headless verification hooks (dev-only; disabled in packaged builds)
    if (!app.isPackaged && process.env.EXPAND === '1') {
      setTimeout(() => {
        if (!win || win.isDestroyed()) return
        setIgnoreMouse(false)
        setCollapsed(false)
        console.log('[dbg] expanded bounds', JSON.stringify(win.getBounds()))
      }, 700)
    }

    if (isHeadlessSnap) {
      setTimeout(
        async () => {
          try {
            if (!win || win.isDestroyed()) return
            if (process.env.SNAP_JS) {
              const out = await win.webContents.executeJavaScript(process.env.SNAP_JS)
              console.log('[snapjs]', JSON.stringify(out))
              const waitMs = Number(process.env.SNAP_WAIT || 0)
              if (waitMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, waitMs))
              }
            }
            const img = await win.webContents.capturePage()
            fs.writeFileSync(process.env.SNAP as string, img.toPNG())
            console.log('[snap] saved', process.env.SNAP)
          } catch (err) {
            console.error('[snap err]', String(err).slice(0, 200))
          }
          if (process.env.SNAP_EXIT === '1') {
            app.exit(0)
          }
        },
        Number(process.env.SNAP_DELAY || 2500)
      )
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })
}

function createTrayIcon(): Electron.NativeImage {
  const isMac = process.platform === 'darwin'
  const fileName = isMac ? 'trayTemplate.png' : 'icon.png'
  const candidates = [
    app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'resources', fileName)
      : path.join(app.getAppPath(), 'resources', fileName),
    path.join(app.getAppPath(), 'resources', fileName)
  ]
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      let img = nativeImage.createFromPath(p)
      if (isMac) {
        img.setTemplateImage(true)
      } else {
        img = img.resize({ width: 20, height: 20 })
      }
      return img
    }
  }
  return nativeImage.createEmpty()
}

function applyNativeSkin(): void {
  nativeTheme.themeSource = isLightSkin(store.settings.skin) ? 'light' : 'system'
}

function buildQuickMenuTemplate(includeQuit: boolean): Electron.MenuItemConstructorOptions[] {
  const isMac = process.platform === 'darwin'
  const items: Electron.MenuItemConstructorOptions[] = [
    {
      label: win && win.isVisible() ? '隐藏浮窗' : '显示浮窗',
      accelerator: isMac ? 'Command+Shift+B' : 'Control+Shift+B',
      click: () => toggleVisible()
    },
    {
      label: collapsed ? (walkmanActive ? '展开随身听' : '展开学习卡') : '收起为胶囊',
      click: () => {
        if (collapsed) {
          showAndFocusApp(true)
        } else {
          setCollapsed(true)
        }
      }
    },
    ...(walkmanActive
      ? [
          {
            label: walkmanPlaying ? '随身听：暂停' : '随身听：继续播放',
            click: () => send('walkman-cmd', 'toggle')
          },
          {
            label: '随身听：上一词',
            click: () => send('walkman-cmd', 'prev')
          },
          {
            label: '随身听：下一词',
            click: () => send('walkman-cmd', 'next')
          }
        ]
      : []),
    {
      label: store.settings.ai?.enabled ? '剪贴板查词 / AI 精讲' : '剪贴板快速查词',
      accelerator: isMac ? 'Command+Shift+E' : 'Control+Shift+E',
      click: () => openAiLookupFromClipboard()
    },
    {
      label: '偏好与设置…',
      accelerator: isMac ? 'Command+,' : 'Control+,',
      click: () => openSettingsView()
    },
    {
      label: '界面皮肤',
      submenu: SKINS.map(({ id, label }) => ({
        label,
        type: 'radio' as const,
        checked: store.settings.skin === id,
        click: () => send('select-skin', id)
      }))
    },
    {
      label: '胶囊显示内容',
      submenu: [
        {
          label: '显示音标',
          type: 'checkbox' as const,
          checked: store.settings.capsuleShowPhonetic !== false,
          click: () => {
            const next = store.settings.capsuleShowPhonetic === false
            const showMeaning = store.settings.capsuleShowMeaning !== false
            send('patch-settings', {
              capsuleShowPhonetic: next,
              capsuleWordOnly: !next && !showMeaning
            })
          }
        },
        {
          label: '显示中文释义',
          type: 'checkbox' as const,
          checked: store.settings.capsuleShowMeaning !== false,
          click: () => {
            const next = store.settings.capsuleShowMeaning === false
            const showPhonetic = store.settings.capsuleShowPhonetic !== false
            send('patch-settings', {
              capsuleShowMeaning: next,
              capsuleWordOnly: !showPhonetic && !next
            })
          }
        },
        {
          label: '显示词书进度',
          type: 'checkbox' as const,
          checked: store.settings.capsuleShowProgress !== false,
          click: () => {
            send('patch-settings', {
              capsuleShowProgress: store.settings.capsuleShowProgress === false
            })
          }
        }
      ]
    },
    {
      label: '胶囊文字配色',
      submenu: (
        [
          { id: 'auto', label: '自动（浅色低透明切亮白）' },
          { id: 'light', label: '亮白字（适配深底）' },
          { id: 'dark', label: '深黑字（适配白底）' }
        ] as const
      ).map(({ id, label }) => ({
        label,
        type: 'radio' as const,
        checked: (store.settings.capsuleTextColor ?? 'auto') === id,
        click: () => send('patch-settings', { capsuleTextColor: id })
      }))
    },
    ...(isMac
      ? [
          {
            label: '顶部菜单栏显示单词',
            submenu: [
              ...(
                [
                  { id: 'off', label: '关闭' },
                  { id: 'word', label: '仅英文单词' },
                  { id: 'word-meaning', label: '单词 + 中文释义' }
                ] as const
              ).map(({ id, label }) => ({
                label,
                type: 'radio' as const,
                checked: (store.settings.macMenuBarMode ?? 'off') === id,
                click: () => send('patch-settings', { macMenuBarMode: id })
              })),
              { type: 'separator' as const },
              {
                label: '菜单栏模式下隐藏桌面胶囊',
                type: 'checkbox' as const,
                enabled: (store.settings.macMenuBarMode ?? 'off') !== 'off',
                checked: store.settings.hideCapsuleInMenuBar === true,
                click: () =>
                  send('patch-settings', {
                    hideCapsuleInMenuBar: !store.settings.hideCapsuleInMenuBar
                  })
              }
            ]
          }
        ]
      : []),
    {
      label: '重置到右下角',
      accelerator: isMac ? 'Command+Shift+L' : 'Control+Shift+L',
      click: () => resetWindowPosition()
    },
    { type: 'separator' },
    {
      label: `悬停自动展开：${store.settings.hoverExpand ? '开' : '关'}`,
      click: () => {
        store.settings.hoverExpand = !store.settings.hoverExpand
        store.saveSettings()
        updateTrayMenu()
        send('init', buildState())
      }
    },
    {
      label: `鼠标穿透：${store.settings.passThrough ? '开' : '关'}`,
      click: () => {
        store.settings.passThrough = !store.settings.passThrough
        if (store.settings.passThrough) store.settings.hoverExpand = true
        store.saveSettings()
        applySideEffects()
        send('init', buildState())
      }
    },
    {
      label: `防截屏：${store.settings.contentProtection ? '开' : '关'}`,
      click: () => {
        store.settings.contentProtection = !store.settings.contentProtection
        store.saveSettings()
        applySideEffects()
        send('init', buildState())
      }
    },
    { type: 'separator' },
    ...(!isLocalMode()
      ? [
          {
            label: '立即同步',
            click: () => {
              Promise.allSettled([pullPlan(), pullDashboard()]).then(() =>
                send('init', buildState())
              )
            }
          }
        ]
      : []),
    ...(latestUpdateInfo?.hasUpdate
      ? [
          {
            label: latestUpdateInfo.downloaded
              ? `新版本 v${latestUpdateInfo.latestVersion} 已就绪 — 点击安装重启`
              : `发现新版本 v${latestUpdateInfo.latestVersion} — 查看更新`,
            click: () => {
              if (latestUpdateInfo?.downloaded) {
                void installAppUpdate()
                return
              }
              showAndFocusApp(true)
              send('open-settings', undefined)
            }
          }
        ]
      : [])
  ]

  if (includeQuit) {
    items.push({
      label: '退出 Vocap',
      accelerator: isMac ? 'Command+Q' : 'Control+Q',
      click: () => quitAppCleanly()
    })
  }
  return items
}

function updateDockMenu(): void {
  if (process.platform !== 'darwin' || !app.dock) return
  if (store.settings.showInDock === false) return
  app.dock.setMenu(Menu.buildFromTemplate(buildQuickMenuTemplate(false)))
}

function syncDockVisibility(): void {
  if (process.platform !== 'darwin' || !app.dock) return
  if (store.settings.showInDock !== false) {
    void app.dock.show().then(() => {
      keepTopmost()
    })
    if (!app.isPackaged) {
      const icon = loadAppIcon()
      if (!icon.isEmpty()) app.dock.setIcon(icon)
    }
    updateDockMenu()
  } else {
    app.dock.hide()
    keepTopmost()
  }
}

function setupApplicationMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
    return
  }
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: app.getName(),
      submenu: [
        { label: '关于 Vocap', role: 'about' },
        { type: 'separator' },
        {
          label: '偏好与设置…',
          accelerator: 'Command+,',
          click: () => openSettingsView()
        },
        {
          label: '显示 / 隐藏浮窗',
          accelerator: 'Command+Shift+B',
          click: () => toggleVisible()
        },
        {
          label: '重置到右下角',
          accelerator: 'Command+Shift+L',
          click: () => resetWindowPosition()
        },
        { type: 'separator' },
        { label: '隐藏 Vocap', role: 'hide' },
        { label: '隐藏其他', role: 'hideOthers' },
        { label: '全部显示', role: 'unhide' },
        { type: 'separator' },
        {
          label: '退出 Vocap',
          accelerator: 'Command+Q',
          click: () => quitAppCleanly()
        }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function updateTrayMenu(): void {
  if (tray) {
    tray.setContextMenu(Menu.buildFromTemplate(buildQuickMenuTemplate(true)))
  }
  updateDockMenu()
}

function createTray(): void {
  tray = new Tray(createTrayIcon())
  tray.setToolTip('Vocap · 桌面悬浮背词胶囊')
  updateTrayMenu()
}

const remoteAudioCache = new Map<string, string>()
const ttsAudioCache = new Map<string, string>()

function cachePut(map: Map<string, string>, key: string, val: string, max = 120): void {
  if (map.size >= max) {
    const firstKey = map.keys().next().value
    if (firstKey) map.delete(firstKey)
  }
  map.set(key, val)
}

function registerCdnHeaderStrip(): void {
  // Deny all browser hardware/notification permission requests for privacy
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => {
    callback(false)
  })
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://hwstatic.beingfine.cn/*'] },
    (details, callback) => {
      const headers = { ...details.requestHeaders }
      for (const k of Object.keys(headers)) {
        const lower = k.toLowerCase()
        if (lower === 'referer' || lower === 'origin') {
          delete headers[k]
        }
      }
      callback({ requestHeaders: headers })
    }
  )
}

// ---------------- IPC Handlers ----------------
function registerIpc(): void {
  ipcMain.handle('get-state', () => buildState())
  ipcMain.handle('get-detail', (_e, id: number) =>
    isLocalMode()
      ? localProvider.getDetail(id, store.settings.onlineDictFallback !== false)
      : assets.getDetail(id)
  )
  ipcMain.handle('lookup-word', async (_e, word: string) => {
    if (isLocalMode()) {
      const inLocal = await localProvider.lookupWord(word)
      if (inLocal && inLocal.senses.length) return inLocal
      const inEcdict = dictService.lookupEcdict(word)
      if (inEcdict) return inEcdict
      const inCache = dictService.lookupCache(word)
      if (inCache) return inCache
      if (store.settings.onlineDictFallback) {
        const online = await dictService.lookupOnlineYoudao(word)
        if (online) return online
      }
      return inLocal
    }

    const cloudHit = await assets.lookupWord(word, async (words) => {
      // Use guest client for dictionary ZPK lookup so it works offline-of-login and never touches user session tokens
      const guest = new LexisClient({
        uid: '0',
        udid: store.deviceIdentity.udid,
        device: store.deviceIdentity.device
      })
      const r = await guest.zpksByWords(words)
      if (r.rc !== 200) {
        throw new Error(r.err?.user_msg || `rc ${r.rc}`)
      }
      return r.zpks
    })
    if (cloudHit && cloudHit.senses.length) return cloudHit

    const inEcdict = dictService.lookupEcdict(word)
    if (inEcdict) return inEcdict
    const inCache = dictService.lookupCache(word)
    if (inCache) return inCache
    if (store.settings.onlineDictFallback) {
      const online = await dictService.lookupOnlineYoudao(word)
      if (online) return online
    }
    return cloudHit
  })
  ipcMain.handle('get-audio', (_e, { id, kind }: { id: number; kind: AccentType }) =>
    isLocalMode() ? localProvider.getAudioBase64(id, kind) : assets.getAudioBase64(id, kind)
  )
  ipcMain.handle('get-alphabet', () =>
    isLocalMode() ? localProvider.getAlphabetBase64() : assets.getAlphabetBase64()
  )
  ipcMain.on('prefetch-words', (_e, ids: number[]) => {
    if (!Array.isArray(ids) || !ids.length) return
    if (isLocalMode()) {
      localProvider.prefetchWords(ids.slice(0, 6), store.settings.onlineDictFallback !== false)
      return
    }
    assets.enqueuePrefetch(ids.slice(0, 40))
  })
  ipcMain.handle('fetch-remote-audio', async (_e, url: string) => {
    if (typeof url !== 'string') return null
    if (url.startsWith('local-audio://')) {
      return localProvider.readLocalAudioBase64(url)
    }
    const isOfficial = url.startsWith('https://hwstatic.beingfine.cn/')
    const isTatoeba = url.startsWith('https://tatoeba.org/audio/download/')
    if (!isOfficial && !isTatoeba) {
      return null
    }
    const cached = remoteAudioCache.get(url)
    if (cached) return cached
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': isTatoeba ? 'Vocap/1.4' : 'okhttp/4.12.0 bbdc/5.11.10'
        },
        signal: AbortSignal.timeout(8_000)
      })
      if (!res.ok) return null
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length < 128) return null
      const b64 = buf.toString('base64')
      cachePut(remoteAudioCache, url, b64, 120)
      return b64
    } catch {
      return null
    }
  })
  ipcMain.handle(
    'synthesize-tts',
    async (_e, { type, content, word }: { type: 1 | 2; content: string; word: string }) => {
      const clean = String(content || '').trim()
      if (!clean) return null
      const cacheKey = `${type}:${clean}`
      const cached = ttsAudioCache.get(cacheKey)
      if (cached) return cached
      try {
        const c = createClient()
        const r = await c.synthesizeTts(type, clean, word || '')
        if (r.rc !== 200 || !r.path) return null
        const audioUrl = `https://hwaudio.beingfine.cn/${r.path.replace(/^\/+/, '')}`
        const res = await fetch(audioUrl, {
          headers: {
            Referer: 'https://app.bbdc.cn',
            'User-Agent': 'okhttp/4.12.0 bbdc/5.11.10'
          },
          signal: AbortSignal.timeout(15_000)
        })
        if (!res.ok) return null
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length < 128) return null
        const b64 = buf.toString('base64')
        cachePut(ttsAudioCache, cacheKey, b64, 160)
        return b64
      } catch {
        return null
      }
    }
  )
  ipcMain.handle('set-collapsed', (_e, v: boolean) => {
    setCollapsed(!!v)
  })
  ipcMain.handle('want-mouse', (_e, v: boolean) => {
    setIgnoreMouse(!v)
  })
  ipcMain.on('settings-open', (_e, v: boolean) => {
    overlayOpen = !!v
  })
  ipcMain.on('walkman-state', (_e, st: { active: boolean; playing: boolean }) => {
    walkmanActive = !!st?.active
    walkmanPlaying = !!st?.playing
    updateTrayMenu()
  })
  ipcMain.on('set-dragging', (_e, v: boolean) => {
    isDragging = !!v
    if (!isDragging) {
      dragSession = null
      lastMovedX = null
      lastMovedY = null
    }
  })
  ipcMain.on('window-drag-start', () => {
    isDragging = true
    lastMovedX = null
    lastMovedY = null
    if (!win || win.isDestroyed()) {
      dragSession = null
      return
    }
    const cursor = screen.getCursorScreenPoint()
    const [winX, winY] = win.getPosition()
    const size = collapsed ? collapsedSize() : expandedSize()
    dragSession = {
      cursorX: cursor.x,
      cursorY: cursor.y,
      winX,
      winY,
      width: size.w,
      height: size.h
    }
  })
  ipcMain.on('window-drag-step', () => {
    if (!win || win.isDestroyed() || !dragSession) return
    const cursor = screen.getCursorScreenPoint()
    const nextX = Math.round(dragSession.winX + (cursor.x - dragSession.cursorX))
    const nextY = Math.round(dragSession.winY + (cursor.y - dragSession.cursorY))
    if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) return
    if (lastMovedX === nextX && lastMovedY === nextY) return
    lastMovedX = nextX
    lastMovedY = nextY
    const { width, height } = dragSession
    // Never use win.setPosition(): Electron's NativeWindow::SetPosition internally calls
    // SetBounds(gfx::Rect(pos, GetSize())), which feeds Windows fractional-DPI (125%/150%/175%)
    // rounded GetSize() back into SetBounds and inflates the window on every mousemove.
    // Always pass our canonical JS-tracked logical size via setBounds().
    win.setBounds({ x: nextX, y: nextY, width, height }, false)
    updateCustomAnchor(nextX, nextY, width, height)
  })
  ipcMain.on('fit-capsule-width', (_e, rawWidth: number) => {
    const nextW = Math.max(
      CAPSULE_MIN_W,
      Math.min(CAPSULE_MAX_W, Math.round(Number(rawWidth) || 0))
    )
    const widthChanged = Math.abs(nextW - capsuleWidth) >= 2
    capsuleWidth = nextW
    if (!win || win.isDestroyed() || !collapsed || isDragging || animTimer) return
    if (!widthChanged && Math.abs(lastAppliedCapsuleWidth - nextW) < 2) return
    applyCapsuleWidthBounds()
  })
  ipcMain.handle('get-bounds', () => {
    if (!win || win.isDestroyed()) return null
    const [x, y] = win.getPosition()
    const size = collapsed ? collapsedSize() : expandedSize()
    return { x, y, width: size.w, height: size.h }
  })
  ipcMain.on(
    'set-window-bounds',
    (_e, rect: { x: number; y: number; width: number; height: number }, persist?: boolean) => {
      if (!win || win.isDestroyed() || collapsed || !rect) return
      const rawX = Math.round(rect.x)
      const rawY = Math.round(rect.y)
      if (
        !Number.isFinite(rawX) ||
        !Number.isFinite(rawY) ||
        !Number.isFinite(rect.width) ||
        !Number.isFinite(rect.height)
      ) {
        return
      }
      const display = screen.getDisplayNearestPoint({
        x: rawX + Math.round(rect.width / 2),
        y: rawY + Math.round(rect.height / 2)
      })
      const wa = display.workArea
      const clampedSize = clampExpandedSize(rect.width, rect.height, display)
      const clampedX = Math.max(wa.x + 8, Math.min(rawX, wa.x + wa.width - clampedSize.w - 8))
      const clampedY = Math.max(wa.y + 8, Math.min(rawY, wa.y + wa.height - clampedSize.h - 8))
      const target: Electron.Rectangle = {
        x: clampedX,
        y: clampedY,
        width: clampedSize.w,
        height: clampedSize.h
      }

      lastMovedX = null
      lastMovedY = null
      win.setBounds(target, false)

      store.settings.cardWidth = target.width
      store.settings.cardHeight = target.height
      updateCustomAnchor(target.x, target.y, target.width, target.height)

      if (persist) {
        store.saveSettings()
      }
    }
  )
  ipcMain.on('move-window', (_e, pos: { x: number; y: number }) => {
    if (!win || win.isDestroyed() || !pos) return
    const nextX = Math.round(pos.x)
    const nextY = Math.round(pos.y)
    if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) return
    if (lastMovedX === nextX && lastMovedY === nextY) return
    lastMovedX = nextX
    lastMovedY = nextY

    const size = collapsed ? collapsedSize() : expandedSize()
    win.setBounds({ x: nextX, y: nextY, width: size.w, height: size.h }, false)
    updateCustomAnchor(nextX, nextY, size.w, size.h)
  })

  ipcMain.handle('mark', (_e, { id, word, mark }: { id: number; word: string; mark: WordMark }) => {
    if (isLocalMode()) {
      return localProvider.markWord(id, word, mark, store.settings.fsrsRetention)
    }
    const key = String(id)
    const prev = store.progress.learned[key]
    store.progress.marks[key] = mark
    if (mark === 'known' || mark === 'familiar') {
      const { record, payload, intervalLabel, isReview } = buildCloudProcessUpdate(
        id,
        word,
        mark,
        prev
      )
      store.progress.learned[key] = record
      if (isReview) {
        sessionReviewMarks += 1
      } else {
        sessionNewMarks += 1
      }
      enqueueProcessUpload(id, payload)
      store.saveProgress()
      return {
        mark,
        progress: store.progress,
        graduated: true,
        intervalLabel
      }
    }
    store.saveProgress()
    return { mark, progress: store.progress }
  })

  ipcMain.handle('fav', async (_e, { id, on }: { id: number; on: boolean }) => {
    if (isLocalMode()) {
      return localProvider.toggleFav(id, on)
    }
    const key = String(id)
    const activeWord = assets.getWord(id)
    const existingEntry = store.progress.cloudNewWords?.[key]
    const wordText = activeWord?.w || existingEntry?.wd || ''
    let zu = activeWord?.zpk || existingEntry?.zu || ''

    if (!store.progress.cloudNewWords) {
      store.progress.cloudNewWords = {}
    }

    if (on) {
      store.progress.favs[key] = true
      if (wordText) {
        if (!zu && store.session) {
          try {
            const c = createClient()
            const r = await c.zpksByWords([wordText.toLowerCase()])
            if (r.rc === 200 && r.zpks[0]?.zpk) zu = r.zpks[0].zpk
          } catch {
            // fallback to synthetic zu
          }
        }
        store.progress.cloudNewWords[key] = {
          wi: id,
          wd: wordText,
          zu,
          ut: fmtDateTime(new Date(), false)
        }
      }
    } else {
      delete store.progress.favs[key]
      delete store.progress.cloudNewWords[key]
    }
    store.saveProgress()

    if (wordText && store.session && store.settings.cloudWriteSync) {
      void pushNewWordChange(id, wordText, !!on, zu)
    }

    if (store.progress.bookCode === 'V3_NEW_WORD') {
      reloadVirtualNewWordBook()
      send('init', buildState())
    }
    return !!on
  })

  ipcMain.handle('cloud-add-new-word', async (_e, rawWord: string) => {
    if (!store.session) {
      return { ok: false, error: '请先登录云端账号' }
    }
    if (!store.settings.cloudWriteSync) {
      return { ok: false, error: '已关闭云端写回同步，请在「设置 → 词源」开启' }
    }
    const clean = cleanLookupQuery(rawWord)
    if (!clean) {
      return { ok: false, error: '无效单词' }
    }
    const low = clean.toLowerCase()
    let wordId = 0
    let wordText = ''
    let zu = ''

    // 1. Check active loaded book first
    const hitInBook = assets.getWords().find((w) => w.w.toLowerCase() === low)
    if (hitInBook) {
      wordId = hitInBook.id
      wordText = hitInBook.w
      zu = hitInBook.zpk || ''
    }

    // 2. Check already-synced cloudNewWords
    if (!wordId && store.progress.cloudNewWords) {
      const existing = Object.values(store.progress.cloudNewWords).find(
        (item) => item.wd.toLowerCase() === low
      )
      if (existing) {
        return {
          ok: true,
          word: existing.wd,
          wordId: existing.wi,
          added: false,
          alreadyExists: true,
          syncedCloud: true
        }
      }
    }

    // 3. Resolve via cloud zpksByWords (supports exact & inflected candidates)
    if (!wordId || !zu) {
      try {
        const c = createClient()
        const candidates = buildLookupCandidates(clean).map((s) => s.toLowerCase())
        const unique = Array.from(new Set([low, ...candidates]))
        const r = await c.zpksByWords(unique)
        if (r.rc === 200 && r.zpks.length) {
          const best =
            r.zpks.find((z) => z.word.toLowerCase() === low) ||
            r.zpks.find((z) => unique.includes(z.word.toLowerCase())) ||
            r.zpks[0]
          if (best && best.word_id > 0) {
            wordId = best.word_id
            wordText = best.word || clean
            zu = best.zpk || ''
          }
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }

    if (!wordId || !wordText) {
      return { ok: false, error: '云端词库未收录该词' }
    }

    const key = String(wordId)
    if (!store.progress.cloudNewWords) {
      store.progress.cloudNewWords = {}
    }
    if (store.progress.cloudNewWords[key]) {
      store.progress.favs[key] = true
      store.saveProgress()
      return {
        ok: true,
        word: wordText,
        wordId,
        added: false,
        alreadyExists: true,
        syncedCloud: true
      }
    }

    const syncedCloud = await pushNewWordChange(wordId, wordText, true, zu)
    if (!syncedCloud) {
      return { ok: false, error: '同步云端生词本失败，请稍后重试' }
    }

    store.progress.favs[key] = true
    store.progress.cloudNewWords[key] = {
      wi: wordId,
      wd: wordText,
      zu,
      ut: fmtDateTime(new Date(), false)
    }
    store.saveProgress()

    if (store.progress.bookCode === 'V3_NEW_WORD') {
      reloadVirtualNewWordBook()
      prefetchActiveQueue(16)
      send('init', buildState())
    }

    return {
      ok: true,
      word: wordText,
      wordId,
      added: true,
      alreadyExists: false,
      syncedCloud: true
    }
  })

  ipcMain.handle('save-settings', (_e, partial: Partial<Settings>) => {
    const loginItemChanged =
      typeof partial.autoStart === 'boolean' && partial.autoStart !== store.settings.autoStart
    const merged: Partial<Settings> = { ...partial }
    if ('skin' in merged) merged.skin = resolveSkin(merged.skin)
    if (merged.passThrough === true) {
      merged.hoverExpand = true
    }
    store.settings = {
      ...store.settings,
      ...merged,
      ...(merged.walkman ? { walkman: { ...store.settings.walkman, ...merged.walkman } } : {}),
      ...(merged.dictation
        ? { dictation: { ...store.settings.dictation, ...merged.dictation } }
        : {}),
      ...(merged.ai ? { ai: { ...store.settings.ai, ...merged.ai } } : {}),
      ...(merged.tts ? { tts: { ...store.settings.tts, ...merged.tts } } : {}),
      ...(merged.keybindings
        ? { keybindings: { ...store.settings.keybindings, ...merged.keybindings } }
        : {}),
      ...(merged.localSync
        ? { localSync: { ...store.settings.localSync, ...merged.localSync } }
        : {})
    }
    store.saveSettings()
    if (merged.skin) applyNativeSkin()
    if (merged.skin && Object.keys(merged).length === 1) {
      updateTrayMenu()
    } else {
      applySideEffects(loginItemChanged)
    }
    return store.settings
  })

  ipcMain.handle('login-send', async (_e, phone: string) => {
    try {
      const c = new LexisClient({
        udid: store.session?.udid || store.deviceIdentity.udid,
        device: store.session?.device || store.deviceIdentity.device
      })
      const r = await c.sendLoginCode(phone)
      return { rc: r.result_code, msg: r.error_body?.user_msg || '' }
    } catch (err) {
      return { rc: -1, msg: err instanceof Error ? err.message : '发送验证码失败，请检查网络' }
    }
  })

  ipcMain.handle('login-verify', async (_e, { phone, code }: { phone: string; code: string }) => {
    try {
      const c = new LexisClient({
        udid: store.session?.udid || store.deviceIdentity.udid,
        device: store.session?.device || store.deviceIdentity.device
      })
      const r = await c.loginBySms(phone, code)
      if (r.result_code !== 200) {
        return { ok: false, msg: r.error_body?.user_msg || `rc ${r.result_code}` }
      }
      const sec = r.v3_security || {}
      let body: {
        user_id?: string | number
        user_info?: { id?: string | number; nickname?: string; phone?: string }
        userInfo?: { id?: string | number; nickname?: string; phone?: string }
      } = {}
      try {
        body = c.decode(r)
      } catch {
        // ignore decode error
      }
      const ui = body.user_info || body.userInfo || {}
      store.session = {
        token: sec.token || '',
        secret: sec.secret || '',
        uid: String(ui.id || body.user_id || ''),
        phone,
        nick: ui.nickname || ui.phone || '',
        udid: c.udid,
        device: c.device,
        at: new Date().toISOString()
      }
      store.saveSession()
      overviewCache = null
      await Promise.allSettled([syncAccountActiveBook(true), pullDashboard()])
      return { ok: true, session: store.getPublicSession() }
    } catch (err) {
      return { ok: false, msg: err instanceof Error ? err.message : '登录请求失败，请检查网络' }
    }
  })

  ipcMain.handle('logout', () => {
    clearProcessFlushTimer()
    store.session = null
    store.plan = null
    store.dashboard = null
    store.progress = {
      ...DEFAULT_PROGRESS,
      marks: {},
      learned: {},
      favs: {},
      cloudNewWords: {},
      cloudNewWordsSyncTime: '1999-01-01 01:01:01',
      pendingProcess: {}
    }
    overviewCache = null
    assets.clearActiveBook()
    store.saveSession()
    store.savePlan()
    store.saveDashboard()
    store.saveProgress()
    send('init', buildState())
    return true
  })

  ipcMain.handle('sync-pull', async () => {
    if (store.session && !assets.hasLoadedBook()) {
      await syncAccountActiveBook(true)
    }
    if (store.session) {
      await pullNewWords(true)
    }
    const p =
      store.progress.bookCode === 'V3_NEW_WORD' ? { ok: true, plan: store.plan } : await pullPlan()
    if (store.progress.bookCode === 'V3_NEW_WORD' && store.session) {
      await pullLearned()
    }
    const dash = await pullDashboard()
    let stats: Record<string, unknown> | null = null
    if (store.session) {
      try {
        const c = createClient()
        const today = fmtDateTime(new Date(), true).slice(0, 8)
        const s = await c.studyDuration(today)
        stats = s.body
      } catch {
        // ignore
      }
    }
    return {
      plan: p,
      stats,
      dashboard: dash.data ?? store.dashboard,
      progress: store.progress
    }
  })

  ipcMain.handle('report-duration', async () => {
    try {
      if (isLocalMode()) {
        if (activeMs < 5000) return { ok: true, skipped: true }
        const ms = activeMs
        const since = activeSince || Date.now() - ms
        const r = await localProvider.recordDuration(ms, since)
        if (r.ok) {
          activeMs = 0
          activeSince = 0
        }
        return r
      }
      if (!store.session || activeMs < 60000) {
        return { ok: true, skipped: true }
      }
      const ms = activeMs
      const since = activeSince || Date.now() - ms
      const r = await pushDuration(ms, since)
      if (r.ok) {
        activeMs = 0
        activeSince = 0
        sessionNewMarks = 0
        sessionReviewMarks = 0
      }
      return r
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  })

  ipcMain.handle('bounds-resize', (_e, size: { w: number; h: number }) => {
    if (!win || win.isDestroyed()) return
    const wa = screen.getPrimaryDisplay().workArea
    const w = Math.min(size.w, wa.width)
    const h = Math.min(size.h, wa.height)
    applyWindowBounds({
      x: Math.round(wa.x + wa.width - w - MARGIN),
      y: Math.round(wa.y + wa.height - h - MARGIN),
      width: w,
      height: h
    })
  })

  ipcMain.handle('reset-position', () => {
    resetWindowPosition()
  })

  ipcMain.handle('toggle-boss', () => {
    toggleVisible()
  })

  ipcMain.handle('quit-app', () => {
    quitAppCleanly()
  })

  ipcMain.handle('show-context-menu', () => {
    if (!win || win.isDestroyed()) return
    const menu = Menu.buildFromTemplate(buildQuickMenuTemplate(true))
    menu.popup({ window: win })
  })

  ipcMain.handle('open-external', (_e, url: string) => {
    if (!isSafeExternalUrl(url)) return
    return shell.openExternal(url)
  })

  // Extended v3 & local-provider IPC channels
  ipcMain.handle('get-dashboard', () =>
    isLocalMode() ? localProvider.pullDashboard() : pullDashboard()
  )
  ipcMain.handle('get-overview', (_e, opts?: { force?: boolean }) =>
    isLocalMode() ? localProvider.pullOverview(!!opts?.force) : pullOverview(!!opts?.force)
  )
  ipcMain.handle('export-overview', async (): Promise<OverviewExportResult> => {
    const localMode = isLocalMode()
    if (!localMode && !store.session) return { ok: false, error: '未登录' }
    try {
      const r = localMode ? await localProvider.pullOverview(true) : await pullOverview(true)
      if (!r.ok || !r.data) {
        return { ok: false, error: r.error || '获取概览数据失败' }
      }
      const payload = buildOverviewExport(r.data, localMode ? 'local' : store.session!.uid)
      const now = new Date()
      let filePath: string
      if (process.env.OVERVIEW_EXPORT_PATH) {
        // 无头验证用：不弹保存对话框，直接写到指定路径
        filePath = path.resolve(process.env.OVERVIEW_EXPORT_PATH)
      } else {
        const defaultPath = path.join(
          app.getPath('downloads'),
          `vocap-overview-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}.json`
        )
        const opts: SaveDialogOptions = {
          title: '导出概览数据',
          buttonLabel: '导出',
          defaultPath,
          filters: [{ name: 'JSON', extensions: ['json'] }],
          properties: ['createDirectory', 'showOverwriteConfirmation']
        }
        const res = await runSaveDialog(opts)
        if (res.canceled || !res.filePath) return { ok: true, canceled: true }
        filePath = res.filePath
      }
      await fs.promises.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
      return { ok: true, path: filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('sign-in', () => (isLocalMode() ? localProvider.signIn() : doSignIn()))

  ipcMain.handle('update-daily-learn', async (_e, dailyLearn: number) => {
    if (isLocalMode()) {
      return localProvider.updateDailyLearn(dailyLearn)
    }
    const val = Math.max(5, Math.min(200, Math.round(dailyLearn)))
    const bookId = store.plan?.mainbook_id || store.progress.bookId || 0
    if (!store.session || !store.settings.cloudWriteSync || !bookId) {
      store.plan = {
        mainbook_type: 0,
        mainbook_id: bookId,
        mainbook_chapter_nos: null,
        mainbook_daily_learn: val,
        matebook_id: 0,
        matebook_daily_learn: 0,
        newword: 0,
        studymode: 1
      }
      store.savePlan()
      return { ok: true, plan: store.plan }
    }
    try {
      const c = createClient()
      const r = await c.updateStudyPlan({
        mainbook_id: bookId,
        mainbook_daily_learn: val,
        mainbook_type: store.plan?.mainbook_type ?? 0,
        studymode: store.plan?.studymode ?? 1,
        newword: store.plan?.newword ?? 0,
        matebook_id: store.plan?.matebook_id ?? 0,
        matebook_daily_learn: store.plan?.matebook_daily_learn ?? 0
      })
      if (r.rc !== 200) {
        return { ok: false, error: r.err?.user_msg || `rc ${r.rc}` }
      }
      store.plan = {
        mainbook_type: store.plan?.mainbook_type ?? 0,
        mainbook_id: bookId,
        mainbook_chapter_nos: store.plan?.mainbook_chapter_nos ?? null,
        mainbook_daily_learn: val,
        matebook_id: store.plan?.matebook_id ?? 0,
        matebook_daily_learn: store.plan?.matebook_daily_learn ?? 0,
        newword: store.plan?.newword ?? 0,
        studymode: store.plan?.studymode ?? 1
      }
      store.savePlan()
      return { ok: true, plan: store.plan }
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  })

  ipcMain.handle('finish-daily-plan', async (_e, learnedToday: number) => {
    if (isLocalMode()) {
      return localProvider.finishDailyPlan(learnedToday)
    }
    if (!store.session) return { ok: false, error: '未登录，仅保存在本地' }
    if (!store.settings.cloudWriteSync) return { ok: false, error: '已关闭云端写回同步' }
    try {
      await flushPendingProcess()
      const c = createClient()
      const now = new Date()
      const date = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
      const finishTime = fmtDateTime(now, false)
      const daily = store.plan?.mainbook_daily_learn || 10
      const bookId = store.plan?.mainbook_id || store.progress.bookId || 0
      if (!bookId) return { ok: false, error: '尚未选择词书' }
      const r = await c.finishDailyPlan({
        date,
        finish_time: finishTime,
        mainbook_daily_learn: daily,
        mainbook_id: bookId,
        mainbook_learned: Math.max(learnedToday, daily),
        mainbook_type: store.plan?.mainbook_type ?? 0,
        matebook_daily_learn: store.plan?.matebook_daily_learn ?? 0,
        matebook_id: store.plan?.matebook_id ?? 0,
        matebook_learned: 0,
        newword: store.plan?.newword ?? 0
      })
      if (r.rc !== 200) {
        return { ok: false, error: r.err?.user_msg || `rc ${r.rc}` }
      }
      await pullDashboard()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  })

  ipcMain.handle('save-preferences', async (_e, partial: Partial<StudyPreferences>) => {
    store.preferences = { ...store.preferences, ...partial }
    store.savePreferences()
    if (isLocalMode() || !store.session || !store.settings.cloudWriteSync) {
      return { ok: true, preferences: store.preferences, synced: false }
    }
    try {
      const c = createClient()
      const r = await c.reportPreference(store.preferences)
      return {
        ok: r.rc === 200,
        preferences: store.preferences,
        synced: r.rc === 200,
        error: r.rc !== 200 ? r.err?.user_msg || `rc ${r.rc}` : undefined
      }
    } catch (err) {
      return {
        ok: false,
        preferences: store.preferences,
        synced: false,
        error: String(err)
      }
    }
  })

  ipcMain.handle('get-wordbooks', async () => {
    try {
      const c = createClient()
      const [r] = await Promise.all([
        c.wordbooks(!!store.session),
        store.session ? pullNewWords(true) : Promise.resolve({ ok: false, count: 0 })
      ])
      if (r.rc !== 200) {
        return { ok: false, books: [], error: r.err?.user_msg || `rc ${r.rc}` }
      }
      const newWordCount = Object.keys(store.progress.cloudNewWords || {}).length
      let hasNewWordBook = false
      const books = r.books.map((b) => {
        if (b.code === 'V3_NEW_WORD') {
          hasNewWordBook = true
          const tags = Array.isArray(b.myTags) ? [...b.myTags] : []
          if (!tags.includes('生词本')) tags.unshift('生词本')
          return {
            ...b,
            count: store.session ? newWordCount : b.count,
            myTags: tags
          }
        }
        return b
      })
      if (store.session && !hasNewWordBook) {
        books.unshift({
          id: 0,
          code: 'V3_NEW_WORD',
          name: '生词本',
          count: newWordCount,
          url: '*',
          version: 1,
          myTags: ['生词本']
        })
      }
      cachedCatalog = books
      return { ok: true, books }
    } catch (err) {
      return { ok: false, books: [], error: String(err) }
    }
  })

  ipcMain.handle(
    'switch-wordbook',
    async (_e, book: { id: number; code: string; name: string; version?: number }) => {
      return switchToWordbook(book, true)
    }
  )

  // Pluggable Data Source & Local SQLite Provider IPC
  ipcMain.handle('switch-data-source', async (_e, mode: DataSourceMode) => {
    const nextMode: DataSourceMode = mode === 'local' ? 'local' : 'cloud'
    const prevLocal = isLocalMode()
    if (activeMs > 5000) {
      const since = activeSince || Date.now() - activeMs
      if (prevLocal) {
        await localProvider.recordDuration(activeMs, since)
      } else if (store.session && store.settings.cloudWriteSync) {
        void pushDuration(activeMs, since)
      }
      activeMs = 0
      activeSince = 0
      sessionNewMarks = 0
      sessionReviewMarks = 0
    }
    store.settings.dataSource = nextMode
    store.saveSettings()
    updateTrayMenu()
    const st = buildState()
    send('init', st)
    return { ok: true, state: st }
  })

  ipcMain.handle('local-pick-import-file', async () => {
    const opts: Electron.OpenDialogOptions = {
      title: '选择要导入的词库文件',
      buttonLabel: '解析预览',
      properties: ['openFile'],
      filters: [
        { name: '支持的词库文件', extensions: ['txt', 'csv', 'tsv', 'json', 'jsonl', 'apkg'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const res = await runOpenDialog(opts)
    if (res.canceled || !res.filePaths?.length) {
      return { ok: true, canceled: true }
    }
    const picked = path.resolve(res.filePaths[0])
    approvedImportPaths.add(picked)
    return localProvider.previewImport({ filePath: picked })
  })

  ipcMain.handle(
    'local-preview-import',
    (_e, params: { filePath?: string; rawText?: string; fileName?: string }) => {
      if (params?.filePath) {
        const resolved = path.resolve(params.filePath)
        if (!approvedImportPaths.has(resolved)) {
          return { ok: false, error: '请通过「选择文件」对话框选取本地词库文件' }
        }
        return localProvider.previewImport({ ...params, filePath: resolved })
      }
      return localProvider.previewImport(params)
    }
  )

  ipcMain.handle(
    'local-import-wordbook',
    (
      _e,
      params: {
        filePath?: string
        rawText?: string
        fileName?: string
        name: string
        desc?: string
      }
    ) => {
      let safeParams = params
      if (params?.filePath) {
        const resolved = path.resolve(params.filePath)
        if (!approvedImportPaths.has(resolved)) {
          return { ok: false, error: '请通过「选择文件」对话框选取本地词库文件' }
        }
        safeParams = { ...params, filePath: resolved }
      }
      const r = localProvider.importWordbook(safeParams)
      if (!r.ok) return { ok: false, error: r.error || '导入失败' }
      if (store.settings.dataSource !== 'local') {
        store.settings.dataSource = 'local'
        store.saveSettings()
        updateTrayMenu()
      }
      const st = buildState()
      send('init', st)
      return { ok: true, book: r.book, state: st }
    }
  )

  ipcMain.handle('local-list-wordbooks', () => localProvider.getLocalBooks())

  ipcMain.handle('local-switch-wordbook', (_e, bookId: number) => {
    const r = localProvider.switchBook(bookId)
    if (!r.ok) return { ok: false, error: r.error }
    const st = buildState()
    send('init', st)
    return { ok: true, state: st }
  })

  ipcMain.handle('local-delete-wordbook', (_e, bookId: number) => {
    const r = localProvider.deleteBook(bookId)
    if (!r.ok) return { ok: false, error: r.error }
    const st = buildState()
    send('init', st)
    return { ok: true, state: st }
  })

  ipcMain.handle('local-export-wordbook', async (_e, bookId: number) => {
    try {
      const payload = localProvider.exportBookPayload(bookId)
      if (!payload) return { ok: false, error: '未找到该词书' }
      const safeName = String(payload.name || 'wordbook').replace(/[\\/:*?"<>|]/g, '_')
      const defaultPath = path.join(app.getPath('downloads'), `vocap-${safeName}.json`)
      const opts: SaveDialogOptions = {
        title: '导出本地词书 (JSON)',
        buttonLabel: '导出',
        defaultPath,
        filters: [{ name: 'JSON', extensions: ['json'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation']
      }
      const res = await runSaveDialog(opts)
      if (res.canceled || !res.filePath) return { ok: true, canceled: true }
      await fs.promises.writeFile(res.filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
      return { ok: true, path: res.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('local-export-backup', async () => {
    try {
      const payload = localProvider.exportBackupPayload()
      let filePath = process.env.LOCAL_BACKUP_EXPORT_PATH
        ? path.resolve(process.env.LOCAL_BACKUP_EXPORT_PATH)
        : ''
      if (!filePath) {
        const now = new Date()
        const defaultPath = path.join(
          app.getPath('downloads'),
          `vocap-local-backup-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}.json`
        )
        const opts: SaveDialogOptions = {
          title: '备份全部本地词库与统计',
          buttonLabel: '导出备份',
          defaultPath,
          filters: [{ name: 'JSON', extensions: ['json'] }],
          properties: ['createDirectory', 'showOverwriteConfirmation']
        }
        const res = await runSaveDialog(opts)
        if (res.canceled || !res.filePath) return { ok: true, canceled: true }
        filePath = res.filePath
      }
      await fs.promises.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
      return { ok: true, path: filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('local-import-backup', async () => {
    try {
      let filePath = process.env.LOCAL_BACKUP_IMPORT_PATH
        ? path.resolve(process.env.LOCAL_BACKUP_IMPORT_PATH)
        : ''
      if (!filePath) {
        const opts: Electron.OpenDialogOptions = {
          title: '选择 Vocap 本地备份文件 (JSON)',
          buttonLabel: '恢复备份',
          properties: ['openFile'],
          filters: [{ name: 'JSON 备份', extensions: ['json'] }]
        }
        const res = await runOpenDialog(opts)
        if (res.canceled || !res.filePaths[0]) return { ok: true, canceled: true }
        filePath = res.filePaths[0]
      }
      const raw = await fs.promises.readFile(filePath, 'utf-8')
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const merged = localProvider.importBackupPayload(parsed)
      if (store.settings.dataSource !== 'local') {
        store.settings.dataSource = 'local'
        store.saveSettings()
        updateTrayMenu()
      }
      const st = buildState()
      send('init', st)
      return { ok: true, ...merged, state: st }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('local-get-open-catalog', () => OPEN_WORDBOOK_CATALOG)

  ipcMain.handle('local-download-open-book', async (_e, id: string) => {
    try {
      const { item, text } = await fetchOpenWordbookText(id)
      const imported = localProvider.importWordbook({
        rawText: text,
        fileName: item.file,
        name: item.name,
        desc: `${item.desc}（来源：${item.source}）`
      })
      if (!imported.ok || !imported.book) {
        return { ok: false, error: imported.error || '导入词书失败' }
      }
      let enrichedCount = 0
      if (dictService.getEcdictStatus().installed) {
        const enrich = localProvider.enrichBookWithEcdict(imported.book.id, (w) =>
          dictService.lookupEcdict(w)
        )
        enrichedCount = enrich.updatedCount
      }
      if (store.settings.dataSource !== 'local') {
        store.settings.dataSource = 'local'
        store.saveSettings()
        updateTrayMenu()
      }
      const st = buildState()
      send('init', st)
      return { ok: true, book: imported.book, enrichedCount, state: st }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('local-enrich-book-ecdict', (_e, bookId: number) => {
    try {
      if (!dictService.getEcdictStatus().installed) {
        return {
          ok: false,
          error: '尚未安装本地离线 ECDICT 词典，请先在「偏好」页一键下载 ECDICT'
        }
      }
      const res = localProvider.enrichBookWithEcdict(bookId, (w) => dictService.lookupEcdict(w))
      const st = isLocalMode() ? buildState() : undefined
      if (st) send('init', st)
      return { ok: true, ...res, state: st }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(
    'local-add-word',
    (
      _e,
      params: {
        word: string
        us?: string
        uk?: string
        senses?: WordSense[]
        example?: string
        exampleZh?: string
      }
    ) => {
      try {
        const clean = String(params?.word || '').trim()
        if (!clean) return { ok: false, error: '单词不能为空' }
        let us = params.us || ''
        let uk = params.uk || ''
        let senses = Array.isArray(params.senses) ? params.senses : []
        if (!senses.length || (!us && !uk)) {
          const hit = dictService.lookupEcdict(clean) || dictService.lookupCache(clean)
          if (hit) {
            if (!us && hit.us) us = hit.us
            if (!uk && hit.uk) uk = hit.uk
            if (!senses.length && hit.senses.length) senses = hit.senses
          }
        }
        const res = localProvider.addWordToNotebook({
          word: clean,
          us,
          uk,
          senses,
          example: params.example,
          exampleZh: params.exampleZh
        })
        const st = isLocalMode() ? buildState() : undefined
        if (st) send('init', st)
        return { ok: true, added: res.added, bookName: res.bookName, state: st }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )

  // Local Cross-Device Sync (WebDAV / Sync Folder)
  ipcMain.handle('local-sync-get-status', () => localSync.getStatus())
  ipcMain.handle('local-sync-set-password', (_e, password: string) =>
    localSync.setPassword(password)
  )
  ipcMain.handle('local-sync-pick-folder', async () => {
    const opts: Electron.OpenDialogOptions = {
      title: '选择跨设备同步文件夹（如 iCloud Drive / OneDrive / Dropbox）',
      buttonLabel: '选择此文件夹',
      properties: ['openDirectory', 'createDirectory']
    }
    const res = await runOpenDialog(opts)
    if (res.canceled || !res.filePaths[0]) return { ok: true, canceled: true }
    store.settings.localSync = {
      ...store.settings.localSync,
      mode: 'folder',
      folderPath: res.filePaths[0]
    }
    store.saveSettings()
    return { ok: true, folderPath: res.filePaths[0] }
  })
  ipcMain.handle(
    'local-sync-test-webdav',
    (
      _e,
      override?: {
        webdavUrl?: string
        webdavUser?: string
        password?: string
      }
    ) => {
      const cfg = {
        ...store.settings.localSync,
        ...(override?.webdavUrl !== undefined ? { webdavUrl: override.webdavUrl } : {}),
        ...(override?.webdavUser !== undefined ? { webdavUser: override.webdavUser } : {})
      }
      const urlChanged =
        override?.webdavUrl !== undefined &&
        !sameOriginUrl(override.webdavUrl, store.settings.localSync.webdavUrl)
      // Never forward the saved WebDAV password to a different origin unless caller provided it explicitly
      const effectivePassword =
        override?.password !== undefined ? override.password : urlChanged ? '' : undefined
      return localSync.testWebdav(cfg, effectivePassword)
    }
  )
  ipcMain.handle('local-sync-now', async () => {
    const result = await localSync.syncBidirectional(
      store.settings.localSync,
      (payload) => localProvider.importBackupPayload(payload),
      () => localProvider.exportBackupPayload()
    )
    if (result.ok && result.lastSyncAt) {
      store.settings.localSync = {
        ...store.settings.localSync,
        lastSyncAt: result.lastSyncAt
      }
      store.saveSettings()
      const st = buildState()
      send('init', st)
      return { ...result, state: st }
    }
    return result
  })

  // App Update & Printable PDF Worksheet Export
  ipcMain.handle('app-check-update', async (_e, force?: boolean) => {
    const info = await checkGitHubUpdate(!!force)
    if (info) {
      latestUpdateInfo = info
      updateTrayMenu()
    }
    return info
  })
  ipcMain.handle('app-get-update-status', () => getUpdateStatus())
  ipcMain.handle('app-download-update', () => downloadAppUpdate())
  ipcMain.handle('app-install-update', () => installAppUpdate())
  ipcMain.handle('app-skip-update', (_e, version: string) => {
    const info = skipAppUpdate(version)
    latestUpdateInfo = info
    updateTrayMenu()
    return info
  })
  ipcMain.on('set-menubar-title', (_e, rawTitle: string) => {
    if (process.platform !== 'darwin' || !tray) return
    const clean = String(rawTitle || '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 42)
    try {
      tray.setTitle(clean ? ` ${clean}` : '', { fontType: 'monospacedDigit' })
    } catch {
      tray.setTitle(clean ? ` ${clean}` : '')
    }
  })

  ipcMain.handle(
    'export-dictation-pdf',
    async (
      _e,
      params: {
        title: string
        subtitle?: string
        words: Array<{ w: string; us?: string; uk?: string; meaning: string }>
        includeAnswers?: boolean
        showPhonetics?: boolean
      }
    ) => {
      try {
        if (!params?.words?.length) {
          return { ok: false, error: '当前列表没有可导出的单词' }
        }
        // Automatically backfill missing meanings/phonetics from local offline ECDICT / cache / local books (zero cloud scraping)
        let enrichedCount = 0
        let missingCount = 0
        const enrichedWords = await Promise.all(
          params.words.map(async (item) => {
            let meaning = String(item.meaning || '').trim()
            let us = item.us || ''
            let uk = item.uk || ''
            if (!meaning || (!us && !uk)) {
              const hit =
                dictService.lookupEcdict(item.w) ||
                dictService.lookupCache(item.w) ||
                (await localProvider.lookupWord(item.w))
              if (hit) {
                let changed = false
                if (!meaning && hit.senses?.length) {
                  meaning = hit.senses
                    .slice(0, 2)
                    .map((s) => `${s.p ? `${s.p} ` : ''}${s.i}`)
                    .join('；')
                  changed = true
                }
                if (!us && hit.us) {
                  us = hit.us
                  changed = true
                }
                if (!uk && hit.uk) {
                  uk = hit.uk
                  changed = true
                }
                if (changed) enrichedCount += 1
              }
            }
            if (!meaning) missingCount += 1
            return { w: item.w, us: us || undefined, uk: uk || undefined, meaning }
          })
        )
        let targetPath = process.env.DICTATION_PDF_PATH
          ? path.resolve(process.env.DICTATION_PDF_PATH)
          : ''
        if (!targetPath) {
          const safeTitle = String(params.title || 'vocap-dictation')
            .replace(/[\\/:*?"<>|]/g, '_')
            .slice(0, 60)
          const now = new Date()
          const defaultPath = uniqueFilePath(
            app.getPath('downloads'),
            `${safeTitle}-默写纸-${enrichedWords.length}词-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`,
            '.pdf'
          )
          const opts: SaveDialogOptions = {
            title: '导出可打印单词默写纸 (PDF)',
            buttonLabel: '导出 PDF',
            defaultPath,
            filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
            properties: ['createDirectory', 'showOverwriteConfirmation']
          }
          const res = await runSaveDialog(opts)
          if (res.canceled || !res.filePath) return { ok: true, canceled: true }
          targetPath = res.filePath
        }
        await exportWorksheetPdf({ ...params, words: enrichedWords }, targetPath)
        return { ok: true, path: targetPath, enrichedCount, missingCount }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )

  // General Dictionary & Offline MIT ECDICT IPC
  ipcMain.handle('dict-get-status', () => dictService.getEcdictStatus())
  ipcMain.handle('dict-download-ecdict', () =>
    dictService.downloadEcdict((ev) => {
      send('dict-progress', ev)
    })
  )
  ipcMain.handle('dict-cancel-ecdict', () => dictService.cancelDownload())
  ipcMain.handle('dict-import-ecdict-file', async () => {
    try {
      const opts = {
        title: '导入离线开源词典（ECDICT ecdict.csv / stardict.db）',
        properties: ['openFile' as const],
        filters: [
          { name: 'ECDICT 词典文件', extensions: ['csv', 'db', 'sqlite', 'sqlite3'] },
          { name: '所有文件', extensions: ['*'] }
        ]
      }
      const res = await runOpenDialog(opts)
      if (res.canceled || !res.filePaths[0]) {
        return { ok: true, canceled: true }
      }
      return dictService.importEcdictFromFile(res.filePaths[0], (ev) => {
        send('dict-progress', ev)
      })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('dict-remove-ecdict', () => ({
    ok: true,
    status: dictService.removeEcdict()
  }))
}

// ---------------- App Lifecycle ----------------
app.on('second-instance', () => {
  showAndFocusApp(true)
})

app.on('activate', () => {
  if (!win || win.isDestroyed()) {
    createWindow()
  } else {
    showAndFocusApp(true)
  }
})

app.on('before-quit', (event) => {
  isQuitting = true
  const hasPendingProcess =
    !isLocalMode() &&
    Boolean(store.session) &&
    store.settings.cloudWriteSync &&
    Object.keys(store.progress.pendingProcess || {}).length > 0
  const hasPendingDuration =
    !isLocalMode() && Boolean(store.session) && store.settings.cloudWriteSync && activeMs > 5000

  if (!quitDurationFlushed && (hasPendingProcess || hasPendingDuration)) {
    quitDurationFlushed = true
    event.preventDefault()
    const tasks: Array<Promise<unknown>> = []
    if (hasPendingProcess) {
      tasks.push(flushPendingProcess().catch(() => {}))
    }
    if (hasPendingDuration) {
      const msToPush = activeMs
      const since = activeSince || Date.now() - activeMs
      activeMs = 0
      activeSince = 0
      tasks.push(pushDuration(msToPush, since).catch(() => {}))
    }
    Promise.race([
      Promise.allSettled(tasks),
      new Promise<void>((resolve) => setTimeout(resolve, 2500))
    ]).finally(() => {
      app.quit()
    })
  }
})

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return
  migrateLegacyMacKeychainSecrets()
  store.load()
  applyNativeSkin()
  assets = new VocapAssets((patches) => {
    send('words-updated', patches)
  })
  if (store.progress.bookCode === 'V3_NEW_WORD') {
    reloadVirtualNewWordBook()
  } else if (store.progress.bookCode) {
    assets.loadCachedBook(store.progress.bookCode, store.progress.bookVersion)
  }
  registerCdnHeaderStrip()
  registerIpc()
  registerAiIpc({
    store,
    aiStore,
    aiClient,
    sendStream: (ev) => send('ai-stream', ev)
  })
  registerTtsIpc({
    store,
    aiStore,
    ttsService
  })
  setupApplicationMenu()
  createWindow()
  createTray()
  applySideEffects()

  // Keep Vocap clear of the macOS Dock / taskbar when monitors or Dock placement change
  screen.on('display-metrics-changed', (_ev, _display, changedMetrics) => {
    if (changedMetrics.includes('workArea') || changedMetrics.includes('bounds')) {
      reclampWindowToWorkArea()
    }
  })
  screen.on('display-removed', () => {
    reclampWindowToWorkArea()
  })

  globalShortcut.register('CommandOrControl+Shift+L', () => {
    resetWindowPosition()
  })

  initUpdateService({
    onStatus: (info) => {
      latestUpdateInfo = info
      send('update-status', info)
      updateTrayMenu()
    },
    setQuitting: (q) => {
      isQuitting = q
    },
    getSkippedVersion: () => store.settings.skippedUpdateVersion || '',
    setSkippedVersion: (v) => {
      store.settings.skippedUpdateVersion = v
      store.saveSettings()
    }
  })

  // Silent non-intrusive update check (6s after startup, cached for 12h)
  if (store.settings.checkUpdates !== false && !isHeadlessSnap) {
    setTimeout(() => {
      void checkGitHubUpdate(false).then((info) => {
        if (info) {
          latestUpdateInfo = info
          if (info.hasUpdate) updateTrayMenu()
        }
      })
    }, 6000)
  }

  // Active study timer: only counts while expanded and visible
  setInterval(() => {
    const now = Date.now()
    const dt = Math.min(now - lastTick, 10000)
    lastTick = now
    const studying = !!(
      win &&
      !win.isDestroyed() &&
      (!collapsed || walkmanPlaying) &&
      !hideByBoss &&
      win.isVisible()
    )
    if (studying) {
      if (!activeSince) activeSince = now
      activeMs += dt
    }
  }, 5000)

  // Cursor proximity hover polling (active when hoverExpand or passThrough is enabled)
  let enterAt = 0
  let leaveAt = 0
  setInterval(() => {
    if (!win || win.isDestroyed() || hideByBoss || !win.isVisible() || isDragging) {
      enterAt = 0
      leaveAt = 0
      return
    }
    const hoverMode = !!(store.settings.hoverExpand || store.settings.passThrough)
    if (!hoverMode) {
      enterAt = 0
      leaveAt = 0
      return
    }
    const p = screen.getCursorScreenPoint()
    const b = win.getBounds()
    const inside =
      p.x >= b.x - 6 && p.x <= b.x + b.width + 6 && p.y >= b.y - 6 && p.y <= b.y + b.height + 6

    if (collapsed && inside) {
      leaveAt = 0
      if (!enterAt) {
        enterAt = Date.now()
      } else if (Date.now() - enterAt >= 450) {
        if (store.settings.passThrough) setIgnoreMouse(false)
        setCollapsed(false)
        enterAt = 0
      }
    } else if (!collapsed && !inside && !overlayOpen && !nativeDialogOpen && !isHeadlessSnap) {
      enterAt = 0
      if (!leaveAt) {
        leaveAt = Date.now()
      } else if (Date.now() - leaveAt > 1200) {
        setCollapsed(true)
        if (store.settings.passThrough) setIgnoreMouse(true)
        leaveAt = 0
      }
    } else {
      enterAt = 0
      leaveAt = 0
    }
  }, 150)

  // Fullscreen presentation auto-hide + idle pause
  setInterval(() => {
    if (!win || win.isDestroyed()) return
    const wantHide = store.settings.autoHideFullscreen && displayLooksFullscreen() && !hideByBoss
    const hiddenForMenuBar = collapsed && shouldHideCapsuleInMenuBar()
    if (wantHide && win.isVisible()) {
      win.hide()
    } else if (!wantHide && !hideByBoss && !hiddenForMenuBar && !win.isVisible()) {
      win.showInactive()
      keepTopmost()
    }
    if (!store.settings.pauseWhenIdle) return
    try {
      const isIdle = powerMonitor.getSystemIdleTime() > store.settings.idleSeconds
      send('pause', isIdle)
    } catch {
      // ignore
    }
  }, 5000)
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  aiClient.abortAll()
  assets?.flushCaches()
  if (isLocalMode()) {
    if (activeMs > 5000) {
      void localProvider.recordDuration(activeMs, activeSince || Date.now() - activeMs)
    }
  } else if (store.session && store.settings.cloudWriteSync && activeMs > 5000) {
    void pushDuration(activeMs, activeSince || Date.now() - activeMs)
  }
  localProvider.flush()
  dictService.close()
})

app.on('window-all-closed', () => {
  if (isQuitting) {
    app.quit()
  }
})
