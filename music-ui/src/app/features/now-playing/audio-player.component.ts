import { Component, ViewChild, AfterViewInit, ElementRef, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs/operators';
import { MusicService } from '../../services';
import { Track } from '../../shared/models';

@Component({
  selector: 'app-audio-player',
  imports: [],
  templateUrl: './audio-player.component.html',
  styleUrl: './audio-player.component.css',
})
export class AudioPlayerComponent implements AfterViewInit {
  @ViewChild('audioPlayer') audioPlayer?: ElementRef<HTMLAudioElement>;

  private readonly musicService = inject(MusicService);

  readonly isPlaying = toSignal(this.musicService.isPlaying, { requireSync: true });
  readonly audioError = toSignal(this.musicService.audioError, { requireSync: true });
  readonly liveTrack = toSignal(
    this.musicService.currentlyPlaying.pipe(filter((t): t is Track => t !== null)),
  );

  readonly volume = signal(1);
  readonly muted = signal(false);

  ngAfterViewInit(): void {
    const audioElement = this.audioPlayer?.nativeElement;
    if (audioElement) {
      this.musicService.setAudioElement(audioElement);
    }
  }

  togglePlayPause(): void {
    this.musicService.togglePlayPause();
  }

  toggleMute(): void {
    const nowMuted = !this.muted();
    this.muted.set(nowMuted);
    const audioElement = this.audioPlayer?.nativeElement;
    if (audioElement) {
      audioElement.muted = nowMuted;
    }
  }

  onVolumeChange(event: Event): void {
    const slider = parseFloat((event.target as HTMLInputElement).value);
    this.volume.set(slider);
    const audioElement = this.audioPlayer?.nativeElement;
    if (audioElement) {
      // Use a quadratic curve so perceived loudness changes evenly across the slider.
      // Linear amplitude doesn't match human hearing; squaring it does.
      audioElement.volume = slider * slider;
    }
  }
}
