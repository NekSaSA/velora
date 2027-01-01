import crypto from 'node:crypto';
import { session, Session } from 'electron';
import { parseBrowserCookies } from './cookieParser';

export const YTM_PARTITION = 'persist:ytm';
export const YTM_ORIGIN = 'https://music.youtube.com';

export const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

let configuredSession: Session | null = null;

export function getYtmSession(): Session {
  if (configuredSession) return configuredSession;
  const ses = session.fromPartition(YTM_PARTITION);
  ses.setUserAgent(CHROME_UA);

  ses.webRequest.onBeforeSendHeaders(
    { urls: ['*://music.youtube.com/*', '*://youtube.com/*', '*://*.youtube.com/*'] },
    (details, callback) => {
      const headers = { ...details.requestHeaders };
      headers['User-Agent'] = CHROME_UA;
      callback({ requestHeaders: headers });
    }
  );

  configuredSession = ses;
  return ses;
}

export async function getSapisid(): Promise<string | null> {
  const ses = getYtmSession();
  const cookies = await ses.cookies.get({ url: YTM_ORIGIN });
  const target =
    cookies.find((c) => c.name === '__Secure-3PAPISID') ||
    cookies.find((c) => c.name === 'SAPISID') ||
    cookies.find((c) => c.name === '__Secure-1PAPISID');
  return target?.value ?? null;
}

export async function checkAuthStatus(): Promise<{ signedIn: boolean; sapisid: string | null }> {
  const sapisid = await getSapisid();
  return { signedIn: Boolean(sapisid), sapisid };
}

export function buildSapisidHash(sapisid: string, origin = YTM_ORIGIN): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = crypto
    .createHash('sha1')
    .update(`${timestamp} ${sapisid} ${origin}`)
    .digest('hex');
  return `SAPISIDHASH ${timestamp}_${digest}`;
}

export async function buildCookieHeader(url = YTM_ORIGIN): Promise<string> {
  const ses = getYtmSession();
  const cookies = await ses.cookies.get({ url });
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

export async function importCookiesToSession(
  rawInput: string
): Promise<{ ok: boolean; count: number; error?: string }> {
  const { cookies, hasAuth } = parseBrowserCookies(rawInput);
  if (!hasAuth) {
    return {
      ok: false,
      count: 0,
      error:
        'Не найдены cookies авторизации YouTube Music (SAPISID / __Secure-3PAPISID). Убедитесь, что вы вошли в аккаунт на music.youtube.com и скопировали запрос browse.',
    };
  }

  const ses = getYtmSession();
  const expirationDate = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 180;
  let count = 0;

  for (const [name, value] of Object.entries(cookies)) {
    const isHostOnly = name.startsWith('__Host-');
    try {
      await ses.cookies.set({
        url: YTM_ORIGIN,
        name,
        value,
        path: '/',
        secure: true,
        sameSite: 'no_restriction',
        expirationDate,
        ...(isHostOnly ? {} : { domain: '.youtube.com' }),
      });
      count += 1;
    } catch {
      // Skip individual rejected cookies while preserving valid auth cookies
    }
  }

  await ses.cookies.flushStore();

  const { signedIn } = await checkAuthStatus();
  if (!signedIn) {
    return {
      ok: false,
      count,
      error: 'Браузерная сессия не прошла проверку cookies в Electron. Проверьте скопированный запрос browse.',
    };
  }

  return { ok: true, count };
}

export async function signOutYtm(): Promise<void> {
  const ses = getYtmSession();
  await ses.clearStorageData({
    storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'],
  });
  await ses.clearCache();
}
