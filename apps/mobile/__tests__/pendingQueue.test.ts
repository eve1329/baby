import {
  PendingLocationUploadQueue,
  type PendingLocationUpload,
} from '../src/location/pendingQueue';

function createSample(overrides: Partial<PendingLocationUpload> = {}): PendingLocationUpload {
  return {
    accuracyMeters: 8,
    capturedAt: '2026-05-25T09:00:00.000Z',
    clientId: 'sample-1',
    latitude: 31.2304,
    longitude: 121.4737,
    source: 'debug',
    ...overrides,
  };
}

test('flushes queued samples and persists the empty state after successful uploads', async () => {
  let persisted: PendingLocationUpload[] = [];
  const uploaded: PendingLocationUpload[] = [];

  const queue = new PendingLocationUploadQueue({
    load: async () => persisted,
    save: async (nextQueue) => {
      persisted = [...nextQueue];
    },
    upload: async (sample) => {
      uploaded.push(sample);
    },
  });

  await queue.add(createSample());
  await queue.add(createSample({
    clientId: 'sample-2',
    latitude: 39.9042,
    longitude: 116.4074,
  }));

  expect(queue.snapshot()).toHaveLength(2);

  await queue.flush();

  expect(uploaded.map((sample) => sample.clientId)).toEqual([
    'sample-1',
    'sample-2',
  ]);
  expect(queue.snapshot()).toEqual([]);
  expect(persisted).toEqual([]);
});

test('keeps failed uploads in order and retries them on the next flush', async () => {
  let persisted: PendingLocationUpload[] = [];
  const attempts: string[] = [];
  let shouldFail = true;

  const queue = new PendingLocationUploadQueue({
    load: async () => persisted,
    save: async (nextQueue) => {
      persisted = [...nextQueue];
    },
    upload: async (sample) => {
      attempts.push(sample.clientId);

      if (shouldFail) {
        throw new Error('Network offline');
      }
    },
  });

  await queue.add(createSample());
  await queue.add(createSample({
    clientId: 'sample-2',
    latitude: 48.8566,
    longitude: 2.3522,
  }));

  await expect(queue.flush()).rejects.toThrow('Network offline');
  expect(queue.snapshot().map((sample) => sample.clientId)).toEqual([
    'sample-1',
    'sample-2',
  ]);

  shouldFail = false;
  await queue.flush();

  expect(attempts).toEqual([
    'sample-1',
    'sample-1',
    'sample-2',
  ]);
  expect(queue.snapshot()).toEqual([]);
});

test('clears queued samples immediately when sharing is paused or revoked', async () => {
  let persisted: PendingLocationUpload[] = [];

  const queue = new PendingLocationUploadQueue({
    load: async () => persisted,
    save: async (nextQueue) => {
      persisted = [...nextQueue];
    },
    upload: async () => undefined,
  });

  await queue.add(createSample());
  await queue.add(createSample({
    clientId: 'sample-2',
  }));

  expect(queue.snapshot()).toHaveLength(2);

  await queue.clear();

  expect(queue.snapshot()).toEqual([]);
  expect(persisted).toEqual([]);
});
