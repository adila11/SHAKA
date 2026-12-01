import mongoose from 'mongoose';

export const SESSION_CAP_LIMIT = 60;

const sessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
    },
    username: {
      type: String,
      required: true,
      trim: true,
    },
    refreshTokenHash: {
      type: String,
      default: '',
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    revoked: {
      type: Boolean,
      default: false,
    },
    // Initialized as epoch Date (8 bytes) instead of null so updates never grow BSON size in capped collection
    accessCodeUnlockedUntil: {
      type: Date,
      default: () => new Date(0),
    },
    deviceInfo: {
      type: String,
      default: '',
    },
  },
  {
    collection: 'sessions',
    capped: { size: 524288, max: SESSION_CAP_LIMIT },
  }
);

sessionSchema.index({ username: 1 });

export const Session = mongoose.model('Session', sessionSchema);
