export const PLATFORMS = ['twitter', 'linkedin', 'instagram'] as const;

export type Platform = (typeof PLATFORMS)[number];

export function isPlatform(value: string): value is Platform {
  return (PLATFORMS as readonly string[]).includes(value);
}

export interface Author {
  platformUserId: string;
  displayName: string | null;
  handle: string | null;
  avatarUrl: string | null;
}

export interface Comment {
  platform: Platform;
  platformCommentId: string;
  platformPostId: string;
  /** null = top level */
  parentPlatformCommentId: string | null;
  author: Author;
  text: string;
  likeCount: number | null;
  replyCount: number | null;
  publishedAt: string;
  /** original provider payload, kept for fields we haven't modelled yet */
  raw: unknown;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
