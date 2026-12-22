import { randomUUID } from 'crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Prisma, PrismaClient } from '@prisma/client';
import { DATABASE_COLLECTIONS, DATABASE_IMPORT_BATCH_SIZE } from '../recordCollections';
import { createSupabaseAuthMiddleware } from './auth';
import type { AuthenticatedRequest, AuthIdentity, VerifyAccessToken } from './auth';
import { validateClaimEntry, validatePolicyEntry } from '../utils/workflowValidation';
import { getCollectedPremium } from '../utils/policyFinancials';
import { INITIAL_ROLES } from '../mockData';
import { createTenantScopedPrisma, runWithTenant } from './tenantScope';
type RecordDatabase = PrismaClient;

interface RecordRouterDependencies {
  prisma: RecordDatabase;
  verifyAccessToken?: VerifyAccessToken;
  verifyIdToken?: VerifyAccessToken;
}

const allowedCollections = new Set<string>(DATABASE_COLLECTIONS);
const isRecordData = (value: unknown): value is Prisma.InputJsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const moduleForCollection: Record<string, string> = {
  clients: 'Clients', policies: 'Policies', claims: 'Claims', users: 'Team', roles: 'System Configuration',
  insurance_companies: 'System Configuration', risk_categories: 'System Configuration',
  risk_types: 'System Configuration', currencies: 'System Configuration', branches: 'System Configuration',
  tax_settings: 'System Configuration', documents: 'Documents', reminders: 'Reminders',
  claim_statuses: 'System Configuration',
  notifications: 'Notifications', prospects: 'Business Development', campaigns: 'Business Development',
  transactions: 'Accounts & Finance', mail: 'Communications', messages: 'Communications',
};

type AppAccess = {
  userId?: string;
  email: string;
  roleIds: string[];
  permissions: Set<string>;
  bootstrap: boolean;
  selfUser: Record<string, unknown> | null;
};
interface AppAccessRequest extends AuthenticatedRequest { appAccess?: AppAccess; tenantId?: string }

const permissionForCollection = (collection: string, action: 'read' | 'create' | 'update' | 'delete'): string | null => {
  const base: Record<string, string> = {
    clients: 'clients', policies: 'policies', claims: 'claims', prospects: 'marketing', campaigns: 'marketing',
    transactions: 'accounts', roles: 'settings', users: 'settings', role_audit_logs: 'settings',
    insurance_companies: 'settings', risk_categories: 'settings', risk_types: 'settings', currencies: 'settings',
    branches: 'settings', tax_settings: 'settings', claim_statuses: 'settings', documents: 'policies',
  };
  const feature = base[collection];
  return feature ? `${action}_${feature}` : null;
};

export function createRecordRouter({ prisma, verifyAccessToken, verifyIdToken }: RecordRouterDependencies) {
  const router = Router();
  const db = createTenantScopedPrisma(prisma);

  const requireAuth = createSupabaseAuthMiddleware(verifyAccessToken || verifyIdToken || (async () => { throw new Error('Token verification is not configured.'); }));

  const requirePermission = (permission: string) => (req: Request, res: Response, next: NextFunction) => {
    const access = (req as AppAccessRequest).appAccess;
    if (access?.bootstrap || access?.permissions.has(permission)) return next();
    return res.status(403).json({ code: 'PERMISSION_DENIED', error: `Your role does not allow ${permission.replace('_', ' ')}.` });
  };

  const requireActiveAppAccount = async (req: Request, res: Response, next: NextFunction) => {
    const identity = (req as AuthenticatedRequest).authUser;
    if (!identity) return res.status(401).json({ error: 'Authentication is required.' });
    try {
      const email = (identity.email || '').trim().toLowerCase();
      let membership = await prisma.tenantMembership.findUnique({ where: { userId: identity.uid } });
      if (!membership && email) {
        membership = await prisma.tenantMembership.findUnique({ where: { email } });
        if (membership && membership.userId && membership.userId !== identity.uid) {
          return res.status(403).json({ code: 'ACCOUNT_NOT_PROVISIONED', error: 'This workspace invitation is already linked to another sign-in.' });
        }
        if (membership && !membership.userId) {
          await prisma.tenantMembership.updateMany({ where: { id: membership.id, userId: null }, data: { userId: identity.uid } });
          membership = await prisma.tenantMembership.findUnique({ where: { email } });
          if (!membership || membership.userId !== identity.uid) {
            return res.status(403).json({ code: 'ACCOUNT_NOT_PROVISIONED', error: 'This workspace invitation has already been accepted by another sign-in.' });
          }
        }
      }

      // Keep pre-migration users in the original tenant. The identity comes from
      // Supabase, and only an exact verified email match can claim this membership.
      if (!membership && email) {
        const legacyUsers = await prisma.appRecord.findMany({ where: { tenantId: 'default', collection: 'users' } });
        const legacyUser = legacyUsers.find((record) => isRecordData(record.data)
          && typeof record.data.email === 'string'
          && record.data.email.trim().toLowerCase() === email);
        if (legacyUser) {
          membership = await prisma.tenantMembership.create({
            data: { tenantId: 'default', userId: identity.uid, email },
          });
        }
      }

      if (!membership) {
        return res.status(403).json({ code: 'TENANT_REQUIRED', error: 'Create a workspace or accept an invitation to continue.' });
      }
      if (email && membership.email !== email) {
        return res.status(403).json({ code: 'ACCOUNT_NOT_PROVISIONED', error: 'This verified sign-in email does not match the workspace invitation.' });
      }

      const appRequest = req as AppAccessRequest;
      appRequest.tenantId = membership.tenantId;
      return runWithTenant(membership.tenantId, async () => {
        const [userRecords, roleRecords] = await Promise.all([
          db.appRecord.findMany({ where: { collection: 'users' } }),
          db.appRecord.findMany({ where: { collection: 'roles' } }),
        ]);
        const userRecord = userRecords.find((record) => isRecordData(record.data)
          && typeof record.data.email === 'string'
          && record.data.email.trim().toLowerCase() === email);
        if (!userRecord) {
          return res.status(403).json({ code: 'ACCOUNT_NOT_PROVISIONED', error: 'This account has not been invited to this InsurePhelo workspace.' });
        }

        const userData = userRecord.data as Record<string, unknown>;
        if (userData.status === 'Suspended') {
          return res.status(403).json({ code: 'ACCOUNT_DISABLED', error: 'This InsurePhelo account is suspended. Contact your administrator.' });
        }

        const rolesById = new Map<string, { id: string; data: unknown }>(
          INITIAL_ROLES.map((role) => [role.id, { id: role.id, data: role }]),
        );
        for (const role of roleRecords) rolesById.set(role.id, role);
        const roleIds = Array.isArray(userData.roleIds)
          ? userData.roleIds.filter((value): value is string => typeof value === 'string')
          : typeof userData.roleId === 'string' && userData.roleId ? [userData.roleId] : [];
        const assignedPermissions = [...rolesById.values()]
          .flatMap((role) => roleIds.includes(role.id) && isRecordData(role.data) && Array.isArray(role.data.permissions) ? role.data.permissions : [])
          .filter((permission): permission is string => typeof permission === 'string');
        const customPermissions = Array.isArray(userData.customPermissions)
          ? userData.customPermissions.filter((permission): permission is string => typeof permission === 'string')
          : [];

        if (userData.status === 'Pending Invite') {
          await db.appRecord.update({
            where: { collection_id: { collection: 'users', id: userRecord.id } },
            data: { data: { ...userData, status: 'Active', inviteAcceptedAt: new Date().toISOString() } },
          });
          userData.status = 'Active';
        }

        appRequest.appAccess = {
          userId: userRecord.id,
          email: identity.email || identity.uid,
          roleIds,
          permissions: new Set(customPermissions.length ? customPermissions : assignedPermissions),
          bootstrap: false,
          selfUser: userData,
        };
        return next();
      });
    } catch (error) {
      console.error('Failed to resolve InsurePhelo account access:', error);
      return res.status(503).json({ error: 'Unable to verify your InsurePhelo access right now.' });
    }
  };

  router.post('/api/tenants', requireAuth, async (req, res) => {
    const identity = (req as AuthenticatedRequest).authUser;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = (identity?.email || '').trim().toLowerCase();
    if (!identity || !email) return res.status(400).json({ error: 'A verified email address is required to create a workspace.' });
    if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Workspace name must be between 2 and 80 characters.' });

    try {
      const existing = await prisma.tenantMembership.findFirst({ where: { OR: [{ userId: identity.uid }, { email }] } });
      if (existing) return res.status(409).json({ code: 'TENANT_ALREADY_ASSIGNED', error: 'This account already belongs to a workspace. Ask its administrator to invite you there.' });

      const tenantId = randomUUID();
      const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'workspace';
      const slug = `${slugBase}-${tenantId.slice(0, 8)}`;
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 80) : '';
      await prisma.$transaction(async (tx) => {
        await tx.tenant.create({ data: { id: tenantId, name, slug } });
        await tx.tenantMembership.create({ data: { tenantId, userId: identity.uid, email } });
        await tx.appRecord.create({
          data: {
            tenantId,
            collection: 'users',
            id: identity.uid,
            data: {
              id: identity.uid,
              name: displayName || email.split('@')[0],
              email,
              roleId: 'role-admin',
              roleIds: ['role-admin'],
              roleName: 'Broker Admin',
              department: 'Administration',
              status: 'Active',
              lastActive: 'Just now',
            },
          },
        });
      });
      return res.status(201).json({ success: true, tenant: { id: tenantId, name, slug } });
    } catch (error) {
      console.error('Failed to create InsurePhelo workspace:', error);
      return res.status(500).json({ error: 'Could not create the workspace. Please try again.' });
    }
  });

  router.post('/api/auth/invite', requireAuth, requireActiveAppAccount, requirePermission('create_settings'), async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseUrl = process.env.SUPABASE_URL;
    if (!serviceRoleKey || !supabaseUrl) return res.status(503).json({ error: 'Team invitations are not configured on the server.' });
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });

    try {
      const tenantId = (req as AppAccessRequest).tenantId;
      if (!tenantId) return res.status(403).json({ error: 'A workspace is required to invite users.' });
      const membership = await prisma.tenantMembership.findUnique({ where: { email } });
      if (membership && membership.tenantId !== tenantId) {
        return res.status(409).json({ error: 'This email already belongs to another workspace.' });
      }
      if (membership?.userId) return res.status(409).json({ error: 'This user is already a workspace member.' });

      const pendingMembership = membership || await prisma.tenantMembership.create({ data: { tenantId, email } });
      const response = await fetch(`${supabaseUrl}/auth/v1/invite`, {
        method: 'POST',
        headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, data: { tenantId }, redirect_to: process.env.APP_URL || process.env.RENDER_EXTERNAL_URL }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (!membership) await prisma.tenantMembership.delete({ where: { id: pendingMembership.id } }).catch(() => undefined);
        return res.status(response.status).json({ error: result.msg || result.message || 'Could not invite this user.' });
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('Supabase workspace invitation failed:', error);
      return res.status(503).json({ error: 'The workspace invitation service is unavailable.' });
    }
  });

  const requireCollectionPermission = (action: 'create' | 'update' | 'delete') => (req: Request, res: Response, next: NextFunction) => {
    const collection = req.params.collection || '';
    const permission = permissionForCollection(collection, action);
    if (!permission) return next();
    return requirePermission(permission)(req, res, next);
  };

  const recordAudit = async (identity: AuthIdentity | undefined, module: string, resourceId: string, action: string, status: 'Success' | 'Failed') => {
    if (!identity || module === 'Audit Trail' || module === 'Team' || /role assignment|user roles assigned|role members assigned/i.test(action)) return;
    try {
      const accessRecords = await db.appRecord.findMany({ where: { collection: { in: ['users', 'roles'] } } });
      const actor = accessRecords.find((record) => record.collection === 'users' && isRecordData(record.data) && typeof record.data.email === 'string' && record.data.email.toLowerCase() === (identity.email || '').toLowerCase());
      const actorData = isRecordData(actor?.data) ? actor.data : {};
      const assignedIds = Array.isArray(actorData.roleIds) ? actorData.roleIds.filter((value): value is string => typeof value === 'string') : typeof actorData.roleId === 'string' ? [actorData.roleId] : [];
      const roleNames = accessRecords.filter((record) => record.collection === 'roles' && assignedIds.includes(record.id) && isRecordData(record.data)).map((record) => String((record.data as Record<string, unknown>).name || '')).filter(Boolean);
      const role = typeof actorData.roleName === 'string' && actorData.roleName ? actorData.roleName : roleNames.join(', ') || 'Unassigned';
      const id = randomUUID();
      await db.appRecord.create({
        data: {
          collection: 'role_audit_logs', id,
          data: { id, timestamp: new Date().toISOString(), user: identity.email || identity.uid, role, module, resourceId, action, status },
        },
      });
    } catch (error) {
      console.error('Failed to record system audit event:', error);
    }
  };

  /**
   * TAX RATE HISTORY
   *
   * History is stored separately from the system audit trail.
   * The server controls the effective date, changed-at timestamp,
   * and identity of the person making the change.
   */

  const taxRateTypes = ['wht', 'vat'] as const;
  type TaxRateType = (typeof taxRateTypes)[number];

  const getTaxRateField = (type: TaxRateType) =>
    type === 'wht' ? 'withholdingTaxPercentage' : 'vatPercentage';

  const isTaxRateType = (value: string): value is TaxRateType =>
    taxRateTypes.includes(value as TaxRateType);

  // Retrieve WHT or VAT history.
  router.get(
    '/api/tax-rates/:type/history',
    requireAuth,
    requireActiveAppAccount,
    requirePermission('read_settings'),
    async (req, res) => {
      const type = req.params.type;

      if (!isTaxRateType(type)) {
        return res.status(400).json({ error: 'Invalid tax rate type.' });
      }

      try {
        const records = await db.appRecord.findMany({
          where: { collection: 'tax_rate_history' },
          orderBy: { createdAt: 'desc' },
        });

        const entries = records
          .filter((record) => isRecordData(record.data))
          .map((record) => ({
            id: record.id,
            data: record.data as Record<string, unknown>,
            createdAt: record.createdAt,
          }))
          .filter(({ data }) => data.taxType === type)
          .sort((a, b) => {
            const dateA = new Date(
              String(a.data.changedAt || a.createdAt),
            ).getTime();

            const dateB = new Date(
              String(b.data.changedAt || b.createdAt),
            ).getTime();

            return dateB - dateA;
          });

        const history = entries.map(({ id, data }, index) => ({
          id,
          taxType: type,
          percentage: Number(data.percentage),
          effectiveDate: String(data.effectiveDate || ''),
          changedBy: String(data.changedBy || 'Unknown'),
          changedAt: String(data.changedAt || ''),
          status: index === 0 ? 'Active' : 'Expired',
        }));

        return res.json(history);
      } catch (error) {
        console.error(`Failed to load ${type.toUpperCase()} rate history:`, error);
        return res.status(500).json({
          error: 'Could not load tax rate history.',
        });
      }
    },
  );

  // Save a WHT or VAT rate and create its history entry.
  router.post(
    '/api/tax-rates/:type',
    requireAuth,
    requireActiveAppAccount,
    requirePermission('update_settings'),
    async (req, res) => {
      const identity = (req as AuthenticatedRequest).authUser;
      const access = (req as AppAccessRequest).appAccess;
      const type = req.params.type;

      if (!isTaxRateType(type)) {
        return res.status(400).json({ error: 'Invalid tax rate type.' });
      }

      const percentage = Number(req.body?.percentage);
      const effectiveDateInput = req.body?.effectiveDate;
      const effectiveDate = typeof effectiveDateInput === 'string' ? effectiveDateInput : '';

      if (
        !Number.isFinite(percentage) ||
        percentage < 0 ||
        percentage > 100
      ) {
        return res.status(400).json({
          error: 'Tax rate must be a number between 0 and 100.',
        });
      }

      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) || Number.isNaN(Date.parse(`${effectiveDate}T00:00:00Z`))) {
        return res.status(400).json({ error: 'Enter a valid effective date.' });
      }

      if (!identity) {
        return res.status(401).json({
          error: 'Authentication is required.',
        });
      }

      const field = getTaxRateField(type);
      const now = new Date();
      const timestamp = now.toISOString();

      // Prefer the name on the provisioned account, with the verified
      // Verified account email as a fallback.
      const changedBy =
        typeof access?.selfUser?.name === 'string' &&
        access.selfUser.name.trim()
          ? access.selfUser.name.trim()
          : identity.email || identity.uid;

      try {
        const result = await db.$transaction(async (tx: any) => {
          const settingsRecords = await tx.appRecord.findMany({
            where: { collection: 'tax_settings' },
          });

          // There should normally be one tax settings record.
          // Prefer "default" if it exists; otherwise preserve the
          // existing record ID rather than creating a second settings record.
          const settingsRecord =
            settingsRecords.find((record) => record.id === 'default') ||
            settingsRecords[0];

          const existingSettings = isRecordData(settingsRecord?.data)
            ? settingsRecord.data
            : {};

          const currentPercentage = Number(existingSettings[field] ?? 0);
          const effectiveDateField = type === 'wht' ? 'withholdingTaxEffectiveDate' : 'vatEffectiveDate';
          const currentEffectiveDate = String(existingSettings[effectiveDateField] || '');

          // Skip only when both the rate and its effective date are unchanged.
          if (
          settingsRecord &&
          field in existingSettings &&
          Number.isFinite(currentPercentage) &&
          currentPercentage === percentage &&
          currentEffectiveDate === effectiveDate
          ) {
            return {
              changed: false,
              percentage,
              effectiveDate,
            };
          }

          const historyId = randomUUID();

          const historyData = {
            id: historyId,
            taxType: type,
            percentage,
            effectiveDate,
            changedBy,
            changedAt: timestamp,
          };

          // Remove legacy schedules so the settings record no longer
          // retains scheduled-rate configuration.
          const {
            withholdingTaxSchedule: _oldWhtSchedule,
            vatSchedule: _oldVatSchedule,
            ...settingsWithoutSchedules
          } = existingSettings;

          const updatedSettings: Record<string, unknown> = {
            ...settingsWithoutSchedules,
            [field]: percentage,
            [effectiveDateField]: effectiveDate,
            lastUpdated: timestamp,
          };

          // Keep the existing VAT compatibility field in sync.
          if (type === 'vat') {
            updatedSettings.graTaxPercentage = percentage;
          }

          if (settingsRecord) {
            await tx.appRecord.update({
              where: {
                collection_id: {
                  collection: 'tax_settings',
                  id: settingsRecord.id,
                },
              },
              data: {
                data: updatedSettings as Prisma.InputJsonObject,
              },
            });
          } else {
            await tx.appRecord.create({
              data: {
                collection: 'tax_settings',
                id: 'default',
                data: {
                  id: 'default',
                  ...updatedSettings,
                } as Prisma.InputJsonObject,
              },
            });
          }

          // Store the history entry in the same transaction as the
          // settings update. Either both writes succeed or neither does.
          await tx.appRecord.create({
            data: {
              collection: 'tax_rate_history',
              id: historyId,
              data: historyData as Prisma.InputJsonObject,
            },
          });

          return {
            changed: true,
            percentage,
            effectiveDate,
            historyId,
          };
        });

        if (result.changed) {
          await recordAudit(
            identity,
            'System Configuration',
            result.historyId || type,
            `${type.toUpperCase()} Rate Updated to ${percentage}%`,
            'Success',
          );
        }

        return res.json({
          success: true,
          changed: result.changed,
          percentage: result.percentage,
          effectiveDate: result.effectiveDate || effectiveDate,
        });
      } catch (error) {
        await recordAudit(
          identity,
          'System Configuration',
          type,
          `${type.toUpperCase()} Rate Update Failed`,
          'Failed',
        );

        console.error(`Failed to save ${type.toUpperCase()} rate:`, error);

        return res.status(500).json({
          error: 'Failed to save the tax rate. Your previous rate has been preserved.',
        });
      }
    },
  );


  router.patch('/api/profile', requireAuth, requireActiveAppAccount, async (req, res) => {
    const access = (req as AppAccessRequest).appAccess;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!access?.userId) return res.status(403).json({ error: 'A provisioned InsurePhelo account is required to edit this profile.' });
    if (!name || name.length > 80) return res.status(400).json({ error: 'Enter a name between 1 and 80 characters.' });
    try {
      const where = { collection_id: { collection: 'users', id: access.userId } };
      const existing = await db.appRecord.findUnique({ where });
      if (!existing || !isRecordData(existing.data)) return res.status(404).json({ error: 'Profile not found.' });
      const updated = { ...existing.data, name };
      await db.appRecord.update({ where, data: { data: updated } });
      return res.json({ success: true, name });
    } catch (error) {
      console.error('Failed to update current user profile:', error);
      return res.status(500).json({ error: 'Could not save profile changes.' });
    }
  });

  router.get('/api/profile/activity', requireAuth, requireActiveAppAccount, async (req, res) => {
    const identity = (req as AuthenticatedRequest).authUser;
    if (!identity?.email) return res.json([]);
    try {
      const records = await db.appRecord.findMany({ where: { collection: 'role_audit_logs' }, orderBy: { createdAt: 'desc' } });
      const entries = records
        .map((record) => record.data)
        .filter((entry) => isRecordData(entry)
          && typeof entry.user === 'string'
          && entry.user.trim().toLowerCase() === identity.email?.trim().toLowerCase())
        .map((entry) => entry as Prisma.InputJsonObject)
        .slice(0, 30);
      return res.json(entries);
    } catch (error) {
      console.error('Failed to load current user activity:', error);
      return res.status(500).json({ error: 'Could not load profile activity.' });
    }
  });

  router.get('/api/audit', requireAuth, requireActiveAppAccount, requirePermission('read_settings'), async (_req, res) => {
    try {
      const records = await db.appRecord.findMany({ where: { collection: 'role_audit_logs' }, orderBy: { createdAt: 'desc' } });
      const entries = records.map((record) => record.data).filter((entry) => {
        if (!isRecordData(entry) || typeof entry.action !== 'string') return true;
        return entry.module !== 'Team' && !/role assignment|user roles assigned|role members assigned/i.test(entry.action);
      });
      return res.json(entries);
    } catch (error) {
      console.error('Failed to load system audit trail:', error);
      return res.status(500).json({ error: 'Failed to load the audit trail.' });
    }
  });

  router.get('/api/records', requireAuth, requireActiveAppAccount, async (req, res) => {
    try {
      const access = (req as AppAccessRequest).appAccess;
      const storedRecords = await db.appRecord.findMany({
        where: { collection: { in: [...DATABASE_COLLECTIONS] } },
        orderBy: [{ collection: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
      });
      const records = storedRecords.map((record) => ({ collection: record.collection, id: record.id, data: record.data }));
      const storedRoleIds = new Set(records.filter((record) => record.collection === 'roles').map((record) => record.id));
      records.push(...INITIAL_ROLES.filter((role) => !storedRoleIds.has(role.id)).map((role) => ({ collection: 'roles', id: role.id, data: role as unknown as Prisma.JsonValue })));
      const grouped: Record<string, unknown[]> = {};
      for (const record of records) {
        const permission = permissionForCollection(record.collection, 'read');
        if (record.collection === 'users') {
          if (access?.permissions.has('read_settings') || access?.bootstrap) {
            (grouped.users ??= []).push(record.data);
          } else if (access?.userId === record.id) {
            (grouped.users ??= []).push(record.data);
          }
          continue;
        }
        if (record.collection === 'roles' && !access?.permissions.has('read_settings') && !access?.bootstrap && !access?.roleIds.includes(record.id)) continue;
        if (permission && !access?.bootstrap && !access?.permissions.has(permission)) continue;
        (grouped[record.collection] ??= []).push(record.data);
      }
      return res.json(grouped);
    } catch (error) {
      console.error('Failed to read application records from PostgreSQL:', error);
      return res.status(500).json({ error: 'Failed to load application data.' });
    }
  });

  router.post('/api/records/import', requireAuth, requireActiveAppAccount, async (req, res) => {
    const identity = (req as AuthenticatedRequest).authUser;
    const records = req.body?.records;
    if (!Array.isArray(records) || records.length === 0 || records.length > DATABASE_IMPORT_BATCH_SIZE) {
      await recordAudit(identity, 'System Configuration', 'import', 'Record Import Rejected', 'Failed');
      return res.status(400).json({
        error: `Import batches must contain between 1 and ${DATABASE_IMPORT_BATCH_SIZE} records.`,
      });
    }

    const importData: { collection: string; id: string; data: Prisma.InputJsonObject }[] = [];
    for (const record of records) {
      if (
        !isRecordData(record) ||
        typeof record.collection !== 'string' ||
        !allowedCollections.has(record.collection) ||
        record.collection === 'tax_settings' ||
        record.collection === 'role_audit_logs' ||
        typeof record.id !== 'string' ||
        record.id.length === 0 ||
        !isRecordData(record.data)
      ) {
        await recordAudit(identity, 'System Configuration', typeof record === 'object' && record !== null && 'id' in record ? String(record.id) : 'import', 'Record Import Rejected: Invalid Record', 'Failed');
        return res.status(400).json({ error: 'Import contains an invalid record.' });
      }
      const access = (req as AppAccessRequest).appAccess;
      const permission = permissionForCollection(record.collection, 'create');
      if (permission && !access?.bootstrap && !access?.permissions.has(permission)) {
        return res.status(403).json({ code: 'PERMISSION_DENIED', error: `Your role does not allow create access to ${record.collection}.` });
      }
      importData.push({
        collection: record.collection,
        id: record.id,
        data: { ...record.data, id: record.id },
      });
    }

    try {
      const imported = await db.appRecord.createMany({ data: importData, skipDuplicates: true });
      for (const record of importData) await recordAudit(identity, moduleForCollection[record.collection] || 'System', record.id, 'Record Imported', 'Success');
      return res.json({ created: imported.count, skipped: importData.length - imported.count });
    } catch (error) {
      await recordAudit(identity, 'System Configuration', 'import', 'Record Import Failed', 'Failed');
      console.error('Failed to copy Firestore records to PostgreSQL:', error);
      return res.status(500).json({ error: 'Failed to copy records to PostgreSQL.' });
    }
  });

  router.put('/api/records/:collection/:id', requireAuth, requireActiveAppAccount, async (req, res) => {
    const identity = (req as AuthenticatedRequest).authUser;
    const { collection, id } = req.params;
    if (collection === 'role_audit_logs') {
      await recordAudit(identity, 'Audit Trail', id, 'Audit Log Modification Rejected', 'Failed');
      return res.status(403).json({ error: 'Audit log entries are append-only.' });
    }
    if (!allowedCollections.has(collection)) {
      await recordAudit(identity, 'System', id, 'Save Rejected: Unknown Collection', 'Failed');
      return res.status(404).json({ error: 'Unknown record collection.' });
    }
    if (!isRecordData(req.body)) {
      await recordAudit(identity, moduleForCollection[collection] || 'System', id, 'Save Rejected: Invalid Data', 'Failed');
      return res.status(400).json({ error: 'Record data must be a JSON object.' });
    }
    if (typeof req.body.id === 'string' && req.body.id !== id) {
      await recordAudit(identity, moduleForCollection[collection] || 'System', id, 'Save Rejected: Resource ID Mismatch', 'Failed');
      return res.status(400).json({ error: 'Record body ID must match the URL ID.' });
    }

    try {
      const where = { collection_id: { collection, id } };
      const existing = await db.appRecord.findUnique({ where });

if (collection === 'tax_settings') {
  const incomingData = req.body as Record<string, unknown>;
  const existingData = isRecordData(existing?.data)
    ? existing.data
    : {};

  const taxRateFields = [
    'withholdingTaxPercentage',
    'vatPercentage',
    'graTaxPercentage',
  ];

  const changesTaxRate = taxRateFields.some((field) => {
    if (!(field in incomingData)) return false;

    return Number(incomingData[field]) !== Number(existingData[field] ?? 0);
  });

  if (changesTaxRate) {
    return res.status(400).json({
      error: 'Tax rates must be updated through the dedicated tax rate endpoint so that history is recorded.',
    });
  }
}

      const access = (req as AppAccessRequest).appAccess;
      const operation = existing ? 'update' : 'create';
      const permission = permissionForCollection(collection, operation);
      if (permission && !access?.bootstrap && !access?.permissions.has(permission)) {
        return res.status(403).json({ code: 'PERMISSION_DENIED', error: `Your role does not allow ${operation} access to ${collection}.` });
      }
      const incoming = { ...req.body, id };
      const mergedData = isRecordData(existing?.data) ? { ...existing.data, ...incoming } : incoming;
      const mergedRecordData = mergedData as Record<string, unknown>;

      if (collection === 'policies') {
        const policyNumber = typeof mergedRecordData.policyNumber === 'string' ? mergedRecordData.policyNumber.trim() : '';
        if (!policyNumber) {
          await recordAudit(identity, 'Policies', id, 'Policy Save Rejected: Missing Number', 'Failed');
          return res.status(400).json({ error: 'Policy number is required.' });
        }
        const policies = await db.appRecord.findMany({ where: { collection: 'policies' } });
        const duplicate = policies.some((record) => {
          if (record.id === id || !isRecordData(record.data)) return false;
          return typeof record.data.policyNumber === 'string' && record.data.policyNumber.trim().toLowerCase() === policyNumber.toLowerCase();
        });
        if (duplicate) {
          await recordAudit(identity, 'Policies', id, 'Policy Save Rejected: Duplicate Number', 'Failed');
          return res.status(409).json({ error: 'Policy number already exists.' });
        }

        if (!existing) {
          const clientId = typeof mergedRecordData.clientId === 'string' ? mergedRecordData.clientId : '';
          const client = clientId
            ? await db.appRecord.findUnique({ where: { collection_id: { collection: 'clients', id: clientId } } })
            : null;
          const insurerName = typeof mergedRecordData.insuranceCompany === 'string' ? mergedRecordData.insuranceCompany : '';
          const insurers = await db.appRecord.findMany({ where: { collection: 'insurance_companies' } });
          const insurerIsActive = insurers.some((record) => isRecordData(record.data) && record.data.name === insurerName && record.data.status === 'Active');
          const numeric = (value: unknown) => typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/,/g, '')) : Number.NaN;
          const errors = validatePolicyEntry({
            policyNumber,
            clientExists: Boolean(client),
            insurerIsActive,
            annualPremium: numeric(mergedRecordData.annualPremium),
            coverageLimit: numeric(mergedRecordData.coverageLimit),
            nicCharges: numeric(mergedRecordData.nicCharges ?? 0),
            inceptionDate: typeof mergedRecordData.effectiveDate === 'string' ? mergedRecordData.effectiveDate : '',
            expirationDate: typeof mergedRecordData.expirationDate === 'string' ? mergedRecordData.expirationDate : '',
          });
          if (Object.keys(errors).length) {
            await recordAudit(identity, 'Policies', id, 'Policy Save Rejected: Validation Failed', 'Failed');
            return res.status(400).json({ error: Object.values(errors)[0], validationErrors: errors });
          }
        }
      }

      if (collection === 'claims' && !existing) {
        const clientId = typeof mergedRecordData.clientId === 'string' ? mergedRecordData.clientId : '';
        const policyId = typeof mergedRecordData.policyId === 'string' ? mergedRecordData.policyId : '';
        const [client, policy] = await Promise.all([
          clientId ? db.appRecord.findUnique({ where: { collection_id: { collection: 'clients', id: clientId } } }) : null,
          policyId ? db.appRecord.findUnique({ where: { collection_id: { collection: 'policies', id: policyId } } }) : null,
        ]);
        const policyData = isRecordData(policy?.data) ? policy.data : {};
        const numeric = (value: unknown) => typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/,/g, '')) : Number.NaN;
        const claimNumber = typeof mergedRecordData.claimNumber === 'string' ? mergedRecordData.claimNumber.trim() : '';
        if (!claimNumber) {
          await recordAudit(identity, 'Claims', id, 'Claim Save Rejected: Missing Number', 'Failed');
          return res.status(400).json({ error: 'Claim number is required.' });
        }
        const claims = await db.appRecord.findMany({ where: { collection: 'claims' } });
        if (claims.some((record) => record.id !== id && isRecordData(record.data) && typeof record.data.claimNumber === 'string' && record.data.claimNumber.trim().toLowerCase() === claimNumber.toLowerCase())) {
          await recordAudit(identity, 'Claims', id, 'Claim Save Rejected: Duplicate Number', 'Failed');
          return res.status(409).json({ error: 'Claim number already exists.' });
        }
        const error = validateClaimEntry({
          clientExists: Boolean(client),
          policyExists: Boolean(policy),
          policyClientId: typeof policyData.clientId === 'string' ? policyData.clientId : undefined,
          clientId,
          policyIsPaid: isRecordData(policy?.data) && getCollectedPremium(policyData as { annualPremium: number; paymentStatus: 'Paid' | 'Part Payment' | 'Outstanding'; paidAmount?: number }) > 0,
          lossDate: typeof mergedRecordData.lossDate === 'string' ? mergedRecordData.lossDate : '',
          policyInceptionDate: typeof policyData.effectiveDate === 'string' ? policyData.effectiveDate : '',
          policyExpirationDate: typeof policyData.expirationDate === 'string' ? policyData.expirationDate : '',
          claimedAmount: numeric(mergedRecordData.claimedAmount),
          coverageLimit: numeric(policyData.coverageLimit),
        });
        if (error) {
          await recordAudit(identity, 'Claims', id, 'Claim Save Rejected: Validation Failed', 'Failed');
          return res.status(400).json({ error });
        }
      }

      if (collection === 'users') {
        const email = typeof mergedRecordData.email === 'string' ? mergedRecordData.email.trim() : '';
        if (!email) return res.status(400).json({ error: 'A user email is required.' });
        const existingEmail = isRecordData(existing?.data) && typeof existing.data.email === 'string'
          ? existing.data.email.trim().toLowerCase()
          : '';
        if (existing && existingEmail && existingEmail !== email.toLowerCase()) {
          return res.status(400).json({ error: 'An account email cannot be changed after provisioning. Remove and re-invite the user with the correct address.' });
        }
        const previousStatus = isRecordData(existing?.data) ? existing.data.status : undefined;
        if (!existing && mergedRecordData.status !== 'Pending Invite') {
          return res.status(400).json({ error: 'New user accounts must remain pending until the invitee signs in.' });
        }
        if (previousStatus === 'Pending Invite' && mergedRecordData.status === 'Active') {
          return res.status(400).json({ error: 'Pending invitations are activated only after the invitee signs in.' });
        }
        const users = await db.appRecord.findMany({ where: { collection: 'users' } });
        if (users.some((record) => record.id !== id && isRecordData(record.data) && typeof record.data.email === 'string' && record.data.email.trim().toLowerCase() === email.toLowerCase())) {
          return res.status(409).json({ error: 'An account with this email already exists.' });
        }
        const assignedRoleIds = Array.isArray(mergedRecordData.roleIds)
          ? mergedRecordData.roleIds.filter((value): value is string => typeof value === 'string')
          : typeof mergedRecordData.roleId === 'string' && mergedRecordData.roleId ? [mergedRecordData.roleId] : [];
        if (!existing && !assignedRoleIds.length) return res.status(400).json({ error: 'Assign at least one permission set to this account.' });
        const storedRoles = await db.appRecord.findMany({ where: { collection: 'roles' } });
        const validRoleIds = new Set([...INITIAL_ROLES.map((role) => role.id), ...storedRoles.map((role) => role.id)]);
        if (assignedRoleIds.some((roleId) => !validRoleIds.has(roleId))) {
          return res.status(400).json({ error: 'One or more assigned permission sets no longer exist. Refresh the page and try again.' });
        }
      }

      if (collection === 'roles') {
        const roleName = typeof mergedRecordData.name === 'string' ? mergedRecordData.name.trim() : '';
        if (!roleName) return res.status(400).json({ error: 'A role name is required.' });
        const storedRoles = await db.appRecord.findMany({ where: { collection: 'roles' } });
        if ([...INITIAL_ROLES, ...storedRoles.filter((role) => !INITIAL_ROLES.some((initial) => initial.id === role.id)).map((role) => role.data)]
          .some((role) => isRecordData(role) && role.name?.toString().trim().toLowerCase() === roleName.toLowerCase() && role.id !== id)) {
          return res.status(409).json({ error: 'A role with this name already exists.' });
        }
      }

      const record = await db.appRecord.upsert({
        where,
        create: { collection, id, data: incoming },
        update: { data: mergedData },
      });
      const data = isRecordData(mergedData) ? mergedData as Record<string, unknown> : {};
      const before = isRecordData(existing?.data) ? existing.data as Record<string, unknown> : {};
      const entityName = collection.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
      const action = collection === 'roles'
        ? existing ? JSON.stringify(before.permissions || []) === JSON.stringify(data.permissions || []) ? 'Role Updated' : 'Permission Set Updated' : 'Role Created'
        : collection === 'users'
          ? existing ? JSON.stringify(before.roleIds || before.roleId || '') === JSON.stringify(data.roleIds || data.roleId || '') ? 'User Updated' : 'Role Assignment Updated' : 'User Created'
          : existing ? `${entityName} Updated` : `${entityName} Created`;
      await recordAudit(identity, moduleForCollection[collection] || 'System', id, action, 'Success');
      return res.json({ success: true, data: record.data });
    } catch (error) {
      await recordAudit(identity, moduleForCollection[req.params.collection] || 'System', req.params.id, 'Save Failed', 'Failed');
      console.error('Failed to save application records to PostgreSQL:', error);
      return res.status(500).json({ error: 'Failed to save application data.' });
    }
  });

  router.delete('/api/records/:collection/:id', requireAuth, requireActiveAppAccount, requireCollectionPermission('delete'), async (req, res) => {
    const identity = (req as AuthenticatedRequest).authUser;
    const { collection, id } = req.params;
    if (collection === 'tax_settings') {
      return res.status(403).json({
        error: 'Tax settings cannot be deleted through the generic records endpoint.',
      });
    }
    if (collection === 'role_audit_logs') {
      await recordAudit(identity, 'Audit Trail', id, 'Audit Log Deletion Rejected', 'Failed');
      return res.status(403).json({ error: 'Audit log entries are append-only.' });
    }
    if (!allowedCollections.has(collection)) {
      await recordAudit(identity, 'System', id, 'Delete Rejected: Unknown Collection', 'Failed');
      return res.status(404).json({ error: 'Unknown record collection.' });
    }
    try {
      const deletedRecord = collection === 'users'
        ? await db.appRecord.findUnique({ where: { collection_id: { collection: 'users', id } } })
        : null;
      await db.appRecord.deleteMany({ where: { collection, id } });
      const entityName = collection === 'roles' ? 'Role' : collection === 'users' ? 'User' : collection.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
      await recordAudit(identity, moduleForCollection[collection] || 'System', id, `${entityName} Deleted`, 'Success');
      if (collection === 'users') {
        const email = isRecordData(deletedRecord?.data) && typeof deletedRecord.data.email === 'string'
          ? deletedRecord.data.email.trim().toLowerCase()
          : '';
        if (email) await prisma.tenantMembership.deleteMany({ where: { tenantId: (req as AppAccessRequest).tenantId, email } });
      }
      return res.status(204).end();
    } catch (error) {
      await recordAudit(identity, moduleForCollection[req.params.collection] || 'System', req.params.id, 'Delete Failed', 'Failed');
      console.error('Failed to delete application records from PostgreSQL:', error);
      return res.status(500).json({ error: 'Failed to delete application data.' });
    }
  });

  router.get('/api/support/reminders', requireAuth, requireActiveAppAccount, async (_req, res) => {
    try {
      const records = await db.appRecord.findMany({ where: { collection: 'reminders' } });
      const reminders = records
        .filter((record) => isRecordData(record.data))
        .map((record) => {
          const data = record.data as Record<string, unknown>;
          const status = typeof data.status === 'string' ? data.status : 'Scheduled';
          return {
            id: record.id,
            category: typeof data.category === 'string' ? data.category : 'Renewal',
            title: typeof data.title === 'string' ? data.title : `${String(data.clientName || 'Client')} renewal reminder`,
            actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : '/reminders',
            createdAt: String(data.createdAt || data.scheduledDate || record.id),
            read: data.read === true,
            clientName: String(data.clientName || 'Client'),
            policyName: String(data.policyName || 'Policy'),
            policyNumber: String(data.policyNumber || ''),
            expirationDate: String(data.expirationDate || ''),
            status,
          };
        })
        .filter((reminder) => !['Sent', 'Delivered', 'Action Taken'].includes(reminder.status))
        .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
      return res.json({ reminders });
    } catch (error) {
      console.error('Failed to load support reminders:', error);
      return res.status(500).json({ error: 'Unable to load reminders.' });
    }
  });

  router.patch('/api/support/reminders/:id/read', requireAuth, requireActiveAppAccount, async (req, res) => {
    const identity = (req as AuthenticatedRequest).authUser;
    try {
      const where = { collection_id: { collection: 'reminders', id: req.params.id } };
      const existing = await db.appRecord.findUnique({ where });
      if (!existing || !isRecordData(existing.data)) {
        await recordAudit(identity, 'Reminders', req.params.id, 'Reminder Not Found', 'Failed');
        return res.status(404).json({ error: 'Reminder not found.' });
      }
      const data = { ...existing.data, read: true };
      await db.appRecord.update({ where, data: { data } });
      await recordAudit(identity, 'Reminders', req.params.id, 'Reminder Marked Read', 'Success');
      return res.json({ success: true });
    } catch (error) {
      await recordAudit(identity, 'Reminders', req.params.id, 'Reminder Update Failed', 'Failed');
      console.error('Failed to mark support reminder as read:', error);
      return res.status(500).json({ error: 'Unable to update reminder.' });
    }
  });

  router.post('/api/support/feedback', requireAuth, requireActiveAppAccount, async (req, res) => {
    const identity = (req as AuthenticatedRequest).authUser;
    const rating = Number(req.body?.rating);
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';
    if (!identity || !Number.isInteger(rating) || rating < 1 || rating > 5 || !comment || comment.length > 2000) {
      await recordAudit(identity, 'Support', 'feedback', 'Feedback Submission Rejected', 'Failed');
      return res.status(400).json({ error: 'A rating from 1 to 5 and feedback text are required.' });
    }

    try {
      const id = randomUUID();
      await db.appRecord.create({
        data: {
          collection: 'support_feedback',
          id,
          data: { id, userId: identity.uid, email: identity.email || '', rating, comment, submittedAt: new Date().toISOString() },
        },
      });
      await recordAudit(identity, 'Support', id, 'Feedback Submitted', 'Success');
      return res.status(201).json({ success: true, message: 'Thanks for your feedback!' });
    } catch (error) {
      await recordAudit(identity, 'Support', 'feedback', 'Feedback Submission Failed', 'Failed');
      console.error('Failed to save support feedback:', error);
      return res.status(500).json({ error: 'Unable to submit feedback right now.' });
    }
  });

  return router;
}
