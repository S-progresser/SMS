import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoSession, demoLogin, demoRequest, isDemoToken } from '../../client/src/demoWorkspace.js';

test('all demo roles can open their own workspace', () => {
  for (const role of ['admin', 'faculty', 'student']) {
    const session = createDemoSession(role);
    assert.ok(isDemoToken(session.token));
    assert.equal(demoRequest('/auth/me', session).user.role, role);
  }
});
test('documented credentials work only for the intended demo role', () => {
  assert.equal(demoLogin('admin@college.example', 'AdminDemo123!').user.role, 'admin');
  assert.throws(() => demoLogin('admin@college.example', 'wrong'));
  assert.throws(() => demoLogin('admin@college.example', 'AdminDemo123!', true));
  assert.equal(demoLogin('real@college.edu', 'password'), null);
});
test('demo cannot mutate data or access another role', () => {
  const session = createDemoSession('student');
  assert.throws(() => demoRequest('/student/service-registration', { ...session, method: 'POST' }), /read-only/);
  assert.throws(() => demoRequest('/admin/users', session), /unavailable/);
  assert.ok(demoRequest('/student/dashboard', session).attendance.length);
});
test('returned fixtures cannot be mutated across requests', () => {
  const session = createDemoSession('admin');
  const result = demoRequest('/admin/users?limit=1', session);
  result.data.length = 0;
  assert.ok(demoRequest('/admin/users', session).data.length);
});
test('demo assistant searches fictional records', () => {
  assert.equal(demoRequest('/agent/students?query=Aanya', createDemoSession('faculty')).data.length, 1);
});

test('demo directories, marks and analytics work locally and reject edits', () => {
  const session = createDemoSession('faculty');
  const roster = demoRequest('/faculty/students', session);
  assert.ok(roster.total > 10);
  assert.equal(roster.data.length, roster.total);
  assert.ok(demoRequest('/faculty/students?gradeLevel=1', session).data.every(row => row.gradeLevel === 1));
  const { students } = demoRequest('/faculty/offerings/101/analytics', session);
  assert.ok(students.every(row => Number.isFinite(row.attendancePercentage)));
  const path = '/faculty/assessments/1/marks';
  assert.ok(demoRequest(path, session).data.length);
  assert.throws(() => demoRequest(path, { ...session, method: 'PUT' }), /read-only/);
});
