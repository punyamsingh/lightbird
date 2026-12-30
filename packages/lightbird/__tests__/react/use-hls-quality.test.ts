import { renderHook, act } from '@testing-library/react'
import type { RefObject } from 'react'

// hls.js is dynamically imported inside HLSPlayer.initialize(); mock it so the
// real streaming engine never loads and we can drive events from the test.
jest.mock('hls.js', () => {
  const instances: MockHls[] = []

  const Events = {
    MANIFEST_PARSED: 'hlsManifestParsed',
    LEVEL_SWITCHED: 'hlsLevelSwitched',
    AUDIO_TRACKS_UPDATED: 'hlsAudioTracksUpdated',
    AUDIO_TRACK_SWITCHING: 'hlsAudioTrackSwitching',
    LEVELS_UPDATED: 'hlsLevelsUpdated',
  }

  class MockHls {
    static isSupported = jest.fn(() => true)
    static instances = instances
    static Events = Events
    static DefaultConfig = jest.requireActual('hls.js').DefaultConfig
    static reset() {
      instances.length = 0
      MockHls.isSupported.mockReset()
      MockHls.isSupported.mockReturnValue(true)
    }

    loadSource = jest.fn()
    attachMedia = jest.fn()
    destroy = jest.fn()
    audioTracks: Array<{ id: number; name: string; lang?: string }> = []
    levels: Array<{ height: number; bitrate: number; name: string }> = []
    audioTrack = -1
    // As in hls.js: setting currentLevel pins a level, reading it gives the one that plays.
    playingLevel = -1
    manualLevel = -1
    get currentLevel() { return this.playingLevel }
    set currentLevel(level: number) { this.manualLevel = level }

    private listeners = new Map<string, Set<(...args: unknown[]) => void>>()
    on = jest.fn((event: string, cb: (...args: unknown[]) => void) => {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set())
      this.listeners.get(event)!.add(cb)
    })
    off = jest.fn((event: string, cb: (...args: unknown[]) => void) => {
      this.listeners.get(event)?.delete(cb)
    })
    emit(event: string) {
      this.listeners.get(event)?.forEach((cb) => cb())
    }

    constructor() {
      instances.push(this)
    }
  }

  return { __esModule: true, default: MockHls }
})

import HlsImport from 'hls.js'
import { HLSPlayer } from '../../src/players/hls-player'
import type { VideoPlayer } from '../../src/video-processor'
import { useHlsQuality } from '../../src/react/use-hls-quality'

const MockHls = HlsImport as unknown as {
  isSupported: jest.Mock
  reset: () => void
  Events: { MANIFEST_PARSED: string; LEVEL_SWITCHED: string; LEVELS_UPDATED: string }
  instances: Array<{
    levels: Array<{ height: number; bitrate: number; name: string }>
    playingLevel: number
    manualLevel: number
    emit: (event: string) => void
  }>
}

const HLS_URL = 'https://example.com/stream.m3u8'

function refTo(player: VideoPlayer | null): RefObject<VideoPlayer | null> {
  return { current: player }
}

async function loadHlsPlayer(): Promise<HLSPlayer> {
  const player = new HLSPlayer(HLS_URL)
  await player.initialize(document.createElement('video'))
  return player
}

beforeEach(() => {
  MockHls.reset()
})

describe('useHlsQuality', () => {
  it('returns empty levels and a no-op when the player is null', () => {
    const { result } = renderHook(() => useHlsQuality(refTo(null)))
    expect(result.current.qualityLevels).toEqual([])
    expect(result.current.currentLevel).toBe(-1)
    expect(() => result.current.setLevel(0)).not.toThrow()
  })

  it('returns empty levels when the player is not an HLSPlayer', () => {
    const notHls = {} as VideoPlayer
    const { result } = renderHook(() => useHlsQuality(refTo(notHls)))
    expect(result.current.qualityLevels).toEqual([])
    expect(result.current.currentLevel).toBe(-1)
  })

  it('exposes the renditions of a loaded HLS stream', async () => {
    const player = await loadHlsPlayer()
    MockHls.instances[0].levels = [
      { height: 1080, bitrate: 8_000_000, name: '1080p' },
      { height: 720, bitrate: 4_000_000, name: '720p' },
    ]
    const { result } = renderHook(() => useHlsQuality(refTo(player)))
    expect(result.current.qualityLevels).toEqual([
      { index: 0, height: 1080, bitrate: 8_000_000, name: '1080p' },
      { index: 1, height: 720, bitrate: 4_000_000, name: '720p' },
    ])
    expect(result.current.currentLevel).toBe(-1)
  })

  it('knows an HLS player from another bundle, and waits for its manifest', async () => {
    // The published hooks carry their own copy of the class, so instanceof fails.
    const player = Object.setPrototypeOf(new HLSPlayer(HLS_URL), Object.create(null, Object.getOwnPropertyDescriptors(HLSPlayer.prototype))) as HLSPlayer
    expect(player instanceof HLSPlayer).toBe(false)
    const { result } = renderHook(() => useHlsQuality(refTo(player)))
    expect(result.current.qualityLevels).toEqual([])
    await player.initialize(document.createElement('video'))
    act(() => {
      MockHls.instances[0].levels = [{ height: 720, bitrate: 4_000_000, name: '720p' }]
      MockHls.instances[0].emit(MockHls.Events.MANIFEST_PARSED)
    })
    expect(result.current.qualityLevels).toHaveLength(1)
  })

  it('setLevel requests the level and leaves the playing one to hls.js', async () => {
    const player = await loadHlsPlayer()
    const hls = MockHls.instances[0]
    hls.levels = [
      { height: 1080, bitrate: 8_000_000, name: '1080p' },
      { height: 720, bitrate: 4_000_000, name: '720p' },
    ]
    const { result } = renderHook(() => useHlsQuality(refTo(player)))
    act(() => {
      hls.playingLevel = 0
      hls.emit(MockHls.Events.LEVEL_SWITCHED)
    })
    expect(result.current).toMatchObject({ requestedLevel: -1, isAuto: true, currentLevel: 0 })

    act(() => result.current.setLevel(1))
    expect(hls.manualLevel).toBe(1)
    expect(result.current).toMatchObject({ requestedLevel: 1, isAuto: false, currentLevel: 0 })

    act(() => {
      hls.playingLevel = 1
      hls.emit(MockHls.Events.LEVEL_SWITCHED)
    })
    expect(result.current).toMatchObject({ requestedLevel: 1, currentLevel: 1 })

    // Auto keeps showing what plays.
    act(() => result.current.setLevel(-1))
    expect(result.current).toMatchObject({ requestedLevel: -1, isAuto: true, currentLevel: 1 })
  })

  it('follows hls.js when a removed level clears the pin', async () => {
    const player = await loadHlsPlayer()
    const hls = MockHls.instances[0]
    hls.levels = [
      { height: 1080, bitrate: 8_000_000, name: '1080p' },
      { height: 720, bitrate: 4_000_000, name: '720p' },
    ]
    const { result } = renderHook(() => useHlsQuality(refTo(player)))
    act(() => result.current.setLevel(1))
    act(() => {
      hls.levels = hls.levels.slice(0, 1)
      hls.manualLevel = -1
      hls.emit(MockHls.Events.LEVELS_UPDATED)
    })
    expect(result.current.qualityLevels).toHaveLength(1)
    expect(result.current.isAuto).toBe(true)
  })

  it('keeps currentLevel in sync with LEVEL_SWITCHED events', async () => {
    const player = await loadHlsPlayer()
    const hls = MockHls.instances[0]
    hls.levels = [
      { height: 1080, bitrate: 8_000_000, name: '1080p' },
      { height: 720, bitrate: 4_000_000, name: '720p' },
    ]
    const { result } = renderHook(() => useHlsQuality(refTo(player)))
    act(() => {
      hls.playingLevel = 0
      hls.emit(MockHls.Events.LEVEL_SWITCHED)
    })
    expect(result.current.currentLevel).toBe(0)
  })
})
