import Fastify, { type FastifyInstance } from 'fastify';
import type { Repository } from './db/repository.js';
import { ApiError } from './lib/errors.js';
import type { PlatformRegistry } from './platforms/registry.js';
import { registerCommentRoutes } from './routes/comments.js';
import { CommentService } from './services/comments.js';

export interface AppDeps {
  repo: Repository;
  registry: PlatformRegistry;
  logger?: boolean;
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });
  const service = new CommentService(deps.repo, deps.registry);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      if (error.retryAfterSeconds !== undefined) {
        reply.header('retry-after', String(error.retryAfterSeconds));
      }
      return reply.code(error.statusCode).send(error.toJSON());
    }

    // anything not an ApiError is a bug; don't leak it
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
  });

  app.get('/health', async () => ({ status: 'ok' }));

  registerCommentRoutes(app, service);

  return app;
}
