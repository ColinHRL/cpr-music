import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterOutlet } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { MusicService } from './services';
import { AudioPlayerComponent, AppTrackListComponent } from './features';
import { StationId } from './shared/models';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, AudioPlayerComponent, AppTrackListComponent],
  templateUrl: './app.html',
  styleUrls: ['./app.css'],
})
export class App {
  private readonly musicService = inject(MusicService);
  private readonly titleService = inject(Title);
  readonly currentlyPlaying = toSignal(this.musicService.currentlyPlaying, { requireSync: true });
  readonly currentStation = toSignal(this.musicService.currentStation, { requireSync: true });

  constructor() {
    this.musicService.currentStation.subscribe((station) => {
      this.titleService.setTitle(station.tabTitle);
    });
  }

  switchStation(id: StationId): void {
    this.musicService.switchStation(id);
  }
}
