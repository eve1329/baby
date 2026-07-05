export const runtimeConfig: {
  readonly appEnv: 'dev' | 'staging' | 'production';
  readonly apiBaseUrl: {
    readonly ios: string;
    readonly android: string;
  };
  readonly wsBaseUrl: {
    readonly ios: string;
    readonly android: string;
  };
};
