import { createContext, useContext, useState, useEffect, ReactNode, useCallback, useMemo, useRef } from 'react';
import { Logger } from '../utils/logger';
import { getStoredAuthUserId, invalidateAuthSession, registerAuthRefresh, type SilentRefreshResult } from '../services/api';
/* eslint-disable react-refresh/only-export-components */

interface User {
    id: string;
    email: string;
    fullName: string | null;
    avatarUrl?: string | null;
    shiftStart?: string | null;
    shiftEnd?: string | null;
    emailSignature?: string | null;
    timezone?: string | null;
    dateFormat?: 'dmy' | 'mdy' | 'ymd' | null;
    timeFormat?: '12h' | '24h' | null;
    isSuperAdmin?: boolean;
}

interface AuthContextType {
    user: User | null;
    token: string | null;
    isLoading: boolean;
    login: (token: string, user: User, refreshToken?: string) => void;
    logout: () => void;
    updateUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const REFRESH_RETRY_DELAY_MS = 30_000;
const REFRESH_LOCK_KEY = 'auth:refresh-lock';
const REFRESH_LOCK_TTL_MS = 15_000;
const REFRESH_WAIT_TIMEOUT_MS = 20_000;
const REFRESH_WAIT_POLL_MS = 250;
const RESUME_REFRESH_THRESHOLD_MS = 60_000;
const AUTH_REFRESHING_KEY = 'overseek:auth-refreshing';

// EDGE CASE FIX: Parse base64url-encoded JWT payload to get expiry time
function getTokenExpiry(token: string): number | null {
    try {
        const segment = token.split('.')[1];
        if (!segment) return null;
        const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
        const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
        const payload = JSON.parse(atob(padded));
        return payload.exp ? payload.exp * 1000 : null; // Convert to milliseconds
    } catch {
        return null;
    }
}

function parseStoredUser(raw: string | null): User | null {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? (parsed as User) : null;
    } catch {
        return null;
    }
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [token, setToken] = useState<string | null>(localStorage.getItem('token'));
    const [isLoading, setIsLoading] = useState(true);
    const refreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const resumeRefreshInFlightRef = useRef(false);
    const sessionVersionRef = useRef(0);
    const refreshInFlightRef = useRef<Promise<SilentRefreshResult> | null>(null);
    const tabIdRef = useRef(
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`
    );

    const syncSessionFromStorage = useCallback((): boolean => {
        const storedToken = localStorage.getItem('token');
        const parsedUser = parseStoredUser(localStorage.getItem('user'));
        setToken(storedToken);
        setUser(parsedUser);
        return Boolean(storedToken && parsedUser);
    }, []);

    const clearSession = useCallback(() => {
        invalidateAuthSession();
        sessionVersionRef.current++;
        refreshInFlightRef.current = null;
        localStorage.removeItem('token');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('user');
        setToken(null);
        setUser(null);
    }, []);

    const acquireRefreshLock = useCallback((): boolean => {
        try {
            const now = Date.now();
            const rawLock = localStorage.getItem(REFRESH_LOCK_KEY);
            if (rawLock) {
                const parsedLock = JSON.parse(rawLock) as { owner: string; expiresAt: number };
                if (parsedLock.expiresAt > now && parsedLock.owner !== tabIdRef.current) {
                    return false;
                }
            }

            const nextLock = JSON.stringify({
                owner: tabIdRef.current,
                expiresAt: now + REFRESH_LOCK_TTL_MS,
            });
            localStorage.setItem(REFRESH_LOCK_KEY, nextLock);

            const confirmedLock = localStorage.getItem(REFRESH_LOCK_KEY);
            if (!confirmedLock) {
                return false;
            }

            const parsedConfirmedLock = JSON.parse(confirmedLock) as { owner: string; expiresAt: number };
            return parsedConfirmedLock.owner === tabIdRef.current;
        } catch (error) {
            Logger.warn('[Auth] Failed to acquire refresh lock, proceeding without coordination', { error });
            return true;
        }
    }, []);

    const releaseRefreshLock = useCallback(() => {
        try {
            const rawLock = localStorage.getItem(REFRESH_LOCK_KEY);
            if (!rawLock) {
                return;
            }

            const parsedLock = JSON.parse(rawLock) as { owner: string; expiresAt: number };
            if (parsedLock.owner === tabIdRef.current) {
                localStorage.removeItem(REFRESH_LOCK_KEY);
            }
        } catch (error) {
            Logger.warn('[Auth] Failed to release refresh lock', { error });
        }
    }, []);

    const waitForRefreshFromAnotherTab = useCallback(async (staleRefreshToken: string, version: number, storedUser: string | null): Promise<SilentRefreshResult> => {
        const startedAt = Date.now();

        while (Date.now() - startedAt < REFRESH_WAIT_TIMEOUT_MS) {
            await new Promise(resolve => setTimeout(resolve, REFRESH_WAIT_POLL_MS));

            const latestRefreshToken = localStorage.getItem('refreshToken');
            if (version !== sessionVersionRef.current || !latestRefreshToken || getStoredAuthUserId() !== storedUser) return 'superseded';
            if (latestRefreshToken && latestRefreshToken !== staleRefreshToken) {
                Logger.info('[Auth] Adopted refreshed session from another tab');
                return syncSessionFromStorage() ? 'success' : 'retryable_failure';
            }
        }

        Logger.warn('[Auth] Timed out waiting for another tab to refresh the session');
        return 'retryable_failure';
    }, [syncSessionFromStorage]);

    // EDGE CASE FIX: Silent refresh function
    const performRefresh = useCallback(async (): Promise<SilentRefreshResult> => {
        const refreshToken = localStorage.getItem('refreshToken');
        const version = sessionVersionRef.current;
        const storedUser = getStoredAuthUserId();
        const isCurrent = () => version === sessionVersionRef.current &&
            localStorage.getItem('refreshToken') === refreshToken && getStoredAuthUserId() === storedUser;
        if (!refreshToken) {
            Logger.warn('[Auth] No refresh token available for silent refresh');
            clearSession();
            return 'expired';
        }

        if (!acquireRefreshLock()) {
            Logger.info('[Auth] Another tab is already refreshing the session');
            return waitForRefreshFromAnotherTab(refreshToken, version, storedUser);
        }

        try {
            const response = await fetch('/api/auth/refresh', {
                method: 'POST',
                signal: AbortSignal.timeout(10_000),
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refreshToken })
            });

            if (!isCurrent()) return 'superseded';

            if (!response.ok) {
                if (response.status === 401) {
                    Logger.warn('[Auth] Silent refresh rejected, clearing session');
                    // Token is invalid/expired - force logout
                    clearSession();
                    return 'expired';
                }

                Logger.warn('[Auth] Silent refresh hit a transient failure', {
                    status: response.status,
                });
                return 'retryable_failure';
            }

            const data = await response.json();
            if (!isCurrent()) return 'superseded';
            if (typeof data.accessToken !== 'string' || !data.accessToken ||
                typeof data.refreshToken !== 'string' || !data.refreshToken) return 'retryable_failure';
            localStorage.setItem('token', data.accessToken);
            localStorage.setItem('refreshToken', data.refreshToken);
            setToken(data.accessToken);
            Logger.info('[Auth] Silent refresh successful');
            return 'success';
        } catch (error) {
            Logger.error('[Auth] Silent refresh error', { error });
            return 'retryable_failure';
        } finally {
            // A replacement session may already own a new refresh in this tab.
            if (version === sessionVersionRef.current || !refreshInFlightRef.current) releaseRefreshLock();
        }
    }, [acquireRefreshLock, clearSession, releaseRefreshLock, syncSessionFromStorage, waitForRefreshFromAnotherTab]);

    const silentRefresh = useCallback((): Promise<SilentRefreshResult> => {
        if (refreshInFlightRef.current) return refreshInFlightRef.current;
        const pending = performRefresh().finally(() => {
            if (refreshInFlightRef.current === pending) refreshInFlightRef.current = null;
        });
        refreshInFlightRef.current = pending;
        return pending;
    }, [performRefresh]);

    useEffect(() => registerAuthRefresh(silentRefresh), [silentRefresh]);

    // EDGE CASE FIX: Schedule next refresh before token expires
    const scheduleRefresh = useCallback((accessToken: string, overrideDelayMs?: number) => {
        // Clear any existing timeout
        if (refreshTimeoutRef.current) {
            clearTimeout(refreshTimeoutRef.current);
        }

        const expiry = getTokenExpiry(accessToken);
        if (!expiry) return;

        // Refresh 1 minute before expiry (or immediately if less than 1 min left)
        const refreshIn = overrideDelayMs ?? Math.max(expiry - Date.now() - 60000, 0);

        Logger.info(`[Auth] Token expires in ${Math.round((expiry - Date.now()) / 1000)}s, scheduling refresh in ${Math.round(refreshIn / 1000)}s`);

        refreshTimeoutRef.current = setTimeout(async () => {
            const result = await silentRefresh();
            if (result === 'retryable_failure') {
                const latestToken = localStorage.getItem('token');
                const latestExpiry = latestToken ? getTokenExpiry(latestToken) : null;
                if (latestToken && latestExpiry && latestExpiry > Date.now()) {
                    Logger.info('[Auth] Retrying silent refresh after transient failure');
                    scheduleRefresh(latestToken, Math.min(
                        REFRESH_RETRY_DELAY_MS,
                        Math.max(latestExpiry - Date.now(), 0)
                    ));
                }
            }
            if (result === 'success') {
                // Next schedule is handled by token state update.
            }
        }, refreshIn);
    }, [silentRefresh]);

    useEffect(() => {
        // Basic verification on load
        const storedToken = localStorage.getItem('token');
        const storedUser = localStorage.getItem('user');
        const storedRefreshToken = localStorage.getItem('refreshToken');
        const version = sessionVersionRef.current;

        // Defer state updates to avoid cascading renders
        const timeoutId = setTimeout(async () => {
            if (version !== sessionVersionRef.current) { setIsLoading(false); return; }
            if (storedToken && storedUser) {
                // Check if token is expired or about to expire
                const expiry = getTokenExpiry(storedToken);
                const isExpired = expiry && expiry < Date.now();
                const isExpiringSoon = expiry && expiry < Date.now() + 60000; // Within 1 minute

                const parsedStoredUser = parseStoredUser(storedUser);
                if (!parsedStoredUser) {
                    clearSession();
                    setIsLoading(false);
                    return;
                }

                if (isExpired || isExpiringSoon) {
                    // Try to refresh immediately
                    if (storedRefreshToken) {
                        const refreshed = await silentRefresh();
                        if (version !== sessionVersionRef.current || refreshed === 'superseded') {
                            setIsLoading(false);
                            return;
                        }
                        if (refreshed === 'success') {
                            const newToken = localStorage.getItem('token');
                            setToken(newToken);
                            setUser(parsedStoredUser);
                            if (newToken) scheduleRefresh(newToken);
                        } else if (refreshed === 'retryable_failure') {
                            setToken(storedToken);
                            setUser(parsedStoredUser);
                            scheduleRefresh(storedToken, REFRESH_RETRY_DELAY_MS);
                        }
                    } else clearSession();
                } else {
                    setToken(storedToken);
                    setUser(parsedStoredUser);
                    scheduleRefresh(storedToken);
                }
            }
            setIsLoading(false);
        }, 0);

        return () => {
            clearTimeout(timeoutId);
            if (refreshTimeoutRef.current) {
                clearTimeout(refreshTimeoutRef.current);
            }
        };
    }, [silentRefresh, scheduleRefresh, clearSession]);

    useEffect(() => {
        if (!token) {
            if (refreshTimeoutRef.current) {
                clearTimeout(refreshTimeoutRef.current);
            }
            return;
        }
        scheduleRefresh(token);
    }, [token, scheduleRefresh]);

    useEffect(() => {
        const refreshSessionIfStale = async () => {
            if (!token || resumeRefreshInFlightRef.current) return;

            const expiry = getTokenExpiry(token);
            if (!expiry || expiry > Date.now() + RESUME_REFRESH_THRESHOLD_MS) return;
            if (!localStorage.getItem('refreshToken')) return;

            resumeRefreshInFlightRef.current = true;
            sessionStorage.setItem(AUTH_REFRESHING_KEY, '1');
            window.dispatchEvent(new Event('overseek:auth-refresh-started'));
            try {
                const result = await silentRefresh();
                if (result === 'retryable_failure' && localStorage.getItem('token') === token) {
                    scheduleRefresh(token, REFRESH_RETRY_DELAY_MS);
                }
            } finally {
                sessionStorage.removeItem(AUTH_REFRESHING_KEY);
                window.dispatchEvent(new Event('overseek:auth-refresh-completed'));
                resumeRefreshInFlightRef.current = false;
            }
        };

        const handleResume = () => {
            if (document.visibilityState === 'visible') {
                void refreshSessionIfStale();
            }
        };

        document.addEventListener('visibilitychange', handleResume);
        window.addEventListener('focus', handleResume);
        window.addEventListener('online', handleResume);
        window.addEventListener('pageshow', handleResume);

        return () => {
            document.removeEventListener('visibilitychange', handleResume);
            window.removeEventListener('focus', handleResume);
            window.removeEventListener('online', handleResume);
            window.removeEventListener('pageshow', handleResume);
        };
    }, [token, silentRefresh, scheduleRefresh]);

    useEffect(() => {
        const handleStorage = (event: StorageEvent) => {
            if (!['token', 'user', 'refreshToken'].includes(event.key || '')) {
                return;
            }

            const storedToken = localStorage.getItem('token');
            const parsedUser = parseStoredUser(localStorage.getItem('user'));
            setToken(storedToken);
            setUser(parsedUser);
        };

        window.addEventListener('storage', handleStorage);
        return () => window.removeEventListener('storage', handleStorage);
    }, []);

    useEffect(() => {
        const handleAuthExpired = () => {
            releaseRefreshLock();
            clearSession();
        };

        window.addEventListener('overseek:auth-expired', handleAuthExpired);
        return () => window.removeEventListener('overseek:auth-expired', handleAuthExpired);
    }, [clearSession, releaseRefreshLock]);

    const login = useCallback((newToken: string, newUser: User, refreshToken?: string) => {
        invalidateAuthSession();
        sessionVersionRef.current++;
        refreshInFlightRef.current = null;
        localStorage.setItem('token', newToken);
        localStorage.setItem('user', JSON.stringify(newUser));
        if (refreshToken) {
            localStorage.setItem('refreshToken', refreshToken);
        } else localStorage.removeItem('refreshToken');
        setToken(newToken);
        setUser(newUser);
    }, []);

    const logout = useCallback(() => {
        // Clear refresh timeout
        if (refreshTimeoutRef.current) {
            clearTimeout(refreshTimeoutRef.current);
        }
        releaseRefreshLock();
        clearSession();
    }, [releaseRefreshLock, clearSession]);

    const updateUser = useCallback((updatedUser: User) => {
        // Merge with existing user to keep fields not present in update if any
        setUser((prevUser) => {
            const newUser = { ...prevUser, ...updatedUser };
            localStorage.setItem('user', JSON.stringify(newUser));
            return newUser;
        });
    }, []);

    const contextValue = useMemo(
        () => ({ user, token, isLoading, login, logout, updateUser }),
        [user, token, isLoading, login, logout, updateUser]
    );

    return (
        <AuthContext.Provider value={contextValue}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
}
