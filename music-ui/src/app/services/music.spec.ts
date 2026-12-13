import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MusicService } from './';
import { STATIONS } from '../shared/models';
import { Track } from '../shared/models';
import { Observable } from 'rxjs';
import { createMockAudioElementRef } from '../testing/mock-audio-element';
import { createTrackFixture } from '../testing/track-factory';
import { HttpClientMock } from '../testing/http-client-mock';

function readLatest<T>(source: Observable<T>): T {
  let latest!: T;
  const sub = source.subscribe((value) => {
    latest = value;
  });
  sub.unsubscribe();
  return latest;
}

describe('music service', () => {
  let httpClient: HttpClientMock<Track[]>;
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

    expect(readLatest(service.currentStation).id).toBe('classical');
    expect(readLatest(service.playlist)).toEqual([]);
    expect(readLatest(service.currentlyPlaying)).toBeNull();

    const classicalTrack = createTrackFixture(200, {
      title: 'Current Classical Track',
      artist: 'Classical Artist',
    });
    classicalRequest.next([classicalTrack]);
    classicalRequest.complete();

    expect(readLatest(service.currentStation).id).toBe('classical');
    expect(readLatest(service.currentlyPlaying)?.schedule_id).toBe(200);
    expect(readLatest(service.playlist)).toEqual([
      expect.objectContaining({ schedule_id: 200, title: 'Current Classical Track' }),
    ]);
  });

  it('does not refetch the playlist when the audio element is rebound', () => {
    service.setAudioElement(createMockAudioElementRef().element);
    expect(httpClient.get).toHaveBeenCalledTimes(1);

    service.setAudioElement(createMockAudioElementRef().element);
    expect(httpClient.get).toHaveBeenCalledTimes(1);

    const request = httpClient.expectRequest(STATIONS.indie.playlistUrl);
    request.next([createTrackFixture(100)]);
    request.complete();

    service.setAudioElement(createMockAudioElementRef().element);
    expect(httpClient.get).toHaveBeenCalledTimes(1);
  });

  it('does nothing when switching to the already active station', () => {
    service.switchStation('indie');

    expect(readLatest(service.currentStation).id).toBe('indie');
    expect(httpClient.get).not.toHaveBeenCalled();
  });

  it('restarts playback stream when switching stations with an attached audio element', () => {
    const { mock, element } = createMockAudioElementRef();
    service.setAudioElement(element);

    service.switchStation('news');

    expect(readLatest(service.currentStation).id).toBe('news');
    expect(mock.src).toBe(STATIONS.news.streamUrls[0]);
    expect(httpClient.get).toHaveBeenCalledWith(STATIONS.news.playlistUrl);
  });

  it('cancels pending work on destroy', () => {
    vi.useFakeTimers();
    const { element } = createMockAudioElementRef();
    service.setAudioElement(element);
    element.dispatchEvent(new Event('play'));
    expect(readLatest(service.isPlaying)).toBe(true);
    const request = httpClient.expectRequest(STATIONS.indie.playlistUrl);
    request.next([createTrackFixture(300)]);
    request.complete();
    service.ngOnDestroy();

    vi.runAllTimers();

    expect(readLatest(service.playlist)).toEqual([]);
    expect(readLatest(service.currentlyPlaying)).toBeNull();
    expect(readLatest(service.isPlaying)).toBe(false);
    expect(httpClient.get).toHaveBeenCalledTimes(1);
  });
});
