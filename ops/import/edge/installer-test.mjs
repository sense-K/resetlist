// Exercise the installer locally, with no network and no service credentials.
import assert from 'node:assert/strict'
let key,
  prepared = false,
  running = false
process.env.SUPABASE_ACCESS_TOKEN = 'test-management-key'
global.fetch = async (url, { headers, body }) => {
  if (url.includes('supabase.co/functions/')) {
    assert.equal(headers['x-catalog-token'], key)
    assert.equal(headers.Authorization, undefined)
    assert.equal(headers['x-catalog-check'], '1')
    if (headers['x-catalog-probe'] === '1')
      return Response.json({ result: 'verified', characters: 50, imageBytes: 512, radar: { test: 5 } })
    return Response.json({ result: 'ready' })
  }
  assert.equal(headers.Authorization, 'Bearer test-management-key')
  if (url.includes('functions/deploy')) {
    assert.ok(body.get('file').size > 10000)
    assert.equal(JSON.parse(body.get('metadata')).entrypoint_path, 'index.js')
    return Response.json({ status: 'ACTIVE' })
  }
  if (url.endsWith('/secrets')) {
    key = JSON.parse(body)[0].value
    assert.equal(key.length, 64)
    return Response.json({})
  }
  const { query, parameters } = JSON.parse(body)
  if (query.includes(' as prepared')) return Response.json([{ prepared, running, radar: true }])
  if (query.includes('vault.create_secret')) {
    assert.equal(parameters[0], key)
    prepared = true
  }
  if (query.includes(' as key ')) return Response.json([{ key }])
  if (query.includes('cron.schedule(')) running = true
  if (query.includes('cron.unschedule(')) running = false
  if (query.includes('select active')) return Response.json([{ active: running }])
  return Response.json([])
}
for (const step of ['prepare', 'probe', 'start', 'stop']) {
  process.argv[2] = step
  await import('./install.mjs?' + step)
  assert.equal(prepared, true)
  assert.equal(running, step === 'start')
}
console.log('Installer API fixtures passed')
