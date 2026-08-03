import type { Comment, Platform } from '../domain/types.js';

/**
 * The parts of a platform's behaviour that callers have to care about.
 * Payload differences get normalised away in the adapter; these don't, so
 * they're data the service can check against before making a request.
 */
export interface PlatformCapabilities {
  /** 1 = only top-level comments can be replied to */
  maxReplyDepth: number;
  maxReplyLength: number;
  supportsDeleteComment: boolean;
}

export interface PlatformContext {
  socialAccountId: string;
  platformAccountId: string;
  accessToken: string;
}

export interface ListCommentsRequest {
  platformPostId: string;
  /** provider's own cursor; the opaque wrapper is stripped before this point */
  nativeCursor: string | null;
  limit: number;
}

export interface ReplyRequest {
  platformPostId: string;
  parentPlatformCommentId: string;
  text: string;
}

export interface AdapterPage {
  items: Comment[];
  nextNativeCursor: string | null;
}

/** New platform = one file implementing this + one line in the registry. */
export interface PlatformAdapter {
  readonly platform: Platform;
  readonly capabilities: PlatformCapabilities;
  listComments(ctx: PlatformContext, req: ListCommentsRequest): Promise<AdapterPage>;
  replyToComment(ctx: PlatformContext, req: ReplyRequest): Promise<Comment>;
}
