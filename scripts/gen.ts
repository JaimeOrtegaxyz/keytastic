// CLI generation: tsx scripts/gen.ts "a subject" [variants] [imagePath]
import { generate } from '../server/generate.ts'

const [subject = 'a frog', variants = '2', image] = process.argv.slice(2)
const out = await generate(
  { subject, variants: Number(variants), images: image ? [image] : [], source: { kind: image ? 'image' : 'prompt', prompt: subject } },
  (l) => console.log(l),
)
console.log(out.map((p) => `${p.id} ${p.name}`).join('\n'))
