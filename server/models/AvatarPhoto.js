const mongoose = require('mongoose');

// Durable profile-photo bytes, kept out of the User document so normal
// user/list queries never load image data. One current photo per user;
// the versioned avatar URL on User points at the serving route.
const avatarPhotoSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true, index: true },
  main: { type: Buffer, required: true },
  thumb: Buffer,
  contentType: { type: String, default: 'image/jpeg' },
  thumbContentType: { type: String, default: 'image/jpeg' },
  updatedAt: { type: Number, default: Date.now },
});

module.exports = mongoose.model('AvatarPhoto', avatarPhotoSchema);
