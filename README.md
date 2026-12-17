# Keytastic

Ideation tool for "picture" keycap sets: sets whose differently coloured keycaps form an abstract image (a face, a fruit, an object) when seen from above.

```bash
npm install
npm run dev        # http://localhost:4747
```

Generation runs through the local Claude Code CLI (`claude -p`) on your subscription; there is no API key.

## How it thinks

- **One kit, layouts are subsets.** A proposal colors keycaps, not positions. Every layout (31 of them, in eight families: full-size and 1800s, TKL, 75, 65, 60, Alice, splits and the 40s) just shows the caps it has, so an edit on one layout is an edit on all.
- **Variant caps follow a counterpart.** A 7u spacebar follows the 6.25u one, a 1.75u shift follows the 2.75u one, and so on (`shared/keys.ts`, `inherits`). Painting a variant overrides it; erasing returns it to its counterpart.
- **Add-on kits** swap the color of specific keys on top of the base kit (tears, blush, seeds) and toggle on and off.
- **Legends** are set per color: legend color, or blank caps.

## Generation pipeline

prompt and/or image → Claude drafts N designs as JSON → each is rendered to PNG on TKL / 65 / 60 / 40 → an art-director pass looks at the render and fixes it → saved to `data/proposals/*.json`.

## Daily scout

Settings → "Run every day" installs a per-user launchd agent (`com.keytastic.daily`) that invents subjects, pulls a reference picture for some from Wikimedia Commons / Openverse, and files the results in the gallery as "new". By hand:

```bash
npm run daily -- --force [--count 3 --images 1]
```

Logs: `data/logs/`.

## Other commands

```bash
npx tsx scripts/gen.ts "a sleepy frog" 3            # generate from the CLI
npx tsx scripts/render.ts out.png tkl,60 data/proposals/<id>.json
```
