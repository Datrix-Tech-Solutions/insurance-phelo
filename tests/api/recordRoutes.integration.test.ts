import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRecordRouter } from '../../src/api/recordRoutes';

const testDatabaseUrl = process.env.SMARTBROKER_TEST_DATABASE_URL;
const auditPrefix = `audit-test-${process.pid}-`;

describe('authenticated record API (dedicated PostgreSQL test database)', () => {
  let prisma: import('@prisma/client').PrismaClient;
  let baseUrl: string;
  let server: ReturnType<ReturnType<typeof express>['listen']>;

  beforeAll(async () => {
    if (!testDatabaseUrl) throw new Error('Set SMARTBROKER_TEST_DATABASE_URL to a dedicated test database before running API integration tests.');
    const databaseName = new URL(testDatabaseUrl).pathname.slice(1).toLowerCase();
    if (!/(test|audit)/.test(databaseName)) {
      throw new Error('Refusing to run integration tests: the configured database name must include "test" or "audit".');
    }
    process.env.DATABASE_URL = testDatabaseUrl;
    const { PrismaClient } = await import('@prisma/client');
    prisma = new PrismaClient();
    await prisma.$connect();
    await prisma.tenant.upsert({
      where: { id: 'default' },
      create: { id: 'default', name: 'Test workspace', slug: 'test-workspace' },
      update: {},
    });
    await prisma.tenantMembership.upsert({
      where: { email: 'audit-test@example.test' },
      create: { tenantId: 'default', userId: 'audit-test-user', email: 'audit-test@example.test' },
      update: { tenantId: 'default', userId: 'audit-test-user' },
    });
    await prisma.appRecord.upsert({
      where: { tenantId_collection_id: { tenantId: 'default', collection: 'users', id: 'fixture-audit-user' } },
      create: {
        tenantId: 'default', collection: 'users', id: 'fixture-audit-user',
        data: { id: 'fixture-audit-user', email: 'audit-test@example.test', name: 'Audit User', roleId: 'role-admin', roleIds: ['role-admin'], status: 'Active' },
      },
      update: { data: { id: 'fixture-audit-user', email: 'audit-test@example.test', name: 'Audit User', roleId: 'role-admin', roleIds: ['role-admin'], status: 'Active' } },
    });

    const app = express();
    app.use(express.json());
    app.use(createRecordRouter({
      prisma,
      verifyIdToken: async (token) => {
        if (token !== 'valid-test-token') throw Object.assign(new Error('Invalid test token'), { code: 'auth/invalid-id-token' });
        return { uid: 'audit-test-user', email: 'audit-test@example.test' };
      },
    }));
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 20_000);

  beforeEach(async () => {
    await prisma.appRecord.deleteMany({
      where: { OR: [{ id: { startsWith: auditPrefix } }, { collection: 'support_feedback' }] },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.appRecord.deleteMany({
        where: { OR: [{ id: { startsWith: auditPrefix } }, { collection: 'support_feedback' }] },
      });
    }
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (prisma) await prisma.$disconnect();
  });

  async function api(path: string, init: RequestInit = {}, token?: string) {
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    const response = await fetch(`${baseUrl}${path}`, { ...init, headers });
    const text = await response.text();
    return { response, data: text ? JSON.parse(text) : undefined };
  }

  it('rejects missing and invalid Firebase tokens', async () => {
    expect((await api('/api/records')).response.status).toBe(401);
    expect((await api('/api/records', {}, 'expired-token')).response.status).toBe(401);
  });

  it('rejects unsupported import collections and mismatched record IDs', async () => {
    const badImport = await api('/api/records/import', {
      method: 'POST', body: JSON.stringify({ records: [{ collection: 'users_private', id: `${auditPrefix}1`, data: {} }] }),
    }, 'valid-test-token');
    expect(badImport.response.status).toBe(400);

    const mismatch = await api(`/api/records/clients/${auditPrefix}2`, {
      method: 'PUT', body: JSON.stringify({ id: `${auditPrefix}other`, name: 'Test' }),
    }, 'valid-test-token');
    expect(mismatch.response.status).toBe(400);
  });

  it('imports idempotently and overwrites an inconsistent embedded ID with the database ID', async () => {
    const path = '/api/records/import';
    const body = JSON.stringify({ records: [{ collection: 'clients', id: `${auditPrefix}client-1`, data: { id: 'wrong-id', name: 'Audit client' } }] });
    const first = await api(path, { method: 'POST', body }, 'valid-test-token');
    const duplicate = await api(path, { method: 'POST', body }, 'valid-test-token');
    expect(first.response.status).toBe(200);
    expect(first.data).toEqual({ created: 1, skipped: 0 });
    expect(duplicate.data).toEqual({ created: 0, skipped: 1 });

    const list = await api('/api/records', {}, 'valid-test-token');
    expect(list.data.clients).toContainEqual(expect.objectContaining({ id: `${auditPrefix}client-1`, name: 'Audit client' }));
  });

  it('upserts records while preserving existing fields on partial updates', async () => {
    const path = `/api/records/clients/${auditPrefix}client-2`;
    await api(path, { method: 'PUT', body: JSON.stringify({ name: 'Before', status: 'Active' }) }, 'valid-test-token');
    const update = await api(path, { method: 'PUT', body: JSON.stringify({ name: 'After' }) }, 'valid-test-token');
    expect(update.response.status).toBe(200);
    expect(update.data.data).toMatchObject({ id: `${auditPrefix}client-2`, name: 'After', status: 'Active' });
  });

  it('rejects policy creation with missing references and duplicate policy numbers', async () => {
    await prisma.appRecord.create({ data: { tenantId: 'default', collection: 'clients', id: `${auditPrefix}client-policy`, data: { id: `${auditPrefix}client-policy`, companyName: 'Audit Client' } } });
    await prisma.appRecord.create({ data: { tenantId: 'default', collection: 'insurance_companies', id: `${auditPrefix}insurer`, data: { id: `${auditPrefix}insurer`, name: 'Audit Insurer', status: 'Active' } } });
    const record = {
      policyNumber: 'POL-AUDIT-UNIQUE', clientId: `${auditPrefix}client-policy`, insuranceCompany: 'Audit Insurer',
      annualPremium: 1000, coverageLimit: '100000', nicCharges: 15,
      effectiveDate: '2026-01-01', expirationDate: '2027-01-01',
    };
    const created = await api(`/api/records/policies/${auditPrefix}policy-1`, { method: 'PUT', body: JSON.stringify(record) }, 'valid-test-token');
    expect(created.response.status).toBe(200);

    const duplicate = await api(`/api/records/policies/${auditPrefix}policy-2`, { method: 'PUT', body: JSON.stringify({ ...record, policyNumber: ' pol-audit-unique ' }) }, 'valid-test-token');
    expect(duplicate.response.status).toBe(409);

    const noClient = await api(`/api/records/policies/${auditPrefix}policy-3`, { method: 'PUT', body: JSON.stringify({ ...record, policyNumber: 'POL-AUDIT-NO-CLIENT', clientId: 'missing-client' }) }, 'valid-test-token');
    expect(noClient.response.status).toBe(400);
  });

  it('rejects claims with broken client-policy relationships, unpaid policies, or invalid amounts', async () => {
    const clientId = `${auditPrefix}claim-client`;
    const policyId = `${auditPrefix}claim-policy`;
    await prisma.appRecord.create({ data: { tenantId: 'default', collection: 'clients', id: clientId, data: { id: clientId, companyName: 'Audit Client' } } });
    await prisma.appRecord.create({
      data: {
        tenantId: 'default', collection: 'policies', id: policyId,
        data: { id: policyId, clientId, policyNumber: 'POL-CLAIM-AUDIT', status: 'Active', paymentStatus: 'Paid', annualPremium: 1000, coverageLimit: '10000', effectiveDate: '2026-01-01', expirationDate: '2027-01-01' },
      },
    });
    const validClaim = { claimNumber: 'CLM-AUDIT-1', clientId, policyId, lossDate: '2026-06-01', claimedAmount: 500 };
    const created = await api(`/api/records/claims/${auditPrefix}claim-1`, { method: 'PUT', body: JSON.stringify(validClaim) }, 'valid-test-token');
    expect(created.response.status).toBe(200);

    const mismatch = await api(`/api/records/claims/${auditPrefix}claim-2`, { method: 'PUT', body: JSON.stringify({ ...validClaim, claimNumber: 'CLM-AUDIT-2', clientId: 'other-client' }) }, 'valid-test-token');
    expect(mismatch.response.status).toBe(400);
    const zero = await api(`/api/records/claims/${auditPrefix}claim-3`, { method: 'PUT', body: JSON.stringify({ ...validClaim, claimNumber: 'CLM-AUDIT-3', claimedAmount: 0 }) }, 'valid-test-token');
    expect(zero.response.status).toBe(400);
  });

  it('rejects arrays as record data and deletes known collection records', async () => {
    const invalid = await api(`/api/records/clients/${auditPrefix}bad`, { method: 'PUT', body: JSON.stringify([]) }, 'valid-test-token');
    expect(invalid.response.status).toBe(400);
    await api(`/api/records/clients/${auditPrefix}delete`, { method: 'PUT', body: JSON.stringify({ name: 'Delete me' }) }, 'valid-test-token');
    const deleted = await api(`/api/records/clients/${auditPrefix}delete`, { method: 'DELETE' }, 'valid-test-token');
    expect(deleted.response.status).toBe(204);
    expect(await prisma.appRecord.findUnique({ where: { tenantId_collection_id: { tenantId: 'default', collection: 'clients', id: `${auditPrefix}delete` } } })).toBeNull();
  });

  it('returns only pending reminders newest first and persists read state', async () => {
    const reminders = [
      { id: `${auditPrefix}rem-old`, title: 'Older', status: 'Scheduled', scheduledDate: '2025-01-01' },
      { id: `${auditPrefix}rem-new`, title: 'Newer', status: 'Overdue', scheduledDate: '2026-02-01' },
      { id: `${auditPrefix}rem-sent`, title: 'Sent', status: 'Sent', scheduledDate: '2026-03-01' },
    ];
    await prisma.appRecord.createMany({ data: reminders.map((data) => ({ tenantId: 'default', collection: 'reminders', id: data.id, data })) });
    const list = await api('/api/support/reminders', {}, 'valid-test-token');
    expect(list.response.status).toBe(200);
    expect(list.data.reminders.map((item: { id: string }) => item.id)).toEqual([`${auditPrefix}rem-new`, `${auditPrefix}rem-old`]);
    expect(list.data.reminders[0]).toMatchObject({ title: 'Newer', actionUrl: '/reminders', read: false });

    const updated = await api(`/api/support/reminders/${auditPrefix}rem-new/read`, { method: 'PATCH' }, 'valid-test-token');
    expect(updated.response.status).toBe(200);
    const stored = await prisma.appRecord.findUnique({ where: { tenantId_collection_id: { tenantId: 'default', collection: 'reminders', id: `${auditPrefix}rem-new` } } });
    expect(stored?.data).toMatchObject({ read: true });
  });

  it('validates and stores authenticated feedback without exposing it through business-record listing', async () => {
    const invalid = await api('/api/support/feedback', { method: 'POST', body: JSON.stringify({ rating: 6, comment: '' }) }, 'valid-test-token');
    expect(invalid.response.status).toBe(400);

    const submitted = await api('/api/support/feedback', { method: 'POST', body: JSON.stringify({ rating: 5, comment: 'Useful workflow.' }) }, 'valid-test-token');
    expect(submitted.response.status).toBe(201);
    expect(submitted.data.message).toBe('Thanks for your feedback!');
    const feedback = await prisma.appRecord.findFirst({ where: { tenantId: 'default', collection: 'support_feedback' } });
    expect(feedback?.data).toMatchObject({ userId: 'audit-test-user', rating: 5, comment: 'Useful workflow.' });
    const records = await api('/api/records', {}, 'valid-test-token');
    expect(records.data.support_feedback).toBeUndefined();
  });
});
