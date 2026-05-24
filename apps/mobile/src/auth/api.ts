import type {
  AuthCredentialsInput,
  AuthSessionState,
  AuthSuccessResponse,
} from './types';
import { Platform } from 'react-native';

const iosBaseUrl = 'http://127.0.0.1:3110';
const androidBaseUrl = 'http://10.0.2.2:3110';

function resolveBaseUrl(baseUrl?: string) {
  if (baseUrl) {
    return baseUrl;
  }

  return Platform.OS === 'android' ? androidBaseUrl : iosBaseUrl;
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
  };
}
