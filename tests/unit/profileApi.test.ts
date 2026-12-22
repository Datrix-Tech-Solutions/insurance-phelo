import { beforeEach, describe, expect, it } from 'vitest';
import { createRecordRouter } from '../../src/api/recordRoutes';

type StoredRecord = { tenantId: string; collection: string; id: string; data: Record<string, unknown> };
const records = new Map<string, StoredRecord>();
const key = (collection: string, id: string) => `${collection}:${id}`;
const prisma = {
  appRecord: {
    findMany: async ({ where }: { where?: { tenantId?: string; collection?: string | { in?: string[] } } } = {}) => {
      const requested = where?.collection;
      const allowed = typeof requested === 'string' ? [requested] : requested?.in;
      return [...records.values()].filter((record) => (!where?.tenantId || record.tenantId === where.tenantId) && (!allowed || allowed.includes(record.collection)));
    },
    findUnique: async ({ where }: { where: { tenantId_collection_id: { tenantId: string; collection: string; id: string } } }) => {
      const { collection, id } = where.tenantId_collection_id;
      return records.get(key(collection, id)) || null;
    },
    update: async ({ where, data }: { where: { tenantId_collection_id: { tenantId: string; collection: string; id: string } }; data: { data: Record<string, unknown> } }) => {
      const { collection, id } = where.tenantId_collection_id;
      const record = records.get(key(collection, id));
      if (!record) throw new Error('record not found');
      const updated = { ...record, data: data.data };
      records.set(key(collection, id), updated);
      return updated;
    },
  },
  tenantMembership: {
    findUnique: async () => ({ id: 'membership-avery', tenantId: 'default', userId: 'uid-avery', email: 'avery@example.com' }),
  },
};

describe('self-service profile API', () => {
  const router = createRecordRouter({
    prisma: prisma as never,
    verifyIdToken: async (token) => {
      if (token !== 'valid-profile-token') throw Object.assign(new Error('Invalid token'), { code: 'auth/invalid-id-token' });
      return { uid: 'uid-avery', email: 'avery@example.com' };
    },
  });

  beforeEach(() => {
    records.clear();
    records.set(key('users', 'user-avery'), {
      tenantId: 'default', collection: 'users', id: 'user-avery',
      data: { id: 'user-avery', name: 'Avery Broker', email: 'avery@example.com', roleId: 'claims', roleIds: ['claims'], roleName: 'Claims Specialist', department: 'Claims', status: 'Active', customPermissions: [] },
    });
    records.set(key('users', 'user-other'), {
      tenantId: 'default', collection: 'users', id: 'user-other',
      data: { id: 'user-other', name: 'Other User', email: 'other@example.com', roleId: 'claims', status: 'Active' },
    });
    records.set(key('roles', 'claims'), { tenantId: 'default', collection: 'roles', id: 'claims', data: { id: 'claims', name: 'Claims Specialist', permissions: ['read_claims'] } });
    records.set(key('role_audit_logs', 'self-event'), { tenantId: 'default', collection: 'role_audit_logs', id: 'self-event', data: { id: 'self-event', timestamp: '2026-01-01T10:00:00.000Z', user: 'avery@example.com', role: 'Claims Specialist', module: 'Claims', resourceId: 'claim-1', action: 'Claim Viewed', status: 'Success' } });
    records.set(key('role_audit_logs', 'other-event'), { tenantId: 'default', collection: 'role_audit_logs', id: 'other-event', data: { id: 'other-event', timestamp: '2026-01-01T11:00:00.000Z', user: 'other@example.com', role: 'Claims Specialist', module: 'Claims', resourceId: 'claim-2', action: 'Claim Viewed', status: 'Success' } });
  });

  const api = async (path: string, method: 'GET' | 'PATCH', body?: Record<string, unknown>) => {
    const layers = (router as any).stack as Array<any>;
    const route = layers.find((layer) => layer.route?.path === path && layer.route.methods[method.toLowerCase()])?.route;
    if (!route) throw new Error(`Route not found: ${method} ${path}`);
    const req = {
      body,
      params: {},
      headers: { authorization: 'Bearer valid-profile-token' },
      header(name: string) { return this.headers[name.toLowerCase()]; },
    };
    const res = {
      statusCode: 200,
      data: undefined as unknown,
      status(code: number) { this.statusCode = code; return this; },
      json(value: unknown) { this.data = value; return this; },
    };
    for (const layer of route.stack) {
      let continued = false;
      await layer.handle(req, res, () => { continued = true; });
      if (!continued) break;
    }
    return { response: { status: res.statusCode }, data: res.data as any };
  };

  it('updates only the signed-in user name and protects role and account fields', async () => {
    const result = await api('/api/profile', 'PATCH', { name: 'Avery Updated', roleId: 'role-admin', status: 'Suspended' });
    expect(result.response.status).toBe(200);
    expect(result.data).toEqual({ success: true, name: 'Avery Updated' });
    expect(records.get(key('users', 'user-avery'))?.data).toMatchObject({ name: 'Avery Updated', roleId: 'claims', status: 'Active', email: 'avery@example.com' });
  });

  it('rejects an empty profile name', async () => {
    const result = await api('/api/profile', 'PATCH', { name: '  ' });
    expect(result.response.status).toBe(400);
  });

  it('returns activity only for the signed-in user', async () => {
    const result = await api('/api/profile/activity', 'GET');
    expect(result.response.status).toBe(200);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe('self-event');
  });
});
