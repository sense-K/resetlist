// Only publishers with public game sites, plus the two wiki networks and known guides.
// Never let a calendar entry, redirect or <img> send the worker to an arbitrary host.
const publishers = [
  'nexon.com',
  'hoyoverse.com',
  'kurogames.com',
  'netmarble.com',
  'perfectworld.com',
  'aniimo.com',
  'kakaogames.com',
  'onstove.com',
  'shiftup.co.kr',
  'hypergryph.com',
  'yostar.co.jp',
]
const under = (host, domain) => host === domain || host.endsWith('.' + domain)
export const publisher = (host) => publishers.some((domain) => under(host, domain))
export const rosterHost = (host) =>
  publisher(host) ||
  [
    'wiki.gg',
    'fandom.com',
    'prydwen.gg',
    'promi.gg',
    'wikia.nocookie.net',
    'nexoncdn.co.kr',
    'nexon.co.kr',
    'nexoncdn.com',
  ].some((domain) => under(host, domain))
