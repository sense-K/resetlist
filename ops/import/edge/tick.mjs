import { processJob } from '../worker.mjs'
import { collect } from '../catalog.mjs'
import { scan } from '../radar.mjs'
import { storePortrait } from '../plan.mjs'
import { media } from './images.mjs'

// One invocation processes a feed or a resumable batch. A stale worker cannot
// commit after an administrator changes revision or another worker reclaims it.
export async function tick(db, opts = {}) {
  const radar = await db.query('select id from "RadarStatus" where due<=now()')
  if (radar.rows.length) {
    await scan(db, opts.feeds)
    return 'radar'
  }
  await db.query("delete from rl.catalog_stage where touched<now()-interval '1 day'")
  const {
    rows: [g],
  } = await db.query(`with candidate as (
   select s.game_id,s.kind,g.slug,g."nameKo",g."nameEn",s.revision as old_key
   from "CharacterSync" s join "Game" g on g.id=s.game_id
   where (s.request is not null or (s.enabled and s.due<=now())) and (s.lease_until is null or s.lease_until<now())
   order by s.request nulls last,s.due,s.game_id,s.kind limit 1 for update of s skip locked
  ), claimed as (update "CharacterSync" s set revision=gen_random_uuid(),lease_until=now()+interval '3 minutes'
    from candidate c where c.game_id=s.game_id and c.kind=s.kind
    returning s.*,c.slug,c."nameKo",c."nameEn",c.old_key),
    moved as (update rl.catalog_stage x set revision=c.revision,touched=now()
              from claimed c where x.revision=c.old_key returning x.state)
    select claimed.*,(select state from moved) as cache from claimed`)
  if (!g) return 'idle'
  const state = g.cache || {}
  const controls = media(state, opts.upload || storePortrait, opts.download, opts.compress, opts.limit)
  let remaining = 15
  let moreDetails = false
  const deadline = Date.now() + 62000
  const detail = async (name, fetchOne) => {
    const key = 'item:' + name
    state.details ??= {}
    if (Object.hasOwn(state.details, key)) return state.details[key]
    if (remaining-- <= 0 || Date.now() > deadline) {
      moreDetails = true
      throw Error('다음 실행에서 계속')
    }
    return (state.details[key] = await fetchOne())
  }
  const status = await processJob(db, g, {
    ...controls,
    defer: () => moreDetails || controls.defer(),
    notify: opts.notify,
    collect: async (...args) => {
      state.list ??= await (opts.collect || collect)(...args, { offlineBrowser: true, detail })
      delete state.details
      return state.list
    },
  })
  if (status === 'pending') {
    const json = JSON.stringify(state)
    if (json.length > 6000000) {
      await db.query(
        `update "CharacterSync" set lease_until=null,checked=now(),enabled=false,request=null,notice='검토 필요',result='{"error":"목록 용량 초과"}' where revision=$1`,
        [g.revision],
      )
      return 'oversize'
    }
    await db.query(
      `with active as (update "CharacterSync" set lease_until=now() where revision=$1 returning revision)
    insert into rl.catalog_stage(revision,state) select revision,$2::jsonb from active
    on conflict(revision) do update set state=excluded.state,touched=now()`,
      [g.revision, json],
    )
  } else if (g.cache) {
    await db.query('delete from rl.catalog_stage where revision=$1', [g.revision])
  }
  return status
}
