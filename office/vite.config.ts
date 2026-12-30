import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * Two changes to FortuneSheet, so sheets look as they do in Excel: numbers and dates align right
 * unless a cell says otherwise (FortuneSheet puts everything on the left), and cells without a font
 * of their own show Calibri, which its Excel export writes for them, instead of Times New Roman.
 * The build stops if FortuneSheet no longer has these lines.
 */
function sheetsLikeExcel(): Plugin {
  const edits: [string, string][] = [
    ['var defaultValue = attr === "ht" ? "1" : "0";', 'var defaultValue = attr === "ht" ? (cell && (typeof cell.v === "number" || (cell.ct && (cell.ct.t === "n" || cell.ct.t === "d"))) ? "2" : "1") : "0";'],
    [
      'fontarray: ["Times New Roman", "Arial", "Tahoma", "Verdana"],',
      'fontarray: ["Calibri", "Arial", "Aptos", "Cambria", "Segoe UI", "Tahoma", "Times New Roman", "Verdana", "Georgia", "Consolas", "Courier New", "Sylfaen"],'
    ]
  ]
  let changed = false
  return {
    name: 'devstar-sheets-like-excel',
    transform(code, id) {
      if (!id.replace(/\\/g, '/').includes('/@fortune-sheet/core/dist/index.esm.js')) return null
      changed = true
      let out = code
      for (const [from, to] of edits) {
        if (!out.includes(from)) throw new Error(`FortuneSheet changed and no longer has: ${from} (see vite.config.ts)`)
        out = out.split(from).join(to)
      }
      return { code: out, map: null }
    },
    buildEnd(error) {
      if (!error && !changed) throw new Error('FortuneSheet was not found where vite.config.ts changes it.')
    }
  }
}

// Dev Star Office, served by the app at https://office.devstar/ (see app/Office.cs).
export default defineConfig({
  base: './',
  plugins: [react(), sheetsLikeExcel()],
  // The files explorer is the browser's (ui/src/explorer), with the office's own React.
  resolve: { alias: { '@explorer': fileURLToPath(new URL('../ui/src/explorer', import.meta.url)) }, dedupe: ['react', 'react-dom', 'zustand'] },
  build: {
    target: 'es2022',
    outDir: 'dist',
    // The engine files copied by copy-assets.mjs stay.
    emptyOutDir: false,
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: { entryFileNames: 'assets/[name].js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' }
    }
  },
  worker: { format: 'es' }
})
