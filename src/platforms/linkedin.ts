import type {
  AdapterPage,
  ListCommentsRequest,
  PlatformAdapter,
  PlatformCapabilities,
  PlatformContext,
  ReplyRequest,
} from './adapter.js';
import type { Comment } from '../domain/types.js';
import { ApiError } from '../lib/errors.js';

/**
 * Not implemented, but the capabilities are real: LinkedIn's socialActions API
 * allows exactly one level of replies and pages on start/count offsets. That's
 * enough for the capability checks and /v1/platforms to be correct today.
 *
 * TODO: transport. Needs the org-level token flow, which is its own mess.
 */
export class LinkedInAdapter implements PlatformAdapter {
  readonly platform = 'linkedin' as const;

  readonly capabilities: PlatformCapabilities = {
    maxReplyDepth: 1,
    maxReplyLength: 1250,
    supportsDeleteComment: true,
  };

  async listComments(_ctx: PlatformContext, _req: ListCommentsRequest): Promise<AdapterPage> {
    throw new ApiError('NOT_IMPLEMENTED', 'LinkedIn adapter not implemented', {
      platform: this.platform,
    });
  }

  async replyToComment(_ctx: PlatformContext, _req: ReplyRequest): Promise<Comment> {
    throw new ApiError('NOT_IMPLEMENTED', 'LinkedIn adapter not implemented', {
      platform: this.platform,
    });
  }
}
