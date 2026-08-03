/** Adapters take one of these instead of calling fetch, so tests run offline. */
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface HttpRequest {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface HttpClient {
  send(request: HttpRequest): Promise<HttpResponse>;
}

export function createFetchHttpClient(timeoutMs = 10_000): HttpClient {
  return {
    async send(request) {
      const response = await fetch(request.url, {
        method: request.method,
        headers: { 'content-type': 'application/json', ...request.headers },
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const text = await response.text();
      let body: unknown = text;
      try {
        body = text === '' ? null : JSON.parse(text);
      } catch {
        // not JSON; mapPlatformError stringifies whatever it gets
      }

      return {
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body,
      };
    },
  };
}
