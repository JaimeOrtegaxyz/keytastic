import { LEGEND_FONTS } from '../shared/legends.ts'

let loading: Promise<boolean> | null = null
/**
 * Loads the legend fonts. Resolves true if any of them was not loaded before (so a canvas drawn with them earlier
 * drew the fallback), false if all already were.
 */
export function legendFontsReady(): Promise<boolean> {
  const missing = LEGEND_FONTS.filter((f) => !document.fonts.check(`${f.weight} 16px "${f.family}"`))
  if (!missing.length) return Promise.resolve(false)
  loading ??= Promise.all(missing.map((f) => document.fonts.load(`${f.weight} 16px "${f.family}"`))).then(() => true)
  return loading
}

const inline = new Map<string, Promise<string>>()
/** The legend fonts as @font-face rules with the files inlined, for an SVG that is drawn as an image (a PNG export). */
export async function legendFontFaces(svg: string): Promise<string> {
  const used = LEGEND_FONTS.filter((f) => svg.includes(f.family))
  const rules = await Promise.all(
    used.map((f) => {
      let r = inline.get(f.file)
      if (!r) {
        r = fetch(`/fonts/${f.file}`)
          .then((x) => x.arrayBuffer())
          .then((b) => {
            let s = ''
            for (const x of new Uint8Array(b)) s += String.fromCharCode(x)
            return `@font-face{font-family:"${f.family}";font-weight:${f.weight};src:url(data:font/otf;base64,${btoa(s)}) format("opentype")}`
          })
        inline.set(f.file, r)
      }
      return r
    }),
  )
  return rules.join('')
}
