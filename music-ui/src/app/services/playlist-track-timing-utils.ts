import { Track } from '../shared/models/track';

export function findPreviousTrack(track: Track, playlist: Track[]): Track | undefined {
  return track.schedule_id === playlist[0].schedule_id ? playlist[1] : playlist[0];
}

export function applyPreviousTrackTiming(
  currentTrack: Track,
  previousTrack: Track | undefined,
  nowMs: number,
): void {
  if (!previousTrack) {
    currentTrack.audioStartPosition = 0;
    return;
  }

  const currentTrackStartTime = currentTrack.clientStartTime ?? nowMs;
  previousTrack.clientEndTime = currentTrackStartTime;
  previousTrack.audioEndPosition =
    (previousTrack.audioStartPosition || 0) +
    (currentTrackStartTime - (previousTrack.clientStartTime || 0)) / 1000;
  updateTrackRuntimeFromAudioPositions(previousTrack);
  currentTrack.audioStartPosition = previousTrack.audioEndPosition || 0;
}

export function updateTrackRuntimeFromAudioPositions(track: Track): void {
  if (track.audioStartPosition === undefined || track.audioEndPosition === undefined) {
    return;
  }

  const actualRuntimeSec = track.audioEndPosition - track.audioStartPosition;
  const hours = Math.floor(actualRuntimeSec / 3600);
  const minutes = Math.floor((actualRuntimeSec % 3600) / 60);
  const seconds = Math.floor(actualRuntimeSec % 60);
  track.runtime = `${hours.toString().padStart(2, '0')}:${minutes
    .toString()
    .padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}
