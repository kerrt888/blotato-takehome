import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { createFakeXHttpClient } from '../src/lib/fake-http.js';
import type { HttpClient, HttpRequest } from '../src/lib/http.js';
import { createDefaultRegistry } from '../src/platforms/registry.js';

/** Records what went out, so tests can assert nothing reached the platform. */
function recordingHttpClient(): HttpClient & { sent: HttpRequest[] } {
  const inner = createFakeXHttpClient();
  const sent: HttpRequest[] = [];
  return {
    sent,
    async send(request) {
      sent.push(request);
      return inner.send(request);
    },
  };
}

function setup() {
  const repo = new MemoryRepository();
  const http = recordingHttpClient();

  const twitterTarget = repo.seedPostTarget({
    postId: 'post-1',
    platform: 'twitter',
    platformPostId: '5000',
    status: 'published',
    socialAccountId: 'acct-x',
    platformAccountId: 'u_blotato',
    accessToken: 'token',
  });

  const draftTarget = repo.seedPostTarget({
    postId: 'post-2',
    platform: 'twitter',
    platformPostId: '',
    status: 'pending',
    socialAccountId: 'acct-x',
    platformAccountId: 'u_blotato',
    accessToken: 'token',
  });

  const app = buildApp({ repo, registry: createDefaultRegistry(http) });
  return { app, repo, http, twitterTarget, draftTarget };
}

async function firstComment(app: ReturnType<typeof setup>['app'], targetId: string) {
  const response = await app.inject({
    method: 'GET',
    url: `/v1/post-targets/${targetId}/comments`,
  });
  const [comment] = (response.json() as { data: { id: string }[] }).data;
  assert.ok(comment);
  return comment;
}

test('lists comments and pages with a cursor', async () => {
  const { app, twitterTarget } = setup();

  const first = await app.inject({
    method: 'GET',
    url: `/v1/post-targets/${twitterTarget.id}/comments`,
  });
  assert.equal(first.statusCode, 200);

  const firstBody = first.json() as { data: unknown[]; nextCursor: string };
  assert.equal(firstBody.data.length, 2);

  const second = await app.inject({
    method: 'GET',
    url: `/v1/post-targets/${twitterTarget.id}/comments?cursor=${encodeURIComponent(firstBody.nextCursor)}`,
  });

  const secondBody = second.json() as { data: unknown[]; nextCursor: string | null };
  assert.equal(secondBody.data.length, 1);
  assert.equal(secondBody.nextCursor, null);
});

test('does not serve the raw platform payload', async () => {
  const { app, twitterTarget } = setup();

  const response = await app.inject({
    method: 'GET',
    url: `/v1/post-targets/${twitterTarget.id}/comments`,
  });

  for (const comment of (response.json() as { data: Record<string, unknown>[] }).data) {
    assert.equal(comment['raw'], undefined);
  }
});

test('same idempotency key sends one reply', async () => {
  const { app, twitterTarget, http } = setup();
  const comment = await firstComment(app, twitterTarget.id);

  const payload = { text: 'Thanks! Threads are on the roadmap.', idempotencyKey: 'key-abc-123' };
  const url = `/v1/comments/${comment.id}/replies`;

  const first = await app.inject({ method: 'POST', url, payload });
  const second = await app.inject({ method: 'POST', url, payload });

  assert.equal(first.statusCode, 201);
  assert.equal(second.statusCode, 200);

  const firstReply = (first.json() as { data: { reply: { id: string; status: string } } }).data.reply;
  const secondReply = (second.json() as { data: { reply: { id: string } } }).data.reply;

  assert.equal(firstReply.status, 'sent');
  assert.equal(secondReply.id, firstReply.id);
  assert.equal(http.sent.filter((r) => r.method === 'POST').length, 1);
});

test('rejects an over-length reply without calling out', async () => {
  const { app, twitterTarget, http } = setup();
  const comment = await firstComment(app, twitterTarget.id);
  const before = http.sent.length;

  const response = await app.inject({
    method: 'POST',
    url: `/v1/comments/${comment.id}/replies`,
    payload: { text: 'x'.repeat(281), idempotencyKey: 'key-too-long-1' },
  });

  assert.equal(response.statusCode, 400);
  assert.equal(http.sent.length, before);
});

test('rejects a reply deeper than the platform allows', async () => {
  const { app, repo, http } = setup();

  // LinkedIn allows one level, so replying to a reply must fail on
  // capabilities rather than on transport (which doesn't exist yet).
  const target = repo.seedPostTarget({
    postId: 'post-3',
    platform: 'linkedin',
    platformPostId: 'urn:li:share:999',
    status: 'published',
    socialAccountId: 'acct-li',
    platformAccountId: 'org_blotato',
    accessToken: 'token',
  });

  const author = { platformUserId: 'li_user', displayName: 'Ada', handle: null, avatarUrl: null };
  const base = {
    platform: 'linkedin' as const,
    platformPostId: 'urn:li:share:999',
    author,
    likeCount: 0,
    replyCount: 0,
    publishedAt: '2026-07-30T09:00:00.000Z',
    raw: {},
  };

  const [, nested] = await repo.upsertComments(target.id, [
    { ...base, platformCommentId: 'li_1', parentPlatformCommentId: null, text: 'Top level' },
    { ...base, platformCommentId: 'li_2', parentPlatformCommentId: 'li_1', text: 'A reply' },
  ]);
  assert.ok(nested);

  const before = http.sent.length;

  const response = await app.inject({
    method: 'POST',
    url: `/v1/comments/${nested.id}/replies`,
    payload: { text: 'Reply to a reply', idempotencyKey: 'key-depth-1' },
  });

  assert.equal(response.statusCode, 422);
  assert.equal((response.json() as { error: { code: string } }).error.code, 'UNSUPPORTED_OPERATION');
  assert.equal(http.sent.length, before);
});

test('unpublished post has no comments', async () => {
  const { app, draftTarget } = setup();

  const response = await app.inject({
    method: 'GET',
    url: `/v1/post-targets/${draftTarget.id}/comments`,
  });

  assert.equal(response.statusCode, 422);
});

test('unknown comment is a 404', async () => {
  const { app } = setup();

  const response = await app.inject({
    method: 'POST',
    url: '/v1/comments/does-not-exist/replies',
    payload: { text: 'hello there', idempotencyKey: 'key-missing-1' },
  });

  assert.equal(response.statusCode, 404);
});

test('exposes the capability matrix', async () => {
  const { app } = setup();

  const response = await app.inject({ method: 'GET', url: '/v1/platforms' });
  const body = response.json() as { data: { platform: string }[] };

  assert.deepEqual(body.data.map((entry) => entry.platform).sort(), ['linkedin', 'twitter']);
});
