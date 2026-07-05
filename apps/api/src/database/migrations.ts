import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool, PoolClient } from 'pg';

const migrationTableName = 'schema_migrations';
const migrationLockId = 36235002;
const migrationFilePattern = /^(\d+)_(.+)\.sql$/;

export type MigrationDefinition = {
  version: string;
  name: string;
  filename: string;
  checksum: string;
  sql: string;
};

type AppliedMigrationRow = {
  version: string;
  name: string;
  checksum: string;
  applied_at: Date;
};

export type DatabaseMigrationState = {
  migrationTableExists: boolean;
  availableMigrations: MigrationDefinition[];
  appliedMigrations: AppliedMigrationRow[];
  pendingMigrations: MigrationDefinition[];
  missingMigrations: AppliedMigrationRow[];
  changedMigrations: AppliedMigrationRow[];
};

export type MigrationRunResult = {
  appliedMigrations: MigrationDefinition[];
  state: DatabaseMigrationState;
};

export async function runDatabaseMigrations(
  pool: Pool,
): Promise<MigrationRunResult> {
  const availableMigrations = loadMigrationDefinitions();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [migrationLockId]);
    await ensureMigrationTable(client);

    const appliedMigrations = await listAppliedMigrations(client);
    const stateBeforeRun = buildMigrationState(
      availableMigrations,
      appliedMigrations,
      true,
    );

    assertMigrationHistoryIsCompatible(stateBeforeRun);

    const appliedVersions = new Set(
      stateBeforeRun.appliedMigrations.map((migration) => migration.version),
    );
    const appliedNow: MigrationDefinition[] = [];

    for (const migration of availableMigrations) {
      if (appliedVersions.has(migration.version)) {
        continue;
      }

      await client.query(migration.sql);
      await client.query(
        `
          INSERT INTO schema_migrations (
            version,
            name,
            checksum,
            applied_at
          )
          VALUES ($1, $2, $3, NOW())
        `,
        [migration.version, migration.name, migration.checksum],
      );

      appliedNow.push(migration);
    }

    await client.query('COMMIT');

    return {
      appliedMigrations: appliedNow,
      state: {
        ...stateBeforeRun,
        appliedMigrations: [
          ...stateBeforeRun.appliedMigrations,
          ...appliedNow.map((migration) => ({
            version: migration.version,
            name: migration.name,
            checksum: migration.checksum,
            applied_at: new Date(),
          })),
        ],
        pendingMigrations: [],
      },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function getDatabaseMigrationState(
  pool: Pool,
): Promise<DatabaseMigrationState> {
  const availableMigrations = loadMigrationDefinitions();
  const migrationTableExists = await hasMigrationTable(pool);

  if (!migrationTableExists) {
    return buildMigrationState(availableMigrations, [], false);
  }

  const appliedMigrations = await listAppliedMigrations(pool);
  return buildMigrationState(
    availableMigrations,
    appliedMigrations,
    migrationTableExists,
  );
}

export async function ensureDatabaseIsMigrated(pool: Pool) {
  const state = await getDatabaseMigrationState(pool);

  if (!state.migrationTableExists) {
    throw new Error(
      [
        'Database schema is not initialized.',
        'Run `npm run api:db:init` from the repo root or `npm run db:init --workspace @baby/api` before starting the API.',
      ].join(' '),
    );
  }

  assertMigrationHistoryIsCompatible(state);

  if (state.pendingMigrations.length > 0) {
    const pendingSummary = state.pendingMigrations
      .map((migration) => formatMigrationLabel(migration))
      .join(', ');

    throw new Error(
      [
        `Database has ${state.pendingMigrations.length} pending migration(s): ${pendingSummary}.`,
        'Run `npm run api:db:migrate` from the repo root or `npm run db:migrate --workspace @baby/api` before starting the API.',
      ].join(' '),
    );
  }
}

function loadMigrationDefinitions(): MigrationDefinition[] {
  const migrationsDir = resolveMigrationsDirectory();

  if (!existsSync(migrationsDir)) {
    throw new Error(`Migration directory not found: ${migrationsDir}`);
  }

  const migrations = readdirSync(migrationsDir)
    .filter((filename) => migrationFilePattern.test(filename))
    .sort()
    .map((filename) => {
      const match = filename.match(migrationFilePattern);

      if (!match) {
        throw new Error(`Invalid migration filename: ${filename}`);
      }

      const [, version, rawName] = match;
      const sql = readFileSync(path.join(migrationsDir, filename), 'utf8');

      return {
        version,
        name: rawName,
        filename,
        checksum: createHash('sha256').update(sql).digest('hex'),
        sql,
      };
    });

  if (migrations.length === 0) {
    throw new Error(`No migration files found in ${migrationsDir}`);
  }

  return migrations;
}

function resolveMigrationsDirectory() {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateDirectories = [
    path.resolve(currentDir, '..', 'migrations'),
    path.resolve(currentDir, '..', '..', 'migrations'),
  ];

  const migrationsDir = candidateDirectories.find((candidate) => {
    return existsSync(candidate);
  });

  if (!migrationsDir) {
    throw new Error(
      `Migration directory not found. Checked: ${candidateDirectories.join(', ')}`,
    );
  }

  return migrationsDir;
}

async function hasMigrationTable(pool: Pool) {
  const result = await pool.query<{ exists: boolean }>(
    `
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name = $1
      ) AS exists
    `,
    [migrationTableName],
  );

  return result.rows[0]?.exists ?? false;
}

async function ensureMigrationTable(client: PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function listAppliedMigrations(
  queryable: Pick<Pool, 'query'> | PoolClient,
) {
  const result = await queryable.query<AppliedMigrationRow>(
    `
      SELECT version, name, checksum, applied_at
      FROM schema_migrations
      ORDER BY version ASC
    `,
  );

  return result.rows;
}

function buildMigrationState(
  availableMigrations: MigrationDefinition[],
  appliedMigrations: AppliedMigrationRow[],
  migrationTableExists: boolean,
): DatabaseMigrationState {
  const definitionsByVersion = new Map(
    availableMigrations.map((migration) => [migration.version, migration]),
  );
  const pendingMigrations = availableMigrations.filter((migration) => {
    return !appliedMigrations.some(
      (appliedMigration) => appliedMigration.version === migration.version,
    );
  });
  const missingMigrations = appliedMigrations.filter((migration) => {
    return !definitionsByVersion.has(migration.version);
  });
  const changedMigrations = appliedMigrations.filter((migration) => {
    const definition = definitionsByVersion.get(migration.version);

    if (!definition) {
      return false;
    }

    return (
      definition.name !== migration.name ||
      definition.checksum !== migration.checksum
    );
  });

  return {
    migrationTableExists,
    availableMigrations,
    appliedMigrations,
    pendingMigrations,
    missingMigrations,
    changedMigrations,
  };
}

function assertMigrationHistoryIsCompatible(state: DatabaseMigrationState) {
  if (state.missingMigrations.length > 0) {
    throw new Error(
      [
        'Database contains migration versions that do not exist in this checkout:',
        state.missingMigrations
          .map((migration) => formatMigrationLabel(migration))
          .join(', '),
      ].join(' '),
    );
  }

  if (state.changedMigrations.length > 0) {
    throw new Error(
      [
        'Applied migration files have changed since they were recorded in the database:',
        state.changedMigrations
          .map((migration) => formatMigrationLabel(migration))
          .join(', '),
      ].join(' '),
    );
  }
}

function formatMigrationLabel(
  migration: Pick<MigrationDefinition, 'version' | 'name'>,
) {
  return `${migration.version}_${migration.name}`;
}
