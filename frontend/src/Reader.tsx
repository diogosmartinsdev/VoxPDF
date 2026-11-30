import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Headphones, Pause, Play, SlidersHorizontal } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, json, status, type BibleBook, type Document, type Progress, type Segment, type Voice } from './api'
import { Pdf } from './Pdf'
import { SummaryPanel } from './SummaryPanel'
import { AudioCollections, Bookmarks, BookSearch, type Bookmark, type ListeningItem } from './ReaderTools'
import { useMediaControls } from './useMediaControls'

export type SleepTimer = { minutes: string; deadline: number }

export function Reader({ doc, voices, queueItem, addToQueue, advanceQueue, sleepTimer, setSleepTimer }: {
  doc: Document; voices: Voice[]; queueItem?: ListeningItem
  sleepTimer: SleepTimer | null
  setSleepTimer: (timer: SleepTimer | null) => void
  addToQueue: (item: Omit<ListeningItem, 'id'>) => void
  advanceQueue: (id: string) => void
}) {
  const queryClient = useQueryClient()
  const [chapterSleep, setChapterSleep] = useState(false)
  const sleepDeadline = sleepTimer?.deadline ?? 0
  const sleepBoundary = useRef<number | undefined>(undefined)
  const queueRun = useRef<ListeningItem | undefined>(undefined)
  const base = `/documents/${doc.id}`
  const [page, setPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [active, setActive] = useState<number>()
  const [voice, setVoice] = useState('')
  const [rate, setRate] = useState(1)
  const [ahead, setAhead] = useState(2)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [mobilePane, setMobilePane] = useState<'text' | 'pdf'>('text')
  const [playerOptions, setPlayerOptions] = useState(false)
  const [mediaPlaying, setMediaPlaying] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const highlightedPassage = useRef<HTMLDivElement>(null)
  const rateRef = useRef(1)
  const controller = useRef<AbortController | null>(null)
  const playing = useRef<(Progress & { summary?: string }) | null>(null)
  const initialized = useRef(false)
  const savedAt = useRef(0)
  const saves = useRef(Promise.resolve())
  const progress = useQuery({ queryKey: ['progress', doc.id], queryFn: () => api<Progress | null>(base + '/progress') })
  const segments = useQuery({
    queryKey: ['segments', doc.id, page, doc.extracted],
    queryFn: () => api<Segment[]>(base + `/segments?page=${page}`),
  })
  const books = useQuery({
    queryKey: ['bible-books', doc.id], queryFn: () => api<BibleBook[]>(base + '/books'), staleTime: Infinity,
  }).data || []
  const chapters = useQuery({
    queryKey: ['chapters', doc.id], queryFn: () => api<BibleBook[]>(base + '/chapters'), staleTime: Infinity,
    enabled: books.length === 0,
  }).data || []
  const sections = books.length ? books : chapters
  const sectionIndex = sections.reduce((index, part, i) => part.page <= page ? i : index, -1)
  const bookRange = sectionIndex >= 0 ? {
    first: sections[sectionIndex].page,
    last: (sections[sectionIndex + 1]?.page ?? doc.pages + 1) - 1,
  } : undefined
  const bookIndex = books.reduce((current, book, index) => book.page <= page ? index : current, -1)
  const bibleMode = books.length > 0
  const previousTarget = bibleMode ? books[bookIndex - 1]?.page : page > 1 ? page - 1 : undefined
  const nextTarget = bibleMode ? books[bookIndex + 1]?.page : page < doc.pages ? page + 1 : undefined
  const availableVoices = voices.filter(item => item.available)
  const savedVoice = availableVoices.find(item => item.id === progress.data?.voice)?.id
  const selectedVoice = voice || savedVoice || availableVoices[0]?.id || ''
  const canPlay = availableVoices.some(item => item.id === selectedVoice)

  const scan = useMutation({
    mutationFn: (target: number) => api(base + '/ocr/' + target, { method: 'POST' }),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['segments', doc.id] }),
      queryClient.invalidateQueries({ queryKey: ['search', doc.id] }),
      queryClient.invalidateQueries({ queryKey: ['library'] }),
    ]),
  })

  async function enqueue(first: number, last: number, stream?: string) {
    await api(base + '/audio-collections', json('POST', {
      first_page: first, last_page: last, summary: stream, voice: selectedVoice,
    }))
    await queryClient.invalidateQueries({ queryKey: ['audio-collections', doc.id] })
  }

  function queueRange(first: number, last: number, stream?: string, label?: string) {
    addToQueue({ document: doc.id, title: label ? label + ' · ' + doc.title : doc.title, first, last, stream })
  }

  function showPage(target: number) {
    setPage(target)
    setMobilePane('text')
    document.querySelector('.page-toolbar')?.scrollIntoView({ block: 'start' })
  }

  function captureBookmark() {
    const current = playing.current
    if (current && audio.current) return { segment: current.segment, seconds: audio.current.currentTime, voice: current.voice }
    const segment = segments.data?.[0]
    if (segment) return { segment: segment.id, seconds: 0, voice: selectedVoice }
  }

  function openBookmark(item: Bookmark) {
    const voiceId = availableVoices.some(candidate => candidate.id === item.voice) ? item.voice : selectedVoice
    setVoice(voiceId)
    void play({ id: item.segment, page: item.page, text: item.text, summary_id: item.summary_id },
      { seconds: voiceId === item.voice ? item.seconds : 0, voice: voiceId, retry: true })
  }

  function stopForSleep() {
    setSleepTimer(null)
    sleepBoundary.current = undefined
    controller.current?.abort()
    save(true)
    audio.current?.pause()
    setPreparing(false)
    setChapterSleep(false)
    setNotice('Reprodução pausada pelo temporizador.')
  }

  function changeSleep(value: string) {
    setChapterSleep(value === 'chapter')
    sleepBoundary.current = value === 'chapter' ? bookRange?.last ?? page : undefined
    setSleepTimer(value === 'off' || value === 'chapter' ? null : {
      minutes: value, deadline: Date.now() + Number(value) * 60000,
    })
  }

  useEffect(() => {
    if (!sleepDeadline) return
    const timeout = window.setTimeout(stopForSleep, Math.max(0, sleepDeadline - Date.now()))
    return () => window.clearTimeout(timeout)
  }, [sleepDeadline])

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
  useEffect(() => {
    if (mobilePane === 'text' && window.matchMedia('(max-width: 780px)').matches) {
      highlightedPassage.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [active, mobilePane, segments.data])

  async function following(after: number, signal?: AbortSignal, summary?: string) {
    const params = new URLSearchParams({ after: String(after) })
    if (summary) params.set('summary', summary)
    return (await api<Segment[]>(base + '/segments?' + params, { signal }))[0]
  }

  async function exact(segment: number, signal?: AbortSignal) {
    return (await api<Segment[]>(base + '/segments?segment=' + segment, { signal }))[0]
  }

  useEffect(() => {
    const stored = progress.data
    if (!stored || initialized.current) return
    initialized.current = true
    const request = new AbortController()
    void exact(stored.segment, request.signal).then(segment => {
      if (segment?.id === stored.segment && !controller.current) setPage(segment.page)
    }).catch(() => undefined)
    return () => request.abort()
  }, [progress.data])

  function save(force = false) {
    const player = audio.current
    if (!player || !playing.current || playing.current.summary || (!force && Date.now() - savedAt.current < 1000)) return
    const state = { ...playing.current, seconds: player.currentTime }
    savedAt.current = Date.now()
    saves.current = saves.current.then(() => api<void>(base + '/progress', { ...json('PUT', state), keepalive: true }))
      .catch(() => setError('Não foi possível salvar a posição de reprodução.'))
  }

  function beginPlayback(keepQueue = false) {
    if (!keepQueue) queueRun.current = undefined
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
    setMediaPlaying(false)
    setPreparing(true)
    return request
  }

  function playbackError(reason: unknown, request: AbortController) {
    if (!request.signal.aborted) {
      setNotice('')
      setError((reason as Error).message)
      setPreparing(false)
    }
  }

  async function play(
    segment: Segment, options: { seconds?: number; retry?: boolean; voice?: string } = {}, request = beginPlayback(),
  ) {
    const readerVoice = options.voice ?? selectedVoice
    if (request.signal.aborted) return
    if (!canPlay || !audio.current) {
      setPreparing(false)
      return
    }
    if (!segment.summary_id) setPage(segment.page)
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
          playing.current = { segment: segment.id, voice: readerVoice, seconds: player.currentTime, summary: segment.summary_id }
          save(true)
          setNotice('')
          setPreparing(false)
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
    const request = beginPlayback(Boolean(queueRun.current))
    setNotice('Carregando o trecho…')
    try {
      const stored = progress.data
      const position = current?.segment || (resume ? stored?.segment : undefined)
      const segment = position ? await exact(position, request.signal) : await following(0, request.signal)
      if (request.signal.aborted) return
      if (segment) {
        const seconds = !current && resume && stored?.voice === selectedVoice ? stored.seconds : 0
        await play(segment, { seconds }, request)
      } else {
        setNotice('Ainda não há texto para narrar.')
        setPreparing(false)
      }
    } catch (reason) {
      playbackError(reason, request)
    }
  }

  async function playRange(item: ListeningItem) {
    const request = beginPlayback()
    queueRun.current = item
    setNotice('Carregando os trechos…')
    try {
      const params = new URLSearchParams({ first: String(item.first), last: String(item.last) })
      const route = item.stream ? '/segments?summary=' + item.stream : '/range-start?' + params
      const [segment] = await api<Segment[]>(base + route, { signal: request.signal })
      if (!segment) throw new Error('O intervalo ainda não tem texto disponível.')
      await play(segment, { retry: true }, request)
    } catch (reason) {
      playbackError(reason, request)
    }
  }

  useEffect(() => {
    if (queueItem?.document === doc.id && canPlay) void playRange(queueItem)
  }, [queueItem, canPlay])

  async function jumpToPage(target: number) {
    const request = beginPlayback()
    setPage(target)
    setPageInput(String(target))
    setNotice('')
    if (!canPlay) {
      setPreparing(false)
      return
    }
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
          setPreparing(false)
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
    if (!current || !request || request.signal.aborted) return
    if (sleepDeadline && Date.now() >= sleepDeadline) {
      stopForSleep()
      return
    }
    try {
      let segment = await following(current.segment, request.signal, current.summary)
      if (request.signal.aborted) return
      if (sleepBoundary.current !== undefined && (!segment || (!current.summary && segment.page > sleepBoundary.current))) {
        stopForSleep()
        return
      }
      const item = queueRun.current
      if (item && (!segment || (!item.stream && segment.page > item.last))) {
        queueRun.current = undefined
        setNotice('Fim do intervalo.')
        if (item.id) advanceQueue(item.id)
        return
      }
      if (current.summary && !segment) {
        setNotice('Fim do resumo ou da tradução.')
        return
      }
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
      if (sleepBoundary.current !== undefined && segment && segment.page > sleepBoundary.current) {
        stopForSleep()
        return
      }
      if (segment && !request.signal.aborted) await play(segment, {}, beginPlayback(Boolean(queueRun.current)))
    } catch (reason) {
      if (!request.signal.aborted) setError((reason as Error).message)
    }
  }

  useMediaControls(doc.title, doc.author, mediaPlaying, {
    play: () => void start(Boolean(progress.data)),
    pause: () => audio.current?.pause(),
    seekbackward: details => skip(-(details.seekOffset || 15)),
    seekforward: details => skip(details.seekOffset || 15),
    seekto: details => {
      if (audio.current && Number.isFinite(audio.current.duration) && details.seekTime !== undefined) {
        audio.current.currentTime = Math.min(audio.current.duration, Math.max(0, details.seekTime))
        save(true)
      }
    },
    nexttrack: () => {
      if (queueRun.current || playing.current?.summary) void next()
      else if (nextTarget !== undefined) void jumpToPage(nextTarget)
    },
    previoustrack: () => {
      if (queueRun.current || playing.current?.summary) skip(-15)
      else if (previousTarget !== undefined) void jumpToPage(previousTarget)
    },
  })

  const textTools = {
    doc, page, canPlay, active, showPage, bookRange,
    play: (segment: Segment) => void play(segment, { retry: true }),
    enqueue: (stream: string, first: number, last: number) => enqueue(first, last, stream),
    queue: (stream: string, first: number, last: number, label: string) => queueRange(first, last, stream, label),
  }

  return <>
    <header className="reading-title"><h1>{doc.title}</h1>{doc.author && <p>{doc.author}</p>}</header>
    <div className="toolbar page-toolbar">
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
    <Bookmarks doc={doc} canPlay={canPlay} capture={captureBookmark} play={openBookmark} />
    <BookSearch doc={doc} canPlay={canPlay} show={showPage} play={textTools.play} />
    <SummaryPanel {...textTools} />
    <SummaryPanel {...textTools} translation />
    <AudioCollections doc={doc} page={page} voice={canPlay ? selectedVoice : ''}
      enqueue={enqueue} addToQueue={queueRange} bookRange={bookRange}
      listen={(first, last) => void playRange({ id: '', document: doc.id, title: doc.title, first, last })} />
    <div className="mobile-view-switch" aria-label="Modo de leitura">
      <button type="button" aria-pressed={mobilePane === 'text'} onClick={() => setMobilePane('text')}>Texto</button>
      <button type="button" aria-pressed={mobilePane === 'pdf'} onClick={() => setMobilePane('pdf')}>PDF original</button>
    </div>
    <div className="pages" data-mobile-pane={mobilePane}>
      <section className="paper" aria-label="PDF original"><Pdf url={`/api${base}/file`} page={page} /></section>
      <section className="transcript">
        <h2>Texto extraído</h2>
        {segments.isError && <p role="alert">Não foi possível carregar o texto.</p>}
        {segments.data?.length === 0 && <p>{page > doc.extracted ? status(doc) : 'Esta página não tem texto extraível.'}</p>}
        {segments.data?.length === 0 && page <= doc.extracted && <>
          <button type="button" disabled={scan.isPending} onClick={() => scan.mutate(page)}>
            {scan.isPending ? 'Reconhecendo texto…' : 'Reconhecer texto desta página (OCR)'}
          </button>
          {scan.error && <p role="alert">{scan.error.message}</p>}
        </>}
        {segments.data?.map(segment => <div key={segment.id} className={active === segment.id ? 'highlight' : 'passage'}
          ref={active === segment.id ? highlightedPassage : undefined}>
          <button title="Ouvir este trecho" aria-label="Ouvir este trecho" disabled={!canPlay}
            onClick={() => void play(segment, { retry: true })}><Headphones size={17} /></button>
          <p>{segment.text}</p>
        </div>)}
      </section>
    </div>
    <section className="player" aria-label="Player">
      <div className="mobile-transport">
        <button type="button" className="mobile-play primary" aria-label={mediaPlaying ? 'Pausar narração' : 'Reproduzir narração'}
          disabled={!canPlay || !doc.extracted || preparing} onClick={() => {
            if (mediaPlaying) audio.current?.pause()
            else void start(Boolean(progress.data))
          }}>{mediaPlaying ? <Pause size={21} /> : <Play size={21} />}</button>
        <div className="mobile-page-controls">
          <button type="button" aria-label={bibleMode ? 'Ouvir livro anterior' : 'Ouvir página anterior'}
            disabled={previousTarget === undefined} onClick={() => {
              if (previousTarget !== undefined) void jumpToPage(previousTarget)
            }}><ChevronLeft size={20} /></button>
          {bibleMode ? <select aria-label="Livro bíblico" value={books[bookIndex]?.page ?? ''}
            onChange={event => void jumpToPage(Number(event.target.value))}>
            <option value="" disabled>Escolher livro</option>
            {books.map(book => <option key={book.name} value={book.page}>{book.name}</option>)}
          </select> : <span>{page} / {doc.pages}</span>}
          <button type="button" aria-label={bibleMode ? 'Ouvir próximo livro' : 'Ouvir próxima página'}
            disabled={nextTarget === undefined} onClick={() => {
              if (nextTarget !== undefined) void jumpToPage(nextTarget)
            }}><ChevronRight size={20} /></button>
        </div>
        <button type="button" aria-label="Ajustes de áudio" aria-expanded={playerOptions} aria-controls="reader-player-options"
          onClick={() => setPlayerOptions(open => !open)}><SlidersHorizontal size={19} /></button>
      </div>
      <div className="player-options" id="reader-player-options" data-open={playerOptions}>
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
        <label>Temporizador <select value={chapterSleep ? 'chapter' : sleepTimer?.minutes ?? 'off'} onChange={event => changeSleep(event.target.value)}>
          <option value="off">Desligado</option>
          {[15, 30, 60].map(minutes => <option key={minutes} value={minutes}>{minutes} min</option>)}
          <option value="chapter">{bookRange ? 'Fim do capítulo ou livro' : 'Fim da página'}</option>
        </select></label>
        <button type="button" aria-label="Voltar 15 segundos" disabled={!active} onClick={() => skip(-15)}>−15 s</button>
        <button type="button" aria-label="Avançar 15 segundos" disabled={!active} onClick={() => skip(15)}>+15 s</button>
      </div>
        <audio ref={audio} controls preload="metadata" onTimeUpdate={() => {
          if (sleepDeadline && Date.now() >= sleepDeadline) stopForSleep()
          else save()
        }} onSeeked={() => save(true)}
          onPause={() => { setMediaPlaying(false); save(true) }}
          onPlay={() => { setMediaPlaying(true); if (playing.current) setNotice('') }}
          onEnded={() => { setMediaPlaying(false); save(true); void next() }}
          onError={() => { setMediaPlaying(false); setError('Não foi possível carregar o áudio.') }} />
      </div>
      {!canPlay && <p>Instale a voz local com o script de instalação e reinicie o servidor.</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  </>
}
