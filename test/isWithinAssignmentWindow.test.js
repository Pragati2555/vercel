const test = require('node:test');
const assert = require('node:assert/strict');
const isWithinAssignmentWindow = require('../utils/isWithinAssignmentWindow');

const now = new Date('2025-03-10T12:00:00.000Z');

test('allows an assignment within its scheduled window', () => {
  assert.equal(isWithinAssignmentWindow({
    startAt: '2025-03-10T10:00:00.000Z',
    plannedEndAt: '2025-03-10T14:00:00.000Z'
  }, now), true);
});

test('rejects assignments before start or after an end boundary', () => {
  assert.equal(isWithinAssignmentWindow({ startAt: '2025-03-10T13:00:00.000Z' }, now), false);
  assert.equal(isWithinAssignmentWindow({
    startAt: '2025-03-10T10:00:00.000Z',
    plannedEndAt: '2025-03-10T11:00:00.000Z'
  }, now), false);
  assert.equal(isWithinAssignmentWindow({
    startAt: '2025-03-10T10:00:00.000Z',
    endedAt: '2025-03-10T11:00:00.000Z'
  }, now), false);
});

test('allows an assignment without a planned end date', () => {
  assert.equal(isWithinAssignmentWindow({ startAt: '2025-03-10T10:00:00.000Z' }, now), true);
});
