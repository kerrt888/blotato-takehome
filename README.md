# Blotato comment system

Multi-platform comment API for a scheduling product: read the comments on a published post,
reply to one, across any number of networks.

Fastify, TypeScript, Postgres, no ORM. Reasoning and trade-offs are in
[DESIGN.md](DESIGN.md).

## Running it

No database or API keys needed — it boots on an in-memory repository with one seeded
published post and a stand-in for X's API.

```bash
npm install
npm run dev     # prints a demo post-target id
npm test
```

```bash
curl localhost:3000/v1/platforms
curl "localhost:3000/v1/post-targets/$TARGET_ID/comments?limit=25"

curl -X POST localhost:3000/v1/comments/$COMMENT_ID/replies \
  -H 'content-type: application/json' \
  -d '{"text":"Thanks! Threads are on the roadmap.","idempotencyKey":"demo-key-1"}'
# send it again: 200 instead of 201, and nothing reaches X
```

Against a real database:

```bash
psql "$DATABASE_URL" -f src/db/schema.sql
DATABASE_URL=postgres://... USE_FAKE_PLATFORM=false npm run dev
```

## Endpoints

| | |
|---|---|
| `GET /v1/platforms` | What each platform allows: reply depth, max length, delete |
| `GET /v1/post-targets/:id/comments` | Comments on one platform's copy of a post |
| `GET /v1/posts/:id/comments?platform=` | Same, addressed by the draft |
| `GET /v1/comments/:id/replies` | Replies we've sent, with delivery status |
| `POST /v1/comments/:id/replies` | Reply (requires `idempotencyKey`) |

Cursor pagination: pass `nextCursor` back as `?cursor=`. Errors are
`{ error: { code, message, platform?, retryAfterSeconds? } }`.

## Layout

```
src/
  domain/types.ts       normalised model, no platform specifics
  platforms/            adapter interface, registry, twitter (real), linkedin (501)
  services/comments.ts  capability checks, idempotency, read-through cache
  routes/comments.ts    fastify + zod
  db/                   schema.sql, repository interface, postgres + memory impls
  lib/                  cursors, error mapping, http seam
test/
```

## Summary of the reasoning

- The comments live on the platform, so our tables are a cache. Reads go through and
  refresh; replies are remote side effects that need idempotency and a status.
- `post_targets`, not `posts`, parents a comment — one draft, N platform objects.
- Platform differences are rules (`maxReplyDepth`, `maxReplyLength`), not payload shapes.
  Rules are data, checked before any request goes out, and published to clients.
- Adding a platform is one file and one registry line.

Known gaps are listed at the end of [DESIGN.md](DESIGN.md).
