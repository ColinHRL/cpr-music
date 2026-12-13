import { Track } from '../shared/models/track';
import { getTrackEndTimeMs } from './playlist-utils';

export function createInitialPlayableTracks(normalizedTracks: Track[]): Track[] {
  return normalizedTracks
    .filter((track) => track.title && track.artist)
    .map((track) => ({ ...track, canPlay: false }));
}

export function isLatestTrackChanged(currentPlaylist: Track[], latestTrack: Track): boolean {
  return currentPlaylist[0].schedule_id !== latestTrack.schedule_id;
}

export function prependLatestTrack(currentPlaylist: Track[], latestTrack: Track): Track[] {
  return [latestTrack, ...currentPlaylist];
}

export function calculateTrackEndDelayMs(
  track: Track,
  nowMs: number,
  retryDelayMs: number,
): number {
  const trackEndTimeMs = getTrackEndTimeMs(track, retryDelayMs);
  return trackEndTimeMs - nowMs;
}

export function shouldPromoteNextTrack(nextTrack: Track, audioCurrentTime: number | null): boolean {
  return (
    nextTrack.audioStartPosition !== undefined &&
    audioCurrentTime !== null &&
    !!nextTrack.canPlay &&
    audioCurrentTime >= nextTrack.audioStartPosition
  );
}

export function calculateNextTrackWaitMs(
  nextTrack: Track,
  audioCurrentTime: number | null,
  retryDelayMs: number,
): number {
  const timeUntilNextTrackStartSec =
    nextTrack.audioStartPosition !== undefined
      ? Math.max(0, nextTrack.audioStartPosition - (audioCurrentTime || 0))
      : retryDelayMs / 1000;
  return timeUntilNextTrackStartSec * 1000;
}
