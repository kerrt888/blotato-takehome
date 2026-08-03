import type { PlatformAdapter } from './adapter.js';
import { LinkedInAdapter } from './linkedin.js';
import { TwitterAdapter } from './twitter.js';
import type { Platform } from '../domain/types.js';
import { ApiError } from '../lib/errors.js';
import type { HttpClient } from '../lib/http.js';

export class PlatformRegistry {
  private readonly adapters = new Map<Platform, PlatformAdapter>();

  constructor(adapters: PlatformAdapter[]) {
    for (const adapter of adapters) this.adapters.set(adapter.platform, adapter);
  }

  get(platform: Platform): PlatformAdapter {
    const adapter = this.adapters.get(platform);
    if (!adapter) {
      throw new ApiError('UNSUPPORTED_OPERATION', `No adapter registered for ${platform}`);
    }
    return adapter;
  }

  all(): PlatformAdapter[] {
    return [...this.adapters.values()];
  }
}

export function createDefaultRegistry(http: HttpClient): PlatformRegistry {
  return new PlatformRegistry([new TwitterAdapter(http), new LinkedInAdapter()]);
}
