import { createServer } from 'node:http'

/** The test site: pages the tests need, on this computer only. */
export const site = (port) =>
  new Promise((ready) => {
    const server = createServer((ask, res) => {
      const { pathname } = new URL(ask.url, 'http://site')
      const page = (html, status = 200) => res.writeHead(status, { 'content-type': 'text/html' }).end(`<!doctype html>${html}`)
      if (pathname === '/login') return page('<title>Login</title><form method=post action=/in><input id=u name=user autocomplete=username><input id=p type=password name=pass autocomplete=current-password><button>In</button></form>')
      if (pathname === '/cookie') return res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'seen=1; Max-Age=3600' }).end(`<title>${ask.headers.cookie ?? 'none'}</title>`)
      if (pathname === '/slow') {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="devstar-test.bin"', 'content-length': 1_000_000 })
        let left = 10
        const timer = setInterval(() => {
          res.write(Buffer.alloc(100_000))
          if (!--left) clearInterval(timer), res.end()
        }, 400)
        return
      }
      if (pathname === '/upload') return page('<title>/upload</title><input id=one type=file accept="image/*,.pdf"><input id=many type=file multiple><input id=dir type=file webkitdirectory>')
      if (pathname === '/pic.png') return res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64'))
      if (pathname === '/budget.csv') return res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="budget.csv"' }).end('Item,Cost\nRent,1200\nFood,300\nTravel,150\n')
      if (pathname === '/icon.svg') return res.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#e44"/></svg>')
      page(`<title>${pathname}</title><link rel=icon href=/icon.svg><h1>${pathname}</h1><p>Some words to find, and words again.</p><a href="/next">Next</a>`)
    })
    server.listen(port, '127.0.0.1', () => ready(server))
  })
