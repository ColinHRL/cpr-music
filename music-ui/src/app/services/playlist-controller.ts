import { Subscription, Observable } from 'rxjs';
import {
  ManagedTimer,
  scheduleManagedTimer,
  clearManagedTimer,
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
    get(url: string): Observable<Track[]>;
  };
  getCurrentStation: () => Station;
  getPlaylist: () => Track[];
  setPlaylist: (playlist: Track[]) => void;
  getCurrentlyPlaying: () => Track | null;
  setCurrentlyPlaying: (track: Track | null) => void;
  setTimeUntilNextPollMs: (value: number | null) => void;
  setAudioError: (message: string | null) => void;
  getPlaylistTimer: ManagedTimer;
  lagTimer: ManagedTimer;
  reconcileTimersOnVisibility: () => void;
  getLastPollingTimestamp: () => number | null;
  setLastPollingTimestamp: (value: number | null) => void;
  getRetryDelayMs: () => number;
  getMaxRetries: () => number;
  getRetryCount: () => number;
  setRetryCount: (value: number) => void;
  lagCompensatedTrackIds: Set<number>;
  setCurrentlyPlayingRemainingMs: (value: number | null) => void;
  getPlaylistRequestVersion: () => number;
  setPlaylistRequestSubscription: (value: Subscription | null) => void;
  audioStreamController: {
    getCurrentTime: () => number | null;
  };
  scheduleCurrentTrackAdvance: (ms: number) => void;
  cancelPlaylistRequest: () => void;
}

export class PlaylistController {
  constructor(private readonly host: MusicHost) {}

  getPlaylist(): void {
    clearManagedTimer(this.host.getPlaylistTimer);
    this.host.setTimeUntilNextPollMs(null);
    this.host.cancelPlaylistRequest();
    const requestVersion = this.host.getPlaylistRequestVersion();
    const stationId = this.host.getCurrentStation().id;

    this.host.setPlaylistRequestSubscription(
      this.host.http.get(this.host.getCurrentStation().playlistUrl).subscribe({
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
      this.host.getCurrentStation().id === stationId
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

    if (this.host.getPlaylist().length === 0) {
      const playableTracks = this.createInitialPlayableTracks(normalizedTracks);
      if (playableTracks.length === 0) {
        console.warn('[Music] No playable tracks found after normalization; retrying shortly');
        this.scheduleNextPoll(this.host.getRetryDelayMs());
        return;
      }

      console.log(
        `[Music] Now playing "${playableTracks[0].title}" by ${playableTracks[0].artist}`,
      );
      this.setupNewTrackAndScheduleNextPoll(playableTracks[0]);
      this.host.setPlaylist(playableTracks);
      const baseTimeUntilNextTrack = this.calculateTrackEndDelayMs(playableTracks[0], Date.now());
      this.host.setCurrentlyPlayingRemainingMs(null);
      this.host.scheduleCurrentTrackAdvance(baseTimeUntilNextTrack);
      return;
    }

    const currentPlaylist = this.host.getPlaylist();
    const isNewTrack = this.isLatestTrackChanged(currentPlaylist, latestTrack);
    if (isNewTrack) {
      console.log(`[Music] Now playing "${latestTrack.title}" by ${latestTrack.artist}`);
      const lagTimeMs = this.setupNewTrackAndScheduleNextPoll(latestTrack);
      this.host.setPlaylist(this.prependLatestTrack(currentPlaylist, latestTrack));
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
    this.host.setAudioError('Unable to fetch playlist. Please refresh the page.');
  }

  private scheduleNextPoll(delayMs: number): void {
    const safeDelayMs = Math.max(0, delayMs);
    this.host.setTimeUntilNextPollMs(safeDelayMs);
    scheduleManagedTimer(this.host.getPlaylistTimer, safeDelayMs, () => {
      this.getPlaylist();
    });
  }

  private setupNewTrackAndScheduleNextPoll(track: Track): number {
    track.clientStartTime = Date.now();
    track.canPlay = true;
    const currentPlaylist = this.host.getPlaylist();
    if (this.host.getLastPollingTimestamp() && currentPlaylist[0]) {
      const lagCompensationDelayMs = this.scheduleLagCompensationIfNeeded(track);
      if (lagCompensationDelayMs !== null) {
        return lagCompensationDelayMs;
      }

      this.updatePreviousTrackTiming(track);
    } else {
      track.audioStartPosition = 0;
      this.host.setCurrentlyPlaying(track);
    }

    const baseTimeUntilNextTrack = this.calculateTrackEndDelayMs(track, Date.now());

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
      this.host.setPlaylist(this.host.getPlaylist().slice());
    });

    return timeDiffMs;
  }

  private updatePreviousTrackTiming(track: Track): void {
    const previousTrack = this.findPreviousTrack(track, this.host.getPlaylist());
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

  private createInitialPlayableTracks(normalizedTracks: Track[]): Track[] {
    return normalizedTracks
      .filter((track) => track.title && track.artist)
      .map((track) => ({ ...track, canPlay: false }));
  }

  private isLatestTrackChanged(currentPlaylist: Track[], latestTrack: Track): boolean {
    return currentPlaylist[0].schedule_id !== latestTrack.schedule_id;
  }

  private prependLatestTrack(currentPlaylist: Track[], latestTrack: Track): Track[] {
    return [latestTrack, ...currentPlaylist];
  }

  private calculateTrackEndDelayMs(track: Track, nowMs: number): number {
    const trackEndTimeMs = getTrackEndTimeMs(track, this.host.getRetryDelayMs());
    return trackEndTimeMs - nowMs;
  }

  private shouldPromoteNextTrack(nextTrack: Track, audioCurrentTime: number | null): boolean {
    return (
      nextTrack.audioStartPosition !== undefined &&
      audioCurrentTime !== null &&
      !!nextTrack.canPlay &&
      audioCurrentTime >= nextTrack.audioStartPosition
    );
  }

  private calculateNextTrackWaitMs(nextTrack: Track, audioCurrentTime: number | null): number {
    const timeUntilNextTrackStartSec =
      nextTrack.audioStartPosition !== undefined
        ? Math.max(0, nextTrack.audioStartPosition - (audioCurrentTime || 0))
        : this.host.getRetryDelayMs() / 1000;
    return timeUntilNextTrackStartSec * 1000;
  }

  private findPreviousTrack(track: Track, playlist: Track[]): Track | undefined {
    return track.schedule_id === playlist[0].schedule_id ? playlist[1] : playlist[0];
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

  playNextTrack(): void {
    const playlist = this.host.getPlaylist();
    const audioCurrentTime = this.host.audioStreamController.getCurrentTime();
    const currentIndex = playlist.findIndex(
      (t) => t.schedule_id === this.host.getCurrentlyPlaying()?.schedule_id,
    );
    if (currentIndex > 0) {
      const nextTrack = playlist[currentIndex - 1];
      if (this.shouldPromoteNextTrack(nextTrack, audioCurrentTime)) {
        this.host.setCurrentlyPlaying(nextTrack);
        const timeoutMs = getTrackEndTimeFromNowMs(nextTrack, this.host.getRetryDelayMs());
        this.host.setCurrentlyPlayingRemainingMs(null);
        this.host.scheduleCurrentTrackAdvance(timeoutMs);
      } else {
        const timeUntilNextTrackStartMs = this.calculateNextTrackWaitMs(nextTrack, audioCurrentTime);
        this.host.setCurrentlyPlayingRemainingMs(null);
        this.host.scheduleCurrentTrackAdvance(timeUntilNextTrackStartMs);
      }
    }
  }

  reconcileTimersOnVisibility(): void {
    this.host.reconcileTimersOnVisibility();
  }
}
