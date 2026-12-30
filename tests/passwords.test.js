const { list } = await sonico.passwords.list()
check('none at first', list.length, 0)
await sonico.passwords.change([
  { do: 'add', url: `${SITE}/login`, user: 'tester', password: 'pä55 "wörd"' },
  { do: 'add', url: 'https://b.example/', user: 'two', password: 'second' },
  { do: 'add', url: 'https://c.example/', user: 'three', password: 'third' }
])
check('they wait for the restart', (await sonico.passwords.list()).waiting, 3)
// --- the engine has them
const all = (await sonico.passwords.list()).list
const id = (user) => all.find((l) => l.user === user)?.id
check('all are saved', all.length, 3)
check('a password shows', await sonico.passwords.show(id('tester')), 'pä55 "wörd"')
browser().navigate(browser().activeId, `${SITE}/login`)
const page = await until(() => document.querySelector('dev-page'))
// Scripts in the page would keep the engine from filling it in.
await wait(3000)
check('the page gets it', await until(() => page.executeJavaScript(`document.querySelector('#u')?.value === 'tester' && document.querySelector('#p').matches(':autofill')`).catch(() => false)))
await sonico.passwords.change([{ do: 'set', id: id('two'), user: 'new', password: 'changed' }, { do: 'delete', id: id('three') }])
// --- changes are in
const left = (await sonico.passwords.list()).list
check('one is gone', left.map((l) => l.user).sort(), ['new', 'tester'])
check('one is changed', await sonico.passwords.show(left.find((l) => l.user === 'new')?.id), 'changed')
await sonico.browser.clearData({ cookies: false, cache: false, history: false, passwords: true, forms: true })
check('clearing removes them', await until(async () => !(await sonico.passwords.list()).list.length))
