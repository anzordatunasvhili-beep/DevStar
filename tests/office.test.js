// Dev Star Office: its own window, its page served by the app, PDFs made by the engine, files
// handed over, links out of it into the browser, and nothing of it for web pages.
const officeTab = () => inWindow(1, `(() => { const s = __sonico.browser.getState(); const t = s.tabs[0]; return t && { url: t.url, title: t.title, loading: t.loading, n: s.tabs.length } })()`)
const inOffice = (code) => inWindow(1, `document.querySelector('dev-page').executeJavaScript(${JSON.stringify(code)})`)

await sonico.office.open([], null)
check('the office opens in a window of its own', await windows(2))
const first = await until(async () => {
  const t = await officeTab()
  return t && !t.loading && t.title ? t : null
})
check('its page is the office, in the browser’s theme', first?.url?.startsWith('https://office.devstar/?theme=light'), true)
check('one page, no tabs', first?.n, 1)
check('its window says what it is', (await other())[1]?.text, 'Dev Star Office')
check('the side bar picks the app', await until(() => inOffice(`[...document.querySelectorAll('.rail-item span')].map((s) => s.textContent).join(',')`)), 'Home,PDF,Sheets,Docs,Files')
check('the app answers the office', await inOffice(`fetch('./native/ping').then((r) => r.text())`), 'devstar-office 1')
await wait(600)
await other(1, 'picture', 'office-home')

check(
  'a PDF made by the engine',
  await inOffice(`fetch('./native/pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html: '<h1>Hello</h1>' }) }).then(async (r) => r.headers.get('content-type') + ' ' + new TextDecoder().decode((await r.arrayBuffer()).slice(0, 5)))`),
  'application/pdf %PDF-'
)

// The office window's title: the app, and what it has open.
const titled = (text) => until(async () => (await other())[1]?.text === text)

const page = () => [...document.querySelectorAll('dev-page')].find((p) => p.closest('.page:not(.slot-hidden)'))
browser().navigate(browser().activeId, `${SITE}/one`)
await loaded('/one')

// The tools, then a file handed over: it opens in Sheets.
await inOffice(`devstarOpen([], '#/pdf'), 1`)
check('PDF tools', await until(() => inOffice(`!!document.querySelector('.pdf-hub')`)), true)
check('the window is titled by its app', await titled('Dev Star PDF'), true)
await wait(500)
await other(1, 'picture', 'office-pdf')

// Files handed to a PDF tool: two PDFs the office saves, merged into one.
await sonico.prefs.set({ downloadFolder: FOLDER })
const saved = (name) => until(async () => (await sonico.downloads.list()).find((d) => d.filename === name && d.state === 'completed')?.path)
const makePdf = (name, html) =>
  inOffice(`fetch('./native/pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html: ${JSON.stringify(html)} }) }).then((r) => r.blob()).then((b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = ${JSON.stringify(name)}; a.click(); return true })`)
await makePdf('one.pdf', '<h1>One</h1>')
await makePdf('two.pdf', '<h1>Two</h1>')
const pdfs = [await saved('one.pdf'), await saved('two.pdf')]
check('the office saves files as downloads', pdfs.every((p) => p?.startsWith(FOLDER)), true)
await sonico.office.open(pdfs, 'pdf/merge')
check('files go to the tool asked for', await until(() => inOffice(`location.hash === '#/pdf/merge' && document.querySelector('.tool-head-name')?.textContent`)), 'Merge PDF')
check('all of them', await until(() => inOffice(`document.querySelectorAll('.file-card:not(.file-add)').length === 2 && [...document.querySelectorAll('.file-card-name')].map((n) => n.textContent).join(',')`)), 'one.pdf,two.pdf')
check('titled by the tool', await titled('Merge PDF \u2014 Dev Star PDF'), true)
await inOffice(`document.querySelector('.tool-run .btn-big').click(), 1`)
check('the tool makes one PDF of them', await until(() => inOffice(`document.querySelector('.results-head h1') && document.querySelector('.results-head h1').textContent + ': ' + document.querySelector('.results-head p').textContent`)), 'Your file is ready: 2 pages')
await wait(400)
await other(1, 'picture', 'office-merged')
await inOffice(`document.querySelector('.results-actions .btn-big').click(), 1`)
check('and it downloads', !!(await saved('merged.pdf')), true)

// A spreadsheet downloaded in the browser opens in Sheets, from the list of downloads.
await page().executeJavaScript(`location.href = '${SITE}/budget.csv'; 1`)
check('a download of a spreadsheet', !!(await saved('budget.csv')), true)
const openIn = await until(() => document.querySelector('.download-row [aria-label="Open in Dev Star Sheets"]'))
check('the downloads offer Dev Star Sheets', !!openIn, true)
openIn?.click()
check('the file opens in its app', await until(() => inOffice(`location.hash === '#/sheets' && document.querySelector('.sheets-app .doc-name')?.value`)), 'budget')
check('and titled by the file', await titled('budget — Dev Star Sheets'), true)
await wait(1500)
await other(1, 'picture', 'office-sheets')

await inOffice(`devstarOpen([], '#/docs'), 1`)
check('Docs', await until(() => inOffice(`document.querySelectorAll('.docs-app .template').length`)), 6)
await inOffice(`document.querySelectorAll('.docs-app .template')[2].click(), 1`)
check('a document from a template', await until(() => inOffice(`!!document.querySelector('.doc-page .ProseMirror h1')`)), true)
check('titled by the document', await titled('Résumé — Dev Star Docs'), true)
await wait(800)
await other(1, 'picture', 'office-docs')

// Links in the office open in the browser.
await inOffice(`window.open('${SITE}/two', '_blank'), 1`)
check('a link goes to the browser window', await until(() => urls().includes(`${SITE}/two`)), true)
check('and not into the office', (await officeTab())?.n, 1)
check('the office keeps no tabs for next time', Object.keys(localStorage).filter((k) => k.startsWith('sonico.browser.session')), ['sonico.browser.session.1'])

// Web pages get nothing of it.
check('a web page cannot ask the app', await page().executeJavaScript(`fetch('https://office.devstar/native/ping').then((r) => r.status, () => 'refused')`), 'refused')
browser().navigate(browser().activeId, 'https://office.devstar/native/file?token=x')
await wait(1500)
check('nor can an address typed in', await page().executeJavaScript(`document.body.innerText`), 'Only Dev Star Office may ask this.')
check('the office is not in the history', (await sonico.history.list('office.devstar', 5)).length, 0)

await other(1, 'close')
check('it closes', await windows(1))
