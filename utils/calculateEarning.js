module.exports = ({ eligibleDays, dailyRate }) => {
  const days = Number(eligibleDays);
  const rate = Number(dailyRate);
  if (!Number.isFinite(days) || days < 0 || !Number.isFinite(rate) || rate < 0) {
    throw new Error('eligibleDays and dailyRate must be non-negative numbers');
  }
  return Number((days * rate).toFixed(2));
};
