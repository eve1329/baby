import { describe, expect, it } from 'vitest';
import * as sharedLocation from '@baby/shared';
import { locationReverseGeocodeResponseSchema } from '../src/modules/location/schemas.js';

describe('location schema exports', () => {
  it('reuses the shared reverse-geocode response schema', () => {
    expect(sharedLocation.locationReverseGeocodeResponseSchema).toBeDefined();
    expect(locationReverseGeocodeResponseSchema).toBe(
      sharedLocation.locationReverseGeocodeResponseSchema,
    );
  });
});
