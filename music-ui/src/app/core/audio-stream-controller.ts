import { clearManagedTimer, ManagedTimer, scheduleManagedTimer } from '../services/managed-timer';
import { Station } from '../shared/models/stations';
import { Track } from '../shared/models/track';
import {
  AUDIO_STREAM_MAX_RETRIES,
  getAudioStreamReconnectMessage,
  getAudioStreamRetryDelayMs,
} from './audio-stream-config';

interface AudioStreamControllerOptions {
  getIsPlaying: () => boolean;
  setIsPlaying: (value: boolean) => void;
  setAudioError: (message: string | null) => void;
  streamRetryTimer: ManagedTimer;
  getCurrentStation: () => Station;
  getCurrentTrack: () => Track | null;
  getPlaylist: () => Track[];
  setPlaylist: (playlist: Track[]) => void;
}

export class AudioStreamController {
  private static readonly logPrefix = '[Audio]';
  private static readonly mediaErrorAborted = 1;
  private static readonly mediaErrorNetwork = 2;
  private static readonly mediaErrorDecode = 3;
  private static readonly mediaErrorSrcNotSupported = 4;

  private audioElement: HTMLAudioElement | null = null;
  private audioEventAbortController: AbortController | null = null;
  private audioRetryCount = 0;
  private currentStreamIndex = 0;
  private retryPending = false;

  constructor(private readonly options: AudioStreamControllerOptions) {}

  /** Binds an audio element and wires its stream lifecycle handlers. */
  setAudioElement(element: HTMLAudioElement): void {
    this.clearPendingRetry();
    this.audioElement = element;
    this.setupAudioEventHandlers();
  }

  hasAudioElement(): boolean {
    return this.audioElement !== null;
  }

  isPaused(): boolean {
    return this.audioElement?.paused ?? true;
  }

  play(): Promise<void> | undefined {
    return this.audioElement?.play();
  }

  pause(): void {
    this.audioElement?.pause();
  }

  getCurrentTime(): number | null {
    return this.audioElement?.currentTime ?? null;
  }

  setCurrentTime(timeSeconds: number): void {
    if (!this.audioElement) {
      return;
    }

    this.audioElement.currentTime = timeSeconds;
  }

  /** Loads the first stream URL for a station and starts playback. */
  startStationStream(station: Station): void {
    this.clearPendingRetry();
    this.currentStreamIndex = 0;

    if (!this.audioElement) {
      return;
    }

    const initialStreamUrl = station.streamUrls[0];
    if (!initialStreamUrl) {
      this.handleMissingStreamUrls(this.audioElement, true);
      return;
    }

    this.options.setAudioError(null);
    this.audioElement.src = initialStreamUrl;
    this.audioElement.load();
    this.audioElement.play().catch((err) => {
      console.error(`${AudioStreamController.logPrefix} Failed to start new station stream:`, err);
    });
  }

  destroy(): void {
    this.clearPendingRetry();
    this.audioEventAbortController?.abort();
  }

  /** Wires audio lifecycle events into playback state, retry logic, and user-facing errors. */
  private setupAudioEventHandlers(): void {
    if (!this.audioElement) {
      return;
    }

    this.audioEventAbortController?.abort();
    this.audioEventAbortController = new AbortController();
    const { signal } = this.audioEventAbortController;
    const audio = this.audioElement;

    audio.addEventListener(
      'play',
      () => {
        this.options.setIsPlaying(true);
      },
      { signal },
    );

    audio.addEventListener(
      'pause',
      () => {
        this.options.setIsPlaying(false);
      },
      { signal },
    );

    audio.addEventListener(
      'error',
      (e) => {
        console.error(`${AudioStreamController.logPrefix} Audio error:`, e);
        this.handleAudioError(audio);
      },
      { signal },
    );

    audio.addEventListener(
      'stalled',
      () => {
        console.warn(`${AudioStreamController.logPrefix} Audio stream stalled`);
        this.retryStream(audio);
      },
      { signal },
    );

    audio.addEventListener(
      'loadeddata',
      () => {
        console.log(`${AudioStreamController.logPrefix} Audio loaded successfully`);
        this.handleStreamRecovered();
      },
      { signal },
    );

    audio.addEventListener(
      'canplaythrough',
      () => {
        this.handleStreamRecovered();
      },
      { signal },
    );
  }

  /** Converts native audio errors into a readable message and triggers stream recovery. */
  private handleAudioError(audio: HTMLAudioElement): void {
    const errorMessage = this.getAudioErrorMessage(audio.error?.code);
    if (errorMessage === null) {
      return;
    }

    console.error(`${AudioStreamController.logPrefix} Audio error: ${errorMessage}`);
    this.options.setAudioError(errorMessage);
    this.retryStream(audio);
  }

  /** Retries the stream with exponential backoff and rotates through the fallback URLs. */
  private retryStream(audio: HTMLAudioElement): void {
    const streamUrls = this.options.getCurrentStation().streamUrls;
    if (streamUrls.length === 0) {
      this.handleMissingStreamUrls(audio, false);
      return;
    }

    if (this.retryPending) {
      return;
    }

    if (this.audioRetryCount >= AUDIO_STREAM_MAX_RETRIES) {
      console.error(`${AudioStreamController.logPrefix} Max audio retries reached`);
      this.options.setAudioError('Unable to connect to stream. Please try again later.');
      return;
    }

    this.retryPending = true;
    this.audioRetryCount++;
    const delay = getAudioStreamRetryDelayMs(this.audioRetryCount);

    console.log(
      `${AudioStreamController.logPrefix} Retrying stream (attempt ${this.audioRetryCount}/${AUDIO_STREAM_MAX_RETRIES}) in ${delay}ms`,
    );
    this.options.setAudioError(getAudioStreamReconnectMessage(this.audioRetryCount));

    scheduleManagedTimer(this.options.streamRetryTimer, delay, () => {
      this.retryPending = false;
      this.currentStreamIndex = (this.currentStreamIndex + 1) % streamUrls.length;
      const newUrl = streamUrls[this.currentStreamIndex];

      console.log(`${AudioStreamController.logPrefix} Switching to stream: ${newUrl}`);
      audio.src = newUrl;
      audio.load();

      this.syncPlaylistPlayabilityToCurrentTrack();

      if (this.options.getIsPlaying()) {
        this.playAudioWithLogging(audio, 'Failed to resume playback:');
      }
    });
  }

  private handleStreamRecovered(): void {
    this.clearPendingRetry();
    this.options.setAudioError(null);
  }

  private clearPendingRetry(): void {
    clearManagedTimer(this.options.streamRetryTimer);
    this.audioRetryCount = 0;
    this.retryPending = false;
  }

  private handleMissingStreamUrls(audio: HTMLAudioElement, clearSource: boolean): void {
    this.options.setAudioError('No stream URL is configured for this station.');
    this.options.setIsPlaying(false);
    if (clearSource) {
      audio.removeAttribute('src');
      audio.load();
    }
  }

  private getAudioErrorMessage(errorCode: number | undefined): string | null {
    switch (errorCode) {
      case AudioStreamController.mediaErrorAborted:
        console.warn(
          `${AudioStreamController.logPrefix} Ignoring aborted audio request during stream transition`,
        );
        return null;
      case AudioStreamController.mediaErrorNetwork:
        return 'Network error';
      case AudioStreamController.mediaErrorDecode:
        return 'Stream decode error';
      case AudioStreamController.mediaErrorSrcNotSupported:
        return 'Stream format not supported';
      default:
        return 'Stream error occurred';
    }
  }

  private syncPlaylistPlayabilityToCurrentTrack(): void {
    const currentTrack = this.options.getCurrentTrack();
    if (!currentTrack) {
      return;
    }

    const updatedPlaylist = this.options.getPlaylist().map((track) => ({
      ...track,
      canPlay: track.schedule_id === currentTrack.schedule_id,
    }));
    this.options.setPlaylist(updatedPlaylist);
  }

  private playAudioWithLogging(audio: HTMLAudioElement, logPrefix: string): void {
    audio.play().catch((err) => {
      console.error(logPrefix, err);
    });
  }
}
