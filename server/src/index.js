import 'dotenv/config';
import app from './app.js';
import { pool } from './db/pool.js';

const server = app.listen(Number(process.env.PORT || 4000), () => {
  console.log(`College CMS API listening on port ${process.env.PORT || 4000}`);
});

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
