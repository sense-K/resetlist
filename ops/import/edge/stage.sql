create table if not exists rl.catalog_stage(
  revision uuid primary key, state jsonb not null, touched timestamptz not null default now()
);
revoke all on rl.catalog_stage from public,anon,authenticated;
