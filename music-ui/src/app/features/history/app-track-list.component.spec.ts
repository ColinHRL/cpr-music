import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppTrackListComponent } from './app-track-list.component';
import { MusicService } from '../../services';
import { Track } from '../../shared/models';

function createTrack(scheduleId: number, overrides: Partial<Track> = {}): Track {
  return {
    album: '',
    artist: `Artist ${scheduleId}`,
    cat_num: '',
    composer: '',
    conductor: '',
    date: '2026-01-01',
    icon_path: '',
    image_url: '',
    in_key: '',
    info_url_line_2: '',
    info_url_line_3: '',
    label: '',
    label_num: '',
    line_1: '',
    line_2: '',
    line_3: '',
    link_path: '',
    opus: '',
    orchestra: '',
    runtime: '00:03:00',
    schedule_id: scheduleId,
    soloist1: '',
    soloist2: '',
    soloist3: '',
    soloist4: '',
    soloist5: '',
    soloist6: '',
    time: '12:00:00',
    title: `Track ${scheduleId}`,
    ...overrides,
  };
}

describe('AppTrackListComponent', () => {
  let playlist$: BehaviorSubject<Track[]>;
  let currentlyPlaying$: BehaviorSubject<Track | null>;
  let isPlaying$: BehaviorSubject<boolean>;
  let togglePlayPause: ReturnType<typeof vi.fn>;
  let seekToTrack: ReturnType<typeof vi.fn>;
  let component: AppTrackListComponent;

  beforeEach(() => {
    playlist$ = new BehaviorSubject<Track[]>([createTrack(100), createTrack(99)]);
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
    currentlyPlaying$.next(createTrack(100));

    component.playTrack(100);

    expect(togglePlayPause).toHaveBeenCalledTimes(1);
    expect(seekToTrack).not.toHaveBeenCalled();
  });

  it('seeks when selecting a different track', () => {
    currentlyPlaying$.next(createTrack(100));

    component.playTrack(99);

    expect(seekToTrack).toHaveBeenCalledWith(99);
    expect(togglePlayPause).not.toHaveBeenCalled();
  });

  it('reports playback status based on active track id and play state', () => {
    currentlyPlaying$.next(createTrack(100));
    isPlaying$.next(true);
    expect(component.isTrackPlaying(100)).toBe(true);

    isPlaying$.next(false);
    expect(component.isTrackPlaying(100)).toBe(false);
    expect(component.isTrackPlaying(99)).toBe(false);
  });

  it('builds encoded streaming search URLs from track metadata', () => {
    const track = createTrack(100, {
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
