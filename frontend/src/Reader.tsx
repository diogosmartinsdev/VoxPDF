import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Headphones } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, json, status, type Document, type Progress, type Segment, type Voice } from './api'
import { Pdf } from './Pdf'

export function Reader({ doc, voices }: { doc: Document; voices: Voice[] }) {
  const base = `/documents/${doc.id}`
  const [page, setPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [active, setActive] = useState<number>()
  const [voice, setVoice] = useState('')
  const [rate, setRate] = useState(1)
  const [ahead, setAhead] = useState(2)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const audio = useRef<HTMLAudioElement>(null)
  const rateRef = useRef(1)
  const controller = useRef<AbortController | null>(null)
  const playing = useRef<Progress | null>(null)
  const initialized = useRef(false)
  const savedAt = useRef(0)
  const saves = useRef(Promise.resolve())
  const progress = useQuery({ queryKey: ['progress', doc.id], queryFn: () => api<Progress | null>(base + '/progress') })
  const segments = useQuery({
    queryKey: ['segments', doc.id, page, doc.extracted],
    queryFn: () => api<Segment[]>(base + `/segments?page=${page}`),
  })
  const availableVoices = voices.filter(item => item.available)
  const savedVoice = availableVoices.find(item => item.id === progress.data?.voice)?.id
  const selectedVoice = voice || savedVoice || availableVoices[0]?.id || ''
  const canPlay = availableVoices.some(item => item.id === selectedVoice)

  useEffect(() => {
    const player = audio.current
    return () => {
      controller.current?.abort()
      if (player) {
        player.pause()
        player.removeAttribute('src')
        player.load()
      }
    }
  }, [])
  useEffect(() => setPageInput(String(page)), [page])

  async function following(after: number, signal?: AbortSignal) {
    return (await api<Segment[]>(base + `/segments?after=${after}`, { signal }))[0]
  }

  useEffect(() => {
    const stored = progress.data
    if (!stored || initialized.current) return
    initialized.current = true
    const request = new AbortController()
    void following(stored.segment - 1, request.signal).then(segment => {
      if (segment?.id === stored.segment && !controller.current) setPage(segment.page)
    }).catch(() => undefined)
    return () => request.abort()
  }, [progress.data])

  function save(force = false) {
    const player = audio.current
    if (!player || !playing.current || (!force && Date.now() - savedAt.current < 1000)) return
    const state = { ...playing.current, seconds: player.currentTime }
    savedAt.current = Date.now()
    saves.current = saves.current.then(() => api<void>(base + '/progress', { ...json('PUT', state), keepalive: true }))
      .catch(() => setError('Não foi possível salvar a posição de reprodução.'))
  }

  function beginPlayback() {
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    save(true)
    playing.current = null
    const player = audio.current
    if (player) {
      player.pause()
      player.removeAttribute('src')
      player.load()
    }
    setError('')
    setActive(undefined)
    return request
  }

  function playbackError(reason: unknown, request: AbortController) {
    if (!request.signal.aborted) {
      setNotice('')
      setError((reason as Error).message)
    }
  }

  async function play(
    segment: Segment, options: { seconds?: number; retry?: boolean } = {}, request = beginPlayback(),
  ) {
    const readerVoice = selectedVoice
    if (!canPlay || !audio.current || request.signal.aborted) return
    setPage(segment.page)
    setActive(segment.id)
    setNotice('Gerando áudio…')
    try {
      const { key } = await api<{ key: string }>(
        base + `/listen/${segment.id}`, json('POST', { voice: readerVoice, ahead, retry: options.retry }, request.signal),
      )
      while (!request.signal.aborted) {
        const result = await api<{ state: string; error?: string }>('/audio/' + key, { signal: request.signal })
        if (result.state === 'failed') throw new Error(result.error || 'A geração do áudio falhou.')
        if (result.state === 'ready') {
          const player = audio.current
          if (!player || request.signal.aborted) return
          player.src = `/api/audio/${key}/file`
          player.playbackRate = rateRef.current
          player.currentTime = options.seconds || 0
          playing.current = { segment: segment.id, voice: readerVoice, seconds: player.currentTime }
          save(true)
          setNotice('')
          await player.play().catch(() => {
            if (!request.signal.aborted) setNotice('Toque em Reproduzir no player.')
          })
          return
        }
        await new Promise(resolve => setTimeout(resolve, 350))
      }
    } catch (reason) {
      playbackError(reason, request)
    }
  }

  async function start(resume: boolean) {
    const current = playing.current
    if (current?.voice === selectedVoice && audio.current && !audio.current.ended) {
      try {
        await audio.current.play()
      } catch {
        if (playing.current === current) setNotice('Toque em Reproduzir no player.')
      }
      return
    }
    const request = beginPlayback()
    setNotice('Carregando o trecho…')
    try {
      const stored = progress.data
      const position = current?.segment || (resume ? stored?.segment : undefined)
      const segment = await following(position ? position - 1 : 0, request.signal)
      if (request.signal.aborted) return
      if (segment) {
        const seconds = !current && resume && stored?.voice === selectedVoice ? stored.seconds : 0
        await play(segment, { seconds }, request)
      } else setNotice('Ainda não há texto para narrar.')
    } catch (reason) {
      playbackError(reason, request)
    }
  }

  async function jumpToPage(target: number) {
    const request = beginPlayback()
    setPage(target)
    setPageInput(String(target))
    setNotice('')
    if (!canPlay) return
    setNotice('Carregando texto da página…')
    try {
      let snapshot = doc
      while (!request.signal.aborted) {
        const [segment] = await api<Segment[]>(base + `/segments?page=${target}`, { signal: request.signal })
        if (request.signal.aborted) return
        if (segment) {
          await play(segment, { retry: true }, request)
          return
        }
        if (snapshot.extracted >= target || (snapshot.status !== 'queued' && snapshot.status !== 'extracting')) {
          setNotice(snapshot.error || `A página ${target} não tem texto para narrar.`)
          return
        }
        setNotice(`Aguardando a extração da página ${target}…`)
        await new Promise(resolve => setTimeout(resolve, 500))
        const library = await api<Document[]>('/documents', { signal: request.signal })
        const updated = library.find(item => item.id === doc.id)
        if (!updated) throw new Error('Documento não encontrado.')
        snapshot = updated
      }
    } catch (reason) {
      playbackError(reason, request)
    }
  }

  function skip(delta: number) {
    const player = audio.current
    if (player && Number.isFinite(player.duration)) {
      player.currentTime = Math.min(player.duration, Math.max(0, player.currentTime + delta))
      save(true)
    }
  }

  async function next() {
    const current = playing.current
    const request = controller.current
    if (!current || !request) return
    try {
      let segment = await following(current.segment, request.signal)
      while (!segment && !request.signal.aborted) {
        const library = await api<Document[]>('/documents', { signal: request.signal })
        const fresh = library.find(item => item.id === doc.id)
        if (fresh?.status !== 'extracting' && fresh?.status !== 'queued') {
          setNotice(fresh?.error || 'Fim do documento.')
          return
        }
        setNotice('Aguardando a extração do próximo trecho…')
        await new Promise(resolve => setTimeout(resolve, 500))
        segment = await following(current.segment, request.signal)
      }
      if (segment && !request.signal.aborted) await play(segment)
    } catch (reason) {
      if (!request.signal.aborted) setError((reason as Error).message)
    }
  }

  return <>
    <header className="reading-title"><h1>{doc.title}</h1>{doc.author && <p>{doc.author}</p>}</header>
    <div className="toolbar">
      <button aria-label="Página anterior" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft /></button>
      <span>Página {page} de {doc.pages}</span>
      <button aria-label="Próxima página" disabled={page >= doc.pages} onClick={() => setPage(page + 1)}><ChevronRight /></button>
      <form className="page-jump" onSubmit={event => {
        event.preventDefault()
        const target = Number(pageInput)
        if (Number.isInteger(target) && target >= 1 && target <= doc.pages) {
          void jumpToPage(target)
        }
      }}>
        <label>
          Ir para a página
          <input type="number" inputMode="numeric" min={1} max={doc.pages} step={1}
            required value={pageInput} onChange={event => setPageInput(event.target.value)} />
        </label>
        <button type="submit">Ir</button>
      </form>
    </div>
    <div className="pages">
      <section className="paper" aria-label="PDF original"><Pdf url={`/api${base}/file`} page={page} /></section>
      <section className="transcript">
        <h2>Texto extraído</h2>
        {segments.isError && <p role="alert">Não foi possível carregar o texto.</p>}
        {segments.data?.length === 0 && <p>{page > doc.extracted ? status(doc) : 'Esta página não tem texto extraível.'}</p>}
        {segments.data?.map(segment => <div key={segment.id} className={active === segment.id ? 'highlight' : 'passage'}>
          <button title="Ouvir este trecho" aria-label="Ouvir este trecho" disabled={!canPlay}
            onClick={() => void play(segment, { retry: true })}><Headphones size={17} /></button>
          <p>{segment.text}</p>
        </div>)}
      </section>
    </div>
    <section className="player" aria-label="Player">
      <div className="toolbar">
        <button className="primary" disabled={!canPlay || !doc.extracted} onClick={() => void start(Boolean(progress.data))}>
          {progress.data ? 'Continuar ouvindo' : 'Ouvir do início'}
        </button>
        <label>Voz <select value={selectedVoice} onChange={event => setVoice(event.target.value)}>
          <option value="">Selecione</option>
          {voices.map(item => <option key={item.id} value={item.id} disabled={!item.available}>
            {item.name} · {item.language}{item.available ? '' : ' · não instalada'}
          </option>)}
        </select></label>
        <label>Velocidade <select value={rate} onChange={event => {
          const speed = Number(event.target.value)
          setRate(speed)
          rateRef.current = speed
          if (audio.current) audio.current.playbackRate = speed
        }}>{[0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3].map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
        <label>Antecipar <select value={ahead} onChange={event => setAhead(Number(event.target.value))}>
          {[0, 1, 2, 4, 8].map(count => <option key={count} value={count}>{count} trechos</option>)}
        </select></label>
        <button type="button" aria-label="Voltar 15 segundos" disabled={!active} onClick={() => skip(-15)}>−15 s</button>
        <button type="button" aria-label="Avançar 15 segundos" disabled={!active} onClick={() => skip(15)}>+15 s</button>
      </div>
      <audio ref={audio} controls preload="metadata" onTimeUpdate={() => save()} onPause={() => save(true)} onSeeked={() => save(true)}
        onPlay={() => { if (playing.current) setNotice('') }}
        onEnded={() => { save(true); void next() }} onError={() => setError('Não foi possível carregar o áudio.')} />
      {!canPlay && <p>Instale a voz local com o script de instalação e reinicie o servidor.</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  </>
}
