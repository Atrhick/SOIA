// @types/react-dom isn't installed; no-break.test.ts only needs this one function.
declare module 'react-dom/server' {
  import type { ReactNode } from 'react'
  export function renderToStaticMarkup(element: ReactNode): string
}
