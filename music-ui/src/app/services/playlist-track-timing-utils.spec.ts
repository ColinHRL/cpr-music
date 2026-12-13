import { describe, expect, it } from 'vitest';
import { createTrackFixture } from '../testing/track-factory';
import {
  applyPreviousTrackTiming,
  findPreviousTrack,
  updateTrackRuntimeFromAudioPositions,
} from './playlist-track-timing-utils';

describe('playlist-track-timing-utils', () => {
  it('finds previous track based on latest playlist ordering', () => {
    const newest = createTrackFixture(10);
    const previous = createTrackFixture(9);
    const playlist = [newest, previous];

    expect(findPreviousTrack(newest, playlist)?.schedule_id).toBe(9);
    expect(findPreviousTrack(previous, playlist)?.schedule_id).toBe(10);
  });

  it('defaults current track start position to zero when previous track is missing', () => {
    const currentTrack = createTrackFixture(20);

    applyPreviousTrackTiming(currentTrack, undefined, 1000);

    expect(currentTrack.audioStartPosition).toBe(0);
  });

  it('derives timing from previous track and propagates next start position', () => {
    const previousTrack = createTrackFixture(30, {
      runtime: '00:00:00',
      audioStartPosition: 50,
      clientStartTime: 10_000,
    });
    const currentTrack = createTrackFixture(31, {
      clientStartTime: 25_000,
    });

    applyPreviousTrackTiming(currentTrack, previousTrack, 25_000);

    expect(previousTrack.clientEndTime).toBe(25_000);
    expect(previousTrack.audioEndPosition).toBe(65);
    expect(previousTrack.runtime).toBe('00:00:15');
    expect(currentTrack.audioStartPosition).toBe(65);
  });

  it('does not rewrite runtime when required positions are missing', () => {
    const track = createTrackFixture(40, { runtime: '00:01:00' });
    updateTrackRuntimeFromAudioPositions(track);

    expect(track.runtime).toBe('00:01:00');
  });
});
