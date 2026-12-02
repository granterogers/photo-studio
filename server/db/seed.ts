import { DEFAULT_LIKENESS_INSTRUCTION } from '../../shared/constants';
import { seedEngineConfigs } from '../engines/registry';
import { db } from './pool';

export async function seed() {
  await db().query(`insert into studio.app_settings (id) values (true) on conflict do nothing`);
  await db().query(
    `insert into studio.likeness_instructions (version, body, is_default)
     select 1, $1, true where not exists (select 1 from studio.likeness_instructions)`,
    [DEFAULT_LIKENESS_INSTRUCTION],
  );
  await seedEngineConfigs();
}
