// Starts the Debug build for each *.test.js here, with a data folder of its own and a small
// test site, and reports what did not hold. `node tests/run.mjs [name…]`
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { site } from './site.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const exe = join(here, '../app/bin/Debug/net10.0-windows/DevStar.exe')
const helpers = readFileSync(join(here, 'helpers.js'), 'utf8')
const wanted = process.argv.slice(2)
const server = await site(4599)
// A WireGuard server on this computer, when vpn\build.ps1 made one: TUNNEL is its client configuration.
let tunnel = null
let TUNNEL = null
const wgServer = join(here, '../vpn/bin/testserver.exe')
if (existsSync(wgServer)) {
  tunnel = spawn(wgServer, ['--port=51999'])
  TUNNEL = await new Promise((done) => tunnel.stdout.once('data', (d) => done(JSON.parse(String(d)).conf)))
}
let failed = 0

for (const file of readdirSync(here).filter((f) => f.endsWith('.test.js') && (!wanted.length || wanted.some((w) => f.startsWith(w))))) {
  const folder = mkdtempSync(join(tmpdir(), 'devstar-test-'))
  // Parts between "// ---" run one after the other, each in a fresh start with the same data.
  const parts = readFileSync(join(here, file), 'utf8').split(/^\/\/ ---.*$/m)
  for (const [i, part] of parts.entries()) {
    const script = join(folder, `part${i}.js`)
    writeFileSync(script, `(async () => { const bad = []; const check = (name, is, want = true) => JSON.stringify(is) === JSON.stringify(want) || bad.push(name + ': ' + JSON.stringify(is)); const FOLDER = ${JSON.stringify(folder)}; const TUNNEL = ${JSON.stringify(TUNNEL)}; try { ${helpers}\n${part}\n } catch (e) { bad.push(String(e.stack || e)) } return bad })()`)
    const name = `${file.replace('.test.js', '')}${parts.length > 1 ? ` ${i + 1}/${parts.length}` : ''}`
    const child = spawn(exe, ['--profile=default'], { env: { ...process.env, DEVSTAR_DATA: join(folder, 'data'), DEVSTAR_TEST: script } })
    const timer = setTimeout(() => child.kill(), 120_000)
    await new Promise((done) => child.on('exit', done))
    clearTimeout(timer)
    let bad
    try {
      const answer = JSON.parse(readFileSync(`${script}.out.json`, 'utf8'))
      bad = answer.result.value ?? [JSON.stringify(answer)]
    } catch {
      bad = ['no answer']
    }
    console.log(bad.length ? `FAILED  ${name}\n  ${bad.join('\n  ')}` : `ok      ${name}`)
    failed += bad.length ? 1 : 0
  }
  // DEVSTAR_KEEP=1 keeps the folder, with the pictures a test took.
  if (process.env.DEVSTAR_KEEP) console.log(`  (kept: ${folder})`)
  else try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  } catch {
    console.log(`  (left behind: ${folder})`)
  }
}
server.close()
tunnel?.kill()
process.exit(failed ? 1 : 0)
