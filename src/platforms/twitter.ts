import type {
  AdapterPage,
  ListCommentsRequest,
  PlatformAdapter,
  PlatformCapabilities,
  PlatformContext,
  ReplyRequest,
} from './adapter.js';
import type { Author, Comment } from '../domain/types.js';
import { ApiError, mapPlatformError } from '../lib/errors.js';
import type { HttpClient } from '../lib/http.js';

const API = 'https://api.x.com/2';
const TWEET_FIELDS = 'created_at,public_metrics,referenced_tweets,author_id,conversation_id';
const USER_FIELDS = 'name,username,profile_image_url';

interface RawTweet {
  id: string;
  text: string;
  author_id?: string;
  created_at?: string;
  conversation_id?: string;
  public_metrics?: { like_count?: number; reply_count?: number };
  referenced_tweets?: { type: string; id: string }[];
}

interface RawUser {
  id: string;
  name?: string;
  username?: string;
  profile_image_url?: string;
}

/**
 * X has no comment object. A reply is a tweet pointing at its parent via
 * referenced_tweets, and the thread shares a conversation_id, so "list the
 * comments" is a recent-search over that conversation.
 *
 * Caveat: recent search only covers ~7 days. Older threads need the paid
 * full-archive endpoint. Not handled here.
 */
export class TwitterAdapter implements PlatformAdapter {
  readonly platform = 'twitter' as const;

  readonly capabilities: PlatformCapabilities = {
    // replies chain indefinitely on X; 25 is a practical ceiling so clients
    // have a real number to validate against
    maxReplyDepth: 25,
    maxReplyLength: 280,
    supportsDeleteComment: true,
  };

  constructor(private readonly http: HttpClient) {}

  async listComments(ctx: PlatformContext, req: ListCommentsRequest): Promise<AdapterPage> {
    const url = new URL(`${API}/tweets/search/recent`);
    url.searchParams.set('query', `conversation_id:${req.platformPostId}`);
    url.searchParams.set('max_results', String(req.limit));
    url.searchParams.set('tweet.fields', TWEET_FIELDS);
    url.searchParams.set('expansions', 'author_id');
    url.searchParams.set('user.fields', USER_FIELDS);
    if (req.nativeCursor) url.searchParams.set('pagination_token', req.nativeCursor);

    const response = await this.http.send({
      method: 'GET',
      url: url.toString(),
      headers: { authorization: `Bearer ${ctx.accessToken}` },
    });

    if (response.status >= 400) {
      throw mapPlatformError(this.platform, response.status, response.body, response.headers);
    }

    const payload = response.body as {
      data?: RawTweet[];
      includes?: { users?: RawUser[] };
      meta?: { next_token?: string };
    };

    const usersById = new Map((payload.includes?.users ?? []).map((user) => [user.id, user]));

    return {
      items: (payload.data ?? []).map((tweet) =>
        this.toComment(tweet, req.platformPostId, usersById),
      ),
      nextNativeCursor: payload.meta?.next_token ?? null,
    };
  }

  async replyToComment(ctx: PlatformContext, req: ReplyRequest): Promise<Comment> {
    const response = await this.http.send({
      method: 'POST',
      url: `${API}/tweets`,
      headers: { authorization: `Bearer ${ctx.accessToken}` },
      body: { text: req.text, reply: { in_reply_to_tweet_id: req.parentPlatformCommentId } },
    });

    if (response.status >= 400) {
      throw mapPlatformError(this.platform, response.status, response.body, response.headers);
    }

    const created = (response.body as { data?: RawTweet }).data;
    if (!created?.id) {
      throw new ApiError('PLATFORM_ERROR', 'X accepted the reply but returned no tweet id', {
        platform: this.platform,
      });
    }

    // The create response is just id + text. Fill in the rest from what we
    // already know rather than spending another request; the next list call
    // overwrites this row anyway.
    return {
      platform: this.platform,
      platformCommentId: created.id,
      platformPostId: req.platformPostId,
      parentPlatformCommentId: req.parentPlatformCommentId,
      author: {
        platformUserId: ctx.platformAccountId,
        displayName: null,
        handle: null,
        avatarUrl: null,
      },
      text: created.text ?? req.text,
      likeCount: 0,
      replyCount: 0,
      publishedAt: new Date().toISOString(),
      raw: response.body,
    };
  }

  private toComment(
    tweet: RawTweet,
    platformPostId: string,
    usersById: Map<string, RawUser>,
  ): Comment {
    const user = tweet.author_id ? usersById.get(tweet.author_id) : undefined;

    const author: Author = {
      platformUserId: tweet.author_id ?? 'unknown',
      displayName: user?.name ?? null,
      handle: user?.username ?? null,
      avatarUrl: user?.profile_image_url ?? null,
    };

    const repliedTo = tweet.referenced_tweets?.find((ref) => ref.type === 'replied_to');

    return {
      platform: this.platform,
      platformCommentId: tweet.id,
      platformPostId: tweet.conversation_id ?? platformPostId,
      // a reply straight to the root post counts as top level for us
      parentPlatformCommentId: repliedTo && repliedTo.id !== platformPostId ? repliedTo.id : null,
      author,
      text: tweet.text,
      likeCount: tweet.public_metrics?.like_count ?? null,
      replyCount: tweet.public_metrics?.reply_count ?? null,
      publishedAt: tweet.created_at ?? new Date().toISOString(),
      raw: tweet,
    };
  }
}
