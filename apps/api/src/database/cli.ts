import { Pool } from 'pg';
import { resolveConfig } from '../config.js';
import {
  getDatabaseMigrationState,
  runDatabaseMigrations,
} from './migrations.js';

const supportedCommands = new Set(['init', 'migrate', 'status']);

async function main() {
  const command = process.argv[2] ?? 'migrate';

  if (!supportedCommands.has(command)) {
    throw new Error(
      `Unsupported migration command "${command}". Expected one of: ${Array.from(supportedCommands).join(', ')}.`,
    );
  }

  const config = resolveConfig();
  const pool = new Pool({
    connectionString: config.databaseUrl,
  });

  try {
    if (command === 'status') {
      const state = await getDatabaseMigrationState(pool);

      if (!state.migrationTableExists) {
        console.log('Database is not initialized.');
      }

      console.log(`Applied migrations: ${state.appliedMigrations.length}`);
      for (const migration of state.appliedMigrations) {
        console.log(`- ${migration.version}_${migration.name}`);
      }

      console.log(`Pending migrations: ${state.pendingMigrations.length}`);
      for (const migration of state.pendingMigrations) {
        console.log(`- ${migration.version}_${migration.name}`);
      }

      return;
    }

    const result = await runDatabaseMigrations(pool);

    if (result.appliedMigrations.length === 0) {
      if (command === 'init') {
        console.log('Database schema is already initialized.');
        return;
      }

      console.log('Database schema is already up to date.');
      return;
    }

    if (command === 'init') {
      console.log(
        `Initialized database schema with ${result.appliedMigrations.length} migration(s):`,
      );
    } else {
      console.log(
        `Applied ${result.appliedMigrations.length} migration(s):`,
      );
    }

    for (const migration of result.appliedMigrations) {
      console.log(`- ${migration.version}_${migration.name}`);
    }
  } finally {
    await pool.end();
  }
}

await main();
