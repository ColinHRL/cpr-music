import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject } from 'rxjs';
import { MusicService } from './';
import { STATIONS } from '../shared/models';
import { Track } from '../shared/models';
import { ManagedTimer, scheduleManagedTimer } from './managed-timer';
import { asHtmlAudioElement, MockAudioElement } from '../testing/mock-audio-element';
import { createTrackFixture } from '../testing/track-factory';
import { PlaybackService } from './playback.service';

function createAudioElementRef(): HTMLAudioElement {
  return asHtmlAudioElement(new MockAudioElement());
}

class HttpClientMock {
  readonly get = vi.fn((url: string) => {
    const request = new Subject<Track[]>();
    this.requests.set(url, request);
    return request.asObservable();
  });

  private requests = new Map<string, Subject<Track[]>>();

  expectRequest(url: string): Subject<Track[]> {
    const request = this.requests.get(url);
    if (!request) {
      throw new Error(`No request recorded for ${url}`);
    }
    return request;
  }
}

describe('music service', () => {
  type MusicServiceInternals = {
    playbackService: PlaybackService;
    getPlaylistTimer: ManagedTimer;
    currentlyPlayingEndTimer: ManagedTimer;
    streamRetryTimer: ManagedTimer;
    lagTimer: ManagedTimer;
    scheduleCurrentTrackAdvance(delayMs: number): void;
  };

  function getInternals(instance: MusicService): MusicServiceInternals {
    return instance as unknown as MusicServiceInternals;
  }

  let httpClient: HttpClientMock;
  let service: MusicService;

  beforeEach(() => {
    httpClient = new HttpClientMock();
    TestBed.configureTestingModule({
      providers: [MusicService, { provide: HttpClient, useValue: httpClient }],
    });
    service = TestBed.inject(MusicService);
  });

  afterEach(() => {
    service.ngOnDestroy();
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('ignores stale playlist responses after switching stations', () => {
    service.getPlaylist();
    const indieRequest = httpClient.expectRequest(STATIONS.indie.playlistUrl);

    service.switchStation('classical');
    const classicalRequest = httpClient.expectRequest(STATIONS.classical.playlistUrl);

    indieRequest.next([
      createTrackFixture(100, { title: 'Old Indie Track', artist: 'Indie Artist' }),
    ]);
    indieRequest.complete();

    expect(service.currentStation.value.id).toBe('classical');
    expect(service.playlist.value).toEqual([]);
    expect(service.currentlyPlaying.value).toBeNull();

    const classicalTrack = createTrackFixture(200, {
      title: 'Current Classical Track',
      artist: 'Classical Artist',
    });
    classicalRequest.next([classicalTrack]);
    classicalRequest.complete();

    expect(service.currentStation.value.id).toBe('classical');
    expect(service.currentlyPlaying.value?.schedule_id).toBe(200);
    expect(service.playlist.value).toEqual([
      expect.objectContaining({ schedule_id: 200, title: 'Current Classical Track' }),
    ]);
  });

  it('does not refetch the playlist when the audio element is rebound', () => {
    service.setAudioElement(createAudioElementRef());
    expect(httpClient.get).toHaveBeenCalledTimes(1);

    service.setAudioElement(createAudioElementRef());
    expect(httpClient.get).toHaveBeenCalledTimes(1);

    const request = httpClient.expectRequest(STATIONS.indie.playlistUrl);
    request.next([createTrackFixture(100)]);
    request.complete();

    service.setAudioElement(createAudioElementRef());
    expect(httpClient.get).toHaveBeenCalledTimes(1);
  });

  it('does nothing when switching to the already active station', () => {
    service.switchStation('indie');

    expect(service.currentStation.value.id).toBe('indie');
    expect(httpClient.get).not.toHaveBeenCalled();
  });

  it('restarts playback stream when switching stations with an attached audio element', () => {
    const internals = getInternals(service);
    const hasAudioElementSpy = vi.spyOn(internals.playbackService, 'hasAudioElement');
    const startStationStreamSpy = vi.spyOn(internals.playbackService, 'startStationStream');
    hasAudioElementSpy.mockReturnValue(true);

    service.switchStation('news');

    expect(service.currentStation.value.id).toBe('news');
    expect(startStationStreamSpy).toHaveBeenCalledWith(STATIONS.news);
    expect(httpClient.get).toHaveBeenCalledWith(STATIONS.news.playlistUrl);
  });

  it('cancels pending work on destroy', () => {
    vi.useFakeTimers();
    const internals = getInternals(service);

    service.getPlaylist();
    const request = httpClient.expectRequest(STATIONS.indie.playlistUrl);

    scheduleManagedTimer(internals.getPlaylistTimer, 1000, () => undefined);
    internals.scheduleCurrentTrackAdvance(1000);
    service.ngOnDestroy();

    request.next([createTrackFixture(300)]);
    request.complete();
    vi.runAllTimers();

    expect(service.playlist.value).toEqual([]);
    expect(service.currentlyPlaying.value).toBeNull();
    expect(internals.getPlaylistTimer.callback).toBeNull();
    expect(internals.currentlyPlayingEndTimer.callback).toBeNull();
    expect(internals.streamRetryTimer.callback).toBeNull();
    expect(internals.lagTimer.callback).toBeNull();
  });
});
