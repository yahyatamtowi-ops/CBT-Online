import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  DEFAULT_SUPER_ADMIN_EMAIL,
  getAuthorizedSuperAdminEmails,
  verifySuperAdminGoogleIdToken,
} from './googleIdTokenVerifier.ts';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});

const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const TEST_PROJECT_ID = 'test-cbt-project';
const TEST_KID = 'kid-test-001';

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signTestJwt(
  payload: Record<string, unknown>,
  headerOverrides: Record<string, unknown> = {}
): string {
  const header = { alg: 'RS256', typ: 'JWT', kid: TEST_KID, ...headerOverrides };
  const headerB64 = toBase64Url(JSON.stringify(header));
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${payloadB64}`);
  signer.end();
  const signature = signer.sign(privateKey);
  return `${headerB64}.${payloadB64}.${toBase64Url(signature)}`;
}

describe('verifySuperAdminGoogleIdToken (server-side RS256 Firebase ID token verification)', () => {
  const nowSec = 1_800_000_000;
  const basePayload = {
    aud: TEST_PROJECT_ID,
    iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
    sub: 'uid-master-admin-1',
    iat: nowSec - 60,
    auth_time: nowSec - 60,
    exp: nowSec + 3600,
    email: 'Master.Admin@Example.com',
    email_verified: true,
    name: 'Master Admin Pusat',
    picture: 'https://lh3.googleusercontent.com/a/avatar-sample',
  };

  const fetchCerts = async () => ({ [TEST_KID]: PUBLIC_PEM });

  it('parses SUPER_ADMIN_EMAIL allowlist and falls back to default email', () => {
    assert.deepEqual(getAuthorizedSuperAdminEmails(''), [DEFAULT_SUPER_ADMIN_EMAIL]);
    assert.deepEqual(
      getAuthorizedSuperAdminEmails('Admin1@Sch.id, admin2@sch.id; admin1@sch.id'),
      ['admin1@sch.id', 'admin2@sch.id']
    );
  });

  it('accepts a valid RS256 Google ID token for an authorized Super Admin email', async () => {
    const token = signTestJwt(basePayload);
    const res = await verifySuperAdminGoogleIdToken(token, {
      projectId: TEST_PROJECT_ID,
      authorizedEmails: ['master.admin@example.com'],
      nowSec,
      fetchCerts,
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.identity.uid, 'uid-master-admin-1');
      assert.equal(res.identity.email, 'master.admin@example.com');
      assert.equal(res.identity.displayName, 'Master Admin Pusat');
      assert.equal(res.identity.photoUrl, 'https://lh3.googleusercontent.com/a/avatar-sample');
    }
  });

  it('rejects tokens with unauthorized email, unverified email, wrong audience, expiry, or tampered payload', async () => {
    // Unauthorized email -> 403
    const unauthorizedRes = await verifySuperAdminGoogleIdToken(signTestJwt(basePayload), {
      projectId: TEST_PROJECT_ID,
      authorizedEmails: ['other.admin@example.com'],
      nowSec,
      fetchCerts,
    });
    assert.equal(unauthorizedRes.ok, false);
    if (!unauthorizedRes.ok) assert.equal(unauthorizedRes.status, 403);

    // Unverified email -> 403
    const unverifiedRes = await verifySuperAdminGoogleIdToken(
      signTestJwt({ ...basePayload, email_verified: false }),
      {
        projectId: TEST_PROJECT_ID,
        authorizedEmails: ['master.admin@example.com'],
        nowSec,
        fetchCerts,
      }
    );
    assert.equal(unverifiedRes.ok, false);
    if (!unverifiedRes.ok) assert.equal(unverifiedRes.status, 403);

    // Wrong audience -> 401
    const wrongAudRes = await verifySuperAdminGoogleIdToken(
      signTestJwt({ ...basePayload, aud: 'other-project' }),
      {
        projectId: TEST_PROJECT_ID,
        authorizedEmails: ['master.admin@example.com'],
        nowSec,
        fetchCerts,
      }
    );
    assert.equal(wrongAudRes.ok, false);
    if (!wrongAudRes.ok) assert.equal(wrongAudRes.status, 401);

    // Expired token -> 401
    const expiredRes = await verifySuperAdminGoogleIdToken(
      signTestJwt({ ...basePayload, exp: nowSec - 120 }),
      {
        projectId: TEST_PROJECT_ID,
        authorizedEmails: ['master.admin@example.com'],
        nowSec,
        fetchCerts,
      }
    );
    assert.equal(expiredRes.ok, false);
    if (!expiredRes.ok) assert.equal(expiredRes.status, 401);

    // Tampered payload -> 401
    const validToken = signTestJwt(basePayload);
    const [h, , sig] = validToken.split('.');
    const tamperedPayload = toBase64Url(
      JSON.stringify({ ...basePayload, email: 'attacker@evil.com' })
    );
    const tamperedRes = await verifySuperAdminGoogleIdToken(`${h}.${tamperedPayload}.${sig}`, {
      projectId: TEST_PROJECT_ID,
      authorizedEmails: ['attacker@evil.com'],
      nowSec,
      fetchCerts,
    });
    assert.equal(tamperedRes.ok, false);
    if (!tamperedRes.ok) assert.equal(tamperedRes.status, 401);
  });
});
