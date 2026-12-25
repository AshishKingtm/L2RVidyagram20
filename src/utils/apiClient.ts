import axios, {
  AxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig
} from 'axios';
import type { UserSession } from '../types.ts';

interface AuthRetryConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
  _skipAuthRefresh?: boolean;
}

interface RefreshResponse {
  success?: boolean;
  session?: UserSession;
  accessToken?: string;
  accessTokenExpiresAt?: string;
  refreshRevoked?: boolean;
  transient?: boolean;
  reason?: string;
  msg?: string;
}

interface QueuedRequest {
  resolve: (token: string | null) => void;
  reject: (error: unknown) => void;
}

const REFRESH_BUFFER_MS = 2 * 60 * 1000; // Silently refresh 2 minutes before expiry
const FALLBACK_RENEW_INTERVAL_MS = 10 * 60 * 1000;

const AUTH_BYPASS_PATHS = [
  '/api/auth/login',
  '/api/auth/verify_otp',
  '/api/auth/logout',
  '/api/auth/refresh',
  '/api/auth/status',
  '/api/auth/session'
];

// In-memory token store only — long-lived persistence lives in the server-set HttpOnly cookie.
let accessToken: string | null = null;
let accessTokenExpiresAtMs: number | null = null;
let currentSessionId: string | null = null;

// Single-flight refresh state + queued concurrent requests
let isRefreshing = false;
let activeRefreshPromise: Promise<string | null> | null = null;
let pendingQueue: QueuedRequest[] = [];

// Background renewal timer & listener lifecycle
let renewTimer: number | null = null;
let listenersAttached = false;

let onSessionRefreshedHandler: ((session: UserSession) => void) | null = null;
let onSessionRevokedHandler: ((reason?: string) => void) | null = null;

function isAuthBypassUrl(url?: string): boolean {
  if (!url) return false;
  return AUTH_BYPASS_PATHS.some((path) => url.startsWith(path));
}

function parseErrorPayload(
  raw: unknown
): { code?: string; error?: string; msg?: string; refreshRevoked?: boolean; sessionExpired?: boolean } | undefined {
  if (!raw) return undefined;
  if (raw instanceof ArrayBuffer) {
    try {
      const text = new TextDecoder('utf-8').decode(raw);
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }
  if (typeof raw === 'object') {
    return raw as {
      code?: string;
      error?: string;
      msg?: string;
      refreshRevoked?: boolean;
      sessionExpired?: boolean;
    };
  }
  return undefined;
}

function logAuthEvent(
  level: 'info' | 'warn' | 'error',
  message: string,
  meta?: Record<string, unknown>
) {
  const prefix = '[AuthInterceptor]';
  if (level === 'error') {
    console.error(prefix, message, meta || '');
  } else if (level === 'warn') {
    console.warn(prefix, message, meta || '');
  } else {
    console.info(prefix, message, meta || '');
  }
}

function resolvePendingQueue(error: unknown, newToken: string | null) {
  const queue = pendingQueue;
  pendingQueue = [];
  for (const item of queue) {
    if (error) item.reject(error);
    else item.resolve(newToken);
  }
}

export function registerAuthHandlers(handlers: {
  onRefreshed?: (session: UserSession) => void;
  onRevoked?: (reason?: string) => void;
}) {
  onSessionRefreshedHandler = handlers.onRefreshed || null;
  onSessionRevokedHandler = handlers.onRevoked || null;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getCurrentSessionId(): string | null {
  return currentSessionId;
}

export function isAccessTokenExpiringSoon(): boolean {
  if (!accessToken || !accessTokenExpiresAtMs) return true;
  return accessTokenExpiresAtMs - Date.now() <= REFRESH_BUFFER_MS;
}

function scheduleNextBackgroundRefresh() {
  if (renewTimer !== null) {
    window.clearTimeout(renewTimer);
    renewTimer = null;
  }
  if (!currentSessionId && !accessToken) return;

  let delayMs = FALLBACK_RENEW_INTERVAL_MS;
  if (accessTokenExpiresAtMs) {
    const remainingMs = accessTokenExpiresAtMs - Date.now() - REFRESH_BUFFER_MS;
    delayMs = Math.max(15_000, Math.min(remainingMs, 25 * 60 * 1000));
  }

  renewTimer = window.setTimeout(() => {
    renewTimer = null;
    if (!currentSessionId && !accessToken) return;
    logAuthEvent('info', 'Running scheduled background token renewal');
    void refreshAccessToken(false).catch((err) => {
      logAuthEvent('warn', 'Scheduled renewal skipped due to transient error', {
        error: err instanceof Error ? err.message : 'unknown'
      });
      scheduleNextBackgroundRefresh();
    });
  }, delayMs);
}

function handleVisibilityOrOnline() {
  if (typeof document !== 'undefined' && document.hidden) return;
  if (!currentSessionId && !accessToken) return;
  if (isAccessTokenExpiringSoon()) {
    logAuthEvent('info', 'Refreshing token after tab focus/reconnect');
    void refreshAccessToken(false).catch(() => {});
  }
}

export function startBackgroundTokenRefresh() {
  if (typeof window === 'undefined') return;
  scheduleNextBackgroundRefresh();
  if (!listenersAttached) {
    window.addEventListener('online', handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    listenersAttached = true;
  }
}

export function stopBackgroundTokenRefresh() {
  if (renewTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(renewTimer);
    renewTimer = null;
  }
  if (listenersAttached && typeof window !== 'undefined') {
    window.removeEventListener('online', handleVisibilityOrOnline);
    document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    listenersAttached = false;
  }
}

export function setAuthTokens(params: {
  sessionId?: string | null;
  accessToken?: string | null;
  accessTokenExpiresAt?: string | null;
}) {
  if (params.sessionId !== undefined) {
    currentSessionId = params.sessionId ? String(params.sessionId).trim() : null;
  }
  if (params.accessToken !== undefined) {
    accessToken = params.accessToken ? String(params.accessToken).trim() : null;
  }
  if (params.accessTokenExpiresAt !== undefined) {
    const parsed = params.accessTokenExpiresAt ? Date.parse(params.accessTokenExpiresAt) : NaN;
    accessTokenExpiresAtMs = Number.isNaN(parsed) ? null : parsed;
  }
  if (currentSessionId || accessToken) {
    startBackgroundTokenRefresh();
  }
}

export function clearAuthTokens() {
  accessToken = null;
  accessTokenExpiresAtMs = null;
  currentSessionId = null;
  isRefreshing = false;
  activeRefreshPromise = null;
  stopBackgroundTokenRefresh();
  resolvePendingQueue(new Error('Session cleared'), null);
}

// Dedicated Axios instance with NO interceptors so /api/auth/refresh can never loop recursively.
const refreshClient: AxiosInstance = axios.create({
  withCredentials: true,
  timeout: 15000,
  headers: {
    'X-Requested-With': 'XMLHttpRequest',
    'Content-Type': 'application/json'
  }
});

/**
 * Single-flight silent token refresh using the permanent HttpOnly cookie.
 * Throws ONLY when revoked (calling onRevoked) or transient failure (keeping user logged in).
 */
export async function refreshAccessToken(force = false): Promise<string | null> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  isRefreshing = true;
  activeRefreshPromise = (async () => {
    try {
      const headers: Record<string, string> = {};
      if (currentSessionId) headers['X-Session-Id'] = currentSessionId;

      const res = await refreshClient.post<RefreshResponse>(
        '/api/auth/refresh',
        {
          force,
          ...(currentSessionId ? { sessionId: currentSessionId } : {})
        },
        { headers }
      );

      const data = res.data;
      if (data?.success && data.accessToken) {
        setAuthTokens({
          sessionId: data.session?.sessionId || currentSessionId,
          accessToken: data.accessToken,
          accessTokenExpiresAt: data.accessTokenExpiresAt || null
        });
        if (data.session) {
          onSessionRefreshedHandler?.(data.session);
        }
        logAuthEvent('info', 'Silent token refresh succeeded', {
          force,
          expiresAt: data.accessTokenExpiresAt
        });
        resolvePendingQueue(null, data.accessToken);
        return data.accessToken;
      }

      throw new Error(data?.msg || 'Refresh response missing access token');
    } catch (err: unknown) {
      const axiosErr = err as AxiosError<RefreshResponse>;
      const status = axiosErr.response?.status;
      const body = axiosErr.response?.data;
      const explicitlyRevoked = status === 401 && body?.refreshRevoked === true;

      if (explicitlyRevoked) {
        const msg =
          body?.msg || 'Your saved session is no longer valid. Please sign in again.';
        logAuthEvent('error', 'Refresh token explicitly revoked — logging out', {
          status,
          reason: body?.reason
        });
        resolvePendingQueue(err, null);
        clearAuthTokens();
        onSessionRevokedHandler?.(msg);
      } else {
        logAuthEvent('warn', 'Silent token refresh deferred (transient error; session preserved)', {
          status: status ?? 'network',
          message: body?.msg || axiosErr.message
        });
        resolvePendingQueue(err, null);
      }

      throw err;
    } finally {
      isRefreshing = false;
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

export const apiClient: AxiosInstance = axios.create({
  withCredentials: true,
  timeout: 25000,
  headers: {
    'X-Requested-With': 'XMLHttpRequest'
  }
});

// Request interceptor: attach Bearer access token + proactively refresh when near expiry.
apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const cfg = config as AuthRetryConfig;
    const url = String(cfg.url || '');

    if (!cfg._skipAuthRefresh && !isAuthBypassUrl(url) && currentSessionId) {
      if (isAccessTokenExpiringSoon()) {
        try {
          if (isRefreshing && activeRefreshPromise) {
            await activeRefreshPromise;
          } else {
            logAuthEvent('info', 'Access token near expiry — refreshing before request', { url });
            await refreshAccessToken(false);
          }
        } catch (err: unknown) {
          const axiosErr = err as AxiosError<RefreshResponse>;
          if (axiosErr.response?.status === 401 && axiosErr.response?.data?.refreshRevoked) {
            return Promise.reject(err);
          }
          // Transient error: continue with permanent HttpOnly cookie so user isn't disrupted.
          logAuthEvent('warn', 'Proceeding with HttpOnly cookie after deferred pre-request refresh', {
            url
          });
        }
      }
    }

    const isAlreadyExpired =
      accessTokenExpiresAtMs !== null && accessTokenExpiresAtMs <= Date.now();
    if (accessToken && !isAlreadyExpired) {
      cfg.headers.set('Authorization', `Bearer ${accessToken}`);
    } else if (isAlreadyExpired) {
      cfg.headers.delete('Authorization');
    }
    if (currentSessionId && !cfg.headers.get('X-Session-Id')) {
      cfg.headers.set('X-Session-Id', currentSessionId);
    }

    return cfg;
  },
  (error) => Promise.reject(error)
);

// Response interceptor: catch 401/expired responses, refresh once, queue concurrent requests, and retry.
apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ code?: string; error?: string; msg?: string; refreshRevoked?: boolean; sessionExpired?: boolean }>) => {
    const originalRequest = error.config as AuthRetryConfig | undefined;
    if (!originalRequest) return Promise.reject(error);

    const status = error.response?.status;
    const data = parseErrorPayload(error.response?.data);
    const url = String(originalRequest.url || '');

    const shouldAttemptRefresh =
      status === 401 &&
      !originalRequest._retry &&
      !originalRequest._skipAuthRefresh &&
      !isAuthBypassUrl(url);

    if (!shouldAttemptRefresh) {
      return Promise.reject(error);
    }

    // If the server explicitly signaled the permanent refresh credential itself is revoked/invalid, log out immediately.
    if (data?.refreshRevoked === true && data?.code !== 'ACCESS_TOKEN_EXPIRED') {
      const msg = data?.error || data?.msg || 'Your saved session is no longer valid. Please sign in again.';
      logAuthEvent('error', 'Server marked refresh session revoked', { url, status });
      clearAuthTokens();
      onSessionRevokedHandler?.(msg);
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    // Queue concurrent 401 requests behind the single in-flight refresh call.
    if (isRefreshing) {
      logAuthEvent('info', 'Queueing concurrent request during token refresh', { url });
      return new Promise((resolve, reject) => {
        pendingQueue.push({
          resolve: (newToken) => {
            if (newToken) {
              originalRequest.headers.set('Authorization', `Bearer ${newToken}`);
            } else {
              originalRequest.headers.delete('Authorization');
            }
            resolve(apiClient(originalRequest));
          },
          reject
        });
      });
    }

    try {
      const forceUpstream = data?.code !== 'ACCESS_TOKEN_EXPIRED';
      logAuthEvent('info', '401 intercepted — attempting silent refresh & retry', {
        url,
        code: data?.code || 'UNAUTHORIZED',
        forceUpstream
      });
      const newToken = await refreshAccessToken(forceUpstream);
      if (newToken) {
        originalRequest.headers.set('Authorization', `Bearer ${newToken}`);
      } else {
        originalRequest.headers.delete('Authorization');
      }
      return apiClient(originalRequest);
    } catch (refreshErr) {
      return Promise.reject(refreshErr);
    }
  }
);

/**
 * Helper to extract a readable error message from an AxiosError or standard Error.
 */
export function getApiErrorMessage(err: unknown, fallback = 'Request failed'): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { error?: string; msg?: string; message?: string } | undefined;
    return data?.error || data?.msg || data?.message || err.message || fallback;
  }
  if (err instanceof Error) return err.message || fallback;
  return fallback;
}

export function isRevokedSessionError(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  const status = err.response?.status;
  const data = err.response?.data as { refreshRevoked?: boolean } | undefined;
  return status === 401 && data?.refreshRevoked === true;
}
