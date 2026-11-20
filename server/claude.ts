import { spawn } from 'node:child_process'
import { DIRS, getSettings } from './store.ts'

const BIN = process.env.KEYTASTIC_CLAUDE || 'claude'

let active = 0
const waiters: (() => void)[] = []
const MAX_PARALLEL = 3

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => waiters.push(r))
  active++
  try {
    return await fn()
  } finally {
    active--
    waiters.shift()?.()
  }
}

/** One non-interactive Claude Code call on the local subscription. Returns the reply text. */
export function runClaude(prompt: string, o: { read?: boolean; timeoutMs?: number } = {}): Promise<string> {
  return slot(
    () =>
      new Promise<string>((resolve, reject) => {
        const args = ['-p', '--output-format', 'json', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands']
        if (o.read) args.push('--tools', 'Read', '--allowedTools', 'Read', '--add-dir', DIRS.tmp, DIRS.uploads)
        else args.push('--tools', '')
        const model = getSettings().model
        if (model) args.push('--model', model)
        // a server started from inside a Claude Code session must not look like a nested session
        const env = { ...process.env }
        delete env.CLAUDECODE
        delete env.CLAUDE_CODE_ENTRYPOINT
        const child = spawn(BIN, args, { cwd: DIRS.tmp, env, stdio: ['pipe', 'pipe', 'pipe'] })
        let out = ''
        let err = ''
        const timer = setTimeout(() => {
          child.kill('SIGKILL')
          reject(new Error('claude timed out'))
        }, o.timeoutMs ?? 15 * 60_000)
        child.stdout.on('data', (d) => (out += d))
        child.stderr.on('data', (d) => (err += d))
        child.on('error', (e) => {
          clearTimeout(timer)
          reject(new Error(`could not start claude: ${e.message}`))
        })
        child.on('close', (code) => {
          clearTimeout(timer)
          try {
            const env = JSON.parse(out)
            if (env.is_error) return reject(new Error(String(env.result ?? env.error ?? 'claude returned an error').slice(0, 400)))
            resolve(String(env.result ?? ''))
          } catch {
            reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 400)}`))
          }
        })
        child.stdin.end(prompt)
      }),
  )
}

/** Pull the first JSON object out of a model reply (tolerates code fences and stray prose). */
export function parseJson<T = any>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : text
  const a = body.indexOf('{')
  const b = body.lastIndexOf('}')
  if (a < 0 || b <= a) throw new Error('no JSON in reply: ' + text.slice(0, 200))
  return JSON.parse(body.slice(a, b + 1))
}
