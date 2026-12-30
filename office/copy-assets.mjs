// Copies what the office loads at run time, not bundled: the PDF engine's worker, character maps,
// fonts and image decoders; the OCR engine; fonts for text put into PDFs.
import { cpSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const nm = join(here, 'node_modules')
const out = join(here, 'dist', 'vendor')
const copy = (from, to) => {
  mkdirSync(dirname(join(out, to)), { recursive: true })
  cpSync(join(nm, from), join(out, to), { recursive: true })
}

copy('pdfjs-dist/build/pdf.worker.min.mjs', 'pdfjs/pdf.worker.min.mjs')
copy('pdfjs-dist/cmaps', 'pdfjs/cmaps')
copy('pdfjs-dist/standard_fonts', 'pdfjs/standard_fonts')
copy('pdfjs-dist/wasm', 'pdfjs/wasm')
copy('pdfjs-dist/iccs', 'pdfjs/iccs')
copy('tesseract.js/dist/worker.min.js', 'ocr/worker.min.js')
copy('tesseract.js-core/tesseract-core-simd-lstm.js', 'ocr/tesseract-core-simd-lstm.js')
copy('tesseract.js-core/tesseract-core-simd-lstm.wasm', 'ocr/tesseract-core-simd-lstm.wasm')
const font = (pkg, file, name) => copy(`@expo-google-fonts/${pkg}/${file}`, `fonts/${name}`)
font('noto-sans', '400Regular/NotoSans_400Regular.ttf', 'NotoSans-Regular.ttf')
font('noto-sans', '700Bold/NotoSans_700Bold.ttf', 'NotoSans-Bold.ttf')
font('noto-sans', '400Regular_Italic/NotoSans_400Regular_Italic.ttf', 'NotoSans-Italic.ttf')
font('noto-sans', '700Bold_Italic/NotoSans_700Bold_Italic.ttf', 'NotoSans-BoldItalic.ttf')
font('noto-sans-georgian', '400Regular/NotoSansGeorgian_400Regular.ttf', 'NotoSansGeorgian-Regular.ttf')
font('noto-sans-georgian', '700Bold/NotoSansGeorgian_700Bold.ttf', 'NotoSansGeorgian-Bold.ttf')
font('dancing-script', '400Regular/DancingScript_400Regular.ttf', 'DancingScript.ttf')
font('great-vibes', '400Regular/GreatVibes_400Regular.ttf', 'GreatVibes.ttf')
font('caveat', '400Regular/Caveat_400Regular.ttf', 'Caveat.ttf')
console.log('office: engine files copied')
