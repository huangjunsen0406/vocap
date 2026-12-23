// In-app updater powered by electron-updater + China mirror auto-probe + macOS ZIP self-replace.
// Falls back cleanly to GitHub Releases API check when running unpackaged or before latest*.yml exists.
import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import fs from 'node:fs'
import path from 'node:path'
import type { UpdateCheckInfo, UpdateDownloadProgress } from '@shared/types'
import { installMacZipAndRelaunch } from './macZipInstall'

const GITHUB_OWNER = 'huangjunsen0406'
const GITHUB_REPO = 'vocap'
const RELEASES_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`
const RELEASES_WEB = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`
const CACHE_TTL_MS = 12 * 60 * 60 * 1000

const ACCELERATORS: Array<{ name: string; prefix: string }> = [
  { name: 'gh-proxy.com', prefix: 'https://gh-proxy.com/' },
  { name: 'gh.llkk.cc', prefix: 'https://gh.llkk.cc/' },
  { name: 'ghfast.top', prefix: 'https://ghfast.top/' },
  { name: 'ghfile.geekertao.top', prefix: 'https://ghfile.geekertao.top/' },
  { name: 'github.dpik.top', prefix: 'https://github.dpik.top/' }
]
const PROBE_TIMEOUT_MS = 5000
const PROBE_CACHE_TTL_MS = 10 * 60 * 1000

let initialized = false
let checking = false
let downloading = false
let downloaded = false
let downloadedVersion: string | null = null
let canAutoUpdate = false
let usingAcceleratorFeed = false
let lastDownloadedFile: string | null = null
let downloadProgress: UpdateDownloadProgress | null = null
let lastError: string | null = null
let probeCache: { time: number; prefix: string | null } = { time: 0, prefix: null }
let statusListeners: Array<(info: UpdateCheckInfo) => void> = []
let setQuittingFn: ((v: boolean) => void) | null = null
let readSkippedVersionFn: (() => string) | null = null
let writeSkippedVersionFn: ((v: string) => void) | null = null
let memInfo: UpdateCheckInfo | null = null

function isMac(): boolean {
  return process.platform === 'darwin'
}

function getPlatformManifestName(): string {
  if (process.platform === 'darwin') return 'latest-mac.yml'
  if (process.platform === 'linux') return 'latest-linux.yml'
  return 'latest.yml'
}

function cacheFilePath(): string {
  return path.join(app.getPath('userData'), 'update-check.json')
}

function parseVersionParts(v: string): [number, number, number] {
  const clean = String(v || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
  const parts = clean.split('.').map((p) => Number.parseInt(p, 10) || 0)
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0]
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersionParts(latest)
  const b = parseVersionParts(current)
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true
    if (a[i] < b[i]) return false
  }
  return false
}

function extractReleaseNotes(raw: unknown): string {
  if (!raw) return ''
  if (typeof raw === 'string') return raw.replace(/<[^>]+>/g, '').trim()
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && 'note' in item) {
          return String((item as { note?: unknown }).note || '')
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim()
  }
  return ''
}

function mapUpdaterError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error)
  if (/Could not fetch|net::|ENOTFOUND|ECONNREFUSED|timed out|unable to connect|404/i.test(msg)) {
    return '检查或下载更新失败：网络不可用或更新清单暂未就绪，可点「Release 页」手动下载'
  }
  if (/Code signature|未能满足指定的代码要求|签名指示这些资源必须存在/i.test(msg)) {
    return '系统签名校验拦截了更新，请点击「Release 页」下载覆盖安装'
  }
  if (/EROFS|EACCES|EPERM|只读隔离目录|无写入权限/i.test(msg)) {
    return msg.includes('更新') || msg.includes('安装')
      ? msg
      : '当前应用目录无写入权限（请先将 Vocap 拖入「应用程序」目录），或点击「Release 页」手动覆盖安装'
  }
  return `更新失败：${msg}`
}

function readDiskCache(currentVersion: string): UpdateCheckInfo | null {
  try {
    const p = cacheFilePath()
    if (!fs.existsSync(p)) return null
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as UpdateCheckInfo
    if (!parsed || typeof parsed.latestVersion !== 'string') return null
    return {
      ...parsed,
      currentVersion,
      hasUpdate: isNewerVersion(parsed.latestVersion, currentVersion)
    }
  } catch {
    return null
  }
}

function writeDiskCache(info: UpdateCheckInfo): void {
  try {
    const p = cacheFilePath()
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(
      p,
      `${JSON.stringify(
        {
          currentVersion: info.currentVersion,
          latestVersion: info.latestVersion,
          hasUpdate: info.hasUpdate,
          releaseUrl: info.releaseUrl,
          releaseNotes: info.releaseNotes || '',
          checkedAt: info.checkedAt
        },
        null,
        2
      )}\n`,
      'utf8'
    )
  } catch {
    // ignore disk cache write failure
  }
}

function buildSnapshot(): UpdateCheckInfo {
  const currentVersion = app.getVersion()
  const skippedVersion = (readSkippedVersionFn?.() || '').replace(/^v/i, '')
  const base = memInfo ||
    readDiskCache(currentVersion) || {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseUrl: `${RELEASES_WEB}/latest`,
      releaseNotes: '',
      checkedAt: 0
    }
  const latestClean = base.latestVersion.replace(/^v/i, '')
  const rawHasUpdate = isNewerVersion(latestClean, currentVersion)
  const isSkipped = Boolean(skippedVersion && latestClean && skippedVersion === latestClean)
  return {
    ...base,
    currentVersion,
    latestVersion: latestClean || currentVersion,
    hasUpdate: rawHasUpdate && !isSkipped,
    isPackaged: app.isPackaged,
    canAutoUpdate: app.isPackaged && canAutoUpdate,
    checking,
    downloading,
    downloaded,
    downloadProgress,
    skippedVersion,
    error: lastError
  }
}

function emitStatus(): UpdateCheckInfo {
  const snap = buildSnapshot()
  for (const fn of statusListeners) {
    try {
      fn(snap)
    } catch {
      // ignore listener errors
    }
  }
  return snap
}

function setDirectGithubFeed(): void {
  autoUpdater.setFeedURL({
    provider: 'github',
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO
  })
  usingAcceleratorFeed = false
}

async function probeAccelerator(prefix: string, probeUrl: string): Promise<number | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    const t0 = Date.now()
    const resp = await fetch(prefix + probeUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal
    })
    return resp.ok ? Date.now() - t0 : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function bestAcceleratorPrefix(): Promise<string | null> {
  if (probeCache.prefix !== null && Date.now() - probeCache.time < PROBE_CACHE_TTL_MS) {
    return probeCache.prefix
  }
  const probeUrl = `${RELEASES_WEB}/latest/download/${getPlatformManifestName()}`
  const results = await Promise.all(
    ACCELERATORS.map(async (node) => {
      const ms = await probeAccelerator(node.prefix, probeUrl)
      return ms === null ? null : { ...node, ms }
    })
  )
  const sorted = results
    .filter((r): r is { name: string; prefix: string; ms: number } => r !== null)
    .sort((a, b) => a.ms - b.ms)
  probeCache = { time: Date.now(), prefix: sorted[0]?.prefix ?? null }
  return probeCache.prefix
}

async function applyAcceleratorFeed(): Promise<boolean> {
  try {
    const prefix = await bestAcceleratorPrefix()
    if (!prefix) {
      setDirectGithubFeed()
      return false
    }
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: `${prefix}${RELEASES_WEB}/latest/download/`
    })
    usingAcceleratorFeed = true
    return true
  } catch {
    setDirectGithubFeed()
    return false
  }
}

export function initUpdateService(opts: {
  onStatus: (info: UpdateCheckInfo) => void
  setQuitting: (quitting: boolean) => void
  getSkippedVersion: () => string
  setSkippedVersion: (v: string) => void
}): void {
  statusListeners = [opts.onStatus]
  setQuittingFn = opts.setQuitting
  readSkippedVersionFn = opts.getSkippedVersion
  writeSkippedVersionFn = opts.setSkippedVersion

  if (initialized) return
  initialized = true

  if (!app.isPackaged) return

  try {
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = !isMac()
    autoUpdater.allowDowngrade = false
    setDirectGithubFeed()

    autoUpdater.on('checking-for-update', () => {
      checking = true
      lastError = null
      emitStatus()
    })

    autoUpdater.on('update-available', (info) => {
      const ver = String(info.version || '').replace(/^v/i, '')
      if (downloaded && downloadedVersion && ver && downloadedVersion !== ver) {
        downloaded = false
        downloadedVersion = null
        lastDownloadedFile = null
      }
      canAutoUpdate = true
      memInfo = {
        currentVersion: app.getVersion(),
        latestVersion: ver,
        hasUpdate: isNewerVersion(ver, app.getVersion()),
        releaseUrl: `${RELEASES_WEB}/tag/v${ver}`,
        releaseNotes: extractReleaseNotes(info.releaseNotes),
        checkedAt: Date.now()
      }
      writeDiskCache(memInfo)
      emitStatus()
    })

    autoUpdater.on('update-not-available', (info) => {
      const ver = String(info.version || app.getVersion()).replace(/^v/i, '')
      canAutoUpdate = true
      memInfo = {
        currentVersion: app.getVersion(),
        latestVersion: ver,
        hasUpdate: false,
        releaseUrl: `${RELEASES_WEB}/latest`,
        releaseNotes: '',
        checkedAt: Date.now()
      }
      writeDiskCache(memInfo)
      emitStatus()
    })

    autoUpdater.on('download-progress', (p) => {
      downloading = true
      downloadProgress = {
        percent: Math.max(0, Math.min(100, Number(p.percent) || 0)),
        bytesPerSecond: Number(p.bytesPerSecond) || 0,
        transferred: Number(p.transferred) || 0,
        total: Number(p.total) || 0
      }
      emitStatus()
    })

    autoUpdater.on('update-downloaded', (info) => {
      downloading = false
      downloaded = true
      downloadedVersion =
        String(info.version || memInfo?.latestVersion || '').replace(/^v/i, '') || null
      downloadProgress = null
      lastError = null
      if (typeof info.downloadedFile === 'string') {
        lastDownloadedFile = info.downloadedFile
      }
      emitStatus()
    })

    autoUpdater.on('error', (err) => {
      checking = false
      downloading = false
      downloadProgress = null
      lastError = mapUpdaterError(err)
      probeCache = { time: 0, prefix: null }
      if (usingAcceleratorFeed) {
        try {
          setDirectGithubFeed()
        } catch {
          usingAcceleratorFeed = false
        }
      }
      emitStatus()
    })
  } catch (err) {
    lastError = mapUpdaterError(err)
  }
}

export function getUpdateStatus(): UpdateCheckInfo {
  return buildSnapshot()
}

async function fetchReleasesApiFallback(currentVersion: string): Promise<UpdateCheckInfo | null> {
  try {
    const res = await fetch(RELEASES_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Vocap/${currentVersion}`
      },
      signal: AbortSignal.timeout(8_000)
    })
    if (!res.ok) return null
    const json = (await res.json()) as {
      tag_name?: string
      html_url?: string
      body?: string
    }
    const tag = String(json.tag_name || '')
      .trim()
      .replace(/^v/i, '')
    if (!tag) return null
    const info: UpdateCheckInfo = {
      currentVersion,
      latestVersion: tag,
      hasUpdate: isNewerVersion(tag, currentVersion),
      releaseUrl:
        typeof json.html_url === 'string' && json.html_url.startsWith('https://')
          ? json.html_url
          : `${RELEASES_WEB}/latest`,
      releaseNotes: extractReleaseNotes(json.body),
      checkedAt: Date.now()
    }
    memInfo = info
    writeDiskCache(info)
    return info
  } catch {
    return null
  }
}

export async function checkGitHubUpdate(force = false): Promise<UpdateCheckInfo | null> {
  const currentVersion = app.getVersion()
  if (checking) return buildSnapshot()

  if (!force) {
    const cached = memInfo || readDiskCache(currentVersion)
    if (cached && Date.now() - cached.checkedAt < CACHE_TTL_MS && !app.isPackaged) {
      memInfo = cached
      return buildSnapshot()
    }
    if (cached && Date.now() - cached.checkedAt < CACHE_TTL_MS && canAutoUpdate) {
      memInfo = cached
      return buildSnapshot()
    }
  }

  checking = true
  lastError = null
  if (force) {
    // Allow re-showing a previously skipped version when user explicitly checks
    if (readSkippedVersionFn?.()) {
      writeSkippedVersionFn?.('')
    }
  }
  emitStatus()

  try {
    if (app.isPackaged) {
      const usedAccel = await applyAcceleratorFeed()
      try {
        await autoUpdater.checkForUpdates()
        canAutoUpdate = true
        lastError = null
        return emitStatus()
      } catch (mirrorErr) {
        if (usedAccel) {
          probeCache = { time: 0, prefix: null }
          setDirectGithubFeed()
          try {
            await autoUpdater.checkForUpdates()
            canAutoUpdate = true
            lastError = null
            return emitStatus()
          } catch {
            // Fall through to GitHub Releases API check (e.g., latest*.yml missing on older release)
          }
        }
        // Fallback: still detect latest release tag via GitHub API so user gets manual link
        canAutoUpdate = false
        const apiInfo = await fetchReleasesApiFallback(currentVersion)
        if (apiInfo) {
          lastError = null
          return emitStatus()
        }
        lastError = mapUpdaterError(mirrorErr)
        return emitStatus()
      }
    } else {
      canAutoUpdate = false
      const apiInfo = await fetchReleasesApiFallback(currentVersion)
      if (apiInfo) {
        lastError = null
        return emitStatus()
      }
      return emitStatus()
    }
  } finally {
    checking = false
    emitStatus()
  }
}

export async function downloadAppUpdate(): Promise<{ ok: boolean; error?: string }> {
  if (!app.isPackaged) {
    return { ok: false, error: '开发模式不支持应用内下载，请使用打包版本测试' }
  }
  if (!canAutoUpdate) {
    return { ok: false, error: '当前版本更新清单未就绪，请点击 Release 页手动下载' }
  }
  if (downloaded) return { ok: true }
  if (downloading) return { ok: true }

  downloading = true
  lastError = null
  downloadProgress = { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 }
  emitStatus()
  const triedAccel = usingAcceleratorFeed
  try {
    await autoUpdater.downloadUpdate()
    return { ok: true }
  } catch (err) {
    // If download failed via a mirror feed, refresh updateInfoAndProvider against direct GitHub and retry once
    if (triedAccel) {
      probeCache = { time: 0, prefix: null }
      setDirectGithubFeed()
      downloading = true
      lastError = null
      downloadProgress = { percent: 0, bytesPerSecond: 0, transferred: 0, total: 0 }
      emitStatus()
      try {
        await autoUpdater.checkForUpdates()
        await autoUpdater.downloadUpdate()
        return { ok: true }
      } catch (directErr) {
        downloading = false
        downloadProgress = null
        lastError = mapUpdaterError(directErr)
        emitStatus()
        return { ok: false, error: lastError }
      }
    }
    downloading = false
    downloadProgress = null
    lastError = mapUpdaterError(err)
    emitStatus()
    return { ok: false, error: lastError }
  }
}

export async function installAppUpdate(): Promise<{ ok: boolean; error?: string }> {
  if (!app.isPackaged) {
    return { ok: false, error: '开发模式无法执行安装重启' }
  }
  if (!downloaded) {
    return { ok: false, error: '更新包尚未下载完成' }
  }
  if (isMac()) {
    if (!lastDownloadedFile) {
      return { ok: false, error: '未找到已下载的更新包，请前往 Release 页手动安装' }
    }
    setQuittingFn?.(true)
    try {
      await installMacZipAndRelaunch(lastDownloadedFile)
      return { ok: true }
    } catch (err) {
      setQuittingFn?.(false)
      lastError = mapUpdaterError(err)
      emitStatus()
      return { ok: false, error: lastError }
    }
  }
  setQuittingFn?.(true)
  try {
    autoUpdater.quitAndInstall(false, true)
    return { ok: true }
  } catch (err) {
    setQuittingFn?.(false)
    lastError = mapUpdaterError(err)
    emitStatus()
    return { ok: false, error: lastError }
  }
}

export function skipAppUpdate(version: string): UpdateCheckInfo {
  const clean = String(version || '')
    .trim()
    .replace(/^v/i, '')
  writeSkippedVersionFn?.(clean)
  return emitStatus()
}
