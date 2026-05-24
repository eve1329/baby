export type AuthPlatform = 'ios' | 'android';

export type AuthenticatedUser = {
  id: string;
  email: string;
};

export type AuthenticatedSession = {
  id: string;
  deviceId: string;
  platform: AuthPlatform;
  deviceLabel: string;
};

export type AuthSessionState = {
  user: AuthenticatedUser;
  session: AuthenticatedSession;
  pairing: null;
};

export type AuthSuccessResponse = AuthSessionState & {
  accessToken: string;
  refreshToken: string;
};

export type AuthCredentialsInput = {
  email: string;
  password: string;
  deviceId: string;
  platform: AuthPlatform;
  deviceLabel: string;
};
