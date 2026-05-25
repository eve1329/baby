import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PendingLocationUpload } from './pendingQueue';

const pendingLocationStorageKey = 'baby.location.pendingUploads';

export async function loadPendingLocationUploads(): Promise<PendingLocationUpload[]> {
  const rawValue = await AsyncStorage.getItem(pendingLocationStorageKey);

  if (!rawValue) {
    return [];
  }

  try {
    const parsed = JSON.parse(rawValue) as PendingLocationUpload[];

    if (!Array.isArray(parsed)) {
      throw new Error('Pending upload storage is not an array.');
    }

    return parsed;
  } catch {
    await AsyncStorage.removeItem(pendingLocationStorageKey);
    return [];
  }
}

export async function savePendingLocationUploads(queue: PendingLocationUpload[]) {
  await AsyncStorage.setItem(pendingLocationStorageKey, JSON.stringify(queue));
}

export async function clearPendingLocationUploads() {
  await AsyncStorage.removeItem(pendingLocationStorageKey);
}
