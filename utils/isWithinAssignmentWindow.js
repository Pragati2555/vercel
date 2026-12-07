module.exports = (assignment, now = new Date()) => {
  const nowTime = now.getTime();
  const startTime = new Date(assignment.startAt).getTime();
  if (!Number.isFinite(nowTime) || !Number.isFinite(startTime) || startTime > nowTime) return false;

  for (const boundary of [assignment.plannedEndAt, assignment.endedAt]) {
    if (boundary == null) continue;
    const boundaryTime = new Date(boundary).getTime();
    if (!Number.isFinite(boundaryTime) || boundaryTime <= nowTime) return false;
  }

  return true;
};
