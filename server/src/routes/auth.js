import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import { query, pool } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';
import { isDemoEmail, isDemoPassword, accountEmailSchema, emailSchema, passwordSchema, safeText, validate, z } from '../lib/validation.js';
import { requireAuth } from '../middleware/auth.js';
import { sendPasswordReset } from '../lib/mailer.js';

const router = Router();
const publicUser = (row) => ({
  id: Number(row.id), email: row.email, fullName: row.full_name, role: row.role,
  departmentId: row.department_id === null ? null : Number(row.department_id),
  collegeId: row.college_id === null ? null : Number(row.college_id),
  collegeName: row.college_name || null,
  mustChangePassword: row.must_change_password
});

const login = (requiredRole = null) => asyncHandler(async (req, res) => {
  const { email, password } = validate(z.object({ email: emailSchema, password: z.string().min(1).max(128) }), req.body);
  if (isDemoEmail(email) || isDemoPassword(password)) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  const result = await query(
    `SELECT u.*,c.name AS college_name FROM users u
     LEFT JOIN colleges c ON c.id=u.college_id
     WHERE u.email=$1 AND u.is_active=TRUE
       AND ($2::text IS NULL OR u.role=$2)`,
    [email, requiredRole]
  );
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  const token = jwt.sign({ sub: String(user.id) }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '20m' });
  res.json({ token, user: publicUser(user) });
});

router.post('/login', login());
router.post('/student/login', login('student'));

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

router.post('/password/change', requireAuth, asyncHandler(async (req, res) => {
  const { currentPassword, password } = validate(z.object({
    currentPassword: z.string().min(1).max(128), password: passwordSchema
  }), req.body);
  const found = await query('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
  if (isDemoPassword(currentPassword) || !found.rowCount || !(await bcrypt.compare(currentPassword, found.rows[0].password_hash))) {
    throw new HttpError(400, 'INVALID_PASSWORD', 'Current password is incorrect');
  }
  await query('UPDATE users SET password_hash=$1,must_change_password=FALSE,updated_at=now() WHERE id=$2',
    [await bcrypt.hash(password, 12), req.user.id]);
  res.json({ message: 'Password changed successfully' });
}));

router.post('/password/forgot', asyncHandler(async (req, res) => {
  const { email } = validate(z.object({ email: accountEmailSchema }), req.body);
  if (!process.env.SMTP_HOST) throw new HttpError(503, 'EMAIL_NOT_CONFIGURED', 'Password reset email is temporarily unavailable');
  const result = await query('SELECT id FROM users WHERE email=$1 AND is_active=TRUE', [email]);
  if (result.rowCount) {
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    await query(
      'INSERT INTO password_reset_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval \'30 minutes\')',
      [result.rows[0].id, tokenHash]
    );
    try {
      await sendPasswordReset(email, rawToken);
    } catch (error) {
      await query('DELETE FROM password_reset_tokens WHERE token_hash=$1', [tokenHash]);
      throw error;
    }
  }
  res.status(202).json({ message: 'If an active account exists, password reset instructions will be sent.' });
}));

router.post('/password/reset', asyncHandler(async (req, res) => {
  const { token, password } = validate(z.object({
    token: safeText(256), password: passwordSchema
  }), req.body);
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT id,user_id FROM password_reset_tokens
       WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE`,
      [tokenHash]
    );
    if (!found.rowCount) throw new HttpError(400, 'INVALID_RESET_TOKEN', 'The reset token is invalid or expired');
    await client.query('UPDATE users SET password_hash=$1,must_change_password=FALSE,updated_at=now() WHERE id=$2',
      [await bcrypt.hash(password, 12), found.rows[0].user_id]);
    await client.query('UPDATE password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',
      [found.rows[0].user_id]);
    await client.query('COMMIT');
    res.json({ message: 'Password has been reset successfully' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

export default router;
