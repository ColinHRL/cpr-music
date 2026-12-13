import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { Subject, Subscription } from 'rxjs';
import { createManagedTimer } from './managed-timer';
import { MusicHost, PlaylistController } from './playlist-controller';
import { Station, Track } from '../shared/models';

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

class HttpClientMock {
  readonly get = vi.fn(<T>(url: string) => {
    const s = new Subject<T>();
    this.requests.set(url, s as Subject<unknown>);
    return s.asObservable();
  });
  private requests = new Map<string, Subject<unknown>>();
  expectRequest(url: string): Subject<Track[]> {
    const r = this.requests.get(url);
    if (!r) throw new Error(`No request for ${url}`);
    return r as Subject<Track[]>;
  }
}

describe('PlaylistController', () => {
  let host: MusicHost;
  let http: HttpClientMock;
  let controller: PlaylistController;

  beforeEach(() => {
    http = new HttpClientMock();
    const station = { id: 'indie', playlistUrl: 'u1' } as Station;
    let lastPollingTimestamp: number | null = null;
    let retryCount = 0;
    let currentlyPlayingRemainingMs: number | null = null;
    let playlistRequestVersion = 0;
    let playlistRequestSubscription: Subscription | null = null;

    host = {
      http: {
        get: http.get as <T>(url: string) => import('rxjs').Observable<T>,
      },
      currentStation: { value: station },
      playlist: { value: [], next: vi.fn() },
      currentlyPlaying: { value: null, next: vi.fn() },
      timeUntilNextPollMs: { next: vi.fn() },
      audioError: { next: vi.fn() },
      getPlaylistTimer: createManagedTimer(),
      currentlyPlayingEndTimer: createManagedTimer(),
      lagTimer: createManagedTimer(),
      streamRetryTimer: createManagedTimer(),
      getLastPollingTimestamp: () => lastPollingTimestamp,
      setLastPollingTimestamp: (value: number | null) => {
        lastPollingTimestamp = value;
      },
      getRetryDelayMs: () => 5000,
      getMaxRetries: () => 5,
      getRetryCount: () => retryCount,
      setRetryCount: (value: number) => {
        retryCount = value;
      },
      lagCompensatedTrackIds: new Set<number>(),
      getCurrentlyPlayingRemainingMs: () => currentlyPlayingRemainingMs,
      setCurrentlyPlayingRemainingMs: (value: number | null) => {
        currentlyPlayingRemainingMs = value;
      },
      getPlaylistRequestVersion: () => playlistRequestVersion,
      setPlaylistRequestVersion: (value: number) => {
        playlistRequestVersion = value;
      },
      getPlaylistRequestSubscription: () => playlistRequestSubscription,
      setPlaylistRequestSubscription: (value) => {
        playlistRequestSubscription = value;
      },
      audioStreamController: {
        getCurrentTime: () => null,
      },
      scheduleCurrentTrackAdvance: vi.fn(),
      cancelPlaylistRequest: function () {
        this.getPlaylistRequestSubscription()?.unsubscribe?.();
        this.setPlaylistRequestSubscription(null);
        this.setPlaylistRequestVersion(this.getPlaylistRequestVersion() + 1);
      },
    };

    controller = new PlaylistController(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('processes a fresh playlist and sets currentlyPlaying when empty', () => {
    controller.getPlaylist();
    const req = http.expectRequest('u1');

    const t = createTrack(100);
    req.next([t]);
    req.complete();

    expect(host.playlist.next).toHaveBeenCalled();
    expect(host.currentlyPlaying.next).toHaveBeenCalled();
    const passed = vi.mocked(host.playlist.next).mock.calls[0][0];
    expect(Array.isArray(passed)).toBe(true);
    expect(passed[0].schedule_id).toBe(100);
  });

  it('ignores stale playlist responses after cancelPlaylistRequest', () => {
    // first request
    controller.getPlaylist();
    const req1 = http.expectRequest('u1');

    // simulate station switch / cancel
    host.cancelPlaylistRequest();
    host.currentStation.value = { id: 'classical', playlistUrl: 'u2' } as Station;

    // second request (new current station)
    controller.getPlaylist();
    const req2 = http.expectRequest('u2');

    // respond to the old request first - should be ignored
    req1.next([createTrack(1, { title: 'Old' })]);
    req1.complete();

    expect(host.playlist.next).not.toHaveBeenCalled();

    // now respond to the fresh request - should be processed
    req2.next([createTrack(2, { title: 'New' })]);
    req2.complete();

    expect(host.playlist.next).toHaveBeenCalled();
    const passed = vi.mocked(host.playlist.next).mock.calls[0][0];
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
});
