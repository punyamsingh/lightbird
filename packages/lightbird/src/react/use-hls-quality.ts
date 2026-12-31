import { useState, useEffect, useCallback, type RefObject } from 'react'
import type { HLSPlayer } from '../players/hls-player'
import type { VideoPlayer } from '../video-processor'
import type { QualityLevel } from '../types'

export interface UseHlsQualityReturn {
  /** Available renditions. Empty unless an HLS stream with levels is loaded. */
  qualityLevels: QualityLevel[]
  /** Index of the rendition currently playing, or -1 when none is known yet. */
  currentLevel: number
  /** The quality level the user requested: -1 for Auto, otherwise the pinned level index. */
  requestedLevel: number
  /** True when automatic (ABR) selection is active. */
  isAuto: boolean
  /** Switch to a level by index (-1 = auto). No-op when not playing HLS. */
  setLevel: (idx: number) => void
}

/**
 * The player, if it plays HLS. The package ships its hooks and its players in separate
 * bundles with a copy of the class in each, so `instanceof` would never match.
 */
function asHlsPlayer(player: VideoPlayer | null): HLSPlayer | null {
  return player && 'getQualityLevels' in player ? (player as HLSPlayer) : null
}

/**
 * Exposes the quality levels of the currently loaded HLS stream and lets the
 * caller switch between them. Returns an empty list and a no-op `setLevel` when
 * the player is not an {@link HLSPlayer}.
 *
 * The list, the active level and the requested level are kept in sync via
 * {@link HLSPlayer.onMetadataChange}, which fires on manifest parse, when the
 * level list changes and on every `LEVEL_SWITCHED` event. The requested level is
 * the user's explicit choice (Auto or a pinned rendition); the active level is
 * what hls.js is actually playing and may differ while ABR adapts.
 */
export function useHlsQuality(
  playerRef: RefObject<VideoPlayer | null>,
): UseHlsQualityReturn {
  const [qualityLevels, setQualityLevels] = useState<QualityLevel[]>([])
  const [currentLevel, setCurrentLevel] = useState<number>(-1)
  const [requestedLevel, setRequestedLevel] = useState<number>(-1)

  // Read the current player on every render so the effect re-runs once the
  // player is created (the parent re-renders when the stream becomes ready).
  const player = asHlsPlayer(playerRef.current)

  useEffect(() => {
    if (!player) {
      setQualityLevels([])
      setCurrentLevel(-1)
      setRequestedLevel(-1)
      return
    }

    const refresh = () => {
      setQualityLevels(player.getQualityLevels())
      setCurrentLevel(player.getCurrentLevel())
      setRequestedLevel(player.getRequestedLevel())
    }

    refresh()
    return player.onMetadataChange(refresh)
  }, [player])

  const setLevel = useCallback(
    (idx: number) => {
      const current = asHlsPlayer(playerRef.current)
      if (!current) return
      current.setQualityLevel(idx)
      // Reflect the request immediately. The playing rendition changes later,
      // when LEVEL_SWITCHED reports it.
      setRequestedLevel(idx)
    },
    [playerRef],
  )

  const isAuto = requestedLevel === -1

  return { qualityLevels, currentLevel, requestedLevel, isAuto, setLevel }
}
