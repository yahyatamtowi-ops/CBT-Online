/**
 * Static & Structural Verification Suite for Hybrid Sync Signal Firestore Rules.
 * Validates the Dirty Dozen attack matrix invariants against `firestore.rules`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');

test('firestore.rules enforces global default deny and restricts access strictly to sync_signals/global', () => {
  const src = fs.readFileSync(rulesPath, 'utf-8');

  // Pillar 0: Default Deny
  assert.match(src, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // Legacy data collections must no longer have rules (all primary data moved to Cloud SQL)
  assert.doesNotMatch(src, /match \/cbt_snapshots\//);
  assert.doesNotMatch(src, /match \/school_portal\//);
  assert.doesNotMatch(src, /match \/admins\//);

  // Sync signal collection match
  assert.match(src, /match \/sync_signals\/\{signalId\}/);

  // Anti-enumeration & Anti-deletion
  assert.match(src, /allow list:\s*if false;/);
  assert.match(src, /allow delete:\s*if false;/);

  // Strict deterministic doc ID
  assert.match(src, /signalId == 'global'/);

  // Authenticated writes only
  assert.match(src, /allow create:\s*if isSignedIn\(\)/);
  assert.match(src, /allow update:\s*if isSignedIn\(\)/);

  // Strict schema & timestamp integrity
  assert.match(src, /data\.keys\(\)\.hasAll\(\['last_updated', 'updated_by'\]\)/);
  assert.match(src, /data\.keys\(\)\.hasOnly\(\['last_updated', 'updated_by'\]\)/);
  assert.match(src, /data\.last_updated == request\.time/);
  assert.match(src, /deviceId\.size\(\) >= 8/);
  assert.match(src, /deviceId\.size\(\) <= 64/);
});
