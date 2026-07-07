import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Geolocation, {
  type GeolocationError,
  type GeolocationResponse,
} from '@react-native-community/geolocation';
import {
  AppState,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import type {
  LocationPlaceSummary,
  LocationPointSummary,
  LocationReminderEventSummary,
  LocationReverseGeocodeResponse,
  LocationStreamEvent,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  SharingStateResponse,
} from '@baby/shared';
import { createAuthApi } from '../auth/api';
import type { AuthSuccessResponse } from '../auth/types';
import { resolveWsBaseUrl } from '../config/runtime';
import {
  PendingLocationUploadQueue,
  type PendingLocationUpload,
} from './pendingQueue';
import {
  loadPendingLocationUploads,
  savePendingLocationUploads,
} from './storage';

type UseLocationSharingParams = {
  api: ReturnType<typeof createAuthApi>;
  session: AuthSuccessResponse | null;
  sharingState: SharingStateResponse | null;
  onAuthError: (error: unknown, fallbackMessage: string) => Promise<string | null>;
  onSharingStateSync: (nextSharingState: SharingStateResponse) => void;
};

type UseLocationSharingResult = {
  clearLocationNotice: () => void;
  injectDebugLocation: (
    latitude: number,
    longitude: number,
    accuracyMeters?: number | null,
  ) => Promise<void>;
  isLoadingHistory: boolean;
  isLoadingLatest: boolean;
  isStreamConnected: boolean;
  lastUploadedSelfLocation: LocationPointSummary | null;
  latestLocation: PartnerLatestLocationResponse | null;
  latestLocationAddress: LocationReverseGeocodeResponse | null;
  locationError: string | null;
  locationHistory: PartnerLocationHistoryResponse | null;
  locationPlaces: LocationPlaceSummary[];
  locationMessage: string | null;
  pendingUploadCount: number;
  refreshLocationState: () => Promise<void>;
  reminderEvents: LocationReminderEventSummary[];
  streamStatusText: string;
};

type LatestLocationAddressState = {
  address: LocationReverseGeocodeResponse;
  locationId: string;
};

export function useLocationSharing({
  api,
  session,
  sharingState,
  onAuthError,
  onSharingStateSync,
}: UseLocationSharingParams): UseLocationSharingResult {
  const sessionRef = useRef<AuthSuccessResponse | null>(session);
  const sharingStateRef = useRef<SharingStateResponse | null>(sharingState);
  const authErrorHandlerRef = useRef(onAuthError);
  const sharingStateSyncRef = useRef(onSharingStateSync);
  const queueRef = useRef<PendingLocationUploadQueue | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const websocketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const currentStreamTokenRef = useRef<string | null>(null);
  const appStateRef = useRef(AppState.currentState);
  const activeReverseGeocodeIdRef = useRef<string | null>(null);
  const latestLocationAddressIdRef = useRef<string | undefined>(undefined);

  const [latestLocation, setLatestLocation] =
    useState<PartnerLatestLocationResponse | null>(null);
  const [latestLocationAddressState, setLatestLocationAddressState] =
    useState<LatestLocationAddressState | null>(null);
  const [locationHistory, setLocationHistory] =
    useState<PartnerLocationHistoryResponse | null>(null);
  const [locationPlaces, setLocationPlaces] = useState<LocationPlaceSummary[]>([]);
  const [reminderEvents, setReminderEvents] =
    useState<LocationReminderEventSummary[]>([]);
  const [pendingUploadCount, setPendingUploadCount] = useState(0);
  const [lastUploadedSelfLocation, setLastUploadedSelfLocation] =
    useState<LocationPointSummary | null>(null);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [isLoadingLatest, setIsLoadingLatest] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [streamStatus, setStreamStatus] = useState<
    'disconnected' | 'connecting' | 'connected'
  >('disconnected');
  const latestLocationId = latestLocation?.latestLocation?.id ?? null;
  const latestLocationAddressId = latestLocationAddressState?.locationId;
  const latestLocationAddress =
    latestLocationAddressId === latestLocationId
      ? latestLocationAddressState?.address ?? null
      : null;

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    sharingStateRef.current = sharingState;
  }, [sharingState]);

  useEffect(() => {
    authErrorHandlerRef.current = onAuthError;
  }, [onAuthError]);

  useEffect(() => {
    sharingStateSyncRef.current = onSharingStateSync;
  }, [onSharingStateSync]);

  useEffect(() => {
    latestLocationAddressIdRef.current = latestLocationAddressId;
  }, [latestLocationAddressId]);

  const syncPendingUploadCount = useCallback(() => {
    setPendingUploadCount(queueRef.current?.snapshot().length ?? 0);
  }, []);

  const ensureQueue = useCallback(() => {
    if (queueRef.current) {
      return queueRef.current;
    }

    queueRef.current = new PendingLocationUploadQueue({
      load: loadPendingLocationUploads,
      save: async (queue) => {
        await savePendingLocationUploads(queue);
      },
      upload: async (sample) => {
        const currentSession = sessionRef.current;

        if (!currentSession) {
          throw new Error('Authentication required.');
        }

        try {
          const response = await api.uploadLocationSample(
            currentSession.accessToken,
            {
              accuracyMeters: sample.accuracyMeters,
              capturedAt: sample.capturedAt,
              latitude: sample.latitude,
              longitude: sample.longitude,
              source: sample.source,
            },
          );

          setLastUploadedSelfLocation(response.location);
          setLocationError(null);
        } catch (error) {
          const message = await authErrorHandlerRef.current(
            error,
            'Unable to sync the shared location right now.',
          );

          if (message) {
            setLocationError(message);
          }

          throw error;
        }
      },
    });

    return queueRef.current;
  }, [api]);

  const clearLocationNotice = useCallback(() => {
    setLocationMessage(null);
    setLocationError(null);
  }, []);

  const clearPendingUploads = useCallback(async () => {
    const queue = ensureQueue();
    await queue.clear();
    syncPendingUploadCount();
  }, [ensureQueue, syncPendingUploadCount]);

  const enqueueLocationSample = useCallback(
    async (
      sample: Omit<PendingLocationUpload, 'clientId'>,
      successMessage: string | null,
    ) => {
      const queue = ensureQueue();
      await queue.add({
        ...sample,
        clientId: buildClientSampleId(),
      });
      syncPendingUploadCount();

      try {
        await queue.flush();
        syncPendingUploadCount();

        if (successMessage) {
          setLocationMessage(successMessage);
        }
      } catch {
        syncPendingUploadCount();
      }
    },
    [ensureQueue, syncPendingUploadCount],
  );

  const flushPendingUploads = useCallback(async () => {
    const queue = ensureQueue();

    try {
      await queue.flush();
    } finally {
      syncPendingUploadCount();
    }
  }, [ensureQueue, syncPendingUploadCount]);

  const loadLatestLocation = useCallback(async () => {
    const currentSession = sessionRef.current;
    const currentSharingState = sharingStateRef.current;

    if (!currentSession || !currentSharingState) {
      setLatestLocation(null);
      return;
    }

    setIsLoadingLatest(true);

    try {
      const response = await api.getLatestPartnerLocation(currentSession.accessToken);
      setLatestLocation(response);
      setLocationError(null);
    } catch (error) {
      const message = await authErrorHandlerRef.current(
        error,
        'Unable to load the latest partner location right now.',
      );

      if (message) {
        setLocationError(message);
      }
    } finally {
      setIsLoadingLatest(false);
    }
  }, [api]);

  useEffect(() => {
    const currentSession = sessionRef.current;
    const latestPoint = latestLocation?.latestLocation;

    if (!currentSession || !latestPoint) {
      activeReverseGeocodeIdRef.current = null;
      setLatestLocationAddressState(null);
      return;
    }

    if (
      latestLocationAddressIdRef.current === latestPoint.id ||
      activeReverseGeocodeIdRef.current === latestPoint.id
    ) {
      return;
    }

    activeReverseGeocodeIdRef.current = latestPoint.id;
    setLatestLocationAddressState(null);
    let isCancelled = false;

    api.reverseGeocodeLocation(
      currentSession.accessToken,
      latestPoint.latitude,
      latestPoint.longitude,
    ).then((address) => {
      if (!isCancelled) {
        activeReverseGeocodeIdRef.current = null;
        setLatestLocationAddressState({
          address,
          locationId: latestPoint.id,
        });
      }
    }).catch((error) => {
      if (!isCancelled) {
        activeReverseGeocodeIdRef.current = null;
        setLatestLocationAddressState(null);
        authErrorHandlerRef.current(
          error,
          'Unable to resolve the latest partner address right now.',
        ).catch(() => undefined);
      }
    });

    return () => {
      isCancelled = true;
      if (activeReverseGeocodeIdRef.current === latestPoint.id) {
        activeReverseGeocodeIdRef.current = null;
      }
    };
  }, [api, latestLocation]);

  const loadLocationHistory = useCallback(async () => {
    const currentSession = sessionRef.current;
    const currentSharingState = sharingStateRef.current;

    if (!currentSession || !currentSharingState) {
      setLocationHistory(null);
      return;
    }

    setIsLoadingHistory(true);

    try {
      const response = await api.getPartnerLocationHistory(currentSession.accessToken);
      setLocationHistory(response);
      setLocationError(null);
    } catch (error) {
      const message = await authErrorHandlerRef.current(
        error,
        'Unable to load the 7-day partner history right now.',
      );

      if (message) {
        setLocationError(message);
      }
    } finally {
      setIsLoadingHistory(false);
    }
  }, [api]);

  const loadLocationPlaces = useCallback(async () => {
    const currentSession = sessionRef.current;

    if (!currentSession?.pairing) {
      setLocationPlaces([]);
      return;
    }

    try {
      const response = await api.getLocationPlaces(currentSession.accessToken);
      setLocationPlaces(response.places);
      setLocationError(null);
    } catch (error) {
      const message = await authErrorHandlerRef.current(
        error,
        'Unable to load saved places right now.',
      );

      if (message) {
        setLocationError(message);
      }
    }
  }, [api]);

  const loadReminderEvents = useCallback(async () => {
    const currentSession = sessionRef.current;

    if (!currentSession?.pairing) {
      setReminderEvents([]);
      return;
    }

    try {
      const response = await api.getLocationReminderEvents(currentSession.accessToken);
      setReminderEvents(response.events);
      setLocationError(null);
    } catch (error) {
      const message = await authErrorHandlerRef.current(
        error,
        'Unable to load recent place reminders right now.',
      );

      if (message) {
        setLocationError(message);
      }
    }
  }, [api]);

  const refreshLocationState = useCallback(async () => {
    await flushPendingUploads();

    const currentSession = sessionRef.current;

    if (!currentSession) {
      return;
    }

    try {
      const nextSharingState = await api.getSharingState(currentSession.accessToken);
      sharingStateRef.current = nextSharingState;
      sharingStateSyncRef.current(nextSharingState);
    } catch (error) {
      const message = await authErrorHandlerRef.current(
        error,
        'Unable to refresh the sharing state right now.',
      );

      if (message) {
        setLocationError(message);
      }
    }

    await Promise.all([
      loadLatestLocation(),
      loadLocationHistory(),
      loadLocationPlaces(),
      loadReminderEvents(),
    ]);
  }, [
    api,
    flushPendingUploads,
    loadLatestLocation,
    loadLocationHistory,
    loadLocationPlaces,
    loadReminderEvents,
  ]);

  const handlePositionSuccess = useCallback(
    async (
      position: Pick<GeolocationResponse, 'coords' | 'timestamp'>,
      source: 'device' | 'debug',
      successMessage: string | null = null,
    ) => {
      await enqueueLocationSample(
        {
          accuracyMeters:
            typeof position.coords.accuracy === 'number'
              ? position.coords.accuracy
              : null,
          capturedAt: new Date(position.timestamp).toISOString(),
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          source,
        },
        successMessage,
      );
    },
    [enqueueLocationSample],
  );

  const handlePositionError = useCallback((error: Pick<GeolocationError, 'code' | 'message'>) => {
    if (error.code === 1) {
      setLocationError('Location permission is required before sharing live updates.');
      return;
    }

    setLocationError(error.message || 'Unable to read the current device location.');
  }, []);

  const captureCurrentPosition = useCallback(() => {
    Geolocation.getCurrentPosition(
      (position) => {
        handlePositionSuccess(position, 'device').catch(() => undefined);
      },
      handlePositionError,
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15_000,
      },
    );
  }, [handlePositionError, handlePositionSuccess]);

  const requestLocationPermission = useCallback(async () => {
    if (Platform.OS === 'android') {
      const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      );

      if (result !== PermissionsAndroid.RESULTS.GRANTED) {
        setLocationError('Location permission is required before sharing live updates.');
        return false;
      }

      return true;
    }

    const requestAuthorization = (
      Geolocation as unknown as {
        requestAuthorization?: (
          authorizationLevel?: 'always' | 'whenInUse',
        ) => Promise<string> | string;
      }
    ).requestAuthorization;

    if (!requestAuthorization) {
      return true;
    }

    try {
      const permissionResult = await requestAuthorization('whenInUse');

      if (
        permissionResult &&
        permissionResult !== 'granted' &&
        permissionResult !== 'authorized'
      ) {
        setLocationError('Location permission is required before sharing live updates.');
        return false;
      }
    } catch {
      return true;
    }

    return true;
  }, []);

  const stopWatchingPosition = useCallback(() => {
    if (watchIdRef.current !== null) {
      Geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    if (typeof Geolocation.stopObserving === 'function') {
      Geolocation.stopObserving();
    }
  }, []);

  const startWatchingPosition = useCallback(async () => {
    if (watchIdRef.current !== null) {
      return;
    }

    const granted = await requestLocationPermission();

    if (!granted) {
      return;
    }

    watchIdRef.current = Geolocation.watchPosition(
      (position) => {
        handlePositionSuccess(position, 'device').catch(() => undefined);
      },
      handlePositionError,
      {
        distanceFilter: 1,
        enableHighAccuracy: true,
        fastestInterval: 3_000,
        interval: 5_000,
        useSignificantChanges: false,
      },
    );
  }, [handlePositionError, handlePositionSuccess, requestLocationPermission]);

  const injectDebugLocation = useCallback(
    async (
      latitude: number,
      longitude: number,
      accuracyMeters?: number | null,
    ) => {
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
        setLocationError('Latitude must be between -90 and 90.');
        return;
      }

      if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        setLocationError('Longitude must be between -180 and 180.');
        return;
      }

      await enqueueLocationSample(
        {
          accuracyMeters:
            typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters)
              ? accuracyMeters
              : null,
          capturedAt: new Date().toISOString(),
          latitude,
          longitude,
          source: 'debug',
        },
        'Debug location sample uploaded.',
      );
    },
    [enqueueLocationSample],
  );

  const closeStream = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    if (websocketRef.current) {
      const socket = websocketRef.current;
      websocketRef.current = null;
      socket.close();
    }

    currentStreamTokenRef.current = null;
    setStreamStatus('disconnected');
  }, []);

  const handleStreamMessage = useCallback((event: LocationStreamEvent) => {
    if (event.type === 'partner-location-updated') {
      setLatestLocation((current) => {
        if (!current) {
          return {
            latestLocation: event.location,
            pairing: {
              createdAt: sharingStateRef.current?.pairing.createdAt ?? event.location.receivedAt,
              id: event.pairingId,
              partner: event.partner,
            },
            partner: event.partner,
            serverTime: new Date().toISOString(),
            sharingStatus: 'enabled',
          };
        }

        return {
          ...current,
          latestLocation: event.location,
          partner: event.partner,
          serverTime: new Date().toISOString(),
          sharingStatus: 'enabled',
        };
      });

      setLocationHistory((current) => {
        if (!current) {
          return current;
        }

        return {
          ...current,
          history: mergeLocationHistory(current.history, event.location),
          partner: event.partner,
          serverTime: new Date().toISOString(),
        };
      });

      return;
    }

    if (event.type === 'location-reminder-triggered') {
      setLocationPlaces((current) => mergeLocationPlaces(current, event.place));
      setReminderEvents((current) => mergeReminderEvents(current, event.event));
      setLocationMessage(
        `Latest reminder: ${event.event.kind} at ${event.place.label}.`,
      );
      return;
    }

    sharingStateRef.current = event.sharingState;
    sharingStateSyncRef.current(event.sharingState);

    if (event.sharingState.partner.status !== 'enabled') {
      setLatestLocation(null);
      setLocationHistory(null);
      return;
    }

    Promise.all([
      loadLatestLocation(),
      loadLocationHistory(),
      loadLocationPlaces(),
      loadReminderEvents(),
    ]).catch(() => undefined);
  }, [
    loadLatestLocation,
    loadLocationHistory,
    loadLocationPlaces,
    loadReminderEvents,
  ]);

  const connectStream = useCallback(() => {
    const currentSession = sessionRef.current;

    if (!currentSession) {
      closeStream();
      return;
    }

    if (
      websocketRef.current &&
      currentStreamTokenRef.current === currentSession.accessToken
    ) {
      return;
    }

    closeStream();
    setStreamStatus('connecting');
    currentStreamTokenRef.current = currentSession.accessToken;

    const baseUrl = resolveWsBaseUrl();
    const socket = new WebSocket(
      `${baseUrl}/location/stream?accessToken=${encodeURIComponent(currentSession.accessToken)}`,
    );

    websocketRef.current = socket;

    socket.onopen = () => {
      reconnectAttemptRef.current = 0;
      setStreamStatus('connected');
      refreshLocationState().catch(() => undefined);
    };

    socket.onmessage = (rawEvent) => {
      try {
        const payload = JSON.parse(rawEvent.data as string) as LocationStreamEvent;
        handleStreamMessage(payload);
      } catch {
        // Ignore malformed payloads from stale sockets.
      }
    };

    socket.onerror = () => {
      setStreamStatus('disconnected');
    };

    socket.onclose = () => {
      setStreamStatus('disconnected');
      websocketRef.current = null;

      if (!sessionRef.current) {
        return;
      }

      const attempt = reconnectAttemptRef.current + 1;
      reconnectAttemptRef.current = attempt;
      const delayMs = Math.min(5_000, attempt * 1_000);

      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        connectStream();
      }, delayMs);
    };
  }, [closeStream, handleStreamMessage, refreshLocationState]);

  useEffect(() => {
    if (!session) {
      setLatestLocation(null);
      setLocationHistory(null);
      setLocationPlaces([]);
      setLastUploadedSelfLocation(null);
      setLocationMessage(null);
      setReminderEvents([]);
      stopWatchingPosition();
      closeStream();
      clearPendingUploads().catch(() => undefined);
      return;
    }

    connectStream();
  }, [clearPendingUploads, closeStream, connectStream, session, stopWatchingPosition]);

  useEffect(() => {
    if (!sharingState) {
      stopWatchingPosition();
      setLatestLocation(null);
      setLocationHistory(null);
      setLocationPlaces([]);
      setReminderEvents([]);
      return;
    }

    if (sharingState.self.status === 'enabled') {
      startWatchingPosition().then(() => {
        captureCurrentPosition();
        flushPendingUploads().catch(() => undefined);
      });
    } else {
      stopWatchingPosition();
      clearPendingUploads().catch(() => undefined);
    }

    Promise.all([
      loadLatestLocation(),
      loadLocationHistory(),
      loadLocationPlaces(),
      loadReminderEvents(),
    ]).catch(() => undefined);
  }, [
    captureCurrentPosition,
    clearPendingUploads,
    flushPendingUploads,
    loadLatestLocation,
    loadLocationHistory,
    loadLocationPlaces,
    loadReminderEvents,
    sharingState,
    sharingState?.pairing.id,
    sharingState?.partner.status,
    sharingState?.self.status,
    startWatchingPosition,
    stopWatchingPosition,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;

      if (
        previousState.match(/inactive|background/) &&
        nextState === 'active'
      ) {
        connectStream();

        if (sharingStateRef.current?.self.status === 'enabled') {
          captureCurrentPosition();
          flushPendingUploads().catch(() => undefined);
        }

        refreshLocationState().catch(() => undefined);
      }
    });

    return () => {
      subscription.remove();
    };
  }, [captureCurrentPosition, connectStream, flushPendingUploads, refreshLocationState]);

  useEffect(() => {
    return () => {
      stopWatchingPosition();
      closeStream();
    };
  }, [closeStream, stopWatchingPosition]);

  const streamStatusText = useMemo(() => {
    if (streamStatus === 'connected') {
      return 'Live sync connected';
    }

    if (streamStatus === 'connecting') {
      return 'Reconnecting live sync…';
    }

    return 'Live sync offline — changes will retry automatically.';
  }, [streamStatus]);

  return {
    clearLocationNotice,
    injectDebugLocation,
    isLoadingHistory,
    isLoadingLatest,
    isStreamConnected: streamStatus === 'connected',
    lastUploadedSelfLocation,
    latestLocation,
    latestLocationAddress,
    locationError,
    locationHistory,
    locationPlaces,
    locationMessage,
    pendingUploadCount,
    refreshLocationState,
    reminderEvents,
    streamStatusText,
  };
}

function buildClientSampleId() {
  return `loc-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function mergeLocationHistory(
  currentHistory: LocationPointSummary[],
  nextLocation: LocationPointSummary,
) {
  const nextHistory = [
    nextLocation,
    ...currentHistory.filter((entry) => entry.id !== nextLocation.id),
  ];

  return nextHistory.sort((left, right) => {
    const leftTime = new Date(left.capturedAt).getTime();
    const rightTime = new Date(right.capturedAt).getTime();
    return rightTime - leftTime;
  });
}

function mergeLocationPlaces(
  currentPlaces: LocationPlaceSummary[],
  nextPlace: LocationPlaceSummary,
) {
  return [
    nextPlace,
    ...currentPlaces.filter((place) => place.id !== nextPlace.id),
  ].sort((left, right) => left.label.localeCompare(right.label));
}

function mergeReminderEvents(
  currentEvents: LocationReminderEventSummary[],
  nextEvent: LocationReminderEventSummary,
) {
  const nextEvents = [
    nextEvent,
    ...currentEvents.filter((event) => event.id !== nextEvent.id),
  ];

  return nextEvents
    .sort((left, right) => {
      const leftTime = new Date(left.triggeredAt).getTime();
      const rightTime = new Date(right.triggeredAt).getTime();
      return rightTime - leftTime;
    })
    .slice(0, 50);
}
