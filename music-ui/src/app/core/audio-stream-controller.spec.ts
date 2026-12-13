import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioStreamController } from './audio-stream-controller';
import { createManagedTimer } from '../services/managed-timer';
import { Station } from '../shared/models/stations';
import { createMockAudioElementRef } from '../testing/mock-audio-element';
import { createTrackFixture } from '../testing/track-factory';
import {
  AUDIO_STREAM_RETRY_BASE_DELAY_MS,
  getAudioStreamReconnectMessage,
} from './audio-stream-config';

function createStation(streamUrls: string[]): Station {
  return {
    id: 'indie',
    name: 'CPR Music',
    tabTitle: 'Indie - CPR',
    siteUrl: 'https://www.cpr.org/indie/',
    playlistUrl: 'https://playlist.cprnetwork.org/won_plus3/KVOQ.json',
    streamUrls,
  };
}

describe('audio stream controller', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('cancels a pending retry after the stream recovers', () => {
    vi.useFakeTimers();

    let isPlaying = true;
    let audioError: string | null = null;
    const streamRetryTimer = createManagedTimer();
    const playlist = [createTrackFixture(100), createTrackFixture(99)];
    const currentTrack = playlist[0];
    const setPlaylist = vi.fn();
    const controller = new AudioStreamController({
      getIsPlaying: () => isPlaying,
      setIsPlaying: (value: boolean) => {
        isPlaying = value;
      },
      setAudioError: (message: string | null) => {
        audioError = message;
      },
      streamRetryTimer,
      getCurrentStation: () => createStation(['https://primary', 'https://fallback']),
      getCurrentTrack: () => currentTrack,
      getPlaylist: () => playlist,
      setPlaylist,
    });
    const { element: audio } = createMockAudioElementRef();

    controller.setAudioElement(audio);
    audio.dispatchEvent(new Event('stalled'));

    expect(audioError).toBe(getAudioStreamReconnectMessage(1));
    expect(streamRetryTimer.callback).not.toBeNull();

    audio.dispatchEvent(new Event('loadeddata'));
    vi.runAllTimers();

    expect(audio.src).toBe('');
    expect(audioError).toBeNull();
    expect(setPlaylist).not.toHaveBeenCalled();
    expect(streamRetryTimer.callback).toBeNull();
  });

  it('coalesces repeated failure events into a single retry attempt', () => {
    vi.useFakeTimers();

    let isPlaying = true;
    let audioError: string | null = null;
    const streamRetryTimer = createManagedTimer();
    const playlist = [createTrackFixture(100), createTrackFixture(99)];
    const currentTrack = playlist[0];
    const setPlaylist = vi.fn();
    const controller = new AudioStreamController({
      getIsPlaying: () => isPlaying,
      setIsPlaying: (value: boolean) => {
        isPlaying = value;
      },
      setAudioError: (message: string | null) => {
        audioError = message;
      },
      streamRetryTimer,
      getCurrentStation: () => createStation(['https://primary', 'https://fallback']),
      getCurrentTrack: () => currentTrack,
      getPlaylist: () => playlist,
      setPlaylist,
    });
    const { element: audio } = createMockAudioElementRef();

    controller.setAudioElement(audio);
    audio.dispatchEvent(new Event('stalled'));
    audio.dispatchEvent(new Event('stalled'));

    expect(audioError).toBe(getAudioStreamReconnectMessage(1));

    vi.advanceTimersByTime(AUDIO_STREAM_RETRY_BASE_DELAY_MS);

    expect(audio.src).toBe('https://fallback');
    expect(setPlaylist).toHaveBeenCalledTimes(1);
    expect(setPlaylist).toHaveBeenLastCalledWith([
      expect.objectContaining({ schedule_id: 100, canPlay: true }),
      expect.objectContaining({ schedule_id: 99, canPlay: false }),
    ]);
  });

  it('ignores aborted media errors triggered by stream transitions', () => {
    vi.useFakeTimers();

    let isPlaying = true;
    let audioError: string | null = null;
    const streamRetryTimer = createManagedTimer();
    const controller = new AudioStreamController({
      getIsPlaying: () => isPlaying,
      setIsPlaying: (value: boolean) => {
        isPlaying = value;
      },
      setAudioError: (message: string | null) => {
        audioError = message;
      },
      streamRetryTimer,
      getCurrentStation: () => createStation(['https://primary', 'https://fallback']),
      getCurrentTrack: () => null,
      getPlaylist: () => [],
      setPlaylist: vi.fn(),
    });
    const { mock, element: audio } = createMockAudioElementRef();

    controller.setAudioElement(audio);
    mock.error = { code: 1 };
    audio.dispatchEvent(new Event('error'));
    vi.runAllTimers();

    expect(audioError).toBeNull();
    expect(streamRetryTimer.callback).toBeNull();
    expect(audio.src).toBe('');
  });

  it('surfaces a configuration error when a station has no stream URLs', () => {
    let isPlaying = true;
    let audioError: string | null = null;
    const controller = new AudioStreamController({
      getIsPlaying: () => isPlaying,
      setIsPlaying: (value: boolean) => {
        isPlaying = value;
      },
      setAudioError: (message: string | null) => {
        audioError = message;
      },
      streamRetryTimer: createManagedTimer(),
      getCurrentStation: () => createStation([]),
      getCurrentTrack: () => null,
      getPlaylist: () => [],
      setPlaylist: vi.fn(),
    });
    const { mock, element: audio } = createMockAudioElementRef();

    controller.setAudioElement(audio);
    controller.startStationStream(createStation([]));

    expect(audioError).toBe('No stream URL is configured for this station.');
    expect(isPlaying).toBe(false);
    expect(audio.src).toBe('');
    expect(mock.load).toHaveBeenCalledTimes(1);
    expect(mock.play).not.toHaveBeenCalled();
  });
});
