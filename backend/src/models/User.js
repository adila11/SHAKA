import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      default: '',
    },
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    role: {
      type: String,
      enum: ['Admin', 'Member'],
      default: 'Member',
    },
    avatar: {
      type: String,
      default: 'profile1',
    },
    profileImage: {
      type: String,
      enum: ['profile1', 'profile2'],
      default: 'profile1',
    },
    password: {
      type: String,
      required: true,
    },
    accessCodeEnabled: {
      type: Boolean,
      default: false,
    },
    accessCodeHash: {
      type: String,
      default: null,
    },
    failedAccessCodeAttempts: {
      type: Number,
      default: 0,
    },
    accessCodeLockoutUntil: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

userSchema.index({ email: 1 });

export const User = mongoose.model('User', userSchema);
