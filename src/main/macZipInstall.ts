// macOS self-replace installer for unsigned/ad-hoc signed ZIP updates.
// Bypasses Squirrel.Mac code-signature validation by extracting via ditto,
// stripping quarantine xattrs, atomically swapping the .app bundle with rollback,
// and relaunching after the old process exits to avoid single-instance lock races.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { app } from 'electron'

const execFileAsync = promisify(execFile)

const RELAUNCH_WAIT_MAX_ATTEMPTS = 150
const RELAUNCH_WAIT_INTERVAL_SECONDS = '0.1'

const BIN_SH = '/bin/sh'
const BIN_RM = '/bin/rm'
const BIN_DITTO = '/usr/bin/ditto'
const BIN_XATTR = '/usr/bin/xattr'
const BIN_OPEN = '/usr/bin/open'

function buildMacRelaunchScript(): string {
  return [
    'app_path="$1"',
    'old_pid="$2"',
    'backup_path="$3"',
    'staging_path="$4"',
    'i=0',
    `while [ "$i" -lt ${RELAUNCH_WAIT_MAX_ATTEMPTS} ] && kill -0 "$old_pid" 2>/dev/null; do`,
    `  sleep ${RELAUNCH_WAIT_INTERVAL_SECONDS}`,
    '  i=$((i + 1))',
    'done',
    `[ -n "$backup_path" ] && ${BIN_RM} -rf "$backup_path" 2>/dev/null || true`,
    `[ -n "$staging_path" ] && ${BIN_RM} -rf "$staging_path" 2>/dev/null || true`,
    `${BIN_OPEN} -n "$app_path"`
  ].join('\n')
}

function scheduleMacRelaunch(
  destApp: string,
  pid: number = process.pid,
  backupPath = '',
  stagingPath = ''
): void {
  const script = buildMacRelaunchScript()
  const child = spawn(
    BIN_SH,
    ['-c', script, 'vocap-relaunch', destApp, String(pid), backupPath, stagingPath],
    {
      detached: true,
      stdio: 'ignore'
    }
  )
  child.unref()
}

function currentAppBundlePath(): string {
  const bundle = path.resolve(process.execPath, '../../..')
  if (!bundle.endsWith('.app')) {
    throw new Error(`无法定位当前应用包：${bundle}`)
  }
  return bundle
}

function findAppBundle(dir: string): string | null {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.endsWith('.app')) {
      return path.join(dir, entry.name)
    }
  }
  return null
}

// Always use native /bin/rm instead of Node's fs.rm on .app bundles: Electron patches node:fs
// to treat app.asar as a virtual read-only directory, causing fs.rm to leave app.asar behind
// and later fail rename(currentApp, backup) with ENOTEMPTY.
async function removeTreeNative(target: string): Promise<void> {
  if (!target) return
  await execFileAsync(BIN_RM, ['-rf', target]).catch(() => undefined)
}

async function cleanupLegacyBackups(destDir: string, destName: string): Promise<void> {
  const legacyPrefix = `${destName}.old`
  try {
    const entries = await fsp.readdir(destDir)
    for (const name of entries) {
      if (name === legacyPrefix || name.startsWith(`${legacyPrefix}-`)) {
        await removeTreeNative(path.join(destDir, name))
      }
    }
  } catch {
    // non-fatal
  }
}

async function movePath(src: string, dest: string): Promise<void> {
  try {
    await fsp.rename(src, dest)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code !== 'EXDEV') throw err
    // Use ditto on EXDEV so symlinks, permissions, and app.asar are copied natively without Electron's fs patch.
    try {
      await execFileAsync(BIN_DITTO, [src, dest])
    } catch (copyErr) {
      await removeTreeNative(dest)
      throw copyErr
    }
    await removeTreeNative(src)
  }
}

export async function installMacZipAndRelaunch(zipPath: string): Promise<void> {
  if (!fs.existsSync(zipPath)) {
    throw new Error(`更新包不存在：${zipPath}`)
  }

  const currentApp = currentAppBundlePath()
  if (currentApp.includes('/AppTranslocation/')) {
    throw new Error('当前应用处于只读隔离目录，请先将 Vocap 拖入「应用程序」文件夹后再更新')
  }

  const destName = path.basename(currentApp)
  const destDir = path.dirname(currentApp)
  try {
    await fsp.access(destDir, fs.constants.W_OK)
  } catch {
    throw new Error(
      `当前应用目录无写入权限（${destDir}），请将 Vocap 移至「应用程序」目录或手动覆盖安装`
    )
  }

  const destApp = path.join(destDir, destName)
  const stamp = Date.now()
  const staging = path.join(app.getPath('temp'), `vocap-update-${stamp}`)
  const backup = `${currentApp}.old-${stamp}`

  await removeTreeNative(staging)
  await fsp.mkdir(staging, { recursive: true })

  let handedOffToRelaunch = false
  try {
    await execFileAsync(BIN_DITTO, ['-xk', zipPath, staging])
    const unpacked = findAppBundle(staging)
    if (!unpacked) {
      throw new Error('更新包内未找到 .app 应用包')
    }

    // Clear quarantine flag on extracted bundle so Gatekeeper allows clean relaunch
    await execFileAsync(BIN_XATTR, ['-cr', unpacked]).catch(() => undefined)

    const source = path.join(staging, destName)
    if (path.basename(unpacked) !== destName) {
      await movePath(unpacked, source)
    }
    const from = fs.existsSync(source) ? source : unpacked

    // Remove any leftover .old bundles from earlier versions before swapping
    await cleanupLegacyBackups(destDir, destName)

    await movePath(currentApp, backup)
    try {
      await movePath(from, destApp)
    } catch (swapErr) {
      // Remove any partially written destApp (e.g. mid-ditto EXDEV failure) before restoring backup
      await removeTreeNative(destApp)
      await movePath(backup, currentApp).catch(() => undefined)
      throw swapErr
    }

    // Clean staging now; let the detached relaunch script remove backup after the running process exits
    await removeTreeNative(staging)
    handedOffToRelaunch = true
    scheduleMacRelaunch(destApp, process.pid, backup, staging)
    app.quit()
  } finally {
    if (!handedOffToRelaunch) {
      await removeTreeNative(staging)
    }
  }
}
