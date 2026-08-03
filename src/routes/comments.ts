import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { StoredComment, StoredReply } from '../db/repository.js';
import { PLATFORMS } from '../domain/types.js';
import { ApiError } from '../lib/errors.js';
import type { CommentService } from '../services/comments.js';

const listQuery = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const postCommentsQuery = listQuery.extend({
  platform: z.enum(PLATFORMS),
});

const replyBody = z.object({
  text: z.string().min(1).max(3000),
  // required, not optional: a duplicate reply is public and permanent
  idempotencyKey: z.string().min(8).max(255),
});

function toCommentDto(comment: StoredComment) {
  return {
    id: comment.id,
    postTargetId: comment.postTargetId,
    platform: comment.platform,
    platformCommentId: comment.platformCommentId,
    parentPlatformCommentId: comment.parentPlatformCommentId,
    author: comment.author,
    text: comment.text,
    likeCount: comment.likeCount,
    replyCount: comment.replyCount,
    publishedAt: comment.publishedAt,
  };
}

function toReplyDto(reply: StoredReply) {
  return {
    id: reply.id,
    commentId: reply.commentId,
    status: reply.status,
    text: reply.text,
    platformCommentId: reply.platformCommentId,
    lastError: reply.lastError,
    createdAt: reply.createdAt,
  };
}

function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      .join('; ');
    throw new ApiError('INVALID_REQUEST', detail);
  }
  return result.data;
}

export function registerCommentRoutes(app: FastifyInstance, service: CommentService): void {
  app.get('/v1/platforms', async () => ({ data: service.capabilities() }));

  app.get('/v1/post-targets/:postTargetId/comments', async (request) => {
    const { postTargetId } = request.params as { postTargetId: string };
    const query = parse(listQuery, request.query);

    const page = await service.listComments(postTargetId, {
      cursor: query.cursor ?? null,
      limit: query.limit,
    });

    return { data: page.items.map(toCommentDto), nextCursor: page.nextCursor };
  });

  /**
   * platform is required rather than fanned out: every network has its own
   * cursor and ordering, so a merged feed can't be paginated honestly.
   */
  app.get('/v1/posts/:postId/comments', async (request) => {
    const { postId } = request.params as { postId: string };
    const query = parse(postCommentsQuery, request.query);

    const page = await service.listCommentsForPost(postId, query.platform, {
      cursor: query.cursor ?? null,
      limit: query.limit,
    });

    return { data: page.items.map(toCommentDto), nextCursor: page.nextCursor };
  });

  app.get('/v1/comments/:commentId/replies', async (request) => {
    const { commentId } = request.params as { commentId: string };
    const replies = await service.listReplies(commentId);
    return { data: replies.map(toReplyDto) };
  });

  app.post('/v1/comments/:commentId/replies', async (request, reply) => {
    const { commentId } = request.params as { commentId: string };
    const body = parse(replyBody, request.body);

    const result = await service.replyToComment(commentId, body);

    // 200 on a deduplicated retry, 201 when we actually sent something
    reply.code(result.deduplicated ? 200 : 201);

    return {
      data: {
        reply: toReplyDto(result.reply),
        comment: result.comment ? toCommentDto(result.comment) : null,
      },
    };
  });
}
