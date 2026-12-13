import { vi } from 'vitest';

export interface MockAudioElement {
  src: string;
  paused: boolean;
  error: { code: number } | null;
  readonly load: ReturnType<typeof vi.fn>;
  readonly play: ReturnType<typeof vi.fn>;
  readonly pause: ReturnType<typeof vi.fn>;
}

export function createMockAudioElementRef(): {
  mock: MockAudioElement;
  element: HTMLAudioElement;
} {
  const element = document.createElement('audio');
  let src = '';
  let paused = true;
  let error: { code: number } | null = null;

  Object.defineProperty(element, 'src', {
    configurable: true,
    get: () => src,
    set: (value: string) => {
      src = value;
    },
  });

  Object.defineProperty(element, 'paused', {
    configurable: true,
    get: () => paused,
  });

  Object.defineProperty(element, 'error', {
    configurable: true,
    get: () => error,
  });

  const originalRemoveAttribute = element.removeAttribute.bind(element);
  vi.spyOn(element, 'removeAttribute').mockImplementation((name: string) => {
    if (name === 'src') {
      src = '';
      return;
    }
    originalRemoveAttribute(name);
  });

  const load = vi.spyOn(element, 'load').mockImplementation(() => {});
  const play = vi.spyOn(element, 'play').mockImplementation(async () => {
    paused = false;
    element.dispatchEvent(new Event('play'));
  });
  const pause = vi.spyOn(element, 'pause').mockImplementation(() => {
    paused = true;
    element.dispatchEvent(new Event('pause'));
  });

  const mock: MockAudioElement = {
    get src() {
      return src;
    },
    set src(value: string) {
      src = value;
    },
    get paused() {
      return paused;
    },
    set paused(value: boolean) {
      paused = value;
    },
    get error() {
      return error;
    },
    set error(value: { code: number } | null) {
      error = value;
    },
    load,
    play,
    pause,
  };

  return { mock, element };
}
