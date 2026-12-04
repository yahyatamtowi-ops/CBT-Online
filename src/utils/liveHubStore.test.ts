import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLiveEventToHubState,
  createEmptyLiveHubState,
  getDeltaEventsSince,
  isValidLiveEventPayload,
  normalizeLiveSchoolId,
  toLiveHubSnapshot,
} from './liveHubStore.ts';

test('liveHubStore: applies violation & toilet_request events with monotonic seq and idempotency', () => {
  let state = createEmptyLiveHubState('school-sma-negeri-1-kabun');

  const v1 = applyLiveEventToHubState(
    state,
    {
      eventId: 'evt-v1',
      senderId: 'student-1',
      sentAt: '2026-12-04T09:00:00.000Z',
      schoolId: 'school-sma-negeri-1-kabun',
      kind: 'violation_recorded',
      violation: {
        id: 'vio-1',
        studentName: 'Budi',
        className: 'X-1',
        type: 'Pindah Tab / Keluar Fokus',
        detail: 'Siswa berpindah tab browser',
        timestamp: '2026-12-04T09:00:00.000Z',
      },
    },
    1000
  );
  assert.equal(v1.accepted, true);
  assert.equal(v1.seq, 1);
  state = v1.state;

  // Duplicate eventId must be ignored idempotently
  const dup = applyLiveEventToHubState(
    state,
    {
      eventId: 'evt-v1',
      senderId: 'student-1',
      sentAt: '2026-12-04T09:00:00.000Z',
      schoolId: 'school-sma-negeri-1-kabun',
      kind: 'violation_recorded',
      violation: { id: 'vio-1', studentName: 'Budi', timestamp: '2026-12-04T09:00:00.000Z' },
    },
    1005
  );
  assert.equal(dup.accepted, false);
  assert.equal(dup.seq, 1);
  assert.equal(dup.state.violations.length, 1);

  // Toilet request arrives
  const t1 = applyLiveEventToHubState(
    state,
    {
      eventId: 'evt-t1',
      senderId: 'student-1',
      sentAt: '2026-12-04T09:01:00.000Z',
      schoolId: 'school-sma-negeri-1-kabun',
      kind: 'toilet_request',
      toiletRequest: {
        id: 'tlt-1',
        studentName: 'Budi',
        className: 'X-1',
        status: 'pending',
        requestedAt: '2026-12-04T09:01:00.000Z',
      },
    },
    2000
  );
  assert.equal(t1.accepted, true);
  assert.equal(t1.seq, 2);
  state = t1.state;

  // Proctor confirms toilet request -> advances pending -> confirmed
  const t2 = applyLiveEventToHubState(
    state,
    {
      eventId: 'evt-t2',
      senderId: 'proctor-1',
      sentAt: '2026-12-04T09:01:10.000Z',
      schoolId: 'school-sma-negeri-1-kabun',
      kind: 'toilet_updated',
      toiletRequest: {
        id: 'tlt-1',
        studentName: 'Budi',
        className: 'X-1',
        status: 'confirmed',
        requestedAt: '2026-12-04T09:01:00.000Z',
        confirmedAt: '2026-12-04T09:01:10.000Z',
      },
    },
    3000
  );
  state = t2.state;
  assert.equal(state.toiletRequests[0].status, 'confirmed');

  // Late stale pending packet must NOT regress confirmed -> pending
  const stale = applyLiveEventToHubState(
    state,
    {
      eventId: 'evt-t1-retry',
      senderId: 'student-1',
      sentAt: '2026-12-04T09:01:12.000Z',
      schoolId: 'school-sma-negeri-1-kabun',
      kind: 'toilet_request',
      toiletRequest: {
        id: 'tlt-1',
        studentName: 'Budi',
        className: 'X-1',
        status: 'pending',
        requestedAt: '2026-12-04T09:01:00.000Z',
      },
    },
    3500
  );
  state = stale.state;
  assert.equal(state.toiletRequests[0].status, 'confirmed');

  // Cursor delta query returns only events after seq 1
  const delta = getDeltaEventsSince(state, 1);
  assert.equal(delta.resetRequired, false);
  assert.equal(delta.seq, 4);
  assert.equal(delta.events.length, 3);
  assert.equal(delta.events[0].seq, 2);
  assert.equal(delta.events[0].event.kind, 'toilet_request');

  const snap = toLiveHubSnapshot(state);
  assert.equal(snap.violations.length, 1);
  assert.equal(snap.toiletRequests.length, 1);
});

test('liveHubStore: validates payload and normalizes school IDs safely', () => {
  assert.equal(normalizeLiveSchoolId('School-SMA-1!@#'), 'school-sma-1');
  assert.equal(normalizeLiveSchoolId('__platform__'), '__platform__');
  assert.equal(isValidLiveEventPayload({ eventId: 'e1', kind: 'violation_recorded' }), true);
  assert.equal(isValidLiveEventPayload({ eventId: 'e2', kind: 'platform_updated' }), true);
  assert.equal(isValidLiveEventPayload({ eventId: 'e1', kind: 'invalid_kind' }), false);
  assert.equal(isValidLiveEventPayload(null), false);

  const hub = createEmptyLiveHubState('__platform__');
  const applied = applyLiveEventToHubState(
    hub,
    {
      eventId: 'plat-1',
      senderId: 'server-platform',
      sentAt: '2026-12-04T10:00:00.000Z',
      schoolId: '__platform__',
      kind: 'platform_updated',
      platformChange: 'platform_settings_updated',
    },
    5000
  );
  assert.equal(applied.accepted, true);
  assert.equal(applied.seq, 1);
  const delta = getDeltaEventsSince(applied.state, 0);
  assert.equal(delta.events.length, 1);
  assert.equal(delta.events[0].event.kind, 'platform_updated');
  assert.equal(delta.events[0].event.platformChange, 'platform_settings_updated');
});

