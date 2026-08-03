import type postgres from 'postgres';
import type {
  CreateReplyInput,
  PostTarget,
  Repository,
  StoredComment,
  StoredReply,
} from './repository.js';
import type { Comment, Platform } from '../domain/types.js';
import { ApiError } from '../lib/errors.js';

type Row = Record<string, unknown>;

export class PostgresRepository implements Repository {
  constructor(private readonly sql: postgres.Sql) {}

  async getPostTarget(postTargetId: string): Promise<PostTarget | null> {
    const rows = await this.sql`
      select t.id, t.post_id, t.platform, t.platform_post_id, t.status,
             a.id as social_account_id, a.platform_account_id, a.access_token_enc
        from post_targets t
        join social_accounts a on a.id = t.social_account_id
       where t.id = ${postTargetId}
    `;
    const row = rows[0];
    return row ? this.toPostTarget(row) : null;
  }

  async listPostTargets(postId: string): Promise<PostTarget[]> {
    const rows = await this.sql`
      select t.id, t.post_id, t.platform, t.platform_post_id, t.status,
             a.id as social_account_id, a.platform_account_id, a.access_token_enc
        from post_targets t
        join social_accounts a on a.id = t.social_account_id
       where t.post_id = ${postId}
       order by t.platform
    `;
    return rows.map((row) => this.toPostTarget(row));
  }

  async upsertComments(postTargetId: string, incoming: Comment[]): Promise<StoredComment[]> {
    if (incoming.length === 0) return [];

    const values = incoming.map((comment) => ({
      post_target_id: postTargetId,
      platform: comment.platform,
      platform_comment_id: comment.platformCommentId,
      parent_platform_comment_id: comment.parentPlatformCommentId,
      author_platform_user_id: comment.author.platformUserId,
      author_display_name: comment.author.displayName,
      author_handle: comment.author.handle,
      author_avatar_url: comment.author.avatarUrl,
      text: comment.text,
      like_count: comment.likeCount,
      reply_count: comment.replyCount,
      published_at: comment.publishedAt,
      raw: this.sql.json(comment.raw as never),
    }));

    // text and counts change; identity columns don't
    const rows = await this.sql`
      insert into comments ${this.sql(values)}
      on conflict (platform, platform_comment_id) do update
        set text        = excluded.text,
            like_count  = excluded.like_count,
            reply_count = excluded.reply_count,
            raw         = excluded.raw,
            fetched_at  = now()
      returning *
    `;

    return rows.map((row) => this.toComment(row));
  }

  async getComment(commentId: string): Promise<StoredComment | null> {
    const rows = await this.sql`select * from comments where id = ${commentId}`;
    const row = rows[0];
    return row ? this.toComment(row) : null;
  }

  async getCommentByPlatformId(
    platform: Platform,
    platformCommentId: string,
  ): Promise<StoredComment | null> {
    const rows = await this.sql`
      select * from comments
       where platform = ${platform} and platform_comment_id = ${platformCommentId}
    `;
    const row = rows[0];
    return row ? this.toComment(row) : null;
  }

  async listReplies(commentId: string): Promise<StoredReply[]> {
    const rows = await this.sql`
      select * from comment_replies where comment_id = ${commentId} order by created_at
    `;
    return rows.map((row) => this.toReply(row));
  }

  async getReplyByIdempotencyKey(key: string): Promise<StoredReply | null> {
    const rows = await this.sql`select * from comment_replies where idempotency_key = ${key}`;
    const row = rows[0];
    return row ? this.toReply(row) : null;
  }

  async createReply(input: CreateReplyInput): Promise<StoredReply> {
    // do nothing + re-read: with two concurrent retries of the same key, one
    // insert wins and the other reads the winner's row
    const rows = await this.sql`
      insert into comment_replies (comment_id, social_account_id, idempotency_key, text, attempts)
      values (${input.commentId}, ${input.socialAccountId}, ${input.idempotencyKey}, ${input.text}, 1)
      on conflict (idempotency_key) do nothing
      returning *
    `;

    const row = rows[0];
    if (row) return this.toReply(row);

    const existing = await this.getReplyByIdempotencyKey(input.idempotencyKey);
    if (!existing) throw new ApiError('INTERNAL', 'Reply insert conflicted but row is missing');
    return existing;
  }

  async markReplySent(replyId: string, platformCommentId: string): Promise<StoredReply> {
    const rows = await this.sql`
      update comment_replies
         set status = 'sent', platform_comment_id = ${platformCommentId},
             last_error = null, updated_at = now()
       where id = ${replyId}
      returning *
    `;
    return this.requireReply(rows[0], replyId);
  }

  async markReplyFailed(replyId: string, error: string): Promise<StoredReply> {
    const rows = await this.sql`
      update comment_replies
         set status = 'failed', last_error = ${error}, updated_at = now()
       where id = ${replyId}
      returning *
    `;
    return this.requireReply(rows[0], replyId);
  }

  private requireReply(row: Row | undefined, replyId: string): StoredReply {
    if (!row) throw new ApiError('NOT_FOUND', `No reply ${replyId}`);
    return this.toReply(row);
  }

  private toPostTarget(row: Row): PostTarget {
    return {
      id: row['id'] as string,
      postId: row['post_id'] as string,
      platform: row['platform'] as Platform,
      platformPostId: row['platform_post_id'] as string,
      status: row['status'] as PostTarget['status'],
      socialAccountId: row['social_account_id'] as string,
      platformAccountId: row['platform_account_id'] as string,
      accessToken: row['access_token_enc'] as string, // TODO: decrypt here
    };
  }

  private toComment(row: Row): StoredComment {
    return {
      id: row['id'] as string,
      postTargetId: row['post_target_id'] as string,
      platform: row['platform'] as Platform,
      platformCommentId: row['platform_comment_id'] as string,
      platformPostId: (row['platform_post_id'] as string) ?? '',
      parentPlatformCommentId: (row['parent_platform_comment_id'] as string | null) ?? null,
      author: {
        platformUserId: row['author_platform_user_id'] as string,
        displayName: (row['author_display_name'] as string | null) ?? null,
        handle: (row['author_handle'] as string | null) ?? null,
        avatarUrl: (row['author_avatar_url'] as string | null) ?? null,
      },
      text: row['text'] as string,
      likeCount: (row['like_count'] as number | null) ?? null,
      replyCount: (row['reply_count'] as number | null) ?? null,
      publishedAt: new Date(row['published_at'] as string).toISOString(),
      raw: row['raw'],
    };
  }

  private toReply(row: Row): StoredReply {
    return {
      id: row['id'] as string,
      commentId: row['comment_id'] as string,
      idempotencyKey: row['idempotency_key'] as string,
      text: row['text'] as string,
      status: row['status'] as StoredReply['status'],
      platformCommentId: (row['platform_comment_id'] as string | null) ?? null,
      lastError: (row['last_error'] as string | null) ?? null,
      createdAt: new Date(row['created_at'] as string).toISOString(),
    };
  }
}
