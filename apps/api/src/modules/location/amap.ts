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
      throw new LocationServiceError(
        502,
        'AMap reverse geocoding is unavailable right now.',
      );
    }

    if (!response.ok) {
      throw new LocationServiceError(
        502,
        'AMap reverse geocoding is unavailable right now.',
      );
    }

    let payload: AMapReverseGeocodePayload;

    try {
      payload = await response.json() as AMapReverseGeocodePayload;
    } catch {
      throw new LocationServiceError(
        502,
        'AMap reverse geocoding is unavailable right now.',
      );
    }

    if (payload.status !== '1' || !payload.regeocode?.formatted_address) {
      throw new LocationServiceError(
        502,
        'AMap reverse geocoding is unavailable right now.',
      );
    }

    const component = payload.regeocode.addressComponent ?? {};
    const cityValue = Array.isArray(component.city)
      ? component.city[0]
      : component.city;

    return {
      provider: 'amap',
      formattedAddress: payload.regeocode.formatted_address,
      country: maybeString(component.country),
      province: maybeString(component.province),
      city: maybeString(cityValue),
      district: maybeString(component.district),
      township: maybeString(component.township),
      adcode: maybeString(component.adcode),
      neighborhood: maybeString(component.neighborhood?.name),
      building: maybeString(component.building?.name),
    };
  }
}

function maybeString(value: string | undefined) {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}
