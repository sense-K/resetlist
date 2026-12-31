// Read only the browser key. Abort before printing if the project or role differs.
const src = require('node:fs').readFileSync('js/config.js', 'utf8')
const key = src.match(/^const SUPABASE_ANON_KEY = '([A-Za-z0-9_.-]+)'/m)?.[1]
const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString())
if (claims.role !== 'anon' || claims.ref !== 'ltcibadxwkupwjikqzik' ||
    !src.includes("const SUPABASE_URL = 'https://ltcibadxwkupwjikqzik.supabase.co'") ||
    !(claims.exp > Date.now()/1000)) throw Error('Unexpected project or invalid public key')
process.stdout.write(key)
