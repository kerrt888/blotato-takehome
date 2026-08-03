import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/lib/errors.js';
import { createFakeXHttpClient } from '../src/lib/fake-http.js';
import { createDefaultRegistry } from '../src/platforms/registry.js';
import type { PlatformContext } from '../src/platforms/adapter.js';

// Runs against every registered adapter, so a new platform can't be added
// without meeting the same contract.
const registry = createDefaultRegistry(createFakeXHttpClient());

const ctx: PlatformContext = {
  socialAccountId: 'acct-1',
  platformAccountId: 'u_blotato',
  accessToken: 'token',
};

for (const adapter of registry.all()) {
  test(`${adapter.platform}: capabilities are sane`, () => {
    assert.ok(adapter.capabilities.maxReplyDepth >= 1);
    assert.ok(adapter.capabilities.maxReplyLength > 0);
  });

  test(`${adapter.platform}: normalised comments, or an explicit 501`, async () => {
    let page;
    try {
      page = await adapter.listComments(ctx, {
        platformPostId: '5000',
        nativeCursor: null,
        limit: 25,
      });
    } catch (error) {
      // an unimplemented adapter has to say so; an empty page would look
      // identical to "this post has no comments"
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'NOT_IMPLEMENTED');
      return;
    }

    for (const comment of page.items) {
      assert.equal(comment.platform, adapter.platform);
      assert.equal(typeof comment.platformCommentId, 'string');
      assert.equal(typeof comment.author.platformUserId, 'string');
      assert.ok(!Number.isNaN(Date.parse(comment.publishedAt)));
    }
  });
}

test('twitter: a reply to the root post is top level', async () => {
  const page = await registry.get('twitter').listComments(ctx, {
    platformPostId: '5000',
    nativeCursor: null,
    limit: 25,
  });

  assert.equal(page.items.find((c) => c.platformCommentId === '1001')?.parentPlatformCommentId, null);
  assert.equal(page.items.find((c) => c.platformCommentId === '1002')?.parentPlatformCommentId, '1001');
});

test('registry rejects unknown platforms', () => {
  assert.throws(
    () => registry.get('instagram'),
    (error: unknown) => error instanceof ApiError && error.code === 'UNSUPPORTED_OPERATION',
  );
});
