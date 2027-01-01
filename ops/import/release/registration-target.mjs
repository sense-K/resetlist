// Only these two pinned releases may use the registration runner. The first is the
// historical default for local tools and for the separate store icon script.
export const silver = process.env.GITHUB_REF === 'refs/heads/ops/rl-silver-release'
export const target = silver
  ? {
      ref: 'refs/heads/ops/rl-silver-release',
      names: ['실버팰리스', '실버펠리스'],
      nameKo: '실버 팰리스',
      nameEn: 'Silver Palace',
      source: 'silverpalace',
      count: 21,
      manifest: 'reviewed-silver.json',
      image: (id) =>
        'https://raw.githubusercontent.com/mc-ctrl/SilverPalaceWiki/HEAD/wiki/public/icons/Character/CharacterHead/icon_character_head_' +
        id +
        '.webp',
    }
  : {
      ref: 'refs/heads/ops/rl-promilia-release',
      names: ['아주르프로밀리아'],
      nameKo: '아주르 프로밀리아',
      nameEn: 'Azur Promilia',
      source: 'azurpromilia',
      count: 23,
      manifest: 'reviewed.json',
      image: (id) =>
        'https://raw.githubusercontent.com/noire113-dev/Azur-Promilia-kibo-database/HEAD/assets/characters/' +
        id +
        '.webp',
    }
