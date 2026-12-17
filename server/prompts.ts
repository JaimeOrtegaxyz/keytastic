import { KEYS, KEY_IDS } from '../shared/keys.ts'
import { LAYOUT_BY_ID } from '../shared/layouts.ts'
import { MAKER_BY_ID } from '../shared/stock.ts'
import { getSettings } from './store.ts'

const CH = 8 // characters per 1u in the ASCII map

/** Proportional ASCII map of a layout: 8 characters per unit, so stagger and wide keys are visible. */
export function asciiMap(layoutId: string): string {
  const layout = LAYOUT_BY_ID[layoutId]
  const rows = new Map<number, string[]>()
  for (const key of layout.keys) {
    if (key.r) continue
    const line = rows.get(key.y) ?? Array(Math.round(layout.width * CH)).fill(' ')
    const start = Math.round(key.x * CH)
    const len = Math.round(key.w * CH)
    const cell = '[' + key.id.slice(0, len - 2).padEnd(len - 2, ' ') + ']'
    for (let i = 0; i < len; i++) line[start + i] = cell[i]
    rows.set(key.y, line)
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l.join('').trimEnd()).join('\n')
}

/** Exact ids with centre x per row. */
export function keyTable(layoutId: string): string {
  const layout = LAYOUT_BY_ID[layoutId]
  const rows = new Map<number, string[]>()
  for (const key of [...layout.keys].sort((a, b) => a.x - b.x)) {
    const cx = (key.x + key.w / 2).toFixed(2).replace(/\.?0+$/, '')
    const item = key.w === 1 && key.h === 1 ? `${key.id}@${cx}` : `${key.id}@${cx}(${key.h > 1 ? `${key.w}x${key.h}` : key.w + 'u'})`
    rows.set(key.y, [...(rows.get(key.y) ?? []), item])
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([y, items]) => `y=${y}: ${items.join(' ')}`).join('\n')
}

const variantList = KEY_IDS.filter((id) => KEYS[id].inherits).map((id) => `${id}→${KEYS[id].inherits}`).join(', ')

export const SCHEMA = `{
  "name": "short catchy set name",
  "concept": "one sentence: what it depicts and how the keys make it read (e.g. 'eyes on 3/4 and -/=, nose on G/H, spacebar is the mouth')",
  "palette": [ { "id": "y", "name": "Yellow", "hex": "#F2CB1D", "legend": "#2B2B2B" } ],
  "base": "y",
  "groups": [ { "color": "k", "keys": ["3", "4", "minus", "equal", "g", "h", "space"] } ],
  "addons": [ { "name": "Tears", "note": "blue tears under the eyes", "groups": [ { "color": "b", "keys": ["e", "r"] } ] } ],
  "case": "#E8E4DA"
}`

/** What the brief says about makers' stock colours, by the generation setting. Nothing when colours are free. */
function stockBrief(): string {
  const { mode, maker: id } = getSettings().colors
  const maker = MAKER_BY_ID[id] ?? MAKER_BY_ID.gmk
  if (mode === 'free') return ''
  const list = maker.colors.map((c) => `${c.code} ${c.hex}`).join(', ')
  if (mode === 'stock')
    return `STOCK COLOURS ONLY
Every cap colour, legend colour and the case-flattering palette must be one of ${maker.name}'s stock plastics, with its exact hex. Name each palette colour after what it depicts, and put the stock code in brackets (e.g. "Fur (CV)").
${list}

`
  return `STOCK COLOURS
${maker.name} keeps these plastics in stock (code and approximate hex): ${list}
Build the palette from them wherever one serves the picture, using its exact hex and putting its code in the colour's name in brackets (e.g. "Fur (CV)"): a set made only of stock colours can be run in smaller numbers. A custom colour is still allowed where no stock one does the job (an exact skin tone, a fruit's flesh, a mascot's signature colour) and the picture is clearly better for it. ${maker.custom} So use one or two at most, and only where they carry the image. Legends are plastic too: pick their colours the same way.

`
}

export function craftBrief(focus: string): string {
  const focusLayout = LAYOUT_BY_ID[focus] ?? LAYOUT_BY_ID.tkl
  const small = !focusLayout.keys.some((k) => k.id === '2') // no number row
  return `You design "picture" keycap sets for mechanical keyboards: sets where differently coloured keycaps, seen from above, combine into an abstract image. Real examples of the genre:
- GMK Greg: a yellow dog's face. Two white patches around the eyes (blocks of white keys on the left and right of the top rows), black eyes (3,4 and -,=), black nose (G,H plus B below), black whisker dots, black spacebar + alts as the mouth.
- Domikey Watermelon: concentric bands. Dark green modifiers outside, a ring of light green rind, pink flesh across the alphas, a few scattered single black keys as seeds.
- DCS Clown: white face, red hair at the outer corners, black eye blocks, blue accents, red nose at the centre (G/H area), black spacebar as the mouth.

THE MEDIUM
- The canvas is a keyboard. Its "pixels" are keycaps: about 15 columns by 5-6 rows, staggered, with wide keys at the edges and one very wide spacebar. Wide keys are wide pixels: use them deliberately (spacebar = mouth, ground, horizon, plate; shifts/enter/backspace = bands, borders, hair, rind).
- Abstraction beats detail. Reduce the subject to its 2-4 most recognisable features and exaggerate them. Big contiguous colour blobs read; scattered single keys only read as dots (eyes, seeds, stars, buttons).
- Colours are manufacturing cost. Aim for 3-4 colours in the base kit, 5 at most. Every colour must earn its place.
- One physical kit: each keycap id has exactly ONE colour. Layouts are just subsets of the same caps.

THE CANVAS (TKL, coordinates in key units, x grows right, y grows down)
Proportional map (8 characters = 1 unit):
${asciiMap('tkl')}

Exact key ids with centre x, by row:
${keyTable('tkl')}

Numpad key ids (full-size only, to the right of the nav cluster): numlock np_div np_mul np_sub np7 np8 np9 np_add np4 np5 np6 np1 np2 np3 np_enter np0 np_dot

CENTRE LINES. The main block is 15 units wide, so its geometric centre is x=7.5: the middle of key 7, the y|u boundary, a quarter unit right of h's centre, a quarter unit right of the b|n boundary. The spacebar is NOT centred in the block: it spans x 3.75-10 (centre 6.875). Classic sets therefore use a \"spine\" slightly left of centre that lines up with the spacebar: the 6|7 boundary (x=7), t|y (6.5), g|h (6.75), the b key (centre 6.75). Pick ONE axis per design and keep every row's features within a quarter unit of it: the spine when the spacebar is a centred feature such as a mouth, the geometric centre when the picture should sit centred in the case.

LAYOUT SUBSETS (same caps, fewer of them)
- 60% and HHKB: only the five main rows (number row to bottom row). No F row, no nav cluster. On 60% the top-left key is esc, not grave.
- 65%: the 60% block plus a right-hand column (del, pgup, pgdn, end) and the arrows.
- 75%: 65% plus the F row directly above.
- 40%: only the tab / caps / shift / bottom rows. No number row, no [ ] \\ ' keys.
- Full-size: TKL plus numpad.
So: the picture MUST read on the five main rows alone (60%). The F row, nav cluster and numpad may extend it (ears, sky, hair, background, a secondary motif) but must never carry an essential feature.${small ? `\nThis idea is composed for a 40% board: put the whole picture inside the tab/caps/shift/bottom rows (keys q-p, a-l, z-m, comma, period and the modifiers around them). Larger layouts then show it with extra background around.` : ''}

VARIANT CAPS
Layout-specific caps follow their counterpart automatically (variant→counterpart): ${variantList}.
Only list a variant cap in a group if it should differ from its counterpart.

LEGENDS
Each palette colour has a legend colour ("legend": "#hex") or blank caps ("legend": null). Pick legends with low-to-medium contrast when legends would fight the picture, or null for a colour group that should be a pure pixel.

${stockBrief()}ADD-ON KITS
0-3 optional kits that swap a few keys to change the picture's expression or add detail (tears, blush, a tongue, a second eye colour, seeds, a seasonal variant). An add-on may use a palette colour that the base kit does not use. Each should be a small number of keys.

OUTPUT FORMAT
Each design is a JSON object of this shape (every key not listed in a group gets the "base" colour):
${SCHEMA}
Use only key ids that appear above. "case" is a keyboard case colour that flatters the set.`
}

export function designPrompt(o: { subject: string; variants: number; focus: string; images: string[] }): string {
  const img = o.images.length
    ? `\n\nREFERENCE IMAGE${o.images.length > 1 ? 'S' : ''}\nFirst use the Read tool to look at ${o.images.map((p) => `"${p}"`).join(', ')}.\n${o.images.length > 1 ? 'They are candidate references for the same subject: work from whichever is the most iconic.' : 'Translate what makes this image recognisable into the keyboard medium.'} Do not try to downsample it literally: identify its subject, its 2-4 defining shapes and its dominant colours, then compose those on the canvas.`
    : ''
  return `${craftBrief(o.focus)}${img}

THE BRIEF
${o.subject || '(no text brief: the subject is whatever the reference image shows)'}

Before answering, plan each design on the map: decide which keys are each feature, check the stagger (a key at row y+1 sits about a quarter to half a unit right of the key above it), check left/right symmetry around your chosen axis where the subject is symmetric, and mentally crop to the five main rows to confirm it still reads.

Produce ${o.variants} design${o.variants > 1 ? 's that take genuinely different approaches (different framing, crop, or feature choice, not just recolours)' : ''}.
Reply with ONLY a JSON object: { "designs": [ ...${o.variants} design object${o.variants > 1 ? 's' : ''}... ] }`
}

export function critiquePrompt(o: { subject: string; focus: string; design: unknown; image: string }): string {
  return `${craftBrief(o.focus)}

YOU ARE NOW THE ART DIRECTOR
A designer drafted the set below for this brief: ${o.subject}

DRAFT
${JSON.stringify(o.design)}

Use the Read tool to look at "${o.image}". It is a top-down render of the draft on several layouts (legends hidden), largest first.

Judge it the way a stranger scrolling past would: squint. Is the subject recognisable on the TKL? On the 60% alone? Typical failures: features off-centre or asymmetric because of the stagger, blobs too thin to read, too many colours, the picture depending on the F row or nav cluster, the background fighting the subject, the nav cluster and F row left as dead leftover instead of supporting the composition.

Then fix it. Move, grow or drop features; simplify the palette; make wide keys work for the picture. Keep what already works. If it is already strong, return it unchanged.

Reply with ONLY a JSON object: { "score": <1-10 how well the FINAL design reads>, "notes": "<one sentence on what you changed and why>", "design": { ...the final design object... } }`
}

export function refinePrompt(o: { instruction: string; focus: string; design: unknown; image: string }): string {
  return `${craftBrief(o.focus)}

CURRENT DESIGN
${JSON.stringify(o.design)}

Use the Read tool to look at "${o.image}": a top-down render of the current design on several layouts.

REQUESTED CHANGE
${o.instruction}

Apply the requested change and nothing else; keep palette ids stable where the colours survive.
Reply with ONLY a JSON object: { "notes": "<one sentence on what you changed>", "design": { ...the full updated design object... } }`
}

export function ideasPrompt(o: { count: number; withImages: number; existing: string[] }): string {
  return `You are the idea scout for a studio that designs "picture" keycap sets: keyboards whose differently coloured keycaps form an abstract image when seen from above (GMK Greg is a dog's face, Domikey Watermelon is a melon slice with seeds, DCS Clown is a clown face). The canvas is roughly 15x5 chunky staggered pixels with a wide spacebar, so the best subjects are bold, iconic, readable in 3-4 flat colours: faces and creatures, food, fruit cross-sections, objects, flags-like patterns, landscapes with a horizon, retro tech, mascots that are generic rather than trademarked.

Already in the gallery (do not repeat or lightly rephrase these):
${o.existing.length ? o.existing.map((n) => `- ${n}`).join('\n') : '- (empty)'}

Propose ${o.count} fresh ideas. Vary the category from idea to idea, and favour subjects with a natural use for the spacebar and the wide modifier keys. Avoid trademarked characters and brand logos.
${o.withImages > 0 ? `For exactly ${o.withImages} of them also give "imageQuery": a plain 1-3 word search term for a stock image of the subject (e.g. "red panda", "lighthouse", "sunny side up egg"); those will be designed from a scraped reference picture.` : ''}

Reply with ONLY a JSON object: { "ideas": [ { "subject": "short name", "brief": "2-3 sentences: what to depict, which features to exaggerate, a palette direction, how the spacebar and wide keys could be used"${o.withImages > 0 ? ', "imageQuery": "optional"' : ''} } ] }`
}
