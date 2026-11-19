// Daily scout entry point (run by launchd, or by hand: npm run daily -- --force).
//   --force      run even if it already ran today
//   --count N --images N   override how many proposals, and how many come from scraped pictures
//   --selftest   only check that this environment can reach the data folder and Claude
import fs from 'node:fs'
import { runClaude } from '../server/claude.ts'
import { fileLog, runDaily } from '../server/daily.ts'
import { DIRS } from '../server/store.ts'

const args = process.argv.slice(2)
const num = (flag: string) => (args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) : undefined)
const log = fileLog(`daily-${new Date().toLocaleDateString('en-CA')}.log`)

try {
  if (args.includes('--selftest')) {
    log(`selftest: data folder readable (${fs.readdirSync(DIRS.proposals).length} proposals)`)
    const reply = await runClaude('Reply with the single word: ready', { timeoutMs: 120_000 })
    log(`selftest: claude replied "${reply.trim().slice(0, 40)}"`)
  } else {
    await runDaily(log, { force: args.includes('--force'), count: num('--count'), fromImages: num('--images') })
  }
} catch (e: any) {
  log(`FAILED: ${e.message}`)
  process.exit(1)
}
