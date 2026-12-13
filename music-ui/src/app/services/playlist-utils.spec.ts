import { describe, it, expect } from 'vitest';
import {
  parseMountainTime,
  getTrackRuntimeMs,
  normalizePlaylist,
  getTrackEndTimeMs,
  getTrackEndTimeFromNowMs,
} from './playlist-utils';
import { createTrackFixture } from '../testing/track-factory';
import { PLAYLIST_RETRY_DELAY_MS } from './polling-config';

describe('playlist-utils', () => {
  it('parses runtime strings into milliseconds', () => {
    const t = createTrackFixture(1, { runtime: '00:03:00' });
    expect(getTrackRuntimeMs(t)).toBe(3 * 60 * 1000);

    const invalid = createTrackFixture(2, { runtime: 'not-a-time' });
    expect(getTrackRuntimeMs(invalid)).toBeNull();
  });

  it('normalizes playlist entries and sorts newest-first', () => {
    const t1 = createTrackFixture(1, {
      date: '2026-01-01',
      time: '10:00:00',
      title: '',
      line_2: 'Title A',
      artist: '',
    });
    const t2 = createTrackFixture(2, {
      date: '2026-01-01',
      time: '11:00:00',
      title: 'Title B',
      artist: 'Artist B',
    });
    const t3 = createTrackFixture(3, {
      date: '2026-01-02',
      time: '09:00:00',
      title: '',
      line_2: 'Title C',
    });

    const normalized = normalizePlaylist([t1, t2, t3]);
    // newest (t3) should be first
    expect(normalized[0].schedule_id).toBe(3);
    // title filled from line_2 when missing
    const found = normalized.find((x) => x.schedule_id === 1);
    expect(found).toBeDefined();
    expect(found!.title).toBe('Title A');
  });

  it('computes end time as start + runtime (or fallback delay)', () => {
    const t = createTrackFixture(10, {
      date: '2026-01-01',
      time: '12:00:00',
      runtime: '00:02:30',
    });
    const start = parseMountainTime(t.date, t.time).getTime();
    const end = getTrackEndTimeMs(t, PLAYLIST_RETRY_DELAY_MS);
    expect(end - start).toBe(getTrackRuntimeMs(t));

    const missingRuntime = createTrackFixture(11, { runtime: '' });
    const fallbackEnd = getTrackEndTimeMs(missingRuntime, PLAYLIST_RETRY_DELAY_MS);
    expect(
      fallbackEnd - parseMountainTime(missingRuntime.date, missingRuntime.time).getTime(),
    ).toBe(PLAYLIST_RETRY_DELAY_MS);

    expect(getTrackEndTimeFromNowMs(t, PLAYLIST_RETRY_DELAY_MS)).toBe(getTrackRuntimeMs(t));
    expect(getTrackEndTimeFromNowMs(missingRuntime, PLAYLIST_RETRY_DELAY_MS)).toBe(
      PLAYLIST_RETRY_DELAY_MS,
    );
  });
});
