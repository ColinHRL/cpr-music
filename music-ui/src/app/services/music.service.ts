import { HttpClient } from '@angular/common/http';
import { inject, Injectable, OnDestroy } from '@angular/core';
import { BehaviorSubject, Subscription } from 'rxjs';
import { PlaybackService } from './playback.service';
import {
  clearManagedTimer,
  createManagedTimer,
  ManagedTimer,
  reconcileManagedTimer,
  scheduleManagedTimer,
} from './managed-timer';
import { Station, StationId, STATIONS } from '../shared/models/stations';
import { Track } from '../shared/models/track';
import { getTrackEndTimeFromNowMs } from './playlist-utils';
import { MusicHost, PlaylistController } from './playlist-controller';
import { PLAYLIST_MAX_RETRIES, PLAYLIST_RETRY_DELAY_MS } from './polling-config';

@Injectable({
  providedIn: 'root',
})
export class MusicService implements OnDestroy {
  private static readonly logPrefix = '[Music]';
  private readonly http = inject(HttpClient);
  private readonly currentStationSubject: BehaviorSubject<Station> = new BehaviorSubject<Station>(
    STATIONS.indie,
  );
  private readonly playlistSubject: BehaviorSubject<Track[]> = new BehaviorSubject<Track[]>([]);
  private readonly currentlyPlayingSubject: BehaviorSubject<Track | null> =
    new BehaviorSubject<Track | null>(null);
  private readonly timeUntilNextPollMsSubject: BehaviorSubject<number | null> = new BehaviorSubject<
    number | null
  >(null);
  private readonly isPlayingSubject: BehaviorSubject<boolean> = new BehaviorSubject<boolean>(false);
  private readonly audioErrorSubject: BehaviorSubject<string | null> = new BehaviorSubject<
    string | null
  >(null);
  public readonly currentStation = this.currentStationSubject.asObservable();
  public readonly playlist = this.playlistSubject.asObservable();
  public readonly currentlyPlaying = this.currentlyPlayingSubject.asObservable();
  public readonly timeUntilNextPollMs = this.timeUntilNextPollMsSubject.asObservable();
  public readonly isPlaying = this.isPlayingSubject.asObservable();
  public readonly audioError = this.audioErrorSubject.asObservable();
  private readonly getPlaylistTimer: ManagedTimer = createManagedTimer();
  private readonly currentlyPlayingEndTimer: ManagedTimer = createManagedTimer();
  private lastPollingTimestamp: number | null = null;
  private readonly retryDelayMs = PLAYLIST_RETRY_DELAY_MS;
  private readonly maxRetries = PLAYLIST_MAX_RETRIES;
  private retryCount = 0;
  private readonly lagCompensatedTrackIds = new Set<number>();
  private currentlyPlayingRemainingMs: number | null = null;
  private playbackRequestId = 0;
  private playlistRequestVersion = 0;
  private playlistRequestSubscription: Subscription | null = null;
  private readonly lagTimer: ManagedTimer = createManagedTimer();
  private readonly streamRetryTimer: ManagedTimer = createManagedTimer();
  private readonly playbackService = inject(PlaybackService);

  // playlistController is responsible for fetching, normalization and scheduling
  private readonly playlistController: PlaylistController;

  /** Registers visibility handling so timers can be reconciled when the tab resumes. */
  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    // initialize playback service with host callbacks used by the audio controller
    this.playbackService.init({
      getIsPlaying: () => this.isPlayingSubject.value,
      setIsPlaying: (value: boolean) => this.isPlayingSubject.next(value),
      setAudioError: (message: string | null) => this.audioErrorSubject.next(message),
      streamRetryTimer: this.streamRetryTimer,
      getCurrentStation: () => this.currentStationSubject.value,
      getCurrentTrack: () => this.currentlyPlayingSubject.value,
      getPlaylist: () => this.playlistSubject.value,
      setPlaylist: (playlist) => this.playlistSubject.next(playlist),
    });

    // instantiate playlist controller with an explicit host adapter
    this.playlistController = new PlaylistController(this.createPlaylistHost());
  }

  /** Binds the shared audio element to the service and starts the initial playlist fetch. */
  setAudioElement(element: HTMLAudioElement): void {
    this.playbackService.setAudioElement(element);
    this.playbackService.startStationStream(this.currentStationSubject.value);
    if (
      this.playlistRequestSubscription ||
      this.currentlyPlayingSubject.value ||
      this.playlistSubject.value.length > 0
    ) {
      return;
    }

    this.getPlaylist();
  }

  /** Toggles playback and preserves the current-track timer so resume stays in sync. */
  togglePlayPause(): void {
    if (!this.playbackService.hasAudioElement()) {
      return;
    }

    if (this.playbackService.isPaused()) {
      // Playing - restore the timer with captured remaining time
      const playbackRequestId = ++this.playbackRequestId;
      this.playbackService
        .play()
        ?.then(() => {
          if (this.playbackRequestId !== playbackRequestId || this.playbackService.isPaused()) {
            return;
          }

          if (this.currentlyPlayingRemainingMs !== null && this.currentlyPlayingRemainingMs > 0) {
            this.scheduleCurrentTrackAdvance(this.currentlyPlayingRemainingMs);
          }
        })
        .catch((err) => {
          console.error(`${MusicService.logPrefix} Failed to resume playback:`, err);
        });
      return;
    }

    // Pausing - capture remaining time before clearing timer
    this.playbackRequestId++;
    this.playbackService.pause();

    if (this.currentlyPlayingEndTimer.deadlineMs !== null) {
      this.currentlyPlayingRemainingMs = Math.max(
        0,
        this.currentlyPlayingEndTimer.deadlineMs - Date.now(),
      );
      clearManagedTimer(this.currentlyPlayingEndTimer);
    }
  }

  /** Jumps playback to a known track position and re-arms the auto-advance timer. */
  seekToTrack(scheduleId: number): void {
    const track = this.playlistSubject.value.find((t) => t.schedule_id === scheduleId);
    if (track && this.playbackService.hasAudioElement() && track.audioStartPosition !== undefined) {
      const audioStartPosition = track.audioStartPosition;
      const playbackRequestId = ++this.playbackRequestId;
      this.playbackService.setCurrentTime(audioStartPosition);
      this.playbackService
        .play()
        ?.then(() => {
          if (this.playbackRequestId !== playbackRequestId || this.playbackService.isPaused()) {
            return;
          }

          this.currentlyPlayingSubject.next(track);
          const timeoutMs = getTrackEndTimeFromNowMs(track, this.retryDelayMs);
          this.currentlyPlayingRemainingMs = null;
          this.scheduleCurrentTrackAdvance(timeoutMs);
        })
        .catch((err) => {
          console.error(`${MusicService.logPrefix} Failed to play track:`, err);
        });
    }
  }

  /** Fetches the latest playlist snapshot and updates playback state around track changes. */
  getPlaylist(): void {
    this.playlistController.getPlaylist();
  }

  /** Schedules when the service should attempt to advance playback to the next track. */
  private scheduleCurrentTrackAdvance(delayMs: number): void {
    scheduleManagedTimer(this.currentlyPlayingEndTimer, delayMs, () => {
      this.currentlyPlayingRemainingMs = null;
      this.playlistController.playNextTrack();
    });
  }

  /** Clears all state and restarts the service pointed at a different station. */
  switchStation(id: StationId): void {
    if (this.currentStationSubject.value.id === id) {
      return;
    }

    console.log(
      `${MusicService.logPrefix} Switching station from ${this.currentStationSubject.value.id} to ${id}`,
    );
    this.playbackRequestId++;
    this.resetServiceState();

    this.currentStationSubject.next(STATIONS[id]);

    if (this.playbackService.hasAudioElement()) {
      this.playbackService.startStationStream(STATIONS[id]);
    }

    this.getPlaylist();
  }

  ngOnDestroy(): void {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.resetServiceState();
    this.playbackRequestId++;
    this.playbackService.destroy();
  }

  private resetServiceState(): void {
    this.cancelPlaylistRequest();
    this.clearTimers();
    this.retryCount = 0;
    this.currentlyPlayingRemainingMs = null;
    this.lastPollingTimestamp = null;
    this.lagCompensatedTrackIds.clear();
    this.playlistSubject.next([]);
    this.currentlyPlayingSubject.next(null);
    this.isPlayingSubject.next(false);
    this.audioErrorSubject.next(null);
    this.timeUntilNextPollMsSubject.next(null);
  }

  private clearTimers(): void {
    clearManagedTimer(this.getPlaylistTimer);
    clearManagedTimer(this.currentlyPlayingEndTimer);
    clearManagedTimer(this.lagTimer);
    clearManagedTimer(this.streamRetryTimer);
  }

  private cancelPlaylistRequest(): void {
    this.playlistRequestSubscription?.unsubscribe();
    this.playlistRequestSubscription = null;
    this.playlistRequestVersion++;
  }

  /** Reconciles all managed timers after the document becomes visible again. */
  private handleVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible') {
      return;
    }

    // Delegate timer reconciliation to playlist controller which centralizes scheduling behavior
    this.playlistController.reconcileTimersOnVisibility();
  };

  private createPlaylistHost(): MusicHost {
    return {
      http: this.http,
      getCurrentStation: () => this.currentStationSubject.value,
      getPlaylist: () => this.playlistSubject.value,
      setPlaylist: (playlist: Track[]) => this.playlistSubject.next(playlist),
      getCurrentlyPlaying: () => this.currentlyPlayingSubject.value,
      setCurrentlyPlaying: (track: Track | null) => this.currentlyPlayingSubject.next(track),
      setTimeUntilNextPollMs: (value: number | null) => this.timeUntilNextPollMsSubject.next(value),
      setAudioError: (message: string | null) => this.audioErrorSubject.next(message),
      getPlaylistTimer: this.getPlaylistTimer,
      lagTimer: this.lagTimer,
      reconcileTimersOnVisibility: () => {
        for (const timer of [
          this.streamRetryTimer,
          this.lagTimer,
          this.currentlyPlayingEndTimer,
          this.getPlaylistTimer,
        ]) {
          reconcileManagedTimer(timer);
        }
      },
      getLastPollingTimestamp: () => this.lastPollingTimestamp,
      setLastPollingTimestamp: (value: number | null) => {
        this.lastPollingTimestamp = value;
      },
      getRetryDelayMs: () => this.retryDelayMs,
      getMaxRetries: () => this.maxRetries,
      getRetryCount: () => this.retryCount,
      setRetryCount: (value: number) => {
        this.retryCount = value;
      },
      lagCompensatedTrackIds: this.lagCompensatedTrackIds,
      setCurrentlyPlayingRemainingMs: (value: number | null) => {
        this.currentlyPlayingRemainingMs = value;
      },
      getPlaylistRequestVersion: () => this.playlistRequestVersion,
      setPlaylistRequestSubscription: (value: Subscription | null) => {
        this.playlistRequestSubscription = value;
      },
      getAudioCurrentTime: () => this.playbackService.getCurrentTime(),
      scheduleCurrentTrackAdvance: (ms: number) => this.scheduleCurrentTrackAdvance(ms),
      cancelPlaylistRequest: () => this.cancelPlaylistRequest(),
    };
  }
}
