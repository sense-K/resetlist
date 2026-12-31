// Deployment only. Never forward a management token to the deployed function.
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
const ref = 'ltcibadxwkupwjikqzik'
const mode = process.argv[2]
const file = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
async function prompt() {
  if (!process.stdin.isTTY) throw Error('SUPABASE_ACCESS_TOKEN 환경 변수가 필요합니다.')
  process.stdout.write('Supabase 임시 액세스 토큰을 붙여 넣고 Enter를 누르세요. 입력은 표시되지 않습니다.\n')
  const rl = createInterface({
    input: process.stdin,
    output: new Writable({
      write(chunk, enc, callback) {
        callback()
      },
    }),
    terminal: true,
  })
  try {
    return (await rl.question('')).trim()
  } finally {
    rl.close()
  }
}
async function install() {
  if (!['prepare', 'probe', 'start', 'stop'].includes(mode))
    throw Error('node install.mjs prepare | probe | start | stop')
  const token = process.env.SUPABASE_ACCESS_TOKEN || (await prompt())
  if (!token) throw Error('토큰이 비어 있습니다.')
  async function api(path, body) {
    const multipart = body instanceof FormData
    const res = await fetch('https://api.supabase.com/v1/projects/' + ref + path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
      headers: {
        Authorization: 'Bearer ' + token,
        ...(multipart ? {} : { 'Content-Type': 'application/json' }),
      },
      body: multipart ? body : JSON.stringify(body),
    })
    if (!res.ok) throw Error(path + ' 응답 ' + res.status + ' · 프로젝트 권한 및 설치 단계를 확인하세요.')
    return res.json().catch(() => null)
  }
  const sql = (query, parameters) =>
    api('/database/query', { query, parameters, disable_statement_timeout: false })
  if (mode === 'stop') {
    await sql("select cron.unschedule(jobid) from cron.job where jobname='rl-catalog'")
    console.log('신규 예약 중지 완료. 이미 시작한 실행은 끝날 수 있습니다.')
    return
  }
  const [state] = await sql(`select exists(select from cron.job where jobname='rl-catalog') as running,
   exists(select from public."RadarStatus" where id=1) as radar,
   exists(select from vault.decrypted_secrets where name='rl_catalog_token') as prepared`)
  if (state.running && mode !== 'probe') throw Error('예약이 이미 있습니다. 교체 전 stop을 실행하세요.')
  if (!state.radar) throw Error('게임 관리 DB 확인 필요')
  let key
  if (mode === 'prepare') {
    key = randomBytes(32).toString('hex')
    const form = new FormData()
    form.set(
      'metadata',
      JSON.stringify({ entrypoint_path: 'index.js', verify_jwt: false, name: 'rl-catalog' }),
    )
    form.append(
      'file',
      new Blob([file('supabase/functions/rl-catalog/index.js')], { type: 'application/javascript' }),
      'index.js',
    )
    await sql(file('stage.sql'))
    await api('/secrets', [{ name: 'CATALOG_TOKEN', value: key }])
    await api('/functions/deploy?slug=rl-catalog', form)
    if (state.prepared)
      await sql(
        "select vault.update_secret(id,$1) from vault.decrypted_secrets where name='rl_catalog_token'",
        [key],
      )
    else await sql("select vault.create_secret($1,'rl_catalog_token')", [key])
  } else {
    if (!state.prepared) throw Error('먼저 prepare를 실행하세요.')
    const [r] = await sql(
      "select decrypted_secret as key from vault.decrypted_secrets where name='rl_catalog_token'",
    )
    key = r.key
  }
  let ready = false
  for (let i = 0; i < 6 && !ready; i++) {
    if (i) await wait(4000)
    const response = await fetch('https://' + ref + '.supabase.co/functions/v1/rl-catalog', {
      method: 'POST',
      redirect: 'error',
      headers: { 'x-catalog-token': key, 'x-catalog-check': '1' },
      signal: AbortSignal.timeout(20000),
    })
    ready = response.ok && (await response.json()).result === 'ready'
  }
  if (!ready) throw Error('수집기 연결 확인 실패. 정기 실행을 시작하지 않았습니다.')
  if (mode === 'prepare') {
    console.log(
      '함수 및 DB 연결 확인 완료. 기존 자동화 중지 전에 node install.mjs probe로 원본 연결을 점검하세요.',
    )
    return
  }
  const result = await fetch('https://' + ref + '.supabase.co/functions/v1/rl-catalog', {
    method: 'POST',
    redirect: 'error',
    headers: { 'x-catalog-token': key, 'x-catalog-check': '1', 'x-catalog-probe': '1' },
    signal: AbortSignal.timeout(90000),
  })
  if (!result.ok) throw Error('수집 미리보기 실패 · HTTP ' + result.status)
  const sample = await result.json()
  if (sample.result !== 'verified' || !(sample.characters > 0 && sample.imageBytes > 0))
    throw Error('도감 또는 신작 출처를 확인할 수 없습니다. 예약 변경 없음')
  console.log(
    '스타레일 캐릭터',
    sample.characters,
    '이미지 변환 바이트',
    sample.imageBytes,
    '신작 출처별 조회',
    sample.radar,
  )
  if (mode === 'probe') return
  await sql(file('schedule.sql'))
  const [check] = await sql("select active from cron.job where jobname='rl-catalog'")
  if (!check?.active) throw Error('Cron 상태를 확인하세요.')
  console.log('예약 활성화 완료. 관리자 신작 대시보드와 게임 관리에서 결과를 확인하세요.')
}
await install().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
