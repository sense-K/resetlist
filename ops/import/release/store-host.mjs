export const storeAsset = (host) =>
  /^(?:is[1-9](?:-ssl)?\.mzstatic\.com|play-lh\.googleusercontent\.com|(?:cdn\.cloudflare|shared\.cloud|shared\.akamai|cdn\.akamai)\.steamstatic\.com)$/.test(
    host,
  )
