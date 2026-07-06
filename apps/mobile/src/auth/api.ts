import type {
  AcceptPairingInvitationResponse,
  AuthCredentialsInput,
  AuthSessionState,
  AuthSuccessResponse,
  LocationPlacesResponse,
  LocationReminderEventsResponse,
  LocationReverseGeocodeResponse,
  CreatePairingInvitationResponse,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  PairingActiveResponse,
  PairingInvitationListResponse,
  PairingInvitationSummary,
  SharingStateResponse,
  UploadLocationSampleRequest,
  UploadLocationSampleResponse,
} from './types';
import { resolveApiBaseUrl } from '../config/runtime';

function resolveBaseUrl(baseUrl?: string) {
  if (baseUrl) {
    return baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  }

  return resolveApiBaseUrl();
}

export type FetchLike = typeof fetch;

export function createAuthApi(options: {
  fetcher?: FetchLike;
  baseUrl?: string;
} = {}) {
  const fetcher = options.fetcher ?? fetch;
  const baseUrl = resolveBaseUrl(options.baseUrl);

  async function request<T>(
    path: string,
    init: RequestInit,
  ): Promise<T> {
    const response = await fetcher(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });

    if (response.status === 204) {
      return undefined as T;
    }

    const payload = await response.json();

    if (!response.ok) {
      throw new Error(
        typeof payload?.message === 'string'
          ? payload.message
          : 'Something went wrong.',
      );
    }

    return payload as T;
  }

  return {
    register(credentials: AuthCredentialsInput) {
      return request<AuthSuccessResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(credentials),
      });
    },
    login(credentials: AuthCredentialsInput) {
      return request<AuthSuccessResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(credentials),
      });
    },
    refresh(refreshToken: string) {
      return request<AuthSuccessResponse>('/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    },
    me(accessToken: string) {
      return request<AuthSessionState>('/auth/session/me', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    logout(accessToken: string) {
      return request<void>('/auth/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    listPairingInvitations(accessToken: string) {
      return request<PairingInvitationListResponse>('/pairing/invitations', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    createPairingInvitation(accessToken: string, inviteeEmail: string) {
      return request<CreatePairingInvitationResponse>('/pairing/invitations', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ inviteeEmail }),
      });
    },
    acceptPairingInvitation(accessToken: string, invitationId: string) {
      return request<AcceptPairingInvitationResponse>(
        `/pairing/invitations/${invitationId}/accept`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
      );
    },
    getPairingInvitation(accessToken: string, invitationId: string) {
      return request<{ invitation: PairingInvitationSummary }>(
        `/pairing/invitations/${invitationId}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
      );
    },
    getActivePairing(accessToken: string) {
      return request<PairingActiveResponse>('/pairing/active', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    getSharingState(accessToken: string) {
      return request<SharingStateResponse>('/sharing/state', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    enableSharing(accessToken: string) {
      return request<SharingStateResponse>('/sharing/enable', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    pauseSharing(accessToken: string) {
      return request<SharingStateResponse>('/sharing/pause', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    revokeSharing(accessToken: string) {
      return request<SharingStateResponse>('/sharing/revoke', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    uploadLocationSample(
      accessToken: string,
      payload: UploadLocationSampleRequest,
    ) {
      return request<UploadLocationSampleResponse>('/location/upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });
    },
    getLatestPartnerLocation(accessToken: string) {
      return request<PartnerLatestLocationResponse>('/location/latest', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    getPartnerLocationHistory(accessToken: string) {
      return request<PartnerLocationHistoryResponse>('/location/history', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    getLocationPlaces(accessToken: string) {
      return request<LocationPlacesResponse>('/location/places', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    getLocationReminderEvents(accessToken: string) {
      return request<LocationReminderEventsResponse>('/location/reminders', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    },
    reverseGeocodeLocation(
      accessToken: string,
      latitude: number,
      longitude: number,
    ) {
      const query = new URLSearchParams({
        latitude: String(latitude),
        longitude: String(longitude),
      });

      return request<LocationReverseGeocodeResponse>(
        `/location/reverse-geocode?${query.toString()}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        },
      );
    },
  };
}
