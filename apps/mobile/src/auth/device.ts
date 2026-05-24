import { Platform } from 'react-native';
import type { AuthPlatform } from './types';

const defaultDeviceId = `${Platform.OS}-simulator-device`;
const defaultDeviceLabel =
  Platform.OS === 'ios' ? 'iOS Simulator' : 'Android Emulator';

export function getDeviceMetadata(): {
  deviceId: string;
  deviceLabel: string;
  platform: AuthPlatform;
} {
  return {
    deviceId: defaultDeviceId,
    deviceLabel: defaultDeviceLabel,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
  };
}
