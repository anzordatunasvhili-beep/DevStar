import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { PROFILE_COLORS, type Profile, type ProfilesState } from '../shared/api'

/**
 * Profiles, as in Chrome: each person (or "Work", "Personal") has their own sign-ins,
 * history, bookmarks and settings. A profile is a data folder, and each open profile
 * is its own browser process, so profiles never mix. The first profile ("default")
 * is the root folder itself, where the browser kept its data before profiles existed.
 *
 * profiles.json in the root folder lists them. Several processes read and write it,
 * so every change reads it fresh and writes it whole (atomically).
 */

interface Registry {
  profiles: { id: string; name: string; color: string; lastOpened: number }[]
  /** Show the picker when the browser starts (with two or more profiles). */
  showPicker: boolean
  /** The profile to open when the picker is not shown. */
  last: string
}

export const DEFAULT_PROFILE = 'default'

export class Profiles {
  private readonly file: string

  constructor(readonly root: string) {
    this.file = join(root, 'profiles.json')
  }

  /** Where a profile keeps its data. */
  dir(id: string): string {
    return id === DEFAULT_PROFILE ? this.root : join(this.root, 'Profiles', id)
  }

  /** Data folder for the picker window: no history or sign-ins of its own. */
  get pickerDir(): string {
    return join(this.root, 'Profiles', '.picker')
  }

  private read(): Registry {
    let saved: Partial<Registry> = {}
    try {
      saved = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Registry>
    } catch {
      // No file yet, or unreadable: start with the default profile only.
    }
    const profiles = (Array.isArray(saved.profiles) ? saved.profiles : []).filter(
      (p) => p && typeof p.id === 'string' && /^[\w-]+$/.test(p.id) && typeof p.name === 'string'
    )
    if (!profiles.some((p) => p.id === DEFAULT_PROFILE)) profiles.unshift({ id: DEFAULT_PROFILE, name: 'Personal', color: PROFILE_COLORS[0], lastOpened: 0 })
    const last = typeof saved.last === 'string' && profiles.some((p) => p.id === saved.last) ? saved.last : DEFAULT_PROFILE
    return { profiles, showPicker: saved.showPicker !== false, last }
  }

  private write(reg: Registry): void {
    mkdirSync(this.root, { recursive: true })
    const tmp = `${this.file}.saving`
    writeFileSync(tmp, JSON.stringify(reg, null, 2))
    renameSync(tmp, this.file)
  }

  private change(fn: (reg: Registry) => void): Registry {
    const reg = this.read()
    fn(reg)
    this.write(reg)
    return reg
  }

  state(current: string | null): ProfilesState {
    const reg = this.read()
    const profiles: Profile[] = reg.profiles.map((p) => ({ ...p, isDefault: p.id === DEFAULT_PROFILE }))
    return { profiles, current, showPicker: reg.showPicker }
  }

  has(id: string): boolean {
    return this.read().profiles.some((p) => p.id === id)
  }

  /** What to open when the browser starts without --profile: the picker, or the profile used last (`id`). */
  startup(): { picker: boolean; id: string } {
    const reg = this.read()
    return { picker: reg.showPicker && reg.profiles.length > 1, id: reg.last }
  }

  /** Remembers that a profile was opened (for "last used" and the next start). */
  opened(id: string): void {
    this.change((reg) => {
      const p = reg.profiles.find((p) => p.id === id)
      if (p) p.lastOpened = Date.now()
      reg.last = id
    })
  }

  create(name: string, color: string): string {
    const id = randomUUID().slice(0, 8)
    this.change((reg) => reg.profiles.push({ id, name: cleanName(name) || 'Profile', color: cleanColor(color), lastOpened: 0 }))
    mkdirSync(this.dir(id), { recursive: true })
    return id
  }

  update(id: string, patch: { name?: string; color?: string }): void {
    this.change((reg) => {
      const p = reg.profiles.find((p) => p.id === id)
      if (!p) return
      if (typeof patch.name === 'string' && cleanName(patch.name)) p.name = cleanName(patch.name)
      if (typeof patch.color === 'string') p.color = cleanColor(patch.color)
    })
  }

  setShowPicker(on: boolean): void {
    this.change((reg) => (reg.showPicker = !!on))
  }

  /**
   * Deletes a profile and all its data. The first profile cannot be deleted, and
   * neither can one that is open (its files are in use).
   */
  remove(id: string): string | null {
    if (id === DEFAULT_PROFILE) return 'The first profile cannot be deleted.'
    if (!this.has(id)) return null
    const dir = this.dir(id)
    // Renaming fails while the profile's browser has its files open, so nothing is half deleted.
    const trash = `${dir}.deleting`
    try {
      if (existsSync(dir)) renameSync(dir, trash)
    } catch {
      return 'Close this profile’s window first.'
    }
    this.change((reg) => {
      reg.profiles = reg.profiles.filter((p) => p.id !== id)
      if (reg.last === id) reg.last = DEFAULT_PROFILE
    })
    try {
      rmSync(trash, { recursive: true, force: true })
    } catch {
      // Left over; harmless.
    }
    return null
  }
}

const cleanName = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, 40)
const cleanColor = (color: string): string => (PROFILE_COLORS.includes(color) ? color : PROFILE_COLORS[0])

/**
 * Starts another browser process: a profile's window (`--profile=<id>`), or the
 * picker (`--profile-picker`). If that profile is already open, its window comes forward.
 */
export function launch(arg: string): void {
  const args = app.isPackaged ? [arg] : [app.getAppPath(), arg]
  spawn(process.execPath, args, { detached: true, stdio: 'ignore' }).unref()
}
