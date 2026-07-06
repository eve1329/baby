export type AppConfig = {
  environment: AppEnvironment;
  databaseUrl: string;
  tokenSecret: string;
  accessTokenTtlSeconds: number;
  refreshSessionTtlDays: number;
  amapWebServiceKey: string | null;
};

export type AppEnvironment = 'dev' | 'staging' | 'production';

const defaultDatabaseUrl =
  'postgresql://postgres:postgres@127.0.0.1:54329/baby';
const defaultTokenSecret = 'baby-local-auth-secret';
const defaultAccessTokenTtlSeconds = 15 * 60;
const defaultRefreshSessionTtlDays = 30;
const placeholderTokenSecrets = new Set([
  'replace-me-staging-secret',
  'replace-me-production-secret',
]);

export function resolveConfig(
  overrides: Partial<AppConfig> = {},
): AppConfig {
  const amapWebServiceKey =
    Object.prototype.hasOwnProperty.call(overrides, 'amapWebServiceKey')
      ? overrides.amapWebServiceKey
      : process.env.AMAP_WEB_SERVICE_KEY;
  const config: AppConfig = {
    environment: resolveEnvironment(overrides.environment ?? process.env.APP_ENV),
    databaseUrl:
      overrides.databaseUrl ??
      process.env.DATABASE_URL ??
      defaultDatabaseUrl,
    tokenSecret:
      readRequiredString(
        overrides.tokenSecret ?? process.env.AUTH_TOKEN_SECRET,
        defaultTokenSecret,
      ),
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
    amapWebServiceKey: readOptionalString(amapWebServiceKey),
  };

  validateConfig(config);

  return config;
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

function readOptionalString(value: string | null | undefined) {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function readRequiredString(value: string | null | undefined, fallback: string) {
  return value === undefined || value === null ? fallback : value.trim();
}

function resolveEnvironment(value: string | undefined): AppEnvironment {
  if (value === 'dev' || value === 'staging' || value === 'production') {
    return value;
  }

  if (value) {
    throw new Error(
      `Unsupported APP_ENV "${value}". Expected one of: dev, staging, production.`,
    );
  }

  return 'dev';
}

function validateConfig(config: AppConfig) {
  if (config.environment === 'dev') {
    return;
  }

  if (
    !config.tokenSecret ||
    config.tokenSecret === defaultTokenSecret ||
    placeholderTokenSecrets.has(config.tokenSecret)
  ) {
    throw new Error(
      `AUTH_TOKEN_SECRET must be replaced before starting the API in ${config.environment}.`,
    );
  }
}
