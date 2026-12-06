import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ROOT } from './store.ts'

// The daily scout runs as a per-user launchd agent, so it fires without the app or a terminal open.
// launchd runs a missed StartCalendarInterval job when the Mac next wakes.
export const LABEL = 'com.keytastic.daily'
const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`)
// launchd opens this file itself before the job starts. Keep it out of ~/Documents: after a reboot macOS
// stopped launchd from reopening a log there (com.apple.macl), so every run died silently with exit 78.
// The job's own logs are still written to data/logs by the script.
const launchdLog = path.join(os.homedir(), 'Library', 'Logs', 'keytastic-daily.log')
const domain = `gui/${os.userInfo().uid}`

function which(bin: string): string {
  try {
    return execFileSync('/usr/bin/which', [bin], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

export function launchdStatus(): { installed: boolean; loaded: boolean; plist: string } {
  let loaded = false
  try {
    execFileSync('launchctl', ['print', `${domain}/${LABEL}`], { stdio: 'ignore' })
    loaded = true
  } catch {
    /* not loaded */
  }
  return { installed: fs.existsSync(plist), loaded, plist }
}

export function uninstallDaily() {
  try {
    execFileSync('launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' })
  } catch {
    /* was not loaded */
  }
  fs.rmSync(plist, { force: true })
}

export function installDaily(hour: number, minute: number, args: string[] = []) {
  const node = process.execPath
  const claude = process.env.KEYTASTIC_CLAUDE || which('claude')
  if (!claude) throw new Error('claude CLI not found on PATH')
  const tsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  const PATH = [...new Set([path.dirname(node), path.dirname(claude), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'])].join(':')
  const str = (s: string) => `<string>${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${str(LABEL)}
  <key>ProgramArguments</key>
  <array>${[node, tsx, path.join(ROOT, 'scripts', 'daily.ts'), ...args].map(str).join('')}</array>
  <key>WorkingDirectory</key>${str(ROOT)}
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key>${str(PATH)}<key>KEYTASTIC_CLAUDE</key>${str(claude)}</dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>${Math.floor(hour)}</integer><key>Minute</key><integer>${Math.floor(minute)}</integer></dict>
  <key>StandardOutPath</key>${str(launchdLog)}
  <key>StandardErrorPath</key>${str(launchdLog)}
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
`
  uninstallDaily()
  fs.mkdirSync(path.dirname(plist), { recursive: true })
  fs.writeFileSync(plist, xml)
  execFileSync('launchctl', ['bootstrap', domain, plist])
}

/** Run the installed agent right now (same environment launchd will use). */
export function kickDaily() {
  execFileSync('launchctl', ['kickstart', `${domain}/${LABEL}`])
}
