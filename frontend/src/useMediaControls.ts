import { useEffect, useRef } from 'react'

type Controls = Partial<Record<MediaSessionAction, MediaSessionActionHandler>>

export function useMediaControls(title: string, artist: string, playing: boolean, controls: Controls) {
  const latest = useRef(controls)
  latest.current = controls
  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return
    const media = navigator.mediaSession
    const actions = Object.keys(latest.current) as MediaSessionAction[]
    media.metadata = new MediaMetadata({ title, artist, album: 'VoxPDF' })
    for (const action of actions) {
      try { media.setActionHandler(action, details => latest.current[action]?.(details)) } catch { /* optional action */ }
    }
    return () => {
      for (const action of actions) {
        try { media.setActionHandler(action, null) } catch { /* optional action */ }
      }
      media.metadata = null
      media.playbackState = 'none'
    }
  }, [title, artist])
  useEffect(() => {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
  }, [playing, title])
}
