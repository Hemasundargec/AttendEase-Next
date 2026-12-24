import mongoose from 'mongoose'

const schema = new mongoose.Schema(
  { userId: { type: mongoose.Schema.Types.ObjectId, required: true }, date: { type: String, required: true }, slot: { type: String, required: true },
    status: { type: String, default: 'sending' }, detail: { type: String, default: '' },
    attempts: { type: Number, default: 1 }, nextAttemptAt: { type: Date, default: null }, retryable: { type: Boolean, default: true } },
  { timestamps: true },
)
schema.index({ userId: 1, date: 1, slot: 1 }, { unique: true }) // the database guarantees one reminder per slot
schema.index({ status: 1, nextAttemptAt: 1 })
schema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 }) // logs expire after 90 days
const Log = mongoose.models.ReminderLog || mongoose.model('ReminderLog', schema)
const plain = (r) => ({ ...r, userId: String(r.userId), at: r.createdAt })

export function createMongoReminderLogRepo() {
  return {
    kind: 'mongodb',
    async deleteAllForUser(userId) { if (mongoose.isValidObjectId(userId)) await Log.deleteMany({ userId }) },
    async init() { await Log.init() },
    async tryClaim(userId, date, slot) {
      try { await Log.create({ userId, date, slot, status: 'sending', attempts: 1 }); return true } catch (e) { if (e?.code === 11000) return false; throw e }
    },
    async setResult(userId, date, slot, status, detail = '', extra = {}) {
      await Log.updateOne({ userId, date, slot }, { $set: { status, detail: String(detail).slice(0, 200), nextAttemptAt: null, ...extra } })
    },
    // findOneAndUpdate is atomic: of several servers racing for the same row, exactly one gets it.
    async claimDueRetries(now = new Date(), limit = 50) {
      const out = []
      for (let i = 0; i < limit; i += 1) {
        const r = await Log.findOneAndUpdate({ status: 'retry', nextAttemptAt: { $lte: now } }, { $set: { status: 'sending', nextAttemptAt: null }, $inc: { attempts: 1 } }, { returnDocument: 'after' }).lean()
        if (!r) break
        out.push(plain(r))
      }
      return out
    },
    async list() { return (await Log.find().lean()).map(plain) },
    async page({ status, userId, skip = 0, limit = 25 } = {}) {
      const q = {}; if (status) q.status = status; if (userId && mongoose.isValidObjectId(userId)) q.userId = userId
      const [total, rows] = await Promise.all([Log.countDocuments(q), Log.find(q).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean()])
      return { total, rows: rows.map(plain) }
    },
    async countByStatus() {
      const agg = await Log.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])
      return Object.fromEntries(agg.map((a) => [a._id, a.n]))
    },
    async requeueFailed(now = new Date()) {
      const r = await Log.updateMany({ status: 'failed', retryable: { $ne: false } }, { $set: { status: 'retry', attempts: 0, nextAttemptAt: now } })
      return r.modifiedCount
    },
  }
}
