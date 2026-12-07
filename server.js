require('dotenv').config();
const app = require('./app');
const connectDB = require('./config/db');

const PORT = process.env.PORT || 4000;

connectDB().then(() => {
  const refreshGpsFreshness = require('./services/gpsFreshnessService');
  let refreshing = false;
  const refreshGpsStatuses = async () => {
    if (refreshing) return;
    refreshing = true;
    try {
      await refreshGpsFreshness();
    } catch (error) {
      console.error('GPS freshness refresh failed:', error);
    } finally {
      refreshing = false;
    }
  };
  void refreshGpsStatuses();
  const gpsFreshnessTimer = setInterval(refreshGpsStatuses, 60 * 1000);
  gpsFreshnessTimer.unref();
  const purgeOldGpsLogs = require('./services/gpsRetentionService');
  const runRetention = () => purgeOldGpsLogs().catch((error) => console.error('GPS retention purge failed:', error));
  void runRetention();
  setInterval(runRetention, 24 * 60 * 60 * 1000).unref();
  app.listen(PORT, () => console.log(`eVijay Ads backend running on port ${PORT}`));
}).catch((error) => {
  console.error('Server startup failed:', error.message);
  process.exit(1);
});
