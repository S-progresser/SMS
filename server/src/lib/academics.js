export function attendancePercentage(present, classes) {
  if (!classes) return 0;
  return Math.round((present / classes) * 1000) / 10;
}

export function isAttendanceShortage(classes, percentage) {
  return classes > 0 && percentage < 75;
}

export function gradePointFromPercentage(percentage) {
  if (percentage >= 90) return 4;
  if (percentage >= 80) return 3;
  if (percentage >= 70) return 2;
  if (percentage >= 60) return 1;
  return 0;
}
