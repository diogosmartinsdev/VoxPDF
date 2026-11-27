import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { useEffect, useRef, useState } from 'react'

GlobalWorkerOptions.workerSrc = workerUrl

export function Pdf({ url, page }: { url: string; page: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const loading = getDocument({ url, isEvalSupported: false, useWasm: false })
    loading.promise.then(result => active && setPdf(result)).catch(() => {
      if (active) setError('Não foi possível abrir o PDF.')
    })
    return () => {
      active = false
      void loading.destroy()
    }
  }, [url])

  useEffect(() => {
    if (!pdf) return
    let active = true
    let cancel: (() => void) | undefined
    pdf.getPage(page).then(source => {
      if (!active || !canvas.current) return
      const base = source.getViewport({ scale: 1 })
      const viewport = source.getViewport({ scale: Math.min(2, 1300 / base.width, 2000 / base.height) })
      canvas.current.width = viewport.width
      canvas.current.height = viewport.height
      const task = source.render({ canvas: canvas.current, viewport })
      cancel = () => task.cancel()
      return task.promise
    }).catch(() => {
      if (active) setError('Não foi possível renderizar esta página.')
    })
    return () => {
      active = false
      cancel?.()
    }
  }, [pdf, page])

  return error ? <p role="alert">{error}</p> : <canvas ref={canvas} aria-label={`Original, página ${page}`} />
}
