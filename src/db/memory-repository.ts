import { randomUUID } from 'node:crypto';
import type {
  CreateReplyInput,
  PostTarget,
  Repository,
  StoredComment,
  StoredReply,
} from './repository.js';
import type { Comment, Platform } from '../domain/types.js';
import { ApiError } from '../lib/errors.js';

/**
 * Same contract as PostgresRepository, so dev and tests need no database.
 * Linear scans throughout; it only ever holds a handful of rows.
 */
export class MemoryRepository implements Repository {
  private readonly postTargets = new Map<string, PostTarget>();
  private readonly comments = new Map<string, StoredComment>();
  private readonly replies = new Map<string, StoredReply>();

  seedPostTarget(target: Omit<PostTarget, 'id'> & { id?: string }): PostTarget {
    const stored: PostTarget = { id: target.id ?? randomUUID(), ...target };
    this.postTargets.set(stored.id, stored);
    return stored;
  }

  async getPostTarget(postTargetId: string): Promise<PostTarget | null> {
    return this.postTargets.get(postTargetId) ?? null;
  }

  async listPostTargets(postId: string): Promise<PostTarget[]> {
    return [...this.postTargets.values()].filter((target) => target.postId === postId);
  }

  async upsertComments(postTargetId: string, incoming: Comment[]): Promise<StoredComment[]> {
    return incoming.map((comment) => {
      const existing = this.findByPlatformId(comment.platform, comment.platformCommentId);
      const stored: StoredComment = { ...comment, id: existing?.id ?? randomUUID(), postTargetId };
      this.comments.set(stored.id, stored);
      return stored;
    });
  }

  async getComment(commentId: string): Promise<StoredComment | null> {
    return this.comments.get(commentId) ?? null;
  }

  async getCommentByPlatformId(
    platform: Platform,
    platformCommentId: string,
  ): Promise<StoredComment | null> {
    return this.findByPlatformId(platform, platformCommentId);
  }

  async listReplies(commentId: string): Promise<StoredReply[]> {
    return [...this.replies.values()].filter((reply) => reply.commentId === commentId);
  }

  async getReplyByIdempotencyKey(key: string): Promise<StoredReply | null> {
    return [...this.replies.values()].find((reply) => reply.idempotencyKey === key) ?? null;
  }

  async createReply(input: CreateReplyInput): Promise<StoredReply> {
    const reply: StoredReply = {
      id: randomUUID(),
      commentId: input.commentId,
      idempotencyKey: input.idempotencyKey,
      text: input.text,
      status: 'pending',
      platformCommentId: null,
      lastError: null,
      createdAt: new Date().toISOString(),
    };
    this.replies.set(reply.id, reply);
    return reply;
  }

  async markReplySent(replyId: string, platformCommentId: string): Promise<StoredReply> {
    return this.update(replyId, { status: 'sent', platformCommentId, lastError: null });
  }

  async markReplyFailed(replyId: string, error: string): Promise<StoredReply> {
    return this.update(replyId, { status: 'failed', lastError: error });
  }

  private update(replyId: string, patch: Partial<StoredReply>): StoredReply {
    const existing = this.replies.get(replyId);
    if (!existing) throw new ApiError('NOT_FOUND', `No reply ${replyId}`);
    const updated = { ...existing, ...patch };
    this.replies.set(replyId, updated);
    return updated;
  }

  private findByPlatformId(platform: Platform, platformCommentId: string): StoredComment | null {
    for (const comment of this.comments.values()) {
      if (comment.platform === platform && comment.platformCommentId === platformCommentId) {
        return comment;
      }
    }
    return null;
  }
}
