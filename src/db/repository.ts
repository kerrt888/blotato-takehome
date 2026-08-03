import type { Comment, Platform } from '../domain/types.js';

/** A published post on one platform, joined with the credentials to act on it. */
export interface PostTarget {
  id: string;
  postId: string;
  platform: Platform;
  platformPostId: string;
  status: 'pending' | 'published' | 'failed';
  socialAccountId: string;
  platformAccountId: string;
  accessToken: string;
}

export interface StoredComment extends Comment {
  id: string;
  postTargetId: string;
}

export interface StoredReply {
  id: string;
  commentId: string;
  idempotencyKey: string;
  text: string;
  status: 'pending' | 'sent' | 'failed';
  platformCommentId: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface CreateReplyInput {
  commentId: string;
  socialAccountId: string;
  idempotencyKey: string;
  text: string;
}

export interface Repository {
  getPostTarget(postTargetId: string): Promise<PostTarget | null>;
  listPostTargets(postId: string): Promise<PostTarget[]>;

  upsertComments(postTargetId: string, comments: Comment[]): Promise<StoredComment[]>;
  getComment(commentId: string): Promise<StoredComment | null>;
  getCommentByPlatformId(
    platform: Platform,
    platformCommentId: string,
  ): Promise<StoredComment | null>;

  listReplies(commentId: string): Promise<StoredReply[]>;
  getReplyByIdempotencyKey(key: string): Promise<StoredReply | null>;
  createReply(input: CreateReplyInput): Promise<StoredReply>;
  markReplySent(replyId: string, platformCommentId: string): Promise<StoredReply>;
  markReplyFailed(replyId: string, error: string): Promise<StoredReply>;
}
