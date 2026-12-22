import { auth, refreshAccessToken } from './supabase';
import { apiUrl } from './apiUrl';

export type DatabaseRecords = Record<string, unknown[]>;

export interface DatabaseImportRecord {
  collection: string;
  id: string;
  data: Record<string, unknown>;
}

export interface DatabaseImportResult {
  created: number;
  skipped: number;
}

export interface SystemAuditEntry {
  id: string;
  timestamp: string;
  user: string;
  role: string;
  module: string;
  resourceId: string;
  action: string;
  status: 'Success' | 'Failed' | string;
}

export type ProfileActivityEntry = SystemAuditEntry;

export type TaxRateType = 'wht' | 'vat';

export interface TaxRateHistoryEntry {
  id: string;
  taxType: TaxRateType;
  percentage: number;
  effectiveDate: string;
  changedBy: string;
  changedAt: string;
  status: 'Active' | 'Expired';
}

export interface SaveTaxRateResult {
  success: boolean;
  changed: boolean;
  percentage: number;
}

export class AccountAccessError extends Error {
  constructor(
    readonly code: 'ACCOUNT_DISABLED' | 'ACCOUNT_NOT_PROVISIONED' | 'TENANT_REQUIRED',
    message: string,
  ) {
    super(message);
    this.name = 'AccountAccessError';
  }
}

async function requestDatabase<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const user = auth.currentUser;

  if (!user) {
    throw new Error('Sign in before accessing application data.');
  }

  const requestWithToken = (token: string) => fetch(apiUrl(path), {
    ...init,
    headers: {
      ...init?.headers,
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });

  let response = await requestWithToken(await user.getIdToken());
  if (response.status === 401) {
    try {
      response = await requestWithToken(await refreshAccessToken());
    } catch {
      throw new Error('Your session has expired. Please sign in again.');
    }
  }

  const responseText = await response.text();

  let responseData: unknown;

  if (responseText) {
    try {
      responseData = JSON.parse(responseText);
    } catch {
      const trimmedResponse = responseText.trimStart();
      const isHtml =
        trimmedResponse.startsWith('<!doctype') ||
        trimmedResponse.startsWith('<html');

      if (isHtml) {
        throw new Error(
          `The server returned the application page instead of JSON for ${path}. The API route may need a server restart or deployment.`,
        );
      }

      throw new Error(
        `The server returned an invalid JSON response for ${path}.`,
      );
    }
  }

  if (!response.ok) {
    const errorCode =
      responseData &&
      typeof responseData === 'object' &&
      'code' in responseData
        ? String(responseData.code)
        : '';

    if (
      errorCode === 'ACCOUNT_DISABLED' ||
      errorCode === 'ACCOUNT_NOT_PROVISIONED' ||
      errorCode === 'TENANT_REQUIRED'
    ) {
      throw new AccountAccessError(
        errorCode,
        errorCode === 'ACCOUNT_DISABLED'
          ? 'This InsurePhelo account is suspended. Contact your administrator.'
          : errorCode === 'TENANT_REQUIRED'
            ? 'Create an InsurePhelo workspace or accept a workspace invitation to continue.'
            : 'This account has not been invited to InsurePhelo. Contact your administrator.',
      );
    }

    const message =
      responseData &&
      typeof responseData === 'object' &&
      'error' in responseData
        ? String(responseData.error)
        : response.statusText;

    throw new Error(
      message || `Database request failed (${response.status}).`,
    );
  }

  return responseData as T;
}

export function getDatabaseRecords(): Promise<DatabaseRecords> {
  return requestDatabase<DatabaseRecords>('/api/records');
}

export function getSystemAuditTrail(): Promise<SystemAuditEntry[]> {
  return requestDatabase<SystemAuditEntry[]>('/api/audit').catch(
    async (auditError: unknown) => {
      try {
        const records = await getDatabaseRecords();
        const legacyEntries = records.role_audit_logs;

        if (Array.isArray(legacyEntries)) {
          return legacyEntries.filter((entry) => {
            if (!entry || typeof entry !== 'object') return false;

            if (!('action' in entry) || typeof entry.action !== 'string') {
              return false;
            }

            const module =
              'module' in entry && typeof entry.module === 'string'
                ? entry.module
                : '';

            return (
              module !== 'Team' &&
              'user' in entry &&
              typeof entry.user === 'string' &&
              'timestamp' in entry &&
              typeof entry.timestamp === 'string' &&
              'resourceId' in entry &&
              typeof entry.resourceId === 'string' &&
              !/role assignment|user roles assigned|role members assigned/i.test(
                entry.action,
              )
            );
          }) as SystemAuditEntry[];
        }

        // An older server may support /api/records but have no audit collection yet.
        return [];
      } catch {
        if (
          auditError instanceof Error &&
          /application page instead of JSON/i.test(auditError.message)
        ) {
          return [];
        }

        throw new Error(
          'Could not load the audit trail. Please retry or contact your administrator.',
        );
      }
    },
  );
}

export function getOwnProfileActivity(): Promise<ProfileActivityEntry[]> {
  return requestDatabase<ProfileActivityEntry[]>('/api/profile/activity');
}

export function updateOwnProfile(
  name: string,
): Promise<{ success: boolean; name: string }> {
  return requestDatabase<{ success: boolean; name: string }>('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

export function saveToDb(
  collectionName: string,
  id: string,
  data: unknown,
): Promise<void> {
  return requestDatabase<void>(
    `/api/records/${encodeURIComponent(collectionName)}/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(data),
    },
  );
}

export function deleteFromDb(
  collectionName: string,
  id: string,
): Promise<void> {
  return requestDatabase<void>(
    `/api/records/${encodeURIComponent(collectionName)}/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export function importRecordsToDb(
  records: DatabaseImportRecord[],
): Promise<DatabaseImportResult> {
  return requestDatabase<DatabaseImportResult>('/api/records/import', {
    method: 'POST',
    body: JSON.stringify({ records }),
  });
}

/**
 * Retrieves the rate history for either WHT or VAT.
 * The backend determines the active and expired statuses.
 */
export function getTaxRateHistory(
  type: TaxRateType,
): Promise<TaxRateHistoryEntry[]> {
  return requestDatabase<TaxRateHistoryEntry[]>(
    `/api/tax-rates/${type}/history`,
  );
}

/**
 * Saves a new WHT or VAT rate.
 * Effective date, changed-at timestamp, and changed-by identity
 * must be generated and verified by the backend.
 */
export function saveTaxRate(
  type: TaxRateType,
  percentage: number,
): Promise<SaveTaxRateResult> {
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    return Promise.reject(
      new Error('Tax rate must be a number between 0 and 100.'),
    );
  }

  return requestDatabase<SaveTaxRateResult>(
    `/api/tax-rates/${type}`,
    {
      method: 'POST',
      body: JSON.stringify({ percentage }),
    },
  );
}
