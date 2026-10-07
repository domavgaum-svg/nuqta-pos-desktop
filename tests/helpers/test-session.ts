import { AuthenticatedSessionDto } from '../../src/application/identity/session.service.js';

export function createMockAdminSession(userId = 'usr_test_admin', orgId = 'org_default', deviceId = 'HOST-01'): AuthenticatedSessionDto {
  return {
    session: {
      id: 'mock_session_' + Math.random().toString(36).slice(2),
      user_id: userId,
      device_id: deviceId,
      session_token_hash: 'mock_hash',
      started_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      last_seen_at: new Date().toISOString(),
      revoked_at: null,
      status: 'ACTIVE'
    },
    user: {
      id: userId,
      organization_id: orgId,
      username: 'admin',
      display_name: 'Admin Test User',
      pin_hash: null,
      status: 'ACTIVE',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    },
    roles: ['Administrator'],
    permissions: ['*']
  };
}
