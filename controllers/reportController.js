
const Campaign = require('../models/campaignModel');
const Assignment = require('../models/assignmentModel');
const Client = require('../models/clientModel');
const Partner = require('../models/partnerModel');
const Vehicle = require('../models/vehicleModel');
const User = require('../models/userModel');
const SupportTicket = require('../models/supportModel');
const Invoice = require('../models/invoiceModel');
const Payment = require('../models/paymentModel');
const Earning = require('../models/earningModel');
const Payout = require('../models/payoutModel');
const refreshGpsFreshness = require('../services/gpsFreshnessService');
const { getAccruedPartnerCost } = require('../services/financeService');
const calculateEligibleDays = require('../utils/calculateAssignmentEligibleDays');
const History = require('../models/adStatusHistoryModel');
const mongoose = require('mongoose');

// ================= DASHBOARD =================
exports.dashboard = async (_req, res, next) => {
  try {
    await refreshGpsFreshness();
    const [
      clients,
      activeClients,
      inactiveClients,
      partners,
      approvedPartners,
      pendingPartners,
      vehicles,
      assignedVehicles,
      availableVehicles,
      onlineVehicles,
      staleVehicles,
      unavailableGpsVehicles,
      campaigns,
      activeCampaigns,
      stoppedAssignments,
      upcomingCampaignsEnding,
      runningAssignments,
      totalUsers,
      openTickets,
      latestClients,
      latestPartners,
      latestVehicles,
      latestCampaigns,
      clientBilling,
      clientReceipts,
      partnerEarnedAgg,
      partnerPayoutsMade,
      partnerAccrued,
      endingSoonCampaigns,
      staleGpsVehicles,
      unresolvedTickets,
      pendingAdRequests
    ] = await Promise.all([

      Client.countDocuments(),
      Client.countDocuments({ status: 'active' }),
      Client.countDocuments({ status: { $in: ['inactive', 'suspended'] } }),

      Partner.countDocuments(),
      Partner.countDocuments({ status: 'approved' }),
      Partner.countDocuments({ status: 'pending' }),

      Vehicle.countDocuments(),
      Vehicle.countDocuments({ status: 'assigned' }),
      Vehicle.countDocuments({ status: 'available' }),
      Vehicle.countDocuments({ gpsStatus: 'online' }),
      Vehicle.countDocuments({ gpsStatus: 'stale' }),
      Vehicle.countDocuments({ gpsStatus: 'unavailable' }),

      Campaign.countDocuments(),
      Campaign.countDocuments({ status: 'active' }),
      Assignment.countDocuments({ status: 'stopped' }),
      Campaign.countDocuments({ endDate: { $gte: new Date(), $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) }, status: { $in: ['active', 'upcoming'] } }),

      Assignment.countDocuments({ status: 'running' }),

      User.countDocuments(),

      SupportTicket.countDocuments({
        status: { $in: ['open', 'in_progress'] }
      }),

      // Latest Clients
      Client.find()
        .select('companyName createdAt')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),

      // Latest Partners
      Partner.find()
        .select('name createdAt')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),

      // Latest Vehicles
      Vehicle.find()
        .select('registrationNumber createdAt')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),

      // Latest Campaigns
      Campaign.find()
        .select('name createdAt')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),

      // Draft and cancelled invoices are not revenue and carry no receivable.
      Invoice.aggregate([
        { $match: { status: { $nin: ['draft', 'cancelled'] } } },
        { $group: {
          _id: null,
          invoiced: { $sum: '$total' },
          net: { $sum: { $subtract: ['$subtotal', '$discount'] } },
          outstanding: { $sum: { $max: [0, { $subtract: ['$total', '$amountPaid'] }] } },
          partnerCost: { $sum: '$partnerCost' }
        } }
      ]),
      Payment.aggregate([{ $group: { _id: null, received: { $sum: '$amount' } } }]),
      // Everything partners have earned (paid or not): payable is derived below as earned minus paid payouts.
      Earning.aggregate([{ $group: { _id: null, earned: { $sum: { $add: ['$grossAmount', '$adjustments'] } } } }]),
      Payout.aggregate([{ $match: { status: 'paid' } }, { $group: { _id: null, paid: { $sum: '$amount' } } }]),
      getAccruedPartnerCost(),
      Campaign.find({ endDate: { $gte: new Date(), $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) }, status: { $in: ['active', 'upcoming'] } }).select('name endDate').sort({ endDate: 1 }).limit(10).lean(),
      Vehicle.find({ gpsStatus: { $in: ['stale', 'unavailable'] }, status: 'assigned' }).select('registrationNumber gpsStatus lastGpsAt').limit(10).lean(),
      SupportTicket.find({ status: { $in: ['open', 'in_progress'] } }).select('ticketNumber subject priority createdAt').sort({ createdAt: 1 }).limit(10).lean(),
      SupportTicket.countDocuments({ category: 'new_ad', status: { $in: ['open', 'in_progress'] } })
    ]);

    // Recent Activity
    const recentActivity = [

      ...latestClients.map(item => ({
        title: 'New Client Registered',
        description: `${item.companyName} added as a client`,
        type: 'client',
        createdAt: item.createdAt
      })),

      ...latestPartners.map(item => ({
        title: 'New Partner Registered',
        description: `${item.name} registered as a partner`,
        type: 'partner',
        createdAt: item.createdAt
      })),

      ...latestVehicles.map(item => ({
        title: 'New Vehicle Added',
        description: `${item.registrationNumber} added to network`,
        type: 'vehicle',
        createdAt: item.createdAt
      })),

      ...latestCampaigns.map(item => ({
        title: 'New Campaign Created',
        description: `${item.name} campaign created`,
        type: 'campaign',
        createdAt: item.createdAt
      }))
    ];

    recentActivity.sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    );

    const round2 = (n) => Number(Number(n || 0).toFixed(2));
    const partnerEarned = round2(partnerEarnedAgg[0]?.earned);
    const partnerPaid = round2(partnerPayoutsMade[0]?.paid);
    const partnerPayable = round2(Math.max(0, partnerEarned - partnerPaid));

    const data = {
        clients,
        activeClients,
        inactiveClients,
        partners,
        approvedPartners,
        pendingPartners,
        vehicles,
        assignedVehicles,
        availableVehicles,
        onlineVehicles,
        staleVehicles,
        unavailableGpsVehicles,
        campaigns,
        activeCampaigns,
        stoppedAssignments,
        upcomingCampaignsEnding,
        runningAssignments,
        noCurrentAdVehicles: availableVehicles,
        campaignRevenue: clientBilling[0]?.invoiced || 0,
        clientOutstanding: clientBilling[0]?.outstanding || 0,
        clientReceipts: clientReceipts[0]?.received || 0,
        // Partner cost: earned = finalized earnings; payable = earned - paid payouts;
        // accrued = being earned right now but not finalized yet; invoiced = partner cost behind client invoices.
        partnerEarned,
        partnerPayable,
        partnerPayoutsMade: partnerPaid,
        partnerAccrued,
        partnerCostInvoiced: round2(clientBilling[0]?.partnerCost || 0),
        invoiceNetRevenue: round2(clientBilling[0]?.net || 0),
        grossMargin: round2((clientBilling[0]?.net || 0) - (clientBilling[0]?.partnerCost || 0)),
        pendingAdRequests,
        alerts: {
          campaignsEndingSoon: endingSoonCampaigns,
          staleGps: staleGpsVehicles,
          unresolvedTickets
        },
        totalUsers,
        openTickets,
        recentActivity: recentActivity.slice(0, 6)
      };

    if (_req.user.role === 'support_staff') {
      return res.status(200).json({ success: true, data: { openTickets } });
    }

    if (_req.user.role === 'finance_admin') {
      return res.status(200).json({
        success: true,
        data: {
          campaignRevenue: data.campaignRevenue,
          clientOutstanding: data.clientOutstanding,
          clientReceipts: data.clientReceipts,
          partnerEarned: data.partnerEarned,
          partnerPayable: data.partnerPayable,
          partnerPayoutsMade: data.partnerPayoutsMade,
          partnerAccrued: data.partnerAccrued,
          partnerCostInvoiced: data.partnerCostInvoiced,
          invoiceNetRevenue: data.invoiceNetRevenue,
          grossMargin: data.grossMargin
        }
      });
    }

    if (_req.user.role !== 'super_admin') {
      delete data.campaignRevenue;
      delete data.clientOutstanding;
      delete data.clientReceipts;
      for (const key of ['partnerEarned', 'partnerPayable', 'partnerPayoutsMade', 'partnerAccrued', 'partnerCostInvoiced', 'invoiceNetRevenue', 'grossMargin']) delete data[key];
    }
    res.status(200).json({ success: true, data });

  } catch (error) {
    next(error);
  }
};


// ================= CAMPAIGN REPORT (client + admin) =================
// GET /api/reports/campaign/:id[?format=csv]. Clients only get their own campaign and never see partner identity or cost.
exports.campaignReport = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Campaign not found' });
    const isClient = req.user.role.startsWith('client_');
    const campaign = await Campaign.findById(req.params.id).populate('client', 'companyName clientId').lean();
    if (!campaign || (isClient && String(campaign.client?._id) !== String(req.user.client))) {
      return res.status(404).json({ success: false, message: 'Campaign not found' });
    }
    const assignments = await Assignment.find({ campaign: campaign._id })
      .populate('vehicle', 'vehicleId registrationNumber city gpsStatus lastGpsAt')
      .populate('partner', 'name').sort({ createdAt: 1 }).lean();
    const histories = await History.find({ assignment: { $in: assignments.map((a) => a._id) } }).lean();
    const byAssignment = new Map();
    for (const event of histories) {
      const key = String(event.assignment);
      if (!byAssignment.has(key)) byAssignment.set(key, []);
      byAssignment.get(key).push(event);
    }
    const rows = assignments.map((a) => ({
      vehicleId: a.vehicle?.vehicleId || '',
      registrationNumber: a.vehicle?.registrationNumber || '',
      city: a.vehicle?.city || '',
      placement: a.placement || '',
      status: a.status,
      startAt: a.startAt,
      endAt: a.endedAt || a.plannedEndAt || null,
      activeDays: calculateEligibleDays(a, byAssignment.get(String(a._id)) || []),
      gpsStatus: a.vehicle?.gpsStatus || 'unavailable',
      lastGpsAt: a.vehicle?.lastGpsAt || null,
      ...(isClient ? {} : { partner: a.partner?.name || '' })
    }));
    const summary = {
      campaign: { name: campaign.name, campaignId: campaign.campaignId, client: campaign.client?.companyName, startDate: campaign.startDate, endDate: campaign.endDate, status: campaign.status },
      totalVehicles: rows.length,
      runningVehicles: rows.filter((r) => r.status === 'running').length,
      stoppedVehicles: rows.filter((r) => ['stopped', 'replaced'].includes(r.status)).length,
      totalActiveDays: Number(rows.reduce((sum, r) => sum + r.activeDays, 0).toFixed(2))
    };
    if (req.query.format === 'csv') {
      const cell = (v) => { const t = v instanceof Date ? v.toISOString() : String(v ?? ''); return `"${(/^[=+\-@]/.test(t) ? `'${t}` : t).replaceAll('"', '""')}"`; };
      const header = ['Vehicle ID', 'Registration', 'City', 'Placement', 'Status', 'Start', 'End', 'Active days', 'GPS status', 'Last GPS update', ...(isClient ? [] : ['Partner'])];
      const lines = rows.map((r) => [r.vehicleId, r.registrationNumber, r.city, r.placement, r.status, r.startAt, r.endAt, r.activeDays, r.gpsStatus, r.lastGpsAt, ...(isClient ? [] : [r.partner])].map(cell).join(','));
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="campaign-${campaign.campaignId || campaign._id}-report.csv"` });
      return res.send([header.map(cell).join(','), ...lines].join('\r\n'));
    }
    res.json({ success: true, data: { ...summary, vehicles: rows } });
  } catch (error) { next(error); }
};
