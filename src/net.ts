// Friend multiplayer via PeerJS (WebRTC, free public broker, no accounts).
// Host creates a 5-letter room code; guests join with it. Host simulates the
// game and broadcasts state; guests send inputs.
import Peer, { DataConnection } from 'peerjs';

export type NetMsg = { t: string; [k: string]: any };

const PREFIX = 'mini-snipers-dawud-';

export function randomCode(): string {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  let c = '';
  for (let i = 0; i < 5; i++) c += letters[Math.floor(Math.random() * letters.length)];
  return c;
}

export class Net {
  peer: Peer | null = null;
  isHost = false;
  code = '';
  conns = new Map<string, DataConnection>(); // host: guestId -> conn
  hostConn: DataConnection | null = null;    // guest: conn to host
  onMessage: (fromId: string, msg: NetMsg) => void = () => {};
  onGuestJoin: (id: string) => void = () => {};
  onGuestLeave: (id: string) => void = () => {};
  onError: (msg: string) => void = () => {};
  onHostGone: () => void = () => {};

  get myId(): string {
    return this.peer?.id || 'local';
  }

  /** Create a room. Resolves with the room code. */
  host(): Promise<string> {
    return new Promise((resolve, reject) => {
      const tryCode = (attempts: number) => {
        const code = randomCode();
        const peer = new Peer(PREFIX + code, { debug: 0 });
        const fail = (err: any) => {
          peer.destroy();
          if (attempts > 0 && String(err?.type || err).includes('unavailable')) tryCode(attempts - 1);
          else reject(new Error('Could not create a room. Check your internet and try again.'));
        };
        peer.on('open', () => {
          this.peer = peer;
          this.isHost = true;
          this.code = code;
          peer.on('connection', (conn) => {
            conn.on('open', () => {
              this.conns.set(conn.peer, conn);
              this.onGuestJoin(conn.peer);
            });
            conn.on('data', (data) => this.onMessage(conn.peer, data as NetMsg));
            conn.on('close', () => {
              this.conns.delete(conn.peer);
              this.onGuestLeave(conn.peer);
            });
            conn.on('error', () => {
              this.conns.delete(conn.peer);
              this.onGuestLeave(conn.peer);
            });
          });
          peer.on('error', (e) => this.onError(String((e as any)?.type || e)));
          resolve(code);
        });
        peer.on('error', fail);
      };
      tryCode(4);
    });
  }

  /** Join a room by code. Resolves when connected to host. */
  join(code: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const peer = new Peer({ debug: 0 });
      const timeout = setTimeout(() => {
        peer.destroy();
        reject(new Error('Room not found — check the code and make sure your friend created the room first.'));
      }, 12000);
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + code.toUpperCase(), { reliable: true });
        conn.on('open', () => {
          clearTimeout(timeout);
          this.peer = peer;
          this.isHost = false;
          this.code = code.toUpperCase();
          this.hostConn = conn;
          resolve();
        });
        conn.on('data', (data) => this.onMessage('host', data as NetMsg));
        conn.on('close', () => this.onHostGone());
        conn.on('error', () => this.onHostGone());
      });
      peer.on('error', (err: any) => {
        clearTimeout(timeout);
        peer.destroy();
        reject(new Error(
          err?.type === 'peer-unavailable'
            ? 'Room not found — check the code and make sure your friend created the room first.'
            : 'Could not connect. Check your internet and try again.',
        ));
      });
    });
  }

  /** Host -> one guest, or guest -> host. */
  send(toId: string, msg: NetMsg) {
    if (this.isHost) {
      const c = this.conns.get(toId);
      if (c && c.open) c.send(msg);
    } else if (this.hostConn && this.hostConn.open) {
      this.hostConn.send(msg);
    }
  }

  /** Host -> all guests. */
  broadcast(msg: NetMsg) {
    if (!this.isHost) return;
    for (const c of this.conns.values()) if (c.open) c.send(msg);
  }

  close() {
    try { this.peer?.destroy(); } catch { /* ignore */ }
    this.peer = null;
    this.conns.clear();
    this.hostConn = null;
    this.isHost = false;
    this.code = '';
  }
}
