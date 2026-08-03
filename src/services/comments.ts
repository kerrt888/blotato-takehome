import type { PostTarget, Repository, StoredComment, StoredReply } from '../db/repository.js';
import type { Page, Platform } from '../domain/types.js';
import { decodeCursor, encodeCursor } from '../lib/cursor.js';
import { ApiError } from '../lib/errors.js';
import type { PlatformAdapter } from '../platforms/adapter.js';
import type { PlatformRegistry } from '../platforms/registry.js';

export interface ListOptions {
  cursor: string | null;
  limit: number;
}

export interface ReplyResult {
  reply: StoredReply;
  comment: StoredComment | null;
  deduplicated: boolean;
}

export class CommentService {
  constructor(
    private readonly repo: Repository,
    private readonly registry: PlatformRegistry,
  ) {}

  /**
   * Read-through: hit the platform, refresh our rows from the answer. We don't
   * serve from local state alone because comments get edited and deleted
   * without telling us, and showing a deleted comment is worse than being slow.
   */
  async listComments(postTargetId: string, options: ListOptions): Promise<Page<StoredComment>> {
    const target = await this.requirePublishedTarget(postTargetId);
    const adapter = this.registry.get(target.platform);

    const page = await adapter.listComments(this.contextFor(target), {
      platformPostId: target.platformPostId,
      nativeCursor: decodeCursor(target.platform, options.cursor),
      limit: options.limit,
    });

    const stored = await this.repo.upsertComments(target.id, page.items);

    return { items: stored, nextCursor: encodeCursor(target.platform, page.nextNativeCursor) };
  }

  async listCommentsForPost(
    postId: string,
    platform: Platform,
    options: ListOptions,
  ): Promise<Page<StoredComment>> {
    const targets = await this.repo.listPostTargets(postId);
    const target = targets.find((candidate) => candidate.platform === platform);
    if (!target) {
      throw new ApiError('NOT_FOUND', `Post ${postId} was not published to ${platform}`);
    }
    return this.listComments(target.id, options);
  }

  async listReplies(commentId: string): Promise<StoredReply[]> {
    await this.requireComment(commentId);
    return this.repo.listReplies(commentId);
  }

  /**
   * Idempotency check runs first, before validation and before any network
   * call, so a client retrying a request it never got a response to gets the
   * original outcome instead of posting twice. A failed reply is allowed
   * through again: the key stops duplicate sends, not retries.
   */
  async replyToComment(
    commentId: string,
    input: { text: string; idempotencyKey: string },
  ): Promise<ReplyResult> {
    const existing = await this.repo.getReplyByIdempotencyKey(input.idempotencyKey);
    if (existing && existing.status !== 'failed') {
      const original = await this.requireComment(existing.commentId);
      const comment = existing.platformCommentId
        ? await this.repo.getCommentByPlatformId(original.platform, existing.platformCommentId)
        : null;
      return { reply: existing, comment, deduplicated: true };
    }

    const parent = await this.requireComment(commentId);
    const target = await this.requirePublishedTarget(parent.postTargetId);
    const adapter = this.registry.get(target.platform);

    await this.assertReplyAllowed(adapter, parent, input.text);

    const reply =
      existing ??
      (await this.repo.createReply({
        commentId,
        socialAccountId: target.socialAccountId,
        idempotencyKey: input.idempotencyKey,
        text: input.text,
      }));

    try {
      const created = await adapter.replyToComment(this.contextFor(target), {
        platformPostId: target.platformPostId,
        parentPlatformCommentId: parent.platformCommentId,
        text: input.text,
      });

      const [stored] = await this.repo.upsertComments(target.id, [created]);
      const sent = await this.repo.markReplySent(reply.id, created.platformCommentId);

      return { reply: sent, comment: stored ?? null, deduplicated: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.repo.markReplyFailed(reply.id, message);
      throw error;
    }
  }

  capabilities() {
    return this.registry.all().map((adapter) => ({
      platform: adapter.platform,
      capabilities: adapter.capabilities,
    }));
  }

  /** Runs before the network call, so an illegal reply costs nothing. */
  private async assertReplyAllowed(
    adapter: PlatformAdapter,
    parent: StoredComment,
    text: string,
  ): Promise<void> {
    if (text.length > adapter.capabilities.maxReplyLength) {
      throw new ApiError(
        'INVALID_REQUEST',
        `${adapter.platform} allows at most ${adapter.capabilities.maxReplyLength} characters; got ${text.length}`,
        { platform: adapter.platform },
      );
    }

    const depth = await this.resolveDepth(parent, adapter.capabilities.maxReplyDepth);
    if (depth + 1 > adapter.capabilities.maxReplyDepth) {
      throw new ApiError(
        'UNSUPPORTED_OPERATION',
        `${adapter.platform} supports ${adapter.capabilities.maxReplyDepth} level(s) of replies; this comment is already at depth ${depth}`,
        { platform: adapter.platform },
      );
    }
  }

  /** Walks the cached parent chain, capped by the platform's own limit. */
  private async resolveDepth(comment: StoredComment, ceiling: number): Promise<number> {
    let depth = 0;
    let current = comment;

    while (current.parentPlatformCommentId !== null && depth <= ceiling) {
      const parent = await this.repo.getCommentByPlatformId(
        current.platform,
        current.parentPlatformCommentId,
      );
      if (!parent) return depth + 1; // parent not synced; trust the pointer
      current = parent;
      depth += 1;
    }

    return depth;
  }

  private contextFor(target: PostTarget) {
    return {
      socialAccountId: target.socialAccountId,
      platformAccountId: target.platformAccountId,
      accessToken: target.accessToken,
    };
  }

  private async requireComment(commentId: string): Promise<StoredComment> {
    const comment = await this.repo.getComment(commentId);
    if (!comment) throw new ApiError('NOT_FOUND', `No comment ${commentId}`);
    return comment;
  }

  private async requirePublishedTarget(postTargetId: string): Promise<PostTarget> {
    const target = await this.repo.getPostTarget(postTargetId);
    if (!target) throw new ApiError('NOT_FOUND', `No post target ${postTargetId}`);
    if (target.status !== 'published' || !target.platformPostId) {
      throw new ApiError('UNSUPPORTED_OPERATION', 'Post has not been published yet');
    }
    return target;
  }
}
