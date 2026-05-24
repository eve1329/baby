import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AuthSuccessResponse } from './types';

export type StoredSession = AuthSuccessResponse;

const storageKey = 'baby.auth.session';

export async function loadStoredSession(): Promise<StoredSession | null> {
  const rawValue = await AsyncStorage.getItem(storageKey);

  if (!rawValue) {
    return null;
  }

  try {
    return JSON.parse(rawValue) as StoredSession;
  } catch {
    await AsyncStorage.removeItem(storageKey);
    return null;
  }
}

export async function saveStoredSession(session: StoredSession) {
  await AsyncStorage.setItem(storageKey, JSON.stringify(session));
}

export async function clearStoredSession() {
  await AsyncStorage.removeItem(storageKey);
}
