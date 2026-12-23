import { AsyncLocalStorage } from 'node:async_hooks';
import type { PrismaClient } from '@prisma/client';

const tenantStorage = new AsyncLocalStorage<string>();

export function runWithTenant<T>(tenantId: string, callback: () => T): T {
  return tenantStorage.run(tenantId, callback);
}

export function currentTenantId(): string | undefined {
  return tenantStorage.getStore() || 'default';
}

/**
 * Keeps the existing record API tenant-safe without relying on a tenant ID sent
 * by the browser. Unique record selectors and all read/write filters are bound
 * to the tenant resolved from the verified session.
 */
// Existing route query objects use the pre-tenant compound selector; the proxy
// translates that selector to tenantId_collection_id at runtime.
export function createTenantScopedPrisma(client: PrismaClient): any {
  const scopedDelegate = new Proxy(client.appRecord as object, {
    get(delegate, property, receiver) {
      const value = Reflect.get(delegate, property, receiver);
      if (typeof value !== 'function') return value;

      return (...args: unknown[]) => {
        const tenantId = currentTenantId();
        if (!tenantId) throw new Error('Tenant context is required for application record access.');
        const [rawOptions, ...rest] = args;
        const options = rawOptions && typeof rawOptions === 'object'
          ? { ...(rawOptions as Record<string, unknown>) }
          : {};
        const where = options.where && typeof options.where === 'object'
          ? { ...(options.where as Record<string, unknown>) }
          : {};

        const legacyUnique = where.collection_id;
        if (legacyUnique && typeof legacyUnique === 'object') {
          delete where.collection_id;
          where.tenantId_collection_id = { tenantId, ...(legacyUnique as Record<string, unknown>) };
        } else if (where.tenantId_collection_id && typeof where.tenantId_collection_id === 'object') {
          where.tenantId_collection_id = { tenantId, ...(where.tenantId_collection_id as Record<string, unknown>) };
        }

        if (property === 'create') {
          const data = options.data && typeof options.data === 'object' ? options.data as Record<string, unknown> : {};
          options.data = { ...data, tenantId };
        } else if (property === 'createMany') {
          const data = Array.isArray(options.data) ? options.data : [options.data];
          options.data = data.map((row) => ({ ...(row as Record<string, unknown>), tenantId }));
        } else if (property === 'upsert') {
          const create = options.create && typeof options.create === 'object' ? options.create as Record<string, unknown> : {};
          options.create = { ...create, tenantId };
        }

        if (property !== 'create' && property !== 'createMany') {
          options.where = { ...where, tenantId };
        }
        return Reflect.apply(value, delegate, [options, ...rest]);
      };
    },
  });

  return new Proxy(client, {
    get(target, property, receiver) {
      if (property === 'appRecord') return scopedDelegate;
      if (property === '$transaction') {
        return (operation: unknown, ...options: unknown[]) => {
          const transaction = Reflect.get(target, property, target) as (...args: unknown[]) => unknown;
          if (typeof operation === 'function') {
            return transaction.call(target, (tx: PrismaClient) => (operation as (client: PrismaClient) => unknown)(createTenantScopedPrisma(tx)), ...options);
          }
          return transaction.call(target, operation, ...options);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  }) as any;
}
