import { describe, it, expect, vi, afterEach } from 'vitest';
import { BluetoothHR } from './bluetooth';
import type { ConnectionState, ScannedDevice } from '../data/types';

function setup(gattConnect: () => Promise<unknown>) {
  const gatt = { connected: false, connect: vi.fn(gattConnect), disconnect: vi.fn() };
  const device = Object.assign(new EventTarget(), { id: 'x', name: 'HRM', gatt });
  const hr = new BluetoothHR();
  const states: ConnectionState[] = [];
  hr.onStateChange = (s) => states.push(s);
  const scanned = { name: 'HRM', deviceId: 'x', device } as unknown as ScannedDevice;
  return { hr, gatt, device, states, scanned };
}

function workingServer() {
  const characteristic = Object.assign(new EventTarget(), { startNotifications: async () => {} });
  return { getPrimaryService: async () => ({ getCharacteristic: async () => characteristic }) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('BluetoothHR', () => {
  it('connects, then disconnect releases the link', async () => {
    const t = setup(async () => workingServer());
    await t.hr.connect(t.scanned);
    expect(t.states).toEqual(['connecting', 'connected']);
    t.hr.disconnect();
    expect(t.gatt.disconnect).toHaveBeenCalledOnce();
  });

  it('a hanging connect times out and releases the link', async () => {
    vi.useFakeTimers();
    const t = setup(() => new Promise(() => {}));
    const result = expect(t.hr.connect(t.scanned)).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(15_000);
    await result;
    expect(t.gatt.disconnect).toHaveBeenCalledOnce();
    expect(t.states).toEqual(['connecting', 'disconnected']);
  });

  it('a failed connect releases the link', async () => {
    const t = setup(async () => { throw new Error('GATT error'); });
    await expect(t.hr.connect(t.scanned)).rejects.toThrow('GATT error');
    expect(t.gatt.disconnect).toHaveBeenCalledOnce();
    expect(t.states).toEqual(['connecting', 'disconnected']);
  });

  it('reconnecting does not stack disconnect listeners', async () => {
    const t = setup(async () => workingServer());
    await t.hr.connect(t.scanned);
    await t.hr.connect(t.scanned);
    t.states.length = 0;
    t.device.dispatchEvent(new Event('gattserverdisconnected'));
    expect(t.states).toEqual(['disconnected']);
  });

  it('a cancelled chooser resets the state', async () => {
    const t = setup(async () => workingServer());
    vi.stubGlobal('navigator', { bluetooth: { requestDevice: async () => { throw new Error('cancelled'); } } });
    await expect(t.hr.scan()).rejects.toThrow('cancelled');
    expect(t.states).toEqual(['scanning', 'disconnected']);
  });
});
