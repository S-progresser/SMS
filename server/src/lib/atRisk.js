import { attendanceStats } from './academics.js';

export function validThreshold(value) {
  return typeof value === 'string' && /^\d{1,3}(?:\.\d{1,2})?$/.test(value) && Number(value) <= 100;
}

export function atRiskList(records, marksThreshold) {
  const students = records.map(row => {
    const attendance = attendanceStats(row);
    // Postgres returns integer hundredths as strings. Compare before rounding.
    const earned = BigInt(row.earned ?? 0);
    const possible = BigInt(row.possible ?? 0);
    const lowMarks = possible > 0n && earned * 10000n < possible * BigInt(Math.round(marksThreshold * 100));
    const reasons = [];
    if (attendance.warning) reasons.push('Attendance');
    if (lowMarks) reasons.push('Marks');
    return {
      id: Number(row.id), fullName: row.fullName, studentNo: row.studentNo,
      present: attendance.present, classes: attendance.classes, hasData: attendance.hasData,
      warning: attendance.warning, percentage: attendance.percentage,
      marks: possible === 0n ? null : {
        earned: Number(earned) / 100, possible: Number(possible) / 100,
        percentage: Math.round(Number(earned) * 10000 / Number(possible)) / 100, lowMarks
      },
      reasons
    };
  });
  return { marksThreshold, enrolled: students.length,
    students: students.filter(s => s.reasons.length || !s.hasData || !s.marks) };
}
