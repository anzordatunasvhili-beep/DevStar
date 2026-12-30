import { useEffect, useState } from 'react'
import { kv, newId } from '../shared/db'
import { baseName, extOf, openFiles, type OpenedFile } from '../shared/files'
import { APP_INFO } from '../shared/logos'
import { StartScreen, TemplateArt } from '../shared/Start'
import { Busy, errorText, toast } from '../shared/ui'
import { useOffice } from '../state'
import { markdownToHtml, textToDocHtml, webPageToHtml } from './convert'
import { DocEditor, type DocState, type KeptDoc } from './DocEditor'
import { docxToEditor } from './docxImport'
import { defaultPage, defaultStyles } from './model'
import { DOC_TEMPLATES } from './templates'
import './docs.css'

/* Dev Star Docs: documents with styles, lists, tables and pictures, kept on this computer as they
   are typed; Word files opened and saved. */

export default function DocsApp({ visible }: { visible: boolean }): React.JSX.Element {
  const [doc, setDoc] = useState<DocState | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    useOffice.getState().name('docs', doc?.name)
    return () => useOffice.getState().name('docs', null)
  }, [doc?.name])

  const fromTemplate = (id: string): void => {
    const t = DOC_TEMPLATES.find((x) => x.id === id) ?? DOC_TEMPLATES[0]
    setDoc({ id: newId('doc'), name: t.id === 'blank' ? 'Untitled document' : t.name, content: t.html(), page: defaultPage(), styles: t.styles?.() ?? defaultStyles() })
  }

  const openFile = async (f: OpenedFile): Promise<void> => {
    const ext = extOf(f.name)
    if (ext === 'doc' || ext === 'odt' || ext === 'rtf' || ext === 'pages')
      return toast(`${f.name} is in an older or other format (.${ext}) that can not be opened here. Save it as .docx in Word or LibreOffice first.`, 'error')
    setBusy(`Opening ${f.name}…`)
    try {
      const base = { id: newId('doc'), name: baseName(f.name), handle: f.handle, page: defaultPage(), styles: defaultStyles() }
      if (ext === 'docx') {
        const r = await docxToEditor(f.bytes)
        setDoc({ ...base, content: r.html, exact: true, page: r.page, styles: r.styles, kind: 'docx', notes: r.notes })
      } else {
        const text = new TextDecoder().decode(f.bytes)
        if (ext === 'html' || ext === 'htm') {
          const r = webPageToHtml(text)
          setDoc({ ...base, name: r.title || base.name, content: r.html, kind: 'html' })
        } else if (ext === 'md' || ext === 'markdown') setDoc({ ...base, content: await markdownToHtml(text), kind: 'md' })
        else setDoc({ ...base, content: textToDocHtml(text), kind: 'txt' })
      }
    } catch (e) {
      toast(`${f.name} could not be opened: ${errorText(e)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const openKept = async (id: string): Promise<void> => {
    const d = await kv.get<KeptDoc>('docs', id)
    if (!d) return toast('That document is no longer on this computer.', 'error')
    setDoc({ id: d.id, name: d.name, content: d.content, page: d.page ?? defaultPage(), styles: d.styles ?? defaultStyles(), handle: d.handle, kind: d.kind })
  }

  const pending = useOffice((s) => s.pending)
  useEffect(() => {
    if (pending?.app !== 'docs') return
    const got = useOffice.getState().take('docs')
    if (!got) return
    if (got.tool === 'new') fromTemplate('blank')
    else if (got.tool?.startsWith('local:')) void openKept(got.tool.slice(6))
    else if (got.files[0]) void openFile(got.files[0])
    // Runs for each hand-over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending])

  const pickFile = async (): Promise<void> => {
    const [f] = await openFiles({ accept: APP_INFO.docs.accept, description: 'Document' })
    if (f) await openFile(f)
  }

  return (
    <div className="docs-app">
      {doc ? (
        <DocEditor key={doc.id} doc={doc} visible={visible} onChange={setDoc} onClose={() => setDoc(null)} onNew={() => fromTemplate('blank')} onOpen={() => void pickFile()} />
      ) : (
        <StartScreen
          app="docs"
          store="docs"
          templates={DOC_TEMPLATES.map((t) => ({ id: t.id, name: t.name, art: <TemplateArt kind="doc" color="#1d57d1" rows={t.rows} /> }))}
          onTemplate={fromTemplate}
          onFiles={(files) => files[0] && void openFile(files[0])}
          onKept={(id) => void openKept(id)}
        />
      )}
      {busy && <Busy text={busy} />}
    </div>
  )
}
