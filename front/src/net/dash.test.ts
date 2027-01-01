import { PLAYER_SPEED, TICK_HZ } from '@shared/constants';
import { DASH_COOLDOWN_TICKS, DASH_SPEED_FACTOR, DASH_TICKS } from '@shared/dash';
import { decode, encodeDashed, encodeSnapshot, encodeWelcome, MSG } from '@shared/protocol';
import { beforeEach, expect, it, vi } from 'vitest';

import { GameClient } from './client';
import { PredictedPlayer } from './prediction';

/** Faux `WebSocket`, meme principe que `client.test.ts`. */
class FakeSocket {
  static last: FakeSocket;
  static readonly OPEN = 1;
  readonly sent: ArrayBuffer[] = [];
  #message: (event: { data: ArrayBuffer }) => void = () => undefined;

  constructor() {
    FakeSocket.last = this;
  }

  addEventListener(type: string, cb: (event: { data: ArrayBuffer }) => void): void {
    if (type === 'message') {
      this.#message = cb;
    }
  }

  send(data: ArrayBuffer): void {
    this.sent.push(data);
  }

  emit(data: ArrayBuffer): void {
    this.#message({ data });
  }
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
});

function connecte(axes: { x: number; y: number }, aim = { x: 0, y: 0 }, hp = 100) {
  const client = new GameClient(
    'ws://test',
    () => axes,
    vi.fn(),
    vi.fn(),
    () => aim,
  );
  client.connect();
  const socket = FakeSocket.last;
  socket.emit(encodeWelcome(1, 0, 1));
  const joueur = { x: 3520, y: 3520, hp, aimX: 0, aimY: 0, pickupRadius: 0, shield: 0 };
  socket.emit(encodeSnapshot(1, 0, 0, [{ id: 1, ...joueur }], null, 0));
  return { client, socket };
}

const dashs = (socket: FakeSocket) =>
  socket.sent.map((b) => decode(b)).filter((m) => m.type === MSG.DASH);

it('part dans la direction des touches, une fois par recharge', () => {
  const { client, socket } = connecte({ x: 1, y: 0 }, { x: 0, y: 1 });
  client.dash();
  client.dash();
  expect(dashs(socket)).toEqual([{ type: MSG.DASH, dirX: 127, dirY: 0 }]);
  expect(client.dashCooldownTicks).toBe(DASH_COOLDOWN_TICKS);
});

it('a l arret, part vers le curseur', () => {
  const { client, socket } = connecte({ x: 0, y: 0 }, { x: 0, y: -1 });
  client.dash();
  expect(dashs(socket)).toEqual([{ type: MSG.DASH, dirX: 0, dirY: -127 }]);
});

it('un fantome ne dash pas', () => {
  const { client, socket } = connecte({ x: 1, y: 0 }, { x: 0, y: 0 }, 0);
  client.dash();
  expect(dashs(socket)).toEqual([]);
});

it('le dash d un allie laisse une trainee, sans toucher a ma recharge', () => {
  const { client, socket } = connecte({ x: 1, y: 0 });
  socket.emit(encodeDashed(2));
  expect(client.update(performance.now(), 0).dashes?.has(2)).toBe(true);
  expect(client.dashCooldownTicks).toBe(0);
});

it('les snapshots en retard ne font jamais reculer un dash, et un refus se corrige', () => {
  for (const ping of [0.02, 0.06, 0.12]) {
    const p = new PredictedPlayer(0, 0);
    const parTick = (PLAYER_SPEED * DASH_SPEED_FACTOR) / TICK_HZ;
    p.dash(1, 0);
    let avant = 0;
    for (let f = 1; f <= 60; f++) {
      const t = f / 60;
      if (Math.abs(t - ping) < 1 / 120) {
        p.dashAccepted();
      }
      const pas = Math.max(0, Math.floor((t - ping) * TICK_HZ));
      p.reconcile(parTick * Math.min(DASH_TICKS, pas), 0);
      p.predict(0, 0, 1 / 60);
      expect(p.renderX).toBeGreaterThanOrEqual(avant - 0.01);
      avant = p.renderX;
    }
    expect(p.renderX).toBeCloseTo(parTick * DASH_TICKS, 0);
  }

  const refuse = new PredictedPlayer(0, 0);
  refuse.dash(1, 0);
  for (let f = 0; f < 60; f++) {
    refuse.reconcile(0, 0);
    refuse.predict(0, 0, 1 / 60);
  }
  expect(refuse.renderX).toBeCloseTo(0, 0);
});
