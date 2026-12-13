import { describe, expect, it } from 'vitest';
import { createTrackFixture } from '../testing/track-factory';
import {
  calculateNextTrackWaitMs,
  calculateTrackEndDelayMs,
  createInitialPlayableTracks,
  isLatestTrackChanged,
  prependLatestTrack,
  shouldPromoteNextTrack,
} from './playlist-transition-utils';
import { PLAYLIST_RETRY_DELAY_MS } from './polling-config';
import { parseMountainTime } from './playlist-utils';

describe('playlist-transition-utils', () => {
  it('creates initial playable tracks with canPlay disabled', () => {
    const tracks = [
      createTrackFixture(1, { title: 'A', artist: 'A' }),
      createTrackFixture(2, { title: '', artist: 'B' }),
      createTrackFixture(3, { title: 'C', artist: 'C' }),
    ];

    const playable = createInitialPlayableTracks(tracks);

    expect(playable).toHaveLength(2);
    expect(playable[0]).toEqual(expect.objectContaining({ schedule_id: 1, canPlay: false }));
    expect(playable[1]).toEqual(expect.objectContaining({ schedule_id: 3, canPlay: false }));
  });

  it('detects and prepends a newly arrived latest track', () => {
    const current = [createTrackFixture(10), createTrackFixture(9)];
    const latest = createTrackFixture(11);

    expect(isLatestTrackChanged(current, latest)).toBe(true);
    expect(prependLatestTrack(current, latest).map((t) => t.schedule_id)).toEqual([11, 10, 9]);
  });

  it('calculates track-end delay from now and runtime metadata', () => {
    const track = createTrackFixture(20, {
      date: '2026-01-01',
      time: '12:00:00',
      runtime: '00:01:30',
    });
    const now = parseMountainTime(track.date, track.time).getTime() + 30_000;

    expect(calculateTrackEndDelayMs(track, now, PLAYLIST_RETRY_DELAY_MS)).toBe(60_000);
  });

  it('decides whether next track should be promoted', () => {
    const playableTrack = createTrackFixture(30, { audioStartPosition: 15, canPlay: true });

    expect(shouldPromoteNextTrack(playableTrack, 15)).toBe(true);
    expect(shouldPromoteNextTrack(playableTrack, 10)).toBe(false);
    expect(shouldPromoteNextTrack(createTrackFixture(31, { canPlay: true }), 20)).toBe(false);
  });

  it('calculates wait time until next track start or fallback retry delay', () => {
    const nextTrack = createTrackFixture(40, { audioStartPosition: 55 });

    expect(calculateNextTrackWaitMs(nextTrack, 50, PLAYLIST_RETRY_DELAY_MS)).toBe(5000);
    expect(
      calculateNextTrackWaitMs(createTrackFixture(41), null, PLAYLIST_RETRY_DELAY_MS),
    ).toBe(PLAYLIST_RETRY_DELAY_MS);
  });
});
