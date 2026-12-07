import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true, maxlength: 50 },
    lastName: { type: String, required: true, trim: true, maxlength: 50 },
    username: { type: String, required: true, trim: true, maxlength: 20 },
    usernameLower: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    birthday: { type: Date, required: true },
    gradYear: { type: Number, default: null },
    major: { type: String, default: '', trim: true, maxlength: 80 },
    acceptedTermsAt: { type: Date, required: true },
    tokenVersion: { type: Number, default: 0 },
    passwordReset: {
      tokenHash: { type: String, default: null, index: true },
      expiresAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    firstName: this.firstName,
    lastName: this.lastName,
    username: this.username,
    email: this.email,
    birthday: this.birthday.toISOString().slice(0, 10),
    gradYear: this.gradYear,
    major: this.major,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.models.User || mongoose.model('User', userSchema);
