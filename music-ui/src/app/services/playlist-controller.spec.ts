import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { Subscription } from 'rxjs';
import { createManagedTimer } from './managed-timer';
import { MusicHost, PlaylistController } from './playlist-controller';
import { Station, Track } from '../shared/models';
import { HttpClientMock } from '../testing/http-client-mock';
import { PLAYLIST_MAX_RETRIES, PLAYLIST_RETRY_DELAY_MS } from './polling-config';
import { parseMountainTime } from './playlist-utils';

function createTrack(id: number, overrides: Partial<Track> = {}): Track {
  return {
    album: '',
    cat_num: '',
    composer: '',
    conductor: '',
    icon_path: '',
    image_url: '',
    in_key: '',
    info_url_line_2: '',
    info_url_line_3: '',
    label: '',
    label_num: '',
    line_1: '',
    line_2: '',
    line_3: '',
    link_path: '',
    opus: '',
    orchestra: '',
    schedule_id: id,
    title: overrides.title ?? `Track ${id}`,
    artist: overrides.artist ?? `Artist ${id}`,
    date: overrides.date ?? '2026-01-01',
    time: overrides.time ?? '12:00:00',
    runtime: overrides.runtime ?? '00:03:00',
    soloist1: '',
    soloist2: '',
    soloist3: '',
    soloist4: '',
    soloist5: '',
    soloist6: '',
    ...overrides,
  };
}

describe('PlaylistController', () => {
  let host: MusicHost;
  let http: HttpClientMock<Track[]>;
  let controller: PlaylistController;
  let station: Station;
  let playlist: Track[];
  let currentlyPlaying: Track | null;
  let audioCurrentTime: number | null;
  let setPlaylistCalls: Track[][];
  let setCurrentlyPlayingCalls: Array<Track | null>;
  let scheduledAdvanceDelaysMs: number[];

  beforeEach(() => {
    http = new HttpClientMock();
    station = { id: 'indie', playlistUrl: 'u1' } as Station;
    playlist = [];
    currentlyPlaying = null;
    audioCurrentTime = null;
    setPlaylistCalls = [];
    setCurrentlyPlayingCalls = [];
    scheduledAdvanceDelaysMs = [];
    let lastPollingTimestamp: number | null = null;
    let retryCount = 0;
    let playlistRequestVersion = 0;
    let playlistRequestSubscription: Subscription | null = null;

    host = {
      http: {
        get: (url: string) => http.get(url),
      },
      getCurrentStation: () => station,
      getPlaylist: () => playlist,
      setPlaylist: (nextPlaylist: Track[]) => {
        setPlaylistCalls.push(nextPlaylist);
        playlist = nextPlaylist;
      },
      getCurrentlyPlaying: () => currentlyPlaying,
      setCurrentlyPlaying: (track: Track | null) => {
        setCurrentlyPlayingCalls.push(track);
        currentlyPlaying = track;
      },
      setTimeUntilNextPollMs: vi.fn(),
      setAudioError: vi.fn(),
      getPlaylistTimer: createManagedTimer(),
      lagTimer: createManagedTimer(),
      reconcileTimersOnVisibility: vi.fn(),
      getLastPollingTimestamp: () => lastPollingTimestamp,
      setLastPollingTimestamp: (value: number | null) => {
        lastPollingTimestamp = value;
      },
      getRetryDelayMs: () => PLAYLIST_RETRY_DELAY_MS,
      getMaxRetries: () => PLAYLIST_MAX_RETRIES,
      getRetryCount: () => retryCount,
      setRetryCount: (value: number) => {
        retryCount = value;
      },
      lagCompensatedTrackIds: new Set<number>(),
      setCurrentlyPlayingRemainingMs: vi.fn(),
      getPlaylistRequestVersion: () => playlistRequestVersion,
      setPlaylistRequestSubscription: (value) => {
        playlistRequestSubscription = value;
      },
      getAudioCurrentTime: () => audioCurrentTime,
      scheduleCurrentTrackAdvance: (delayMs: number) => {
        scheduledAdvanceDelaysMs.push(delayMs);
      },
      cancelPlaylistRequest: () => {
        playlistRequestSubscription?.unsubscribe();
        playlistRequestSubscription = null;
        playlistRequestVersion++;
      },
    };

    controller = new PlaylistController(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('processes a fresh playlist and sets currentlyPlaying when empty', () => {
    controller.getPlaylist();
    const req = http.expectRequest('u1');

    const t = createTrack(100);
    req.next([t]);
    req.complete();

    expect(setPlaylistCalls.length).toBeGreaterThan(0);
    expect(setCurrentlyPlayingCalls.length).toBeGreaterThan(0);
    const passed = setPlaylistCalls[0];
    expect(Array.isArray(passed)).toBe(true);
    expect(passed[0].schedule_id).toBe(100);
  });

  it('ignores stale playlist responses after cancelPlaylistRequest', () => {
    // first request
    controller.getPlaylist();
    const req1 = http.expectRequest('u1');

    // simulate station switch / cancel
    host.cancelPlaylistRequest();
    station = { id: 'classical', playlistUrl: 'u2' } as Station;

    // second request (new current station)
    controller.getPlaylist();
    const req2 = http.expectRequest('u2');

    // respond to the old request first - should be ignored
    req1.next([createTrack(1, { title: 'Old' })]);
    req1.complete();

    expect(setPlaylistCalls).toHaveLength(0);

    // now respond to the fresh request - should be processed
    req2.next([createTrack(2, { title: 'New' })]);
    req2.complete();

    expect(setPlaylistCalls.length).toBeGreaterThan(0);
    const passed = setPlaylistCalls[0];
    expect(passed[0].schedule_id).toBe(2);
  });

  it('schedules a retry when playlist response is empty', () => {
    controller.getPlaylist();
    const req = http.expectRequest('u1');

    req.next([]);
    req.complete();

    // the getPlaylistTimer should have a callback scheduled (retry)
    expect(host.getPlaylistTimer.callback).not.toBeNull();
  });

  it('delegates visibility reconciliation to the host', () => {
    controller.reconcileTimersOnVisibility();

    expect(host.reconcileTimersOnVisibility).toHaveBeenCalledTimes(1);
  });

  it('promotes the next track once audio reaches its start position', () => {
    const nextTrack = createTrack(200, {
      runtime: '00:00:10',
      audioStartPosition: 90,
      canPlay: true,
    });
    const currentTrack = createTrack(199, { audioStartPosition: 80, canPlay: true });
    playlist = [nextTrack, currentTrack];
    currentlyPlaying = currentTrack;
    audioCurrentTime = 95;

    controller.playNextTrack();

    expect(setCurrentlyPlayingCalls).toEqual([nextTrack]);
    expect(scheduledAdvanceDelaysMs).toEqual([10000]);
  });

  it('waits for the next track start when audio has not reached it yet', () => {
    const nextTrack = createTrack(300, {
      audioStartPosition: 120,
      canPlay: true,
    });
    const currentTrack = createTrack(299, { audioStartPosition: 100, canPlay: true });
    playlist = [nextTrack, currentTrack];
    currentlyPlaying = currentTrack;
    audioCurrentTime = 110;

    controller.playNextTrack();

    expect(setCurrentlyPlayingCalls).toHaveLength(0);
    expect(scheduledAdvanceDelaysMs).toEqual([10000]);
  });

  it('promotes the track when lag-compensation completes', () => {
    vi.useFakeTimers();

    controller.getPlaylist();
    const initialRequest = http.expectRequest('u1');
    const initialTrack = createTrack(400, {
      date: '2026-01-01',
      time: '12:00:00',
    });
    vi.setSystemTime(parseMountainTime(initialTrack.date, initialTrack.time).getTime());
    initialRequest.next([initialTrack]);
    initialRequest.complete();

    controller.getPlaylist();
    const nextRequest = http.expectRequest('u1');
    const laggedTrack = createTrack(401, {
      date: '2026-01-01',
      time: '12:05:00',
    });
    vi.setSystemTime(parseMountainTime(laggedTrack.date, laggedTrack.time).getTime() + 300_000);
    nextRequest.next([laggedTrack]);
    nextRequest.complete();

    vi.runAllTimers();

    expect(setCurrentlyPlayingCalls.at(-1)?.schedule_id).toBe(401);
  });
});
