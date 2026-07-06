import type { LocationReverseGeocodeResponse } from '@baby/shared';

export class LocationServiceError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

type FetchLike = typeof fetch;

type AMapReverseGeocodePayload = {
  status?: string;
  regeocode?: {
    formatted_address?: string;
    addressComponent?: {
      country?: string;
      province?: string;
      city?: string | string[];
      district?: string;
      township?: string;
      adcode?: string;
      neighborhood?: { name?: string };
      building?: { name?: string };
    };
  };
};

const unavailableMessage = 'AMap reverse geocoding is unavailable right now.';

export class AMapReverseGeocodeClient {
  constructor(
    private readonly apiKey: string | null,
    private readonly fetcher: FetchLike = fetch,
  ) {}

  async reverseGeocode(
    latitude: number,
    longitude: number,
  ): Promise<LocationReverseGeocodeResponse> {
    if (!this.apiKey) {
      throw new LocationServiceError(
        503,
        'AMap reverse geocoding is not configured.',
      );
    }

    const url = new URL('https://restapi.amap.com/v3/geocode/regeo');
    url.searchParams.set('key', this.apiKey);
    url.searchParams.set('location', `${longitude},${latitude}`);
    url.searchParams.set('extensions', 'base');

    let response: Response;

    try {
      response = await this.fetcher(url, {
        headers: {
          Accept: 'application/json',
        },
      });
    } catch {
      throw unavailableError();
    }

    if (!response.ok) {
      throw unavailableError();
    }

    let payload: AMapReverseGeocodePayload;

    try {
      payload = await response.json() as AMapReverseGeocodePayload;
    } catch {
      throw unavailableError();
    }

    if (payload.status !== '1') {
      throw unavailableError();
    }

    const regeocode = readRecord(payload.regeocode);
    const component = readOptionalRecord(regeocode.addressComponent) ?? {};

    return {
      provider: 'amap',
      formattedAddress: readRequiredString(regeocode.formatted_address),
      country: readOptionalString(component.country),
      province: readOptionalString(component.province),
      city: readCity(component.city),
      district: readOptionalString(component.district),
      township: readOptionalString(component.township),
      adcode: readOptionalString(component.adcode),
      neighborhood: readNamedField(component.neighborhood),
      building: readNamedField(component.building),
    };
  }
}

function unavailableError() {
  return new LocationServiceError(502, unavailableMessage);
}

function readRequiredString(value: unknown) {
  if (typeof value !== 'string') {
    throw unavailableError();
  }

  const normalized = value.trim();

  if (!normalized) {
    throw unavailableError();
  }

  return normalized;
}

function readOptionalString(value: unknown) {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    throw unavailableError();
  }

  const normalized = value.trim();
  return normalized ? normalized : null;
}

function readCity(value: unknown) {
  if (value === undefined || value === null) {
    return null;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return null;
    }

    if (value.some((entry) => typeof entry !== 'string')) {
      throw unavailableError();
    }

    return readOptionalString(value[0]);
  }

  return readOptionalString(value);
}

function readNamedField(value: unknown) {
  if (value === undefined || value === null) {
    return null;
  }

  return readOptionalString(readRecord(value).name);
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw unavailableError();
  }

  return value;
}

function readOptionalRecord(value: unknown) {
  if (value === undefined || value === null) {
    return null;
  }

  return readRecord(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value);
}
