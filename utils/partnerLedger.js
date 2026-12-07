// Pure partner ledger maths. Earned comes from the earning ledger; what has left the business
// comes from PAID payouts only. Pending payouts are reserved so the same money is not paid twice.
const round2 = (n) => Number(Number(n).toFixed(2));
const earningNet = (earning) => round2(Number(earning.grossAmount || 0) + Number(earning.adjustments || 0));

const computePartnerBalance = ({ earnings = [], payouts = [] }) => {
  const earned = round2(earnings.reduce((sum, earning) => sum + earningNet(earning), 0));
  const paidOut = round2(payouts.filter((p) => p.status === 'paid').reduce((sum, p) => sum + Number(p.amount || 0), 0));
  const reserved = round2(payouts.filter((p) => p.status === 'pending').reduce((sum, p) => sum + Number(p.amount || 0), 0));
  const payable = round2(Math.max(0, earned - paidOut));
  return { earned, paidOut, reserved, payable, available: round2(Math.max(0, payable - reserved)) };
};

// FIFO: oldest earnings are settled first; an earning is "paid" only when fully covered.
const allocatePaidEarnings = (earnings, paidTotal) => {
  let remaining = round2(paidTotal);
  const paid = [];
  const ordered = [...earnings].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  for (const earning of ordered) {
    const net = earningNet(earning);
    if (net <= remaining) { paid.push(String(earning._id)); remaining = round2(remaining - net); } else break;
  }
  return paid;
};

module.exports = { computePartnerBalance, allocatePaidEarnings, earningNet };
