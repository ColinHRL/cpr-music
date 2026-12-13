import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioPlayerComponent } from './audio-player.component';
import { MusicService } from '../../services';
import { Track } from '../../shared/models';
import { createTrackFixture } from '../../testing/track-factory';

describe('AudioPlayerComponent', () => {
  let setAudioElement: ReturnType<typeof vi.fn>;
  let togglePlayPause: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setAudioElement = vi.fn();
    togglePlayPause = vi.fn();

    TestBed.configureTestingModule({
      imports: [AudioPlayerComponent],
      providers: [
        {
          provide: MusicService,
          useValue: {
            isPlaying: new BehaviorSubject<boolean>(false),
            audioError: new BehaviorSubject<string | null>(null),
            currentlyPlaying: new BehaviorSubject<Track | null>(createTrackFixture(100)),
            setAudioElement,
            togglePlayPause,
          },
        },
      ],
    });
  });

  it('binds the audio element to the music service after view init', () => {
    const fixture = TestBed.createComponent(AudioPlayerComponent);
    fixture.detectChanges();

    expect(setAudioElement).toHaveBeenCalledTimes(1);
    expect(setAudioElement.mock.calls[0][0]).toBeInstanceOf(HTMLAudioElement);
  });

  it('defaults the volume slider to 50 percent', () => {
    const fixture = TestBed.createComponent(AudioPlayerComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const audio = fixture.nativeElement.querySelector('audio') as HTMLAudioElement;

    expect(component.volume()).toBe(0.5);
    expect(audio.volume).toBeCloseTo(0.25, 5);
  });

  it('delegates play/pause toggles to the music service', () => {
    const fixture = TestBed.createComponent(AudioPlayerComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.togglePlayPause();

    expect(togglePlayPause).toHaveBeenCalledTimes(1);
  });

  it('toggles mute and updates the underlying audio element', () => {
    const fixture = TestBed.createComponent(AudioPlayerComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const audio = fixture.nativeElement.querySelector('audio') as HTMLAudioElement;

    expect(component.muted()).toBe(false);
    expect(audio.muted).toBe(false);

    component.toggleMute();
    expect(component.muted()).toBe(true);
    expect(audio.muted).toBe(true);

    component.toggleMute();
    expect(component.muted()).toBe(false);
    expect(audio.muted).toBe(false);
  });

  it('applies quadratic scaling to slider volume changes', () => {
    const fixture = TestBed.createComponent(AudioPlayerComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const audio = fixture.nativeElement.querySelector('audio') as HTMLAudioElement;
    const slider = document.createElement('input');
    slider.value = '0.5';
    const event = new Event('input');
    Object.defineProperty(event, 'target', { value: slider });

    component.onVolumeChange(event);

    expect(component.volume()).toBe(0.5);
    expect(audio.volume).toBeCloseTo(0.25, 5);
  });
});
