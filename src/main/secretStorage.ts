// Unified secret storage for Vocap (session, AI key, TTS key, WebDAV password).
// On Windows/Linux and Developer-ID-signed macOS builds, delegates to Electron's safeStorage.
// On ad-hoc signed / unsigned macOS builds, avoids macOS Keychain ("Vocap Safe Storage") because
// ad-hoc builds bind Keychain ACLs to each build's cdhash and would re-prompt on every update.
// Instead, stores secrets in 0600 AES-256-GCM files (with one-time migration from legacy .enc)
// and disables Chromium's Keychain access via --use-mock-keychain once no legacy .enc remains.
import { app, safeStorage } from 'electron'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export type SecretSlot = 'session' | 'ai' | 'tts' | 'webdav'

interface SlotFiles {
  legacyEnc: string
  legacyPlain?: string
  localEnc: string
  allowInlinePlainPrefix?: boolean
}

const SLOTS: Record<SecretSlot, SlotFiles> = {
  session: {
    legacyEnc: 'session.enc',
    legacyPlain: 'session.json',
    localEnc: 'session.local.enc'
  },
  ai: {
    legacyEnc: 'ai-secret.enc',
    legacyPlain: 'ai-secret.json',
    localEnc: 'ai-secret.local.enc'
  },
  tts: {
    legacyEnc: 'tts-secret.enc',
    legacyPlain: 'tts-secret.json',
    localEnc: 'tts-secret.local.enc'
  },
  webdav: {
    legacyEnc: 'webdav-secret.enc',
    localEnc: 'webdav-secret.local.enc',
    allowInlinePlainPrefix: true
  }
}

const LOCAL_KEY_FILE = '.local-keystore'
const MAGIC = Buffer.from('VCP1', 'ascii')

let avoidKeychainCache: boolean | null = null
let cachedLocalKey: Buffer | null = null

function userDataFile(name: string): string {
  return path.join(app.getPath('userData'), name)
}

function writeFileSecureAtomic(targetPath: string, data: Buffer | string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  try {
    if (typeof data === 'string') {
      fs.writeFileSync(tmpPath, data, { encoding: 'utf8', mode: 0o600 })
    } else {
      fs.writeFileSync(tmpPath, data, { mode: 0o600 })
    }
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(tmpPath, 0o600)
      } catch {
        // ignore chmod failures on restricted FS
      }
    }
    fs.renameSync(tmpPath, targetPath)
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      // ignore
    }
    throw err
  }
}

function unlinkQuiet(filePath: string | undefined): void {
  if (!filePath) return
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
  } catch {
    // ignore
  }
}

export function shouldAvoidMacKeychain(): boolean {
  if (avoidKeychainCache !== null) return avoidKeychainCache
  if (process.platform !== 'darwin') {
    avoidKeychainCache = false
    return false
  }
  if (!app.isPackaged) {
    avoidKeychainCache = true
    return true
  }
  try {
    const bundlePath = path.resolve(process.execPath, '../../..')
    const res = spawnSync('/usr/bin/codesign', ['-dv', bundlePath], {
      encoding: 'utf8',
      timeout: 3000
    })
    const info = `${res.stdout || ''}\n${res.stderr || ''}`
    // Only Apple Developer ID / Mac App Store certs preserve Keychain "Always Allow" across updates.
    const hasStableAppleCert =
      /Authority=Developer ID Application:|Authority=Apple Distribution:/i.test(info)
    avoidKeychainCache = !hasStableAppleCert
  } catch {
    avoidKeychainCache = true
  }
  return avoidKeychainCache
}

function hasPendingLegacyKeychainFile(): boolean {
  for (const slot of Object.values(SLOTS)) {
    const p = userDataFile(slot.legacyEnc)
    if (!fs.existsSync(p)) continue
    if (slot.allowInlinePlainPrefix) {
      try {
        const raw = fs.readFileSync(p, 'utf8')
        if (raw.startsWith('PLAIN:')) continue
      } catch {
        // treat as binary keychain blob
      }
    }
    return true
  }
  return false
}

// Must be called BEFORE app.whenReady() (right after app.setPath('userData', ...)).
export function configureMacKeychainPolicyBeforeReady(): void {
  if (!shouldAvoidMacKeychain()) return
  if (!hasPendingLegacyKeychainFile()) {
    app.commandLine.appendSwitch('use-mock-keychain')
  }
}

function getOrCreateLocalKey(): Buffer {
  if (cachedLocalKey) return cachedLocalKey
  const keyPath = userDataFile(LOCAL_KEY_FILE)
  if (fs.existsSync(keyPath)) {
    try {
      const raw = fs.readFileSync(keyPath)
      if (raw.length === 32) {
        cachedLocalKey = raw
        return raw
      }
    } catch {
      // fall through and regenerate
    }
  }
  const key = crypto.randomBytes(32)
  writeFileSecureAtomic(keyPath, key)
  cachedLocalKey = key
  return key
}

function encryptLocal(plain: string): Buffer {
  const key = getOrCreateLocalKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([MAGIC, iv, tag, enc])
}

function decryptLocal(buf: Buffer): string | null {
  if (buf.length < MAGIC.length + 12 + 16) return null
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) return null
  const keyPath = userDataFile(LOCAL_KEY_FILE)
  if (!cachedLocalKey && !fs.existsSync(keyPath)) return null
  try {
    const key = getOrCreateLocalKey()
    const iv = buf.subarray(MAGIC.length, MAGIC.length + 12)
    const tag = buf.subarray(MAGIC.length + 12, MAGIC.length + 28)
    const enc = buf.subarray(MAGIC.length + 28)
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

function readLegacyKeychainValue(slot: SlotFiles): string | null {
  const encPath = userDataFile(slot.legacyEnc)
  if (!fs.existsSync(encPath)) return null
  try {
    const raw = fs.readFileSync(encPath)
    if (slot.allowInlinePlainPrefix) {
      const asText = raw.toString('utf8')
      if (asText.startsWith('PLAIN:')) {
        return asText.slice(6)
      }
    }
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(raw)
    }
  } catch {
    // Do NOT interpret binary ciphertext as plaintext
  }
  return null
}

// Call once inside app.whenReady() before stores load.
// Migrates any legacy macOS Keychain .enc files into local 0600 AES-256-GCM files so future
// updates never prompt for "Vocap Safe Storage" again.
export function migrateLegacyMacKeychainSecrets(): void {
  if (!shouldAvoidMacKeychain()) return
  for (const [name, slot] of Object.entries(SLOTS) as Array<[SecretSlot, SlotFiles]>) {
    const encPath = userDataFile(slot.legacyEnc)
    const localPath = userDataFile(slot.localEnc)
    if (!fs.existsSync(encPath)) continue
    // If local encrypted copy already exists, simply remove the stale legacy keychain file
    if (fs.existsSync(localPath)) {
      unlinkQuiet(encPath)
      continue
    }
    const val = readLegacyKeychainValue(slot)
    if (val !== null) {
      writeSecretString(name, val)
      unlinkQuiet(encPath)
    }
  }
}

export function readSecretString(name: SecretSlot): string | null {
  const slot = SLOTS[name]
  const localPath = userDataFile(slot.localEnc)
  const encPath = userDataFile(slot.legacyEnc)
  const plainPath = slot.legacyPlain ? userDataFile(slot.legacyPlain) : undefined

  if (shouldAvoidMacKeychain()) {
    if (fs.existsSync(localPath)) {
      try {
        const val = decryptLocal(fs.readFileSync(localPath))
        if (val !== null) return val
      } catch {
        // fall through
      }
    }
    if (fs.existsSync(encPath)) {
      const val = readLegacyKeychainValue(slot)
      if (val !== null) {
        writeSecretString(name, val)
        unlinkQuiet(encPath)
        return val
      }
    }
    if (plainPath && fs.existsSync(plainPath)) {
      try {
        const val = fs.readFileSync(plainPath, 'utf8')
        if (val) {
          writeSecretString(name, val)
          unlinkQuiet(plainPath)
          return val
        }
      } catch {
        // ignore
      }
    }
    return null
  }

  // Standard path (Windows DPAPI / Linux keyring / Developer-ID signed macOS)
  if (fs.existsSync(encPath)) {
    const val = readLegacyKeychainValue(slot)
    if (val !== null) return val
  }

  if (fs.existsSync(localPath)) {
    try {
      const val = decryptLocal(fs.readFileSync(localPath))
      if (val !== null) {
        if (safeStorage.isEncryptionAvailable()) {
          writeSecretString(name, val)
        }
        return val
      }
    } catch {
      // ignore
    }
  }

  if (plainPath && fs.existsSync(plainPath)) {
    try {
      const val = fs.readFileSync(plainPath, 'utf8')
      if (val && safeStorage.isEncryptionAvailable()) {
        writeSecretString(name, val)
      }
      return val || null
    } catch {
      // ignore
    }
  }

  return null
}

export function writeSecretString(name: SecretSlot, value: string): void {
  const slot = SLOTS[name]
  const localPath = userDataFile(slot.localEnc)
  const encPath = userDataFile(slot.legacyEnc)
  const plainPath = slot.legacyPlain ? userDataFile(slot.legacyPlain) : undefined

  if (!value) {
    deleteSecret(name)
    return
  }

  if (shouldAvoidMacKeychain()) {
    writeFileSecureAtomic(localPath, encryptLocal(value))
    unlinkQuiet(encPath)
    unlinkQuiet(plainPath)
    return
  }

  try {
    if (safeStorage.isEncryptionAvailable()) {
      writeFileSecureAtomic(encPath, safeStorage.encryptString(value))
      unlinkQuiet(localPath)
      unlinkQuiet(plainPath)
      return
    }
  } catch {
    // fall back to local encrypted 0600 storage
  }

  // Fallback when OS keyring is unavailable: write local AES-256-GCM 0600 file and remove stale .enc
  // so an outdated .enc can never shadow the newly saved secret later.
  writeFileSecureAtomic(localPath, encryptLocal(value))
  unlinkQuiet(encPath)
  unlinkQuiet(plainPath)
}

export function deleteSecret(name: SecretSlot): void {
  const slot = SLOTS[name]
  unlinkQuiet(userDataFile(slot.localEnc))
  unlinkQuiet(userDataFile(slot.legacyEnc))
  if (slot.legacyPlain) unlinkQuiet(userDataFile(slot.legacyPlain))
}
