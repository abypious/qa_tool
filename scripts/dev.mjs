/**
 * `npm run dev`: starts the backend (port 8788, restarts on server changes) and the web app (port 5173)
 * together. Ctrl+C stops both; if one of them stops, the other is stopped too.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

if (!existsSync('.env')) {
  console.error('Missing .env – copy .env.example to .env and fill in the SFTP details.')
  process.exit(1)
}

const bin = (name) => join('node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name)
const procs = [
  { name: 'server', color: 36, cmd: [bin('tsx'), 'watch', '--clear-screen=false', '--env-file=.env', 'server/main.ts'] },
  { name: 'web', color: 35, cmd: [bin('vite')] },
]

let stopping = false
const children = procs.map(({ name, color, cmd }) => {
  // Own process group per child, so stopping it also stops whatever it started (e.g. tsx's node process).
  const child = spawn(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', env: { ...process.env, FORCE_COLOR: '1' } })
  const tag = `\x1b[${color}m[${name}]\x1b[0m `
  for (const stream of [child.stdout, child.stderr]) {
    let rest = ''
    stream.on('data', (buf) => {
      const lines = (rest + buf.toString()).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) (stream === child.stderr ? process.stderr : process.stdout).write(tag + line + '\n')
    })
  }
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`${tag}stopped (${signal ?? `exit code ${code}`}) – stopping the rest`)
      stop(code ?? 1)
    }
  })
  return child
})

function stop(code = 0) {
  stopping = true
  for (const c of children) {
    if (c.exitCode !== null || c.signalCode !== null) continue
    try {
      if (process.platform === 'win32') c.kill()
      else process.kill(-c.pid, 'SIGTERM')
    } catch (e) {
      console.error(`could not stop process ${c.pid}: ${e.message}`)
    }
  }
  setTimeout(() => process.exit(code), 800)
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
