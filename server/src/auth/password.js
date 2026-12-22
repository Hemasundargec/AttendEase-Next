import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import bcrypt from 'bcryptjs'

const scryptAsync = promisify(scrypt)

// New passwords use scrypt from Node's own crypto. It runs on a worker thread, so hundreds of students logging in at once
// do not freeze the server (the old pure-JavaScript bcrypt ran on the main thread and stalled every other request).
// Hashes made earlier with bcrypt keep working: verifyPassword recognises them by their "$2" prefix.
// Stored format: scrypt$N$r$p$salt(base64)$hash(base64) so the settings can be raised later without breaking old hashes.
const params = () => (Number(process.env.BCRYPT_COST) > 0 && Number(process.env.BCRYPT_COST) <= 6 ? { N: 1024, r: 8, p: 1 } : { N: 32768, r: 8, p: 3 }) // tests set a tiny cost
const KEYLEN = 32
const derive = (plain, salt, { N, r, p }) => scryptAsync(plain.normalize('NFKC'), salt, KEYLEN, { N, r, p, maxmem: 256 * N * r })

export async function hashPassword(plain) {
  const prm = params(); const salt = randomBytes(16)
  const key = await derive(plain, salt, prm)
  return `scrypt$${prm.N}$${prm.r}$${prm.p}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(plain, hash) {
  if (typeof hash !== 'string') return false
  if (hash.startsWith('$2')) return bcrypt.compare(plain, hash) // accounts created before the scrypt change
  const [scheme, N, r, p, salt, key] = hash.split('$')
  if (scheme !== 'scrypt' || !key) return false
  const expected = Buffer.from(key, 'base64')
  const actual = await derive(plain, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p) })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

// Compared against when the roll number does not exist, so "unknown user" and
// "wrong password" take about the same time and cannot be told apart by timing.
let dummyHash
export async function verifyAgainstDummy(plain) {
  dummyHash ||= await hashPassword('not-a-real-password')
  return verifyPassword(plain, dummyHash)
}
