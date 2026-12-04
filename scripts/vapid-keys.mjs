// Prints a new VAPID key pair for Web Push (lib/push.ts).
//   node scripts/vapid-keys.mjs
// Put both lines into Vercel → Settings → Environment Variables (Production).
// Changing the keys later means every device has to turn push on again.
import { generateKeyPairSync } from 'crypto'

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const jwk = privateKey.export({ format: 'jwk' })
const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])

console.log(`VAPID_PUBLIC_KEY="${pub.toString('base64url')}"`)
console.log(`VAPID_PRIVATE_KEY="${jwk.d}"`)
