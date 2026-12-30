import { call, on } from './bridge'

/* What one window changes, the others hear: those do not save it or tell it again. */

type Part = 'bookmarks' | 'settings' | 'history' | 'downloads' | 'permissions' | 'extensions' | 'account' | 'sync' | 'flush'
const listeners = new Map<string, (value: never) => void>()

export const share = (part: Part, value: unknown = null): void => void call('share', part, value)
export const onShared = <T>(part: Part, cb: (value: T) => void): void => void listeners.set(part, cb as (value: never) => void)

on('shared', (part: Part, value: never) => listeners.get(part)?.(value))
