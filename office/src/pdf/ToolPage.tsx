import { useCallback, useEffect, useRef, useState } from 'react'
import { addRecent, newId } from '../shared/db'
import { download, droppedFiles, extOf, formatSize, openFiles, saveAs, toBlob, writeTo, zipFiles, type OpenedFile } from '../shared/files'
import { Icon } from '../shared/Icon'
import { Busy, Button, DropZone, errorText, Modal, toast } from '../shared/ui'
import { useOffice } from '../state'
import { FileGrid, FileThumb, PasswordPrompt, toInFile } from './common'
import { openPdf, thumbnail } from './engine'
import { Cancelled, sizeOf } from './ops'
import { CATEGORY_COLOR, type InFile, type Output, type ToolDef } from './types'

/* One tool: choose files, set it up, run it, take the result. */

interface Ask {
  name: string
  wrong: boolean
  resolve(p: string | null): void
}

export function ToolTile({ tool, size = 40 }: { tool: ToolDef<never> | ToolDef; size?: number }): React.JSX.Element {
  return (
    <span className="tool-tile" style={{ '--tile': CATEGORY_COLOR[tool.cat], width: size, height: size } as React.CSSProperties}>
      <Icon name={tool.icon} size={Math.round(size * 0.55)} />
    </span>
  )
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTool = ToolDef<any>

export function ToolPage({ tool, initial, onBack, suggest }: { tool: AnyTool; initial: OpenedFile[]; onBack(): void; suggest: AnyTool[] }): React.JSX.Element {
  const [files, setFiles] = useState<InFile[]>([])
  const [options, setOptions] = useState(tool.defaults)
  const [phase, setPhase] = useState<'pick' | 'ready' | 'busy' | 'done'>(tool.noInput ? 'ready' : 'pick')
  const [progress, setProgress] = useState<{ value: number | null; text?: string }>({ value: null })
  const [outputs, setOutputs] = useState<Output[]>([])
  const [ask, setAsk] = useState<Ask | null>(null)
  const [loading, setLoading] = useState(false)
  const cancelled = useRef(false)
  // Work not saved in a workspace (the editor): leaving asks first.
  const guard = useRef<(() => string) | null>(null)
  const setGuard = useCallback((g: (() => string) | null) => void (guard.current = g), [])
  const [leaving, setLeaving] = useState<{ text: string; then(): void } | null>(null)
  const leave = (then: () => void): void => {
    const text = guard.current?.()
    if (text) setLeaving({ text, then })
    else then()
  }

  const askPassword = useCallback((name: string, wrong: boolean) => new Promise<string | null>((resolve) => setAsk({ name, wrong, resolve })), [])

  const addOpened = useCallback(
    async (list: OpenedFile[]) => {
      const ok = list.filter((f) => tool.accept.includes(`.${extOf(f.name)}`))
      if (ok.length < list.length) toast(`${tool.name} takes ${tool.accept.join(', ')} files.`, 'error')
      if (!ok.length) return
      setLoading(true)
      const added: InFile[] = []
      for (const f of tool.multiple ? ok : ok.slice(0, 1)) {
        try {
          const inFile = await toInFile(f, askPassword)
          if (inFile?.broken && tool.id !== 'repair') toast(`${f.name} could not be opened: it may be damaged. Try “Repair PDF”.`, 'error')
          else if (inFile) added.push(inFile)
        } catch (e) {
          toast(`${f.name}: ${errorText(e)}`, 'error')
        }
      }
      setLoading(false)
      if (!added.length) return
      setFiles((now) => (tool.multiple ? [...now, ...added] : added))
      setPhase((p) => (p === 'pick' ? 'ready' : p))
    },
    [tool, askPassword]
  )

  // Files handed over (dropped on the home page, a result sent on).
  useEffect(() => {
    if (initial.length) void addOpened(initial)
    // Only once, for the files the tool was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const addMore = async (): Promise<void> => addOpened(await openFiles({ accept: tool.accept, multiple: tool.multiple }))

  const set = useCallback((patch: object) => setOptions((o: object) => ({ ...o, ...patch })), [])
  const ctx = { files, setFiles, addFiles: addMore, options, set }

  const run = async (): Promise<void> => {
    if (!tool.run) return
    cancelled.current = false
    setPhase('busy')
    setProgress({ value: 0 })
    try {
      const out = await tool.run(ctx, (value, text) => {
        if (cancelled.current) throw new Cancelled()
        setProgress({ value: Math.max(0, Math.min(1, value)), text })
      })
      setOutputs(out)
      setPhase('done')
    } catch (e) {
      setPhase('ready')
      if (e instanceof Cancelled) return
      console.error(e)
      toast(errorText(e), 'error')
    }
  }

  const notReady = tool.ready?.(ctx) ?? (files.length < (tool.min ?? 1) && !tool.noInput ? `Add ${tool.min && tool.min > 1 ? `at least ${tool.min} files` : 'a file'}.` : null)
  const { Options, Center, Workspace } = tool

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    void addOpened(await droppedFiles(e))
  }

  let body: React.ReactNode
  if (phase === 'done')
    body = (
      <Results
        tool={tool}
        outputs={outputs}
        inputs={files}
        suggest={suggest}
        onAgain={() => setPhase('ready')}
        onNew={() => {
          setFiles([])
          setOutputs([])
          setOptions(tool.defaults)
          setPhase(tool.noInput ? 'ready' : 'pick')
        }}
      />
    )
  else if (phase === 'pick')
    body = (
      <div className="tool-pick scroll">
        <div className="tool-pick-inner">
          <ToolTile tool={tool} size={64} />
          <h1>{tool.name}</h1>
          <p className="muted">{tool.desc}</p>
          <DropZone accept={tool.accept} multiple={tool.multiple} onFiles={(f) => void addOpened(f)} title={tool.multiple ? `Drop ${tool.accept.includes('.pdf') ? 'PDF files' : 'files'} here` : `Drop a ${tool.accept.includes('.pdf') ? 'PDF' : 'file'} here`} hint={`${tool.accept.join(' ')}${tool.multiple ? ' · as many as you like' : ''}`} />
          <p className="muted small tool-private">
            <Icon name="shield_lock" size={14} /> Files stay on this computer. Nothing is uploaded.
          </p>
        </div>
      </div>
    )
  else if (Workspace && files.length)
    body = (
      <Workspace
        files={files}
        setFiles={setFiles}
        addFiles={addMore}
        setGuard={setGuard}
        back={() =>
          leave(() => {
            setFiles([])
            setPhase('pick')
          })
        }
        done={(out) => {
          setOutputs(out)
          setPhase('done')
        }}
      />
    )
  else
    body = (
      <div className="tool-body">
        <div className="tool-center scroll">{Center ? <Center {...ctx} /> : <FileGrid files={files} onChange={setFiles} onAdd={tool.multiple ? () => void addMore() : undefined} />}</div>
        <aside className="tool-side">
          <div className="tool-side-scroll scroll">
            <h2>{tool.name}</h2>
            {Options ? <div className="tool-options">{<Options {...ctx} />}</div> : <p className="muted">{tool.desc}</p>}
          </div>
          <div className="tool-run">
            {notReady && <p className="muted small">{notReady}</p>}
            <Button kind="accent" className="btn-big" style={{ '--accent': CATEGORY_COLOR[tool.cat] } as React.CSSProperties} disabled={!!notReady} onClick={() => void run()}>
              {tool.action}
              <Icon name="arrow_forward" size={18} />
            </Button>
          </div>
        </aside>
      </div>
    )

  return (
    <div className="tool-page" onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()} onDrop={(e) => void onDrop(e)}>
      <header className="tool-head">
        <Button kind="ghost" icon="arrow_back" onClick={() => leave(onBack)}>
          All tools
        </Button>
        <span className="tool-head-sep" />
        <ToolTile tool={tool} size={26} />
        <span className="tool-head-name">{tool.name}</span>
        {phase === 'ready' && files.length > 0 && !Workspace && (
          <span className="muted small">
            {files.length} file{files.length === 1 ? '' : 's'}
          </span>
        )}
        <span className="spacer" />
        {phase === 'ready' && tool.multiple && !Workspace && (
          <Button small icon="add" onClick={() => void addMore()}>
            Add files
          </Button>
        )}
      </header>
      {body}
      {phase === 'busy' && <Busy text={`${tool.name}…`} progress={progress.value} detail={progress.text} onCancel={() => (cancelled.current = true)} />}
      {loading && <Busy text="Opening…" />}
      {leaving && (
        <Modal
          title="Leave without saving?"
          icon="warning"
          onClose={() => setLeaving(null)}
          footer={
            <>
              <Button onClick={() => setLeaving(null)}>Stay</Button>
              <Button
                kind="danger"
                onClick={() => {
                  const then = leaving.then
                  guard.current = null
                  setLeaving(null)
                  then()
                }}
              >
                Leave
              </Button>
            </>
          }
        >
          <p>{leaving.text} If you leave now, they are lost.</p>
        </Modal>
      )}
      {ask && (
        <PasswordPrompt
          name={ask.name}
          wrong={ask.wrong}
          onDone={(p) => {
            ask.resolve(p)
            setAsk(null)
          }}
        />
      )}
    </div>
  )
}

/* ---------------- The result ---------------- */

function OutputPreview({ output }: { output: Output }): React.JSX.Element {
  const [src, setSrc] = useState<string | null>(null)
  const ext = extOf(output.name)
  useEffect(() => {
    let live = true
    let url: string | null = null
    if (ext === 'pdf' && output.data instanceof Uint8Array) {
      openPdf(output.data)
        .then((doc) => thumbnail(doc, 1, 160))
        .then((u) => live && setSrc(u))
        .catch(() => undefined)
    } else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
      url = URL.createObjectURL(toBlob(output.data, output.name))
      setSrc(url)
    }
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [output, ext])
  if (src) return <img src={src} alt="" className="result-thumb" />
  return (
    <span className="result-thumb result-thumb-icon">
      <FileThumb file={{ id: '', name: output.name, bytes: new Uint8Array(), kind: 'other' }} />
    </span>
  )
}

const IN_PLACE = new Set(['edit', 'sign', 'fill', 'compress', 'rotate', 'organize', 'remove', 'watermark', 'page-numbers', 'header-footer', 'crop', 'redact', 'flatten', 'metadata', 'bookmarks', 'attachments', 'ocr', 'protect', 'unlock', 'repair', 'grayscale', 'blank'])

function Results({ tool, outputs, inputs, suggest, onAgain, onNew }: { tool: AnyTool; outputs: Output[]; inputs: InFile[]; suggest: AnyTool[]; onAgain(): void; onNew(): void }): React.JSX.Element {
  const { hand } = useOffice.getState()
  const total = outputs.reduce((n, o) => n + sizeOf(o), 0)
  const single = outputs.length === 1 ? outputs[0] : null
  const original = inputs.length === 1 && inputs[0].handle && single && extOf(single.name) === extOf(inputs[0].name) && IN_PLACE.has(tool.id) ? inputs[0] : null
  const pdfs = outputs.filter((o) => extOf(o.name) === 'pdf')

  const asOpened = (list: Output[]): OpenedFile[] => list.map((o) => ({ name: o.name, bytes: o.data instanceof Uint8Array ? o.data : new Uint8Array(), type: '' }))
  const sendOn = async (app: 'pdf' | 'docs' | 'sheets', list: Output[], toolId?: string): Promise<void> => {
    const files = await Promise.all(list.map(async (o) => ({ name: o.name, bytes: o.data instanceof Blob ? new Uint8Array(await o.data.arrayBuffer()) : o.data, type: '' })))
    hand(app, files.length ? files : asOpened(list), toolId)
  }

  const saveOne = async (o: Output): Promise<void> => {
    const r = await saveAs(toBlob(o.data, o.name), o.name)
    if (r?.handle) void addRecent({ id: newId('pdf'), app: 'pdf', name: r.name, size: sizeOf(o), handle: r.handle })
    if (r) toast(`Saved ${r.name}`, 'ok')
  }

  return (
    <div className="results scroll">
      <div className="results-inner">
        <div className="results-head">
          <span className="results-check">
            <Icon name="check" size={30} />
          </span>
          <div>
            <h1>{outputs.length === 1 ? 'Your file is ready' : `${outputs.length} files are ready`}</h1>
            <p className="muted">
              {single?.note ?? (outputs.length > 1 ? `${formatSize(total)} in all` : formatSize(total))}
            </p>
          </div>
        </div>

        <div className="results-actions">
          {single ? (
            <>
              <Button kind="accent" className="btn-big" icon="download" style={{ '--accent': CATEGORY_COLOR[tool.cat] } as React.CSSProperties} onClick={() => download(toBlob(single.data, single.name), single.name)}>
                Download {extOf(single.name).toUpperCase()}
              </Button>
              <Button className="btn-big" icon="save_as" onClick={() => void saveOne(single)}>
                Save as…
              </Button>
              {original?.handle && (
                <Button
                  className="btn-big"
                  icon="save"
                  onClick={async () => {
                    if (await writeTo(original.handle!, toBlob(single.data, single.name))) toast(`${original.name} saved`, 'ok')
                    else toast('It could not be saved there. Use “Save as…”.', 'error')
                  }}
                >
                  Save over {original.name}
                </Button>
              )}
            </>
          ) : (
            <Button
              kind="accent"
              className="btn-big"
              icon="folder_zip"
              style={{ '--accent': CATEGORY_COLOR[tool.cat] } as React.CSSProperties}
              onClick={async () => download(await zipFiles(outputs), `${tool.id}-${new Date().toISOString().slice(0, 10)}.zip`)}
            >
              Download all (ZIP)
            </Button>
          )}
        </div>

        <div className="result-list">
          {outputs.slice(0, 200).map((o, i) => (
            <div key={i} className="result-row">
              {i < 24 ? <OutputPreview output={o} /> : <span className="result-thumb" />}
              <div className="result-text">
                <div className="ellipsis result-name">{o.name}</div>
                <div className="muted small">
                  {formatSize(sizeOf(o))}
                  {o.note && outputs.length > 1 ? ` · ${o.note}` : ''}
                </div>
              </div>
              <span className="spacer" />
              {extOf(o.name) === 'docx' && (
                <Button small icon="edit_document" onClick={() => void sendOn('docs', [o])}>
                  Open in Docs
                </Button>
              )}
              {extOf(o.name) === 'xlsx' && (
                <Button small icon="table_view" onClick={() => void sendOn('sheets', [o])}>
                  Open in Sheets
                </Button>
              )}
              {extOf(o.name) === 'pdf' && (
                <Button small icon="edit" onClick={() => void sendOn('pdf', [o], 'edit')}>
                  Open
                </Button>
              )}
              {outputs.length > 1 && <Button small icon="download" kind="ghost" aria-label={`Download ${o.name}`} onClick={() => download(toBlob(o.data, o.name), o.name)} />}
            </div>
          ))}
        </div>

        {pdfs.length > 0 && (
          <section className="continue">
            <h3 className="section-title">Continue with</h3>
            <div className="chips">
              {suggest
                .filter((t) => t.id !== tool.id && (t.multiple || pdfs.length === 1))
                .slice(0, 10)
                .map((t) => (
                  <button key={t.id} className="chip" style={{ '--app': CATEGORY_COLOR[t.cat] } as React.CSSProperties} onClick={() => void sendOn('pdf', pdfs, t.id)}>
                    <Icon name={t.icon} size={16} />
                    {t.name}
                  </button>
                ))}
            </div>
          </section>
        )}

        <div className="results-foot">
          {!tool.Workspace && (
            <Button kind="ghost" icon="tune" onClick={onAgain}>
              Change settings
            </Button>
          )}
          <Button kind="ghost" icon="restart_alt" onClick={onNew}>
            Start over
          </Button>
        </div>
      </div>
    </div>
  )
}
