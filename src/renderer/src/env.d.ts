/// <reference types="vite/client" />
import type { SonicoApi } from '../../shared/api'

declare global {
  interface Window {
    sonico: SonicoApi
  }
}
