import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attendancePercentage,
  gradePointFromPercentage,
  isAttendanceShortage
} from '../src/lib/academics.js';

test('attendance shortage starts below 75 percent and ignores unmarked subjects', () => {
  assert.equal(isAttendanceShortage(4, 74.9), true);
  assert.equal(isAttendanceShortage(4, 75), false);
  assert.equal(isAttendanceShortage(0, 0), false);
});

test('attendance percentage is rounded to one decimal place', () => {
  assert.equal(attendancePercentage(2, 3), 66.7);
  assert.equal(attendancePercentage(0, 0), 0);
});

test('grade point uses consistent GPA bands', () => {
  assert.equal(gradePointFromPercentage(59.99), 0);
  assert.equal(gradePointFromPercentage(60), 1);
  assert.equal(gradePointFromPercentage(70), 2);
  assert.equal(gradePointFromPercentage(80), 3);
  assert.equal(gradePointFromPercentage(90), 4);
});
