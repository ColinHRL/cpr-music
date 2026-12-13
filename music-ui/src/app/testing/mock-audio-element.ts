import { vi } from 'vitest';

export class MockAudioElement extends EventTarget {
  src = '';
  currentTime = 0;
  paused = true;
  error: { code: number } | null = null;
  readonly load = vi.fn();
  readonly play = vi.fn(async () => {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
  });
  readonly pause = vi.fn(() => {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  });

  removeAttribute(name: string): void {
    if (name === 'src') {
      this.src = '';
    }
  }
}

export function asHtmlAudioElement(mock: MockAudioElement): HTMLAudioElement {
  return mock as unknown as HTMLAudioElement;
}

export function createMockAudioElementRef(): {
  mock: MockAudioElement;
  element: HTMLAudioElement;
} {
  const mock = new MockAudioElement();
  return { mock, element: asHtmlAudioElement(mock) };
}
