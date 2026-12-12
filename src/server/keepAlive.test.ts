import test from 'node:test';
import assert from 'node:assert/strict';
import { KeepAliveService } from './keepAlive.ts';

test('KeepAliveService.start() is idempotent for identical config and restarts on config change or stop()', () => {
  const svc = new KeepAliveService();
  const originalLog = console.log;
  const startedLogs: string[] = [];

  console.log = (...args: any[]) => {
    const line = args.map((a) => String(a)).join(' ');
    if (line.includes('Worker started.')) {
      startedLogs.push(line);
    }
  };

  try {
    svc.start();
    const firstTimer = (svc as any).timer;
    assert.ok(firstTimer, 'First start() should schedule recurring timer');
    assert.equal(startedLogs.length, 1);

    // Calling start() repeatedly with unchanged config must NOT tear down timer or spam logs
    svc.start();
    svc.start();
    assert.equal((svc as any).timer, firstTimer);
    assert.equal(startedLogs.length, 1);

    // Stopping and starting again should schedule a fresh timer
    svc.stop();
    assert.equal((svc as any).timer, null);
    svc.start();
    assert.ok((svc as any).timer);
    assert.equal(startedLogs.length, 2);

    // Updating interval config changes signature -> restarts cleanly
    const currentInterval = svc.getStatus().intervalMinutes;
    const nextInterval = currentInterval === 10 ? 12 : 10;
    svc.updateConfig({ intervalMinutes: nextInterval });
    assert.equal(startedLogs.length, 3);
    assert.equal(svc.getStatus().intervalMinutes, nextInterval);

    // Restore original interval cleanly
    svc.updateConfig({ intervalMinutes: currentInterval });
    svc.stop();
  } finally {
    svc.stop();
    console.log = originalLog;
  }
});
