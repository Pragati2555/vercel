require('dotenv').config();
const express = require('express');
const cors = require('cors');

const app = express();
app.use(cors({ origin: process.env.CLIENT_URL ? process.env.CLIENT_URL.split(',') : true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(require('path').join(__dirname, 'uploads')));
app.get('/api/health', (_req, res) => res.json({ success: true, message: 'eVijay Ads API is running' }));

const routeFiles = {
  auth: './routes/authRoutes',
  clients: './routes/clientRoutes',
  clientUsers: './routes/clientUserRoutes',
  partners: './routes/partnerRoutes',
  vehicles: './routes/vehicleRoutes',
  campaigns: './routes/campaignRoutes',
  creatives: './routes/creativeRoutes',
  assignments: './routes/assignmentRoutes',
  gps: './routes/gpsRoutes',
  installation: './routes/installationRoutes',
  earnings: './routes/earningRoutes',
  payouts: './routes/payoutRoutes',
  invoices: './routes/invoiceRoutes',
  payments: './routes/paymentRoutes',
  support: './routes/supportRoutes',
  notifications: './routes/notificationRoutes',
  reports: './routes/reportRoutes',
  adStatusHistory: './routes/adStatusHistoryRoutes',
  auditLogs: './routes/auditLogRoutes'
};

for (const [name, path] of Object.entries(routeFiles)) {
  app.use(`/api/${name}`, require(path));
}

app.use((req, res) => res.status(404).json({
  success: false,
  message: `Route not found: ${req.method} ${req.originalUrl}`
}));
app.use((error, _req, res, _next) => {
  console.error(error);
  const status = error.name === 'ValidationError' || error.name === 'CastError'
    ? 400
    : error.code === 11000 ? 409 : 500;
  res.status(status).json({
    success: false,
    message: status === 500 ? 'Internal server error' : error.message,
    ...(process.env.NODE_ENV === 'development' ? { detail: error.message } : {})
  });
});

module.exports = app;
