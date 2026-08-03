import postgres from 'postgres';
import { buildApp } from './app.js';
import { MemoryRepository } from './db/memory-repository.js';
import { PostgresRepository } from './db/postgres-repository.js';
import type { Repository } from './db/repository.js';
import { createFakeXHttpClient } from './lib/fake-http.js';
import { createFetchHttpClient, type HttpClient } from './lib/http.js';
import { createDefaultRegistry } from './platforms/registry.js';

const PORT = Number(process.env['PORT'] ?? 3000);
const DATABASE_URL = process.env['DATABASE_URL'];
const USE_FAKE_PLATFORM = process.env['USE_FAKE_PLATFORM'] !== 'false';

// No DATABASE_URL: boot in memory with one seeded published post so the API
// can be exercised without any setup.
function createRepository(): { repo: Repository; demoTargetId?: string } {
  if (DATABASE_URL) {
    return { repo: new PostgresRepository(postgres(DATABASE_URL)) };
  }

  const repo = new MemoryRepository();
  const target = repo.seedPostTarget({
    postId: '11111111-1111-1111-1111-111111111111',
    platform: 'twitter',
    platformPostId: '5000',
    status: 'published',
    socialAccountId: '22222222-2222-2222-2222-222222222222',
    platformAccountId: 'u_blotato',
    accessToken: 'demo-token',
  });

  return { repo, demoTargetId: target.id };
}

async function main(): Promise<void> {
  const { repo, demoTargetId } = createRepository();
  const http: HttpClient = USE_FAKE_PLATFORM ? createFakeXHttpClient() : createFetchHttpClient();

  const app = buildApp({ repo, registry: createDefaultRegistry(http), logger: true });
  await app.listen({ port: PORT, host: '0.0.0.0' });

  if (demoTargetId) {
    app.log.info(`demo: curl localhost:${PORT}/v1/post-targets/${demoTargetId}/comments`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
