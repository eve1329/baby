import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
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
import type { AuthSuccessResponse } from './src/auth/types';

type AuthMode = 'login' | 'register';
type ProtectedTab = 'home' | 'sharing' | 'latest' | 'history';

type AuthFormState = {
  email: string;
  password: string;
};

const initialFormState: AuthFormState = {
  email: '',
  password: '',
};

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
  const [protectedMessage, setProtectedMessage] = useState<string | null>(null);
  const [isValidatingSession, setIsValidatingSession] = useState(false);
  const activeSessionRef = useRef<AuthSuccessResponse | null>(null);
  const lastValidatedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    activeSessionRef.current = session;
  }, [session]);

  const clearProtectedState = useCallback(() => {
    setActiveTab('home');
    setProtectedMessage(null);
  }, []);

  const applyAuthenticatedSession = useCallback(
    async (nextSession: AuthSuccessResponse) => {
      setSession(nextSession);
      setAuthError(null);
      clearProtectedState();
      lastValidatedKeyRef.current = null;
      await saveStoredSession(nextSession);
    },
    [clearProtectedState],
  );

  const resetToAuth = useCallback(
    async (message?: string) => {
      await clearStoredSession();
      setSession(null);
      setIsSubmitting(false);
      clearProtectedState();
      lastValidatedKeyRef.current = null;
      setAuthMode('login');
      setAuthForm(initialFormState);
      setAuthError(message ?? null);
    },
    [clearProtectedState],
  );

  const validateSession = useCallback(
    async (currentSession: AuthSuccessResponse) => {
      setIsValidatingSession(true);
      try {
        const me = await authApi.me(currentSession.accessToken);
        const nextSession: AuthSuccessResponse = {
          ...currentSession,
          ...me,
        };
        await saveStoredSession(nextSession);
        setSession(nextSession);
        setProtectedMessage(null);
      } catch {
        await resetToAuth('Your session expired. Please sign in again.');
      } finally {
        setIsValidatingSession(false);
      }
    },
    [authApi, resetToAuth],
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
      setAuthError(
        error instanceof Error ? error.message : 'Unable to continue right now.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [applyAuthenticatedSession, authApi, authForm, authMode]);

  const logout = useCallback(async () => {
    if (!session) {
      return;
    }

    try {
      await authApi.logout(session.accessToken);
    } catch {
      // If the session is already invalidated server-side, local cleanup is enough.
    }

    await resetToAuth();
  }, [authApi, resetToAuth, session]);

  const tabContent = useMemo(() => {
    switch (activeTab) {
      case 'home':
        return {
          title: 'Authenticated home',
          body:
            'You are signed in on this device. Pair with your partner before sharing, latest location, and 7-day history become available.',
        };
      case 'sharing':
        return {
          title: 'Sharing controls locked',
          body:
            'Please complete pairing first. Sharing controls stay blocked until you have an active partner.',
        };
      case 'latest':
        return {
          title: 'Latest location unavailable',
          body:
            'Please complete pairing first. Latest partner location is protected and cannot render before pairing.',
        };
      case 'history':
        return {
          title: '7-day history unavailable',
          body:
            'Please complete pairing first. Location history remains hidden until you have an active partner.',
        };
    }
  }, [activeTab]);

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

            <View style={[styles.surfaceCard, surfaceStyle]} testID="protected-surface">
              <Text style={[styles.surfaceTitle, titleStyle]}>{tabContent.title}</Text>
              <Text style={[styles.body, bodyStyle]}>{tabContent.body}</Text>
              <Text style={[styles.metaText, bodyStyle]}>
                Current device session: {session.session.platform} · {session.session.deviceId}
              </Text>
              <Text style={[styles.metaText, bodyStyle]}>
                Pairing status: not paired yet
              </Text>
            </View>

            {protectedMessage ? (
              <Text style={styles.successText}>{protectedMessage}</Text>
            ) : null}
            {isValidatingSession ? (
              <Text style={styles.metaText}>Validating session…</Text>
            ) : null}

            <View style={styles.tabRow}>
              {renderTabButton('home', 'Home', activeTab, setActiveTab)}
              {renderTabButton('sharing', 'Sharing', activeTab, setActiveTab)}
              {renderTabButton('latest', 'Latest', activeTab, setActiveTab)}
              {renderTabButton('history', 'History', activeTab, setActiveTab)}
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setProtectedMessage('Protected route checked successfully.');
                validateSession(session).catch(() => undefined);
              }}
              testID="protected-check-button"
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.buttonPressed,
              ]}>
              <Text style={styles.secondaryButtonText}>Check protected session</Text>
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
      style={[
        styles.tabButton,
        isActive && styles.tabButtonActive,
      ]}>
      <Text style={[styles.tabButtonText, isActive && styles.tabButtonTextActive]}>
        {label}
      </Text>
    </Pressable>
  );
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
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    marginBottom: 12,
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
    marginBottom: 8,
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
});

export default App;
