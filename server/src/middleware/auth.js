import { isDemoEmail } from '../lib/validation.js';
import jwt from 'jsonwebtoken';
import { query } from '../db/pool.js';
import { asyncHandler, HttpError } from '../lib/errors.js';

export const requireAuth = asyncHandler(async (req, res, next) => {
  const authorization = req.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication is required');
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, 'INVALID_TOKEN', 'The access token is invalid or expired');
  }
  const result = await query(
    `SELECT u.id,u.email,u.full_name AS "fullName",u.role,
       u.department_id AS "departmentId",u.college_id AS "collegeId",c.name AS "collegeName",
       u.must_change_password AS "mustChangePassword"
     FROM users u LEFT JOIN colleges c ON c.id=u.college_id
     WHERE u.id=$1 AND u.is_active=TRUE`,
    [claims.sub]
  );
  if (!result.rowCount || isDemoEmail(result.rows[0].email)) throw new HttpError(401, 'ACCOUNT_UNAVAILABLE', 'The account is inactive or unavailable');
  req.user = {
    ...result.rows[0],
    id: Number(result.rows[0].id),
    departmentId: result.rows[0].departmentId === null ? null : Number(result.rows[0].departmentId),
    collegeId: result.rows[0].collegeId === null ? null : Number(result.rows[0].collegeId)
  };
  if (req.user.mustChangePassword && req.baseUrl === '/api/auth' &&
      !['/me', '/password/change'].includes(req.path)) {
    throw new HttpError(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your temporary password to continue');
  }
  if (req.user.mustChangePassword && req.baseUrl !== '/api/auth') {
    throw new HttpError(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your temporary password to continue');
  }
  next();
});

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(new HttpError(403, 'FORBIDDEN', 'You do not have permission to access this resource'));
  }
  next();
};
