// Needs vpn\bin\devstar-vpn.exe (vpn\build.ps1); without it there is nothing to check.
// The server is made up (nothing answers on this computer's port), so no real VPN is used.
const vpn = window.sonico.vpn
const KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
const CONF = `[Interface]\nPrivateKey = ${KEY}\nAddress = 10.66.0.2/32\nDNS = 10.66.0.1\n\n[Peer]\nPublicKey = ${KEY}\nAllowedIPs = 0.0.0.0/0\nEndpoint = 127.0.0.1:9\n`
let state = await vpn.state()
if (state.included) {
  check('a wrong file is refused', typeof (await vpn.add('', 'hello')), 'string')
  check('a configuration is taken', await vpn.add('Test server', CONF), null)
  state = await vpn.state()
  check('it is listed', state.servers.map((s) => [s.name, s.endpoint]), [['Test server', '127.0.0.1']])
  check('a restart is asked for', state.restart)
}
// --- the next start
const vpn = window.sonico.vpn
let state = await vpn.state()
if (state.included) {
  check('the proxy is in place', [state.ready, state.restart, state.phase], [true, false, 'off'])
  browser().navigate(browser().activeId, `${SITE}/one`)
  check('pages load with the VPN off', await loaded('/one'))
  await vpn.connect(state.servers[0].id)
  check('it connects', await until(async () => (await vpn.state()).phase === 'connecting'))
  // While connecting, pages wait instead of going out without the VPN.
  browser().navigate(browser().activeId, `${SITE}/two`)
  await wait(3000)
  check('no page gets out while connecting', tab().title !== '/two')
  state = await until(async () => ((await vpn.state()).phase === 'error' ? vpn.state() : null))
  check('a server that does not answer is told', state?.error.includes('did not answer'))
  await vpn.options(false, [])
  await vpn.disconnect()
  browser().navigate(browser().activeId, `${SITE}/three`)
  check('off again, pages load', await loaded('/three'))
  if (TUNNEL) {
    // A real tunnel, to the test server on this computer.
    check('the test server is added', await vpn.add('Tunnel', TUNNEL), null)
    const id = (await vpn.state()).servers.find((s) => s.name === 'Tunnel').id
    await vpn.options(true, [])
    await vpn.connect(id)
    state = await until(async () => ((await vpn.state()).phase !== 'connecting' ? vpn.state() : null))
    check('the tunnel is up', [state?.phase, state?.error], ['on', ''])
    browser().navigate(browser().activeId, 'http://100.64.0.1/')
    check('a page inside the tunnel loads', await until(() => tab().title === '/tunnel' && !tab().loading))
    check('traffic is counted', await until(async () => (await vpn.state()).rx > 500))
    browser().navigate(browser().activeId, `${SITE}/four`)
    check('the own site, not in the tunnel, does not load', (await until(() => tab().error)) !== undefined && tab().title !== '/four')
    await vpn.options(true, ['127.0.0.1'])
    browser().navigate(browser().activeId, `${SITE}/five`)
    check('a site that skips the VPN loads', await loaded('/five'))
    await vpn.disconnect()
    browser().navigate(browser().activeId, 'http://100.64.0.1/')
    check('off: the tunnel page is not reachable', (await until(() => tab().error)) !== undefined)
  }
  for (const s of (await vpn.state()).servers) await vpn.remove(s.id)
  check('removed', (await vpn.state()).servers.length, 0)
}
