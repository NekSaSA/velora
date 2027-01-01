import net from 'node:net';
import crypto from 'node:crypto';

export interface DiscordActivityPayload {
  enabled: boolean;
  title?: string;
  artist?: string;
  thumbnail?: string;
  durationSec?: number;
  currentTime?: number;
  playing?: boolean;
}

const DISCORD_CLIENT_ID = '1339158711906340924';

function encodeFrame(opcode: number, payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), 'utf-8');
  const header = Buffer.alloc(8);
  header.writeInt32LE(opcode, 0);
  header.writeInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

/**
 * Pure zero-dependency Discord Rich Presence IPC client over Windows named pipes.
 * Fails silently when Discord is closed or not installed.
 */
class DiscordRpcClient {
  private socket: net.Socket | null = null;
  private ready = false;
  private connecting = false;
  private lastPayload: DiscordActivityPayload | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;

  private getPipePath(idx: number): string {
    return process.platform === 'win32'
      ? `\\\\?\\pipe\\discord-ipc-${idx}`
      : `/tmp/discord-ipc-${idx}`;
  }

  private tryConnect(idx = 0): void {
    if (this.connecting || this.socket || idx > 9) return;
    this.connecting = true;
    const sock = net.createConnection(this.getPipePath(idx));
    let settled = false;

    const cleanupAndNext = () => {
      if (settled) return;
      settled = true;
      sock.destroy();
      this.connecting = false;
      if (idx < 9) {
        this.tryConnect(idx + 1);
      } else {
        this.scheduleReconnect();
      }
    };

    sock.once('connect', () => {
      settled = true;
      this.socket = sock;
      this.connecting = false;
      this.ready = false;
      try {
        sock.write(encodeFrame(0, { v: 1, client_id: DISCORD_CLIENT_ID }));
      } catch {
        this.disconnect();
      }
    });

    sock.on('data', (chunk) => {
      try {
        if (chunk.length >= 8) {
          const jsonStr = chunk.subarray(8).toString('utf-8');
          const msg = JSON.parse(jsonStr) as { evt?: string };
          if (msg.evt === 'READY') {
            this.ready = true;
            if (this.lastPayload) {
              this.sendActivity(this.lastPayload);
            }
          }
        }
      } catch {
        // ignore partial frames
      }
    });

    sock.on('error', () => {
      if (!this.socket) cleanupAndNext();
      else {
        this.disconnect();
        this.scheduleReconnect();
      }
    });

    sock.on('close', () => {
      if (this.socket === sock) {
        this.socket = null;
        this.ready = false;
        this.scheduleReconnect();
      }
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || !this.lastPayload?.enabled) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.socket && this.lastPayload?.enabled) {
        this.tryConnect(0);
      }
    }, 30_000);
  }

  private sendActivity(payload: DiscordActivityPayload): void {
    if (!this.socket || !this.ready) return;

    if (!payload.enabled || !payload.title) {
      try {
        this.socket.write(
          encodeFrame(1, {
            cmd: 'SET_ACTIVITY',
            args: { pid: process.pid, activity: null },
            nonce: crypto.randomUUID(),
          })
        );
      } catch {
        // ignore
      }
      return;
    }

    const activity: Record<string, unknown> = {
      type: 2, // Listening
      details: payload.title.slice(0, 128),
      state: (payload.artist || 'YouTube Music').slice(0, 128),
      assets: {
        large_image: payload.thumbnail || 'https://music.youtube.com/img/on_platform_logo_dark.svg',
        large_text: 'Sonora · YouTube Music',
      },
    };

    if (payload.playing && payload.durationSec && payload.durationSec > 0) {
      const nowSec = Math.floor(Date.now() / 1000);
      const cur = Math.max(0, Math.floor(payload.currentTime || 0));
      activity.timestamps = {
        start: nowSec - cur,
        end: nowSec - cur + Math.floor(payload.durationSec),
      };
    }

    try {
      this.socket.write(
        encodeFrame(1, {
          cmd: 'SET_ACTIVITY',
          args: { pid: process.pid, activity },
          nonce: crypto.randomUUID(),
        })
      );
    } catch {
      this.disconnect();
    }
  }

  update(payload: DiscordActivityPayload): void {
    this.lastPayload = payload;
    if (!payload.enabled) {
      this.sendActivity({ enabled: false });
      return;
    }
    if (!this.socket) {
      this.tryConnect(0);
      return;
    }
    if (this.ready) {
      this.sendActivity(payload);
    }
  }

  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {
        // ignore
      }
      this.socket = null;
    }
    this.ready = false;
    this.connecting = false;
  }
}

export const discordRpc = new DiscordRpcClient();
