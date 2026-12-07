const test = require('node:test');
const assert = require('node:assert/strict');
const calculateAssignmentEligibleDays = require('../utils/calculateAssignmentEligibleDays');

const event = (newStatus, changedAt) => ({ newStatus, changedAt: new Date(changedAt) });

test('calendar-day earnings count only dates with a running assignment', () => {
  const eligibleDays = calculateAssignmentEligibleDays(
    { earningPolicy: 'calendar_day' },
    [
      event('stopped', '2026-03-04T11:00:00.000Z'),
      event('running', '2026-03-04T10:00:00.000Z'),
      event('paused', '2026-03-02T10:00:00.000Z'),
      event('running', '2026-03-01T09:00:00.000Z'),
      event('scheduled', '2026-03-01T08:00:00.000Z'),
    ]
  );
  assert.equal(eligibleDays, 3);
});

test('partial-day earnings sum running intervals and exclude paused time', () => {
  const eligibleDays = calculateAssignmentEligibleDays(
    { earningPolicy: 'partial_day' },
    [
      event('running', '2026-03-01T00:00:00.000Z'),
      event('paused', '2026-03-01T06:00:00.000Z'),
      event('running', '2026-03-01T12:00:00.000Z'),
      event('stopped', '2026-03-01T18:00:00.000Z')
    ]
  );
  assert.equal(eligibleDays, 0.5);
});

test('open running intervals are capped at assignment end time', () => {
  const eligibleDays = calculateAssignmentEligibleDays(
    { earningPolicy: 'partial_day', endedAt: new Date('2026-03-01T12:00:00.000Z') },
    [event('running', '2026-03-01T00:00:00.000Z')],
    new Date('2026-03-02T00:00:00.000Z')
  );
  assert.equal(eligibleDays, 0.5);
});
