import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextStyle,
  useColorScheme,
  View,
  ViewStyle,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { createAuthApi } from './src/auth/api';
import { getDeviceMetadata } from './src/auth/device';
import {
  clearStoredSession,
  loadStoredSession,
  saveStoredSession,
} from './src/auth/storage';
import type {
  ActivePairingSummary,
  AuthSessionState,
  AuthSuccessResponse,
  LocationPlaceSummary,
  LocationPointSummary,
  LocationReminderEventSummary,
  LocationReverseGeocodeResponse,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  PairingInvitationListResponse,
  PairingInvitationSummary,
  SharingStateResponse,
  SharingStatus,
} from './src/auth/types';
import { useLocationSharing } from './src/location/useLocationSharing';

type AuthMode = 'login' | 'register';
type ProtectedTab = 'home' | 'sharing' | 'latest' | 'history';
type SharingAction = 'enable' | 'pause' | 'revoke';

type AuthFormState = {
  email: string;
  password: string;
};

type ProtectedSurfaceProps = {
  activeInvitationId: string | null;
  activePairing: ActivePairingSummary | null;
  activeSharingAction: SharingAction | null;
  activeSharingStatus: SharingStatus;
  activeTab: ProtectedTab;
  bodyStyle: StyleProp<TextStyle>;
  debugAccuracy: string;
  debugLatitude: string;
  debugLongitude: string;
  freshnessNow: number;
  inviteeEmail: string;
  invitations: PairingInvitationListResponse;
  isLoadingHistory: boolean;
  isLoadingLatest: boolean;
  isLoadingProtectedState: boolean;
  isSubmittingInvite: boolean;
  lastUploadedSelfLocation: LocationPointSummary | null;
  latestLocation: PartnerLatestLocationResponse | null;
  latestLocationAddress: LocationReverseGeocodeResponse | null;
  locationError: string | null;
  locationHistory: PartnerLocationHistoryResponse | null;
  locationPlaces: LocationPlaceSummary[];
  locationMessage: string | null;
  onChangeDebugAccuracy: (value: string) => void;
  onChangeDebugLatitude: (value: string) => void;
  onChangeDebugLongitude: (value: string) => void;
  onAcceptInvitation: (invitationId: string) => void;
  onChangeInviteeEmail: (email: string) => void;
  onClearLocationNotice: () => void;
  onInjectDebugLocation: () => void;
  onRunSharingAction: (action: SharingAction) => void;
  partnerSharing: SharingStatus;
  pendingUploadCount: number;
  reminderEvents: LocationReminderEventSummary[];
  sharingState: SharingStateResponse | null;
  streamStatusText: string;
  submitInvitation: () => void;
  surfaceStyle: StyleProp<ViewStyle>;
  titleStyle: StyleProp<TextStyle>;
};

const initialFormState: AuthFormState = {
  email: '',
  password: '',
};

const emptyInvitations: PairingInvitationListResponse = {
  incoming: [],
  outgoing: [],
};

const authResetMessages = new Set([
  'Authentication required.',
  'Session expired. Please log in again.',
  'Your session expired. Please sign in again.',
]);

function App() {
  const isDarkMode = useColorScheme() === 'dark';

  return (
    <SafeAreaProvider>
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />
      <AppContent />
    </SafeAreaProvider>
  );
}

function AppContent() {
  const safeAreaInsets = useSafeAreaInsets();
  const isDarkMode = useColorScheme() === 'dark';
  const authApi = useMemo(() => createAuthApi(), []);
  const backgroundStyle = isDarkMode
    ? styles.containerDark
    : styles.containerLight;
  const cardStyle = isDarkMode ? styles.cardDark : styles.cardLight;
  const titleStyle = isDarkMode ? styles.titleDark : styles.titleLight;
  const bodyStyle = isDarkMode ? styles.bodyDark : styles.bodyLight;
  const surfaceStyle = isDarkMode ? styles.surfaceDark : styles.surfaceLight;
  const fieldStyle = isDarkMode ? styles.fieldDark : styles.fieldLight;
  const fieldTextStyle = isDarkMode ? styles.fieldTextDark : styles.fieldTextLight;

  const [isRestoring, setIsRestoring] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>('register');
  const [authForm, setAuthForm] = useState<AuthFormState>(initialFormState);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [session, setSession] = useState<AuthSuccessResponse | null>(null);
  const [activeTab, setActiveTab] = useState<ProtectedTab>('home');
  const [invitations, setInvitations] =
    useState<PairingInvitationListResponse>(emptyInvitations);
  const [sharingState, setSharingState] = useState<SharingStateResponse | null>(null);
  const [inviteeEmail, setInviteeEmail] = useState('');
  const [protectedMessage, setProtectedMessage] = useState<string | null>(null);
  const [protectedError, setProtectedError] = useState<string | null>(null);
  const [isValidatingSession, setIsValidatingSession] = useState(false);
  const [isLoadingProtectedState, setIsLoadingProtectedState] = useState(false);
  const [isSubmittingInvite, setIsSubmittingInvite] = useState(false);
  const [activeInvitationId, setActiveInvitationId] = useState<string | null>(null);
  const [activeSharingAction, setActiveSharingAction] =
    useState<SharingAction | null>(null);
  const [debugLatitude, setDebugLatitude] = useState('');
  const [debugLongitude, setDebugLongitude] = useState('');
  const [debugAccuracy, setDebugAccuracy] = useState('');
  const [freshnessNow, setFreshnessNow] = useState(() => Date.now());
  const activeSessionRef = useRef<AuthSuccessResponse | null>(null);
  const lastValidatedKeyRef = useRef<string | null>(null);
  const protectedLoadRequestRef = useRef(0);

  useEffect(() => {
    activeSessionRef.current = session;
  }, [session]);

  useEffect(() => {
    const intervalId = setInterval(() => {
      setFreshnessNow(Date.now());
    }, 30_000);

    return () => {
      clearInterval(intervalId);
    };
  }, []);

  const resetProtectedState = useCallback(() => {
    setActiveTab('home');
    setInvitations(emptyInvitations);
    setSharingState(null);
    setInviteeEmail('');
    setProtectedMessage(null);
    setProtectedError(null);
    setIsLoadingProtectedState(false);
    setIsSubmittingInvite(false);
    setActiveInvitationId(null);
    setActiveSharingAction(null);
  }, []);

  const persistSession = useCallback(async (nextSession: AuthSuccessResponse) => {
    activeSessionRef.current = nextSession;
    setSession(nextSession);
    await saveStoredSession(nextSession);
  }, []);

  const applyAuthenticatedSession = useCallback(
    async (nextSession: AuthSuccessResponse) => {
      setAuthError(null);
      resetProtectedState();
      lastValidatedKeyRef.current = null;
      await persistSession(nextSession);
    },
    [persistSession, resetProtectedState],
  );

  const resetToAuth = useCallback(
    async (message?: string) => {
      await clearStoredSession();
      activeSessionRef.current = null;
      setSession(null);
      setIsSubmitting(false);
      resetProtectedState();
      lastValidatedKeyRef.current = null;
      setAuthMode('login');
      setAuthForm(initialFormState);
      setAuthError(message ?? null);
    },
    [resetProtectedState],
  );

  const syncSessionState = useCallback(
    async (nextState: AuthSessionState) => {
      const currentSession = activeSessionRef.current;

      if (!currentSession) {
        return;
      }

      const nextSession: AuthSuccessResponse = {
        ...currentSession,
        ...nextState,
      };

      if (isSamePairing(currentSession.pairing, nextSession.pairing)) {
        activeSessionRef.current = nextSession;
        setSession(nextSession);
        return;
      }

      await persistSession(nextSession);
    },
    [persistSession],
  );

  const handleProtectedAuthError = useCallback(
    async (error: unknown, fallbackMessage: string) => {
      const message = getErrorMessage(error, fallbackMessage);

      if (authResetMessages.has(message)) {
        await resetToAuth(message);
        return null;
      }

      return message;
    },
    [resetToAuth],
  );

  const handleSharingStateSync = useCallback(
    (nextSharingState: SharingStateResponse) => {
      setSharingState(nextSharingState);

      const currentSession = activeSessionRef.current;

      if (!currentSession) {
        return;
      }

      syncSessionState({
        pairing: nextSharingState.pairing,
        session: currentSession.session,
        user: currentSession.user,
      }).catch(() => undefined);
    },
    [syncSessionState],
  );

  const loadProtectedState = useCallback(
    async (currentSession: AuthSuccessResponse) => {
      const requestId = protectedLoadRequestRef.current + 1;
      protectedLoadRequestRef.current = requestId;
      setIsLoadingProtectedState(true);

      try {
        const [pairingResponse, invitationResponse] = await Promise.all([
          authApi.getActivePairing(currentSession.accessToken),
          authApi.listPairingInvitations(currentSession.accessToken),
        ]);

        if (protectedLoadRequestRef.current !== requestId) {
          return;
        }

        setInvitations(invitationResponse);
        setProtectedError(null);

        await syncSessionState({
          user: currentSession.user,
          session: currentSession.session,
          pairing: pairingResponse.pairing,
        });

        if (!pairingResponse.pairing) {
          setSharingState(null);
          return;
        }

        try {
          const nextSharingState = await authApi.getSharingState(
            currentSession.accessToken,
          );

          if (protectedLoadRequestRef.current !== requestId) {
            return;
          }

          setSharingState(nextSharingState);
        } catch (error) {
          if (protectedLoadRequestRef.current !== requestId) {
            return;
          }

          const message = getErrorMessage(
            error,
            'Unable to load sharing state right now.',
          );

          if (message === 'Complete pairing before managing sharing.') {
            setSharingState(null);
            setProtectedError(null);
            return;
          }

          throw error;
        }
      } catch (error) {
        if (protectedLoadRequestRef.current !== requestId) {
          return;
        }

        const message = await handleProtectedAuthError(
          error,
          'Unable to load pairing and sharing right now.',
        );

        if (message) {
          setProtectedError(message);
        }
      } finally {
        if (protectedLoadRequestRef.current === requestId) {
          setIsLoadingProtectedState(false);
        }
      }
    },
    [authApi, handleProtectedAuthError, syncSessionState],
  );

  const validateSession = useCallback(
    async (currentSession: AuthSuccessResponse) => {
      setIsValidatingSession(true);
      try {
        const me = await authApi.me(currentSession.accessToken);
        await syncSessionState(me);
      } catch {
        await resetToAuth('Your session expired. Please sign in again.');
      } finally {
        setIsValidatingSession(false);
      }
    },
    [authApi, resetToAuth, syncSessionState],
  );

  useEffect(() => {
    let isMounted = true;

    const restore = async () => {
      try {
        const storedSession = await loadStoredSession();

        if (!storedSession) {
          return;
        }

        const refreshed = await authApi.refresh(storedSession.refreshToken);
        const me = await authApi.me(refreshed.accessToken);

        if (!isMounted) {
          return;
        }

        await applyAuthenticatedSession({
          ...refreshed,
          ...me,
        });
      } catch {
        if (isMounted) {
          await clearStoredSession();
        }
      } finally {
        if (isMounted) {
          setIsRestoring(false);
        }
      }
    };

    restore().catch(() => undefined);

    return () => {
      isMounted = false;
    };
  }, [applyAuthenticatedSession, authApi]);

  useEffect(() => {
    const currentSession = activeSessionRef.current;

    if (!currentSession) {
      return;
    }

    const validationKey = `${currentSession.session.id}:${activeTab}`;

    if (lastValidatedKeyRef.current === validationKey) {
      return;
    }

    lastValidatedKeyRef.current = validationKey;
    validateSession(currentSession).catch(() => undefined);
  }, [activeTab, session?.session.id, validateSession]);

  useEffect(() => {
    const currentSession = activeSessionRef.current;

    if (!currentSession) {
      return;
    }

    loadProtectedState(currentSession).catch(() => undefined);
  }, [activeTab, loadProtectedState, session?.pairing?.id, session?.session.id]);

  const submitAuth = useCallback(async () => {
    const normalizedEmail = authForm.email.trim().toLowerCase();
    const password = authForm.password.trim();

    if (!normalizedEmail || !password) {
      setAuthError('Enter both email and password.');
      return;
    }

    setIsSubmitting(true);
    setAuthError(null);

    try {
      const device = getDeviceMetadata();
      const payload = {
        email: normalizedEmail,
        password,
        ...device,
      };
      const nextSession =
        authMode === 'register'
          ? await authApi.register(payload)
          : await authApi.login(payload);

      await applyAuthenticatedSession(nextSession);
      setAuthForm(initialFormState);
    } catch (error) {
      setAuthError(getErrorMessage(error, 'Unable to continue right now.'));
    } finally {
      setIsSubmitting(false);
    }
  }, [applyAuthenticatedSession, authApi, authForm, authMode]);

  const submitInvitation = useCallback(async () => {
    const currentSession = activeSessionRef.current;
    const normalizedEmail = inviteeEmail.trim().toLowerCase();

    if (!currentSession) {
      return;
    }

    if (!normalizedEmail) {
      setProtectedError('Enter your partner’s email address.');
      return;
    }

    setIsSubmittingInvite(true);
    setProtectedError(null);
    setProtectedMessage(null);

    try {
      await authApi.createPairingInvitation(
        currentSession.accessToken,
        normalizedEmail,
      );
      setInviteeEmail('');
      await loadProtectedState(currentSession);
      setProtectedMessage('Invitation sent. Waiting for your partner to accept.');
    } catch (error) {
      const message = await handleProtectedAuthError(
        error,
        'Unable to send the invitation right now.',
      );

      if (message) {
        setProtectedError(message);
      }
    } finally {
      setIsSubmittingInvite(false);
    }
  }, [authApi, handleProtectedAuthError, inviteeEmail, loadProtectedState]);

  const acceptInvitation = useCallback(
    async (invitationId: string) => {
      const currentSession = activeSessionRef.current;

      if (!currentSession) {
        return;
      }

      setActiveInvitationId(invitationId);
      setProtectedError(null);
      setProtectedMessage(null);

      try {
        const response = await authApi.acceptPairingInvitation(
          currentSession.accessToken,
          invitationId,
        );

        await syncSessionState({
          user: currentSession.user,
          session: currentSession.session,
          pairing: response.pairing,
        });
        await loadProtectedState(activeSessionRef.current ?? currentSession);
        setProtectedMessage(
          `You are now paired with ${response.pairing.partner.email}. Sharing stays off until someone enables it.`,
        );
      } catch (error) {
        const message = await handleProtectedAuthError(
          error,
          'Unable to accept the invitation right now.',
        );

        if (message) {
          setProtectedError(message);
        }
      } finally {
        setActiveInvitationId(null);
      }
    },
    [authApi, handleProtectedAuthError, loadProtectedState, syncSessionState],
  );

  const runSharingAction = useCallback(
    async (action: SharingAction) => {
      const currentSession = activeSessionRef.current;

      if (!currentSession) {
        return;
      }

      setActiveSharingAction(action);
      setProtectedError(null);
      setProtectedMessage(null);

      try {
        const response =
          action === 'enable'
            ? await authApi.enableSharing(currentSession.accessToken)
            : action === 'pause'
              ? await authApi.pauseSharing(currentSession.accessToken)
              : await authApi.revokeSharing(currentSession.accessToken);

        setSharingState(response);
        await syncSessionState({
          user: currentSession.user,
          session: currentSession.session,
          pairing: response.pairing,
        });
        setProtectedMessage(getSharingSuccessMessage(action));
      } catch (error) {
        const message = await handleProtectedAuthError(
          error,
          'Unable to update sharing right now.',
        );

        if (message) {
          setProtectedError(message);
        }
      } finally {
        setActiveSharingAction(null);
      }
    },
    [authApi, handleProtectedAuthError, syncSessionState],
  );

  const {
    clearLocationNotice,
    injectDebugLocation,
    isLoadingHistory,
    isLoadingLatest,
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
  } = useLocationSharing({
    api: authApi,
    onAuthError: handleProtectedAuthError,
    onSharingStateSync: handleSharingStateSync,
    session,
    sharingState,
  });

  const submitDebugLocation = useCallback(async () => {
    const latitude = Number.parseFloat(debugLatitude);
    const longitude = Number.parseFloat(debugLongitude);
    const accuracy = debugAccuracy.trim()
      ? Number.parseFloat(debugAccuracy)
      : null;

    await injectDebugLocation(latitude, longitude, accuracy);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      setDebugLatitude('');
      setDebugLongitude('');
      setDebugAccuracy('');
    }
  }, [debugAccuracy, debugLatitude, debugLongitude, injectDebugLocation]);

  const logout = useCallback(async () => {
    const currentSession = activeSessionRef.current;

    if (!currentSession) {
      return;
    }

    try {
      await authApi.logout(currentSession.accessToken);
    } catch {
      // Local cleanup is enough if the server session was already invalid.
    }

    await resetToAuth();
  }, [authApi, resetToAuth]);

  const refreshProtectedSurface = useCallback(async () => {
    const currentSession = activeSessionRef.current;

    if (!currentSession) {
      return;
    }

    setProtectedError(null);
    setProtectedMessage(null);
    await validateSession(currentSession);
    if (activeSessionRef.current) {
      await loadProtectedState(activeSessionRef.current);
      await refreshLocationState();
      setProtectedMessage('Protected state refreshed.');
    }
  }, [loadProtectedState, refreshLocationState, validateSession]);

  const activePairing = session?.pairing ?? null;
  const activeSharing = sharingState?.self.status ?? 'disabled';
  const partnerSharing = sharingState?.partner.status ?? 'disabled';

  return (
    <ScrollView
      contentContainerStyle={[
        styles.container,
        backgroundStyle,
        {
          paddingTop: safeAreaInsets.top + 24,
          paddingBottom: safeAreaInsets.bottom + 24,
        },
      ]}>
      <View style={[styles.card, cardStyle]}>
        {isRestoring ? (
          <>
            <Text style={styles.eyebrow}>Restoring session</Text>
            <Text style={[styles.title, titleStyle]}>Checking this device…</Text>
            <Text style={[styles.body, bodyStyle]}>
              If your session is still valid, you will return directly to the protected area.
            </Text>
          </>
        ) : session ? (
          <>
            <Text style={styles.eyebrow}>Protected area</Text>
            <Text style={[styles.title, titleStyle]}>Welcome back</Text>
            <Text style={[styles.body, bodyStyle]}>
              Signed in as {session.user.email} on {session.session.deviceLabel}.
            </Text>
            <Text style={[styles.metaText, bodyStyle]} testID="session-device-text">
              Current device session: {session.session.platform} · {session.session.deviceId}
            </Text>

            <View style={styles.tabRow}>
              {renderTabButton('home', 'Home', activeTab, setActiveTab)}
              {renderTabButton('sharing', 'Sharing', activeTab, setActiveTab)}
              {renderTabButton('latest', 'Latest', activeTab, setActiveTab)}
              {renderTabButton('history', 'History', activeTab, setActiveTab)}
            </View>

            {protectedMessage ? (
              <Text style={styles.successText} testID="protected-message">
                {protectedMessage}
              </Text>
            ) : null}
            {protectedError ? (
              <Text style={styles.errorText} testID="protected-error">
                {protectedError}
              </Text>
            ) : null}
            {isValidatingSession ? (
              <Text style={styles.metaText}>Validating session…</Text>
            ) : null}

            {renderProtectedSurface({
              activeInvitationId,
              activePairing,
              activeSharingAction,
              activeSharingStatus: activeSharing,
              activeTab,
              bodyStyle,
              debugAccuracy,
              debugLatitude,
              debugLongitude,
              freshnessNow,
              inviteeEmail,
              invitations,
              isLoadingHistory,
              isLoadingLatest,
              isLoadingProtectedState,
              isSubmittingInvite,
              lastUploadedSelfLocation,
              latestLocation,
              latestLocationAddress,
              locationError,
              locationHistory,
              locationPlaces,
              locationMessage,
              onChangeDebugAccuracy: setDebugAccuracy,
              onChangeDebugLatitude: setDebugLatitude,
              onChangeDebugLongitude: setDebugLongitude,
              onAcceptInvitation: acceptInvitation,
              onChangeInviteeEmail: setInviteeEmail,
              onClearLocationNotice: clearLocationNotice,
              onInjectDebugLocation: () => {
                submitDebugLocation().catch(() => undefined);
              },
              onRunSharingAction: runSharingAction,
              partnerSharing,
              pendingUploadCount,
              reminderEvents,
              sharingState,
              streamStatusText,
              submitInvitation,
              surfaceStyle,
              titleStyle,
            })}

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                refreshProtectedSurface().catch(() => undefined);
              }}
              testID="protected-check-button"
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.buttonPressed,
              ]}>
              <Text style={styles.secondaryButtonText}>Refresh protected state</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                logout().catch(() => undefined);
              }}
              testID="logout-button"
              style={({ pressed }) => [
                styles.primaryButton,
                styles.dangerButton,
                pressed && styles.buttonPressed,
              ]}>
              <Text style={styles.primaryButtonText}>Log out</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.eyebrow}>Authentication</Text>
            <Text style={[styles.title, titleStyle]}>
              {authMode === 'register' ? 'Create your account' : 'Sign back in'}
            </Text>
            <Text style={[styles.body, bodyStyle]}>
              Email + password only. No SMS, social login, or hidden permissions.
            </Text>

            <View style={styles.modeRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setAuthMode('register');
                  setAuthError(null);
                }}
                testID="register-mode-button"
                style={[
                  styles.modeButton,
                  authMode === 'register' && styles.modeButtonActive,
                ]}>
                <Text
                  style={[
                    styles.modeButtonText,
                    authMode === 'register' && styles.modeButtonTextActive,
                  ]}>
                  Register
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setAuthMode('login');
                  setAuthError(null);
                }}
                testID="login-mode-button"
                style={[
                  styles.modeButton,
                  authMode === 'login' && styles.modeButtonActive,
                ]}>
                <Text
                  style={[
                    styles.modeButtonText,
                    authMode === 'login' && styles.modeButtonTextActive,
                  ]}>
                  Login
                </Text>
              </Pressable>
            </View>

            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              onChangeText={(email) => {
                setAuthForm((current) => ({ ...current, email }));
              }}
              placeholder="Email address"
              placeholderTextColor="#94a3b8"
              style={[styles.input, fieldStyle, fieldTextStyle]}
              testID="auth-email-input"
              value={authForm.email}
            />
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(password) => {
                setAuthForm((current) => ({ ...current, password }));
              }}
              placeholder="Password"
              placeholderTextColor="#94a3b8"
              secureTextEntry
              style={[styles.input, fieldStyle, fieldTextStyle]}
              testID="auth-password-input"
              value={authForm.password}
            />

            {authError ? <Text style={styles.errorText}>{authError}</Text> : null}

            <Pressable
              accessibilityRole="button"
              disabled={isSubmitting}
              onPress={() => {
                submitAuth().catch(() => undefined);
              }}
              style={({ pressed }) => [
                styles.primaryButton,
                isSubmitting && styles.buttonDisabled,
                pressed && styles.buttonPressed,
              ]}
              testID="auth-submit-button">
              <Text style={styles.primaryButtonText}>
                {isSubmitting
                  ? 'Please wait…'
                  : authMode === 'register'
                    ? 'Create account'
                    : 'Log in'}
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </ScrollView>
  );
}

function renderProtectedSurface({
  activeInvitationId,
  activePairing,
  activeSharingAction,
  activeSharingStatus,
  activeTab,
  bodyStyle,
  debugAccuracy,
  debugLatitude,
  debugLongitude,
  freshnessNow,
  inviteeEmail,
  invitations,
  isLoadingHistory,
  isLoadingLatest,
  isLoadingProtectedState,
  isSubmittingInvite,
  lastUploadedSelfLocation,
  latestLocation,
  latestLocationAddress,
  locationError,
  locationHistory,
  locationPlaces,
  locationMessage,
  onChangeDebugAccuracy,
  onChangeDebugLatitude,
  onChangeDebugLongitude,
  onAcceptInvitation,
  onChangeInviteeEmail,
  onClearLocationNotice,
  onInjectDebugLocation,
  onRunSharingAction,
  partnerSharing,
  pendingUploadCount,
  reminderEvents,
  sharingState,
  streamStatusText,
  submitInvitation,
  surfaceStyle,
  titleStyle,
}: ProtectedSurfaceProps) {
  if (activeTab === 'home') {
    if (activePairing) {
      const latestPoint = latestLocation?.latestLocation ?? null;
      const latestReminder = reminderEvents[0] ?? null;
      const latestReminderPlace = latestReminder
        ? locationPlaces.find((place) => place.id === latestReminder.placeId) ?? null
        : null;

      return (
        <View style={[styles.surfaceCard, surfaceStyle]} testID="map-home-surface">
          <Text style={[styles.surfaceTitle, titleStyle]} testID="home-map-title">
            Where {activePairing.partner.email} is right now
          </Text>
          <Text style={[styles.body, bodyStyle]} testID="pairing-status-text">
            Current partner: {activePairing.partner.email}
          </Text>
          <Text style={[styles.metaText, bodyStyle]} testID="pairing-created-at">
            Paired since {formatTimestamp(activePairing.createdAt)}.
          </Text>
          {isLoadingProtectedState ? (
            <Text style={[styles.metaText, bodyStyle]}>Refreshing pairing and sharing…</Text>
          ) : null}

          <View style={styles.mapHeroCard}>
            <Text style={styles.mapHeroEyebrow}>Map home</Text>
            <Text style={[styles.mapHeroHeadline, titleStyle]}>
              {getHomeMapHeadline(latestPoint, partnerSharing, activePairing.partner.email)}
            </Text>
            <Text style={[styles.body, bodyStyle]} testID="home-freshness-text">
              {getHomeFreshnessCopy(latestPoint, partnerSharing, freshnessNow)}
            </Text>
            {latestLocationAddress ? (
              <Text style={[styles.body, bodyStyle]} testID="home-address-text">
                {latestLocationAddress.formattedAddress}
              </Text>
            ) : null}
            <Text style={[styles.metaText, bodyStyle]}>
              {getHomeMapSupportCopy(latestPoint, partnerSharing, activePairing.partner.email)}
            </Text>
            {latestPoint ? (
              <View style={styles.mapCoordinateRow}>
                <Text style={styles.mapCoordinateLabel}>Lat</Text>
                <Text style={[styles.mapCoordinateValue, titleStyle]}>
                  {formatCoordinate(latestPoint.latitude)}
                </Text>
                <Text style={styles.mapCoordinateLabel}>Lng</Text>
                <Text style={[styles.mapCoordinateValue, titleStyle]}>
                  {formatCoordinate(latestPoint.longitude)}
                </Text>
              </View>
            ) : null}
          </View>

          <Text style={[styles.body, bodyStyle]} testID="home-sharing-summary">
            You: {formatSharingStatus(activeSharingStatus)} · Partner:{' '}
            {formatSharingStatus(partnerSharing)}
          </Text>
          {renderStatusPanel('You', activeSharingStatus, bodyStyle, 'self-sharing-status')}
          {renderStatusPanel(
            activePairing.partner.email,
            partnerSharing,
            bodyStyle,
            'partner-sharing-status',
          )}
          <Text style={[styles.body, bodyStyle]} testID="home-visibility-note">
            {getVisibilityNote(activeSharingStatus, partnerSharing)}
          </Text>

          <View style={styles.summaryGrid}>
            <View style={styles.summaryTile}>
              <Text style={styles.summaryTileLabel}>Places</Text>
              <Text style={[styles.body, bodyStyle]} testID="home-place-summary">
                {getHomePlaceSummary(locationPlaces)}
              </Text>
            </View>
            <View style={styles.summaryTile}>
              <Text style={styles.summaryTileLabel}>Reminders</Text>
              <Text style={[styles.body, bodyStyle]} testID="home-reminder-summary">
                {getHomeReminderSummary(latestReminder, latestReminderPlace, freshnessNow)}
              </Text>
            </View>
          </View>

          <Text style={[styles.helperText, bodyStyle]} testID="location-permission-copy">
            Allow location access to keep live sharing accurate, and pause or revoke
            sharing any time from the Sharing tab.
          </Text>
        </View>
      );
    }

    return (
      <View style={[styles.surfaceCard, surfaceStyle]} testID="home-surface">
        <Text style={[styles.surfaceTitle, titleStyle]}>Pairing home</Text>
        <Text style={[styles.body, bodyStyle]} testID="pairing-status-text">
          You do not have an active partner yet.
        </Text>
        {isLoadingProtectedState ? (
          <Text style={[styles.metaText, bodyStyle]}>Refreshing pairing and sharing…</Text>
        ) : null}

        {!activePairing ? (
          <>
            <Text style={[styles.helperText, bodyStyle]}>
              Send an invitation or accept one to unlock your partner, sharing, latest location,
              and 7-day history surfaces.
            </Text>
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              onChangeText={onChangeInviteeEmail}
              placeholder="Partner email"
              placeholderTextColor="#94a3b8"
              style={[styles.input, styles.inviteInput]}
              testID="invitee-email-input"
              value={inviteeEmail}
            />
            <Pressable
              accessibilityRole="button"
              disabled={isSubmittingInvite}
              onPress={submitInvitation}
              style={({ pressed }) => [
                styles.primaryButton,
                isSubmittingInvite && styles.buttonDisabled,
                pressed && styles.buttonPressed,
              ]}
              testID="send-invitation-button">
              <Text style={styles.primaryButtonText}>
                {isSubmittingInvite ? 'Sending invitation…' : 'Send invitation'}
              </Text>
            </Pressable>

            {renderInvitationSection({
              acceptInvitation: onAcceptInvitation,
              activeInvitationId,
              bodyStyle,
              invitations: invitations.incoming,
              sectionTitle: 'Incoming invitations',
              testID: 'incoming-invitations-list',
              titleStyle,
              type: 'incoming',
            })}
            {renderInvitationSection({
              acceptInvitation: onAcceptInvitation,
              activeInvitationId,
              bodyStyle,
              invitations: invitations.outgoing,
              sectionTitle: 'Outgoing invitations',
              testID: 'outgoing-invitations-list',
              titleStyle,
              type: 'outgoing',
            })}
          </>
        ) : null}
      </View>
    );
  }

  if (activeTab === 'sharing') {
    if (!activePairing) {
      return renderGateSurface({
        body:
          'Complete pairing first. Sharing controls stay locked until you have one active partner.',
        bodyStyle,
        surfaceStyle,
        testID: 'sharing-surface',
        title: 'Sharing controls locked',
        titleStyle,
      });
    }

    return (
      <View style={[styles.surfaceCard, surfaceStyle]} testID="sharing-surface">
        <Text style={[styles.surfaceTitle, titleStyle]}>Sharing controls</Text>
        <Text style={[styles.body, bodyStyle]}>
          Partner: {activePairing.partner.email}
        </Text>
        <Text style={[styles.helperText, bodyStyle]} testID="sharing-guidance-text">
          Only your own actions change your outward sharing status. Your partner keeps their
          own setting.
        </Text>

        {renderStatusPanel('You', activeSharingStatus, bodyStyle, 'self-sharing-status')}
        {renderStatusPanel(
          activePairing.partner.email,
          partnerSharing,
          bodyStyle,
          'partner-sharing-status',
        )}

        <Text style={[styles.body, bodyStyle]} testID="sharing-cta-text">
          {getSharingCta(activeSharingStatus)}
        </Text>
        <Text style={[styles.metaText, bodyStyle]} testID="location-stream-status">
          {streamStatusText}
        </Text>
        {locationMessage ? (
          <Text style={styles.successText} testID="location-message">
            {locationMessage}
          </Text>
        ) : null}
        {locationError ? (
          <Text style={styles.errorText} testID="location-error">
            {locationError}
          </Text>
        ) : null}

        {activeSharingStatus !== 'enabled' ? (
          <Pressable
            accessibilityRole="button"
            disabled={activeSharingAction !== null}
            onPress={() => {
              onRunSharingAction('enable');
            }}
            style={({ pressed }) => [
              styles.primaryButton,
              activeSharingAction !== null && styles.buttonDisabled,
              pressed && styles.buttonPressed,
            ]}
            testID="enable-sharing-button">
            <Text style={styles.primaryButtonText}>
              {activeSharingAction === 'enable'
                ? 'Updating…'
                : activeSharingStatus === 'revoked'
                  ? 'Enable sharing again'
                  : activeSharingStatus === 'paused'
                    ? 'Resume sharing'
                    : 'Enable sharing'}
            </Text>
          </Pressable>
        ) : null}

        {activeSharingStatus === 'enabled' ? (
          <Pressable
            accessibilityRole="button"
            disabled={activeSharingAction !== null}
            onPress={() => {
              onRunSharingAction('pause');
            }}
            style={({ pressed }) => [
              styles.secondaryButton,
              activeSharingAction !== null && styles.buttonDisabled,
              pressed && styles.buttonPressed,
            ]}
            testID="pause-sharing-button">
            <Text style={styles.secondaryButtonText}>
              {activeSharingAction === 'pause' ? 'Updating…' : 'Pause sharing'}
            </Text>
          </Pressable>
        ) : null}

        {activeSharingStatus === 'enabled' || activeSharingStatus === 'paused' ? (
          <Pressable
            accessibilityRole="button"
            disabled={activeSharingAction !== null}
            onPress={() => {
              onRunSharingAction('revoke');
            }}
            style={({ pressed }) => [
              styles.secondaryButton,
              styles.warningButton,
              activeSharingAction !== null && styles.buttonDisabled,
              pressed && styles.buttonPressed,
            ]}
            testID="revoke-sharing-button">
            <Text style={styles.warningButtonText}>
              {activeSharingAction === 'revoke' ? 'Updating…' : 'Revoke sharing'}
            </Text>
          </Pressable>
        ) : null}

        <View style={styles.section} testID="location-debug-panel">
          <Text style={[styles.sectionTitle, titleStyle]}>
            Validation location injection
          </Text>
          <Text style={[styles.helperText, bodyStyle]}>
            Use this debug panel or simulator GPS injection to verify live uploads,
            reconnect catch-up, and 7-day history without physical movement.
          </Text>
          <Text style={[styles.metaText, bodyStyle]} testID="pending-upload-text">
            Pending uploads waiting to sync: {pendingUploadCount}
          </Text>
          {lastUploadedSelfLocation ? (
            <Text style={[styles.metaText, bodyStyle]} testID="last-shared-location-text">
              Last shared coordinate: {formatCoordinate(lastUploadedSelfLocation.latitude)},{' '}
              {formatCoordinate(lastUploadedSelfLocation.longitude)} ·{' '}
              {formatFreshness(lastUploadedSelfLocation.capturedAt, freshnessNow)}
            </Text>
          ) : null}
          <TextInput
            autoCapitalize="none"
            keyboardType="decimal-pad"
            onChangeText={onChangeDebugLatitude}
            placeholder="Latitude"
            placeholderTextColor="#94a3b8"
            style={[styles.input, styles.debugInput]}
            testID="debug-latitude-input"
            value={debugLatitude}
          />
          <TextInput
            autoCapitalize="none"
            keyboardType="decimal-pad"
            onChangeText={onChangeDebugLongitude}
            placeholder="Longitude"
            placeholderTextColor="#94a3b8"
            style={[styles.input, styles.debugInput]}
            testID="debug-longitude-input"
            value={debugLongitude}
          />
          <TextInput
            autoCapitalize="none"
            keyboardType="decimal-pad"
            onChangeText={onChangeDebugAccuracy}
            placeholder="Accuracy meters (optional)"
            placeholderTextColor="#94a3b8"
            style={[styles.input, styles.debugInput]}
            testID="debug-accuracy-input"
            value={debugAccuracy}
          />
          <Pressable
            accessibilityRole="button"
            onPress={onInjectDebugLocation}
            style={({ pressed }) => [
              styles.secondaryButton,
              pressed && styles.buttonPressed,
            ]}
            testID="inject-debug-location-button">
            <Text style={styles.secondaryButtonText}>Inject location sample</Text>
          </Pressable>
          {(locationMessage || locationError) ? (
            <Pressable
              accessibilityRole="button"
              onPress={onClearLocationNotice}
              style={({ pressed }) => [
                styles.tertiaryButton,
                pressed && styles.buttonPressed,
              ]}
              testID="clear-location-notice-button">
              <Text style={styles.tertiaryButtonText}>Clear location notice</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  if (!activePairing) {
    return renderGateSurface({
      body:
        activeTab === 'latest'
          ? 'Please complete pairing first. Latest partner location is protected and cannot render before pairing.'
          : 'Please complete pairing first. Location history remains hidden until you have an active partner.',
      bodyStyle,
      surfaceStyle,
      testID: activeTab === 'latest' ? 'latest-surface' : 'history-surface',
      title:
        activeTab === 'latest'
          ? 'Latest location unavailable'
          : '7-day history unavailable',
      titleStyle,
    });
  }

  const visibilityCopy = getPartnerVisibilityCopy(
    activeTab === 'latest' ? 'latest' : 'history',
    partnerSharing,
    activePairing.partner.email,
  );

  return (
    <View
      style={[styles.surfaceCard, surfaceStyle]}
      testID={activeTab === 'latest' ? 'latest-surface' : 'history-surface'}>
      <Text style={[styles.surfaceTitle, titleStyle]}>
        {activeTab === 'latest' ? 'Latest partner location' : '7-day partner history'}
      </Text>
      <Text
        style={[styles.body, bodyStyle]}
        testID={activeTab === 'latest' ? 'latest-visibility-text' : 'history-visibility-text'}>
        {visibilityCopy}
      </Text>
      <Text style={[styles.helperText, bodyStyle]} testID="location-surface-helper-text">
        {partnerSharing === 'enabled'
          ? 'Foreground live sync updates this surface automatically, and reconnects will re-sync missed records.'
          : 'Pairing remains active, but visibility stays closed until your partner explicitly shares with you.'}
      </Text>
      <Text style={[styles.metaText, bodyStyle]} testID="latest-stream-status">
        {streamStatusText}
      </Text>
      {locationError ? (
        <Text style={styles.errorText} testID="location-surface-error">
          {locationError}
        </Text>
      ) : null}
      {sharingState ? (
        <Text style={[styles.metaText, bodyStyle]}>
          Partner sharing updated at {formatTimestamp(sharingState.partner.updatedAt)}.
        </Text>
      ) : null}

      {activeTab === 'latest' && partnerSharing === 'enabled' ? (
        <>
          {isLoadingLatest ? (
            <Text style={[styles.metaText, bodyStyle]}>Loading the newest shared location…</Text>
          ) : null}
          {latestLocation?.latestLocation ? (
            <View style={styles.locationCard} testID="latest-location-card">
              <Text style={[styles.sectionTitle, titleStyle]}>
                {latestLocation.partner.email}
              </Text>
              <Text style={[styles.body, bodyStyle]} testID="latest-location-coordinates">
                {formatCoordinate(latestLocation.latestLocation.latitude)},{' '}
                {formatCoordinate(latestLocation.latestLocation.longitude)}
              </Text>
              <Text style={[styles.metaText, bodyStyle]} testID="latest-location-updated-at">
                Last updated {formatFreshness(latestLocation.latestLocation.capturedAt, freshnessNow)}
              </Text>
              {latestLocationAddress ? (
                <Text style={[styles.metaText, bodyStyle]} testID="latest-location-address">
                  {latestLocationAddress.formattedAddress}
                </Text>
              ) : null}
              <Text style={[styles.metaText, bodyStyle]}>
                Captured at {formatTimestamp(latestLocation.latestLocation.capturedAt)} · Source:{' '}
                {formatLocationSource(latestLocation.latestLocation.source)}
              </Text>
              {latestLocation.latestLocation.accuracyMeters !== null ? (
                <Text style={[styles.metaText, bodyStyle]}>
                  Accuracy ±{latestLocation.latestLocation.accuracyMeters.toFixed(0)} m
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={styles.emptyStateCard} testID="latest-empty-state">
              <Text style={[styles.body, bodyStyle]}>
                No shared location yet. Keep sharing enabled and wait for your partner’s next
                upload.
              </Text>
            </View>
          )}
        </>
      ) : null}

      {activeTab === 'history' && partnerSharing === 'enabled' ? (
        <>
          {isLoadingHistory ? (
            <Text style={[styles.metaText, bodyStyle]}>Loading the latest 7-day history…</Text>
          ) : null}
          {locationHistory?.history.length ? (
            <View style={styles.section} testID="history-list">
              <Text style={[styles.metaText, bodyStyle]}>
                Showing {locationHistory.history.length} record
                {locationHistory.history.length === 1 ? '' : 's'} from the last 7 days.
              </Text>
              {locationHistory.history.map((entry) => (
                <View
                  key={entry.id}
                  style={styles.locationCard}
                  testID={`history-entry-${entry.id}`}>
                  <Text style={[styles.body, bodyStyle]}>
                    {formatCoordinate(entry.latitude)}, {formatCoordinate(entry.longitude)}
                  </Text>
                  <Text style={[styles.metaText, bodyStyle]}>
                    {formatFreshness(entry.capturedAt, freshnessNow)} · {formatTimestamp(entry.capturedAt)}
                  </Text>
                  <Text style={[styles.metaText, bodyStyle]}>
                    Source: {formatLocationSource(entry.source)}
                    {entry.accuracyMeters !== null
                      ? ` · Accuracy ±${entry.accuracyMeters.toFixed(0)} m`
                      : ''}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.emptyStateCard} testID="history-empty-state">
              <Text style={[styles.body, bodyStyle]}>
                No shared history in the last 7 days yet.
              </Text>
            </View>
          )}
        </>
      ) : null}
    </View>
  );
}

function renderInvitationSection({
  acceptInvitation,
  activeInvitationId,
  bodyStyle,
  invitations,
  sectionTitle,
  testID,
  titleStyle,
  type,
}: {
  acceptInvitation: (invitationId: string) => void;
  activeInvitationId: string | null;
  bodyStyle: StyleProp<TextStyle>;
  invitations: PairingInvitationSummary[];
  sectionTitle: string;
  testID: string;
  titleStyle: StyleProp<TextStyle>;
  type: 'incoming' | 'outgoing';
}) {
  return (
    <View style={styles.section} testID={testID}>
      <Text style={[styles.sectionTitle, titleStyle]}>{sectionTitle}</Text>
      {invitations.length === 0 ? (
        <Text style={[styles.helperText, bodyStyle]}>
          {type === 'incoming'
            ? 'No incoming invitations yet.'
            : 'No outgoing invitations yet.'}
        </Text>
      ) : (
        invitations.map((invitation) => (
          <View key={invitation.id} style={styles.invitationCard}>
            <Text
              style={[styles.body, bodyStyle]}
              testID={`${type}-invitation-email-${invitation.id}`}>
              {type === 'incoming'
                ? `${invitation.inviter.email} invited you.`
                : `Waiting for ${invitation.invitee.email}.`}
            </Text>
            <Text
              style={[styles.metaText, bodyStyle]}
              testID={`${type}-invitation-status-${invitation.id}`}>
              Status: {formatInvitationStatus(invitation.status)} · Expires {formatTimestamp(invitation.expiresAt)}
            </Text>
            {type === 'incoming' ? (
              <Pressable
                accessibilityRole="button"
                disabled={activeInvitationId !== null}
                onPress={() => {
                  acceptInvitation(invitation.id);
                }}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  styles.invitationButton,
                  activeInvitationId !== null && styles.buttonDisabled,
                  pressed && styles.buttonPressed,
                ]}
                testID={`accept-invitation-${invitation.id}`}>
                <Text style={styles.secondaryButtonText}>
                  {activeInvitationId === invitation.id ? 'Accepting…' : 'Accept invitation'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ))
      )}
    </View>
  );
}

function renderStatusPanel(
  label: string,
  status: SharingStatus,
  bodyStyle: StyleProp<TextStyle>,
  testID: string,
) {
  return (
    <View style={styles.statusRow}>
      <Text style={[styles.body, bodyStyle]}>{label}</Text>
      <View style={[styles.statusBadge, getStatusBadgeStyle(status)]} testID={testID}>
        <Text style={styles.statusBadgeText}>{formatSharingStatus(status)}</Text>
      </View>
    </View>
  );
}

function renderGateSurface({
  body,
  bodyStyle,
  surfaceStyle,
  testID,
  title,
  titleStyle,
}: {
  body: string;
  bodyStyle: StyleProp<TextStyle>;
  surfaceStyle: StyleProp<ViewStyle>;
  testID: string;
  title: string;
  titleStyle: StyleProp<TextStyle>;
}) {
  return (
    <View style={[styles.surfaceCard, surfaceStyle]} testID={testID}>
      <Text style={[styles.surfaceTitle, titleStyle]}>{title}</Text>
      <Text style={[styles.body, bodyStyle]}>{body}</Text>
    </View>
  );
}

function renderTabButton(
  tab: ProtectedTab,
  label: string,
  activeTab: ProtectedTab,
  setActiveTab: (tab: ProtectedTab) => void,
) {
  const isActive = activeTab === tab;

  return (
    <Pressable
      key={tab}
      accessibilityRole="button"
      onPress={() => {
        setActiveTab(tab);
      }}
      testID={`protected-tab-${tab}`}
      style={[styles.tabButton, isActive && styles.tabButtonActive]}>
      <Text style={[styles.tabButtonText, isActive && styles.tabButtonTextActive]}>
        {label}
      </Text>
    </Pressable>
  );
}

function isSamePairing(
  previousPairing: ActivePairingSummary | null,
  nextPairing: ActivePairingSummary | null,
) {
  return previousPairing?.id === nextPairing?.id;
}

function getErrorMessage(error: unknown, fallbackMessage: string) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallbackMessage;
}

function getSharingSuccessMessage(action: SharingAction) {
  if (action === 'enable') {
    return 'Your sharing is now enabled. Your partner can see future location updates from you.';
  }

  if (action === 'pause') {
    return 'Your sharing is paused. Pairing stays active, but new visibility is closed immediately.';
  }

  return 'Your sharing is revoked. It will stay off until you explicitly enable it again.';
}

function getSharingCta(status: SharingStatus) {
  if (status === 'enabled') {
    return 'You are actively sharing outwardly. Only your partner’s own setting determines whether you can see them back.';
  }

  if (status === 'paused') {
    return 'Sharing is paused. Your partner stops seeing new location updates from you, but the pairing remains intact.';
  }

  if (status === 'revoked') {
    return 'Sharing has been revoked. It will not come back automatically after app restarts or tab changes.';
  }

  return 'Sharing is off by default after pairing. Turn it on only when you want to share outwardly.';
}

function getVisibilityNote(selfStatus: SharingStatus, partnerStatus: SharingStatus) {
  if (selfStatus === 'enabled' && partnerStatus !== 'enabled') {
    return 'You are sharing outwardly, but your partner has not given you the same visibility yet.';
  }

  if (selfStatus !== 'enabled' && partnerStatus === 'enabled') {
    return 'Your partner is sharing with you, but your own sharing is still off.';
  }

  if (selfStatus === 'enabled' && partnerStatus === 'enabled') {
    return 'Both of you have enabled sharing.';
  }

  if (partnerStatus === 'paused') {
    return 'Your partner paused sharing, so your visibility into them is immediately restricted.';
  }

  if (partnerStatus === 'revoked') {
    return 'Your partner revoked sharing, so visibility stays closed until they explicitly enable it again.';
  }

  return 'Pairing is active, but visibility remains closed until someone explicitly enables sharing.';
}

function getPartnerVisibilityCopy(
  surface: 'latest' | 'history',
  partnerStatus: SharingStatus,
  partnerEmail: string,
) {
  const subject = surface === 'latest' ? 'latest location' : '7-day history';

  if (partnerStatus === 'enabled') {
    return `${partnerEmail} has enabled sharing. ${surface === 'latest' ? 'Their latest location' : 'Their 7-day history'} will appear here once data is uploaded.`;
  }

  if (partnerStatus === 'paused') {
    return `${partnerEmail} paused sharing. Their ${subject} is unavailable right now.`;
  }

  if (partnerStatus === 'revoked') {
    return `${partnerEmail} revoked sharing. Their ${subject} remains hidden until they enable sharing again.`;
  }

  return `${partnerEmail} has not enabled sharing yet. Their ${subject} stays hidden even though you are already paired.`;
}

function getHomeMapHeadline(
  latestPoint: LocationPointSummary | null,
  partnerStatus: SharingStatus,
  partnerEmail: string,
) {
  if (latestPoint) {
    return `Where ${partnerEmail} last checked in`;
  }

  if (partnerStatus === 'enabled') {
    return `Where ${partnerEmail} will appear once the first point syncs`;
  }

  if (partnerStatus === 'paused') {
    return `Where ${partnerEmail} will appear after sharing resumes`;
  }

  if (partnerStatus === 'revoked') {
    return `Where ${partnerEmail} will reappear after sharing is enabled again`;
  }

  return `Where ${partnerEmail} will appear after sharing starts`;
}

function getHomeFreshnessCopy(
  latestPoint: LocationPointSummary | null,
  partnerStatus: SharingStatus,
  nowTimestamp: number,
) {
  if (latestPoint) {
    return `Last update ${formatFreshness(latestPoint.capturedAt, nowTimestamp)}.`;
  }

  if (partnerStatus === 'enabled') {
    return 'Last update pending while the first shared point arrives.';
  }

  if (partnerStatus === 'paused') {
    return 'Last update hidden while your partner has sharing paused.';
  }

  if (partnerStatus === 'revoked') {
    return 'Last update hidden until your partner enables sharing again.';
  }

  return 'Last update will appear once your partner enables sharing.';
}

function getHomeMapSupportCopy(
  latestPoint: LocationPointSummary | null,
  partnerStatus: SharingStatus,
  partnerEmail: string,
) {
  if (latestPoint) {
    const accuracyCopy =
      latestPoint.accuracyMeters !== null
        ? `Accuracy +/-${latestPoint.accuracyMeters.toFixed(0)} m`
        : 'Accuracy unavailable';

    return `${accuracyCopy} · Captured ${formatTimestamp(latestPoint.capturedAt)} · Source ${formatLocationSource(latestPoint.source)}`;
  }

  if (partnerStatus === 'enabled') {
    return `${partnerEmail} is share-ready, but there is no uploaded point yet.`;
  }

  if (partnerStatus === 'paused') {
    return `${partnerEmail} paused sharing, so the map stays frozen until they resume.`;
  }

  if (partnerStatus === 'revoked') {
    return `${partnerEmail} revoked sharing, so the map stays empty until they opt back in.`;
  }

  return `${partnerEmail} has not enabled sharing yet, so the map stays intentionally blank.`;
}

function getHomePlaceSummary(locationPlaces: LocationPlaceSummary[]) {
  const placeCount = locationPlaces.length;

  if (placeCount === 0) {
    return 'No saved places yet.';
  }

  const homeCount = locationPlaces.filter((place) => place.kind === 'home').length;
  const commonCount = placeCount - homeCount;

  return `${placeCount} saved places. ${homeCount} home, ${commonCount} common.`;
}

function getHomeReminderSummary(
  latestReminder: LocationReminderEventSummary | null,
  latestReminderPlace: LocationPlaceSummary | null,
  nowTimestamp: number,
) {
  if (!latestReminder) {
    return 'No arrival or departure reminders yet.';
  }

  const placeLabel = latestReminderPlace?.label ?? 'Saved place';
  return `Latest reminder: ${latestReminder.kind} at ${placeLabel} ${formatFreshness(latestReminder.triggeredAt, nowTimestamp)}.`;
}

function formatSharingStatus(status: SharingStatus) {
  if (status === 'enabled') {
    return 'On';
  }

  if (status === 'paused') {
    return 'Paused';
  }

  if (status === 'revoked') {
    return 'Revoked';
  }

  return 'Off';
}

function formatInvitationStatus(status: PairingInvitationSummary['status']) {
  if (status === 'pending') {
    return 'Pending';
  }

  if (status === 'accepted') {
    return 'Accepted';
  }

  if (status === 'declined') {
    return 'Declined';
  }

  if (status === 'expired') {
    return 'Expired';
  }

  return 'Invalid';
}

function formatCoordinate(value: number) {
  return value.toFixed(5);
}

function formatLocationSource(source: LocationPointSummary['source']) {
  return source === 'debug' ? 'Debug injection' : 'Device GPS';
}

function formatFreshness(value: string, nowTimestamp: number) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const diffMs = Math.max(0, nowTimestamp - date.getTime());
  const diffMinutes = Math.floor(diffMs / 60_000);

  if (diffMinutes < 1) {
    return 'just now';
  }

  if (diffMinutes < 60) {
    return `${diffMinutes} min ago`;
  }

  const diffHours = Math.floor(diffMinutes / 60);

  if (diffHours < 24) {
    return `${diffHours} hr ago`;
  }

  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} day${diffDays === 1 ? '' : 's'} ago`;
}

function formatTimestamp(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

function getStatusBadgeStyle(status: SharingStatus) {
  if (status === 'enabled') {
    return styles.statusBadgeEnabled;
  }

  if (status === 'paused') {
    return styles.statusBadgePaused;
  }

  if (status === 'revoked') {
    return styles.statusBadgeRevoked;
  }

  return styles.statusBadgeDisabled;
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  containerLight: {
    backgroundColor: '#f8fafc',
  },
  containerDark: {
    backgroundColor: '#101828',
  },
  card: {
    borderRadius: 24,
    padding: 24,
    shadowColor: '#0f172a',
    shadowOpacity: 0.12,
    shadowRadius: 24,
    shadowOffset: {
      width: 0,
      height: 12,
    },
    elevation: 6,
  },
  cardLight: {
    backgroundColor: '#ffffff',
  },
  cardDark: {
    backgroundColor: '#182230',
  },
  eyebrow: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: '#2563eb',
    marginBottom: 10,
  },
  title: {
    fontSize: 30,
    fontWeight: '700',
    marginBottom: 12,
  },
  titleLight: {
    color: '#0f172a',
  },
  titleDark: {
    color: '#f8fafc',
  },
  body: {
    fontSize: 16,
    lineHeight: 24,
  },
  bodyLight: {
    color: '#334155',
  },
  bodyDark: {
    color: '#cbd5e1',
  },
  modeRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 24,
    marginBottom: 16,
  },
  modeButton: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingVertical: 12,
    alignItems: 'center',
  },
  modeButtonActive: {
    backgroundColor: '#2563eb',
    borderColor: '#2563eb',
  },
  modeButtonText: {
    color: '#334155',
    fontWeight: '600',
  },
  modeButtonTextActive: {
    color: '#ffffff',
  },
  input: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    marginBottom: 12,
    color: '#0f172a',
  },
  inviteInput: {
    marginTop: 16,
  },
  fieldLight: {
    backgroundColor: '#f8fafc',
    borderColor: '#cbd5e1',
  },
  fieldDark: {
    backgroundColor: '#0f172a',
    borderColor: '#334155',
  },
  fieldTextLight: {
    color: '#0f172a',
  },
  fieldTextDark: {
    color: '#f8fafc',
  },
  primaryButton: {
    borderRadius: 16,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    paddingVertical: 16,
    marginTop: 8,
  },
  secondaryButton: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#2563eb',
    alignItems: 'center',
    paddingVertical: 16,
    marginTop: 12,
  },
  tertiaryButton: {
    alignItems: 'center',
    marginTop: 10,
    paddingVertical: 10,
  },
  warningButton: {
    borderColor: '#dc2626',
  },
  dangerButton: {
    backgroundColor: '#dc2626',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  secondaryButtonText: {
    color: '#2563eb',
    fontSize: 16,
    fontWeight: '700',
  },
  tertiaryButtonText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '600',
  },
  warningButtonText: {
    color: '#dc2626',
    fontSize: 16,
    fontWeight: '700',
  },
  buttonPressed: {
    opacity: 0.85,
  },
  buttonDisabled: {
    opacity: 0.65,
  },
  errorText: {
    color: '#dc2626',
    fontSize: 14,
    fontWeight: '600',
    marginTop: 12,
  },
  successText: {
    color: '#15803d',
    fontSize: 14,
    fontWeight: '600',
    marginTop: 12,
  },
  surfaceCard: {
    borderRadius: 20,
    padding: 18,
    marginTop: 24,
  },
  mapHeroCard: {
    marginTop: 16,
    borderRadius: 22,
    padding: 18,
    backgroundColor: '#dbeafe',
    borderWidth: 1,
    borderColor: '#93c5fd',
  },
  mapHeroEyebrow: {
    color: '#1d4ed8',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  mapHeroHeadline: {
    marginTop: 8,
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 30,
  },
  mapCoordinateRow: {
    marginTop: 16,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  mapCoordinateLabel: {
    color: '#2563eb',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  mapCoordinateValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  surfaceLight: {
    backgroundColor: '#eff6ff',
  },
  surfaceDark: {
    backgroundColor: '#0f172a',
  },
  surfaceTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 8,
  },
  metaText: {
    marginTop: 12,
    fontSize: 13,
    color: '#64748b',
  },
  helperText: {
    marginTop: 12,
    fontSize: 14,
    lineHeight: 22,
    color: '#475569',
  },
  tabRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 20,
  },
  tabButton: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  tabButtonActive: {
    backgroundColor: '#dbeafe',
    borderColor: '#2563eb',
  },
  tabButtonText: {
    color: '#334155',
    fontWeight: '600',
  },
  tabButtonTextActive: {
    color: '#1d4ed8',
  },
  section: {
    marginTop: 20,
  },
  summaryGrid: {
    marginTop: 18,
    gap: 12,
  },
  summaryTile: {
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.58)',
    padding: 14,
  },
  summaryTileLabel: {
    color: '#1d4ed8',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 10,
  },
  invitationCard: {
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.6)',
    padding: 14,
    marginTop: 10,
  },
  locationCard: {
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.68)',
    padding: 14,
    marginTop: 12,
  },
  emptyStateCard: {
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.42)',
    padding: 14,
    marginTop: 12,
  },
  invitationButton: {
    marginTop: 14,
    paddingVertical: 12,
  },
  debugInput: {
    marginTop: 12,
    marginBottom: 0,
  },
  statusRow: {
    marginTop: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  statusBadge: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  statusBadgeEnabled: {
    backgroundColor: '#dcfce7',
  },
  statusBadgeDisabled: {
    backgroundColor: '#e2e8f0',
  },
  statusBadgePaused: {
    backgroundColor: '#fef3c7',
  },
  statusBadgeRevoked: {
    backgroundColor: '#fee2e2',
  },
  statusBadgeText: {
    color: '#0f172a',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
});

export default App;
