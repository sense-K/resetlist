import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
const path = (f) => fileURLToPath(new URL(f, import.meta.url))
await mkdir(path('dist'), { recursive: true })
await writeFile(path('dist/index.html'), 'Not found')
await build({
  entryPoints: [path('collector.mjs')],
  outfile: path('dist/_worker.js'),
  format: 'esm',
  platform: 'browser',
  bundle: true,
  minify: true,
  target: 'es2022',
  define: { 'process.env': '{}', 'import.meta.main': 'false' },
  plugins: [
    {
      name: 'pages',
      setup(b) {
        b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: path('hash.mjs') }))
        b.onResolve({ filter: /^node:buffer$/ }, () => ({ path: path('node_modules/buffer/index.js') }))
        b.onResolve({ filter: /^(sharp|playwright|pg|node:timers\/promises)$/ }, (a) => ({
          path: a.path,
          namespace: 'disabled',
        }))
        b.onLoad({ filter: /.*/, namespace: 'disabled' }, () => ({
          contents: 'export default null;export const chromium=null,setTimeout=null',
        }))
        b.onResolve({ filter: /\/net\.mjs$/ }, () => ({ path: path('../edge/net-edge.mjs') }))
        b.onLoad({ filter: /\/(games\/[^/]+|catalog|common|radar)\.mjs$/ }, async (a) => {
          let src = await readFile(a.path, 'utf8')
          return {
            contents: "import {sourceFetch as fetch} from '" + path('../edge/net-edge.mjs') + "';\n" + src,
          }
        })
      },
    },
  ],
})
