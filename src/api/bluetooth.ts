import { parseHeartRateMeasurement, HR_SERVICE_UUID, HR_MEASUREMENT_UUID } from '../core/hr-parser';
import type { ConnectionState, ScannedDevice } from '../data/types';

const CONNECT_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Bluetooth connection timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export class BluetoothHR {
  private device: BluetoothDevice | null = null;
  private characteristic: BluetoothRemoteGATTCharacteristic | null = null;

  onHeartRate: ((bpm: number, rrIntervalsMs?: number[]) => void) | null = null;
  onStateChange: ((state: ConnectionState) => void) | null = null;

  private handleDisconnected = () => {
    this.onStateChange?.('disconnected');
  };

  async scan(): Promise<ScannedDevice> {
    this.onStateChange?.('scanning');
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [HR_SERVICE_UUID] }],
      });
      return {
        name: device.name ?? 'Unknown',
        deviceId: device.id,
        device,
      };
    } catch (err) {
      this.onStateChange?.('disconnected');
      throw err;
    }
  }

  async connect(scanned: ScannedDevice): Promise<void> {
    this.onStateChange?.('connecting');
    const device = scanned.device;
    this.device = device;

    // Same function every time, so reconnecting does not stack listeners.
    device.addEventListener('gattserverdisconnected', this.handleDisconnected);

    try {
      await withTimeout(this.subscribeToHeartRate(device), CONNECT_TIMEOUT_MS);
    } catch (err) {
      // Release a half-open link, or the strap may stay busy and stop advertising.
      this.disconnect();
      throw err;
    }
    this.onStateChange?.('connected');
  }

  private async subscribeToHeartRate(device: BluetoothDevice): Promise<void> {
    const server = await device.gatt!.connect();
    const service = await server.getPrimaryService(HR_SERVICE_UUID);
    this.characteristic = await service.getCharacteristic(HR_MEASUREMENT_UUID);

    this.characteristic.addEventListener('characteristicvaluechanged', (event) => {
      const value = (event.target as BluetoothRemoteGATTCharacteristic).value;
      if (value) {
        const { bpm, rrIntervalsMs } = parseHeartRateMeasurement(value);
        this.onHeartRate?.(bpm, rrIntervalsMs);
      }
    });

    await this.characteristic.startNotifications();
  }

  disconnect(): void {
    this.device?.gatt?.disconnect();
    this.device = null;
    this.characteristic = null;
    this.onStateChange?.('disconnected');
  }
}
