import type {
  AttachedPdf,
  Batch,
  ContentItem,
  CourseExtrasResponse,
  CourseTestItem,
  PackageTabsResponse,
  TestCategory,
  TestSection,
  TestSectionBreakdown,
  TestSeriesPackage,
  TestSubmitResult,
  UserSession,
  VideoDetails
} from '../types.ts';

function stripWrappingQuotes(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function parseSafeHttpUrl(raw: unknown, fallback: string): string {
  const cleaned = stripWrappingQuotes(raw);
  if (!cleaned) return fallback;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    return cleaned.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function parseSafeCustomerId(raw: unknown, fallback: number): number {
  const cleaned = stripWrappingQuotes(raw);
  if (!cleaned) return fallback;
  const parsed = Number.parseInt(cleaned, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseSafeCorsProxyBase(raw: unknown): string {
  const cleaned = stripWrappingQuotes(raw);
  if (!cleaned) return '';
  const sample = cleaned.replace('{url}', encodeURIComponent('https://example.com'));
  try {
    const parsed = new URL(sample);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return cleaned;
  } catch {
    return '';
  }
}

const DEFAULT_VIDYAGRAM_API_BASE = 'https://backend.vidyagramar.com/api';
const DEFAULT_VIDYAGRAM_SITE_URL = 'https://www.vidyagram.online';
const DEFAULT_VIDYAGRAM_CUSTOMER_ID = 781;

export const VIDYAGRAM_API_BASE = parseSafeHttpUrl(
  import.meta.env.VITE_VIDYAGRAM_API_BASE,
  DEFAULT_VIDYAGRAM_API_BASE
);

export const VIDYAGRAM_SITE_URL = parseSafeHttpUrl(
  import.meta.env.VITE_VIDYAGRAM_SITE_URL,
  DEFAULT_VIDYAGRAM_SITE_URL
);

export const VIDYAGRAM_CUSTOMER_ID = parseSafeCustomerId(
  import.meta.env.VITE_VIDYAGRAM_CUSTOMER_ID,
  DEFAULT_VIDYAGRAM_CUSTOMER_ID
);

export const VIDYAGRAM_CORS_PROXY_URL = parseSafeCorsProxyBase(
  import.meta.env.VITE_CORS_PROXY_URL
);

export function isCorsProxyConfigured(): boolean {
  return VIDYAGRAM_CORS_PROXY_URL.length > 0;
}

export function buildCorsProxyUrl(targetUrl: string): string | null {
  if (!VIDYAGRAM_CORS_PROXY_URL) return null;
  const cleanTarget = String(targetUrl || '').trim();
  if (!/^https?:\/\//i.test(cleanTarget)) return null;
  if (VIDYAGRAM_CORS_PROXY_URL.includes('{url}')) {
    return VIDYAGRAM_CORS_PROXY_URL.replace(/\{url\}/g, encodeURIComponent(cleanTarget));
  }
  if (/[?&][^=]*=$/.test(VIDYAGRAM_CORS_PROXY_URL)) {
    return `${VIDYAGRAM_CORS_PROXY_URL}${encodeURIComponent(cleanTarget)}`;
  }
  if (VIDYAGRAM_CORS_PROXY_URL.endsWith('?')) {
    return `${VIDYAGRAM_CORS_PROXY_URL}url=${encodeURIComponent(cleanTarget)}`;
  }
  if (VIDYAGRAM_CORS_PROXY_URL.endsWith('/')) {
    return `${VIDYAGRAM_CORS_PROXY_URL}${cleanTarget}`;
  }
  return `${VIDYAGRAM_CORS_PROXY_URL}/${cleanTarget}`;
}

const AUTH_STORAGE_KEY = 'l2rstudy_auth_session';
const CLASS_META_STORAGE_KEY = 'l2rstudy_class_meta_cache';

export interface StoredAuthSession extends UserSession {
  token: string;
}

export class VidyagramApiError extends Error {
  status: number;
  sessionExpired?: boolean;
  cloudflareBlocked?: boolean;
  corsBlocked?: boolean;
  usedCorsProxy?: boolean;
  cfRay?: string;

  constructor(
    message: string,
    opts: {
      status?: number;
      sessionExpired?: boolean;
      cloudflareBlocked?: boolean;
      corsBlocked?: boolean;
      usedCorsProxy?: boolean;
      cfRay?: string;
    } = {}
  ) {
    super(message);
    this.name = 'VidyagramApiError';
    this.status = opts.status ?? 0;
    this.sessionExpired = opts.sessionExpired;
    this.cloudflareBlocked = opts.cloudflareBlocked;
    this.corsBlocked = opts.corsBlocked;
    this.usedCorsProxy = opts.usedCorsProxy;
    this.cfRay = opts.cfRay;
  }
}

interface ClassMetaEntry {
  title: string;
  ytUrl: string;
  directUrl: string;
  pdfUrl: string;
  classPdfs: AttachedPdf[];
}

const classMetaCache = new Map<string, ClassMetaEntry>();
const playbackCache = new Map<
  string,
  { streamUrl: string; streamType: 'hls' | 'mp4'; title: string; expiresAtMs: number }
>();
let myCoursesMemoryCache: { userId: string; batches: Batch[]; fetchedAt: number } | null = null;
let refreshInFlight: Promise<'ok' | 'expired' | 'error'> | null = null;

function loadClassMetaFromStorage(): void {
  if (classMetaCache.size > 0) return;
  try {
    const raw = sessionStorage.getItem(CLASS_META_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, ClassMetaEntry>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === 'object') classMetaCache.set(k, v);
    }
  } catch {}
}

function saveClassMetaToStorage(): void {
  try {
    const entries = Array.from(classMetaCache.entries()).slice(-300);
    sessionStorage.setItem(CLASS_META_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

function setClassMeta(courseId: string, videoId: string, entry: ClassMetaEntry): void {
  if (!videoId) return;
  loadClassMetaFromStorage();
  if (courseId) classMetaCache.set(`${courseId}_${videoId}`, entry);
  classMetaCache.set(`*_${videoId}`, entry);
  saveClassMetaToStorage();
}

function getClassMeta(courseId: string, videoId: string): ClassMetaEntry | undefined {
  loadClassMetaFromStorage();
  return classMetaCache.get(`${courseId}_${videoId}`) || classMetaCache.get(`*_${videoId}`);
}

export function loadStoredSession(): StoredAuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAuthSession>;
    if (!parsed.token || !parsed.userId || !parsed.sessionId) return null;
    return {
      sessionId: String(parsed.sessionId),
      deviceId: parsed.deviceId ? String(parsed.deviceId) : undefined,
      userId: String(parsed.userId),
      loginId: String(parsed.loginId || parsed.userId),
      firstName: String(parsed.firstName || parsed.loginId || 'Student'),
      token: String(parsed.token),
      syncedAt: parsed.syncedAt ? String(parsed.syncedAt) : undefined,
      permanent: true
    };
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredAuthSession): void {
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {}
}

export function clearStoredSession(): void {
  myCoursesMemoryCache = null;
  playbackCache.clear();
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {}
}

function toPublicSession(session: StoredAuthSession): UserSession {
  return {
    sessionId: session.sessionId,
    deviceId: session.deviceId,
    userId: session.userId,
    loginId: session.loginId,
    firstName: session.firstName,
    syncedAt: session.syncedAt,
    permanent: true
  };
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    return JSON.parse(atob(b64 + pad)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isTokenNearExpiry(token: string): boolean {
  const payload = decodeJwtPayload(token);
  const exp = Number(payload?.exp || 0);
  if (!exp) return false;
  return exp * 1000 <= Date.now() + 1000 * 60 * 60 * 3;
}

function getOrCreateDeviceId(): string {
  const key = 'l2rstudy_device_id';
  try {
    const existing = localStorage.getItem(key);
    if (existing && existing.length >= 16) return existing;
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(key, id);
    return id;
  } catch {
    return `dev-${Date.now()}`;
  }
}

function buildHeaders(token?: string, extra?: Record<string, string>): Record<string, string> {
  // Never set forbidden browser headers (Origin, Referer, User-Agent) in client fetch().
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    ...(extra || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function isCloudflareBlockHtml(status: number, contentType: string, bodySnippet: string): boolean {
  if (status !== 403 && status !== 503) return false;
  if (!/text\/html/i.test(contentType) && !/<!doctype html|<html/i.test(bodySnippet)) return false;
  return /cloudflare|attention required|cf-error|just a moment|checking your browser/i.test(bodySnippet);
}

function extractCloudflareRayId(headers: Headers, bodySnippet: string): string {
  const fromHeader = String(headers.get('cf-ray') || '').trim();
  if (fromHeader) return fromHeader;
  const fromBody = bodySnippet.match(/Cloudflare Ray ID:\s*(?:<[^>]+>)*\s*([a-z0-9-]+)/i)?.[1];
  return fromBody ? fromBody.trim() : '';
}

function isUpstreamUnauthorized(
  status: number,
  json?: { state?: unknown; msg?: string; message?: string; error?: string } | null
): boolean {
  if (status === 401 || Number(json?.state) === 401) return true;
  const text = String(json?.msg || json?.message || json?.error || '');
  return /session has been terminated|session expired|invalid token|unauthorized/i.test(text);
}

function parseJsonSafe<T = Record<string, unknown>>(text: string): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function isAbortOrTimeoutError(err: unknown): boolean {
  const name = (err as Error)?.name || '';
  const msg = (err as Error)?.message || '';
  return name === 'AbortError' || /abort|timeout/i.test(msg);
}

function createCorsNetworkError(err: unknown, usedCorsProxy = false): VidyagramApiError {
  if (isAbortOrTimeoutError(err)) {
    return new VidyagramApiError(
      'Request to Vidyagram timed out. Please check your internet connection and retry.',
      { status: 0, usedCorsProxy }
    );
  }
  const proxyHint = isCorsProxyConfigured()
    ? usedCorsProxy
      ? ' The configured VITE_CORS_PROXY_URL fallback also failed or was blocked.'
      : ''
    : ' If the browser blocks direct cross-origin requests from this domain, set VITE_CORS_PROXY_URL to your own CORS proxy.';
  return new VidyagramApiError(
    `Direct browser request to Vidyagram (${VIDYAGRAM_API_BASE}) was blocked by CORS or network/firewall policy.${proxyHint}`,
    { status: 0, corsBlocked: true, usedCorsProxy }
  );
}

async function rawFetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Use credentials: 'omit' so cross-origin responses using Access-Control-Allow-Origin: * are accepted.
    return await fetch(url, {
      ...init,
      mode: 'cors',
      credentials: 'omit',
      signal: controller.signal
    });
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  try {
    return await rawFetchWithTimeout(url, init, timeoutMs);
  } catch (directErr) {
    if (isAbortOrTimeoutError(directErr)) {
      throw createCorsNetworkError(directErr, false);
    }
    // Only fall back to the optional user-configured CORS proxy when the direct browser request fails due to CORS/network.
    const proxyUrl = buildCorsProxyUrl(url);
    if (!proxyUrl) {
      throw createCorsNetworkError(directErr, false);
    }
    try {
      return await rawFetchWithTimeout(proxyUrl, init, timeoutMs);
    } catch (proxyErr) {
      throw createCorsNetworkError(proxyErr, true);
    }
  }
}

async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  opts: { timeoutMs?: number; maxRetries?: number } = {}
): Promise<Response> {
  const { timeoutMs = 15000, maxRetries = 2 } = opts;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetchWithTimeout(url, init, timeoutMs);
    if (res.status === 403) {
      const ct = res.headers.get('content-type') || '';
      const snippet = /text\/html/i.test(ct) ? await res.clone().text().catch(() => '') : '';
      if (isCloudflareBlockHtml(res.status, ct, snippet)) {
        const rayId = extractCloudflareRayId(res.headers, snippet);
        throw new VidyagramApiError(
          `Vidyagram's Cloudflare firewall blocked this request (403)${rayId ? ` (Ray ID: ${rayId})` : ''}. Datacenter/VPN IPs are blocked by Vidyagram — try from a normal browser network without a VPN, or check your allowed origin/proxy.`,
          { status: 403, cloudflareBlocked: true, cfRay: rayId || undefined }
        );
      }
      return res;
    }
    if (res.status !== 503 || attempt >= maxRetries) {
      return res;
    }
    const retryAfter = Number(res.headers.get('retry-after') || 0);
    const delayMs = retryAfter > 0 ? Math.min(retryAfter * 1000, 8000) : Math.min(1000 * Math.pow(2, attempt), 4000);
    await new Promise((r) => window.setTimeout(r, delayMs));
  }
  throw new VidyagramApiError('Vidyagram server returned 503 (Service Temporarily Unavailable). Please try again.', {
    status: 503
  });
}

export async function refreshVidyagramTokenDetailed(
  force = false
): Promise<'ok' | 'expired' | 'error'> {
  const current = loadStoredSession();
  if (!current?.token) return 'expired';
  if (!force && !isTokenNearExpiry(current.token)) return 'ok';

  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async (): Promise<'ok' | 'expired' | 'error'> => {
    try {
      const res = await fetchWithTimeout(
        `${VIDYAGRAM_API_BASE}/users/refresh-token`,
        {
          method: 'POST',
          headers: buildHeaders(current.token)
        },
        10000
      );
      const text = await res.text().catch(() => '');
      const parsed = parseJsonSafe<{
        state?: number;
        msg?: string;
        message?: string;
        data?: { token?: string };
      }>(text);
      if (isUpstreamUnauthorized(res.status, parsed)) {
        return 'expired';
      }
      if (res.ok) {
        const newToken = String(parsed?.data?.token || '').trim();
        if (newToken) {
          saveStoredSession({ ...current, token: newToken });
        }
        return 'ok';
      }
      return 'error';
    } catch {
      // Transient CORS, firewall, timeout, or offline errors must NOT wipe the stored session.
      return 'error';
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function refreshVidyagramToken(force = false): Promise<boolean> {
  const status = await refreshVidyagramTokenDetailed(force);
  return status === 'ok' || (!force && status === 'error');
}

async function fetchAuth(
  url: string,
  buildInit: (headers: Record<string, string>) => RequestInit,
  opts: { timeoutMs?: number; maxRetries?: number; requireAuth?: boolean } = {}
): Promise<Response> {
  const session = loadStoredSession();
  if (opts.requireAuth && !session?.token) {
    throw new VidyagramApiError('Please sign in first.', { status: 401, sessionExpired: true });
  }
  if (session?.token && isTokenNearExpiry(session.token)) {
    await refreshVidyagramToken(false);
  }
  const latest = loadStoredSession();
  const activeToken = latest?.token || '';
  let res = await fetchWithRetry(
    url,
    buildInit(buildHeaders(activeToken)),
    { timeoutMs: opts.timeoutMs, maxRetries: opts.maxRetries }
  );
  if (res.status === 401 && activeToken) {
    const refreshed = await refreshVidyagramToken(true);
    if (refreshed) {
      const updated = loadStoredSession();
      res = await fetchWithRetry(
        url,
        buildInit(buildHeaders(updated?.token || '')),
        { timeoutMs: opts.timeoutMs, maxRetries: 1 }
      );
    }
  }
  return res;
}

function normalizeLoginId(rawLoginId: string): string {
  const trimmed = rawLoginId.trim();
  const digitsOnly = trimmed.replace(/\D+/g, '');
  if (trimmed.includes('@')) return trimmed.toLowerCase();
  if (digitsOnly.length === 10) return digitsOnly;
  if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) return digitsOnly.slice(2);
  if (digitsOnly.length === 11 && digitsOnly.startsWith('0')) return digitsOnly.slice(1);
  return trimmed;
}

function buildSessionFromUserData(userData: Record<string, unknown>, loginId: string): StoredAuthSession | null {
  const token = String(userData.token || userData.accessToken || userData.access_token || '').trim();
  if (!token) return null;
  const jwtPayload = decodeJwtPayload(token);
  const userId = String(
    userData.user_id ||
      userData.userId ||
      userData._id ||
      userData.id ||
      jwtPayload?.user_id ||
      jwtPayload?.userId ||
      jwtPayload?._id ||
      jwtPayload?.id ||
      jwtPayload?.sub ||
      loginId
  ).trim();
  const firstName = String(
    userData.first_name || userData.firstName || userData.name || userData.fullName || loginId
  ).trim();
  const deviceId = getOrCreateDeviceId();
  const sessionId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${userId}-${Date.now()}`;
  return {
    sessionId,
    deviceId,
    userId,
    loginId,
    firstName,
    token,
    syncedAt: new Date().toISOString(),
    permanent: true
  };
}

function normalizeCourseObject(rawItem: Record<string, unknown>, defaultTag?: string): Batch | null {
  const item =
    rawItem.course && typeof rawItem.course === 'object'
      ? (rawItem.course as Record<string, unknown>)
      : rawItem;
  const id = String(item.id || item._id || item.courseId || item.course_id || '').trim();
  if (!id) return null;
  const title = String(item.title || item.name || item.courseName || item.course_name || `Batch ${id}`).trim();
  const rawThumb = String(item.bannerWebsite || item.banner || item.thumbnail || item.image || '').trim();
  const tag = item.isLive ? 'Live' : item.isRecorded ? 'Recorded' : item.isFree ? 'Free' : defaultTag;
  return {
    id,
    title,
    thumbnail: /^https?:\/\//i.test(rawThumb) ? rawThumb : '',
    category: 'All',
    ...(tag ? { tag } : {})
  };
}

function extractMyCourses(raw: unknown): Batch[] {
  const seen = new Set<string>();
  const out: Batch[] = [];
  const pushList = (arr: unknown, defaultTag?: string) => {
    if (!Array.isArray(arr)) return;
    for (const rawItem of arr) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const norm = normalizeCourseObject(rawItem as Record<string, unknown>, defaultTag);
      if (!norm || seen.has(String(norm.id))) continue;
      seen.add(String(norm.id));
      out.push(norm);
    }
  };
  const inspectContainer = (obj: Record<string, unknown>) => {
    pushList(obj.liveCourses, 'Live');
    pushList(obj.recordedCourses, 'Recorded');
    pushList(obj.freeCourses, 'Free');
    pushList(obj.comboCourses, 'Combo');
    pushList(obj.folderCourses, 'Course');
    pushList(obj.purchasedCourses);
    pushList(obj.enrolledCourses);
    pushList(obj.activeCourses);
    pushList(obj.upcomingCourses, 'Upcoming');
    pushList(obj.expiredCourses);
    pushList(obj.myCourses);
    pushList(obj.courses);
    pushList(obj.batches);
    pushList(obj.my_courses);
    pushList(obj.items);
    pushList(obj.list);
  };
  if (Array.isArray(raw)) {
    for (const el of raw) {
      if (!el || typeof el !== 'object') continue;
      const obj = el as Record<string, unknown>;
      if (
        obj.liveCourses ||
        obj.recordedCourses ||
        obj.freeCourses ||
        obj.comboCourses ||
        obj.folderCourses ||
        obj.purchasedCourses ||
        obj.enrolledCourses ||
        obj.activeCourses ||
        obj.myCourses ||
        obj.courses ||
        obj.batches ||
        obj.my_courses ||
        obj.items ||
        obj.list
      ) {
        inspectContainer(obj);
      } else {
        const norm = normalizeCourseObject(obj);
        if (norm && !seen.has(String(norm.id))) {
          seen.add(String(norm.id));
          out.push(norm);
        }
      }
    }
    return out;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.data)) return extractMyCourses(obj.data);
    if (Array.isArray(obj.result)) return extractMyCourses(obj.result);
    const nested =
      obj.data && typeof obj.data === 'object'
        ? (obj.data as Record<string, unknown>)
        : obj.result && typeof obj.result === 'object'
        ? (obj.result as Record<string, unknown>)
        : obj;
    inspectContainer(nested);
  }
  return out;
}

export interface LoginResult {
  success: boolean;
  requiresOtp?: boolean;
  preAuthToken?: string;
  msg?: string;
  session?: UserSession;
  batches?: Batch[];
}

export async function loginVidyagram(rawLoginId: string, password: string): Promise<LoginResult> {
  const normalizedId = normalizeLoginId(rawLoginId);
  if (!normalizedId || !password) {
    throw new VidyagramApiError('Vidyagram ID and password are required.', { status: 400 });
  }

  const res = await fetchWithRetry(
    `${VIDYAGRAM_API_BASE}/users/login`,
    {
      method: 'POST',
      headers: buildHeaders(undefined, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        email: normalizedId,
        password,
        logged_in_via: 'web',
        customer_id: VIDYAGRAM_CUSTOMER_ID
      })
    },
    { timeoutMs: 15000, maxRetries: 2 }
  );

  const rawText = await res.text().catch(() => '');
  const json = parseJsonSafe<{
    state?: number;
    msg?: string;
    message?: string;
    error?: string;
    data?: Record<string, unknown> | null;
  }>(rawText);

  if (!json) {
    const ct = res.headers.get('content-type') || '';
    if (isCloudflareBlockHtml(res.status, ct, rawText)) {
      const rayId = extractCloudflareRayId(res.headers, rawText);
      throw new VidyagramApiError(
        `Vidyagram's Cloudflare firewall blocked this browser login request (403)${rayId ? ` (Ray ID: ${rayId})` : ''}.`,
        { status: 403, cloudflareBlocked: true, cfRay: rayId || undefined }
      );
    }
    throw new VidyagramApiError(`Unexpected response from Vidyagram (${res.status}).`, { status: res.status });
  }

  const innerData = json.data && typeof json.data === 'object' ? json.data : null;
  if (innerData?.requiresOtp && innerData?.preAuthToken) {
    return {
      success: false,
      requiresOtp: true,
      preAuthToken: String(innerData.preAuthToken),
      msg: json.msg || 'Enter OTP.'
    };
  }

  const stateNum = Number(json.state ?? res.status);
  if (!res.ok || stateNum !== 200 || !innerData) {
    throw new VidyagramApiError(
      json.msg || json.message || json.error || 'Invalid Vidyagram ID or password.',
      { status: res.status === 401 || stateNum === 401 ? 401 : 400 }
    );
  }

  const session = buildSessionFromUserData(innerData, normalizedId);
  if (!session) {
    throw new VidyagramApiError('No auth token returned by Vidyagram.', { status: 502 });
  }

  saveStoredSession(session);
  return {
    success: true,
    session: toPublicSession(session),
    batches: []
  };
}

export async function verifyLoginOtp(otp: string, preAuthToken: string, loginId: string): Promise<LoginResult> {
  const cleanedOtp = otp.trim();
  if (!cleanedOtp || !preAuthToken.trim()) {
    throw new VidyagramApiError('OTP and pre-auth token are required.', { status: 400 });
  }

  const res = await fetchWithRetry(
    `${VIDYAGRAM_API_BASE}/users/verify-login-otp`,
    {
      method: 'POST',
      headers: buildHeaders(undefined, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ otp: cleanedOtp, preAuthToken: preAuthToken.trim() })
    },
    { timeoutMs: 15000, maxRetries: 2 }
  );

  const rawText = await res.text().catch(() => '');
  const json = parseJsonSafe<{
    state?: number;
    msg?: string;
    message?: string;
    data?: Record<string, unknown> | null;
  }>(rawText);

  if (!json && isCloudflareBlockHtml(res.status, res.headers.get('content-type') || '', rawText)) {
    const rayId = extractCloudflareRayId(res.headers, rawText);
    throw new VidyagramApiError(
      `Vidyagram's Cloudflare firewall blocked OTP verification (403)${rayId ? ` (Ray ID: ${rayId})` : ''}.`,
      { status: 403, cloudflareBlocked: true, cfRay: rayId || undefined }
    );
  }

  if (!res.ok || !json?.data) {
    throw new VidyagramApiError(json?.msg || json?.message || 'Wrong OTP. Please try again.', { status: 401 });
  }

  const session = buildSessionFromUserData(json.data, normalizeLoginId(loginId) || 'Vidyagram User');
  if (!session) {
    throw new VidyagramApiError('No auth token returned by Vidyagram.', { status: 502 });
  }

  saveStoredSession(session);
  return {
    success: true,
    session: toPublicSession(session),
    batches: []
  };
}

export async function logoutVidyagram(): Promise<void> {
  const session = loadStoredSession();
  clearStoredSession();
  if (session?.token) {
    fetchWithTimeout(
      `${VIDYAGRAM_API_BASE}/users/logout`,
      { method: 'POST', headers: buildHeaders(session.token) },
      5000
    ).catch(() => {});
  }
}

export async function validateStoredSession(): Promise<{
  session: UserSession | null;
  batches: Batch[];
  expired?: boolean;
  warning?: string;
}> {
  const stored = loadStoredSession();
  if (!stored) return { session: null, batches: [] };

  try {
    const batches = await fetchMyCourses({ force: false });
    return { session: toPublicSession(stored), batches };
  } catch (err) {
    if (err instanceof VidyagramApiError && err.sessionExpired) {
      clearStoredSession();
      return { session: null, batches: [], expired: true, warning: err.message };
    }
    return {
      session: toPublicSession(stored),
      batches: [],
      warning: (err as Error)?.message
    };
  }
}

export async function fetchMyCourses(opts: { force?: boolean } = {}): Promise<Batch[]> {
  const session = loadStoredSession();
  if (!session?.token) {
    throw new VidyagramApiError('Please sign in first.', { status: 401, sessionExpired: true });
  }

  if (
    !opts.force &&
    myCoursesMemoryCache &&
    myCoursesMemoryCache.userId === session.userId &&
    Date.now() - myCoursesMemoryCache.fetchedAt < 15_000
  ) {
    return myCoursesMemoryCache.batches;
  }

  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/courses/my-courses`,
    (headers) => ({
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: session.userId })
    }),
    { timeoutMs: 15000, maxRetries: 2, requireAuth: true }
  );

  const rawText = await res.text().catch(() => '');
  const json = parseJsonSafe<{ state?: unknown; msg?: string; message?: string; error?: string }>(rawText);

  if (isUpstreamUnauthorized(res.status, json)) {
    throw new VidyagramApiError('Your Vidyagram session expired. Please sign in again.', {
      status: 401,
      sessionExpired: true
    });
  }
  if (!res.ok || !json) {
    if (!json && isCloudflareBlockHtml(res.status, res.headers.get('content-type') || '', rawText)) {
      const rayId = extractCloudflareRayId(res.headers, rawText);
      throw new VidyagramApiError(
        `Vidyagram's Cloudflare firewall blocked loading your batches (403)${rayId ? ` (Ray ID: ${rayId})` : ''}.`,
        { status: 403, cloudflareBlocked: true, cfRay: rayId || undefined }
      );
    }
    throw new VidyagramApiError(
      json?.msg || json?.message || json?.error || `Failed to load your batches (${res.status}).`,
      { status: res.status }
    );
  }

  const batches = extractMyCourses(json);
  myCoursesMemoryCache = { userId: session.userId, batches, fetchedAt: Date.now() };
  return batches;
}

interface VidyagramClassObj {
  _id?: string;
  id?: string;
  classId?: string;
  courseClassId?: string;
  course?: string;
  courseId?: string;
  title?: string;
  className?: string;
  teacherName?: string;
  facultyName?: string;
  duration?: number;
  image?: string;
  thumbnail?: string;
  class_link?: string;
  link?: string;
  videoUrl?: string;
  streamUrl?: string;
  isYoutubeRedirect?: boolean;
  is_aws_video?: boolean;
  streamStatus?: string;
  hasPlayback?: boolean;
  startDate?: string;
  addedAt?: string;
  classCreatedAt?: string;
  material_type?: string;
  type?: string;
  classPdf?: Array<{
    id?: string;
    _id?: string;
    pdfId?: string;
    title?: string;
    fileName?: string;
    name?: string;
    asset?: { sizeBytes?: number };
  }>;
}

function extractYoutubeId(raw?: string): string {
  const u = String(raw || '').trim();
  if (!u) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(u)) return u;
  return (
    u.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/)?.[1] ||
    u.match(/[?&]v=([a-zA-Z0-9_-]{11})/)?.[1] ||
    u.match(/\/(?:embed|live|shorts)\/([a-zA-Z0-9_-]{11})/)?.[1] ||
    ''
  );
}

function normalizeVidyagramClass(cls: VidyagramClassObj, fallbackCourseId: string, parentId: string): ContentItem | null {
  const videoId = String(cls.classId || cls._id || cls.id || cls.courseClassId || '').trim();
  if (!videoId) return null;
  const activeBatchId = String(fallbackCourseId || cls.course || cls.courseId || '').trim();
  const clsCourseId = String(cls.course || cls.courseId || fallbackCourseId).trim();
  const rawLink = String(cls.class_link || cls.link || cls.videoUrl || cls.streamUrl || '').trim();
  const isBareYtId = /^[a-zA-Z0-9_-]{11}$/.test(rawLink) && !cls.hasPlayback && !cls.is_aws_video;
  const isYt = Boolean(cls.isYoutubeRedirect) || /youtube\.com|youtu\.be/i.test(rawLink) || isBareYtId;
  const isDirectHttp = /^https?:\/\//i.test(rawLink) && !isYt;
  const clsTitle = String(cls.title || cls.className || 'Untitled Lecture').trim();
  const rawType = String(cls.material_type || cls.type || '').toUpperCase();
  const mediaType =
    rawType === 'AUDIO' || /\.(mp3|m4a|aac|ogg|wav|opus|flac)(\?|#|$)/i.test(rawLink) ? 'AUDIO' : 'VIDEO';

  const attachedPdfs: AttachedPdf[] = (Array.isArray(cls.classPdf) ? cls.classPdf : [])
    .map((p): AttachedPdf | null => {
      const pdfId = String(p.id || p.pdfId || p._id || '').trim();
      if (!pdfId) return null;
      return {
        id: pdfId,
        title: String(p.title || p.fileName || p.name || 'Class Notes').trim(),
        pdf_link: `${VIDYAGRAM_API_BASE}/classes/${encodeURIComponent(videoId)}/pdfs/${encodeURIComponent(pdfId)}/access`,
        sizeBytes: p.asset?.sizeBytes || 0
      };
    })
    .filter((x): x is AttachedPdf => x !== null);

  const firstPdfUrl = attachedPdfs[0]?.pdf_link || '';
  const rawThumb = String(cls.image || cls.thumbnail || '').trim();
  const thumb = /^https?:\/\//i.test(rawThumb) ? rawThumb : '';
  const streamStatus = String(cls.streamStatus || '').toLowerCase();
  const isUpcoming = streamStatus === 'upcoming' || (cls.hasPlayback === false && !isYt && !isDirectHttp && !rawLink);
  const liveStatus = !isUpcoming && streamStatus === 'live' ? 1 : isUpcoming ? 2 : 0;

  const entry: ClassMetaEntry = {
    title: clsTitle,
    ytUrl: isYt ? rawLink : '',
    directUrl: isDirectHttp ? rawLink : '',
    pdfUrl: firstPdfUrl,
    classPdfs: attachedPdfs
  };
  setClassMeta(activeBatchId, videoId, entry);
  if (clsCourseId && clsCourseId !== activeBatchId) {
    setClassMeta(clsCourseId, videoId, entry);
  }

  return {
    id: videoId,
    course_id: activeBatchId || clsCourseId,
    parent_id: parentId,
    Title: clsTitle,
    title: clsTitle,
    material_type: mediaType,
    type: mediaType,
    thumbnail: thumb,
    duration: '',
    duration_in_secs: String(cls.duration || 0),
    event_date: cls.startDate || cls.addedAt || cls.classCreatedAt || '',
    teacherName: cls.teacherName || cls.facultyName || '',
    pdf_link: firstPdfUrl,
    class_pdfs: attachedPdfs,
    live_status: liveStatus
  };
}

interface VidyagramTopicObj {
  topicId?: string;
  _id?: string;
  id?: string;
  topicName?: string;
  title?: string;
  totalClasses?: number;
  pdfCount?: number;
  topicImage?: string;
  image?: string;
  sections?: Array<{
    _id?: string;
    id?: string;
    sectionName?: string;
    sectionImage?: string;
    image?: string;
    classCount?: number;
  }>;
}

async function fetchTopicAndSectionContents(courseId: string, parentId: string, userId: string): Promise<ContentItem[]> {
  const items: ContentItem[] = [];

  if (parentId.startsWith('topic:')) {
    const topicId = parentId.slice('topic:'.length).trim();
    const [classesRes, pdfsRes] = await Promise.all([
      fetchAuth(
        `${VIDYAGRAM_API_BASE}/topics/${encodeURIComponent(topicId)}/classes?courseId=${encodeURIComponent(courseId)}&userId=${encodeURIComponent(userId)}`,
        (headers) => ({ headers }),
        { timeoutMs: 12000, maxRetries: 2, requireAuth: true }
      ),
      fetchAuth(
        `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(courseId)}/pdfs?groupBy=topic`,
        (headers) => ({ headers }),
        { timeoutMs: 10000, maxRetries: 1 }
      ).catch(() => null)
    ]);

    const classesJson = (await classesRes.json().catch(() => null)) as {
      state?: number;
      msg?: string;
      message?: string;
      data?: VidyagramClassObj[] | { classes?: VidyagramClassObj[] };
      classes?: VidyagramClassObj[];
    } | null;

    if (isUpstreamUnauthorized(classesRes.status, classesJson)) {
      throw new VidyagramApiError('Your Vidyagram session expired. Please sign in again.', {
        status: 401,
        sessionExpired: true
      });
    }

    const rawClasses: VidyagramClassObj[] = Array.isArray(classesJson?.data)
      ? classesJson.data
      : Array.isArray((classesJson?.data as { classes?: VidyagramClassObj[] } | undefined)?.classes)
      ? (classesJson?.data as { classes?: VidyagramClassObj[] }).classes || []
      : Array.isArray(classesJson?.classes)
      ? classesJson.classes
      : [];

    for (const cls of rawClasses) {
      const normalized = normalizeVidyagramClass(cls, courseId, parentId);
      if (normalized) items.push(normalized);
    }

    if (pdfsRes?.ok) {
      const pdfsJson = (await pdfsRes.json().catch(() => null)) as {
        data?: { topics?: Array<{ topicId?: string; _id?: string; pdfs?: Array<Record<string, unknown>> }> };
      } | null;
      const matchedTopic = (pdfsJson?.data?.topics || []).find(
        (t) => String(t.topicId || t._id || '') === topicId
      );
      for (const pdf of matchedTopic?.pdfs || []) {
        const pdfId = String(pdf.id || pdf.pdfId || pdf._id || '').trim();
        if (!pdfId) continue;
        const pdfTitle = String(pdf.title || pdf.fileName || pdf.name || 'PDF Document').trim();
        items.push({
          id: pdfId,
          course_id: String(pdf.course || courseId),
          parent_id: parentId,
          Title: pdfTitle,
          title: pdfTitle,
          material_type: 'PDF',
          type: 'PDF',
          pdf_link: `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(courseId)}/pdfs/${encodeURIComponent(pdfId)}/access`,
          event_date: String(pdf.createdAt || pdf.updatedAt || ''),
          teacherName: String(pdf.teacherName || '')
        });
      }
    }
    return items;
  }

  const [tsRes, pdfsRes] = await Promise.all([
    fetchAuth(
      `${VIDYAGRAM_API_BASE}/topic-and-section?courseId=${encodeURIComponent(courseId)}&userId=${encodeURIComponent(userId)}`,
      (headers) => ({ headers }),
      { timeoutMs: 12000, maxRetries: 2, requireAuth: true }
    ),
    parentId === '-1'
      ? fetchAuth(
          `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(courseId)}/pdfs?groupBy=topic`,
          (headers) => ({ headers }),
          { timeoutMs: 10000, maxRetries: 1 }
        ).catch(() => null)
      : Promise.resolve(null)
  ]);

  const tsJson = (await tsRes.json().catch(() => null)) as {
    state?: number;
    msg?: string;
    message?: string;
    data?: { topics?: VidyagramTopicObj[] };
    topics?: VidyagramTopicObj[];
  } | null;

  if (isUpstreamUnauthorized(tsRes.status, tsJson)) {
    throw new VidyagramApiError('Your Vidyagram session expired. Please sign in again.', {
      status: 401,
      sessionExpired: true
    });
  }

  const topics: VidyagramTopicObj[] = tsJson?.data?.topics || tsJson?.topics || [];

  if (parentId.startsWith('section:')) {
    const targetSecId = parentId.slice('section:'.length).trim();
    for (const topic of topics) {
      if (!(topic.sections || []).some((s) => String(s._id || s.id || '') === targetSecId)) continue;
      const tId = String(topic.topicId || topic._id || topic.id || '').trim();
      if (!tId) continue;
      const img = String(topic.topicImage || topic.image || '').trim();
      items.push({
        id: `topic:${tId}`,
        course_id: courseId,
        parent_id: parentId,
        Title: String(topic.topicName || topic.title || 'Subject'),
        title: String(topic.topicName || topic.title || 'Subject'),
        material_type: 'FOLDER',
        type: 'FOLDER',
        thumbnail: /^https?:\/\//i.test(img) ? img : '',
        videos_count: topic.totalClasses ?? 0,
        files_count: topic.pdfCount ?? 0
      });
    }
    return items;
  }

  const sectionMap = new Map<string, { id: string; name: string; image: string; videos: number; pdfs: number }>();
  const directTopics: VidyagramTopicObj[] = [];

  for (const topic of topics) {
    const secs = Array.isArray(topic.sections)
      ? topic.sections.filter((s) => s && (s._id || s.id) && s.sectionName)
      : [];
    if (secs.length > 0) {
      for (const sec of secs) {
        const sId = String(sec._id || sec.id || '').trim();
        if (!sId) continue;
        const existing = sectionMap.get(sId);
        if (!existing) {
          sectionMap.set(sId, {
            id: sId,
            name: String(sec.sectionName || 'Section'),
            image: String(sec.sectionImage || sec.image || ''),
            videos: Number(sec.classCount ?? topic.totalClasses ?? 0),
            pdfs: Number(topic.pdfCount ?? 0)
          });
        } else {
          existing.videos += Number(topic.totalClasses ?? 0);
          existing.pdfs += Number(topic.pdfCount ?? 0);
        }
      }
    } else {
      directTopics.push(topic);
    }
  }

  for (const sec of sectionMap.values()) {
    items.push({
      id: `section:${sec.id}`,
      course_id: courseId,
      parent_id: parentId,
      Title: sec.name,
      title: sec.name,
      material_type: 'FOLDER',
      type: 'FOLDER',
      thumbnail: /^https?:\/\//i.test(sec.image) ? sec.image : '',
      videos_count: sec.videos,
      files_count: sec.pdfs
    });
  }
  for (const topic of directTopics) {
    const tId = String(topic.topicId || topic._id || topic.id || '').trim();
    if (!tId) continue;
    const img = String(topic.topicImage || topic.image || '').trim();
    items.push({
      id: `topic:${tId}`,
      course_id: courseId,
      parent_id: parentId,
      Title: String(topic.topicName || topic.title || 'Subject'),
      title: String(topic.topicName || topic.title || 'Subject'),
      material_type: 'FOLDER',
      type: 'FOLDER',
      thumbnail: /^https?:\/\//i.test(img) ? img : '',
      videos_count: topic.totalClasses ?? 0,
      files_count: topic.pdfCount ?? 0
    });
  }

  if (pdfsRes?.ok && items.length === 0) {
    const pdfsJson = (await pdfsRes.json().catch(() => null)) as {
      data?: { topics?: Array<{ pdfs?: Array<Record<string, unknown>> }> };
    } | null;
    for (const topicGrp of pdfsJson?.data?.topics || []) {
      for (const pdf of topicGrp.pdfs || []) {
        const pdfId = String(pdf.id || pdf.pdfId || pdf._id || '').trim();
        if (!pdfId) continue;
        const pdfTitle = String(pdf.title || pdf.fileName || pdf.name || 'PDF Document').trim();
        items.push({
          id: pdfId,
          course_id: String(pdf.course || courseId),
          parent_id: parentId,
          Title: pdfTitle,
          title: pdfTitle,
          material_type: 'PDF',
          type: 'PDF',
          pdf_link: `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(courseId)}/pdfs/${encodeURIComponent(pdfId)}/access`,
          event_date: String(pdf.createdAt || pdf.updatedAt || ''),
          teacherName: String(pdf.teacherName || '')
        });
      }
    }
  }
  return items;
}

export async function fetchFolderContents(courseId: string | number, parentId = '-1'): Promise<ContentItem[]> {
  const session = loadStoredSession();
  if (!session?.token) {
    throw new VidyagramApiError('Please sign in first.', { status: 401, sessionExpired: true });
  }
  const cId = String(courseId || '').trim();
  const pId = String(parentId || '-1').trim();
  if (!cId) throw new VidyagramApiError('course_id is required', { status: 400 });

  if (pId.startsWith('section:') || pId.startsWith('topic:')) {
    return fetchTopicAndSectionContents(cId, pId, session.userId);
  }

  let pathArray: string[] = [];
  if (pId && pId !== '-1') {
    try {
      const p = JSON.parse(pId);
      pathArray = Array.isArray(p) ? p.map(String) : [pId];
    } catch {
      pathArray = [pId];
    }
  }

  const query = new URLSearchParams({ userId: session.userId });
  if (pathArray.length > 0) query.set('path', JSON.stringify(pathArray));

  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(cId)}/folder?${query.toString()}`,
    (headers) => ({ headers }),
    { timeoutMs: 15000, maxRetries: 2, requireAuth: true }
  );

  const json = (await res.json().catch(() => null)) as {
    state?: number;
    msg?: string;
    message?: string;
    data?: {
      path?: string[];
      folders?: Array<{ name?: string; videos?: number; pdfs?: number; position?: number; image?: string }>;
      classes?: VidyagramClassObj[];
      pdfs?: Array<{
        id?: string;
        _id?: string;
        pdfId?: string;
        course?: string;
        title?: string;
        fileName?: string;
        name?: string;
        teacherName?: string;
        createdAt?: string;
        updatedAt?: string;
        asset?: { sizeBytes?: number };
      }>;
    };
  } | null;

  if (isUpstreamUnauthorized(res.status, json)) {
    throw new VidyagramApiError('Your Vidyagram session expired. Please sign in again.', {
      status: 401,
      sessionExpired: true
    });
  }

  const stateNum = Number(json?.state ?? res.status);
  if (!json || !res.ok || (json.state && stateNum !== 200)) {
    if (pId === '-1' && (stateNum === 404 || stateNum === 400 || stateNum === 403)) {
      const fallback = await fetchTopicAndSectionContents(cId, '-1', session.userId);
      if (fallback.length > 0) return fallback;
    }
    if (stateNum === 404 || stateNum === 403) return [];
    throw new VidyagramApiError(json?.msg || json?.message || `Failed to load course contents (${stateNum}).`, {
      status: stateNum
    });
  }

  const folderData = json.data || {};
  const currentPath = Array.isArray(folderData.path) ? folderData.path : pathArray;
  const items: ContentItem[] = [];

  for (const folder of [...(folderData.folders || [])].sort((a, b) => (a.position ?? 9999) - (b.position ?? 9999))) {
    if (!folder.name) continue;
    const img = String(folder.image || '').trim();
    items.push({
      id: JSON.stringify([...currentPath, folder.name]),
      course_id: cId,
      parent_id: pId,
      Title: folder.name,
      title: folder.name,
      material_type: 'FOLDER',
      type: 'FOLDER',
      thumbnail: /^https?:\/\//i.test(img) ? img : '',
      videos_count: folder.videos ?? 0,
      files_count: folder.pdfs ?? 0
    });
  }
  for (const cls of folderData.classes || []) {
    const normalized = normalizeVidyagramClass(cls, cId, pId);
    if (normalized) items.push(normalized);
  }
  for (const pdf of folderData.pdfs || []) {
    const pdfId = String(pdf.id || pdf.pdfId || pdf._id || '').trim();
    if (!pdfId) continue;
    const pdfCourseId = String(pdf.course || cId).trim();
    const pdfTitle = String(pdf.title || pdf.fileName || pdf.name || 'PDF Document').trim();
    items.push({
      id: pdfId,
      course_id: pdfCourseId,
      parent_id: pId,
      Title: pdfTitle,
      title: pdfTitle,
      material_type: 'PDF',
      type: 'PDF',
      pdf_link: `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(pdfCourseId)}/pdfs/${encodeURIComponent(pdfId)}/access`,
      event_date: pdf.createdAt || pdf.updatedAt || '',
      teacherName: pdf.teacherName || '',
      sizeBytes: pdf.asset?.sizeBytes || 0
    });
  }

  if (pId === '-1' && items.length === 0) {
    const fallback = await fetchTopicAndSectionContents(cId, '-1', session.userId);
    if (fallback.length > 0) return fallback;
  }

  return items;
}

export async function fetchCourseExtras(courseId: string | number): Promise<CourseExtrasResponse> {
  const session = loadStoredSession();
  if (!session?.token) {
    throw new VidyagramApiError('Please sign in first.', { status: 401, sessionExpired: true });
  }
  const cId = String(courseId || '').trim();
  const [todayRes, prevRes, testsRes] = await Promise.all([
    fetchAuth(
      `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(cId)}/class-tabs`,
      (headers) => ({
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tab: 'today', limit: 50 })
      }),
      { timeoutMs: 10000, maxRetries: 1 }
    ).catch(() => null),
    fetchAuth(
      `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(cId)}/class-tabs`,
      (headers) => ({
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tab: 'previous', limit: 50 })
      }),
      { timeoutMs: 10000, maxRetries: 1 }
    ).catch(() => null),
    fetchAuth(
      `${VIDYAGRAM_API_BASE}/courses/${encodeURIComponent(cId)}/tests?userId=${encodeURIComponent(session.userId)}`,
      (headers) => ({ headers }),
      { timeoutMs: 10000, maxRetries: 1 }
    ).catch(() => null)
  ]);

  if (todayRes?.status === 401 || prevRes?.status === 401 || testsRes?.status === 401) {
    throw new VidyagramApiError('Your Vidyagram session expired. Please sign in again.', {
      status: 401,
      sessionExpired: true
    });
  }

  const live: ContentItem[] = [];
  const recent: ContentItem[] = [];
  const seenVideoIds = new Set<string>();
  const collectClasses = (classes: VidyagramClassObj[], preferLive: boolean) => {
    for (const cls of classes) {
      const normalized = normalizeVidyagramClass(cls, cId, '-1');
      if (!normalized || seenVideoIds.has(normalized.id)) continue;
      seenVideoIds.add(normalized.id);
      if (preferLive || normalized.live_status === 1 || normalized.live_status === 2) live.push(normalized);
      else recent.push(normalized);
    }
  };

  if (todayRes?.ok) {
    const tj = (await todayRes.json().catch(() => null)) as {
      data?: { classes?: VidyagramClassObj[] };
      classes?: VidyagramClassObj[];
    } | null;
    collectClasses(tj?.data?.classes || tj?.classes || [], true);
  }
  if (prevRes?.ok) {
    const pj = (await prevRes.json().catch(() => null)) as {
      data?: { classes?: VidyagramClassObj[] };
      classes?: VidyagramClassObj[];
    } | null;
    collectClasses(pj?.data?.classes || pj?.classes || [], false);
  }

  const tests: CourseTestItem[] = [];
  if (testsRes?.ok) {
    const testsJson = (await testsRes.json().catch(() => null)) as {
      data?:
        | Array<Record<string, unknown>>
        | {
            series?: Array<Record<string, unknown>>;
            tests?: Array<Record<string, unknown>>;
            freeTests?: Array<Record<string, unknown>>;
            all?: Array<Record<string, unknown>>;
          };
      series?: Array<Record<string, unknown>>;
      tests?: Array<Record<string, unknown>>;
    } | null;
    const d = testsJson?.data;
    const rawTests = Array.isArray(d)
      ? d
      : [
          ...(Array.isArray(d?.series) ? d.series : []),
          ...(Array.isArray(d?.tests) ? d.tests : []),
          ...(Array.isArray(d?.freeTests) ? d.freeTests : []),
          ...(Array.isArray(d?.all) ? d.all : []),
          ...(Array.isArray(testsJson?.series) ? testsJson.series : []),
          ...(Array.isArray(testsJson?.tests) ? testsJson.tests : [])
        ];
    const seenTestIds = new Set<string>();
    for (const t of rawTests) {
      if (!t || typeof t !== 'object') continue;
      const inner = (t.series && typeof t.series === 'object' ? t.series : t) as Record<string, unknown>;
      const tid = String(inner.seriesId || inner.series_id || inner._id || inner.id || t.seriesId || t.id || t._id || '').trim();
      if (!tid || seenTestIds.has(tid)) continue;
      seenTestIds.add(tid);
      tests.push({
        id: tid,
        seriesId: tid,
        title: String(inner.series_name || inner.title || inner.name || t.title || 'Practice Test').trim(),
        questions: Number(inner.totalQuestion ?? inner.totalquestion ?? inner.totalQuestions ?? inner.questions ?? inner.questionCount ?? 0) || 0,
        marks: Number(inner.marks ?? inner.totalMarks ?? inner.positive_marks ?? 0) || 0,
        negativeMarks: Number(inner.negativeMarks ?? inner.negative_marks ?? 0) || 0,
        durationMins: Number(inner.series_time ?? inner.duration ?? inner.durationMins ?? inner.time ?? 0) || 0,
        isFree: Boolean(inner.isFree ?? inner.is_free ?? t.isFree ?? true),
        isAttempted: Boolean(inner.is_attempted ?? inner.isAttempted ?? (inner.attempted_count && Number(inner.attempted_count) > 0)),
        attemptedCount: Number(inner.attempted_count ?? inner.attemptedCount ?? 0) || 0,
        maxAttemptLimit: Number(inner.max_attempted_limit ?? inner.maxAttemptLimit ?? 0) || 0,
        isPause: Boolean(inner.is_pause ?? inner.isPause ?? false),
        bestScore: typeof inner.bestScore === 'number' ? inner.bestScore : null,
        score: typeof inner.score === 'number' ? inner.score : null,
        customTag: inner.customTag ? String(inner.customTag) : undefined,
        testType: String(inner.main_tab || inner.test_type || 'test-series'),
        liveFrom: inner.live_from_date ? String(inner.live_from_date) : undefined,
        liveTo: inner.live_to_date ? String(inner.live_to_date) : undefined,
        classTitle: t.classTitle ? String(t.classTitle) : undefined,
        classId: t.classId ? String(t.classId) : undefined,
        languages: Array.isArray(inner.languages)
          ? inner.languages.map(String)
          : inner.is_bi_langual
          ? ['en', 'hi']
          : ['en']
      });
    }
  }

  return { live, recent: recent.slice(0, 30), tests };
}

function detectStreamTypeByUrl(streamUrl: string): 'hls' | 'mp4' {
  if (/\.m3u8(\?|#|$)/i.test(streamUrl)) return 'hls';
  if (/\.(mp4|webm|mkv|mov|mp3|m4a|aac|ogg|wav|opus|flac)(\?|#|$)/i.test(streamUrl)) return 'mp4';
  return 'hls';
}

export async function fetchVideoDetails(
  courseId: string | number,
  videoId: string,
  opts: { force?: boolean } = {}
): Promise<VideoDetails> {
  const cId = String(courseId || '').trim();
  const vId = String(videoId || '').trim();
  if (!cId || !vId) {
    throw new VidyagramApiError('course_id and video_id are required', { status: 400 });
  }

  const meta = getClassMeta(cId, vId);
  const resolvedTitle = meta?.title || 'Lecture Video';
  const resolvedPdfUrl = meta?.pdfUrl || '';

  if (meta?.ytUrl) {
    const ytId = extractYoutubeId(meta.ytUrl);
    if (ytId) {
      return {
        success: true,
        video_id: vId,
        course_id: cId,
        title: resolvedTitle,
        stream_type: 'youtube',
        decoded_video_link: ytId,
        decoded_pdf_link: resolvedPdfUrl || null
      };
    }
  }

  const cacheKey = `${cId}_${vId}`;
  const cached = !opts.force ? playbackCache.get(cacheKey) : undefined;
  if (cached && cached.expiresAtMs - 60_000 > Date.now()) {
    return {
      success: true,
      video_id: vId,
      course_id: cId,
      title: resolvedTitle !== 'Lecture Video' ? resolvedTitle : cached.title,
      stream_type: cached.streamType,
      decoded_video_link: cached.streamUrl,
      file_link: cached.streamUrl,
      qualities: [{ quality: 'Auto', url: cached.streamUrl }],
      decoded_pdf_link: resolvedPdfUrl || null
    };
  }

  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/classes/${encodeURIComponent(vId)}/playback`,
    (headers) => ({ headers }),
    { timeoutMs: 15000, maxRetries: 2, requireAuth: true }
  );

  const json = (await res.json().catch(() => null)) as {
    state?: number;
    msg?: string;
    message?: string;
    url?: string;
    data?: { url?: string; expiresAt?: string; title?: string };
  } | null;

  if (isUpstreamUnauthorized(res.status, json)) {
    throw new VidyagramApiError('Your Vidyagram session expired. Please sign in again.', {
      status: 401,
      sessionExpired: true
    });
  }

  let streamUrl = String(json?.data?.url || json?.url || '').trim();
  if ((!res.ok || !streamUrl) && meta?.directUrl) {
    streamUrl = meta.directUrl;
  }
  if (!streamUrl) {
    throw new VidyagramApiError(json?.msg || json?.message || 'Playback URL is unavailable for this lecture.', {
      status: res.status || 404
    });
  }

  const ytId = /youtube\.com|youtu\.be/i.test(streamUrl) ? extractYoutubeId(streamUrl) : '';
  const title = resolvedTitle !== 'Lecture Video' ? resolvedTitle : json?.data?.title || resolvedTitle;
  if (ytId) {
    return {
      success: true,
      video_id: vId,
      course_id: cId,
      title,
      stream_type: 'youtube',
      decoded_video_link: ytId,
      decoded_pdf_link: resolvedPdfUrl || null
    };
  }

  const streamType = detectStreamTypeByUrl(streamUrl);
  let expiresAtMs = Date.now() + 10 * 60 * 1000;
  if (json?.data?.expiresAt) {
    const parsedExp = Date.parse(json.data.expiresAt);
    if (!Number.isNaN(parsedExp)) expiresAtMs = parsedExp;
  }
  playbackCache.set(cacheKey, { streamUrl, streamType, title, expiresAtMs });

  return {
    success: true,
    video_id: vId,
    course_id: cId,
    title,
    stream_type: streamType,
    decoded_video_link: streamUrl,
    file_link: streamUrl,
    qualities: [{ quality: 'Auto', url: streamUrl }],
    decoded_pdf_link: resolvedPdfUrl || null
  };
}

export async function resolvePdfDownloadUrl(rawUrl: string): Promise<{ url: string; fileName: string }> {
  const clean = String(rawUrl || '').trim();
  if (!clean) throw new VidyagramApiError('Missing PDF URL.', { status: 400 });
  let fileName = 'vidyagram_notes.pdf';

  if (clean.startsWith(VIDYAGRAM_API_BASE) && clean.endsWith('/access')) {
    const res = await fetchAuth(clean, (headers) => ({ headers }), {
      timeoutMs: 15000,
      maxRetries: 2,
      requireAuth: true
    });
    const json = (await res.json().catch(() => null)) as {
      state?: number;
      msg?: string;
      message?: string;
      data?: { url?: string; fileName?: string };
    } | null;
    if (isUpstreamUnauthorized(res.status, json)) {
      throw new VidyagramApiError('Your Vidyagram session expired. Please sign in again.', {
        status: 401,
        sessionExpired: true
      });
    }
    const resolved = String(json?.data?.url || '').trim();
    if (!res.ok || !resolved) {
      throw new VidyagramApiError(json?.msg || json?.message || 'PDF not available.', { status: res.status || 404 });
    }
    if (json?.data?.fileName) fileName = json.data.fileName;
    return { url: resolved, fileName };
  }

  return { url: clean, fileName };
}

// ==================== TEST SERIES DIRECT API ====================

function normalizeSeriesItem(raw: Record<string, unknown>, fallbackType = 'test-series'): CourseTestItem | null {
  const s = (raw.series && typeof raw.series === 'object' ? raw.series : raw) as Record<string, unknown>;
  const id = String(s._id || s.id || s.seriesId || s.series_id || '').trim();
  if (!id) return null;
  const mainCat =
    s.mainCategory && typeof s.mainCategory === 'object'
      ? String((s.mainCategory as Record<string, unknown>).mainCategoryName || (s.mainCategory as Record<string, unknown>).name || '')
      : '';
  const catName =
    s.category && typeof s.category === 'object'
      ? String((s.category as Record<string, unknown>).categoryName || (s.category as Record<string, unknown>).name || '')
      : '';
  return {
    id,
    seriesId: id,
    title: String(s.series_name || s.title || s.name || 'Practice Test').trim(),
    questions: Number(s.totalQuestion ?? s.totalquestion ?? s.totalQuestions ?? s.questions ?? s.questionCount ?? 0) || 0,
    marks: Number(s.marks ?? s.totalMarks ?? 0) || 0,
    negativeMarks: Number(s.negativeMarks ?? s.negative_marks ?? 0) || 0,
    durationMins: Number(s.series_time ?? s.duration ?? s.durationMins ?? s.minutes ?? 0) || 0,
    isFree: Boolean(s.isFree ?? s.is_free ?? true),
    isBought: Boolean(s.is_buy === 1 || s.is_buy === true || s.isBought),
    isAttempted: Boolean(
      s.is_attempted === 1 ||
        s.is_attempted === true ||
        s.status === 'done' ||
        s.paperStatus === 'done' ||
        (s.attempted_count && Number(s.attempted_count) > 0)
    ),
    attemptedCount: Number(s.attempted_count ?? s.attemptedCount ?? 0) || 0,
    maxAttemptLimit: Number(s.max_attempted_limit ?? s.maxAttemptLimit ?? 0) || 0,
    isPause: Boolean(s.is_pause === 1 || s.is_pause === true || s.status === 'paused'),
    isRegistered: Boolean(s.isRegistered ?? s.is_registered ?? false),
    bestScore: typeof s.bestScore === 'number' ? s.bestScore : null,
    score: typeof s.score === 'number' ? s.score : null,
    answered: typeof s.answered === 'number' ? s.answered : null,
    customTag: s.customTag ? String(s.customTag) : s.tag ? String(s.tag) : undefined,
    year: s.year ? Number(s.year) : undefined,
    shift: s.shift ? Number(s.shift) : undefined,
    date: s.date ? String(s.date) : s.live_from_date ? String(s.live_from_date) : undefined,
    liveFrom: s.live_from_date ? String(s.live_from_date) : undefined,
    liveTo: s.live_to_date ? String(s.live_to_date) : undefined,
    examName: s.examName ? String(s.examName) : catName || mainCat || undefined,
    mainCategoryName: mainCat || undefined,
    testType: String(s.main_tab || s.test_type || fallbackType),
    isBilingual: Boolean(
      s.is_bi_langual ||
        (Array.isArray(s.languages) && s.languages.includes('hi')) ||
        (Array.isArray(s.paperLanguages) && s.paperLanguages.includes('hi'))
    ),
    languages: Array.isArray(s.languages)
      ? s.languages.map(String)
      : Array.isArray(s.paperLanguages)
      ? s.paperLanguages.map(String)
      : s.is_bi_langual
      ? ['en', 'hi']
      : ['en']
  };
}

function getEffectiveNegativeMark(positiveMarks: number, rawNeg: number | string | undefined): number {
  const neg = Number(rawNeg ?? 0);
  if (!Number.isFinite(neg) || neg <= 0) return 0;
  if (neg > 1 && positiveMarks > 0) {
    return Number(((positiveMarks * neg) / 100).toFixed(4));
  }
  return neg;
}

function flattenQuestionSections(rawSections: unknown) {
  if (!Array.isArray(rawSections)) return [];
  return rawSections
    .filter((sec): sec is Record<string, unknown> => Boolean(sec && typeof sec === 'object'))
    .map((sec, sIdx) => {
      const secId = String(sec.section_id || sec.sec_id || sec._id || sec.id || `sec_${sIdx}`);
      const secName = String(sec.section_name || sec.name || `Section ${sIdx + 1}`);
      const allQ = sec.all_questions;
      let qList: Array<Record<string, unknown>> = [];
      if (Array.isArray(allQ)) {
        qList = allQ.filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'));
      } else if (allQ && typeof allQ === 'object') {
        const mapObj = allQ as Record<string, unknown>;
        const direct = mapObj[secId];
        if (Array.isArray(direct)) {
          qList = direct.filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'));
        } else {
          for (const val of Object.values(mapObj)) {
            if (Array.isArray(val)) {
              qList.push(...val.filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object')));
            }
          }
        }
      }
      return {
        sectionId: secId,
        sectionName: secName,
        sectionTimeMins: Number(sec.section_time || 0) || 0,
        seriesTimeMins: Number(sec.series_time || 0) || 0,
        seriesName: String(sec.series_name || ''),
        isBilingual: Boolean(sec.is_bi_langual),
        questions: qList
      };
    });
}

function normalizeQuestionItem(q: Record<string, unknown>, sectionId: string, includeSolution = false) {
  const qid = String(q.qid || q._id || q.id || '').trim();
  const posMarks = Number(q.marks ?? q.positive_marks ?? 1) || 1;
  const negMarks = getEffectiveNegativeMark(posMarks, q.negative_marks as number | string | undefined);
  const optionsEn: string[] = [];
  const optionsHi: string[] = [];
  for (let i = 1; i <= 6; i++) {
    const en = q[`option_en_${i}`] ?? q[`q${i}_en`];
    const hi = q[`option_hi_${i}`] ?? q[`q${i}_hi`];
    if (en !== undefined && en !== null && String(en).trim() !== '') {
      optionsEn.push(String(en));
      optionsHi.push(hi !== undefined && hi !== null && String(hi).trim() !== '' ? String(hi) : String(en));
    } else if (hi !== undefined && hi !== null && String(hi).trim() !== '') {
      optionsEn.push(String(hi));
      optionsHi.push(String(hi));
    }
  }
  const base = {
    qid,
    secId: String(q.sec_id || sectionId),
    topicId: String(q.topic_id || ''),
    quesType: String(q.quesType || q.answerType || q.answer_type || 'single_choice'),
    marks: posMarks,
    negativeMarks: negMarks,
    rawNegativeMarks: Number(q.negative_marks ?? 0) || 0,
    questionEn: String(q.question_en || q.question || ''),
    questionHi: String(q.question_hi || q.question_en || q.question || ''),
    optionsEn,
    optionsHi,
    passageEn: q.comprehension_en ? String(q.comprehension_en) : undefined,
    passageHi: q.comprehension_hi ? String(q.comprehension_hi) : undefined
  };
  if (includeSolution) {
    return {
      ...base,
      answerEn: String(q.answer_en ?? q.answer ?? '').trim(),
      answerHi: String(q.answer_hi ?? q.answer_en ?? q.answer ?? '').trim(),
      solutionEn: String(q.solution_en || q.solution || ''),
      solutionHi: String(q.solution_hi || q.solution_en || q.solution || '')
    };
  }
  return base;
}

export async function fetchTestCategories(): Promise<TestCategory[]> {
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/packages/user/test-series/main-categories`,
    (headers) => ({ headers }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as { data?: Array<Record<string, unknown>> } | null;
  const list = Array.isArray(json?.data) ? json.data : [];
  return list
    .map((c) => {
      const logo = String(c.logo || '').trim();
      return {
        id: String(c.main_cat_id || c._id || c.id || ''),
        name: String(c.main_category || c.name || 'Category'),
        logo: /^https?:\/\//i.test(logo) ? logo : '',
        packageCount: Number(c.packageCount || 0) || 0
      };
    })
    .filter((c) => c.id);
}

export async function fetchTestPackages(mainCatId = ''): Promise<TestSeriesPackage[]> {
  const session = loadStoredSession();
  const params = new URLSearchParams();
  if (session?.userId) params.set('user_id', session.userId);
  if (mainCatId) params.set('main_cat_id', mainCatId);

  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/packages/user/test-series?${params.toString()}`,
    (headers) => ({ headers }),
    { timeoutMs: 15000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    data?: Array<Record<string, unknown>>;
    msg?: string;
    message?: string;
  } | null;
  if (!res.ok) {
    throw new VidyagramApiError(json?.msg || json?.message || `Could not load test series packages (${res.status}).`, {
      status: res.status
    });
  }
  const rawList = Array.isArray(json?.data) ? json.data : [];
  return rawList
    .map((p) => {
      const img = String(p.packageImage || p.image || '').trim();
      return {
        id: String(p.id || p._id || ''),
        name: String(p.packageName || p.name || 'Test Series'),
        image: /^https?:\/\//i.test(img) ? img : '',
        description: p.description ? String(p.description) : '',
        price: p.price !== null && p.price !== undefined ? Number(p.price) : null,
        isFree: Boolean(p.isFree),
        isBought: Boolean(p.is_buy === 1 || p.is_buy === true),
        isCombo: Boolean(p.isCombo),
        comboPackages: Array.isArray(p.comboPackages) ? (p.comboPackages as Array<Record<string, unknown>>) : [],
        customTag: p.customTag ? String(p.customTag) : undefined,
        mainCategoryId: p.mainCategoryId ? String(p.mainCategoryId) : '',
        testCount: Number(p.testCount || 0) || 0,
        freeCount: Number(p.freeCount || 0) || 0,
        attemptPercentage: Number(p.attemptPercentage || 0) || 0,
        tabs: Array.isArray(p.tabs) ? (p.tabs as Array<{ tag?: string; count?: number } | string>) : [],
        languages: Array.isArray(p.languages) ? p.languages.map(String) : ['en']
      };
    })
    .filter((p) => p.id);
}

export async function fetchPackageTabs(packageId: string): Promise<PackageTabsResponse> {
  const q = new URLSearchParams({ withPackage: '1' });
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/packages/package-tabs/${encodeURIComponent(packageId)}?${q.toString()}`,
    (headers) => ({ headers }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    data?: string[];
    types?: Array<{ value: string; label: string }>;
    sections?: Array<{ stage: string; kind: string; count: number }>;
    package?: Record<string, unknown>;
  } | null;
  return {
    tabs: Array.isArray(json?.data) ? json.data : [],
    types: Array.isArray(json?.types) ? json.types : [],
    sections: Array.isArray(json?.sections) ? json.sections : [],
    package: json?.package || null
  };
}

export async function fetchPackageSeries(
  packageId: string,
  body: {
    start?: number;
    limit?: number;
    customTag?: string;
    type?: string;
    stage?: string;
    kind?: string;
    q?: string;
    status?: string;
    testType?: string;
  }
): Promise<{ tests: CourseTestItem[]; total: number; hasMore: boolean }> {
  const session = loadStoredSession();
  const testSlug = String(body.testType || 'test-series').trim() || 'test-series';
  const payload: Record<string, unknown> = {
    packageId,
    start: Number(body.start || 0) || 0,
    limit: Math.min(Math.max(Number(body.limit || 25) || 25, 1), 100),
    customTag: String(body.customTag || 'all').trim() || 'all',
    userId: session?.userId || '',
    status: String(body.status || 'all').trim() || 'all',
    q: String(body.q || '').trim(),
    withCounts: true
  };
  if (body.type !== undefined && body.type !== '' && body.type !== 'all') payload.type = String(body.type);
  if (body.stage) payload.stage = String(body.stage);
  if (body.kind) payload.kind = String(body.kind);

  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/series/package/${encodeURIComponent(testSlug)}`,
    (headers) => ({
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    { timeoutMs: 15000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    data?: { series?: Array<Record<string, unknown>>; total?: number; hasMore?: boolean };
  } | null;
  const rawSeries = Array.isArray(json?.data?.series) ? json.data.series : [];
  const tests = rawSeries
    .map((item) => normalizeSeriesItem(item, testSlug))
    .filter((x): x is CourseTestItem => x !== null);
  return {
    tests,
    total: Number(json?.data?.total ?? tests.length) || 0,
    hasMore: Boolean(json?.data?.hasMore)
  };
}

export async function fetchLiveTests(): Promise<{
  live: CourseTestItem[];
  upcoming: CourseTestItem[];
  previous: CourseTestItem[];
}> {
  const session = loadStoredSession();
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/series/live-test`,
    (headers) => ({
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: session?.userId || '', customer_id: VIDYAGRAM_CUSTOMER_ID })
    }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    data?: {
      live?: Array<Record<string, unknown>>;
      upcoming?: Array<Record<string, unknown>>;
      previous?: Array<Record<string, unknown>>;
    };
  } | null;
  return {
    live: (Array.isArray(json?.data?.live) ? json.data.live : [])
      .map((t) => normalizeSeriesItem(t, 'live-test'))
      .filter((x): x is CourseTestItem => x !== null),
    upcoming: (Array.isArray(json?.data?.upcoming) ? json.data.upcoming : [])
      .map((t) => normalizeSeriesItem(t, 'live-test'))
      .filter((x): x is CourseTestItem => x !== null),
    previous: (Array.isArray(json?.data?.previous) ? json.data.previous : [])
      .map((t) => normalizeSeriesItem(t, 'live-test'))
      .filter((x): x is CourseTestItem => x !== null)
  };
}

export async function toggleLiveTestRegistration(seriesId: string, register: boolean): Promise<boolean> {
  const session = loadStoredSession();
  if (!session?.token) throw new VidyagramApiError('Please sign in first.', { status: 401, sessionExpired: true });
  const path = register ? 'register' : 'unregister';
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/series/live-test/${path}`,
    (headers) => ({
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: session.userId, seriesId })
    }),
    { timeoutMs: 10000, maxRetries: 1, requireAuth: true }
  );
  return res.ok;
}

export async function fetchDailyQuizzes(date: string): Promise<CourseTestItem[]> {
  const session = loadStoredSession();
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/series/daily-quiz`,
    (headers) => ({
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, userId: session?.userId || '' })
    }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as { data?: Array<Record<string, unknown>> } | null;
  const rawList = Array.isArray(json?.data) ? json.data : [];
  return rawList
    .map((q) => normalizeSeriesItem(q, 'daily-quiz'))
    .filter((x): x is CourseTestItem => x !== null);
}

export async function fetchPyqBoards(): Promise<Record<string, unknown>> {
  const res = await fetchAuth(`${VIDYAGRAM_API_BASE}/pyq`, (headers) => ({ headers }), {
    timeoutMs: 12000,
    maxRetries: 2
  });
  const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown> } | null;
  return json?.data || { boards: [] };
}

export async function fetchPyqPapers(params: {
  examId: string;
  start?: number;
  limit?: number;
  q?: string;
}): Promise<{ tests: CourseTestItem[]; total: number; hasMore: boolean }> {
  const qs = new URLSearchParams({
    examId: params.examId,
    start: String(params.start ?? 0),
    limit: String(params.limit ?? 25)
  });
  if (params.q?.trim()) qs.set('q', params.q.trim());
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/pyq/papers?${qs.toString()}`,
    (headers) => ({ headers }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    data?: { total?: number; hasMore?: boolean; papers?: Array<Record<string, unknown>> };
  } | null;
  const raw = Array.isArray(json?.data?.papers) ? json.data.papers : [];
  const tests = raw
    .map((p) => normalizeSeriesItem(p, 'previous-year-paper'))
    .filter((x): x is CourseTestItem => x !== null);
  return {
    tests,
    total: Number(json?.data?.total ?? tests.length) || 0,
    hasMore: Boolean(json?.data?.hasMore)
  };
}

export async function fetchChapterMeta(mainCategoryId = ''): Promise<Record<string, unknown>> {
  const qs = new URLSearchParams();
  if (mainCategoryId) qs.set('mainCategoryId', mainCategoryId);
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/chapter-tests?${qs.toString()}`,
    (headers) => ({ headers }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown> } | null;
  return json?.data || { boards: [], subjects: [], chapters: [] };
}

export async function fetchChapterList(params: {
  mainCategoryId?: string;
  subjectId?: string;
  q?: string;
  start?: number;
  limit?: number;
}): Promise<{ tests: CourseTestItem[]; total: number; hasMore: boolean }> {
  const qs = new URLSearchParams({
    start: String(params.start ?? 0),
    limit: String(params.limit ?? 25)
  });
  if (params.mainCategoryId) qs.set('mainCategoryId', params.mainCategoryId);
  if (params.subjectId) qs.set('subjectId', params.subjectId);
  if (params.q?.trim()) qs.set('q', params.q.trim());
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/chapter-tests/list?${qs.toString()}`,
    (headers) => ({ headers }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    data?: { total?: number; hasMore?: boolean; tests?: Array<Record<string, unknown>> };
  } | null;
  const raw = Array.isArray(json?.data?.tests) ? json.data.tests : [];
  const tests = raw
    .map((t) => normalizeSeriesItem(t, 'chapter-test'))
    .filter((x): x is CourseTestItem => x !== null);
  return {
    tests,
    total: Number(json?.data?.total ?? tests.length) || 0,
    hasMore: Boolean(json?.data?.hasMore)
  };
}

export async function fetchSectionalMeta(mainCategoryId = ''): Promise<Record<string, unknown>> {
  const qs = new URLSearchParams();
  if (mainCategoryId) qs.set('mainCategoryId', mainCategoryId);
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/sectional-tests?${qs.toString()}`,
    (headers) => ({ headers }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown> } | null;
  return json?.data || { boards: [], sections: [], exams: [] };
}

export async function fetchSectionalTests(params: {
  mainCategoryId: string;
  sectionId: string;
  start?: number;
  limit?: number;
}): Promise<{ tests: CourseTestItem[]; total: number; hasMore: boolean }> {
  const qs = new URLSearchParams({
    mainCategoryId: params.mainCategoryId,
    sectionId: params.sectionId,
    start: String(params.start ?? 0),
    limit: String(params.limit ?? 25)
  });
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/sectional-tests/tests?${qs.toString()}`,
    (headers) => ({ headers }),
    { timeoutMs: 12000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    data?: { total?: number; hasMore?: boolean; tests?: Array<Record<string, unknown>> };
  } | null;
  const raw = Array.isArray(json?.data?.tests) ? json.data.tests : [];
  const tests = raw
    .map((t) => normalizeSeriesItem(t, 'sectional-test'))
    .filter((x): x is CourseTestItem => x !== null);
  return {
    tests,
    total: Number(json?.data?.total ?? tests.length) || 0,
    hasMore: Boolean(json?.data?.hasMore)
  };
}

export async function fetchAttemptedTests(): Promise<CourseTestItem[]> {
  const session = loadStoredSession();
  if (!session?.token) return [];
  const [myRes, attRes] = await Promise.all([
    fetchAuth(
      `${VIDYAGRAM_API_BASE}/user-test/my-practice?filter=all&start=0&limit=50`,
      (headers) => ({ headers }),
      { timeoutMs: 12000, maxRetries: 1 }
    ).catch(() => null),
    fetchAuth(
      `${VIDYAGRAM_API_BASE}/user-test/attempted-by-types`,
      (headers) => ({
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          test_types: ['test-series', 'live-test', 'daily-quiz', 'previous-year-paper', 'chapter-test', 'sectional-test'],
          start: 0,
          limit: 50,
          userId: session.userId
        })
      }),
      { timeoutMs: 12000, maxRetries: 1 }
    ).catch(() => null)
  ]);

  const out: CourseTestItem[] = [];
  const seen = new Set<string>();
  const collect = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const norm = normalizeSeriesItem(item as Record<string, unknown>, 'test-series');
      if (!norm || seen.has(norm.id)) continue;
      seen.add(norm.id);
      out.push({ ...norm, isAttempted: true });
    }
  };

  if (myRes?.ok) {
    const mj = (await myRes.json().catch(() => null)) as { data?: unknown } | null;
    const d = mj?.data as { tests?: unknown; items?: unknown; series?: unknown } | unknown[] | undefined;
    if (Array.isArray(d)) collect(d);
    else collect(d?.tests || d?.items || d?.series);
  }
  if (attRes?.ok) {
    const aj = (await attRes.json().catch(() => null)) as { data?: unknown } | null;
    const d = aj?.data as { tests?: unknown; series?: unknown; attempted?: unknown } | unknown[] | undefined;
    if (Array.isArray(d)) collect(d);
    else collect(d?.tests || d?.series || d?.attempted);
  }
  return out;
}

export async function fetchTestInstructions(seriesId: string): Promise<{
  instructions: Record<string, unknown> | null;
  details: Record<string, unknown> | null;
}> {
  const [insRes, detRes] = await Promise.all([
    fetchAuth(
      `${VIDYAGRAM_API_BASE}/instructions/series/${encodeURIComponent(seriesId)}`,
      (headers) => ({ headers }),
      { timeoutMs: 12000, maxRetries: 2 }
    ).catch(() => null),
    fetchAuth(
      `${VIDYAGRAM_API_BASE}/series/user-test-details/${encodeURIComponent(seriesId)}`,
      (headers) => ({ headers }),
      { timeoutMs: 10000, maxRetries: 1 }
    ).catch(() => null)
  ]);
  const insJson = insRes?.ok ? ((await insRes.json().catch(() => null)) as { data?: Record<string, unknown> } | null) : null;
  const detJson = detRes?.ok ? ((await detRes.json().catch(() => null)) as { data?: Record<string, unknown> } | null) : null;
  return {
    instructions: insJson?.data || null,
    details: detJson?.data || null
  };
}

export async function fetchTestQuestions(seriesId: string): Promise<{
  sections: TestSection[];
  durationMins: number;
  title: string;
}> {
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/series/questions/${encodeURIComponent(seriesId)}`,
    (headers) => ({ headers }),
    { timeoutMs: 18000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    message?: string;
    msg?: string;
    data?: unknown;
  } | null;
  if (!res.ok || !json?.data) {
    throw new VidyagramApiError(json?.message || json?.msg || 'Unable to load test questions.', {
      status: res.ok ? 404 : res.status
    });
  }
  const rawSections = flattenQuestionSections(json.data);
  const sections: TestSection[] = rawSections
    .map((sec) => ({
      sectionId: sec.sectionId,
      sectionName: sec.sectionName,
      sectionTimeMins: sec.sectionTimeMins,
      seriesTimeMins: sec.seriesTimeMins,
      seriesName: sec.seriesName,
      isBilingual: sec.isBilingual,
      questions: sec.questions.map((q) => normalizeQuestionItem(q, sec.sectionId, false)).filter((q) => q.qid)
    }))
    .filter((sec) => sec.questions.length > 0);
  return {
    sections,
    title: rawSections[0]?.seriesName || '',
    durationMins:
      rawSections[0]?.seriesTimeMins ||
      sections.reduce((sum, s) => sum + (s.sectionTimeMins || 0), 0) ||
      60
  };
}

export async function fetchTestSolutions(seriesId: string): Promise<{
  sections: TestSection[];
  title: string;
}> {
  const res = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/series/solution-questions/${encodeURIComponent(seriesId)}`,
    (headers) => ({ headers }),
    { timeoutMs: 18000, maxRetries: 2 }
  );
  const json = (await res.json().catch(() => null)) as {
    message?: string;
    msg?: string;
    data?: unknown;
  } | null;
  if (!res.ok || !json?.data) {
    throw new VidyagramApiError(json?.message || json?.msg || 'Solutions are not available yet.', {
      status: res.ok ? 404 : res.status
    });
  }
  const rawSections = flattenQuestionSections(json.data);
  const sections: TestSection[] = rawSections
    .map((sec) => ({
      sectionId: sec.sectionId,
      sectionName: sec.sectionName,
      sectionTimeMins: sec.sectionTimeMins,
      seriesTimeMins: sec.seriesTimeMins,
      seriesName: sec.seriesName,
      isBilingual: sec.isBilingual,
      questions: sec.questions.map((q) => normalizeQuestionItem(q, sec.sectionId, true)).filter((q) => q.qid)
    }))
    .filter((sec) => sec.questions.length > 0);
  return {
    sections,
    title: rawSections[0]?.seriesName || ''
  };
}

export async function submitTestAttempt(
  seriesId: string,
  body: {
    answers: Record<string, string>;
    marked: Record<string, boolean>;
    visited: Record<string, boolean>;
    questionTimes: Record<string, number>;
    timeSpentSecs: number;
    totalTimeMins: number;
    testType?: string;
    packageId?: string;
    courseId?: string;
  }
): Promise<TestSubmitResult> {
  const session = loadStoredSession();
  const solRes = await fetchAuth(
    `${VIDYAGRAM_API_BASE}/series/solution-questions/${encodeURIComponent(seriesId)}`,
    (headers) => ({ headers }),
    { timeoutMs: 18000, maxRetries: 2 }
  );
  const solJson = (await solRes.json().catch(() => null)) as { data?: unknown } | null;
  const rawSections = flattenQuestionSections(solJson?.data);

  let totalQuestions = 0;
  let totalMarks = 0;
  let score = 0;
  let correct = 0;
  let incorrect = 0;
  let unattempted = 0;

  const allAnswerData: Array<Record<string, unknown>> = [];
  const allNotAnswerData: Array<Record<string, unknown>> = [];
  const allMarkedData: Array<Record<string, unknown>> = [];
  const allSections: string[] = [];
  const sectionBreakdown: TestSectionBreakdown[] = [];

  const normalizedSections: TestSection[] = rawSections.map((sec) => {
    allSections.push(sec.sectionName);
    let sCorrect = 0;
    let sIncorrect = 0;
    let sUnattempted = 0;
    let sScore = 0;
    let sMax = 0;

    const normQs = sec.questions
      .map((q) => {
        const nq = normalizeQuestionItem(q, sec.sectionId, true) as ReturnType<typeof normalizeQuestionItem> & {
          answerEn: string;
          answerHi: string;
          solutionEn: string;
          solutionHi: string;
        };
        if (!nq.qid) return null;
        totalQuestions++;
        totalMarks += nq.marks;
        sMax += nq.marks;

        const userAns = String(body.answers[nq.qid] || '').trim();
        const qTime = Number(body.questionTimes[nq.qid] || 0) || 0;
        const correctAns = String(nq.answerEn || nq.answerHi || '').trim();

        if (userAns) {
          allAnswerData.push({
            q_id: nq.qid,
            q_ans: userAns,
            q_time: qTime,
            sec_id: nq.secId,
            topic_id: nq.topicId,
            answer_type: nq.quesType
          });
          if (correctAns && userAns === correctAns) {
            correct++;
            sCorrect++;
            score += nq.marks;
            sScore += nq.marks;
          } else {
            incorrect++;
            sIncorrect++;
            score -= nq.negativeMarks;
            sScore -= nq.negativeMarks;
          }
        } else if (body.marked[nq.qid]) {
          unattempted++;
          sUnattempted++;
          allMarkedData.push({ q_id: nq.qid, q_time: qTime, sec_id: nq.secId, answer_type: nq.quesType });
        } else {
          unattempted++;
          sUnattempted++;
          allNotAnswerData.push({
            q_id: nq.qid,
            q_time: qTime,
            q_ans: 0,
            sec_id: nq.secId,
            answer_type: nq.quesType
          });
        }
        return nq;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    sectionBreakdown.push({
      sectionId: sec.sectionId,
      sectionName: sec.sectionName,
      total: normQs.length,
      correct: sCorrect,
      incorrect: sIncorrect,
      unattempted: sUnattempted,
      score: Number(sScore.toFixed(2)),
      maxMarks: Number(sMax.toFixed(2))
    });

    return {
      sectionId: sec.sectionId,
      sectionName: sec.sectionName,
      sectionTimeMins: sec.sectionTimeMins,
      seriesTimeMins: sec.seriesTimeMins,
      seriesName: sec.seriesName,
      isBilingual: sec.isBilingual,
      questions: normQs
    };
  });

  let syncedToVidyagram = false;
  let attemptNumber: number | null = null;
  if (session?.token) {
    try {
      const totalTimeSecs = Math.max(1, body.totalTimeMins) * 60;
      const savePayload: Record<string, unknown> = {
        userId: session.userId,
        seriesId,
        totalTime: Math.max(0, totalTimeSecs - body.timeSpentSecs),
        test_total_time: totalTimeSecs,
        time_spent: body.timeSpentSecs,
        totalQuestions: allAnswerData.length,
        allSections,
        allAnswerData,
        allNotAnswerData,
        allMarkedData,
        allsaveData: '',
        test_type: body.testType || 'test-series'
      };
      if (body.packageId) savePayload.packageId = body.packageId;
      if (body.courseId) savePayload.courseId = body.courseId;

      const saveRes = await fetchAuth(
        `${VIDYAGRAM_API_BASE}/user-test/save`,
        (headers) => ({
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(savePayload)
        }),
        { timeoutMs: 12000, maxRetries: 1 }
      );
      const saveJson = (await saveRes.json().catch(() => null)) as {
        state?: number;
        data?: { attempt?: number; attemptCount?: number };
      } | null;
      if (saveRes.ok && (!saveJson?.state || Number(saveJson.state) === 200)) {
        syncedToVidyagram = true;
        attemptNumber = Number(saveJson?.data?.attempt || saveJson?.data?.attemptCount || 1) || 1;
      }
    } catch {}
  }

  const attempted = correct + incorrect;
  const accuracy = attempted > 0 ? Number(((correct / attempted) * 100).toFixed(1)) : 0;

  return {
    success: true,
    syncedToVidyagram,
    attemptNumber,
    summary: {
      totalQuestions,
      totalMarks: Number(totalMarks.toFixed(2)),
      score: Number(score.toFixed(2)),
      correct,
      incorrect,
      unattempted,
      attempted,
      accuracy,
      timeSpentSecs: body.timeSpentSecs
    },
    sectionBreakdown,
    solutions: normalizedSections
  };
}
