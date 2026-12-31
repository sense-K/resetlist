import { PhotonImage, resize, SamplingFilter, initPhoton } from '@cf-wasm/photon/others'
import { imageSize } from 'image-size'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { download } from './net-edge.mjs'
import wasm from '@cf-wasm/photon/photon.wasm'

let ready
export async function compress(data) {
  const { width, height, type } = imageSize(data)
  if (
    !['png', 'jpg', 'webp', 'gif'].includes(type) ||
    !(width >= 32 && height >= 32 && width * height <= 4000000)
  )
    throw Error('이미지 형식 또는 크기 확인')
  ready ??= initPhoton({ module_or_path: wasm })
  await ready
  const photo = PhotonImage.new_from_byteslice(data)
  let small
  try {
    const ratio = Math.min(1, 512 / Math.max(width, height))
    if (ratio < 1)
      small = resize(
        photo,
        Math.max(1, Math.round(width * ratio)),
        Math.max(1, Math.round(height * ratio)),
        SamplingFilter.Triangle,
      )
    const out = Buffer.from((small || photo).get_bytes_webp())
    if (out.length > 2097152 || imageSize(out).type !== 'webp') throw Error('이미지 변환 실패')
    return out
  } finally {
    small?.free()
    photo.free()
  }
}

// Keep only digests and verified public locations in Postgres. Regenerate and
// compare bytes on upload, and never upload during a preview.
export function media(state, upload, fetchBytes = download, encode = compress, limit = 4) {
  let left = limit,
    deferred = false,
    checks = 20
  const signatures = (state.media ??= {})
  const digest = (data) => createHash('sha256').update(data).digest('hex')
  const read = async (url, audit = false) => {
    const key = (audit ? 'check' : 'new') + digest(url)
    const known = signatures[key]
    if (known?.failed) throw Error('이미지 확인 필요')
    if (known) return { ...known, key, url }
    if ((audit ? checks-- : left--) <= 0) {
      deferred = true
      throw Error('다음 실행')
    }
    try {
      const raw = await fetchBytes(url, 4000000)
      if (audit) {
        const { width, height, type } = imageSize(raw)
        if (!['webp', 'png', 'jpg', 'gif', 'avif', 'heif'].includes(type) || !width || !height)
          throw Error('이미지 형식')
        return (signatures[key] = { ok: true })
      }
      const bytes = await encode(raw)
      signatures[key] = { hash: digest(bytes) }
      return { key, url, hash: signatures[key].hash, bytes }
    } catch (e) {
      signatures[key] = { failed: true }
      throw e
    }
  }
  const store = async (item) => {
    const known = signatures[item.key]
    if (known.stored) return known.stored
    if (!item.bytes && left-- <= 0) {
      deferred = true
      return null
    }
    const bytes = item.bytes || (await encode(await fetchBytes(item.url, 4000000)))
    if (digest(bytes) !== item.hash) throw Error('원본 이미지 변경 · 재검토 필요')
    return (known.stored = await upload(bytes))
  }
  return { read, store, digest: (item) => item.hash, defer: () => deferred }
}
