-- Postgres / Supabase. Single file, no migration tool yet.

create extension if not exists "pgcrypto";

create table social_accounts (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null,
  platform              text not null,
  platform_account_id   text not null,
  handle                text,
  access_token_enc      text not null,   -- encrypted app-side, see DESIGN.md
  refresh_token_enc     text,
  token_expires_at      timestamptz,
  created_at            timestamptz not null default now(),

  unique (platform, platform_account_id, workspace_id)
);

create table posts (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null,
  content       text not null,
  created_at    timestamptz not null default now()
);

-- One draft fans out to N platforms. Comments belong to the platform copy,
-- not the draft, so this table (not posts) is the parent of a comment.
create table post_targets (
  id                 uuid primary key default gen_random_uuid(),
  post_id            uuid not null references posts(id) on delete cascade,
  social_account_id  uuid not null references social_accounts(id) on delete restrict,
  platform           text not null,
  platform_post_id   text,             -- null until published
  status             text not null default 'pending'
                       check (status in ('pending', 'published', 'failed')),
  published_at       timestamptz,

  unique (platform, platform_post_id)
);

create index post_targets_post_id_idx on post_targets (post_id);

-- Cache, not source of truth. The comment lives on the platform; this is here
-- to resolve our ids to platform ids and to serve a fast first page.
create table comments (
  id                          uuid primary key default gen_random_uuid(),
  post_target_id              uuid not null references post_targets(id) on delete cascade,
  platform                    text not null,
  platform_comment_id         text not null,
  -- platform's id, not ours: the parent may not be synced yet
  parent_platform_comment_id  text,

  author_platform_user_id     text not null,
  author_display_name         text,
  author_handle               text,
  author_avatar_url           text,

  text                        text not null,
  like_count                  integer,
  reply_count                 integer,
  published_at                timestamptz not null,
  fetched_at                  timestamptz not null default now(),
  raw                         jsonb not null default '{}'::jsonb,

  -- platform ids are only unique within a platform; also makes sync an upsert
  unique (platform, platform_comment_id)
);

create index comments_post_target_idx on comments (post_target_id, published_at desc);
create index comments_parent_idx on comments (platform, parent_platform_comment_id);

-- Outbox. A reply is an intent to cause a side effect on someone else's post,
-- which is not the same thing as the comment that results from it.
create table comment_replies (
  id                   uuid primary key default gen_random_uuid(),
  comment_id           uuid not null references comments(id) on delete cascade,
  social_account_id    uuid not null references social_accounts(id) on delete restrict,
  idempotency_key      text not null,   -- the unique index below is the guarantee
  text                 text not null,
  status               text not null default 'pending'
                         check (status in ('pending', 'sent', 'failed')),
  platform_comment_id  text,            -- set once the platform confirms
  attempts             integer not null default 0,
  last_error           text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  unique (idempotency_key)
);

create index comment_replies_comment_idx on comment_replies (comment_id);
create index comment_replies_pending_idx on comment_replies (status) where status = 'pending';
