import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
const local = (f) => fileURLToPath(new URL(f, import.meta.url))
const config = {
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: 'es2022',
  loader: { '.wasm': 'binary' },
  external: ['node:*'],
  banner: { js: "import process from 'node:process';import { Buffer } from 'node:buffer';" },
  plugins: [
    {
      name: 'edge-runtime',
      setup(b) {
        b.onResolve({ filter: /^pg$/ }, () => ({
          path: b.initialOptions.outfile.endsWith('verify.mjs') ? 'pg' : 'npm:pg@8.23.1',
          external: true,
        }))
        b.onResolve({ filter: /\/net\.mjs$/ }, () => ({ path: local('./net-edge.mjs') }))
        b.onResolve({ filter: /^(sharp|playwright)$/ }, (a) => ({ path: a.path, namespace: 'disabled' }))
        b.onLoad({ filter: /.*/, namespace: 'disabled' }, () => ({
          contents:
            "export default function unavailable(){throw Error('disabled on edge')};export const chromium=null",
        }))
        b.onLoad({ filter: /\/(games\/[^/]+|catalog)\.mjs$/ }, async (a) => ({
          contents:
            `import {sourceFetch as fetch} from '${local('./net-edge.mjs')}';\n` +
            (await readFile(a.path, 'utf8')),
        }))
      },
    },
  ],
}
await build({
  ...config,
  entryPoints: [local('./entry.mjs')],
  outfile: local('./supabase/functions/rl-catalog/index.js'),
})
if (process.argv.includes('--test'))
  await build({
    ...config,
    entryPoints: [local('./verify.mjs')],
    outfile: local('./node_modules/verify.mjs'),
  })
