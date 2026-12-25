<p align="center">
  <img alt="Keytastic" src="logo/keytastic-raised.svg#gh-light-mode-only" width="560">
  <img alt="Keytastic" src="logo/keytastic-raised-dark.svg#gh-dark-mode-only" width="560">
</p>

<p align="center">
  <b>A box of crayons for mechanical keyboards.</b><br>
  Prompted into existence by Jaime Ortega.
</p>

Keytastic is for "picture" keycap sets: sets whose differently coloured keycaps form an image (a face, a fruit, an object) when seen from above. Describe an idea or drop a picture and it drafts a set; then repaint it key by key, see it on any layout, and turn it around in 3D.

![The gallery, with the Seed Smile set in hand](docs/home.png)

![The editor: colours, add-on kits, the board to paint on](docs/editor.png)

![The same set in 3D](docs/3d.png)

## Run it

```bash
npm install
npm run dev        # http://localhost:4747
```

Needs Node 20.19 or newer. It is a single-user app that runs on your own machine: everything you make is saved under `data/`, which is not part of the repo.

Generation runs through the local [Claude Code](https://claude.com/claude-code) CLI (`claude -p`) on your subscription; there is no API key. Without the CLI the editor still works, on blank kits. The daily scout uses launchd, so that part is macOS only.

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


## Credits and license

Keytastic is released under the [MIT license](LICENSE).

It ships a few things made by others, under their own terms:

- Legend fonts: Open Gorton and Open Cherry by dakotafelder, MIT (`client/public/fonts`).
- 3D parts for split boards: converted from the STEP models in [foostan/kbd](https://github.com/foostan/kbd), MIT (`client/public/parts`).
- Surfaces and the Octabox lighting: wood and the studio panorama from Poly Haven, steel and concrete from ambientCG, all CC0.
- Icons: Material Symbols, Apache-2.0.

GMK and Signature Plastics are named only to say whose stock colours a palette can be matched to; the colour values are readings of physical samples, and Keytastic is not affiliated with either.
