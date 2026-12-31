import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceStats, overallAttendance, gradePointFromPercentage } from '../src/lib/academics.js';
import { attendanceLabel, tableCsv } from '../../client/src/table.js';

test('empty and excused-only records differ from all absences', () => {
  for (const excused of [0, 3]) {
    const row = attendanceStats({ excused });
    assert.equal(row.hasData, false);
    assert.equal(row.warning, false);
    assert.equal(row.percentage, 0);
    assert.equal(row.calculator.percentage, null);
    assert.equal(row.calculator.canMiss, null);
    assert.equal(row.calculator.classesNeeded, null);
    assert.equal(attendanceLabel(row), 'No data');
  }
  assert.equal(attendanceLabel(attendanceStats({ absent: 1 })), '0.0%');
});

test('exactly 75% and above use only counted periods', () => {
  const row = attendanceStats({ present: 9, absent: 3, excused: 5 });
  assert.equal(row.classes, 12);
  assert.equal(row.percentage, 75);
  assert.equal(row.warning, false);
  assert.equal(row.calculator.canMiss, 0);
  assert.equal(attendanceStats({ present: 10, absent: 2 }).calculator.canMiss, 1);
});

test('a rounded 75% does not mask a shortage in the UI or CSV', () => {
  const row = attendanceStats({ present: 1499, absent: 500 });
  assert.equal(row.percentage, 75);
  assert.equal(row.warning, true);
  assert.equal(row.calculator.classesNeeded, 1);
  assert.equal(attendanceLabel(row), '<75%');
  assert.match(tableCsv([row], [['percentage','Attendance']]), /<75%/);
  assert.equal(attendanceStats({ present: 7, absent: 3 }).calculator.classesNeeded, 2);
  assert.equal(attendanceStats({ present: 2, absent: 1 }).percentage, 66.7);
});

test('overall attendance weights subjects and students by counted periods', () => {
  const total = overallAttendance([{present:1}, {present:1, absent:2}, {excused:7}].map(attendanceStats));
  assert.equal(total.percentage, 50);
  assert.equal(total.classes, 4);
  assert.equal(overallAttendance([]).hasData, false);
});

test('grade point uses consistent GPA bands', () => {
  assert.equal(gradePointFromPercentage(59.99), 0);
  assert.equal(gradePointFromPercentage(60), 1);
  assert.equal(gradePointFromPercentage(70), 2);
  assert.equal(gradePointFromPercentage(80), 3);
  assert.equal(gradePointFromPercentage(90), 4);
});
