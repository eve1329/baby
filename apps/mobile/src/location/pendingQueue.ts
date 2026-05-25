import type { UploadLocationSampleRequest } from '@baby/shared';

export type PendingLocationUpload = Required<
  Pick<UploadLocationSampleRequest, 'latitude' | 'longitude' | 'source'>
> &
  Pick<UploadLocationSampleRequest, 'accuracyMeters' | 'capturedAt'> & {
    clientId: string;
  };

type PendingLocationUploadQueueOptions = {
  load: () => Promise<PendingLocationUpload[]>;
  save: (queue: PendingLocationUpload[]) => Promise<void>;
  upload: (sample: PendingLocationUpload) => Promise<void>;
};

export class PendingLocationUploadQueue {
  private readonly load: PendingLocationUploadQueueOptions['load'];
  private readonly save: PendingLocationUploadQueueOptions['save'];
  private readonly upload: PendingLocationUploadQueueOptions['upload'];
  private queue: PendingLocationUpload[] = [];
  private isLoaded = false;
  private activeFlush: Promise<void> | null = null;

  constructor(options: PendingLocationUploadQueueOptions) {
    this.load = options.load;
    this.save = options.save;
    this.upload = options.upload;
  }

  async add(sample: PendingLocationUpload) {
    await this.ensureLoaded();
    this.queue = [...this.queue, sample];
    await this.save(this.queue);
  }

  async clear() {
    await this.ensureLoaded();
    this.queue = [];
    await this.save(this.queue);
  }

  snapshot() {
    return [...this.queue];
  }

  async flush() {
    await this.ensureLoaded();

    if (this.activeFlush) {
      return this.activeFlush;
    }

    this.activeFlush = this.runFlush();

    try {
      await this.activeFlush;
    } finally {
      this.activeFlush = null;
    }
  }

  private async runFlush() {
    while (this.queue.length > 0) {
      const nextSample = this.queue[0];

      if (!nextSample) {
        return;
      }

      await this.upload(nextSample);
      this.queue = this.queue.slice(1);
      await this.save(this.queue);
    }
  }

  private async ensureLoaded() {
    if (this.isLoaded) {
      return;
    }

    this.queue = await this.load();
    this.isLoaded = true;
  }
}
