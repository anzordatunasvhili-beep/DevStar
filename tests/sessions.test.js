await __sonico.prefs.getState().set({ startup: 'restore' })
browser().navigate(browser().activeId, `${SITE}/one`)
browser().newTab(`${SITE}/two`)
await loaded('/two')
// --- the next start
check('the tabs are back', urls(), [`${SITE}/one`, `${SITE}/two`])
await loaded('/two')
// As a crash leaves two windows.
const now = localStorage.getItem('sonico.browser.session.1')
localStorage.setItem('sonico.browser.session.7', now)
localStorage.setItem('sonico.browser.session.8', now.replaceAll('/one', '/other'))
// --- after the crash
check('both windows are back', await windows(2))
check('the second has its tabs', await until(() => inWindow(1, `__sonico.browser.getState().tabs.length === 2 && __sonico.browser.getState().tabs[0].url.endsWith('/other')`)))
await __sonico.prefs.getState().set({ startup: 'newTab' })
localStorage.setItem('sonico.browser.session.7', localStorage.getItem('sonico.browser.session.1'))
// --- a crash, with a fresh start chosen
check('a fresh start', urls(), [''])
check('the lost tabs can be reopened', browser().closed.length, 2)
