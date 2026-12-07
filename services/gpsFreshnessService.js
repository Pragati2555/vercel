const Vehicle = require('../models/vehicleModel');

const getStaleAfterMinutes = () => Math.max(1, Number(process.env.GPS_STALE_AFTER_MINUTES) || 30);

const refreshGpsFreshness = async (now = new Date()) => {
  const staleBefore = new Date(now.getTime() - getStaleAfterMinutes() * 60 * 1000);
  const [markedStale, restoredOnline] = await Promise.all([
    Vehicle.updateMany(
      {
        gpsStatus: 'online',
        $or: [{ lastGpsAt: { $lte: staleBefore } }, { lastGpsAt: null }]
      },
      { $set: { gpsStatus: 'stale' } }
    ),
    Vehicle.updateMany(
      { gpsStatus: 'stale', lastGpsAt: { $gt: staleBefore } },
      { $set: { gpsStatus: 'online' } }
    )
  ]);
  return { markedStale: markedStale.modifiedCount, restoredOnline: restoredOnline.modifiedCount };
};

module.exports = refreshGpsFreshness;
