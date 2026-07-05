import { Platform } from 'react-native';
import { runtimeConfig } from './runtime.generated';

type MobileRuntimePlatform = 'ios' | 'android';
type PlatformRuntimeUrls = {
  readonly ios: string;
  readonly android: string;
};

export function resolveApiBaseUrl() {
  return normalizeBaseUrl(pickPlatformValue(runtimeConfig.apiBaseUrl));
}

export function resolveWsBaseUrl() {
  return normalizeBaseUrl(pickPlatformValue(runtimeConfig.wsBaseUrl));
}

export function resolveRuntimeEnvironment() {
  return runtimeConfig.appEnv;
}

function pickPlatformValue(values: PlatformRuntimeUrls) {
  const platform: MobileRuntimePlatform =
    Platform.OS === 'android' ? 'android' : 'ios';

  return values[platform];
}

function normalizeBaseUrl(value: string) {
  return value.endsWith('/') ? value.slice(0, -1) : value;
}
