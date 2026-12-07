require('dotenv').config();
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const bcrypt = require('bcryptjs');

const mongoTestUri = process.env.MONGO_TEST_URI;

const mongoIdentity = (uri) => {
  const parsed = new URL(uri);
  const port = parsed.port || '27017';
  return `${parsed.hostname.toLowerCase()}:${port}${decodeURIComponent(parsed.pathname)}`;
};

test('replica-set acceptance: assignment integrity, tenant scope, GPS, installation, and earnings', {
  skip: mongoTestUri ? false : 'Set MONGO_TEST_URI to an isolated MongoDB replica-set database ending in _test'
}, async () => {
  const parsedUri = new URL(mongoTestUri);
  const databaseName = decodeURIComponent(parsedUri.pathname.replace(/^\/+/, '').split('/')[0] || '');
  assert.match(databaseName, /_test$/i, 'MONGO_TEST_URI database name must end in _test');
  if (process.env.MONGO_URI) {
    assert.notEqual(
      mongoIdentity(mongoTestUri),
      mongoIdentity(process.env.MONGO_URI),
      'MONGO_TEST_URI must identify a different host/database from MONGO_URI'
    );
  }

  process.env.MONGO_URI = mongoTestUri;
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.GPS_STALE_AFTER_MINUTES = '30';

  const mongoose = require('mongoose');
  const app = require('../app');
  const Client = require('../models/clientModel');
  const User = require('../models/userModel');
  const Partner = require('../models/partnerModel');
  const Campaign = require('../models/campaignModel');
  const Creative = require('../models/creativeModel');
  const Vehicle = require('../models/vehicleModel');
  const Assignment = require('../models/assignmentModel');
  const History = require('../models/adStatusHistoryModel');
  const Installation = require('../models/installationModel');
  const Earning = require('../models/earningModel');
  const GPSLocation = require('../models/gpsLocationModel');
  const AuditLog = require('../models/auditLogModel');
  const SupportTicket = require('../models/supportModel');
  const Invoice = require('../models/invoiceModel');
  const Payment = require('../models/paymentModel');
  const Payout = require('../models/payoutModel');
  const jwt = require('jsonwebtoken');

  let server;
  const createdIds = {
    client: [],
    partner: [],
    user: [],
    campaign: [],
    creative: [],
    vehicle: [],
    assignment: [],
    support: [],
    invoice: [],
    payment: [],
    payout: []
  };
  const uploadedFiles = [];
  const cleanup = async () => {
    const assignmentIds = createdIds.assignment;
    await Promise.all([
      Earning.deleteMany({ assignment: { $in: assignmentIds } }),
      SupportTicket.deleteMany({ _id: { $in: createdIds.support } }),
      Invoice.deleteMany({ _id: { $in: createdIds.invoice } }),
      Payment.deleteMany({ _id: { $in: createdIds.payment } }),
      Payout.deleteMany({ _id: { $in: createdIds.payout } }),
      Installation.deleteMany({ assignment: { $in: assignmentIds } }),
      History.deleteMany({ assignment: { $in: assignmentIds } }),
      GPSLocation.deleteMany({ vehicle: { $in: createdIds.vehicle } }),
      AuditLog.deleteMany({ user: { $in: createdIds.user } })
    ]);
    await Assignment.deleteMany({ _id: { $in: assignmentIds } });
    await Vehicle.deleteMany({ _id: { $in: createdIds.vehicle } });
    await Creative.deleteMany({ _id: { $in: createdIds.creative } });
    await Campaign.deleteMany({ _id: { $in: createdIds.campaign } });
    await User.deleteMany({ _id: { $in: createdIds.user } });
    await Partner.deleteMany({ _id: { $in: createdIds.partner } });
    await Client.deleteMany({ _id: { $in: createdIds.client } });
  };
  try {
    await mongoose.connect(mongoTestUri);
    const topologyType = mongoose.connection.getClient().topology.description.type;
    assert.match(topologyType, /ReplicaSet/, 'Acceptance tests require a MongoDB replica set');

    server = app.listen(0);
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    const runId = crypto.randomBytes(6).toString('hex');
    const suffix = (value) => `${value}_${runId}`;
    const tokenFor = (user) => jwt.sign({ id: String(user._id), role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });

    const request = async (method, path, token, body) => {
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      let requestBody;
      if (body instanceof FormData) {
        requestBody = body;
      } else if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        requestBody = JSON.stringify(body);
      }
      const response = await fetch(`${baseUrl}${path}`, { method, headers, body: requestBody });
      return { status: response.status, body: await response.json() };
    };

    const [clientA, clientB, inactiveClient] = await Client.create([
      { clientId: suffix('CLI_A'), companyName: suffix('Client A') },
      { clientId: suffix('CLI_B'), companyName: suffix('Client B') },
      { clientId: suffix('CLI_INACTIVE'), companyName: suffix('Inactive Client'), status: 'inactive' }
    ]);
    createdIds.client.push(clientA._id, clientB._id, inactiveClient._id);
    const [partnerA, partnerB] = await Partner.create([
      { partnerId: suffix('PAR_A'), name: 'Partner A', mobile: `+91${runId.slice(0, 10)}`, status: 'approved' },
      { partnerId: suffix('PAR_B'), name: 'Partner B', mobile: `+92${runId.slice(0, 10)}`, status: 'approved' }
    ]);
    createdIds.partner.push(partnerA._id, partnerB._id);
    const [clientUserA, clientUserB, partnerUserA, partnerUserB, operationsUser, financeUser, superAdmin] = await User.create([
      { name: 'Client A User', email: `${suffix('clienta')}@example.test`, password: 'test-only', role: 'client_owner', client: clientA._id },
      { name: 'Client B User', email: `${suffix('clientb')}@example.test`, password: 'test-only', role: 'client_owner', client: clientB._id },
      { name: 'Partner A User', email: `${suffix('partnera')}@example.test`, password: 'test-only', role: 'partner', partner: partnerA._id },
      { name: 'Partner B User', email: `${suffix('partnerb')}@example.test`, password: 'test-only', role: 'partner', partner: partnerB._id },
      { name: 'Operations User', email: `${suffix('operations')}@example.test`, password: 'test-only', role: 'operations_admin' },
      { name: 'Finance User', email: `${suffix('finance')}@example.test`, password: 'test-only', role: 'finance_admin' },
      { name: 'Super Admin', email: `${suffix('superadmin')}@example.test`, password: 'test-only', role: 'super_admin' }
    ]);
    createdIds.user.push(clientUserA._id, clientUserB._id, partnerUserA._id, partnerUserB._id, operationsUser._id, financeUser._id, superAdmin._id);
    partnerA.user = partnerUserA._id;
    partnerB.user = partnerUserB._id;
    await Promise.all([partnerA.save(), partnerB.save()]);

    const updatedClientName = suffix('Client A Updated');
    const adminClientUpdate = await request('PUT', `/clients/${clientA._id}`, tokenFor(operationsUser), {
      companyName: updatedClientName,
      email: `contact-${runId}@example.test`,
      mobile: `+1415${runId}`
    });
    assert.equal(adminClientUpdate.status, 200);
    const clientPortalAccount = await request('GET', `/clients/${clientA._id}`, tokenFor(clientUserA));
    assert.equal(clientPortalAccount.status, 200);
    assert.equal(clientPortalAccount.body.data.companyName, updatedClientName, 'Client portal must read current admin-managed company data');
    assert.equal(clientPortalAccount.body.data.email, `contact-${runId}@example.test`);

    const updatedPartnerName = `Partner A Updated ${runId}`;
    const adminPartnerUpdate = await request('PUT', `/partners/${partnerA._id}`, tokenFor(operationsUser), {
      name: updatedPartnerName,
      mobile: `+9198${runId}`,
      status: 'approved'
    });
    assert.equal(adminPartnerUpdate.status, 200);
    const partnerPortalAccount = await request('GET', '/partners', tokenFor(partnerUserA));
    assert.equal(partnerPortalAccount.status, 200);
    assert.equal(partnerPortalAccount.body.data[0].name, updatedPartnerName, 'Partner portal must read current admin-managed partner data');

    const [campaignA, campaignB] = await Campaign.create([
      { campaignId: suffix('CAM_A'), client: clientA._id, name: 'Campaign A', status: 'active' },
      { campaignId: suffix('CAM_B'), client: clientB._id, name: 'Campaign B', status: 'active' }
    ]);
    createdIds.campaign.push(campaignA._id, campaignB._id);
    const [creativeA, creativeB] = await Creative.create([
      { campaign: campaignA._id, title: 'Creative A', isActive: true },
      { campaign: campaignB._id, title: 'Creative B', isActive: true }
    ]);
    createdIds.creative.push(creativeA._id, creativeB._id);
    const [clientCampaignOptions, campaignCreativeOptions] = await Promise.all([
      request('GET', `/campaigns?client=${clientA._id}`, tokenFor(operationsUser)),
      request('GET', `/creatives?campaign=${campaignA._id}`, tokenFor(operationsUser))
    ]);
    assert.deepEqual(clientCampaignOptions.body.data.map((item) => String(item.client._id || item.client)), [String(clientA._id)]);
    assert.deepEqual(campaignCreativeOptions.body.data.map((item) => String(item.campaign._id || item.campaign)), [String(campaignA._id)]);
    const [vehicleA1, vehicleA2, vehicleB] = await Vehicle.create([
      { vehicleId: suffix('VH_A1').toUpperCase(), registrationNumber: suffix('A1'), partner: partnerA._id, status: 'available' },
      { vehicleId: suffix('VH_A2').toUpperCase(), registrationNumber: suffix('A2'), partner: partnerA._id, status: 'available' },
      { vehicleId: suffix('VH_B').toUpperCase(), registrationNumber: suffix('B1'), partner: partnerB._id, status: 'available' }
    ]);
    createdIds.vehicle.push(vehicleA1._id, vehicleA2._id, vehicleB._id);

    const startAt = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();
    const plannedEndAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const assignmentPayload = {
      client: String(clientA._id),
      campaign: String(campaignA._id),
      creative: String(creativeA._id),
      vehicles: [String(vehicleA1._id), String(vehicleA2._id)],
      startAt,
      plannedEndAt,
      partnerDailyRate: 100,
      earningPolicy: 'partial_day'
    };
    const assignmentWithoutCreative = await request('POST', '/assignments', tokenFor(operationsUser), {
      ...assignmentPayload,
      creative: undefined
    });
    assert.equal(assignmentWithoutCreative.status, 400);
    assert.match(assignmentWithoutCreative.body.message, /active creative/i);
    const created = await request('POST', '/assignments', tokenFor(operationsUser), assignmentPayload);
    assert.equal(created.status, 201);
    assert.equal(created.body.count, 2, 'Bulk assignment must create one assignment per vehicle');
    const [assignmentA1, assignmentA2] = created.body.data;
    createdIds.assignment.push(assignmentA1._id, assignmentA2._id);

    await Vehicle.updateOne({ _id: vehicleA1._id }, { $set: { status: 'available' } });
    const overlap = await request('POST', '/assignments', tokenFor(operationsUser), {
      ...assignmentPayload,
      vehicles: [String(vehicleA1._id)]
    });
    assert.equal(overlap.status, 409, 'Overlapping dates must be rejected even if a vehicle status is stale');
    assert.equal(await Assignment.countDocuments({ client: clientA._id }), 2, 'Rejected overlap must not leave a partial assignment');
    await Vehicle.updateOne({ _id: vehicleA1._id }, { $set: { status: 'assigned' } });

    const assignmentBResponse = await request('POST', '/assignments', tokenFor(operationsUser), {
      client: String(clientB._id),
      campaign: String(campaignB._id),
      creative: String(creativeB._id),
      vehicles: [String(vehicleB._id)],
      startAt,
      plannedEndAt,
      partnerDailyRate: 90,
      earningPolicy: 'partial_day'
    });
    assert.equal(assignmentBResponse.status, 201);
    const assignmentB = assignmentBResponse.body.data[0];
    createdIds.assignment.push(assignmentB._id);

    const [clientAView, clientBView, partnerAVehicles, partnerBVehicles] = await Promise.all([
      request('GET', '/assignments', tokenFor(clientUserA)),
      request('GET', '/assignments', tokenFor(clientUserB)),
      request('GET', '/vehicles', tokenFor(partnerUserA)),
      request('GET', '/vehicles', tokenFor(partnerUserB))
    ]);
    assert.deepEqual(clientAView.body.data.map((item) => item.client._id || item.client).sort(), [String(clientA._id), String(clientA._id)]);
    assert.deepEqual(clientBView.body.data.map((item) => item.client._id || item.client), [String(clientB._id)]);
    assert.equal(partnerAVehicles.body.data.length, 2, 'Partner A must only see its own vehicles');
    assert.equal(partnerBVehicles.body.data.length, 1, 'Partner B must only see its own vehicles');
    assert.ok(partnerAVehicles.body.data.every((item) => String(item.partner._id || item.partner) === String(partnerA._id)));

    const startAssignment = await request('PATCH', `/assignments/${assignmentA1._id}/status`, tokenFor(operationsUser), {
      status: 'running',
      reason: 'Acceptance test start'
    });
    assert.equal(startAssignment.status, 200);
    await History.updateOne(
      { assignment: assignmentA1._id, newStatus: 'scheduled' },
      { $set: { changedAt: new Date(Date.now() - 26 * 60 * 60 * 1000) } }
    );
    await History.updateOne(
      { assignment: assignmentA1._id, newStatus: 'running' },
      { $set: { changedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) } }
    );
    const ownGps = await request('POST', '/gps', tokenFor(partnerUserA), {
      vehicleId: vehicleA1.vehicleId,
      latitude: 28.6139,
      longitude: 77.209,
      accuracy: 10
    });
    assert.equal(ownGps.status, 201, ownGps.body.message || 'Partner GPS upload for its running vehicle must succeed');
    const foreignGps = await request('POST', '/gps', tokenFor(partnerUserA), {
      vehicleId: vehicleB.vehicleId,
      latitude: 28.6139,
      longitude: 77.209
    });
    assert.equal(foreignGps.status, 403, 'Partner GPS upload for another partner vehicle must fail');
    const [clientAGps, clientBForeignGps] = await Promise.all([
      request('GET', `/gps?vehicle=${vehicleA1._id}`, tokenFor(clientUserA)),
      request('GET', `/gps?vehicle=${vehicleA1._id}`, tokenFor(clientUserB))
    ]);
    assert.equal(clientAGps.status, 200);
    assert.equal(clientAGps.body.data.length, 1, 'Client A must see GPS only during its assignment');
    assert.equal(clientBForeignGps.status, 404, 'Client B must not query another client vehicle GPS');

    const freshBefore = new Date(Date.now() - 31 * 60 * 1000);
    await Vehicle.updateOne({ _id: vehicleA1._id }, { $set: { gpsStatus: 'online', lastGpsAt: freshBefore } });
    const refreshGpsFreshness = require('../services/gpsFreshnessService');
    await refreshGpsFreshness(new Date());
    assert.equal((await Vehicle.findById(vehicleA1._id)).gpsStatus, 'stale');
    await Vehicle.updateOne({ _id: vehicleA1._id }, { $set: { gpsStatus: 'stale', lastGpsAt: new Date() } });
    await refreshGpsFreshness(new Date());
    assert.equal((await Vehicle.findById(vehicleA1._id)).gpsStatus, 'online');

    const foreignEvidence = new FormData();
    foreignEvidence.append('assignment', String(assignmentA1._id));
    foreignEvidence.append('workType', 'installation');
    foreignEvidence.append('latitude', '28.6139');
    foreignEvidence.append('longitude', '77.209');
    const deniedEvidence = await request('POST', '/installation', tokenFor(partnerUserB), foreignEvidence);
    assert.equal(deniedEvidence.status, 404, 'Partner must not submit evidence for another partner assignment');

    const partnerEvidence = new FormData();
    partnerEvidence.append('assignment', String(assignmentA1._id));
    partnerEvidence.append('workType', 'installation');
    partnerEvidence.append('latitude', '28.6139');
    partnerEvidence.append('longitude', '77.209');
    partnerEvidence.append('photo', new Blob([
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=', 'base64')
    ], { type: 'image/png' }), 'installation.png');
    const evidenceResponse = await request('POST', '/installation', tokenFor(partnerUserA), partnerEvidence);
    assert.equal(evidenceResponse.status, 201);
    const evidence = evidenceResponse.body.data;
    uploadedFiles.push(path.join(__dirname, '..', 'uploads', path.basename(evidence.photoUrl)));
    const [partnerAEvidence, partnerBEvidence] = await Promise.all([
      request('GET', '/installation', tokenFor(partnerUserA)),
      request('GET', '/installation', tokenFor(partnerUserB))
    ]);
    assert.ok(partnerAEvidence.body.data.some((item) => String(item._id) === String(evidence._id)));
    assert.equal(partnerBEvidence.body.data.length, 0, 'Installation evidence must be partner-scoped');
    const reviewed = await request('PUT', `/installation/${evidence._id}`, tokenFor(operationsUser), {
      reviewStatus: 'approved',
      reviewNotes: 'Acceptance approval'
    });
    assert.equal(reviewed.status, 200);
    assert.equal(reviewed.body.data.reviewStatus, 'approved');

    for (const [status, reason] of [
      ['paused', 'Acceptance pause'],
      ['running', 'Acceptance resume'],
      ['stopped', 'Acceptance stop']
    ]) {
      const transition = await request('PATCH', `/assignments/${assignmentA1._id}/status`, tokenFor(operationsUser), { status, reason });
      assert.equal(transition.status, 200);
    }

    const financeToken = tokenFor(financeUser);
    const stopUnverifiedAssignment = await request('PATCH', `/assignments/${assignmentA2._id}/status`, tokenFor(operationsUser), {
      status: 'stopped',
      reason: 'Acceptance stop without installation evidence'
    });
    assert.equal(stopUnverifiedAssignment.status, 200);
    const earningWithoutApprovedEvidence = await request('POST', '/earnings', financeToken, {
      assignment: String(assignmentA2._id),
      adjustments: 0
    });
    assert.equal(earningWithoutApprovedEvidence.status, 409, 'Earnings require approved installation evidence');
    const forgedDays = await request('POST', '/earnings', financeToken, {
      assignment: String(assignmentA1._id),
      eligibleDays: 99
    });
    assert.equal(forgedDays.status, 400, 'Finance cannot provide its own eligible-day total');
    const earningRequests = await Promise.all([0, 1].map(() => request('POST', '/earnings', financeToken, {
      assignment: String(assignmentA1._id),
      adjustments: 0
    })));
    assert.deepEqual(earningRequests.map((item) => item.status).sort(), [201, 409], 'Concurrent finalization must create one ledger entry');
    const earning = earningRequests.find((item) => item.status === 201);
    assert.ok(earning.body.data.eligibleDays > 0, 'Eligible days must be calculated from status history');
    assert.equal(earning.body.data.dailyRate, 100);
    assert.equal(await Earning.countDocuments({ assignment: assignmentA1._id }), 1);
    assert.ok(await Assignment.findById(assignmentA1._id).select('earningGeneratedAt'));
    assert.ok(await Assignment.findById(assignmentA2._id));
    assert.ok(await Earning.exists({ assignment: assignmentA1._id }));
    const [partnerAEarnings, partnerBEarnings] = await Promise.all([
      request('GET', '/earnings', tokenFor(partnerUserA)),
      request('GET', '/earnings', tokenFor(partnerUserB))
    ]);
    assert.equal(partnerAEarnings.body.data.length, 1);
    assert.equal(partnerBEarnings.body.data.length, 0, "Partners must not see each other's earnings");

    const [invoiceA, invoiceB] = await Invoice.create([
      { client: clientA._id, campaign: campaignA._id, invoiceNumber: suffix('INV_A'), total: 1200, amountPaid: 300, status: 'part_paid' },
      { client: clientB._id, campaign: campaignB._id, invoiceNumber: suffix('INV_B'), total: 400, amountPaid: 0, status: 'issued' }
    ]);
    createdIds.invoice.push(invoiceA._id, invoiceB._id);
    const receipt = await Payment.create({
      client: clientA._id,
      invoice: invoiceA._id,
      amount: 300,
      method: 'test',
      transactionReference: suffix('RECEIPT'),
      receivedBy: operationsUser._id
    });
    createdIds.payment.push(receipt._id);
    const [payoutA, payoutB] = await Payout.create([
      { partner: partnerA._id, amount: 100, method: 'test', transactionReference: suffix('PAID'), status: 'paid', paidAt: new Date(), recordedBy: financeUser._id },
      { partner: partnerB._id, amount: 40, status: 'pending', recordedBy: financeUser._id }
    ]);
    createdIds.payout.push(payoutA._id, payoutB._id);
    const [ticketA, ticketB] = await SupportTicket.create([
      { ticketNumber: suffix('TKT_A'), createdBy: partnerUserA._id, partner: partnerA._id, category: 'gps_issue', subject: 'GPS check A' },
      { ticketNumber: suffix('TKT_B'), createdBy: partnerUserB._id, partner: partnerB._id, category: 'payment_query', subject: 'Payout check B' }
    ]);
    createdIds.support.push(ticketA._id, ticketB._id);

    const [clientACampaigns, clientBCampaigns, clientAInvoices, clientBInvoices] = await Promise.all([
      request('GET', '/campaigns', tokenFor(clientUserA)),
      request('GET', '/campaigns', tokenFor(clientUserB)),
      request('GET', '/invoices', tokenFor(clientUserA)),
      request('GET', '/invoices', tokenFor(clientUserB))
    ]);
    assert.equal(clientACampaigns.body.data.length, 1, 'Client A must see only its own campaign');
    assert.equal(clientBCampaigns.body.data.length, 1, 'Client B must see only its own campaign');
    assert.deepEqual(clientAInvoices.body.data.map((item) => item.invoiceNumber), [invoiceA.invoiceNumber]);
    assert.deepEqual(clientBInvoices.body.data.map((item) => item.invoiceNumber), [invoiceB.invoiceNumber]);

    const [partnerAPayouts, partnerBPayouts, partnerATickets, partnerBTickets] = await Promise.all([
      request('GET', '/payouts', tokenFor(partnerUserA)),
      request('GET', '/payouts', tokenFor(partnerUserB)),
      request('GET', '/support', tokenFor(partnerUserA)),
      request('GET', '/support', tokenFor(partnerUserB))
    ]);
    assert.deepEqual(partnerAPayouts.body.data.map((item) => String(item._id)), [String(payoutA._id)]);
    assert.deepEqual(partnerBPayouts.body.data.map((item) => String(item._id)), [String(payoutB._id)]);
    assert.deepEqual(partnerATickets.body.data.map((item) => String(item._id)), [String(ticketA._id)]);
    assert.deepEqual(partnerBTickets.body.data.map((item) => String(item._id)), [String(ticketB._id)]);

    const adminDashboard = await request('GET', '/reports/dashboard', tokenFor(superAdmin));
    assert.equal(adminDashboard.status, 200);
    assert.equal(adminDashboard.body.data.clients, 3);
    assert.equal(adminDashboard.body.data.activeClients, 2);
    assert.equal(adminDashboard.body.data.inactiveClients, 1);
    assert.equal(adminDashboard.body.data.partners, 2);
    assert.equal(adminDashboard.body.data.assignedVehicles, 1);
    assert.equal(adminDashboard.body.data.runningAssignments, 0);
    assert.equal(adminDashboard.body.data.stoppedAssignments, 2);
    assert.equal(adminDashboard.body.data.noCurrentAdVehicles, 2);
    assert.equal(adminDashboard.body.data.activeCampaigns, 2);
    assert.equal(adminDashboard.body.data.campaignRevenue, 1600);
    assert.equal(adminDashboard.body.data.clientOutstanding, 1300);
    assert.equal(adminDashboard.body.data.clientReceipts, 300);
    assert.equal(adminDashboard.body.data.partnerPayoutsMade, 100);
    assert.equal(adminDashboard.body.data.openTickets, 2);
    assert.equal(
      adminDashboard.body.data.partnerPayable,
      earning.body.data.grossAmount + earning.body.data.adjustments,
      'Admin payable total must match the assignment earnings ledger'
    );

    const testPasswordHash = await bcrypt.hash('test-only', 12);
    await User.updateMany(
      { _id: { $in: [operationsUser._id, clientUserA._id, partnerUserA._id] } },
      { $set: { password: testPasswordHash } }
    );

    const rejectedCredentialChange = await request('PATCH', '/auth/me/credentials', tokenFor(clientUserA), {
      currentPassword: 'wrong-password',
      email: `updated-${suffix('clienta')}@example.test`
    });
    assert.equal(rejectedCredentialChange.status, 401, 'Credential changes must verify the current password');

    const invalidEmail = await request('PATCH', '/auth/me/credentials', tokenFor(clientUserA), {
      currentPassword: 'test-only',
      email: 'not-an-email'
    });
    assert.equal(invalidEmail.status, 400, 'Credential changes must validate email addresses');

    const updatedClientEmail = `updated-${suffix('clienta')}@example.test`;
    const clientCredentialUpdate = await request('PATCH', '/auth/me/credentials', tokenFor(clientUserA), {
      currentPassword: 'test-only',
      email: updatedClientEmail
    });
    assert.equal(clientCredentialUpdate.status, 200);
    assert.equal(clientCredentialUpdate.body.user.email, updatedClientEmail);
    assert.ok(clientCredentialUpdate.body.token);
    const unchangedOperationsAccount = await request('GET', '/auth/me', tokenFor(operationsUser));
    assert.equal(unchangedOperationsAccount.body.user.email, operationsUser.email, 'Changing a client email must not affect an admin account');

    const duplicateEmail = await request('PATCH', '/auth/me/credentials', clientCredentialUpdate.body.token, {
      currentPassword: 'test-only',
      email: partnerUserA.email
    });
    assert.equal(duplicateEmail.status, 409, 'An email already owned by another user must not be accepted');
    assert.equal((await request('POST', '/auth/login', null, {
      email: clientUserA.email,
      password: 'test-only'
    })).status, 401);
    assert.equal((await request('POST', '/auth/login', null, {
      email: updatedClientEmail,
      password: 'test-only'
    })).status, 200, 'Client users must be able to sign in with their updated email');

    const updatedPartnerPassword = `partner-${runId}-new`;
    const partnerCredentialUpdate = await request('PATCH', '/auth/me/credentials', tokenFor(partnerUserA), {
      currentPassword: 'test-only',
      newPassword: updatedPartnerPassword,
      confirmPassword: updatedPartnerPassword
    });
    assert.equal(partnerCredentialUpdate.status, 200);
    assert.equal((await request('GET', '/auth/me', tokenFor(partnerUserA))).status, 401, 'Password change must invalidate existing sessions');
    assert.equal((await request('GET', '/auth/me', partnerCredentialUpdate.body.token)).status, 200, 'Password change must return a fresh session');
    assert.equal((await request('POST', '/auth/login', null, {
      email: partnerUserA.email,
      password: 'test-only'
    })).status, 401);
    assert.equal((await request('POST', '/auth/login', null, {
      email: partnerUserA.email,
      password: updatedPartnerPassword
    })).status, 200, 'Partners must be able to sign in with their updated password');

    const updatedAdminEmail = `updated-${suffix('operations')}@example.test`;
    const updatedAdminPassword = `admin-${runId}-new`;
    const adminCredentialUpdate = await request('PATCH', '/auth/me/credentials', tokenFor(operationsUser), {
      currentPassword: 'test-only',
      email: updatedAdminEmail,
      newPassword: updatedAdminPassword,
      confirmPassword: updatedAdminPassword
    });
    assert.equal(adminCredentialUpdate.status, 200);
    assert.equal(adminCredentialUpdate.body.user.email, updatedAdminEmail);
    assert.equal((await request('POST', '/auth/login', null, {
      email: updatedAdminEmail,
      password: updatedAdminPassword
    })).status, 200, 'Admin users must be able to update both email and password');

    const deniedPartnerProfileEdit = await request('PATCH', '/auth/me/profile', tokenFor(partnerUserB), {
      name: 'Unauthorized profile edit',
      mobile: ''
    });
    assert.equal(deniedPartnerProfileEdit.status, 403, 'Partner accounts must not use the admin or client profile endpoint');

    const adminProfileForm = new FormData();
    adminProfileForm.append('name', 'Updated Operations Admin');
    adminProfileForm.append('mobile', `+1202${runId}`);
    adminProfileForm.append('photo', new Blob([
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=', 'base64')
    ], { type: 'image/png' }), 'admin-profile.png');
    const adminProfileUpdate = await request('PATCH', '/auth/me/profile', adminCredentialUpdate.body.token, adminProfileForm);
    assert.equal(adminProfileUpdate.status, 200);
    assert.equal(adminProfileUpdate.body.data.name, 'Updated Operations Admin');
    assert.match(adminProfileUpdate.body.data.photo, /^\/uploads\/.+\.png$/);
    uploadedFiles.push(path.join(__dirname, '..', 'uploads', path.basename(adminProfileUpdate.body.data.photo)));

    const clientProfileMobile = `+1408${runId}`;
    const duplicateClientMobile = await request('PATCH', '/auth/me/profile', tokenFor(clientUserB), {
      name: 'Client B User',
      mobile: clientProfileMobile
    });
    assert.equal(duplicateClientMobile.status, 200);
    const duplicateMobileAttempt = await request('PATCH', '/auth/me/profile', tokenFor(clientUserA), {
      name: 'Client A User',
      mobile: clientProfileMobile
    });
    assert.equal(duplicateMobileAttempt.status, 409, 'Client profile updates must reject another account mobile number');

    const clientProfileForm = new FormData();
    clientProfileForm.append('name', 'Updated Client Profile');
    clientProfileForm.append('mobile', `+9190${runId}`);
    clientProfileForm.append('photo', new Blob([
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=', 'base64')
    ], { type: 'image/png' }), 'client-profile.png');
    const clientProfileResponse = await request('PATCH', '/auth/me/profile', tokenFor(clientUserA), clientProfileForm);
    assert.equal(clientProfileResponse.status, 200, clientProfileResponse.body.message);
    assert.equal(clientProfileResponse.body.data.name, 'Updated Client Profile');
    assert.equal(clientProfileResponse.body.data.mobile, `+9190${runId}`);
    assert.match(clientProfileResponse.body.data.photo, /^\/uploads\/.+\.png$/);
    uploadedFiles.push(path.join(__dirname, '..', 'uploads', path.basename(clientProfileResponse.body.data.photo)));
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState) {
      await cleanup();
      await mongoose.disconnect();
    }
    await Promise.all(uploadedFiles.map(async (filePath) => {
      try {
        await fs.unlink(filePath);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }));
  }
});
