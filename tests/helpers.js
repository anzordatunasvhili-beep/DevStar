const SITE = 'http://127.0.0.1:4599'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
/** Waits until something is true; gives it (or the last answer after ten seconds). */
const until = async (look) => {
  let is
  for (let i = 0; i < 100; i++) {
    // A window that is still starting answers with an error.
    is = await Promise.resolve().then(look).catch(() => undefined)
    if (is) return is
    await wait(100)
  }
  return is
}
const browser = () => __sonico.browser.getState()
const tab = () => browser().tabs.find((t) => t.id === browser().activeId)
const urls = () => browser().tabs.map((t) => t.url)
const loaded = (path) => until(() => tab().url === SITE + path && tab().title === path && !tab().loading)
let question = -1
/** Asks the app's development check (TestOther in app/BrowserWindow.cs). */
const other = (...a) =>
  new Promise((resolve, reject) => {
    const id = question--
    const hear = (e) => {
      if (e.data.id !== id) return
      chrome.webview.removeEventListener('message', hear)
      if (e.data.ok) resolve(e.data.r)
      else reject(Error(e.data.r))
    }
    chrome.webview.addEventListener('message', hear)
    chrome.webview.postMessage({ id, m: 'test', a })
  })
/** Runs a script in another window (0 is the first). */
const inWindow = async (i, code) => (await other(i, code)).result.value
const windows = (n) => until(async () => (await other()).length === n)
