import test from 'node:test';
import assert from 'node:assert/strict';
import { mapStudentCsvRow, parseGradeLevel, studentImportBatchSchema } from '../src/lib/student-import.js';

test('maps common student CSV headers and preserves arbitrary columns', () => {
  assert.deepEqual(mapStudentCsvRow({
    'Student Email': '  student@example.com ',
    'Full Name': '  Alex Student ',
    'Admission No': ' A-103 ',
    Standard: 'Class 12',
    'Parent Phone': '  ',
    'Medical Note': 'Allergy information'
  }), {
    email: 'student@example.com',
    name: 'Alex Student',
    studentNo: 'A-103',
    gradeLevel: 12,
    additionalData: {
      'Parent Phone': null,
      'Medical Note': 'Allergy information'
    }
  });
});

test('combines first and last names and leaves missing optional CSV values blank', () => {
  assert.deepEqual(mapStudentCsvRow({
    'Email Address': 'student@example.com',
    'First Name': 'Alex',
    Surname: 'Student',
    'Student ID': 'S-10'
  }), {
    email: 'student@example.com',
    name: 'Alex Student',
    studentNo: 'S-10',
    gradeLevel: null,
    additionalData: {}
  });
});

test('accepts grade levels 1 through 12 and rejects invalid class values', () => {
  assert.equal(parseGradeLevel('1st'), 1);
  assert.equal(parseGradeLevel('Grade 7'), 7);
  assert.equal(parseGradeLevel('12-B'), 12);
  assert.equal(parseGradeLevel(''), null);
  assert.throws(() => parseGradeLevel('13'), /1 to 12/);
});

test('accepts import rows through 20,000 and rejects larger files or batches', () => {
  const row = { Email: 'student@example.edu' };
  assert.equal(studentImportBatchSchema.safeParse({
    rows: [row], startRow: 20_001, totalRows: 20_000
  }).success, true);
  assert.equal(studentImportBatchSchema.safeParse({
    rows: [row], startRow: 2, totalRows: 20_001
  }).success, false);
  assert.equal(studentImportBatchSchema.safeParse({
    rows: Array.from({ length: 201 }, () => row), startRow: 2, totalRows: 20_000
  }).success, false);
});
