import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config.js';

describe('resolveConfig', () => {
  it('rejects an empty auth token secret outside dev', () => {
    expect(() =>
      resolveConfig({
        environment: 'production',
        tokenSecret: '',
      }),
    ).toThrow(/AUTH_TOKEN_SECRET must be replaced/i);
  });

  it('rejects a whitespace auth token secret outside dev', () => {
    expect(() =>
      resolveConfig({
        environment: 'staging',
        tokenSecret: '   ',
      }),
    ).toThrow(/AUTH_TOKEN_SECRET must be replaced/i);
  });
});
