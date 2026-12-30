import { useState } from 'react'
import { Icon } from '../../shared/Icon'
import { Field, IconButton, Segmented, TextInput, Toggle } from '../../shared/ui'
import { savePdf } from '../engine'
import { libDoc, outName } from '../ops'
import type { InFile, Output, ToolDef } from '../types'

/* Passwords on, passwords off. */

const PDF_ONLY = ['.pdf']

/** 0 to 4: how hard a password is to guess, roughly. */
export function strength(p: string): number {
  if (!p) return 0
  let kinds = 0
  if (/[a-z]/.test(p)) kinds++
  if (/[A-Z]/.test(p)) kinds++
  if (/\d/.test(p)) kinds++
  if (/[^A-Za-z0-9]/.test(p)) kinds++
  const score = Math.min(4, Math.floor(p.length / 4) + kinds - 2)
  return Math.max(1, score)
}
const STRENGTH = ['', 'Weak', 'Fair', 'Good', 'Strong']

const randomPassword = (): string => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(36).padStart(2, '0')).join('')

interface ProtectOptions {
  password: string
  confirm: string
  restrict: boolean
  print: 'high' | 'low' | 'none'
  copy: boolean
  edit: boolean
  annotate: boolean
  forms: boolean
  owner: string
}

function PasswordField({ label, value, onChange, hint }: { label: string; value: string; onChange(v: string): void; hint?: React.ReactNode }): React.JSX.Element {
  const [show, setShow] = useState(false)
  return (
    <Field label={label} hint={hint}>
      <div className="password-row">
        <TextInput type={show ? 'text' : 'password'} value={value} autoComplete="new-password" onChange={(e) => onChange(e.target.value)} />
        <IconButton icon={show ? 'visibility_off' : 'visibility'} label={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)} />
      </div>
    </Field>
  )
}

export const protect: ToolDef<ProtectOptions> = {
  id: 'protect',
  name: 'Protect PDF',
  desc: 'Lock PDFs with a password (AES-256), and choose whether they can be printed, copied or changed.',
  icon: 'lock',
  cat: 'Security',
  action: 'Protect',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'password encrypt lock secure aes permissions',
  defaults: { password: '', confirm: '', restrict: false, print: 'high', copy: false, edit: false, annotate: false, forms: true, owner: '' },
  Options: ({ options, set }) => {
    const s = strength(options.password)
    return (
      <>
        <PasswordField
          label="Password"
          value={options.password}
          onChange={(password) => set({ password })}
          hint={
            options.password ? (
              <span className="strength">
                <span className={`strength-bar s${s}`}>
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
                {STRENGTH[s]}
              </span>
            ) : (
              'Needed to open the PDF.'
            )
          }
        />
        <PasswordField label="Type it again" value={options.confirm} onChange={(confirm) => set({ confirm })} hint={options.confirm && options.confirm !== options.password ? <span className="error-text">The two do not match.</span> : undefined} />
        <Toggle label="Limit what can be done with it" hint="Even with the password, printing, copying or changes can be turned off." value={options.restrict} onChange={(restrict) => set({ restrict })} />
        {options.restrict && (
          <div className="sub-options">
            <Field label="Printing">
              <Segmented value={options.print} onChange={(print) => set({ print })} full options={[{ value: 'high', label: 'Allowed' }, { value: 'low', label: 'Low quality' }, { value: 'none', label: 'Not allowed' }]} />
            </Field>
            <Toggle label="Copying text and pictures" value={options.copy} onChange={(copy) => set({ copy })} />
            <Toggle label="Changing the document" value={options.edit} onChange={(edit) => set({ edit })} />
            <Toggle label="Comments" value={options.annotate} onChange={(annotate) => set({ annotate })} />
            <Toggle label="Filling in forms" value={options.forms} onChange={(forms) => set({ forms })} />
            <PasswordField label="Owner password (optional)" value={options.owner} onChange={(owner) => set({ owner })} hint="Lifts the limits. Left empty, a random one is used: the limits can then only be removed with Unlock." />
          </div>
        )}
        <p className="muted small">
          <Icon name="warning" size={13} /> Keep the password somewhere safe: without it the PDF can not be opened.
        </p>
      </>
    )
  },
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : !options.password ? 'Choose a password.' : options.password !== options.confirm ? 'Type the same password twice.' : null),
  async run({ files, options }, progress) {
    const outputs: Output[] = []
    for (const [i, f] of files.entries()) {
      progress(i / files.length, f.name)
      const doc = await libDoc(f)
      const permissions = options.restrict
        ? {
            printing: options.print === 'none' ? false : options.print === 'low' ? ('lowResolution' as const) : ('highResolution' as const),
            copying: options.copy,
            modifying: options.edit,
            annotating: options.annotate,
            fillingForms: options.forms,
            contentAccessibility: true,
            documentAssembly: options.edit
          }
        : { printing: 'highResolution' as const, copying: true, modifying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true }
      doc.encrypt({ userPassword: options.password, ownerPassword: options.restrict ? options.owner || randomPassword() : options.password, permissions })
      outputs.push({ name: outName(f.name, 'protected'), data: await doc.save({ useObjectStreams: false }), note: 'AES-256' })
    }
    return outputs
  }
}

const locked = (f: InFile): boolean => f.password !== undefined || new TextDecoder('latin1').decode(f.bytes.subarray(Math.max(0, f.bytes.length - 65536))).includes('/Encrypt') || new TextDecoder('latin1').decode(f.bytes.subarray(0, 65536)).includes('/Encrypt')

export const unlock: ToolDef<Record<string, never>> = {
  id: 'unlock',
  name: 'Unlock PDF',
  desc: 'Remove the password and the limits (printing, copying) from PDFs you are allowed to open.',
  icon: 'lock_open',
  cat: 'Security',
  action: 'Unlock',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'remove password decrypt unprotect permissions',
  defaults: {},
  Options: ({ files }) => (
    <p className="muted">
      {files.some((f) => !locked(f)) ? 'Some of these PDFs have no password: they are saved as they are. ' : ''}
      PDFs that need a password to open asked for it when they were added.
    </p>
  ),
  async run({ files }, progress) {
    const outputs: Output[] = []
    for (const [i, f] of files.entries()) {
      progress(i / files.length, f.name)
      const was = locked(f)
      const doc = await libDoc(f)
      outputs.push({ name: outName(f.name, 'unlocked'), data: await savePdf(doc), note: was ? 'Password and limits removed' : 'It had no password' })
    }
    return outputs
  }
}
