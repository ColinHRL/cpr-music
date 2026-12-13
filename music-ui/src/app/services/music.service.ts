import { HttpClient } from '@angular/common/http';
import { inject, Injectable, OnDestroy } from '@angular/core';
import { BehaviorSubject, Subscription } from 'rxjs';
import { PlaybackService } from './playback.service';
import {
  clearManagedTimer,
  createManagedTimer,
  ManagedTimer,
  scheduleManagedTimer,
} from './managed-timer';
import { Station, StationId, STATIONS } from '../shared/models/stations';
import { Track } from '../shared/models/track';
import { getTrackEndTimeFromNowMs } from './playlist-utils';
import { MusicHost, PlaylistController } from './playlist-controller';

@Injectable({
  providedIn: 'root',
})
export class MusicService implements OnDestroy {
  private http = inject(HttpClient);
  public currentStation: BehaviorSubject<Station> = new BehaviorSubject<Station>(STATIONS.indie);
  public playlist: BehaviorSubject<Track[]> = new BehaviorSubject<Track[]>([]);
  public currentlyPlaying: BehaviorSubject<Track | null> = new BehaviorSubject<Track | null>(null);
  public timeUntilNextPollMs: BehaviorSubject<number | null> = new BehaviorSubject<number | null>(
    null,
  );
  public isPlaying: BehaviorSubject<boolean> = new BehaviorSubject<boolean>(false);
  public audioError: BehaviorSubject<string | null> = new BehaviorSubject<string | null>(null);
  private getPlaylistTimer: ManagedTimer = createManagedTimer();
  private currentlyPlayingEndTimer: ManagedTimer = createManagedTimer();
  private lastPollingTimestamp: number | null = null;
  private retryDelayMs = 5000;
  private maxRetries = 5;
  private retryCount = 0;
  private lagCompensatedTrackIds = new Set<number>();
  private currentlyPlayingRemainingMs: number | null = null;
  private playbackRequestId = 0;
  private playlistRequestVersion = 0;
  private playlistRequestSubscription: Subscription | null = null;
  private lagTimer: ManagedTimer = createManagedTimer();
  private streamRetryTimer: ManagedTimer = createManagedTimer();
  private playbackService = inject(PlaybackService);

  // playlistController is responsible for fetching, normalization and scheduling
  private playlistController!: PlaylistController;
  private playlistHost!: MusicHost;

  /** Registers visibility handling so timers can be reconciled when the tab resumes. */
  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    // initialize playback service with host callbacks used by the audio controller
    this.playbackService.init({
      isPlaying: this.isPlaying,
      audioError: this.audioError,
      streamRetryTimer: this.streamRetryTimer,
      getCurrentStation: () => this.currentStation.value,
      getCurrentTrack: () => this.currentlyPlaying.value,
      getPlaylist: () => this.playlist.value,
      setPlaylist: (playlist) => this.playlist.next(playlist),
    });

    // instantiate playlist controller with an explicit host adapter
    this.playlistHost = this.createPlaylistHost();
    this.playlistController = new PlaylistController(this.playlistHost);
  }

  /** Binds the shared audio element to the service and starts the initial playlist fetch. */
  setAudioElement(element: HTMLAudioElement): void {
    this.playbackService.setAudioElement(element);
    this.playbackService.startStationStream(this.currentStation.value);
    if (
      this.playlistRequestSubscription ||
      this.currentlyPlaying.value ||
      this.playlist.value.length > 0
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
          console.error('Failed to resume playback:', err);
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
    const track = this.playlist.value.find((t) => t.schedule_id === scheduleId);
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

          this.currentlyPlaying.next(track);
          const timeoutMs = getTrackEndTimeFromNowMs(track, this.retryDelayMs);
          this.currentlyPlayingRemainingMs = null;
          this.scheduleCurrentTrackAdvance(timeoutMs);
        })
        .catch((err) => {
          console.error('Failed to play track:', err);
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
    if (this.currentStation.value.id === id) {
      return;
    }

    console.log(`[Music] Switching station from ${this.currentStation.value.id} to ${id}`);
    this.playbackRequestId++;
    this.resetServiceState();

    this.currentStation.next(STATIONS[id]);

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
    this.playlist.next([]);
    this.currentlyPlaying.next(null);
    this.audioError.next(null);
    this.timeUntilNextPollMs.next(null);
  }

  private clearTimers(): void {
    clearManagedTimer(this.getPlaylistTimer);
    clearManagedTimer(this.currentlyPlayingEndTimer);
    clearManagedTimer(this.lagTimer);
    clearManagedTimer(this.streamRetryTimer);
  }

  private cancelPlaylistRequest(): void {
    this.playlistRequestVersion++;
    this.playlistRequestSubscription?.unsubscribe();
    this.playlistRequestSubscription = null;
  }

  /** Reconciles all managed timers after the document becomes visible again. */
  private handleVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible') {
      return;
    }

    // Delegate timer reconciliation to playlist controller which centralizes scheduling behavior
    this.playlistController?.reconcileTimersOnVisibility();
  };

  private createPlaylistHost(): MusicHost {
    const host = {
      http: this.http,
      currentStation: this.currentStation,
      playlist: this.playlist,
      currentlyPlaying: this.currentlyPlaying,
      timeUntilNextPollMs: this.timeUntilNextPollMs,
      audioError: this.audioError,
      getPlaylistTimer: this.getPlaylistTimer,
      currentlyPlayingEndTimer: this.currentlyPlayingEndTimer,
      lagTimer: this.lagTimer,
      streamRetryTimer: this.streamRetryTimer,
      lagCompensatedTrackIds: this.lagCompensatedTrackIds,
      audioStreamController: {
        getCurrentTime: () => this.playbackService.getCurrentTime(),
      },
      scheduleCurrentTrackAdvance: (ms: number) => this.scheduleCurrentTrackAdvance(ms),
      cancelPlaylistRequest: () => this.cancelPlaylistRequest(),
    };

    return Object.defineProperties(host, {
      lastPollingTimestamp: {
        get: () => this.lastPollingTimestamp,
        set: (value: number | null) => {
          this.lastPollingTimestamp = value;
        },
      },
      retryDelayMs: {
        get: () => this.retryDelayMs,
        set: (value: number) => {
          this.retryDelayMs = value;
        },
      },
      maxRetries: {
        get: () => this.maxRetries,
        set: (value: number) => {
          this.maxRetries = value;
        },
      },
      retryCount: {
        get: () => this.retryCount,
        set: (value: number) => {
          this.retryCount = value;
        },
      },
      currentlyPlayingRemainingMs: {
        get: () => this.currentlyPlayingRemainingMs,
        set: (value: number | null) => {
          this.currentlyPlayingRemainingMs = value;
        },
      },
      playlistRequestVersion: {
        get: () => this.playlistRequestVersion,
        set: (value: number) => {
          this.playlistRequestVersion = value;
        },
      },
      playlistRequestSubscription: {
        get: () => this.playlistRequestSubscription,
        set: (value: Subscription | null) => {
          this.playlistRequestSubscription = value;
        },
      },
    }) as unknown as MusicHost;
  }
}
