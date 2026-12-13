import { Subscription, Observable } from 'rxjs';
import {
  ManagedTimer,
  scheduleManagedTimer,
  clearManagedTimer,
  reconcileManagedTimer,
} from './managed-timer';
import { Track } from '../shared/models/track';
import { Station, StationId } from '../shared/models/stations';
import {
  normalizePlaylist,
  getTrackEndTimeMs,
  getTrackEndTimeFromNowMs,
  parseMountainTime,
} from './playlist-utils';

export interface MusicHost {
  http: {
    get<T>(url: string): Observable<T>;
  };
  currentStation: { value: Station };
  playlist: { value: Track[]; next: (p: Track[]) => void };
  currentlyPlaying: { value: Track | null; next: (t: Track | null) => void };
  timeUntilNextPollMs: { next: (n: number | null) => void };
  audioError: { next: (s: string | null) => void };
  getPlaylistTimer: ManagedTimer;
  currentlyPlayingEndTimer: ManagedTimer;
  lagTimer: ManagedTimer;
  streamRetryTimer: ManagedTimer;
  getLastPollingTimestamp: () => number | null;
  setLastPollingTimestamp: (value: number | null) => void;
  getRetryDelayMs: () => number;
  getMaxRetries: () => number;
  getRetryCount: () => number;
  setRetryCount: (value: number) => void;
  lagCompensatedTrackIds: Set<number>;
  getCurrentlyPlayingRemainingMs: () => number | null;
  setCurrentlyPlayingRemainingMs: (value: number | null) => void;
  getPlaylistRequestVersion: () => number;
  setPlaylistRequestVersion: (value: number) => void;
  getPlaylistRequestSubscription: () => Subscription | null;
  setPlaylistRequestSubscription: (value: Subscription | null) => void;
  audioStreamController: {
    getCurrentTime: () => number | null;
  };
  scheduleCurrentTrackAdvance: (ms: number) => void;
  cancelPlaylistRequest: () => void;
}

export class PlaylistController {
  private host: MusicHost;

  constructor(host: MusicHost) {
    this.host = host;
  }

  getPlaylist(): void {
    clearManagedTimer(this.host.getPlaylistTimer);
    this.host.timeUntilNextPollMs.next(null);
    this.host.cancelPlaylistRequest();
    const requestVersion = this.host.getPlaylistRequestVersion();
    const stationId = this.host.currentStation.value.id;

    this.host.setPlaylistRequestSubscription(
      this.host.http.get<Track[]>(this.host.currentStation.value.playlistUrl).subscribe({
        next: (data) => {
          if (!this.isActivePlaylistRequest(requestVersion, stationId)) {
            return;
          }

          this.host.setPlaylistRequestSubscription(null);
          this.handlePlaylistSuccess(data);
        },
        error: (error) => {
          if (!this.isActivePlaylistRequest(requestVersion, stationId)) {
            return;
          }

          this.host.setPlaylistRequestSubscription(null);
          this.handlePlaylistError(error);
        },
      }),
    );
  }

  private isActivePlaylistRequest(requestVersion: number, stationId: StationId): boolean {
    return (
      this.host.getPlaylistRequestVersion() === requestVersion &&
      this.host.currentStation.value.id === stationId
    );
  }

  private handlePlaylistSuccess(data: Track[]): void {
    this.host.setRetryCount(0);
    if (data.length === 0) {
      console.warn('[Music] Playlist response was empty; retrying shortly');
      this.scheduleNextPoll(this.host.getRetryDelayMs());
      return;
    }

    const normalizedTracks = normalizePlaylist(data);
    const latestTrack = normalizedTracks[0];
    if (!latestTrack?.title && !latestTrack?.artist) {
      console.warn('[Music] Latest playlist entry has no playable metadata; retrying shortly');
      this.scheduleNextPoll(this.host.getRetryDelayMs());
      return;
    }

    if (this.host.playlist.value.length === 0) {
      for (let i = 1; i < normalizedTracks.length; i++) {
        normalizedTracks[i].canPlay = false;
      }

      const playableTracks = normalizedTracks.filter((track) => track.title && track.artist);
      if (playableTracks.length === 0) {
        console.warn('[Music] No playable tracks found after normalization; retrying shortly');
        this.scheduleNextPoll(this.host.getRetryDelayMs());
        return;
      }

      console.log(
        `[Music] Now playing "${playableTracks[0].title}" by ${playableTracks[0].artist}`,
      );
      this.setupNewTrackAndScheduleNextPoll(playableTracks[0]);
      this.host.playlist.next(playableTracks);
      const now = Date.now();
      const trackEndTimeMs = getTrackEndTimeMs(playableTracks[0], this.host.getRetryDelayMs());
      const baseTimeUntilNextTrack = trackEndTimeMs - now;
      this.host.setCurrentlyPlayingRemainingMs(null);
      this.host.scheduleCurrentTrackAdvance(baseTimeUntilNextTrack);
      return;
    }

    const isNewTrack = this.host.playlist.value[0].schedule_id !== latestTrack.schedule_id;
    const playlist = this.host.playlist.value.slice();
    if (isNewTrack) {
      console.log(`[Music] Now playing "${latestTrack.title}" by ${latestTrack.artist}`);
      const lagTimeMs = this.setupNewTrackAndScheduleNextPoll(latestTrack);
      playlist.unshift(latestTrack);
      this.host.playlist.next(playlist);
      this.host.scheduleCurrentTrackAdvance(lagTimeMs);
      return;
    }

    this.scheduleNextPoll(this.host.getRetryDelayMs());
  }

  private handlePlaylistError(error: unknown): void {
    console.error('Error fetching playlist:', error);
    const retryCount = this.host.getRetryCount();
    const maxRetries = this.host.getMaxRetries();
    const retryDelayMs = this.host.getRetryDelayMs();
    if (retryCount < maxRetries) {
      this.host.setRetryCount(retryCount + 1);
      console.warn(
        `[Music] Playlist fetch failed; retry ${retryCount + 1}/${maxRetries} in ${retryDelayMs}ms`,
      );
      this.scheduleNextPoll(retryDelayMs);
      return;
    }

    console.error('[Music] Playlist fetch retries exhausted; surfacing user-facing error');
    this.host.audioError.next('Unable to fetch playlist. Please refresh the page.');
  }

  private scheduleNextPoll(delayMs: number): void {
    const safeDelayMs = Math.max(0, delayMs);
    this.host.timeUntilNextPollMs.next(safeDelayMs);
    scheduleManagedTimer(this.host.getPlaylistTimer, safeDelayMs, () => {
      this.getPlaylist();
    });
  }

  private setupNewTrackAndScheduleNextPoll(track: Track): number {
    track.clientStartTime = Date.now();
    track.canPlay = true;
    if (this.host.getLastPollingTimestamp() && this.host.playlist.value[0]) {
      const lagCompensationDelayMs = this.scheduleLagCompensationIfNeeded(track);
      if (lagCompensationDelayMs !== null) {
        return lagCompensationDelayMs;
      }

      this.updatePreviousTrackTiming(track);
    } else {
      track.audioStartPosition = 0;
      this.host.currentlyPlaying.next(track);
    }

    const now = Date.now();
    const trackEndTimeMs = getTrackEndTimeMs(track, this.host.getRetryDelayMs());
    const baseTimeUntilNextTrack = trackEndTimeMs - now;

    this.host.setLastPollingTimestamp(Date.now());
    this.scheduleNextPoll(baseTimeUntilNextTrack);
    return 0;
  }

  private scheduleLagCompensationIfNeeded(track: Track): number | null {
    const apiStartTime = parseMountainTime(track.date, track.time).getTime();
    const timeDiffMs = Date.now() - apiStartTime;
    if (
      timeDiffMs <= 0 ||
      this.host.lagTimer.callback ||
      this.host.lagCompensatedTrackIds.has(track.schedule_id)
    ) {
      return null;
    }

    this.host.lagCompensatedTrackIds.add(track.schedule_id);
    scheduleManagedTimer(this.host.lagTimer, timeDiffMs, () => {
      this.setupNewTrackAndScheduleNextPoll(track);
      // Re-emit so the template picks up audioStartPosition now that it's been set
      this.host.playlist.next(this.host.playlist.value.slice());
    });

    return timeDiffMs;
  }

  private updatePreviousTrackTiming(track: Track): void {
    const previousTrack = this.findPreviousTrack(track);
    if (!previousTrack) {
      track.audioStartPosition = 0;
      return;
    }

    const currentTrackStartTime = track.clientStartTime ?? Date.now();
    previousTrack.clientEndTime = currentTrackStartTime;
    previousTrack.audioEndPosition =
      (previousTrack.audioStartPosition || 0) +
      (currentTrackStartTime - (previousTrack.clientStartTime || 0)) / 1000;
    this.updateTrackRuntimeFromAudioPositions(previousTrack);
    track.audioStartPosition = previousTrack.audioEndPosition || 0;
  }

  private findPreviousTrack(track: Track): Track | undefined {
    return track.schedule_id === this.host.playlist.value[0].schedule_id
      ? this.host.playlist.value[1]
      : this.host.playlist.value[0];
  }

  private updateTrackRuntimeFromAudioPositions(track: Track): void {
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

  public playNextTrack(): void {
    const playlist = this.host.playlist.value;
    const audioCurrentTime = this.host.audioStreamController.getCurrentTime();
    const currentIndex = playlist.findIndex(
      (t) => t.schedule_id === this.host.currentlyPlaying.value?.schedule_id,
    );
    if (currentIndex > 0) {
      const nextTrack = playlist[currentIndex - 1];
      if (
        nextTrack.audioStartPosition !== undefined &&
        audioCurrentTime !== null &&
        nextTrack.canPlay &&
        audioCurrentTime >= nextTrack.audioStartPosition
      ) {
        this.host.currentlyPlaying.next(nextTrack);
        const timeoutMs = getTrackEndTimeFromNowMs(nextTrack, this.host.getRetryDelayMs());
        this.host.setCurrentlyPlayingRemainingMs(null);
        this.host.scheduleCurrentTrackAdvance(timeoutMs);
      } else {
        const timeUntilNextTrackStartSec =
          nextTrack.audioStartPosition !== undefined
            ? Math.max(0, nextTrack.audioStartPosition - (audioCurrentTime || 0))
            : this.host.getRetryDelayMs() / 1000;
        this.host.setCurrentlyPlayingRemainingMs(null);
        this.host.scheduleCurrentTrackAdvance(timeUntilNextTrackStartSec * 1000);
      }
    }
  }

  public reconcileTimersOnVisibility(): void {
    for (const timer of [
      this.host.streamRetryTimer,
      this.host.lagTimer,
      this.host.currentlyPlayingEndTimer,
      this.host.getPlaylistTimer,
    ]) {
      reconcileManagedTimer(timer);
    }
  }
}
