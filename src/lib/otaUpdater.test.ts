import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  capGet: vi.fn(),
  current: vi.fn(),
  download: vi.fn(),
  next: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: vi.fn(() => true) },
  CapacitorHttp: { get: mocks.capGet },
}));

vi.mock('@capacitor/network', () => ({
  Network: { getStatus: vi.fn(async () => ({ connected: true })) },
}));

vi.mock('@capgo/capacitor-updater', () => ({
  CapacitorUpdater: {
    current: mocks.current,
    download: mocks.download,
    next: mocks.next,
    set: vi.fn(),
  },
}));

type OtaModule = typeof import('./otaUpdater');

let ota: OtaModule;

const manifest = {
  version: '1.0.2',
  url: 'https://example.com/1.0.2.zip',
  checksum: 'a'.repeat(64),
};

function setVersion(version: string): void {
  mocks.current.mockResolvedValue({ bundle: { version } });
}

function stringManifestResponse(): { data: string; status: number } {
  return { data: JSON.stringify(manifest), status: 200 };
}

describe('checkForOtaUpdate', () => {
  beforeEach(async () => {
    vi.resetModules();
    ota = await import('./otaUpdater');
    mocks.capGet.mockReset();
    mocks.current.mockReset();
    mocks.download.mockReset();
    mocks.next.mockReset();
  });

  it('parses a string body from CapacitorHttp', async () => {
    setVersion('1.0.1');
    mocks.capGet.mockResolvedValue(stringManifestResponse());
    await ota.checkForOtaUpdate(true);
    expect(mocks.download).toHaveBeenCalledWith({
      url: manifest.url,
      version: manifest.version,
      checksum: manifest.checksum,
    });
  });

  it('surfaces HTTP errors in state.error instead of swallowing them', async () => {
    setVersion('1.0.1');
    mocks.capGet.mockResolvedValue({ data: 'boom', status: 500 });
    await ota.checkForOtaUpdate(true);
    expect(ota.getOtaState().error).toContain('HTTP 500');
    expect(ota.getOtaState().status).toBe('idle');
  });

  it('ignores throttled auto checks but honors force', async () => {
    setVersion('1.0.1');
    mocks.capGet.mockResolvedValue(stringManifestResponse());
    await ota.checkForOtaUpdate();
    expect(mocks.capGet).toHaveBeenCalledTimes(1);
    await ota.checkForOtaUpdate();
    expect(mocks.capGet).toHaveBeenCalledTimes(1);
    await ota.checkForOtaUpdate(true);
    expect(mocks.capGet).toHaveBeenCalledTimes(2);
  });

  it('records the running version and stays quiet when up to date', async () => {
    setVersion('1.0.2');
    mocks.capGet.mockResolvedValue(stringManifestResponse());
    await ota.checkForOtaUpdate(true);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(ota.getOtaState().error).toBeNull();
    expect(ota.getOtaState().currentVersion).toBe('1.0.2');
  });

  it('reports a network error rather than hiding it', async () => {
    setVersion('1.0.1');
    mocks.capGet.mockRejectedValue(new Error('socket hang up'));
    await ota.checkForOtaUpdate(true);
    expect(ota.getOtaState().error).toBe('socket hang up');
  });
});