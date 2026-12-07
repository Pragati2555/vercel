const mongoose = require('mongoose');
const Model = require('../models/creativeModel');
const Campaign = require('../models/campaignModel');

const FIELDS = ['title', 'fileUrl', 'previewUrl', 'version', 'printDetails', 'isActive'];
const pick = (body) => Object.fromEntries(FIELDS.filter((f) => Object.prototype.hasOwnProperty.call(body, f)).map((f) => [f, body[f]]));

exports.create = async (req, res, next) => {
  try {
    const { campaign } = req.body;
    if (!campaign || !mongoose.isValidObjectId(campaign) || !(await Campaign.exists({ _id: campaign }))) {
      return res.status(400).json({ success: false, message: 'A valid campaign is required for a creative' });
    }
    const data = pick(req.body);
    if (!data.title || !String(data.title).trim()) return res.status(400).json({ success: false, message: 'Creative title is required' });
    const item = await Model.create({ ...data, campaign });
    res.status(201).json({ success:true, data:item });
  } catch (error) { next(error); }
};

// Creatives belong to a campaign, which belongs to one client; tenant scope goes through the campaign.
const clientCampaignIds = (user) => Campaign.find({ client: user.client }).distinct('_id');

exports.getAll = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.campaign) filter.campaign = req.query.campaign;
    if (req.query.status === 'active') filter.isActive = true;
    if (req.user.role.startsWith('client_')) {
      const ids = await clientCampaignIds(req.user);
      filter.campaign = req.query.campaign ? { $in: ids.filter((id) => String(id) === String(req.query.campaign)) } : { $in: ids };
    }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const [items,total] = await Promise.all([
      Model.find(filter).populate('campaign', 'name campaignId').sort({ createdAt:-1 }).skip((page-1)*limit).limit(limit),
      Model.countDocuments(filter)
    ]);
    res.json({ success:true, data:items, pagination:{ page, limit, total, pages:Math.ceil(total/limit) } });
  } catch (error) { next(error); }
};

exports.getOne = async (req, res, next) => {
  try {
    const item = await Model.findById(req.params.id).populate('campaign', 'name campaignId client');
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    if (req.user.role.startsWith('client_') && String(item.campaign?.client) !== String(req.user.client)) return res.status(404).json({success:false,message:'Record not found'});
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.update = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndUpdate(req.params.id, pick(req.body), { new:true, runValidators:true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    res.json({ success:true, data:item });
  } catch (error) { next(error); }
};

exports.remove = async (req, res, next) => {
  try {
    const item = await Model.findByIdAndUpdate(req.params.id, { isActive: false }, { new: true });
    if (!item) return res.status(404).json({ success:false, message:'Record not found' });
    res.json({ success:true, message:'Creative archived; assignment history retained' });
  } catch (error) { next(error); }
};
