import type {
  LocationPlaceSummary,
  LocationPointSummary,
  LocationReminderEventSummary,
  PairingUserSummary,
  SharingStateResponse,
} from '@baby/shared';

type RealtimeSocket = {
  readyState: number;
  send: (payload: string) => void;
  close: () => void;
  on: (event: 'close' | 'error', handler: () => void) => void;
};

const openReadyState = 1;

export class LocationRealtimeHub {
  private readonly socketsByUserId = new Map<string, Set<RealtimeSocket>>();

  register(userId: string, socket: RealtimeSocket) {
    const sockets = this.socketsByUserId.get(userId) ?? new Set<RealtimeSocket>();
    sockets.add(socket);
    this.socketsByUserId.set(userId, sockets);

    const cleanup = () => {
      this.unregister(userId, socket);
    };

    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  publishPartnerLocation(
    viewerUserId: string,
    pairingId: string,
    partner: PairingUserSummary,
    location: LocationPointSummary,
  ) {
    this.publish(viewerUserId, {
      location,
      pairingId,
      partner,
      type: 'partner-location-updated',
    });
  }

  publishSharingState(sharingState: SharingStateResponse) {
    const selfEvent = {
      sharingState,
      type: 'sharing-state-updated',
    } as const;
    const partnerEvent = {
      sharingState: invertSharingState(sharingState),
      type: 'sharing-state-updated',
    } as const;

    this.publish(sharingState.self.user.id, selfEvent);
    this.publish(sharingState.partner.user.id, partnerEvent);
  }

  publishReminderEvent(
    userId: string,
    place: LocationPlaceSummary,
    event: LocationReminderEventSummary,
  ) {
    this.publish(userId, {
      event,
      place,
      type: 'location-reminder-triggered',
    });
  }

  private unregister(userId: string, socket: RealtimeSocket) {
    const sockets = this.socketsByUserId.get(userId);

    if (!sockets) {
      return;
    }

    sockets.delete(socket);

    if (sockets.size === 0) {
      this.socketsByUserId.delete(userId);
    }
  }

  private publish(userId: string, event: object) {
    const sockets = this.socketsByUserId.get(userId);

    if (!sockets || sockets.size === 0) {
      return;
    }

    const payload = JSON.stringify(event);

    for (const socket of sockets) {
      if (socket.readyState !== openReadyState) {
        this.unregister(userId, socket);
        continue;
      }

      try {
        socket.send(payload);
      } catch {
        this.unregister(userId, socket);
        socket.close();
      }
    }
  }
}

function invertSharingState(sharingState: SharingStateResponse): SharingStateResponse {
  return {
    pairing: {
      ...sharingState.pairing,
      partner: sharingState.self.user,
    },
    partner: sharingState.self,
    self: sharingState.partner,
  };
}
