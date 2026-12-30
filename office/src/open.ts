import { pathRef, type OpenedFile } from './shared/files'
import type { AppId } from './shared/logos'
import { handedFile } from './shared/native'
import { toast } from './shared/ui'
import { appFor, useOffice } from './state'

/* Files Dev Star hands to the office, by a token each (app/Office.cs, Hand). */

/**
 * Opens files Dev Star handed over: in the PDF tool it asked for, all of them (Word to PDF takes
 * .docx files), or else in the app for the first of them, with the others of that app.
 */
export async function openHanded(tokens: string[], tool?: string): Promise<void> {
  const files = (await Promise.all(tokens.map(handedFile))).filter((f) => f !== null).map(({ path, ...f }) => ({ ...f, handle: path ? pathRef(path, f.name) : undefined }))
  if (!files.length) return toast(tokens.length > 1 ? 'Those files could not be opened.' : 'That file could not be opened.', 'error')
  if (tool) return useOffice.getState().hand('pdf', files.map((f) => ({ ...f, type: '' })), tool)
  const groups = new Map<AppId, OpenedFile[]>()
  for (const f of files) {
    const app = appFor(f.name)
    if (app) groups.set(app, [...(groups.get(app) ?? []), { ...f, type: '' }])
  }
  const [first] = groups
  if (!first) return toast('Dev Star Office does not open that kind of file.', 'error')
  useOffice.getState().hand(first[0], first[1])
}
