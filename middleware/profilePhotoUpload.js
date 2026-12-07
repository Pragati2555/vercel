const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const imageTypes = {
  'image/jpeg': { extension: '.jpg', matches: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
  'image/png': { extension: '.png', matches: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { extension: '.webp', matches: (buffer) => buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' }
};

const createImageUpload = ({ fieldName = 'photo', label = 'Profile photo' } = {}) => {
  const uploadDir = path.join(__dirname, '..', 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  const parsePhoto = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, callback) => {
      if (!imageTypes[file.mimetype]) {
        return callback(new Error(`${label} must be a JPEG, PNG, or WebP image`));
      }
      callback(null, true);
    }
  }).single(fieldName);

  return (req, res, next) => {
    parsePhoto(req, res, async (error) => {
      if (error) {
        const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        return res.status(status).json({ success: false, message: error.message });
      }
      if (!req.file) return next();

      const imageType = imageTypes[req.file.mimetype];
      if (!imageType.matches(req.file.buffer)) {
        return res.status(400).json({ success: false, message: `Uploaded ${label.toLowerCase()} is not a valid image` });
      }

      try {
        const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${imageType.extension}`;
        await fs.promises.writeFile(path.join(uploadDir, filename), req.file.buffer, { flag: 'wx' });
        req.file.filename = filename;
        next();
      } catch (writeError) {
        next(writeError);
      }
    });
  };
};

const uploadProfilePhoto = createImageUpload();
uploadProfilePhoto.create = createImageUpload;
module.exports = uploadProfilePhoto;
