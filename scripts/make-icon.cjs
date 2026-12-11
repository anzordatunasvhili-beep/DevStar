// Builds resources/icon.ico (256, 48, 32 and 16 px) from resources/icon.svg.
// Run with `npm run icon`; it draws the SVG in a hidden Electron window.
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const resources = join(__dirname, '..', 'resources')
const SIZES = [256, 48, 32, 16]

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('about:blank')
  const svg = readFileSync(join(resources, 'icon.svg'), 'utf8')
  const pngs = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image()
    img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))}
    await img.decode()
    return ${JSON.stringify(SIZES)}.map((size) => {
      const c = document.createElement('canvas')
      c.width = c.height = size
      const g = c.getContext('2d')
      g.imageSmoothingQuality = 'high'
      g.drawImage(img, 0, 0, size, size)
      return c.toDataURL('image/png').split(',')[1]
    })
  })()`)
  const images = pngs.map((b64) => Buffer.from(b64, 'base64'))

  // ICO container holding PNG images (supported since Windows Vista).
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach((png, i) => {
    const e = 6 + 16 * i
    const dim = SIZES[i] >= 256 ? 0 : SIZES[i]
    header.writeUInt8(dim, e)
    header.writeUInt8(dim, e + 1)
    header.writeUInt16LE(1, e + 4)
    header.writeUInt16LE(32, e + 6)
    header.writeUInt32LE(png.length, e + 8)
    header.writeUInt32LE(offset, e + 12)
    offset += png.length
  })
  writeFileSync(join(resources, 'icon.ico'), Buffer.concat([header, ...images]))
  writeFileSync(join(resources, 'icon.png'), images[0])
  console.log('Icon written: resources/icon.ico, resources/icon.png')
  app.quit()
})
