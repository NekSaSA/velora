/**
 * Generates self-contained JS expressions to call YouTube WEB InnerTube
 * endpoints inside the https://www.youtube.com WebView2 page context.
 * Automatically signs authenticated calls with Web Crypto SHA-1 SAPISIDHASH
 * using the user's shared .youtube.com cookies.
 */
export function buildYtWebInnerTubeEval(endpoint: string, body: Record<string, unknown>): string {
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

    const origin = 'https://www.youtube.com';
    if (location.origin !== origin) {
      throw new Error('YouTube WEB InnerTube ' + endpoint + ' wrong origin: ' + location.origin);
    }
    const clientVersion = getCfg('INNERTUBE_CLIENT_VERSION', '2.20260401.00.00');
    const apiKey = getCfg('INNERTUBE_API_KEY', '');
    const visitor = getCfg('VISITOR_DATA', '');
    const rawAuthUser = getCfg('SESSION_INDEX', '0');
    const authUser = String(rawAuthUser) === '' ? '0' : String(rawAuthUser);

    const headers = {
      'Content-Type': 'application/json',
      'X-Origin': origin,
      'X-YouTube-Client-Name': '1',
      'X-YouTube-Client-Version': clientVersion,
      'X-Goog-AuthUser': authUser,
    };
    if (visitor) headers['X-Goog-Visitor-Id'] = visitor;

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
          clientName: 'WEB',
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
      throw new Error('YouTube WEB InnerTube ' + endpoint + ' HTTP ' + res.status);
    }
    return await res.json();
  })()`;
}
