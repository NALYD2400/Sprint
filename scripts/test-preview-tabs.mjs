import test from 'node:test';
import assert from 'node:assert/strict';
import { initialPreviewSelection, syncPreviewTabs } from '../src/screens/preview/previewTabs.js';

test('keeps explicitly opened tabs and removes deleted servers without auto-adding running ones', () => {
  const servers = [{ id: 'one', state: 'running' }, { id: 'two', state: 'running' }, { id: 'three', state: 'stopped' }];
  assert.deepEqual(syncPreviewTabs(['three', 'one', 'deleted'], servers), ['three', 'one']);
});

test('starts with no preview tabs when nothing was explicitly opened, even if servers are running', () => {
  const servers = [{ id: 'live', state: 'running' }, { id: 'idle', state: 'stopped' }];
  assert.deepEqual(initialPreviewSelection(servers, { savedServerId: 'live' }), { serverId: null, openIds: [] });
  assert.deepEqual(initialPreviewSelection(servers, { savedServerId: 'idle', savedOpenIds: [] }), { serverId: null, openIds: [] });
});

test('keeps an explicitly opened tab across reload without injecting other running servers', () => {
  const servers = [{ id: 'idle', state: 'stopped' }, { id: 'live', state: 'running' }];
  assert.deepEqual(
    initialPreviewSelection(servers, { savedServerId: 'idle', savedOpenIds: ['idle'] }),
    { serverId: 'idle', openIds: ['idle'] },
  );
});

test('opens a requested project even when its server is stopped', () => {
  const servers = [{ id: 'idle', state: 'stopped' }];
  assert.deepEqual(
    initialPreviewSelection(servers, { initialServerId: 'idle', savedOpenIds: [] }),
    { serverId: 'idle', openIds: ['idle'] },
  );
});
