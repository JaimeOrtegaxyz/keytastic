import type { Layout } from './layouts.ts'

// Which keycap a key on the typist's own keyboard is. Keyed by KeyboardEvent.code, which names the physical position
// whatever the language the keyboard types in. Each code lists the caps it can be, most usual first: a layout carries
// one of them (Backspace is a 2u cap on a TKL, a 1.5u one on an HHKB).
// Cmd and Ctrl are left out: they are held for shortcuts (⌘Z), and would paint their caps on every undo.
const CODES: Record<string, string[]> = {
  Backquote: ['grave'],
  Minus: ['minus'],
  Equal: ['equal'],
  Backspace: ['bksp', 'bksp_175', 'bksp_15', 'bksp_1u'],
  Tab: ['tab', 'tab_1u'],
  BracketLeft: ['lbracket'],
  BracketRight: ['rbracket'],
  // on an ISO board the key left of Enter reports itself as Backslash
  Backslash: ['bslash', 'bslash_1u', 'hash_iso'],
  IntlBackslash: ['bslash_iso'],
  CapsLock: ['caps', 'ctrl_175', 'caps_125', 'caps_1u'],
  Semicolon: ['semicolon'],
  Quote: ['quote'],
  Enter: ['enter', 'enter_iso', 'enter_15', 'enter_15v', 'enter_1u'],
  ShiftLeft: ['lshift', 'lshift_2', 'lshift_175', 'lshift_125', 'lshift_1u'],
  Comma: ['comma'],
  Period: ['period'],
  Slash: ['slash'],
  ShiftRight: ['rshift', 'rshift_175', 'rshift_1u'],
  AltLeft: ['lalt', 'lalt_15', 'lalt_1u'],
  Space: ['space', 'space_7', 'space_6', 'space_275', 'space_225', 'space_2', 'space_15', 'space_1u'],
  AltRight: ['ralt', 'ralt_15', 'ralt_1u'],
  PrintScreen: ['prtsc'],
  ScrollLock: ['scrlk'],
  Pause: ['pause'],
  Insert: ['ins'],
  Home: ['home'],
  PageUp: ['pgup'],
  Delete: ['del'],
  End: ['end'],
  PageDown: ['pgdn'],
  ArrowUp: ['up'],
  ArrowLeft: ['left'],
  ArrowDown: ['down'],
  ArrowRight: ['right'],
  NumLock: ['numlock'],
  NumpadDivide: ['np_div'],
  NumpadMultiply: ['np_mul'],
  NumpadSubtract: ['np_sub'],
  NumpadAdd: ['np_add'],
  NumpadEnter: ['np_enter'],
  NumpadDecimal: ['np_dot'],
}
for (const c of 'abcdefghijklmnopqrstuvwxyz') CODES[`Key${c.toUpperCase()}`] = [c]
for (let i = 0; i <= 9; i++) {
  CODES[`Digit${i}`] = [String(i)]
  CODES[`Numpad${i}`] = [`np${i}`]
}
CODES.Numpad0 = ['np0', 'np0_1u']
for (let i = 1; i <= 12; i++) CODES[`F${i}`] = [`f${i}`]
CODES.F13 = ['f13']

/** The cap on `layout` that a physical key is, or null if the layout has no such cap (or the key is not one we paint). */
export function capForCode(code: string, layout: Layout): string | null {
  const on = new Set(layout.keys.map((k) => k.id))
  return CODES[code]?.find((id) => on.has(id)) ?? null
}

/** Whether a physical key is one that can be painted at all, on some layout. */
export const paintableCode = (code: string) => code in CODES
