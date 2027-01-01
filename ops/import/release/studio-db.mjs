// One release. Apply only to the existing Resetlist project. No customer data in logs.
import pg from 'pg'
import { readFileSync } from 'node:fs'
const sql = readFileSync('ops/sql/studio.sql', 'utf8')
const connectionString = process.env.SUPABASE_DB_URL
let stage = 'target',
  db
function ensure(check, reason) {
  if (!check) throw Error(reason)
}
try {
  const u = new URL(connectionString)
  ensure(
    (u.username === 'postgres.ltcibadxwkupwjikqzik' && u.hostname.endsWith('.pooler.supabase.com')) ||
      u.hostname === 'db.ltcibadxwkupwjikqzik.supabase.co',
    'unexpected database',
  )
  stage = 'DB preflight'
  u.searchParams.set('sslmode', 'verify-full')
  db = new pg.Client({ connectionString: u.href, connectionTimeoutMillis: 20000, statement_timeout: 30000 })
  try {
    await db.connect()
  } catch (e) {
    if (
      ![
        'SELF_SIGNED_CERT_IN_CHAIN',
        'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
        'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      ].includes(e.code)
    )
      throw e
    const root = await fetch(
      'https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt',
      { redirect: 'error' },
    )
    ensure(root.ok, 'DB CA unavailable')
    u.searchParams.delete('sslmode')
    db = new pg.Client({
      connectionString: u.href,
      ssl: { ca: await root.text(), rejectUnauthorized: true },
      connectionTimeoutMillis: 20000,
      statement_timeout: 30000,
    })
    await db.connect()
  }
  for (const dry of [true, false]) {
    stage = dry ? 'dry migration' : 'migration'
    await db.query("begin; set local lock_timeout='2500ms'; set local statement_timeout='20s';")
    await db.query(sql)
    stage = 'check grants, storage, seller scope'
    const {
      rows: [check],
    } = await db.query(`select
      not has_function_privilege('anon','public.rl_inventory()','EXECUTE')
      and not has_function_privilege('anon','public.rl_sales(text)','EXECUTE')
      and not has_function_privilege('anon','public.rl_shop_days()','EXECUTE')
      and not has_function_privilege('anon','public.rl_set_cost(text,integer)','EXECUTE')
      and not has_function_privilege('anon','public.rl_sale_cost(text,integer)','EXECUTE')
      and not has_table_privilege('authenticated','rl.inventory','SELECT')
      and not has_table_privilege('authenticated','rl.sale_cost','SELECT')
      and not has_table_privilege('authenticated','rl.shop_days','SELECT')
      and has_function_privilege('anon','public.rl_banner_version(text)','EXECUTE')
      and exists(select from storage.buckets where id='rl-banners' and public and file_size_limit=2097152 and allowed_mime_types=array['image/webp'])
      and (select count(*)=3 from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'rl_banner_%')
      and (select relrowsecurity from pg_class where oid='storage.objects'::regclass) as ok`)
    ensure(check.ok, 'private permissions')
    await db.query('set local role authenticated')
    await db.query("select set_config('request.jwt.claim.sub',gen_random_uuid()::text,true)")
    const {
      rows: [probe],
    } = await db.query(`select public.rl_inventory()='{}'::jsonb and
     public.rl_sales()='[]'::jsonb and public.rl_shop_days()='{}'::jsonb
     and not public.rl_set_cost('nonexistent-studio-smoke', 1)
     and not public.rl_sale_cost('nonexistent-studio-smoke', 1) as ok`)
    ensure(probe.ok, 'private scope')
    await db.query('reset role')
    await db.query(dry ? 'rollback' : 'commit')
    console.log('Studio database checks passed: ' + (dry ? 'dry run, rolled back' : 'committed'))
  }
} catch (e) {
  console.error('Studio DB stage:', stage, 'code:', e.code || 'check failed', 'position:', e.position || '-')
  process.exitCode = 1
} finally {
  await db?.end().catch(() => {})
}
