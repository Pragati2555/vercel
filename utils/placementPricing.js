// Placement-based pricing: the daily charge depends on where the Stepney cover/ad sits on the vehicle.
// Override the defaults with PLACEMENT_RATES='{"back":100,"side":75,"front":50,"under":50}'.
const DEFAULT_RATES = { back: 100, side: 75, front: 50, under: 50 };
const PLACEMENTS = Object.keys(DEFAULT_RATES);
const PAYMENT_MODES = ['rate_card', 'custom_rate'];
const DEFAULT_PARTNER_SHARE = 60;

const round2 = (n) => Number(Number(n).toFixed(2));

const getRateCard = () => {
  if (!process.env.PLACEMENT_RATES) return { ...DEFAULT_RATES };
  try {
    const parsed = JSON.parse(process.env.PLACEMENT_RATES);
    const card = { ...DEFAULT_RATES };
    for (const key of PLACEMENTS) if (Number.isFinite(Number(parsed[key])) && Number(parsed[key]) >= 0) card[key] = Number(parsed[key]);
    return card;
  } catch {
    return { ...DEFAULT_RATES };
  }
};

const getDefaultPartnerShare = () => {
  const value = Number(process.env.DEFAULT_PARTNER_SHARE_PERCENT);
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : DEFAULT_PARTNER_SHARE;
};

// Returns the pricing snapshot stored on an assignment. Throws Error with .status = 400 on bad input.
const computePricing = ({ placement, paymentMode = 'rate_card', customDailyCharge, partnerSharePercent } = {}) => {
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  if (!PLACEMENTS.includes(placement)) throw bad(`placement must be one of: ${PLACEMENTS.join(', ')}`);
  if (!PAYMENT_MODES.includes(paymentMode)) throw bad(`paymentMode must be one of: ${PAYMENT_MODES.join(', ')}`);
  let clientDailyCharge = getRateCard()[placement];
  if (paymentMode === 'custom_rate') {
    clientDailyCharge = Number(customDailyCharge);
    if (!Number.isFinite(clientDailyCharge) || clientDailyCharge < 0) throw bad('customDailyCharge must be a non-negative number for custom_rate');
  }
  const partnerShare = partnerSharePercent == null || partnerSharePercent === '' ? getDefaultPartnerShare() : Number(partnerSharePercent);
  if (!Number.isFinite(partnerShare) || partnerShare < 0 || partnerShare > 100) throw bad('partnerSharePercent must be between 0 and 100');
  const partnerDailyRate = round2(clientDailyCharge * partnerShare / 100);
  return {
    placement,
    paymentMode,
    clientDailyCharge: round2(clientDailyCharge),
    partnerSharePercent: partnerShare,
    platformSharePercent: round2(100 - partnerShare),
    partnerDailyRate,
    platformDailyAmount: round2(clientDailyCharge - partnerDailyRate)
  };
};

// Splits the total for the eligible days; partner + platform always add up to the client charge.
const computeSplit = ({ eligibleDays, clientDailyCharge, partnerSharePercent }) => {
  const days = Number(eligibleDays);
  const clientCharge = round2(days * Number(clientDailyCharge));
  const partnerAmount = round2(clientCharge * Number(partnerSharePercent) / 100);
  return { clientCharge, partnerAmount, platformAmount: round2(clientCharge - partnerAmount) };
};

module.exports = { PLACEMENTS, PAYMENT_MODES, getRateCard, computePricing, computeSplit };
