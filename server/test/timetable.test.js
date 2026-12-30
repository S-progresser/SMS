import test from 'node:test';
import assert from 'node:assert/strict';
import { enrollmentIds, indiaDate } from '../../client/src/schedule.js';
import { createDemoSession, demoRequest } from '../../client/src/demoWorkspace.js';

test('single-column CSV enrollment validates the complete batch and removes duplicates', () => {
  assert.deepEqual(enrollmentIds('studentId\r\n103\r\n105\r\n103'),[103,105]);
  for (const csv of ['studentId\n10\n-1','email\n12','studentId\n=1','studentId\n','studentId\n'+'12\n'.repeat(501)]) {
    assert.throws(()=>enrollmentIds(csv), /studentId/);
  }
});

test('the timetable changes dates at India midnight', () => {
  assert.equal(indiaDate(new Date('2026-12-30T18:29:59.999Z')),'2026-12-30');
  assert.equal(indiaDate(new Date('2026-12-30T18:30:00Z')),'2026-12-31');
});

test('local timetable has role-specific read-only fixtures', () => {
  for (const role of ['student','faculty']) {
    const session = createDemoSession(role);
    const today = demoRequest('/'+role+'/timetable/today',session);
    assert.equal(today.date,indiaDate());
    assert.ok(today.data.length);
    assert.throws(()=>demoRequest('/admin/timetable/slots',session));
  }
  const admin = createDemoSession('admin');
  assert.throws(()=>demoRequest('/admin/timetable/slots',{...admin,method:'POST'}),/read-only/);
});

test('two-segment Vercel adapters forward to the protected app', async () => {
  process.env.DATABASE_URL = 'postgres://localhost/mock';
  process.env.JWT_SECRET = 'test-only-no-network-timetable-adapter';
  const { default: app } = await import('../src/app.js');
  assert.equal((await import('../../api/admin/[resource]/[id].js')).default,app);
  assert.equal((await import('../../api/faculty/[resource]/[id].js')).default,app);
});
