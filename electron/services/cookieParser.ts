export interface ParsedCookiesResult {
  cookies: Record<string, string>;
  hasAuth: boolean;
}

const AUTH_COOKIE_NAMES = ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID'] as const;

function unescapeCmdCurl(input: string): string {
  // Single-pass Windows cmd.exe caret unescape so ^^" becomes ^" instead of truncating quotes
  return input.replace(/\^(\r?\n|["'&=%|<>^])/g, (_, ch: string) =>
    ch === '\r\n' || ch === '\n' ? ' ' : ch
  );
}

function unescapeAnsiC(raw: string): string {
  return raw.replace(/\\(['"\\nrt]|x([0-9a-fA-F]{2}))/g, (_, esc: string, hex?: string) => {
    if (hex) return String.fromCharCode(parseInt(hex, 16));
    if (esc === 'n') return '\n';
    if (esc === 'r') return '\r';
    if (esc === 't') return '\t';
    return esc;
  });
}

function readQuotedValue(text: string, startIdx: number): { value: string; endIdx: number } | null {
  let i = startIdx;
  while (i < text.length && /\s/.test(text[i])) i++;
  if (i >= text.length) return null;

  // ANSI-C quoting: $'...'
  if (text[i] === '$' && text[i + 1] === "'") {
    i += 2;
    let out = '';
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\' && i + 1 < text.length) {
        out += ch + text[i + 1];
        i += 2;
        continue;
      }
      if (ch === "'") {
        return { value: unescapeAnsiC(out), endIdx: i + 1 };
      }
      out += ch;
      i++;
    }
    return { value: unescapeAnsiC(out), endIdx: i };
  }

  // Single-quoted string: '...' (supports bash '\'' and accidental \')
  if (text[i] === "'") {
    i++;
    let out = '';
    while (i < text.length) {
      if (text[i] === "'" && text[i + 1] === '\\' && text[i + 2] === "'" && text[i + 3] === "'") {
        out += "'";
        i += 4;
        continue;
      }
      if (text[i] === '\\' && text[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      if (text[i] === "'") {
        return { value: out, endIdx: i + 1 };
      }
      out += text[i];
      i++;
    }
    return { value: out, endIdx: i };
  }

  // Double-quoted string: "..."
  if (text[i] === '"') {
    i++;
    let out = '';
    while (i < text.length) {
      if (text[i] === '\\' && i + 1 < text.length) {
        const next = text[i + 1];
        if (next === '"' || next === '\\') {
          out += next;
          i += 2;
          continue;
        }
      }
      if (text[i] === '"') {
        return { value: out, endIdx: i + 1 };
      }
      out += text[i];
      i++;
    }
    return { value: out, endIdx: i };
  }

  return null;
}

function extractCurlCookieHeaders(text: string): string[] {
  const found: string[] = [];
  const flagRe = /(?:^|\s)(?:-b|--cookie(?==|\s)|-H|--header(?==|\s))/g;
  let match: RegExpExecArray | null;
  while ((match = flagRe.exec(text)) !== null) {
    const token = match[0].trim();
    let pos = match.index + match[0].length;
    if (text[pos] === '=') pos++;
    const quoted = readQuotedValue(text, pos);
    if (!quoted) continue;
    if (token === '-b' || token === '--cookie') {
      if (quoted.value.trim()) found.push(quoted.value);
    } else if (/^cookie\s*:/i.test(quoted.value.trim())) {
      found.push(quoted.value.trim().replace(/^cookie\s*:\s*/i, ''));
    }
    flagRe.lastIndex = Math.max(flagRe.lastIndex, quoted.endIdx);
  }
  return found;
}

function parseCookiePairs(cookieHeader: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  const cleaned = cookieHeader.trim().replace(/^cookie\s*:\s*/i, '');
  let count = 0;
  for (const part of cleaned.split(/;\s*/)) {
    if (count >= 200) break;
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).replace(/[\r\n]+/g, '').trim();
    // Skip obviously invalid cookie names (e.g., fragments of curl flags or JSON syntax)
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) continue;
    cookies[name] = value;
    count++;
  }
  return cookies;
}

function extractCookieHeaderString(rawInput: string): string {
  const trimmed = rawInput.slice(0, 262144).trim();
  if (!trimmed) return '';

  const isCurl = /^\s*curl\s+/i.test(trimmed);
  // Normalize Windows cmd cURL escapes if detected (including single-line ^& / ^= / ^")
  const looksLikeCmdCurl = isCurl && /\^(?:\r?\n|["'&=%|<>^])/.test(trimmed);
  const text = looksLikeCmdCurl ? unescapeCmdCurl(trimmed) : trimmed;

  // 1) & 2) All cURL -b / --cookie flags and -H / --header 'cookie: ...' headers merged in order
  if (isCurl) {
    const curlHeaders = extractCurlCookieHeaders(text);
    if (curlHeaders.length > 0) {
      return curlHeaders.join('; ');
    }
    // Never fall through to JSON body regex for cURL commands (avoids matching --data-raw payloads)
    return '';
  }

  // 3) Copy as fetch / JSON headers object: "cookie": "..."
  const jsonCookieDouble = text.match(/["']cookie["']\s*:\s*"((?:[^"\\]|\\.)+)"/i);
  if (jsonCookieDouble?.[1]) {
    return jsonCookieDouble[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }

  const jsonCookieSingle = text.match(/["']cookie["']\s*:\s*'((?:[^'\\]|\\.)+)'/i);
  if (jsonCookieSingle?.[1]) {
    return jsonCookieSingle[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  }

  // 4) Raw HTTP request headers block (multiline)
  const headerLine = text.match(/^cookie\s*:\s*(.+)$/im);
  if (headerLine?.[1]) return headerLine[1].trim();

  // 5) Plain cookie string (KEY=VAL; KEY2=VAL2)
  return text;
}

export function parseBrowserCookies(rawInput: string): ParsedCookiesResult {
  const header = extractCookieHeaderString(rawInput);
  const cookies = parseCookiePairs(header);
  const hasAuth = AUTH_COOKIE_NAMES.some((k) => Boolean(cookies[k]));
  return { cookies, hasAuth };
}
