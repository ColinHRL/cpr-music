import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTrackListComponent } from './app-track-list.component';
import { MusicService } from '../../services';
import { Track } from '../../shared/models';
import { createTrackFixture } from '../../testing/track-factory';

describe('AppTrackListComponent', () => {
  let playlist$: BehaviorSubject<Track[]>;
  let currentlyPlaying$: BehaviorSubject<Track | null>;
  let isPlaying$: BehaviorSubject<boolean>;
  let togglePlayPause: ReturnType<typeof vi.fn>;
  let seekToTrack: ReturnType<typeof vi.fn>;
  let component: AppTrackListComponent;

  beforeEach(() => {
    playlist$ = new BehaviorSubject<Track[]>([createTrackFixture(100), createTrackFixture(99)]);
    currentlyPlaying$ = new BehaviorSubject<Track | null>(null);
    isPlaying$ = new BehaviorSubject<boolean>(false);
    togglePlayPause = vi.fn();
    seekToTrack = vi.fn();

    TestBed.configureTestingModule({
      imports: [AppTrackListComponent],
      providers: [
        {
          provide: MusicService,
          useValue: {
            playlist: playlist$,
            currentlyPlaying: currentlyPlaying$,
            isPlaying: isPlaying$,
            togglePlayPause,
            seekToTrack,
          },
        },
      ],
    });

    component = TestBed.createComponent(AppTrackListComponent).componentInstance;
  });

  it('toggles playback when selecting the currently playing track', () => {
    currentlyPlaying$.next(createTrackFixture(100));

    component.playTrack(100);

    expect(togglePlayPause).toHaveBeenCalledTimes(1);
    expect(seekToTrack).not.toHaveBeenCalled();
  });

  it('seeks when selecting a different track', () => {
    currentlyPlaying$.next(createTrackFixture(100));

    component.playTrack(99);

    expect(seekToTrack).toHaveBeenCalledWith(99);
    expect(togglePlayPause).not.toHaveBeenCalled();
  });

  it('reports playback status based on active track id and play state', () => {
    currentlyPlaying$.next(createTrackFixture(100));
    isPlaying$.next(true);
    expect(component.isTrackPlaying(100)).toBe(true);

    isPlaying$.next(false);
    expect(component.isTrackPlaying(100)).toBe(false);
    expect(component.isTrackPlaying(99)).toBe(false);
  });

  it('builds encoded streaming search URLs from track metadata', () => {
    const track = createTrackFixture(100, {
      title: 'Song Name',
      artist: 'Artist Name',
    });

    expect(component.getSpotifyUrl(track)).toBe(
      'https://open.spotify.com/search/Song%20Name%20Artist%20Name',
    );
    expect(component.getAppleMusicUrl(track)).toBe(
      'https://music.apple.com/us/search?term=Song%20Name%20Artist%20Name',
    );
  });
});
