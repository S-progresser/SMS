import test from 'node:test';
import assert from 'node:assert/strict';
import { atRiskList, validThreshold } from '../src/lib/atRisk.js';
import { matchingRows } from '../../client/src/table.js';
import { createDemoSession, demoRequest } from '../../client/src/demoWorkspace.js';

test('only strictly lower scores flag, even when rounded to the threshold', () => {
  const records = [
    { id: 1, present: 3, absent: 1, earned: '4000', possible: '10000' },
    { id: 2, present: 2, absent: 1, earned: '0', possible: '1000' },
    { id: 3, present: 3, absent: 1, earned: '39999', possible: '100000' }
  ];
  const { students } = atRiskList(records, 40);
  assert.deepEqual(students.map(s => s.id), [2, 3]);
  assert.deepEqual(students[0].reasons, ['Attendance','Marks']);
  assert.deepEqual(students[1].reasons, ['Marks']);
  assert.equal(atRiskList(records, 0).students.length, 1);
  assert.equal(atRiskList(records, 40.01).students.length, 3);
});

test('missing measures are unknown, never fabricated zeros', () => {
  const { students } = atRiskList([{id:1}, {id:2, absent:1}, {id:3, earned:3800, possible:10000}], 40);
  assert.deepEqual(students.map(s => s.reasons), [[], ['Attendance'], ['Marks']]);
  assert.equal(students[0].marks, null);
  assert.equal(students[2].hasData, false);
  assert.equal(students[2].marks.percentage, 38);
});

test('threshold accepts only percentages with up to two decimal places', () => {
  for (const v of ['0','100','39.99']) assert.ok(validThreshold(v));
  for (const v of ['','-1','100.01','0.001','1e2',['30']]) assert.equal(validThreshold(v), false);
});

test('demo risk is faculty-only, read-only and reflects the selected threshold', () => {
  const path = '/faculty/offerings/101/at-risk';
  const faculty = createDemoSession('faculty');
  assert.throws(() => demoRequest(path, createDemoSession('student')));
  assert.throws(() => demoRequest(path, {...faculty,method:'POST'}), /read-only/);
  const count = threshold => demoRequest(path + '?marksThreshold=' + threshold, faculty).students.filter(s => s.reasons.length).length;
  assert.ok(count(40) > count(0));
});

test('at-risk sorting uses ratios and keeps unknown scores last', () => {
  const rows = [{ marks: null }, { marks: { earned: 38.9, possible: 100 } }, { marks: { earned: 38.12, possible: 100 } }];
  assert.deepEqual(matchingRows(rows, [], '', { key:'scoreLabel', direction:1 }), [rows[2],rows[1],rows[0]]);
});
