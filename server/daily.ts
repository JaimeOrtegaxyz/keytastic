import fs from 'node:fs'
import path from 'node:path'
import type { Proposal } from '../shared/model.ts'
import { parseJson, runClaude } from './claude.ts'
import { generate, type Log } from './generate.ts'
import { fetchReferences } from './images.ts'
import { ideasPrompt } from './prompts.ts'
import { DATA, DIRS, getSettings, listProposals } from './store.ts'

const stateFile = path.join(DATA, 'daily-state.json')
export type DailyState = { lastRun?: string; lastCount?: number; lastError?: string }

export function dailyState(): DailyState {
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  } catch {
    return {}
  }
}

const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, local time

type Idea = { subject: string; brief: string; imageQuery?: string }

/** The scout: invent subjects, fetch a reference picture for some, and turn each into a proposal. */
export async function runDaily(log: Log, o: { force?: boolean; count?: number; fromImages?: number } = {}): Promise<Proposal[]> {
  const s = getSettings().daily
  const state = dailyState()
  if (!o.force && state.lastRun === today()) {
    log('already ran today; skipping')
    return []
  }
  const count = Math.max(1, Math.min(8, o.count ?? s.count))
  const withImages = Math.max(0, Math.min(count, o.fromImages ?? s.fromImages))
  const made: Proposal[] = []
  try {
    const existing = listProposals().slice(0, 300).map((p) => p.name)
    log(`scouting ${count} idea${count > 1 ? 's' : ''} (${withImages} from scraped pictures)…`)
    const ideas = (parseJson<{ ideas?: Idea[] }>(await runClaude(ideasPrompt({ count, withImages, existing }))).ideas ?? []).slice(0, count)
    log(`ideas: ${ideas.map((i) => i.subject + (i.imageQuery ? ' [image]' : '')).join(', ')}`)
    for (const idea of ideas) {
      try {
        let images: { file: string; credit: string; creditUrl: string }[] = []
        if (idea.imageQuery) {
          images = await fetchReferences(idea.imageQuery, 2)
          log(images.length ? `"${idea.subject}": found ${images.length} reference picture${images.length > 1 ? 's' : ''}` : `"${idea.subject}": no picture found, designing from the brief`)
        }
        const out = await generate(
          {
            subject: `${idea.subject}. ${idea.brief}`,
            images: images.map((i) => i.file),
            variants: 1,
            source: {
              kind: 'daily',
              prompt: `${idea.subject}. ${idea.brief}`,
              image: images[0] ? `/uploads/${path.basename(images[0].file)}` : undefined,
              credit: images[0]?.credit,
              creditUrl: images[0]?.creditUrl,
            },
          },
          (l) => log(`  ${l}`),
        )
        made.push(...out)
      } catch (e: any) {
        log(`"${idea.subject}" failed: ${e.message}`)
      }
    }
    fs.writeFileSync(stateFile, JSON.stringify({ lastRun: today(), lastCount: made.length } satisfies DailyState))
  } catch (e: any) {
    fs.writeFileSync(stateFile, JSON.stringify({ ...state, lastError: `${new Date().toISOString()} ${e.message}` } satisfies DailyState))
    throw e
  }
  log(`daily run done: ${made.length} new proposal${made.length === 1 ? '' : 's'}`)
  return made
}

export function fileLog(name: string): Log {
  const file = path.join(DIRS.logs, name)
  return (line) => {
    const out = `${new Date().toISOString()} ${line}`
    console.log(out)
    fs.appendFileSync(file, out + '\n')
  }
}
