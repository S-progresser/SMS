// Each present period adds one to the margin, each absence subtracts three.
// Only the displayed percentage is rounded. Excused and unmarked periods never count.
export function attendanceStats({ present = 0, absent = 0, excused = 0 }) {
  const classes = present + absent;
  const hasData = classes > 0;
  const margin = 4 * present - 3 * classes;
  const warning = margin < 0;
  const percentage = hasData ? Math.round(1000 * present / classes) / 10 : 0;
  const calculator = {
    present, absent, excused, counted: classes,
    percentage: hasData ? percentage : null,
    state: !hasData ? 'unmarked' : warning ? 'shortage' : 'on_track',
    classesNeeded: warning ? -margin : null,
    canMiss: hasData && !warning ? Math.floor(margin / 3) : null
  };
  return { present, absent, excused, classes, hasData, percentage, warning, calculator };
}

export function overallAttendance(rows) {
  const counts = { present: 0, absent: 0, excused: 0 };
  for (const row of rows) {
    counts.present += row.present;
    counts.absent += row.absent;
    counts.excused += row.excused;
  }
  return attendanceStats(counts);
}

export function gradePointFromPercentage(percentage) {
  if (percentage >= 90) return 4;
  if (percentage >= 80) return 3;
  if (percentage >= 70) return 2;
  if (percentage >= 60) return 1;
  return 0;
}
