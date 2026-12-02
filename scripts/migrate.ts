// npm run db:migrate — applies SQL migrations and seeds defaults.
import { loadConfig } from '../server/config';
import { closeDb } from '../server/db/pool';
import { migrate } from '../server/db/migrate';

loadConfig();
try {
  await migrate();
  console.log('Migrations applied.');
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await closeDb();
}
