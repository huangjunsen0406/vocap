import type { StudyKeyAction, StudyKeyPreset, StudyKeybindings } from '@shared/types'

export const STUDY_KEY_PRESETS: Record<
  Exclude<StudyKeyPreset, 'custom'>,
  { label: string; desc: string; bindings: StudyKeybindings }
> = {
  default: {
    label: 'Vocap 默认方案',
    desc: '1-4 标记 · Space 揭晓/发音 · ←/→ 切词 · S 收藏',
    bindings: {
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
  },
  mobile: {
    label: '移动端键位方案 (Q/W/E)',
    desc: 'Q 认识 · W 模糊 · E 不认识 · ⌫ 标熟 · P 发音 · C 收藏 · S 例句 · Space 看答案/下一词 · Alt+Space 上一词 · J/K 切卡片',
    bindings: {
      preset: 'mobile',
      known: 'Backspace',
      familiar: 'Q',
      fuzzy: 'W',
      unknown: 'E',
      pronounce: 'P',
      next: 'Space',
      prev: 'Alt+Space',
      fav: 'C',
      toggleExamples: 'S',
      prevTab: 'J',
      nextTab: 'K',
      openWalkman: ''
    }
  }
}

export const STUDY_KEY_ACTIONS: Array<{
  action: StudyKeyAction
  label: string
  hint: string
}> = [
  { action: 'familiar', label: '标记「认识」', hint: '加入 1 天后复习' },
  { action: 'fuzzy', label: '标记「模糊」', hint: '稍后巩固重练' },
  { action: 'unknown', label: '标记「不认识」', hint: '加入队尾重练' },
  { action: 'known', label: '标记「熟」', hint: '标熟（+7 天）' },
  { action: 'pronounce', label: '播放单词发音', hint: '默认方案中 Space 兼顾回忆揭晓' },
  { action: 'next', label: '下一词 / 看答案', hint: '回忆未揭晓时先看答案，否则切下一词' },
  { action: 'prev', label: '返回上一词', hint: '回到前一个单词（支持 Alt+Space）' },
  { action: 'fav', label: '收藏 / 取消收藏', hint: '切换星标收藏' },
  { action: 'toggleExamples', label: '打开 / 关闭例句', hint: '在「例句」与「释义」Tab 间切换' },
  { action: 'prevTab', label: '向左切换详情卡', hint: '释义 / 例句 / 词组 / 易混 / AI 精讲' },
  { action: 'nextTab', label: '向右切换详情卡', hint: '释义 / 例句 / 词组 / 易混 / AI 精讲' },
  { action: 'openWalkman', label: '开启随身听', hint: '在学习卡内一键切入随身听并开始播放' }
]

const IGNORED_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
  'Tab'
])

/**
 * Normalizes a DOM KeyboardEvent into a cross-platform key token using `ev.code`
 * so macOS Option+Space (which yields NBSP in ev.key) and Chinese IME stay reliable.
 */
export function eventToKeyToken(ev: KeyboardEvent): string | null {
  if (ev.metaKey || ev.ctrlKey) return null
  if (IGNORED_CODES.has(ev.code)) return null

  let base: string
  if (ev.code === 'Space') base = 'Space'
  else if (ev.code === 'Backspace') base = 'Backspace'
  else if (ev.code === 'Delete') base = 'Delete'
  else if (ev.code === 'Enter' || ev.code === 'NumpadEnter') base = 'Enter'
  else if (ev.code === 'ArrowLeft') base = 'ArrowLeft'
  else if (ev.code === 'ArrowRight') base = 'ArrowRight'
  else if (ev.code === 'ArrowUp') base = 'ArrowUp'
  else if (ev.code === 'ArrowDown') base = 'ArrowDown'
  else if (/^Key[A-Z]$/.test(ev.code)) base = ev.code.slice(3)
  else if (/^Digit[0-9]$/.test(ev.code)) base = ev.code.slice(5)
  else if (/^Numpad[0-9]$/.test(ev.code)) base = ev.code.slice(6)
  else if (ev.code === 'Minus') base = '-'
  else if (ev.code === 'Equal') base = '='
  else if (ev.code === 'BracketLeft') base = '['
  else if (ev.code === 'BracketRight') base = ']'
  else if (ev.code === 'Semicolon') base = ';'
  else if (ev.code === 'Quote') base = "'"
  else if (ev.code === 'Comma') base = ','
  else if (ev.code === 'Period') base = '.'
  else if (ev.code === 'Slash') base = '/'
  else return null

  return ev.altKey ? `Alt+${base}` : base
}

export function normalizeKeybindings(raw?: Partial<StudyKeybindings> | null): StudyKeybindings {
  return {
    ...STUDY_KEY_PRESETS.default.bindings,
    ...(raw || {})
  }
}

export function matchActionForToken(token: string, kb: StudyKeybindings): StudyKeyAction | null {
  if (!token) return null
  const actions: StudyKeyAction[] = [
    'known',
    'familiar',
    'fuzzy',
    'unknown',
    'pronounce',
    'next',
    'prev',
    'fav',
    'toggleExamples',
    'prevTab',
    'nextTab',
    'openWalkman'
  ]
  for (const act of actions) {
    if (kb[act] && kb[act] === token) return act
  }
  // Cross-platform Mac Delete (= Backspace) <-> Windows Delete convenience alias
  if (token === 'Delete' || token === 'Backspace') {
    const alt = token === 'Delete' ? 'Backspace' : 'Delete'
    for (const act of actions) {
      if (kb[act] === alt) return act
    }
  }
  return null
}

export function findKeyConflicts(kb: StudyKeybindings): Record<StudyKeyAction, boolean> {
  const counts = new Map<string, number>()
  const actions = STUDY_KEY_ACTIONS.map((a) => a.action)
  for (const act of actions) {
    const k = kb[act]
    if (!k) continue
    counts.set(k, (counts.get(k) || 0) + 1)
  }
  const out = {} as Record<StudyKeyAction, boolean>
  for (const act of actions) {
    const k = kb[act]
    out[act] = !!k && (counts.get(k) || 0) > 1
  }
  return out
}

export function formatKeyLabel(token: string, isMac = false, compact = false): string {
  if (!token) return compact ? '' : '未绑定'
  const hasAlt = token.startsWith('Alt+')
  const base = hasAlt ? token.slice(4) : token
  const altPrefix = hasAlt ? (isMac ? '⌥' : 'Alt+') : ''

  const mapCompact: Record<string, string> = {
    Space: '␣',
    Backspace: '⌫',
    Delete: 'Del',
    Enter: '↵',
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓'
  }
  const mapFull: Record<string, string> = {
    Space: 'Space',
    Backspace: isMac ? '⌫ Delete' : 'Backspace',
    Delete: 'Delete',
    Enter: 'Enter',
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓'
  }
  const table = compact ? mapCompact : mapFull
  return `${altPrefix}${table[base] || base}`
}

/**
 * Converts a DOM KeyboardEvent (requiring at least one modifier key) into an Electron globalShortcut accelerator.
 */
export function eventToGlobalAccelerator(ev: KeyboardEvent): string | null {
  if (IGNORED_CODES.has(ev.code)) return null
  const hasPrimary = ev.metaKey || ev.ctrlKey
  const hasAlt = ev.altKey
  const hasShift = ev.shiftKey
  if (!hasPrimary && !hasAlt) return null

  let key: string | null = null
  if (ev.code === 'Space') key = 'Space'
  else if (/^Key[A-Z]$/.test(ev.code)) key = ev.code.slice(3)
  else if (/^Digit[0-9]$/.test(ev.code)) key = ev.code.slice(5)
  else if (/^F([1-9]|1[0-2])$/.test(ev.code)) key = ev.code
  else if (ev.code === 'ArrowLeft') key = 'Left'
  else if (ev.code === 'ArrowRight') key = 'Right'
  else if (ev.code === 'ArrowUp') key = 'Up'
  else if (ev.code === 'ArrowDown') key = 'Down'
  else if (ev.code === 'Minus') key = '-'
  else if (ev.code === 'Equal') key = '='
  else if (ev.code === 'BracketLeft') key = '['
  else if (ev.code === 'BracketRight') key = ']'
  else if (ev.code === 'Backquote') key = '`'
  if (!key) return null

  const parts: string[] = []
  if (hasPrimary) parts.push('CommandOrControl')
  if (hasAlt) parts.push('Alt')
  if (hasShift) parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}

export function formatGlobalAccelerator(accel: string | undefined, isMac = false): string {
  const raw = (accel || '').trim()
  if (!raw) return '未设置'
  const parts = raw.split('+').filter(Boolean)
  if (isMac) {
    return parts
      .map((p) => {
        if (p === 'CommandOrControl' || p === 'Command' || p === 'Cmd' || p === 'Meta') return '⌘'
        if (p === 'Control' || p === 'Ctrl') return '⌃'
        if (p === 'Alt' || p === 'Option') return '⌥'
        if (p === 'Shift') return '⇧'
        if (p === 'Left') return '←'
        if (p === 'Right') return '→'
        if (p === 'Up') return '↑'
        if (p === 'Down') return '↓'
        return p
      })
      .join('')
  }
  return parts
    .map((p) => {
      if (p === 'CommandOrControl') return 'Ctrl'
      if (p === 'Left') return '←'
      if (p === 'Right') return '→'
      if (p === 'Up') return '↑'
      if (p === 'Down') return '↓'
      return p
    })
    .join('+')
}
