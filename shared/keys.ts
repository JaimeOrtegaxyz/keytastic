// The keycap universe: every physical keycap a kit can contain.
// A keycap is identified by legend + size. Layouts only place keycaps; they never own colors.
// `inherits` is the pre-settled rule for layout-specific caps: unless a proposal colors the
// variant explicitly, it takes the color of its counterpart (a 7u spacebar follows the 6.25u one).

export type KeyKind = 'alpha' | 'num' | 'mod' | 'fn' | 'nav' | 'pad' | 'space'

export type KeyDef = {
  id: string
  label: string // "\n" separates top / bottom legend
  w: number
  h: number
  kind: KeyKind
  inherits?: string
  shape?: 'iso'
}

const defs: KeyDef[] = []
function k(id: string, label: string, kind: KeyKind, w = 1, extra: Partial<KeyDef> = {}) {
  defs.push({ id, label, w, h: 1, kind, ...extra })
}

// F row
k('esc', 'Esc', 'fn')
for (let i = 1; i <= 12; i++) k(`f${i}`, `F${i}`, 'fn')
k('f13', 'F13', 'fn', 1, { inherits: 'f12' })
k('prtsc', 'PrtSc', 'nav')
k('scrlk', 'ScrLk', 'nav')
k('pause', 'Pause', 'nav')

// Number row
k('grave', '~\n`', 'num')
const numTop = ['!', '@', '#', '$', '%', '^', '&', '*', '(', ')']
for (let i = 1; i <= 10; i++) k(String(i % 10), `${numTop[i - 1]}\n${i % 10}`, 'num')
k('minus', '_\n-', 'num')
k('equal', '+\n=', 'num')
k('bksp', 'Backspace', 'mod', 2)
k('bslash_1u', '|\n\\', 'num', 1, { inherits: 'bksp' }) // split backspace, left half
k('bksp_1u', 'Bksp', 'mod', 1, { inherits: 'bksp' }) // split backspace, right half / ortho

// Tab row
k('tab', 'Tab', 'mod', 1.5)
k('tab_1u', 'Tab', 'mod', 1, { inherits: 'tab' })
for (const c of 'qwertyuiop') k(c, c.toUpperCase(), 'alpha')
k('lbracket', '{\n[', 'alpha')
k('rbracket', '}\n]', 'alpha')
k('bslash', '|\n\\', 'mod', 1.5)
k('bksp_15', 'Bksp', 'mod', 1.5, { inherits: 'bslash' }) // HHKB backspace
k('bksp_175', 'Bksp', 'mod', 1.75, { inherits: 'bksp' }) // Minivan backspace

// Home row
k('caps', 'Caps Lock', 'mod', 1.75)
k('ctrl_175', 'Control', 'mod', 1.75, { inherits: 'caps' })
k('caps_1u', 'Esc', 'mod', 1, { inherits: 'caps' })
for (const c of 'asdfghjkl') k(c, c.toUpperCase(), 'alpha')
k('semicolon', ':\n;', 'alpha')
k('quote', '"\n\'', 'alpha')
k('enter', 'Enter', 'mod', 2.25)
k('enter_iso', 'Enter', 'mod', 1.5, { h: 2, shape: 'iso', inherits: 'enter' })
k('hash_iso', '~\n#', 'alpha', 1, { inherits: 'enter' })
k('enter_1u', 'Ent', 'mod', 1, { inherits: 'enter' })
k('enter_15', 'Enter', 'mod', 1.5, { inherits: 'enter' }) // Minivan
k('enter_15v', 'Enter', 'mod', 1, { h: 1.5, inherits: 'enter' }) // a 1.5u cap standing up, under the thumb of a split
k('caps_125', 'Caps', 'mod', 1.25, { inherits: 'caps' })

// Shift row
k('lshift', 'Shift', 'mod', 2.25)
k('lshift_125', 'Shift', 'mod', 1.25, { inherits: 'lshift' })
k('lshift_1u', 'Shift', 'mod', 1, { inherits: 'lshift' })
k('lshift_175', 'Shift', 'mod', 1.75, { inherits: 'lshift' })
k('lshift_2', 'Shift', 'mod', 2, { inherits: 'lshift' })
k('bslash_iso', '|\n\\', 'alpha', 1, { inherits: 'lshift' })
for (const c of 'zxcvbnm') k(c, c.toUpperCase(), 'alpha')
k('b_alt', 'B', 'alpha', 1, { inherits: 'b' }) // second B on Alice
k('comma', '<\n,', 'alpha')
k('period', '>\n.', 'alpha')
k('slash', '?\n/', 'alpha')
k('rshift', 'Shift', 'mod', 2.75)
k('rshift_175', 'Shift', 'mod', 1.75, { inherits: 'rshift' })
k('rshift_1u', 'Shift', 'mod', 1, { inherits: 'rshift' })
k('fn_r4', 'Fn', 'mod', 1, { inherits: 'rshift' })

// Bottom row
k('lctrl', 'Ctrl', 'mod', 1.25)
k('lmeta', 'Super', 'mod', 1.25)
k('lalt', 'Alt', 'mod', 1.25)
k('space', '', 'space', 6.25)
k('ralt', 'Alt', 'mod', 1.25)
k('rmeta', 'Super', 'mod', 1.25)
k('fn', 'Fn', 'mod', 1.25)
k('rctrl', 'Ctrl', 'mod', 1.25)
// 1.5u / 1u bottom-row variants
k('lctrl_15', 'Ctrl', 'mod', 1.5, { inherits: 'lctrl' })
k('lalt_15', 'Alt', 'mod', 1.5, { inherits: 'lalt' })
k('ralt_15', 'Alt', 'mod', 1.5, { inherits: 'ralt' })
k('rctrl_15', 'Ctrl', 'mod', 1.5, { inherits: 'rctrl' })
k('lmeta_15', 'Super', 'mod', 1.5, { inherits: 'lmeta' })
k('rmeta_15', 'Super', 'mod', 1.5, { inherits: 'rmeta' })
k('rctrl_175', 'Ctrl', 'mod', 1.75, { inherits: 'rctrl' })
k('lctrl_1u', 'Ctrl', 'mod', 1, { inherits: 'lctrl' })
k('lmeta_1u', 'Super', 'mod', 1, { inherits: 'lmeta' })
k('lalt_1u', 'Alt', 'mod', 1, { inherits: 'lalt' })
k('ralt_1u', 'Alt', 'mod', 1, { inherits: 'ralt' })
k('rmeta_1u', 'Super', 'mod', 1, { inherits: 'rmeta' })
k('fn_1u', 'Fn', 'mod', 1, { inherits: 'rmeta' })
k('rctrl_1u', 'Ctrl', 'mod', 1, { inherits: 'rctrl' })
k('lower_1u', 'Lower', 'mod', 1, { inherits: 'space' })
k('raise_1u', 'Raise', 'mod', 1, { inherits: 'space' })
// spacebars
k('space_7', '', 'space', 7, { inherits: 'space' })
k('space_6', '', 'space', 6, { inherits: 'space' })
k('space_275', '', 'space', 2.75, { inherits: 'space' })
k('space_225', '', 'space', 2.25, { inherits: 'space' })
k('space_2', '', 'space', 2, { inherits: 'space' })
k('space_15', '', 'space', 1, { h: 1.5, inherits: 'space' }) // standing up, like enter_15v
k('space_1u', '', 'space', 1, { inherits: 'space' })

// Nav cluster
k('ins', 'Ins', 'nav')
k('home', 'Home', 'nav')
k('pgup', 'PgUp', 'nav')
k('del', 'Del', 'nav')
k('end', 'End', 'nav')
k('pgdn', 'PgDn', 'nav')
k('up', '↑', 'nav')
k('left', '←', 'nav')
k('down', '↓', 'nav')
k('right', '→', 'nav')

// Numpad
k('numlock', 'Num', 'pad')
k('np_div', '/', 'pad')
k('np_mul', '*', 'pad')
k('np_sub', '-', 'pad')
for (const n of [7, 8, 9, 4, 5, 6, 1, 2, 3]) k(`np${n}`, String(n), 'pad')
k('np_add', '+', 'pad', 1, { h: 2 })
k('np_enter', 'Ent', 'pad', 1, { h: 2 })
k('np0', '0', 'pad', 2)
k('np0_1u', '0', 'pad', 1, { inherits: 'np0' })
k('np_dot', '.', 'pad')

export const KEYS: Record<string, KeyDef> = Object.fromEntries(defs.map((d) => [d.id, d]))
export const KEY_IDS = defs.map((d) => d.id)

/** [id, parent, grandparent...] following `inherits`. */
export function inheritChain(id: string): string[] {
  const chain: string[] = []
  let cur: string | undefined = id
  while (cur && KEYS[cur] && !chain.includes(cur)) {
    chain.push(cur)
    cur = KEYS[cur].inherits
  }
  return chain
}
