export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const asyncHandler = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body contains invalid JSON' } });
  }
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the 1 MB limit' } });
  }
  if (error instanceof HttpError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) }
    });
  }
  if (error?.name === 'ZodError') {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message }))
      }
    });
  }
  if (error?.code === '23P01') {
    return res.status(409).json({ error: { code: 'SCHEDULE_CONFLICT', message: 'Timetable conflict. Check the section, room, faculty and enrolled students. No changes were saved.' } });
  }
  if (error?.code === '23514' && error.message === 'Invalid schedule dates or offering') {
    return res.status(400).json({ error: { code: 'INVALID_SLOT', message: 'Choose a weekday within the term and a future class time. Changes start tomorrow.' } });
  }
  if (error?.code === '23505') {
    return res.status(409).json({ error: { code: 'CONFLICT', message: 'A record with these details already exists' } });
  }
  if (error?.code === '23503' || error?.code === '23514') {
    return res.status(400).json({ error: { code: 'INVALID_REFERENCE', message: 'A referenced record is invalid' } });
  }
  console.error('Unhandled request error', { path: req.originalUrl, message: error?.message });
  return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
}
