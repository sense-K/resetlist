import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
export function createHash(name) {
  if (name !== 'sha256') throw Error('hash')
  const h = sha256.create()
  return {
    update(x) {
      h.update(x)
      return this
    },
    digest(enc) {
      if (enc !== 'hex') throw Error('format')
      return bytesToHex(h.digest())
    },
  }
}
