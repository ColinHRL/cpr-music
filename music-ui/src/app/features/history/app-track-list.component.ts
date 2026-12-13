import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs/operators';
import { MusicService } from '../../services';
import { Track } from '../../shared/models';

@Component({
  selector: 'app-track-list',
  imports: [],
  templateUrl: './app-track-list.component.html',
  styleUrls: ['./app-track-list.component.css'],
})
export class AppTrackListComponent {
  private readonly musicService = inject(MusicService);

  readonly tracklist = toSignal(this.musicService.playlist, { requireSync: true });
  private readonly playingTrackId = toSignal(
    this.musicService.currentlyPlaying.pipe(map((track) => track?.schedule_id ?? null)),
    { requireSync: true },
  );
  private readonly isPlayingState = toSignal(this.musicService.isPlaying, { requireSync: true });

  playTrack(scheduleId: number): void {
    if (this.playingTrackId() === scheduleId) {
      this.musicService.togglePlayPause();
    } else {
      this.musicService.seekToTrack(scheduleId);
    }
  }

  isTrackPlaying(scheduleId: number): boolean {
    return this.playingTrackId() === scheduleId && this.isPlayingState();
  }

  private buildSearchQuery(track: Track): string {
    const parts = [track.title, track.artist];
    return parts.filter((p) => p).join(' ');
  }

  private encodeSearchQuery(track: Track): string {
    return encodeURIComponent(this.buildSearchQuery(track));
  }

  private buildPathSearchUrl(baseUrl: string, track: Track): string {
    return `${baseUrl}${this.encodeSearchQuery(track)}`;
  }

  private buildQuerySearchUrl(baseUrl: string, queryKey: string, track: Track): string {
    return `${baseUrl}?${queryKey}=${this.encodeSearchQuery(track)}`;
  }

  getSpotifyUrl(track: Track): string {
    return this.buildPathSearchUrl('https://open.spotify.com/search/', track);
  }

  getAppleMusicUrl(track: Track): string {
    return this.buildQuerySearchUrl('https://music.apple.com/us/search', 'term', track);
  }

  getYouTubeMusicUrl(track: Track): string {
    return this.buildQuerySearchUrl('https://music.youtube.com/search', 'q', track);
  }

  getAmazonMusicUrl(track: Track): string {
    return this.buildPathSearchUrl('https://music.amazon.com/search/', track);
  }
}
