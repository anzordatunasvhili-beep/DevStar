/// <reference types="vite/client" />
import type { DetailedHTMLProps, HTMLAttributes } from 'react'
import type { SonicoApi } from './shared/api'

declare global {
  interface Window {
    sonico: SonicoApi
  }
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'dev-page': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { src?: string; adopt?: string | null }
    }
  }
}
