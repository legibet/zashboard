// Auxiliary symbol bar for the mobile terminal — key model and ANSI encoding.

const ESC = '\x1b'

export type ModState = 'off' | 'armed' | 'locked'

export interface Modifiers {
  ctrl: ModState
  alt: ModState
}

export type ModKey = keyof Modifiers

export type SpecialKeyId = 'esc' | 'tab' | 'up' | 'down' | 'left' | 'right'

export type TerminalKey =
  | { kind: 'modifier'; mod: ModKey; label: string }
  | { kind: 'special'; id: SpecialKeyId; label: string }
  | { kind: 'text'; char: string }
  | { kind: 'paste' }
  | { kind: 'divider' }

export const DEFAULT_KEYS: readonly TerminalKey[] = [
  { kind: 'special', id: 'esc', label: 'esc' },
  { kind: 'special', id: 'tab', label: 'tab' },
  { kind: 'modifier', mod: 'ctrl', label: '⌃' },
  { kind: 'modifier', mod: 'alt', label: '⌥' },
  { kind: 'divider' },
  { kind: 'special', id: 'left', label: '←' },
  { kind: 'special', id: 'up', label: '↑' },
  { kind: 'special', id: 'down', label: '↓' },
  { kind: 'special', id: 'right', label: '→' },
  { kind: 'divider' },
  { kind: 'text', char: '|' },
  { kind: 'text', char: '/' },
  { kind: 'text', char: '~' },
  { kind: 'text', char: '-' },
  { kind: 'text', char: '_' },
  { kind: 'text', char: '`' },
  { kind: 'text', char: "'" },
  { kind: 'text', char: '"' },
  { kind: 'paste' },
]

export const controlByte = (ch: string): string | null => {
  if (ch.length !== 1) return null
  if (ch === ' ') return '\x00'
  const code = ch.toUpperCase().charCodeAt(0)
  if (code >= 0x40 && code <= 0x5f) return String.fromCharCode(code & 0x1f)
  return null
}

export const encodeText = (text: string, mods: Modifiers): string => {
  let out = text
  if (mods.ctrl !== 'off' && text.length === 1) {
    const byte = controlByte(text)
    if (byte !== null) out = byte
  }
  if (mods.alt !== 'off') out = ESC + out
  return out
}

const ARROW_FINAL: Record<'up' | 'down' | 'left' | 'right', string> = {
  up: 'A',
  down: 'B',
  right: 'C',
  left: 'D',
}

// `applicationCursor` mirrors DECCKM: unmodified arrows become SS3 (`ESC O A`), as xterm sends.
export const encodeSpecial = (
  id: SpecialKeyId,
  mods: Modifiers,
  applicationCursor: boolean,
): string => {
  if (id === 'esc') return mods.alt !== 'off' ? ESC + ESC : ESC
  if (id === 'tab') return mods.alt !== 'off' ? ESC + '\t' : '\t'
  const final = ARROW_FINAL[id]
  const modCode = 1 + (mods.alt !== 'off' ? 2 : 0) + (mods.ctrl !== 'off' ? 4 : 0)
  if (modCode !== 1) return ESC + '[1;' + modCode + final
  return (applicationCursor ? ESC + 'O' : ESC + '[') + final
}

export const hasActiveModifier = (mods: Modifiers): boolean =>
  mods.ctrl !== 'off' || mods.alt !== 'off'

const nextModState = (current: ModState, doubleTap: boolean): ModState => {
  switch (current) {
    case 'off':
      return 'armed'
    case 'armed':
      return doubleTap ? 'locked' : 'off'
    case 'locked':
      return 'off'
  }
}

export const armModifier = (mods: Modifiers, which: ModKey, doubleTap: boolean): Modifiers => ({
  ...mods,
  [which]: nextModState(mods[which], doubleTap),
})

export const consumeArmed = (mods: Modifiers): Modifiers => ({
  ctrl: mods.ctrl === 'armed' ? 'off' : mods.ctrl,
  alt: mods.alt === 'armed' ? 'off' : mods.alt,
})
