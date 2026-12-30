import { loadFiles } from './host/files'
import { call } from './host/bridge'
import { startPages } from './host/page'
import { reportProblems } from './host/problems'
import { createSonico, FILES } from './host/sonico'
import { startTitleBar } from './host/titlebar'

reportProblems()
// The interface reads window.sonico as soon as its modules load, so that comes first.
// Another window may have changes it has not written yet.
if (location.hash !== '#picker') {
  await call('share', 'flush', null)
  await new Promise((done) => setTimeout(done, 120))
}
await loadFiles(FILES)
window.sonico = await createSonico()
startPages()
startTitleBar()
await import('./main')
