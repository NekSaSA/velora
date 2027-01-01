import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import QRCode from 'qrcode';
import { evictStreamCache, resolveIosAudioStream } from './audioStreamService';
import { getLyricsForTrack } from './lyricsService';
import type { LikeStatus } from './types';
import { ytmApi } from './ytmApi';
import { CHROME_UA } from './ytmSession';

const DEFAULT_PORT = 47285;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export interface MobileServerInfo {
  running: boolean;
  port: number;
  primaryUrl: string;
  allUrls: string[];
  qrSvg: string;
}

function getCandidateLanIps(): string[] {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];

  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    const isVirtual = /vethernet|wsl|hyper-v|virtualbox|vmware|docker|loopback|teredo|tailscale/i.test(
      name
    );
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      let score = isVirtual ? 1 : 10;
      if (info.address.startsWith('192.168.')) score += 5;
      else if (info.address.startsWith('10.')) score += 4;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(info.address)) score += 3;
      if (/wi-?fi|wlan|ethernet/i.test(name)) score += 3;
      candidates.push({ ip: info.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return [...new Set(candidates.map((c) => c.ip))];
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')) as Record<string, unknown>);
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function getDistDir(): string {
  return path.join(__dirname, '..', 'dist');
}

function getBuildDir(): string {
  return path.join(__dirname, '..', 'build');
}

export class MobileServer {
  private server: http.Server | null = null;
  private port = DEFAULT_PORT;

  async start(): Promise<void> {
    if (this.server) return;

    const tryListen = (port: number): Promise<number> =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this.handleRequest(req, res);
        });
        srv.once('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'EADDRINUSE' && port < DEFAULT_PORT + 10) {
            resolve(tryListen(port + 1));
          } else {
            reject(err);
          }
        });
        srv.listen(port, '0.0.0.0', () => {
          this.server = srv;
          resolve(port);
        });
      });

    this.port = await tryListen(DEFAULT_PORT);
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }

  async getInfo(): Promise<MobileServerInfo> {
    const ips = getCandidateLanIps();
    const allUrls = ips.map((ip) => `http://${ip}:${this.port}`);
    const primaryUrl = allUrls[0] || `http://127.0.0.1:${this.port}`;
    let qrSvg = '';
    try {
      qrSvg = await QRCode.toString(primaryUrl, {
        type: 'svg',
        margin: 1,
        width: 210,
        color: {
          dark: '#141416',
          light: '#FFFFFF',
        },
      });
    } catch {
      qrSvg = '';
    }
    return {
      running: Boolean(this.server),
      port: this.port,
      primaryUrl,
      allUrls,
      qrSvg,
    };
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
    const pathname = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Range',
      });
      res.end();
      return;
    }

    try {
      // PWA manifest & iOS home-screen icons
      if (pathname === '/manifest.webmanifest') {
        const manifest = {
          name: 'Sonora',
          short_name: 'Sonora',
          description: 'YouTube Music в стиле Apple Music для iPhone',
          start_url: '/',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#0D0D0F',
          theme_color: '#0D0D0F',
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          ],
        };
        res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
        res.end(JSON.stringify(manifest));
        return;
      }

      if (pathname === '/icon-180.png' || pathname === '/icon-192.png' || pathname === '/icon-512.png') {
        const fileName = pathname.slice(1);
        const iconPath = path.join(getBuildDir(), fileName);
        const fallback = path.join(getBuildDir(), 'icon.png');
        const target = fs.existsSync(iconPath) ? iconPath : fallback;
        if (fs.existsSync(target)) {
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
          fs.createReadStream(target).pipe(res);
          return;
        }
      }

      // API routes
      if (pathname.startsWith('/api/')) {
        await this.handleApi(req, res, url);
        return;
      }

      // Static built mobile PWA assets
      const distDir = getDistDir();
      if (pathname === '/' || pathname === '/mobile' || pathname === '/mobile.html') {
        const mobileHtml = path.join(distDir, 'mobile.html');
        if (fs.existsSync(mobileHtml)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
          fs.createReadStream(mobileHtml).pipe(res);
          return;
        }
      }

      const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
      const fullPath = path.join(distDir, safePath);
      if (fullPath.startsWith(distDir) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
        });
        fs.createReadStream(fullPath).pipe(res);
        return;
      }

      // SPA fallback to mobile.html
      const fallbackHtml = path.join(distDir, 'mobile.html');
      if (fs.existsSync(fallbackHtml)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        fs.createReadStream(fallbackHtml).pipe(res);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' });
    }
  }

  private async handleApi(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL
  ): Promise<void> {
    const p = url.pathname;

    if (p === '/api/status') {
      sendJson(res, 200, await ytmApi.getAuthState());
      return;
    }
    if (p === '/api/home') {
      sendJson(res, 200, await ytmApi.getHome());
      return;
    }
    if (p === '/api/explore') {
      sendJson(res, 200, await ytmApi.getExplore());
      return;
    }
    if (p === '/api/liked') {
      sendJson(res, 200, await ytmApi.getLikedSongs());
      return;
    }
    if (p === '/api/history') {
      sendJson(res, 200, await ytmApi.getHistory());
      return;
    }
    if (p === '/api/playlists') {
      sendJson(res, 200, await ytmApi.getLibraryPlaylists());
      return;
    }
    if (p === '/api/albums') {
      sendJson(res, 200, await ytmApi.getLibraryAlbums());
      return;
    }
    if (p === '/api/artists') {
      sendJson(res, 200, await ytmApi.getLibraryArtists());
      return;
    }
    if (p === '/api/search') {
      const q = url.searchParams.get('q') || '';
      const filter = url.searchParams.get('filter') || undefined;
      sendJson(res, 200, await ytmApi.search(q, filter));
      return;
    }
    if (p === '/api/suggestions') {
      const q = url.searchParams.get('q') || '';
      sendJson(res, 200, await ytmApi.getSearchSuggestions(q));
      return;
    }
    if (p.startsWith('/api/album/')) {
      sendJson(res, 200, await ytmApi.getAlbum(decodeURIComponent(p.slice('/api/album/'.length))));
      return;
    }
    if (p.startsWith('/api/playlist/')) {
      sendJson(
        res,
        200,
        await ytmApi.getPlaylist(decodeURIComponent(p.slice('/api/playlist/'.length)))
      );
      return;
    }
    if (p.startsWith('/api/artist/')) {
      sendJson(res, 200, await ytmApi.getArtist(decodeURIComponent(p.slice('/api/artist/'.length))));
      return;
    }
    if (p.startsWith('/api/radio/')) {
      sendJson(
        res,
        200,
        await ytmApi.getRadioQueue(decodeURIComponent(p.slice('/api/radio/'.length)))
      );
      return;
    }
    if (p === '/api/like' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const videoId = String(body.videoId || '');
      const rating = (String(body.rating || 'LIKE') as LikeStatus);
      const ok = await ytmApi.rateTrack(videoId, rating);
      sendJson(res, 200, { ok });
      return;
    }
    if (p === '/api/lyrics') {
      const videoId = url.searchParams.get('videoId') || '';
      const title = url.searchParams.get('title') || '';
      const artist = url.searchParams.get('artist') || '';
      const durationSec = Number(url.searchParams.get('duration') || '0');
      sendJson(res, 200, await getLyricsForTrack({ videoId, title, artist, durationSec }));
      return;
    }
    if (p === '/api/art') {
      const artUrl = url.searchParams.get('url') || '';
      if (!/^https?:\/\//.test(artUrl)) {
        sendJson(res, 400, { error: 'Invalid art URL' });
        return;
      }
      const r = await fetch(artUrl, { headers: { 'User-Agent': CHROME_UA } });
      if (!r.ok) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': r.headers.get('content-type') || 'image/jpeg',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=86400',
      });
      const buf = Buffer.from(await r.arrayBuffer());
      res.end(buf);
      return;
    }
    if (p.startsWith('/api/stream/')) {
      const videoId = decodeURIComponent(p.slice('/api/stream/'.length));
      await this.proxyAudioStream(req, res, videoId);
      return;
    }

    sendJson(res, 404, { error: 'API route not found' });
  }

  private async proxyAudioStream(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    videoId: string
  ): Promise<void> {
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    let stream = await resolveIosAudioStream(videoId);
    const rangeHeader = req.headers.range;

    const doFetch = async (targetUrl: string, ua: string) => {
      const headers: Record<string, string> = { 'User-Agent': ua };
      if (rangeHeader) headers['Range'] = rangeHeader;
      return fetch(targetUrl, { headers, signal: controller.signal });
    };

    let upstream = await doFetch(stream.url, stream.userAgent);
    // If cached googlevideo URL expired (403/410), refresh once
    if (upstream.status === 403 || upstream.status === 410) {
      evictStreamCache(videoId);
      stream = await resolveIosAudioStream(videoId, true);
      upstream = await doFetch(stream.url, stream.userAgent);
    }

    if (!upstream.ok && upstream.status !== 206) {
      sendJson(res, 502, { error: `Audio upstream error (${upstream.status})` });
      return;
    }

    const outHeaders: Record<string, string> = {
      'Content-Type': upstream.headers.get('content-type') || stream.mimeType || 'audio/mp4',
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    };
    const cl = upstream.headers.get('content-length');
    const cr = upstream.headers.get('content-range');
    if (cl) outHeaders['Content-Length'] = cl;
    if (cr) outHeaders['Content-Range'] = cr;

    res.writeHead(upstream.status, outHeaders);

    if (!upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  }
}

export const mobileServer = new MobileServer();
