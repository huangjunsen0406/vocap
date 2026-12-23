// Cross-device local sync engine supporting WebDAV (Jianguoyun / Alist / Nextcloud) and Sync Folders (iCloud / OneDrive / Dropbox).
import fs from 'node:fs'
import path from 'node:path'
import type { LocalSyncConfig, LocalSyncResult, LocalSyncStatus } from '@shared/types'
import { deleteSecret, readSecretString, writeSecretString } from '../../secretStorage'

const DEFAULT_SYNC_FILE = 'vocap-sync.json'

export class LocalSyncService {
  private syncInFlight: Promise<LocalSyncResult> | null = null

  getPassword(): string {
    return (readSecretString('webdav') || '').trim()
  }

  setPassword(password: string): LocalSyncStatus {
    const clean = password.trim()
    if (!clean) {
      deleteSecret('webdav')
      return this.getStatus()
    }
    writeSecretString('webdav', clean)
    return this.getStatus()
  }

  getStatus(): LocalSyncStatus {
    const pw = this.getPassword()
    return {
      hasPassword: pw.length > 0,
      passwordMask: pw.length >= 4 ? `${pw.slice(0, 2)}••••${pw.slice(-2)}` : pw ? '••••' : ''
    }
  }

  private buildWebdavFileUrl(cfg: LocalSyncConfig): string {
    const base = String(cfg.webdavUrl || '')
      .trim()
      .replace(/\/+$/, '')
    if (!base) throw new Error('请先填写 WebDAV 服务器地址')
    const fn = String(cfg.webdavFile || DEFAULT_SYNC_FILE)
      .trim()
      .replace(/^\/+/, '')
    return `${base}/${encodeURIComponent(fn)}`
  }

  private authHeader(user: string, password: string): Record<string, string> {
    const token = Buffer.from(`${user}:${password}`, 'utf8').toString('base64')
    return {
      Authorization: `Basic ${token}`,
      'User-Agent': 'Vocap/1.3'
    }
  }

  async testWebdav(
    cfg: LocalSyncConfig,
    overridePassword?: string
  ): Promise<{ ok: boolean; message: string }> {
    const url = String(cfg.webdavUrl || '').trim()
    const user = String(cfg.webdavUser || '').trim()
    const pass = (overridePassword?.trim() || this.getPassword()).trim()
    if (!url || !user || !pass) {
      return { ok: false, message: '请先填写 WebDAV 地址、用户名和应用密码' }
    }
    try {
      const headers = this.authHeader(user, pass)
      // Try PROPFIND Depth 0 first, fall back to OPTIONS / GET
      let res = await fetch(url, {
        method: 'PROPFIND',
        headers: { ...headers, Depth: '0' },
        signal: AbortSignal.timeout(10_000)
      })
      if (res.status === 405 || res.status === 501) {
        res = await fetch(url, {
          method: 'OPTIONS',
          headers,
          signal: AbortSignal.timeout(10_000)
        })
      }
      if (res.status === 401 || res.status === 403) {
        return { ok: false, message: `认证失败（HTTP ${res.status}），请检查用户名或应用专用密码` }
      }
      if (res.status === 404) {
        // Directory doesn't exist yet -> try MKCOL
        const mk = await fetch(url, {
          method: 'MKCOL',
          headers,
          signal: AbortSignal.timeout(10_000)
        })
        if (mk.ok || mk.status === 201 || mk.status === 405) {
          return { ok: true, message: 'WebDAV 连接成功，已自动创建同步目录' }
        }
        return { ok: false, message: `目录不存在且创建失败（HTTP ${mk.status}）` }
      }
      if (res.ok || res.status === 207) {
        return { ok: true, message: 'WebDAV 连接测试通过' }
      }
      return { ok: false, message: `服务器响应异常（HTTP ${res.status}）` }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  }

  async syncBidirectional(
    cfg: LocalSyncConfig,
    mergeRemote: (payload: Record<string, unknown>) => {
      importedBooks: number
      mergedProgress: number
      mergedDays: number
    },
    exportLocal: () => Record<string, unknown>
  ): Promise<LocalSyncResult> {
    if (this.syncInFlight) return this.syncInFlight
    const task = (async (): Promise<LocalSyncResult> => {
      if (cfg.mode === 'folder') {
        return this.syncWithFolder(cfg, mergeRemote, exportLocal)
      }
      if (cfg.mode === 'webdav') {
        return this.syncWithWebdav(cfg, mergeRemote, exportLocal)
      }
      return { ok: false, error: '请先选择 WebDAV 或本地同步文件夹模式' }
    })()
    this.syncInFlight = task
    try {
      return await task
    } finally {
      if (this.syncInFlight === task) {
        this.syncInFlight = null
      }
    }
  }

  private async syncWithFolder(
    cfg: LocalSyncConfig,
    mergeRemote: (payload: Record<string, unknown>) => {
      importedBooks: number
      mergedProgress: number
      mergedDays: number
    },
    exportLocal: () => Record<string, unknown>
  ): Promise<LocalSyncResult> {
    const dir = String(cfg.folderPath || '').trim()
    if (!dir) return { ok: false, error: '请先选择同步文件夹（如 iCloud Drive / OneDrive）' }
    try {
      fs.mkdirSync(dir, { recursive: true })
      const target = path.join(dir, DEFAULT_SYNC_FILE)
      let merged = { importedBooks: 0, mergedProgress: 0, mergedDays: 0 }

      if (fs.existsSync(target)) {
        const raw = fs.readFileSync(target, 'utf8').trim()
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, unknown>
          merged = mergeRemote(parsed)
        }
      }

      const fresh = exportLocal()
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(tmp, `${JSON.stringify(fresh, null, 2)}\n`, 'utf8')
      fs.renameSync(tmp, target)
      const now = Date.now()
      return {
        ok: true,
        lastSyncAt: now,
        importedBooks: merged.importedBooks,
        mergedProgress: merged.mergedProgress,
        mergedDays: merged.mergedDays,
        message: `目录同步完成（合并 ${merged.importedBooks} 本新书 / ${merged.mergedProgress} 条进度 / ${merged.mergedDays} 天统计）`
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  private async syncWithWebdav(
    cfg: LocalSyncConfig,
    mergeRemote: (payload: Record<string, unknown>) => {
      importedBooks: number
      mergedProgress: number
      mergedDays: number
    },
    exportLocal: () => Record<string, unknown>
  ): Promise<LocalSyncResult> {
    const user = String(cfg.webdavUser || '').trim()
    const pass = this.getPassword()
    if (!cfg.webdavUrl?.trim() || !user || !pass) {
      return { ok: false, error: '请先完善 WebDAV 地址、用户名与密码' }
    }

    try {
      const headers = this.authHeader(user, pass)
      const fileUrl = this.buildWebdavFileUrl(cfg)
      let merged = { importedBooks: 0, mergedProgress: 0, mergedDays: 0 }

      // 1. Pull remote snapshot if it exists
      const getRes = await fetch(fileUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(20_000)
      })
      if (getRes.status === 401 || getRes.status === 403) {
        return { ok: false, error: `WebDAV 认证失败（HTTP ${getRes.status}）` }
      }
      if (getRes.ok) {
        const text = (await getRes.text()).trim()
        if (text) {
          const remote = JSON.parse(text) as Record<string, unknown>
          merged = mergeRemote(remote)
        }
      } else if (getRes.status !== 404) {
        return { ok: false, error: `拉取远端同步文件失败（HTTP ${getRes.status}）` }
      }

      // 2. Push merged snapshot back to WebDAV (auto-create parent dir on 404/409)
      const body = `${JSON.stringify(exportLocal(), null, 2)}\n`
      let putRes = await fetch(fileUrl, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
        body,
        signal: AbortSignal.timeout(30_000)
      })
      if (putRes.status === 404 || putRes.status === 409) {
        const dirUrl = String(cfg.webdavUrl).trim().replace(/\/+$/, '')
        await fetch(dirUrl, {
          method: 'MKCOL',
          headers,
          signal: AbortSignal.timeout(10_000)
        }).catch(() => {})
        putRes = await fetch(fileUrl, {
          method: 'PUT',
          headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
          body,
          signal: AbortSignal.timeout(30_000)
        })
      }
      if (!putRes.ok && putRes.status !== 201 && putRes.status !== 204) {
        return { ok: false, error: `上传 WebDAV 失败（HTTP ${putRes.status}）` }
      }

      const now = Date.now()
      return {
        ok: true,
        lastSyncAt: now,
        importedBooks: merged.importedBooks,
        mergedProgress: merged.mergedProgress,
        mergedDays: merged.mergedDays,
        message: `WebDAV 双向同步成功（合并 ${merged.importedBooks} 本新书 / ${merged.mergedProgress} 条进度 / ${merged.mergedDays} 天统计）`
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }
}
