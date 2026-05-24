export type AppConfig = {
  databaseUrl: string;
  tokenSecret: string;
  accessTokenTtlSeconds: number;
  refreshSessionTtlDays: number;
};

const defaultDatabaseUrl =
  'postgresql://postgres:postgres@127.0.0.1:54329/baby';
const defaultTokenSecret = 'baby-local-auth-secret';
const defaultAccessTokenTtlSeconds = 15 * 60;
const defaultRefreshSessionTtlDays = 30;

export function resolveConfig(
  overrides: Partial<AppConfig> = {},
): AppConfig {
  return {
    databaseUrl:
      overrides.databaseUrl ??
      process.env.DATABASE_URL ??
      defaultDatabaseUrl,
    tokenSecret:
      overrides.tokenSecret ??
      process.env.AUTH_TOKEN_SECRET ??
      defaultTokenSecret,
    accessTokenTtlSeconds:
      overrides.accessTokenTtlSeconds ??
      readPositiveInteger(
        process.env.AUTH_ACCESS_TOKEN_TTL_SECONDS,
        defaultAccessTokenTtlSeconds,
      ),
    refreshSessionTtlDays:
      overrides.refreshSessionTtlDays ??
      readPositiveInteger(
        process.env.AUTH_REFRESH_SESSION_TTL_DAYS,
        defaultRefreshSessionTtlDays,
      ),
  };
}

function readPositiveInteger(value: string | undefined, fallback: number) {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}
