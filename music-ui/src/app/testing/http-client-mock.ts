import { Observable, Subject } from 'rxjs';
import { vi } from 'vitest';

export class HttpClientMock<T> {
  readonly get = vi.fn((url: string): Observable<T> => {
    const request = new Subject<T>();
    this.requests.set(url, request);
    return request.asObservable();
  });

  private requests = new Map<string, Subject<T>>();

  expectRequest(url: string): Subject<T> {
    const request = this.requests.get(url);
    if (!request) {
      throw new Error(`No request recorded for ${url}`);
    }

    return request;
  }
}
