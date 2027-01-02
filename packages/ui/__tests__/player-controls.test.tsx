import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { useCompactLayout } from "../src/hooks/use-compact-layout";
jest.mock("../src/hooks/use-compact-layout", () => ({ useCompactLayout: jest.fn(() => false) }));
import PlayerControls from '../src/player-controls';
import type { VideoFilters, Chapter, LiveWindow, QualityLevel } from '@lightbird/core';

const defaultFilters: VideoFilters = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  hue: 0,
};

const defaultProps = {
  isPlaying: false,
  progress: 0,
  duration: 100,
  volume: 1,
  isMuted: false,
  playbackRate: 1,
  loop: false,
  isFullScreen: false,
  filters: defaultFilters,
  zoom: 1,
  subtitles: [],
  activeSubtitle: '-1',
  audioTracks: [],
  activeAudioTrack: '0',
  onPlayPause: jest.fn(),
  onSeek: jest.fn(),
  onVolumeChange: jest.fn(),
  onMuteToggle: jest.fn(),
  onPlaybackRateChange: jest.fn(),
  onLoopToggle: jest.fn(),
  onFullScreenToggle: jest.fn(),
  onFrameStep: jest.fn(),
  onScreenshot: jest.fn(),
  onNext: jest.fn(),
  onPrevious: jest.fn(),
  onFiltersChange: jest.fn(),
  onZoomChange: jest.fn(),
  onSubtitleChange: jest.fn(),
  onAudioTrackChange: jest.fn(),
};

describe('PlayerControls', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useCompactLayout).mockReturnValue(false);
  });

  it('renders without crashing', () => {
    render(<PlayerControls {...defaultProps} />);
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
  });

  it('gives no element of the bar a transition on every property', () => {
    // Such a transition also runs on first paint, from the browser's default
    // colours, and shows the seek and volume tracks as bright bars.
    const { container } = render(<PlayerControls {...defaultProps} />);
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Volume' })).toBeInTheDocument();
    expect(container.querySelector('.transition-all')).toBeNull();
  });

  describe('with a live stream', () => {
    const liveWindow: LiveWindow = { kind: 'live', start: 100, edge: 110, target: 108, canSeek: true };

    it('says that it is live, without a way to go there', () => {
      render(<PlayerControls {...defaultProps} liveWindow={liveWindow} progress={107.5} />);
      expect(screen.getByText('LIVE')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Go Live' })).not.toBeInTheDocument();
    });

    it('offers to go live once it is behind, until it is there', () => {
      const onLiveSeek = jest.fn();
      const controls = (progress: number) => <PlayerControls {...defaultProps} liveWindow={liveWindow} progress={progress} onLiveSeek={onLiveSeek} />;
      const { rerender } = render(controls(104));
      const button = screen.getByRole('button', { name: 'Go Live' });
      expect(button).toHaveTextContent('6s behind');
      fireEvent.click(button);
      expect(onLiveSeek).toHaveBeenCalledWith();
      rerender(controls(108));
      expect(button).not.toBeInTheDocument();
      expect(screen.getByText('LIVE')).toBeInTheDocument();
    });
  });

  it('shows 8 speed options when the speed selector is opened', () => {
    render(<PlayerControls {...defaultProps} />);
    const speedButton = screen.getByText('1x');
    fireEvent.click(speedButton);
    const radioItems = screen.getAllByRole('radio');
    expect(radioItems).toHaveLength(8);
  });

  it('calls onPlayPause when the play/pause button is clicked', () => {
    render(<PlayerControls {...defaultProps} />);
    // Play/pause is the 2nd button (index 1), after Previous
    const buttons = screen.getAllByRole('button');
    fireEvent.click(buttons[1]);
    expect(defaultProps.onPlayPause).toHaveBeenCalledTimes(1);
  });

  it('calls onMuteToggle when the mute button is clicked', () => {
    render(<PlayerControls {...defaultProps} />);
    // Mute is the 4th button (index 3): Previous, Play/Pause, Next, Mute
    const buttons = screen.getAllByRole('button');
    fireEvent.click(buttons[3]);
    expect(defaultProps.onMuteToggle).toHaveBeenCalledTimes(1);
  });

  it('calls onFullScreenToggle when the fullscreen button is clicked', () => {
    render(<PlayerControls {...defaultProps} />);
    const buttons = screen.getAllByRole('button');
    // Fullscreen is the last button
    fireEvent.click(buttons[buttons.length - 1]);
    expect(defaultProps.onFullScreenToggle).toHaveBeenCalledTimes(1);
  });

  it('calls onScreenshot when the Screenshot item is clicked from the settings menu', () => {
    render(<PlayerControls {...defaultProps} />);
    fireEvent.click(screen.getByLabelText('Settings'));
    fireEvent.click(screen.getByText('Screenshot'));
    expect(defaultProps.onScreenshot).toHaveBeenCalledTimes(1);
  });

  it('calls onPrevious when the previous button is clicked', () => {
    render(<PlayerControls {...defaultProps} />);
    const buttons = screen.getAllByRole('button');
    fireEvent.click(buttons[0]);
    expect(defaultProps.onPrevious).toHaveBeenCalledTimes(1);
  });

  it('calls onNext when the next button is clicked', () => {
    render(<PlayerControls {...defaultProps} />);
    const buttons = screen.getAllByRole('button');
    fireEvent.click(buttons[2]);
    expect(defaultProps.onNext).toHaveBeenCalledTimes(1);
  });

  it('shows the current playback rate in the speed button', () => {
    render(<PlayerControls {...defaultProps} playbackRate={1.5} />);
    expect(screen.getByText('1.5x')).toBeInTheDocument();
  });

  it('calls onPlaybackRateChange when a speed option is selected', () => {
    render(<PlayerControls {...defaultProps} />);
    fireEvent.click(screen.getByText('1x'));
    // Find and click the 2x option
    const twoXLabel = screen.getByText('2x');
    fireEvent.click(twoXLabel);
    expect(defaultProps.onPlaybackRateChange).toHaveBeenCalledWith(2);
  });

  describe('Picture-in-Picture button (inside settings menu)', () => {
    it('does not render PiP button when pipSupported=false', () => {
      render(<PlayerControls {...defaultProps} pipSupported={false} />);
      fireEvent.click(screen.getByLabelText('Settings'));
      expect(screen.queryByLabelText(/picture-in-picture/i)).not.toBeInTheDocument();
    });

    it('renders PiP button when pipSupported=true', () => {
      render(<PlayerControls {...defaultProps} pipSupported={true} onTogglePiP={jest.fn()} />);
      fireEvent.click(screen.getByLabelText('Settings'));
      expect(screen.getByLabelText('Enter picture-in-picture')).toBeInTheDocument();
    });

    it('clicking PiP button calls onTogglePiP', () => {
      const onTogglePiP = jest.fn();
      render(<PlayerControls {...defaultProps} pipSupported={true} onTogglePiP={onTogglePiP} />);
      fireEvent.click(screen.getByLabelText('Settings'));
      fireEvent.click(screen.getByLabelText('Enter picture-in-picture'));
      expect(onTogglePiP).toHaveBeenCalledTimes(1);
    });

    it('shows "Exit picture-in-picture" label when isPiP=true', () => {
      render(<PlayerControls {...defaultProps} pipSupported={true} isPiP={true} onTogglePiP={jest.fn()} />);
      fireEvent.click(screen.getByLabelText('Settings'));
      expect(screen.getByLabelText('Exit picture-in-picture')).toBeInTheDocument();
    });

    it('shows "Enter picture-in-picture" label when isPiP=false', () => {
      render(<PlayerControls {...defaultProps} pipSupported={true} isPiP={false} onTogglePiP={jest.fn()} />);
      fireEvent.click(screen.getByLabelText('Settings'));
      expect(screen.getByLabelText('Enter picture-in-picture')).toBeInTheDocument();
    });
  });
});

const mockChapters: Chapter[] = [
  { index: 0, title: 'Introduction', startTime: 0, endTime: 142.5 },
  { index: 1, title: 'Act 1', startTime: 142.5, endTime: 300 },
  { index: 2, title: 'Credits', startTime: 300, endTime: 600 },
];

describe('PlayerControls — chapters', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useCompactLayout).mockReturnValue(false);
  });

  it('renders no chapter tick marks when chapters prop is empty', () => {
    render(<PlayerControls {...defaultProps} chapters={[]} duration={600} />);
    expect(screen.queryAllByTestId('chapter-tick')).toHaveLength(0);
  });

  it('renders n-1 chapter tick marks for n chapters (skips first)', () => {
    render(<PlayerControls {...defaultProps} chapters={mockChapters} duration={600} />);
    const ticks = screen.getAllByTestId('chapter-tick');
    // 3 chapters → 2 ticks (skip index 0)
    expect(ticks).toHaveLength(2);
  });

  it('does not show the chapters button when chapters is empty', () => {
    render(<PlayerControls {...defaultProps} chapters={[]} />);
    expect(screen.queryByRole('button', { name: /chapters/i })).toBeNull();
  });

  it('shows the chapters button when chapters are provided', () => {
    render(<PlayerControls {...defaultProps} chapters={mockChapters} duration={600} />);
    expect(screen.getByRole('button', { name: /chapters/i })).toBeInTheDocument();
  });

  it('calls onGoToChapter with correct index when a chapter item is clicked', () => {
    const onGoToChapter = jest.fn();
    render(
      <PlayerControls
        {...defaultProps}
        chapters={mockChapters}
        duration={600}
        onGoToChapter={onGoToChapter}
      />,
    );
    // Open the chapters popover
    fireEvent.click(screen.getByRole('button', { name: /chapters/i }));
    // Click 'Act 1' (index 1)
    fireEvent.click(screen.getByText('Act 1'));
    expect(onGoToChapter).toHaveBeenCalledWith(1);
  });
});

// jsdom returns a zero-sized rect by default; mock a 100px-wide seek bar.
function mockSeekBarRect(el: HTMLElement) {
  jest.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    width: 100,
    top: 0,
    height: 8,
    right: 100,
    bottom: 8,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('PlayerControls — seek-hover preview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useCompactLayout).mockReturnValue(false);
  });

  it('calls onSeekHover with the hovered timestamp on mouse move over the seek bar', () => {
    const onSeekHover = jest.fn();
    render(<PlayerControls {...defaultProps} duration={200} onSeekHover={onSeekHover} />);
    const seekBar = screen.getByTestId('seek-bar');
    mockSeekBarRect(seekBar);

    fireEvent.mouseMove(seekBar, { clientX: 50 });
    // 50% of a 200s video
    expect(onSeekHover).toHaveBeenCalledWith(100);
  });

  it('shows a preview tooltip with the formatted timestamp while hovering', () => {
    render(<PlayerControls {...defaultProps} duration={200} />);
    const seekBar = screen.getByTestId('seek-bar');
    mockSeekBarRect(seekBar);

    fireEvent.mouseMove(seekBar, { clientX: 50 });
    expect(screen.getByTestId('seek-preview')).toBeInTheDocument();
    expect(screen.getByText('01:40')).toBeInTheDocument();
  });

  it('renders the captured thumbnail image when seekPreviewThumbnail is provided', () => {
    render(
      <PlayerControls
        {...defaultProps}
        duration={200}
        seekPreviewThumbnail="data:image/jpeg;base64,XYZ"
      />,
    );
    const seekBar = screen.getByTestId('seek-bar');
    mockSeekBarRect(seekBar);

    fireEvent.mouseMove(seekBar, { clientX: 25 });
    const img = screen.getByTestId('seek-preview').querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('data:image/jpeg;base64,XYZ');
  });

  it('hides the preview and calls onSeekHover(null) on mouse leave', () => {
    const onSeekHover = jest.fn();
    render(<PlayerControls {...defaultProps} duration={200} onSeekHover={onSeekHover} />);
    const seekBar = screen.getByTestId('seek-bar');
    mockSeekBarRect(seekBar);

    fireEvent.mouseMove(seekBar, { clientX: 50 });
    expect(screen.getByTestId('seek-preview')).toBeInTheDocument();

    fireEvent.mouseLeave(seekBar);
    expect(screen.queryByTestId('seek-preview')).not.toBeInTheDocument();
    expect(onSeekHover).toHaveBeenLastCalledWith(null);
  });

  it('does not call onSeekHover when duration is zero', () => {
    const onSeekHover = jest.fn();
    render(<PlayerControls {...defaultProps} duration={0} onSeekHover={onSeekHover} />);
    const seekBar = screen.getByTestId('seek-bar');
    mockSeekBarRect(seekBar);

    fireEvent.mouseMove(seekBar, { clientX: 50 });
    expect(onSeekHover).not.toHaveBeenCalled();
  });
});

describe('PlayerControls — A-B loop', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useCompactLayout).mockReturnValue(false);
  });

  // A-B loop has no visible button anymore — it is keyboard-only.
  // The seek-bar markers / region remain as visual confirmation that the
  // shortcut took effect, so the rest of the suite still covers them.

  it('renders no A-B markers when no points are set', () => {
    render(<PlayerControls {...defaultProps} duration={200} onABLoopCycle={jest.fn()} />);
    expect(screen.queryByTestId('ab-marker-a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ab-marker-b')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ab-loop-region')).not.toBeInTheDocument();
  });

  it('renders marker A positioned by ratio when point A is set', () => {
    render(
      <PlayerControls
        {...defaultProps}
        duration={200}
        onABLoopCycle={jest.fn()}
        abLoop={{ pointA: 50, pointB: null, isLooping: false }}
      />,
    );
    expect(screen.getByTestId('ab-marker-a')).toHaveStyle({ left: '25%' });
    expect(screen.queryByTestId('ab-marker-b')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ab-loop-region')).not.toBeInTheDocument();
  });

  it('renders both markers and the loop region when the loop is active', () => {
    render(
      <PlayerControls
        {...defaultProps}
        duration={200}
        onABLoopCycle={jest.fn()}
        abLoop={{ pointA: 50, pointB: 150, isLooping: true }}
      />,
    );
    expect(screen.getByTestId('ab-marker-a')).toHaveStyle({ left: '25%' });
    expect(screen.getByTestId('ab-marker-b')).toHaveStyle({ left: '75%' });
    expect(screen.getByTestId('ab-loop-region')).toHaveStyle({ left: '25%', width: '50%' });
  });

});

const mockQualityLevels: QualityLevel[] = [
  { index: 0, height: 1080, bitrate: 8_000_000, name: '1080p' },
  { index: 1, height: 720, bitrate: 4_000_000, name: '720p' },
];

describe('PlayerControls — quality selector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useCompactLayout).mockReturnValue(false);
  });

  it('does not render the quality button when there are no levels', () => {
    render(<PlayerControls {...defaultProps} qualityLevels={[]} onSetQualityLevel={jest.fn()} />);
    expect(screen.queryByRole('button', { name: /quality/i })).not.toBeInTheDocument();
  });

  it('does not render the quality button when there is only one level', () => {
    render(
      <PlayerControls
        {...defaultProps}
        qualityLevels={[mockQualityLevels[0]]}
        onSetQualityLevel={jest.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /quality/i })).not.toBeInTheDocument();
  });

  it('renders the quality button when there are multiple levels', () => {
    render(
      <PlayerControls
        {...defaultProps}
        qualityLevels={mockQualityLevels}
        onSetQualityLevel={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /quality/i })).toBeInTheDocument();
  });

  it('shows Auto plus one option per level when opened', () => {
    render(
      <PlayerControls
        {...defaultProps}
        qualityLevels={mockQualityLevels}
        onSetQualityLevel={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /quality/i }));
    expect(screen.getByText('Auto')).toBeInTheDocument();
    expect(screen.getByText('1080p · 8 Mbps')).toBeInTheDocument();
    expect(screen.getByText('720p · 4 Mbps')).toBeInTheDocument();
  });

  it('calls onSetQualityLevel with the selected level index', () => {
    const onSetQualityLevel = jest.fn();
    render(
      <PlayerControls
        {...defaultProps}
        qualityLevels={mockQualityLevels}
        onSetQualityLevel={onSetQualityLevel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /quality/i }));
    fireEvent.click(screen.getByText('720p · 4 Mbps'));
    expect(onSetQualityLevel).toHaveBeenCalledWith(1);
  });

  it('calls onSetQualityLevel with -1 when Auto is selected', () => {
    const onSetQualityLevel = jest.fn();
    render(
      <PlayerControls
        {...defaultProps}
        qualityLevels={mockQualityLevels}
        currentQualityLevel={0}
        onSetQualityLevel={onSetQualityLevel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /quality/i }));
    fireEvent.click(screen.getByText('Auto'));
    expect(onSetQualityLevel).toHaveBeenCalledWith(-1);
  });

  it('keeps Auto selected and names the rendition that is playing', () => {
    render(
      <PlayerControls
        {...defaultProps}
        qualityLevels={mockQualityLevels}
        currentQualityLevel={1}
        requestedQualityLevel={-1}
        onSetQualityLevel={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /quality/i }));
    expect(screen.getByRole('radio', { name: 'Auto (playing 720p)' })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^720p/ })).not.toBeChecked();
  });

  it('does not call a pinned level active before it plays', () => {
    render(
      <PlayerControls
        {...defaultProps}
        qualityLevels={mockQualityLevels}
        currentQualityLevel={1}
        requestedQualityLevel={0}
        onSetQualityLevel={jest.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /quality/i }));
    expect(screen.getByRole('radio', { name: '1080p · 8 Mbps' })).toBeChecked();
    expect(screen.queryByText('(active)')).not.toBeInTheDocument();
  });
});


describe('track menus', () => {
  const subtitles = [
    { id: '0', name: 'Track 1', lang: 'unknown', type: 'embedded' as const },
    { id: '1', name: 'Track 2 - [English]', lang: 'eng', type: 'embedded' as const },
    { id: '2', name: 'mine.srt', lang: 'unknown', type: 'external' as const },
  ];

  it('leads with the language and opens on the chosen subtitle', async () => {
    const onSubtitleChange = jest.fn();
    render(<PlayerControls {...defaultProps} subtitles={subtitles} activeSubtitle="1" onSubtitleChange={onSubtitleChange} onSubtitleUpload={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Subtitles' }));
    const chosen = screen.getByRole('radio', { name: 'English Track 2' });
    expect(chosen).toBeChecked();
    await waitFor(() => expect(chosen).toHaveFocus());
    fireEvent.click(screen.getByRole('radio', { name: 'Off' }));
    expect(onSubtitleChange).toHaveBeenCalledWith('-1');
  });

  it('removes a subtitle file without choosing it', () => {
    const onSubtitleChange = jest.fn();
    const onSubtitleRemove = jest.fn();
    render(<PlayerControls {...defaultProps} subtitles={subtitles} onSubtitleChange={onSubtitleChange} onSubtitleRemove={onSubtitleRemove} />);
    fireEvent.click(screen.getByRole('button', { name: 'Subtitles' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove subtitle mine.srt' }));
    expect(onSubtitleRemove).toHaveBeenCalledWith('2');
    expect(onSubtitleChange).not.toHaveBeenCalled();
  });
});

describe("compact controls", () => {
  beforeEach(() => jest.mocked(useCompactLayout).mockReturnValue(true));
  it("keeps advanced options available from a labelled menu", () => {
    render(<PlayerControls {...defaultProps} />);
    expect(screen.queryByRole("button", { name: "Playback speed" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    fireEvent.click(screen.getByRole("button", { name: "Playback speed" }));
    fireEvent.click(screen.getByRole("radio", { name: "2x" }));
    expect(defaultProps.onPlaybackRateChange).toHaveBeenCalledWith(2);
  });
  it("exposes the playlist action and count", () => {
    const onTogglePlaylist = jest.fn();
    render(<PlayerControls {...defaultProps} playlistCount={3} onTogglePlaylist={onTogglePlaylist} />);
    fireEvent.click(screen.getByRole("button", { name: "Playlist (3 items)" }));
    expect(onTogglePlaylist).toHaveBeenCalledTimes(1);
  });
  it("does not offer unsupported fullscreen", () => {
    render(<PlayerControls {...defaultProps} fullscreenSupported={false} />);
    expect(screen.getByRole("button", { name: "Fullscreen" })).toBeDisabled();
  });
});


describe('controls auto-hide', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.mocked(useCompactLayout).mockReturnValue(false); });
  afterEach(() => { jest.runOnlyPendingTimers(); jest.useRealTimers(); });
  function setup(chapters: Chapter[] = []) {
    const surface = document.createElement('div');
    const video = document.createElement('video');
    surface.append(video);
    const result = render(<PlayerControls {...defaultProps} isPlaying videoRef={{ current: video }} chapters={chapters} />);
    const controls = screen.getByRole('button', { name: 'Pause' }).closest('[data-visible]')!;
    return { ...result, controls };
  }
  it.each(['pointerup', 'pointercancel'])('auto-hides after a %s outside the controls', (type) => {
    const { controls } = setup();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Pause' }));
    act(() => { jest.advanceTimersByTime(3100); });
    expect(controls).toHaveAttribute('data-visible', 'true');
    fireEvent(window, new Event(type));
    act(() => { jest.advanceTimersByTime(3100); });
    expect(controls).toHaveAttribute('data-visible', 'false');
  });
  it('auto-hides after selecting a chapter closes the controlled menu', () => {
    const { controls } = setup([{ index: 0, title: 'Opening', startTime: 0, endTime: 60 }]);
    fireEvent.click(screen.getByRole('button', { name: 'Chapters' }));
    fireEvent.click(screen.getByRole('button', { name: /Opening/ }));
    act(() => { jest.advanceTimersByTime(3100); });
    expect(controls).toHaveAttribute('data-visible', 'false');
  });

  describe('waking the faded bar', () => {
    /** A playing video whose bar has faded. */
    function setupFaded() {
      const surface = document.createElement('div');
      const video = document.createElement('video');
      const overlay = document.createElement('div');
      surface.append(video, overlay);
      render(<PlayerControls {...defaultProps} isPlaying videoRef={{ current: video }} />);
      const controls = screen.getByRole('button', { name: 'Pause' }).closest('[data-visible]')!;
      act(() => { jest.advanceTimersByTime(3100); });
      expect(controls).toHaveAttribute('data-visible', 'false');
      return { controls, surface, video, overlay };
    }
    const finger = { pointerType: 'touch', buttons: 1 };
    /** jsdom has no PointerEvent, so the two fields the bar reads are set on a mouse event. */
    function pointer(type: string, target: Element, init: { pointerType: string; buttons: number }) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, buttons: init.buttons });
      Object.defineProperty(event, 'pointerType', { value: init.pointerType });
      fireEvent(target, event);
    }

    it('stays faded while a finger presses, moves and lifts on the picture', () => {
      const { controls, video } = setupFaded();
      pointer('pointerdown', video, finger);
      // A tap rarely holds still: a move of a pixel or two is still a tap.
      pointer('pointermove', video, finger);
      pointer('pointermove', video, finger);
      pointer('pointerup', video, { pointerType: 'touch', buttons: 0 });
      expect(controls).toHaveAttribute('data-visible', 'false');
    });

    it('wakes on the click that a tap on the picture produces, and fades again', () => {
      const { controls, video } = setupFaded();
      pointer('pointerdown', video, finger);
      pointer('pointerup', video, { pointerType: 'touch', buttons: 0 });
      fireEvent.click(video);
      expect(controls).toHaveAttribute('data-visible', 'true');
      act(() => { jest.advanceTimersByTime(3100); });
      expect(controls).toHaveAttribute('data-visible', 'false');
    });

    it('does not wake on a tap that lands on something other than the picture', () => {
      const { controls, overlay } = setupFaded();
      pointer('pointerdown', overlay, finger);
      pointer('pointerup', overlay, { pointerType: 'touch', buttons: 0 });
      fireEvent.click(overlay);
      expect(controls).toHaveAttribute('data-visible', 'false');
    });

    it('wakes when the mouse moves, with or without a button held', () => {
      const { controls, video } = setupFaded();
      pointer('pointermove', video, { pointerType: 'mouse', buttons: 0 });
      expect(controls).toHaveAttribute('data-visible', 'true');
      act(() => { jest.advanceTimersByTime(3100); });
      expect(controls).toHaveAttribute('data-visible', 'false');
      pointer('pointermove', video, { pointerType: 'mouse', buttons: 1 });
      expect(controls).toHaveAttribute('data-visible', 'true');
    });

    it('leaves the bar faded on a mouse click that follows no movement', () => {
      const { controls, video } = setupFaded();
      pointer('pointerdown', video, { pointerType: 'mouse', buttons: 1 });
      pointer('pointerup', video, { pointerType: 'mouse', buttons: 0 });
      fireEvent.click(video);
      expect(controls).toHaveAttribute('data-visible', 'false');
    });

    it('wakes for a pen that hovers, and not for a pen tip that drags', () => {
      const { controls, video } = setupFaded();
      pointer('pointermove', video, { pointerType: 'pen', buttons: 1 });
      expect(controls).toHaveAttribute('data-visible', 'false');
      pointer('pointermove', video, { pointerType: 'pen', buttons: 0 });
      expect(controls).toHaveAttribute('data-visible', 'true');
    });

    it('remembers a mouse press when playback state restarts the listeners', () => {
      const surface = document.createElement('div');
      const video = document.createElement('video');
      surface.append(video);
      const videoRef = { current: video };
      const { rerender } = render(<PlayerControls {...defaultProps} isPlaying videoRef={videoRef} />);
      const controls = screen.getByRole('button', { name: 'Pause' }).closest('[data-visible]')!;
      pointer('pointerdown', video, { pointerType: 'mouse', buttons: 1 });
      // A prop the listeners depend on changes between the press and the click.
      rerender(<PlayerControls {...defaultProps} isPlaying={false} videoRef={videoRef} />);
      rerender(<PlayerControls {...defaultProps} isPlaying videoRef={videoRef} />);
      act(() => { jest.advanceTimersByTime(3100); });
      expect(controls).toHaveAttribute('data-visible', 'false');
      fireEvent.click(video);
      expect(controls).toHaveAttribute('data-visible', 'false');
    });
  });

  describe('onVisibilityChange', () => {
    function setupWithSurface(onVisibilityChange: (visible: boolean) => void, isPlaying = true) {
      const surface = document.createElement('div');
      const video = document.createElement('video');
      surface.append(video);
      const videoRef = { current: video };
      const result = render(
        <PlayerControls {...defaultProps} isPlaying={isPlaying} videoRef={videoRef} onVisibilityChange={onVisibilityChange} />,
      );
      const controls = screen.getByRole('slider', { name: 'Seek' }).closest('[data-visible]')!;
      return { ...result, controls, surface, videoRef };
    }

    it('reports the value of data-visible on mount and each time the bar fades', () => {
      const onVisibilityChange = jest.fn();
      const { controls, surface } = setupWithSurface(onVisibilityChange);
      expect(controls).toHaveAttribute('data-visible', 'true');
      expect(onVisibilityChange.mock.calls).toEqual([[true]]);

      act(() => { jest.advanceTimersByTime(3100); });
      expect(controls).toHaveAttribute('data-visible', 'false');
      expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);

      fireEvent.pointerMove(surface);
      expect(controls).toHaveAttribute('data-visible', 'true');
      expect(onVisibilityChange.mock.calls).toEqual([[true], [false], [true]]);
    });

    it('reports nothing further while the bar stays up during a pause', () => {
      const onVisibilityChange = jest.fn();
      const { controls } = setupWithSurface(onVisibilityChange, false);
      act(() => { jest.advanceTimersByTime(10_000); });
      expect(controls).toHaveAttribute('data-visible', 'true');
      expect(onVisibilityChange.mock.calls).toEqual([[true]]);
    });

    it('does not report again when only the callback or another prop changes', () => {
      const first = jest.fn();
      const second = jest.fn();
      const { rerender, videoRef } = setupWithSurface(first);
      rerender(<PlayerControls {...defaultProps} isPlaying videoRef={videoRef} progress={10} onVisibilityChange={second} />);
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).not.toHaveBeenCalled();

      // The next change goes to the callback that was passed last.
      act(() => { jest.advanceTimersByTime(3100); });
      expect(first).toHaveBeenCalledTimes(1);
      expect(second.mock.calls).toEqual([[false]]);
    });
  });
});

describe('PlayerControls — accessibility', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useCompactLayout).mockReturnValue(false);
  });

  it('keeps focus on the play button when it turns into pause', () => {
    const { rerender } = render(<PlayerControls {...defaultProps} />);
    const play = screen.getByRole('button', { name: 'Play' });
    play.focus();
    rerender(<PlayerControls {...defaultProps} isPlaying />);
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
  });

  it('names the mute button after what pressing it will do', () => {
    const { rerender } = render(<PlayerControls {...defaultProps} />);
    expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument();
    rerender(<PlayerControls {...defaultProps} isMuted />);
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeInTheDocument();
    // At zero volume and not muted, pressing the button mutes.
    rerender(<PlayerControls {...defaultProps} volume={0} />);
    expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument();
  });

  it('speaks the volume as a percentage', () => {
    const { rerender } = render(<PlayerControls {...defaultProps} volume={0.55} />);
    expect(screen.getByRole('slider', { name: 'Volume' })).toHaveAttribute('aria-valuetext', '55%');
    rerender(<PlayerControls {...defaultProps} volume={0.55} isMuted />);
    expect(screen.getByRole('slider', { name: 'Volume' })).toHaveAttribute('aria-valuetext', '0%');
  });

  it('speaks display sliders with their units', () => {
    render(<PlayerControls {...defaultProps} filters={{ ...defaultFilters, hue: 90 }} zoom={1.5} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('slider', { name: 'Brightness' })).toHaveAttribute('aria-valuetext', '100%');
    expect(screen.getByRole('slider', { name: 'Hue' })).toHaveAttribute('aria-valuetext', '90 degrees');
    expect(screen.getByRole('slider', { name: 'Zoom' })).toHaveAttribute('aria-valuetext', '150%');
  });

  it('offers loop as a pressed toggle in Settings', () => {
    const { rerender } = render(<PlayerControls {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const loop = screen.getByRole('button', { name: 'Loop' });
    expect(loop).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(loop);
    expect(defaultProps.onLoopToggle).toHaveBeenCalledTimes(1);
    rerender(<PlayerControls {...defaultProps} loop />);
    expect(screen.getByRole('button', { name: 'Loop' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('offers the A-B loop in Settings and names its next step', () => {
    const onABLoopCycle = jest.fn();
    const { rerender } = render(<PlayerControls {...defaultProps} onABLoopCycle={onABLoopCycle} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'A-B loop: set start' }));
    expect(onABLoopCycle).toHaveBeenCalledTimes(1);
    rerender(
      <PlayerControls {...defaultProps} onABLoopCycle={onABLoopCycle} abLoop={{ pointA: 12, pointB: null, isLooping: false }} />,
    );
    expect(screen.getByRole('button', { name: 'A-B loop: set end (starts at 00:12)' })).toBeInTheDocument();
    rerender(
      <PlayerControls {...defaultProps} onABLoopCycle={onABLoopCycle} abLoop={{ pointA: 12, pointB: 30, isLooping: true }} />,
    );
    expect(screen.getByRole('button', { name: 'A-B loop: clear (00:12 to 00:30)' })).toBeInTheDocument();
  });

  it('hides the A-B loop row when no handler is supplied', () => {
    render(<PlayerControls {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.queryByRole('button', { name: /A-B loop/ })).not.toBeInTheDocument();
  });

  it('marks the chapter that is playing', () => {
    const chapters: Chapter[] = [
      { index: 0, title: 'Opening', startTime: 0, endTime: 60 },
      { index: 1, title: 'Middle', startTime: 60, endTime: 100 },
    ];
    render(<PlayerControls {...defaultProps} chapters={chapters} currentChapter={chapters[1]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Chapters' }));
    expect(screen.getByRole('button', { name: /Middle/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: /Opening/ })).not.toHaveAttribute('aria-current');
  });

  it('hides every decorative icon from assistive technology', () => {
    const chapters: Chapter[] = [{ index: 0, title: 'Opening', startTime: 0, endTime: 60 }];
    const { container } = render(
      <PlayerControls {...defaultProps} chapters={chapters} onTogglePlaylist={jest.fn()} />,
    );
    // Jest renders each icon as a span with data-icon.
    const icons = container.querySelectorAll('[data-icon]');
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) expect(icon).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('PlayerControls with a video of unknown length', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useCompactLayout).mockReturnValue(false);
  });

  // A live stream and a recording written without a length report Infinity.
  // NaN is what the element reports before it has metadata.
  it.each([Infinity, NaN])('renders with a duration of %p and shows a placeholder for it', (duration) => {
    const { container } = render(<PlayerControls {...defaultProps} progress={65} duration={duration} />);
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(container).toHaveTextContent('01:05 / --:--');
  });

  it('still shows a known duration', () => {
    const { container } = render(<PlayerControls {...defaultProps} progress={65} duration={600} />);
    expect(container).toHaveTextContent('01:05 / 10:00');
  });
});
