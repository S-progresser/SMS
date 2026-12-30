import bcrypt from 'bcryptjs';
import { accountEmailSchema, passwordSchema } from '../lib/validation.js';
import { pool } from './pool.js';

const emailResult = accountEmailSchema.safeParse(process.env.ADMIN_EMAIL);
const passwordResult = passwordSchema.safeParse(process.env.ADMIN_PASSWORD);

if (!emailResult.success || !passwordResult.success) {
  throw new Error('Set a valid ADMIN_EMAIL and an ADMIN_PASSWORD of 12 to 128 characters');
}

try {
  const passwordHash = await bcrypt.hash(passwordResult.data, 12);
  const result = await pool.query(`
    INSERT INTO users(email,full_name,password_hash,role,must_change_password)
    VALUES ($1,'System Administrator',$2,'admin',TRUE)
    ON CONFLICT(email) DO UPDATE
    SET password_hash=EXCLUDED.password_hash,
        must_change_password=TRUE,
        updated_at=now()
    WHERE users.role='admin' AND users.is_active=TRUE
    RETURNING id
  `, [emailResult.data, passwordHash]);

  if (!result.rowCount) {
    throw new Error('Cannot provision this email: the account is inactive or is not an admin');
  }

  console.log('Admin account provisioned. Change its password after signing in.');
} finally {
  await pool.end();
}
