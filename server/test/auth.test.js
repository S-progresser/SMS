import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import bcrypt from 'bcryptjs';
import { errorHandler } from '../src/lib/errors.js';

process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';
process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';

const { pool } = await import('../src/db/pool.js');
const { default: authRouter } = await import('../src/routes/auth.js');
const { requireAuth, requireRole } = await import('../src/middleware/auth.js');

test('student login is role-scoped and temporary passwords block portal access', async (t) => {
  const password = 'Temporary-Password-123!';
  const passwordHash = await bcrypt.hash(password, 4);
  let accountRole = 'student';
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.get('/api/student/private', requireAuth, requireRole('student'), (req, res) => res.json({ ok: true }));
  app.use(errorHandler);

  const database = t.mock.method(pool, 'query', async (sql, params) => {
    if (sql.includes('WHERE u.email=$1 AND u.is_active=TRUE')) {
      if (params[1] && params[1] !== accountRole) return { rows: [], rowCount: 0 };
      return {
        rows: [{
          id: '17',
          email: 'student@example.invalid',
          full_name: 'Test Student',
          role: accountRole,
          department_id: null,
          college_id: '1',
          college_name: 'Test College',
          must_change_password: true,
          password_hash: passwordHash
        }],
        rowCount: 1
      };
    }
    if (sql.includes('WHERE u.id=$1 AND u.is_active=TRUE')) {
      return {
        rows: [{
          id: 17,
          email: 'student@example.invalid',
          fullName: 'Test Student',
          role: accountRole,
          departmentId: null,
          collegeId: 1,
          collegeName: 'Test College',
          mustChangePassword: true
        }],
        rowCount: 1
      };
    }
    throw new Error('Unexpected database query in auth test');
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    database.mock.restore();
    server.close(resolve);
  }));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  const credentials = { email: 'student@example.invalid', password };

  const studentLogin = await fetch(`${baseUrl}/auth/student/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials)
  });
  assert.equal(studentLogin.status, 200);
  const studentSession = await studentLogin.json();
  assert.equal(studentSession.user.role, 'student');
  assert.equal(studentSession.user.mustChangePassword, true);

  const protectedResponse = await fetch(`${baseUrl}/student/private`, {
    headers: { Authorization: `Bearer ${studentSession.token}` }
  });
  assert.equal(protectedResponse.status, 403);
  assert.equal((await protectedResponse.json()).error.code, 'PASSWORD_CHANGE_REQUIRED');

  accountRole = 'admin';
  const rejectedAdmin = await fetch(`${baseUrl}/auth/student/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials)
  });
  assert.equal(rejectedAdmin.status, 401);

  const regularLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials)
  });
  assert.equal(regularLogin.status, 200);
  assert.equal((await regularLogin.json()).user.role, 'admin');
});

test('public demo identities, passwords and sessions cannot authorize database access', async t => {
  const { default: jwt } = await import('jsonwebtoken');
  const { demoLogin } = await import('../../client/src/demoWorkspace.js');
  const { accountEmailSchema, passwordSchema } = await import('../src/lib/validation.js');
  const app = express();
  app.use(express.json());
  app.use('/auth', authRouter);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/auth';
  const real = 'someone@example.edu';
  let email = real;
  const token = jwt.sign({ sub: '17' }, process.env.JWT_SECRET, { expiresIn: '20m' });
  const db = t.mock.method(pool, 'query', async sql => {
    assert.match(sql, /WHERE u.id=\$1 AND u.is_active=TRUE/);
    return { rowCount: 1, rows: [{ id: 17, email, role: 'admin' }] };
  });
  t.mock.method(pool, 'connect', () => assert.fail('Unexpected database transaction'));
  const post = (path, body) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body)
  });
  const me = value => fetch(base + '/me', { headers: { Authorization: 'Bearer ' + value } });
  for (const role of ['admin', 'faculty', 'student']) {
    email = role + '@college.example';
    const password = role[0].toUpperCase() + role.slice(1) + 'Demo123!';
    const local = demoLogin(email, password);
    assert.equal(local.user.role, role);
    assert.equal(accountEmailSchema.safeParse(email.toUpperCase()).success, false);
    assert.equal(passwordSchema.safeParse(password).success, false);
    const before = db.mock.callCount();
    for (const path of ['/login', '/student/login']) {
      for (const body of [{ email, password }, { email: real, password },
        { email: email.toUpperCase(), password: 'DifferentPassword!' }]) {
        assert.equal((await post(path, body)).status, 401);
      }
    }
    assert.equal((await post('/password/reset', { token: 'unused', password })).status, 400);
    assert.equal((await post('/password/forgot', { email })).status, 400);
    assert.equal((await me(local.token)).status, 401);
    assert.equal(db.mock.callCount(), before);
    assert.equal((await me(token)).status, 401);
    email = real;
    assert.equal((await me(token)).status, 200);
    assert.equal((await post('/password/change', { currentPassword: 'old', password })).status, 400);
  }
});
