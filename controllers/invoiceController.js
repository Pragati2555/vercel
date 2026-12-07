const mongoose = require('mongoose');
const Model = require('../models/invoiceModel');
const Campaign = require('../models/campaignModel');
const Client = require('../models/clientModel');
const Assignment = require('../models/assignmentModel');
const History = require('../models/adStatusHistoryModel');
const AuditLog = require('../models/auditLogModel');
const { parseWindow, buildLine, computeInvoiceTotals, round2 } = require('../utils/invoiceCalculator');

const isClientRole = (user) => Boolean(user?.role?.startsWith('client_'));
const money = (n) => `Rs. ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Clients must never see what eVijay pays partners or its margin.
const sanitizeForRole = (user, doc) => {
  if (!isClientRole(user)) return doc;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  delete plain.partnerCost;
  delete plain.platformMargin;
  if (Array.isArray(plain.lineItems)) {
    plain.lineItems = plain.lineItems.map(({ partnerCost, platformMargin, partner, ...line }) => line);
  }
  return plain;
};

// Marks unpaid invoices past their due date as overdue (and back, if the due date is moved).
const refreshOverdue = async () => {
  await Model.updateMany({ status: { $in: ['issued', 'part_paid'] }, dueDate: { $lt: new Date() } }, { $set: { status: 'overdue' } });
};

const nextInvoiceNumber = async (issueDate = new Date()) => {
  const d = new Date(issueDate);
  const prefix = `INV-${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}-`;
  const last = await Model.findOne({ invoiceNumber: new RegExp(`^${prefix}\\d+$`) }).sort({ invoiceNumber: -1 }).select('invoiceNumber').lean();
  const seq = last ? Number(last.invoiceNumber.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(seq).padStart(4, '0')}`;
};

// Builds lines + totals for a campaign billing period. Used by both preview and generate.
const buildCampaignInvoice = async ({ campaign, from, to, taxPercent, discount }) => {
  const campaignRecord = await Campaign.findById(campaign).select('client clientRate name campaignId').lean();
  if (!campaignRecord) throw Object.assign(new Error('Campaign not found'), { status: 404 });
  const window = parseWindow(from, to);
  const assignments = await Assignment.find({ campaign, status: { $in: ['running', 'paused', 'stopped', 'completed', 'replaced'] }, startAt: { $lt: window.to } })
    .populate('vehicle', 'registrationNumber vehicleId').lean();
  if (!assignments.length) throw Object.assign(new Error('No started assignments found for this campaign'), { status: 422 });
  const histories = await History.find({ assignment: { $in: assignments.map((a) => a._id) } }).lean();
  const byAssignment = new Map();
  for (const event of histories) {
    const key = String(event.assignment);
    if (!byAssignment.has(key)) byAssignment.set(key, []);
    byAssignment.get(key).push(event);
  }

  // Block double billing: an assignment's days can only be invoiced once per period.
  const already = await Model.find({
    campaign, status: { $ne: 'cancelled' },
    periodFrom: { $lt: window.to }, periodTo: { $gt: window.from }
  }).select('invoiceNumber lineItems.assignment').lean();
  const billed = new Map();
  for (const invoice of already) for (const line of invoice.lineItems || []) billed.set(String(line.assignment), invoice.invoiceNumber);

  const lines = [];
  const skipped = [];
  for (const assignment of assignments) {
    const line = buildLine({ assignment, history: byAssignment.get(String(assignment._id)) || [], window, campaignClientRate: campaignRecord.clientRate, now: new Date() });
    if (!(line.days > 0)) continue;
    if (billed.has(String(assignment._id))) { skipped.push({ assignment: assignment._id, invoiceNumber: billed.get(String(assignment._id)) }); continue; }
    lines.push(line);
  }
  if (!lines.length) {
    const message = skipped.length
      ? `All running days in this period are already invoiced (${[...new Set(skipped.map((s) => s.invoiceNumber))].join(', ')})`
      : 'No billable running days in the selected period';
    throw Object.assign(new Error(message), { status: 422 });
  }
  const totals = computeInvoiceTotals({ lines, taxPercent, discount });
  return { client: campaignRecord.client, campaign: campaignRecord, window, lines, skipped, totals };
};

// POST /api/invoices/generate  { campaign, periodFrom, periodTo, taxPercent, discount, dueDate, issueDate, status, preview }
exports.generate = async (req, res, next) => {
  try {
    const { campaign, periodFrom, periodTo, taxPercent = 0, discount = 0, dueDate, issueDate, notes, preview = false } = req.body;
    const status = req.body.status || 'draft';
    if (!campaign || !mongoose.isValidObjectId(campaign)) return res.status(400).json({ success: false, message: 'A valid campaign is required' });
    if (!['draft', 'issued'].includes(status)) return res.status(400).json({ success: false, message: 'Generated invoices must be draft or issued' });
    const built = await buildCampaignInvoice({ campaign, from: periodFrom, to: periodTo, taxPercent, discount });
    const summary = { client: built.client, campaign: built.campaign._id, periodFrom: built.window.from, periodTo: new Date(built.window.to.getTime() - 1), lineItems: built.lines, ...built.totals, skipped: built.skipped };
    if (preview === true || preview === 'true') return res.json({ success: true, preview: true, data: summary });

    const issue = issueDate ? new Date(issueDate) : new Date();
    let item;
    for (let attempt = 0; attempt < 3 && !item; attempt++) {
      try {
        item = await Model.create({
          client: built.client, campaign: built.campaign._id,
          invoiceNumber: await nextInvoiceNumber(issue),
          issueDate: issue, dueDate: dueDate || undefined,
          periodFrom: built.window.from, periodTo: new Date(built.window.to.getTime() - 1),
          lineItems: built.lines, ...built.totals, notes, source: 'generated', status
        });
      } catch (error) { if (error.code !== 11000 || attempt === 2) throw error; }
    }
    await AuditLog.create({ user: req.user._id, action: 'invoice.generated', entity: 'ClientInvoice', entityId: String(item._id), after: { invoiceNumber: item.invoiceNumber, client: item.client, campaign: item.campaign, total: item.total, partnerCost: item.partnerCost, platformMargin: item.platformMargin, period: [item.periodFrom, item.periodTo] } });
    res.status(201).json({ success: true, data: item });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    next(error);
  }
};

exports.create = async (req, res, next) => {
  try {
    const { client, campaign, invoiceNumber, issueDate, dueDate, subtotal = 0, taxAmount = 0, discount = 0, notes, status = 'draft' } = req.body;
    const partnerCost = req.body.partnerCost == null || req.body.partnerCost === '' ? 0 : Number(req.body.partnerCost);
    if (!client) return res.status(400).json({ success: false, message: 'Client is required' });
    if (![subtotal, taxAmount, discount, partnerCost].every((v) => Number.isFinite(Number(v)) && Number(v) >= 0)) {
      return res.status(400).json({ success: false, message: 'Subtotal, tax, discount and partner cost must be non-negative numbers' });
    }
    if (!(await Client.exists({ _id: client }))) return res.status(404).json({ success: false, message: 'Client not found' });
    if (!['draft', 'issued'].includes(status)) return res.status(400).json({ success: false, message: 'New invoices must be draft or issued' });
    if (campaign) {
      const campaignRecord = await Campaign.findById(campaign).select('client');
      if (!campaignRecord || String(campaignRecord.client) !== String(client)) {
        return res.status(400).json({ success: false, message: 'Campaign does not belong to the selected client' });
      }
    }
    // The total is always derived, never trusted: subtotal - discount + tax.
    const net = round2(Number(subtotal) - Number(discount));
    if (net < 0) return res.status(400).json({ success: false, message: 'Discount cannot be more than the subtotal' });
    const total = round2(net + Number(taxAmount));
    if (req.body.total != null && req.body.total !== '' && Math.abs(Number(req.body.total) - total) > 0.01) {
      return res.status(400).json({ success: false, message: `Total must equal subtotal - discount + tax (${total})` });
    }
    const issue = issueDate ? new Date(issueDate) : new Date();
    const number = invoiceNumber?.trim() || await nextInvoiceNumber(issue);
    const item = await Model.create({
      client, campaign: campaign || undefined, invoiceNumber: number,
      issueDate: issue, dueDate: dueDate || undefined,
      subtotal: Number(subtotal), discount: Number(discount), taxAmount: Number(taxAmount), total,
      partnerCost, platformMargin: round2(net - partnerCost), notes, source: 'manual', status
    });
    await AuditLog.create({ user: req.user._id, action: 'invoice.created', entity: 'ClientInvoice', entityId: String(item._id), after: { invoiceNumber: item.invoiceNumber, client: item.client, total: item.total, partnerCost } });
    res.status(201).json({ success: true, data: item });
  } catch (error) { next(error); }
};

exports.getAll = async (req, res, next) => {
  try {
    await refreshOverdue();
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.client) filter.client = req.query.client;
    if (req.query.campaign) filter.campaign = req.query.campaign;
    if (isClientRole(req.user)) { filter.client = req.user.client; filter.status = req.query.status && req.query.status !== 'draft' ? req.query.status : { $ne: 'draft' }; }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items, total] = await Promise.all([
      Model.find(filter).select('-lineItems').populate('client', 'companyName clientId').populate('campaign', 'name campaignId').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success: true, data: items.map((item) => sanitizeForRole(req.user, item)), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
};

const loadScoped = async (req, populateLines = false) => {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  let query = Model.findById(req.params.id).populate('client', 'companyName clientId billingAddress gstin email').populate('campaign', 'name campaignId');
  if (populateLines) query = query.populate('lineItems.vehicle', 'registrationNumber vehicleId');
  const item = await query;
  if (!item) return null;
  if (isClientRole(req.user) && (String(item.client?._id || item.client) !== String(req.user.client) || item.status === 'draft')) return null;
  return item;
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await loadScoped(req, true);
    if (!item) return res.status(404).json({ success: false, message: 'Record not found' });
    res.json({ success: true, data: sanitizeForRole(req.user, item) });
  } catch (error) { next(error); }
};

// GET /api/invoices/summary  - billing position for the logged-in client (admin: ?client=<id>).
// Shows invoiced / paid / outstanding plus running days not yet invoiced, per campaign. Never includes partner cost.
exports.summary = async (req, res, next) => {
  try {
    const { getAccruedDetail } = require('../services/financeService');
    const clientId = isClientRole(req.user) ? req.user.client : req.query.client;
    if (!clientId || !mongoose.isValidObjectId(clientId)) return res.status(400).json({ success: false, message: 'A valid client is required' });
    await refreshOverdue();
    const [invoices, assignments] = await Promise.all([
      Model.find({ client: clientId, status: { $nin: ['draft', 'cancelled'] } }).select('campaign total amountPaid status lineItems.assignment lineItems.amount').lean(),
      getAccruedDetail({ client: clientId })
    ]);
    const billedAssignments = new Set();
    for (const invoice of invoices) for (const line of invoice.lineItems || []) billedAssignments.add(String(line.assignment));
    const byCampaign = new Map();
    const bucket = (id, name) => { const key = String(id || 'none'); if (!byCampaign.has(key)) byCampaign.set(key, { campaign: id || null, name: name || 'General', invoiced: 0, paid: 0, outstanding: 0, runningUnbilled: 0, activeDays: 0 }); return byCampaign.get(key); };
    for (const invoice of invoices) {
      const row = bucket(invoice.campaign, null);
      row.invoiced += invoice.total; row.paid += invoice.amountPaid; row.outstanding += Math.max(0, invoice.total - invoice.amountPaid);
    }
    for (const live of assignments) {
      const row = bucket(live.campaign?._id, live.campaign?.name);
      row.name = live.campaign?.name || row.name;
      row.activeDays += live.days;
      if (live.clientCharge != null && !billedAssignments.has(String(live.assignment))) row.runningUnbilled += live.clientCharge;
    }
    const campaigns = await Campaign.find({ _id: { $in: [...byCampaign.values()].map((r) => r.campaign).filter(Boolean) } }).select('name').lean();
    const names = new Map(campaigns.map((c) => [String(c._id), c.name]));
    const rows = [...byCampaign.values()].map((r) => ({ ...r, name: names.get(String(r.campaign)) || r.name, invoiced: round2(r.invoiced), paid: round2(r.paid), outstanding: round2(r.outstanding), runningUnbilled: round2(r.runningUnbilled), activeDays: round2(r.activeDays) }));
    const sum = (key) => round2(rows.reduce((t, r) => t + r[key], 0));
    res.json({ success: true, data: { invoiced: sum('invoiced'), paid: sum('paid'), outstanding: sum('outstanding'), runningUnbilled: sum('runningUnbilled'), campaigns: rows } });
  } catch (error) { next(error); }
};

// Draft -> issued. Only issued invoices can receive payments.
exports.issue = async (req, res, next) => {
  try {
    const dueDate = req.body.dueDate ? new Date(req.body.dueDate) : undefined;
    const item = await Model.findOneAndUpdate(
      { _id: req.params.id, status: 'draft' },
      { $set: { status: 'issued', issueDate: new Date(), ...(dueDate ? { dueDate } : {}) } },
      { new: true }
    );
    if (!item) return res.status(409).json({ success: false, message: 'Only draft invoices can be issued' });
    await AuditLog.create({ user: req.user._id, action: 'invoice.issued', entity: 'ClientInvoice', entityId: String(item._id), before: { status: 'draft' }, after: { status: 'issued', dueDate: item.dueDate } });
    res.json({ success: true, data: item });
  } catch (error) { next(error); }
};

// Cancelling frees the billed days for re-invoicing. Allowed only while nothing has been received.
exports.cancel = async (req, res, next) => {
  try {
    const reason = String(req.body.reason || '').trim();
    if (!reason) return res.status(400).json({ success: false, message: 'A cancellation reason is required' });
    const item = await Model.findOneAndUpdate(
      { _id: req.params.id, status: { $in: ['draft', 'issued', 'overdue'] }, amountPaid: 0 },
      { $set: { status: 'cancelled', cancelReason: reason } },
      { new: true }
    );
    if (!item) return res.status(409).json({ success: false, message: 'Only unpaid invoices can be cancelled; record a credit adjustment for paid invoices' });
    await AuditLog.create({ user: req.user._id, action: 'invoice.cancelled', entity: 'ClientInvoice', entityId: String(item._id), after: { reason } });
    res.json({ success: true, data: item });
  } catch (error) { next(error); }
};

// Printable invoice (HTML). Client users get the client-safe version without partner cost.
exports.printable = async (req, res, next) => {
  try {
    const item = await loadScoped(req, true);
    if (!item) return res.status(404).json({ success: false, message: 'Record not found' });
    const internal = !isClientRole(req.user);
    const rows = (item.lineItems || []).map((line, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(line.description || line.vehicle?.registrationNumber || 'Ad display')}</td><td class="r">${line.days}</td><td class="r">${money(line.dailyCharge)}</td><td class="r">${money(line.amount)}</td>${internal ? `<td class="r int">${money(line.partnerCost)}</td>` : ''}</tr>`).join('');
    const balance = Math.max(0, round2(item.total - item.amountPaid));
    const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-IN') : '-');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(item.invoiceNumber)}</title><style>
body{font-family:Arial,sans-serif;color:#1b2a41;margin:32px;font-size:13px}h1{margin:0;font-size:26px}.muted{color:#5b6b82}.top{display:flex;justify-content:space-between;margin-bottom:24px}
table{width:100%;border-collapse:collapse;margin-top:16px}th{background:#12263f;color:#fff;text-align:left;padding:8px}td{padding:8px;border-bottom:1px solid #dde4ee}.r{text-align:right}
.tot{margin-left:auto;width:320px;margin-top:16px}.tot div{display:flex;justify-content:space-between;padding:4px 0}.grand{font-weight:bold;font-size:16px;border-top:2px solid #12263f;margin-top:4px;padding-top:8px!important}
.int{background:#fff7e6}.box{border:1px dashed #c9a24b;background:#fff7e6;padding:10px;margin-top:20px}@media print{.noprint{display:none}}</style></head><body>
<div class="top"><div><h1>eVijay Ads</h1><div class="muted">Every Ride, A Moving Advertisement.</div></div><div class="r"><h2 style="margin:0">INVOICE</h2><div>${escapeHtml(item.invoiceNumber)}</div><div class="muted">Status: ${escapeHtml(item.status)}</div></div></div>
<div class="top"><div><strong>Bill to</strong><br>${escapeHtml(item.client?.companyName)}<br>${escapeHtml(item.client?.billingAddress)}<br>${item.client?.gstin ? `GSTIN: ${escapeHtml(item.client.gstin)}` : ''}</div>
<div class="r">Issue date: ${fmt(item.issueDate)}<br>Due date: ${fmt(item.dueDate)}<br>Campaign: ${escapeHtml(item.campaign?.name || '-')}<br>${item.periodFrom ? `Period: ${fmt(item.periodFrom)} - ${fmt(item.periodTo)}` : ''}</div></div>
${rows ? `<table><thead><tr><th>#</th><th>Description</th><th class="r">Days</th><th class="r">Rate / day</th><th class="r">Amount</th>${internal ? '<th class="r">Partner cost</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>` : ''}
<div class="tot"><div><span>Subtotal</span><span>${money(item.subtotal)}</span></div>${item.discount ? `<div><span>Discount</span><span>- ${money(item.discount)}</span></div>` : ''}<div><span>Tax${item.taxPercent ? ` (${item.taxPercent}%)` : ''}</span><span>${money(item.taxAmount)}</span></div><div class="grand"><span>Total</span><span>${money(item.total)}</span></div><div><span>Paid</span><span>${money(item.amountPaid)}</span></div><div><strong>Balance due</strong><strong>${money(balance)}</strong></div></div>
${internal ? `<div class="box"><strong>Internal - not for the client</strong><br>Partner cost: ${money(item.partnerCost)} &nbsp;|&nbsp; eVijay margin (before tax): ${money(item.platformMargin)}</div>` : ''}
${item.notes ? `<p class="muted">${escapeHtml(item.notes)}</p>` : ''}<p class="noprint"><button onclick="window.print()">Print / Save as PDF</button></p></body></html>`);
  } catch (error) { next(error); }
};

exports.remove = async (_req, res) => {
  res.status(405).json({ success: false, message: 'Invoices are immutable records and cannot be deleted; cancel the invoice instead' });
};
