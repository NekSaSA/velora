/**
 * Generates self-contained JS expressions to execute authenticated InnerTube
 * requests directly inside the music.youtube.com WebView2 page context.
 * Uses window.ytcfg and Web Crypto SHA-1 SAPISIDHASH so all cookies & session
 * headers flow natively without Electron's net module.
 */
export function buildYtmInnerTubeEval(endpoint: string, body: Record<string, unknown>): string {
  const epJson = JSON.stringify(endpoint);
  const bodyJson = JSON.stringify(body);
  return `(async () => {
    const endpoint = ${epJson};
    const extraBody = ${bodyJson};
    const getCfg = (k, def) => {
      try {
        if (window.ytcfg && typeof window.ytcfg.get === 'function') {
          const v = window.ytcfg.get(k);
          if (v !== undefined && v !== null) return v;
        }
      } catch {}
      return def;
    };
    const getCookie = (name) => {
      const m = document.cookie.match(new RegExp('(?:^|;\\\\s*)' + name + '=([^;]*)'));
      if (!m) return '';
      try { return decodeURIComponent(m[1]); } catch { return m[1]; }
    };
    const sha1Hex = async (str) => {
      const buf = new TextEncoder().encode(str);
      const digest = await crypto.subtle.digest('SHA-1', buf);
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    };

    const origin = 'https://music.youtube.com';
    if (location.origin !== origin) {
      throw new Error('InnerTube ' + endpoint + ' wrong origin: ' + location.origin);
    }
    const rawAuthUser = getCfg('SESSION_INDEX', '0');
    const authUser = String(rawAuthUser) === '' ? '0' : String(rawAuthUser);
    const headers = {
      'Content-Type': 'application/json',
      'X-Origin': origin,
      'X-YouTube-Client-Name': '67',
      'X-Goog-AuthUser': authUser,
    };
    const clientVersion = getCfg('INNERTUBE_CLIENT_VERSION', '1.20260401.01.00');
    headers['X-YouTube-Client-Version'] = clientVersion;
    const visitor = getCfg('VISITOR_DATA', '');
    if (visitor) headers['X-Goog-Visitor-Id'] = visitor;
    const apiKey = getCfg('INNERTUBE_API_KEY', '');

    const sapisid = getCookie('SAPISID');
    const sapisid1p = getCookie('__Secure-1PAPISID');
    const sapisid3p = getCookie('__Secure-3PAPISID');
    const fallback = sapisid || sapisid3p || sapisid1p;
    if (fallback) {
      const ts = Math.floor(Date.now() / 1000);
      const parts = [];
      parts.push('SAPISIDHASH ' + ts + '_' + await sha1Hex(ts + ' ' + fallback + ' ' + origin));
      if (sapisid1p) parts.push('SAPISID1PHASH ' + ts + '_' + await sha1Hex(ts + ' ' + sapisid1p + ' ' + origin));
      if (sapisid3p) parts.push('SAPISID3PHASH ' + ts + '_' + await sha1Hex(ts + ' ' + sapisid3p + ' ' + origin));
      headers['Authorization'] = parts.join(' ');
    }

    const payload = Object.assign({
      context: {
        client: {
          clientName: 'WEB_REMIX',
          clientVersion,
          hl: 'ru',
          gl: 'DE',
        },
        user: { lockedSafetyMode: false },
      },
    }, extraBody);

    const url = origin + '/youtubei/v1/' + endpoint + (apiKey ? ('?key=' + encodeURIComponent(apiKey) + '&prettyPrint=false') : '?prettyPrint=false');
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error('InnerTube ' + endpoint + ' HTTP ' + res.status);
    }
    return await res.json();
  })()`;
}

export function buildYtmAuthCheckEval(): string {
  return `(async () => {
    const onOrigin = location.origin === 'https://music.youtube.com';
    if (!onOrigin) {
      return { signedIn: false, expired: false, onOrigin: false, hasYtcfg: false, hasCookie: false };
    }
    const hasCookie = /(?:^|;\\s*)(SAPISID|__Secure-3PAPISID|__Secure-1PAPISID)=[^;\\s]+/.test(document.cookie);
    let hasYtcfg = false;
    let loggedIn = false;
    try {
      if (window.ytcfg && typeof window.ytcfg.get === 'function') {
        const val = window.ytcfg.get('LOGGED_IN');
        if (val !== undefined) {
          hasYtcfg = true;
          loggedIn = Boolean(val);
        }
      }
    } catch {}
    const signedIn = hasYtcfg ? loggedIn : hasCookie;
    const expired = hasYtcfg && !signedIn && hasCookie;
    return {
      signedIn: Boolean(signedIn),
      expired: Boolean(expired),
      onOrigin: true,
      hasYtcfg,
      hasCookie,
    };
  })()`;
}
