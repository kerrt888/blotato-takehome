# Design notes

## Starting point

We don't own the comments. They live on X, LinkedIn, Instagram. Anyone can edit or delete
one without telling us, and a reply we send is permanent and public.

So this isn't a `comments` table with a `parent_id`. It's a proxy over an unreliable,
rate-limited remote that happens to be the source of truth. Most of what follows is
downstream of that.

## Adapters

`PlatformAdapter` (`src/platforms/adapter.ts`) is the only place that knows a specific
network exists. Two methods: `listComments`, `replyToComment`. Adding a platform is one
file plus one line in `registry.ts`.

Adapters translate; they don't decide. Capability enforcement, caching, idempotency and
error shaping all live in the service, otherwise policy gets reimplemented six times and
drifts.

They also page in provider-native terms and take an injected `HttpClient` rather than
calling `fetch`, so the tests run offline.

X is the case that justifies the boundary. It has no comment object at all: a reply is a
tweet whose `referenced_tweets` points at its parent, and "the comments on a post" is a
recent-search over `conversation_id`. None of that is visible above the adapter.

### Capabilities

```ts
{ maxReplyDepth, maxReplyLength, supportsDeleteComment }
```

Payload differences normalise away. Rules don't — LinkedIn allows one level of replies, X
allows a chain. Keeping them as data means the service can reject an illegal reply before
spending a request, and `GET /v1/platforms` can publish the matrix so a client greys out a
button instead of finding out by failing.

The LinkedIn adapter has no transport but its capabilities are real, which is why the
depth check in the tests works for LinkedIn today.

## Schema

`src/db/schema.sql`. The parts worth arguing about:

**`post_targets`, not `posts`, is the parent of a comment.** One draft goes out to five
networks; a comment on the LinkedIn copy has nothing to do with the X copy — different ids,
different auth, different rules. `post_targets` carries `(platform, platform_post_id,
social_account_id)`, which is exactly what you need to act on a comment, so "which token do
I reply with" is one join.

**`unique (platform, platform_comment_id)`.** Platform ids are only unique within a
platform. Also makes sync an upsert rather than a diff.

**`comments.raw jsonb`.** We'll want a field we didn't model. Stored, never served — if it
leaked into responses, platform payloads would become our public API by accident.

**`comment_replies` is an outbox.** A reply is an intent to cause a side effect, which is
not the same object as the comment that results. It's where `pending/sent/failed`, the
attempt count and the idempotency key live. If replies were just rows in `comments` there'd
be nowhere to record "tried, got a 429, will retry".

## API

```
GET  /v1/platforms
GET  /v1/post-targets/:id/comments?cursor=&limit=
GET  /v1/posts/:id/comments?platform=&cursor=&limit=
GET  /v1/comments/:id/replies
POST /v1/comments/:id/replies    { text, idempotencyKey }
```

**Opaque cursors.** X uses `pagination_token`, LinkedIn start/count, YouTube page tokens.
Offset paging isn't implementable against most of them, so callers get one base64 string
and hand it back. Cross-platform cursors are rejected, otherwise the failure looks like an
empty page instead of a 400.

**`idempotencyKey` is required.** Optional would be friendlier, but the operation is public
and irreversible, and the common failure (client times out, retries, follower gets two
identical replies) is exactly what the key prevents. The check runs before validation and
before any network call. Retrying a *failed* reply is allowed through — the key stops
duplicate sends, not retries. 201 = sent, 200 = deduplicated.

**`platform` is required on the by-post route.** A merged cross-platform feed can't be
paginated coherently, so the API doesn't pretend. Not sure this is right long term; a
client that wants one inbox will have to fan out itself.

**Errors** all map to `{ error: { code, message, platform?, retryAfterSeconds? } }`.
401/403 from a platform becomes a 502, not a 401: the caller's credentials are fine, the
connected account needs re-auth, and conflating those sends people chasing the wrong thing.

## Replies are synchronous

`POST /replies` calls the platform inline. `202` + a worker draining the outbox is where
this ends up, and the table is already shaped for it, but the call is sub-second and someone
typing a reply wants to know whether it landed. Worth revisiting as soon as there's retry
on rate limits or bulk reply — at that point only the route's return changes, not the state
model.

## Assumptions

- Auth and tenancy are handled upstream; routes take ids directly.
- Tokens are encrypted at rest and decrypted in the repository (column is
  `access_token_enc`, decryption is a TODO).
- Only published posts have comments; a pending target is a 422, not an empty list.
- We reply as the connected brand account, not as an arbitrary user.
- Read-through on demand, no background sync. Webhooks are the right answer where they
  exist (Meta, YouTube); polling with `fetched_at` as a freshness floor elsewhere.
- Depth comes from the cached parent chain, capped by the platform's limit. If the parent
  isn't synced we trust the pointer rather than fetching the thread.

## Not done

Scoped to roughly two hours.

- LinkedIn and Instagram transports. One real adapter makes the argument; a second is the
  same work again. LinkedIn is a loud 501 rather than an empty page.
- Nothing drains the outbox. Status, attempts and last_error exist; the worker doesn't.
- Webhooks / background sync.
- Delete, like, hide, moderation. `supportsDeleteComment` is in the matrix already.
- Auth middleware and per-account rate-limit budgeting. The latter is genuinely its own
  design — a token bucket per account per platform, shared across processes.
- X recent-search only covers ~7 days. Older threads need the paid full-archive endpoint;
  right now they'd silently return nothing, which is a real bug I'd fix before shipping.
- No frontend; the brief asks for a REST API.

## AI use

Claude Code for scaffolding (`package.json`, `tsconfig`, the row-mapping in the Postgres
repository, the fake HTTP client) and for a first pass at the tests from cases I listed.
Platform behaviour — the `conversation_id` search model, LinkedIn's one-level limit, the
paging mechanisms — I checked against the providers' docs, since that's the class of detail
a model states confidently and gets wrong. Schema, adapter boundary and the trade-offs
above are mine.
