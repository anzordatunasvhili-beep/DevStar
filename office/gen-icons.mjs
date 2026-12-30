// Collects the icons the office uses (Material Symbols, outlined) into src/shared/icons.generated.ts,
// so only those few hundred bytes each are shipped instead of the whole 4 MB icon font.
// It finds <Icon name="x">, icon: 'x' and icon="x" in the sources; names built at run time go in EXTRA.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const svgDir = join(here, 'node_modules/@material-symbols/svg-400/outlined')
const EXTRA = ['check', 'close', 'error', 'info', 'warning', 'progress_activity']
const names = new Set(EXTRA)
const walk = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.tsx?$/.test(f) && !f.endsWith('.generated.ts')) {
      const text = readFileSync(p, 'utf8')
      for (const m of text.matchAll(/(?:<Icon\b[^>]*?\bname=|\bicon[=:]\s*|\bIconName\s*=\s*)['"]([a-z0-9_]+(?:-fill)?)['"]/g)) names.add(m[1])
      for (const m of text.matchAll(/\bicons?:\s*\[([^\]]*)\]/g)) for (const n of m[1].matchAll(/['"]([a-z0-9_]+(?:-fill)?)['"]/g)) names.add(n[1])
    }
  }
}
walk(join(here, 'src'))
// The files explorer, shared with the browser.
walk(join(here, '../ui/src/explorer'))
const out = {}
const missing = []
for (const name of [...names].sort()) {
  try {
    const svg = readFileSync(join(svgDir, `${name}.svg`), 'utf8')
    out[name] = svg.replace(/^.*?<svg[^>]*>/s, '').replace(/<\/svg>\s*$/s, '')
  } catch {
    missing.push(name)
  }
}
if (missing.length) {
  console.error('Icons not found in Material Symbols:', missing.join(', '))
  process.exit(1)
}
writeFileSync(
  join(here, 'src/shared/icons.generated.ts'),
  `// Made by gen-icons.mjs: do not edit by hand.\n/* eslint-disable */\nexport const ICONS: Record<string, string> = ${JSON.stringify(out, null, 0).replace(/","/g, '",\n"')}\n`
)
console.log(`office: ${Object.keys(out).length} icons`)
