const GPSLocation = require('../models/gpsLocationModel');

// GPS route history retention (PDF section 6/11). Disabled unless GPS_RETENTION_DAYS is set.
const purgeOldGpsLogs = async (now = new Date()) => {
  const days = Number(process.env.GPS_RETENTION_DAYS);
  if (!Number.isFinite(days) || days <= 0) return { deleted: 0, skipped: true };
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const result = await GPSLocation.deleteMany({ recordedAt: { $lt: cutoff } });
  return { deleted: result.deletedCount, skipped: false };
};

module.exports = purgeOldGpsLogs;
