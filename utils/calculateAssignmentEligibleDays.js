const DAY_MS = 24 * 60 * 60 * 1000;

// options.from / options.to (Date, `to` exclusive) restrict the count to a billing window.
module.exports = (assignment, history, now = new Date(), options = {}) => {
  const events = [...history].sort((first, second) =>
    new Date(first.changedAt || first.createdAt).getTime() - new Date(second.changedAt || second.createdAt).getTime()
  );
  const runningIntervals = [];
  let runningSince = null;

  for (const event of events) {
    const changedAt = new Date(event.changedAt || event.createdAt);
    if (!Number.isFinite(changedAt.getTime())) throw new Error('Assignment status history contains an invalid timestamp');
    if (event.newStatus === 'running' && !runningSince) {
      runningSince = changedAt;
    } else if (event.newStatus !== 'running' && runningSince) {
      runningIntervals.push([runningSince, changedAt]);
      runningSince = null;
    }
  }

  if (runningSince) {
    const end = assignment.endedAt ? new Date(assignment.endedAt) : now;
    if (!Number.isFinite(end.getTime())) throw new Error('Assignment end time is invalid');
    runningIntervals.push([runningSince, end]);
  }

  if (options.from || options.to) {
    const from = options.from ? new Date(options.from).getTime() : -Infinity;
    const to = options.to ? new Date(options.to).getTime() : Infinity;
    for (let i = runningIntervals.length - 1; i >= 0; i--) {
      const start = Math.max(runningIntervals[i][0].getTime(), from);
      const end = Math.min(runningIntervals[i][1].getTime(), to);
      if (end > start) runningIntervals[i] = [new Date(start), new Date(end)];
      else runningIntervals.splice(i, 1);
    }
  }

  if (assignment.earningPolicy === 'partial_day') {
    const duration = runningIntervals.reduce((total, [start, end]) =>
      total + Math.max(0, end.getTime() - start.getTime()), 0);
    return Number((duration / DAY_MS).toFixed(6));
  }

  const activeDates = new Set();
  for (const [start, end] of runningIntervals) {
    if (end <= start) continue;
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
    while (cursor < end) {
      activeDates.add(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }
  return activeDates.size;
};
