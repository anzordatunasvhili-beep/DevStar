// Dev Star's own file dialog (Sonico IDE's explorer) in place of Windows' one: a site's file
// inputs (one, several, a folder), Save as for downloads, and a folder for Settings.
const raw = (m, ...a) =>
  new Promise((resolve, reject) => {
    const id = question--
    const hear = (e) => {
      if (e.data.id !== id) return
      chrome.webview.removeEventListener('message', hear)
      e.data.ok ? resolve(e.data.r) : reject(Error(e.data.r))
    }
    chrome.webview.addEventListener('message', hear)
    chrome.webview.postMessage({ id, m, a })
  })
const fsx = (op, ...a) => sonico.files.do(op, a)
const P = FOLDER + '\\pics'
await fsx('mkdir', P)
await sonico.prefs.set({ downloadFolder: P, askWhereToSave: false })
for (const f of ['notes.txt', 'paper.pdf', 'b.png']) await fsx('create', P + '\\' + f)
localStorage.setItem('devstar.picker', JSON.stringify({ pinned: [FOLDER], expanded: { [FOLDER]: true, [P]: true } }))
localStorage.setItem('devstar.picker.last', P)
browser().newTab(SITE + '/upload')
await loaded('/upload')
const pid = tab().pageId
await sonico.browser.page(pid, { type: 'download', url: SITE + '/pic.png' })
check('a picture to pick', !!(await until(async () => (await sonico.downloads.list()).find((d) => d.filename === 'pic.png' && d.state === 'completed'))))
const inPage = async (expr) => (await raw('cdp', pid, 'Runtime.evaluate', { expression: expr, userGesture: true, returnByValue: true })).result.value
const row = (p) => [...document.querySelectorAll('.fp .xp-row[data-path]')].find((r) => r.dataset.path === p)
const names = () => [...document.querySelectorAll('.fp .xp-row[data-path] .xp-name')].map((n) => n.textContent)
const choose = () => document.querySelector('.fp-buttons .btn.primary').click()

void inPage("document.getElementById('one').click()")
check('a site’s file input opens Dev Star’s dialog', !!(await until(() => document.querySelector('.fp') && row(P + '\\pic.png'))))
check('it says who asks', document.querySelector('.fp-site')?.textContent.replace('lock', ''), '127.0.0.1 asks for a file')
check('the kinds the input takes', document.querySelector('.fp-kinds option')?.textContent, 'Pictures and .pdf')
check('only those are shown', names().filter((n) => /\.(txt|pdf|png)$/.test(n)).join(','), 'b.png,paper.pdf,pic.png')
row(P + '\\pic.png').click()
check('a preview from Windows', !!(await until(() => document.querySelector('.fp-thumb img'))))
choose()
check('the page gets the file', await until(() => inPage("[...document.getElementById('one').files].map((f) => f.name + ':' + f.size).join(',')")), 'pic.png:79')

void inPage("document.getElementById('many').click()")
await until(() => document.querySelector('.fp') && row(P + '\\notes.txt'))
row(P + '\\notes.txt').click()
row(P + '\\b.png').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
check('Ctrl picks more', await until(() => document.querySelector('.fp-buttons .btn.primary').textContent === 'Choose 2 files' && document.querySelector('.fp-buttons .btn.primary').textContent), 'Choose 2 files')
choose()
check('the page gets both', await until(() => inPage("[...document.getElementById('many').files].map((f) => f.name).sort().join(',')")), 'b.png,notes.txt')

void inPage("document.getElementById('one').click()")
await until(() => document.querySelector('.fp') && row(P + '\\pic.png'))
const kinds = document.querySelector('.fp-kinds')
Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(kinds, 'all')
kinds.dispatchEvent(new Event('change', { bubbles: true }))
check('All files shows the rest', !!(await until(() => row(P + '\\notes.txt'))))
document.querySelector('.fp-scrim').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
check('Escape cancels', await until(() => !document.querySelector('.fp')))
check('and the page keeps what it had', await inPage("[...document.getElementById('one').files].map((f) => f.name).join(',')"), 'pic.png')

void inPage("document.getElementById('dir').click()")
await until(() => document.querySelector('.fp') && row(P))
check('a folder input shows folders only', names().some((n) => n.includes('.')), false)
row(P).click()
choose()
check('a folder uploads its files', await until(() => inPage("[...document.getElementById('dir').files].map((f) => f.webkitRelativePath).sort().join(',')")), 'pics/b.png,pics/notes.txt,pics/paper.pdf,pics/pic.png')

await sonico.prefs.set({ askWhereToSave: true })
await wait(300)
await sonico.browser.page(pid, { type: 'download', url: SITE + '/budget.csv' })
check('Save as asks in Dev Star’s dialog', (await until(() => document.querySelector('.fp-name input:not([readonly])')))?.value, 'budget.csv')
const setName = (v) => {
  const box = document.querySelector('.fp-name input')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, v)
  box.dispatchEvent(new Event('input', { bubbles: true }))
}
setName('money.csv')
await wait(100)
choose()
check('it saves where and as it says', await until(async () => (await sonico.downloads.list()).find((d) => d.filename === 'money.csv' && d.state === 'completed')?.path), P + '\\money.csv')
await sonico.browser.page(pid, { type: 'download', url: SITE + '/budget.csv' })
await until(() => document.querySelector('.fp-name input:not([readonly])'))
setName('money.csv')
await wait(100)
choose()
check('a name already there asks to replace it', (await until(() => document.querySelector('.fp-problem.warn')))?.textContent, 'money.csv is already there. Replace it?')
choose()
check('and replaces it', await until(async () => !document.querySelector('.fp') && (await sonico.downloads.list()).filter((d) => d.filename === 'money.csv' && d.state === 'completed').length === 2))
await sonico.prefs.set({ askWhereToSave: false })

const chosen = sonico.app.pickFolder('')
await until(() => document.querySelector('.fp') && row(P))
row(P).click()
choose()
check('Settings picks a folder here too', await chosen, P)
