const Model = require('../models/paymentModel');
const Invoice = require('../models/invoiceModel');
const AuditLog = require('../models/auditLogModel');

const syncInvoiceStatus = async (invoiceId) => {
  const invoice = await Invoice.findById(invoiceId).select('amountPaid total dueDate').lean();
  if (!invoice) return;
  const pastDue = invoice.dueDate && new Date(invoice.dueDate) < new Date();
  const status = invoice.amountPaid >= invoice.total
    ? 'paid'
    : pastDue ? 'overdue' : invoice.amountPaid > 0 ? 'part_paid' : 'issued';
  await Invoice.updateOne(
    { _id: invoiceId, amountPaid: invoice.amountPaid },
    { $set: { status } }
  );
};

exports.create = async (req, res, next) => {
  let createdPayment;
  let invoiceUpdated = false;
  try {
    const { client, invoice, amount, method, transactionReference } = req.body;
    const numericAmount = Number(amount);
    if (!client || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Client and a positive payment amount are required' });
    }
    if (invoice) {
      const invoiceRecord = await Invoice.findById(invoice).select('client total status');
      if (!invoiceRecord || String(invoiceRecord.client) !== String(client)) {
        return res.status(400).json({ success: false, message: 'Invoice does not belong to the selected client' });
      }
      if (!['issued', 'part_paid', 'overdue'].includes(invoiceRecord.status)) {
        return res.status(400).json({ success: false, message: 'Payments can only be recorded against issued invoices' });
      }
    }
    createdPayment = await Model.create({
      client,
      invoice: invoice || undefined,
      amount: numericAmount,
      method,
      transactionReference,
      receivedBy: req.user._id
    });
    if (invoice) {
      const updatedInvoice = await Invoice.findOneAndUpdate(
        { _id: invoice, client, $expr: { $lte: [{ $add: ['$amountPaid', numericAmount] }, '$total'] } },
        { $inc: { amountPaid: numericAmount } },
        { new: true }
      ).select('_id');
      if (!updatedInvoice) {
        await Model.findByIdAndDelete(createdPayment._id);
        return res.status(409).json({ success: false, message: 'Payment would exceed the invoice balance' });
      }
      invoiceUpdated = true;
      await syncInvoiceStatus(invoice);
    }
    await AuditLog.create({ user: req.user._id, action: 'payment.received', entity: 'ClientPayment', entityId: String(createdPayment._id), after: { client, invoice, amount: numericAmount, transactionReference } });
    res.status(201).json({ success:true, data:createdPayment });
  } catch (error) {
    if (createdPayment) {
      try {
        await Model.findByIdAndDelete(createdPayment._id);
        if (invoiceUpdated) {
          await Invoice.updateOne(
            { _id: invoice, amountPaid: { $gte: numericAmount } },
            { $inc: { amountPaid: -numericAmount } }
          );
          await syncInvoiceStatus(invoice);
        }
      } catch (rollbackError) {
        console.error('Payment rollback failed:', rollbackError);
      }
    }
    next(error);
  }
};

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.client) filter.client = req.query.client;
    if (req.query.invoice) filter.invoice = req.query.invoice;
    if (req.user && req.user.role.startsWith('client_')) filter.client = req.user.client;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).populate('client', 'companyName clientId').populate('invoice', 'invoiceNumber total').sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items, pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id).populate('client', 'companyName clientId').populate('invoice', 'invoiceNumber total');
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (req.user && req.user.role.startsWith('client_') && item.client && String(item.client._id || item.client) !== String(req.user.client)) return res.status(404).json({success:false,message:'Record not found'});
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.update = async (_req, res) => {
  res.status(405).json({ success: false, message: 'Payments are immutable records; record an adjustment instead' });
};

exports.remove = async (_req, res) => {
  res.status(405).json({ success: false, message: 'Payments are immutable records and cannot be deleted; record an adjustment or reversal instead' });
};
