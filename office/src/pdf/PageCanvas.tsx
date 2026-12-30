import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { pdfjs } from './engine'

/* A page drawn sharp at any zoom, only while it is near the screen (pages far away let go of
   their pixels). Each drawing goes to a fresh canvas that replaces the old one when ready. */

export function useNear<T extends Element>(margin = '900px'): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), { rootMargin: margin })
    io.observe(el)
    return () => io.disconnect()
  }, [margin])
  return [ref, near]
}

export function PageCanvas({ doc, n, scale, width, height, annotations = 'all', noText, className = '', children, onDrawn }: { doc: PDFDocumentProxy; n: number; scale: number; width: number; height: number; annotations?: 'all' | 'no-fields' | 'none'; noText?: boolean; className?: string; children?: React.ReactNode; onDrawn?(canvas: HTMLCanvasElement): void }): React.JSX.Element {
  const [ref, near] = useNear<HTMLDivElement>()
  const host = useRef<HTMLDivElement>(null)
  const drawn = useRef(onDrawn)
  drawn.current = onDrawn

  useEffect(() => {
    const box = host.current
    if (!box) return
    if (!near) {
      for (const c of box.querySelectorAll('canvas')) (c.width = 0), c.remove()
      return
    }
    let task: RenderTask | null = null
    let live = true
    const timer = setTimeout(async () => {
      try {
        const lib = await pdfjs()
        const page = await doc.getPage(n)
        const dpr = Math.min(3, devicePixelRatio || 1)
        const vp = page.getViewport({ scale: scale * dpr })
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(vp.width)
        canvas.height = Math.floor(vp.height)
        const textOps = noText ? new Set([lib.OPS.showText, lib.OPS.showSpacedText, lib.OPS.nextLineShowText, lib.OPS.nextLineSetSpacingShowText]) : null
        task = page.render({
          canvas,
          viewport: vp,
          annotationMode: annotations === 'none' ? lib.AnnotationMode.DISABLE : annotations === 'no-fields' ? lib.AnnotationMode.ENABLE_FORMS : lib.AnnotationMode.ENABLE,
          operationsFilter: textOps ? (i, list) => !textOps.has(list.fnArray[i]) : undefined
        })
        await task.promise
        if (!live) return void (canvas.width = 0)
        for (const old of box.querySelectorAll('canvas')) (old.width = 0), old.remove()
        canvas.className = 'page-canvas'
        box.prepend(canvas)
        drawn.current?.(canvas)
      } catch {
        // Cancelled (scrolled away, zoomed) or a page that can not be drawn.
      }
    }, 30)
    return () => {
      live = false
      clearTimeout(timer)
      task?.cancel()
    }
  }, [near, doc, n, scale, annotations, noText])

  return (
    <div ref={ref} className={`page-box ${className}`} style={{ width: width * scale, height: height * scale }}>
      <div ref={host} className="page-host" />
      {children}
    </div>
  )
}
