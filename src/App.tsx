// @ts-nocheck React typings are unavailable in this project.
import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';

declare global {
  namespace JSX {
    interface IntrinsicElements {
      [elementName: string]: any;
    }
  }
}

import { AccountAccessError, getDatabaseRecords, saveToDb } from './database';
import { apiUrl } from './apiUrl';
import { auth, onAuthStateChanged, signOut, type AuthUser as User } from './supabase';
import { LoginView } from './components/LoginView';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { Preloader } from './components/Preloader';
import { DashboardView } from './components/DashboardView';
import { ClientsView } from './components/ClientsView';
import { ReportsLanding } from './components/ReportsLanding';
import { RelationshipOfficerReport } from './components/reports/RelationshipOfficerReport';
import { ProductionReport } from './components/reports/ProductionReport';
import { ClaimsReport } from './components/reports/ClaimsReport';
import { BrokerageReport } from './components/reports/BrokerageReport';
import { ExpiringPoliciesReport } from './components/reports/ExpiringPoliciesReport';
import { OnboardClientView } from './components/OnboardClientView';
import { PoliciesView } from './components/PoliciesView';
import { NewPolicyView } from './components/NewPolicyView';
import { ClaimsView } from './components/ClaimsView';
import { NewClaimView } from './components/NewClaimView';
import { RemindersView } from './components/RemindersView';
import { SettingsView } from './components/SettingsView';
import { SupportWidget } from './components/SupportWidget';
import { UserProfileView } from './components/UserProfileView';
import type { ModuleNavigationItem } from './components/ModuleNavigation';
import { AccountsView } from './components/AccountsView';
// import { MarketingView } from './components/MarketingView';
// import { ProspectingView } from './components/ProspectingView';
// import { NewProspectView } from './components/NewProspectView';
import {
  INITIAL_CLIENTS,
  INITIAL_POLICIES,
  INITIAL_DOCUMENTS,
  INITIAL_CLAIMS,
  INITIAL_RENEWAL_REMINDERS,
  INITIAL_NOTIFICATIONS,
  INITIAL_INSURANCE_COMPANIES,
  INITIAL_RISK_CATEGORIES,
  INITIAL_RISK_TYPES,
  INITIAL_ROLES,
  INITIAL_USERS,
  INITIAL_CURRENCIES,
  INITIAL_BRANCHES,
  INITIAL_TAX_SETTINGS,
  INITIAL_CLAIM_STATUSES,
} from './mockData';
import {
  Client,
  Policy,
  DocumentItem,
  Claim,
  RenewalReminder,
  NotificationLog,
  ClaimStatus,
  ClaimStatusSetting,
  InsuranceCompanySetting,
  RiskCategorySetting,
  RiskTypeSetting,
  UserRole,
  UserAccount,
  CurrencySetting,
  BranchSetting,
  TaxSettings,
  PaymentTransaction,
} from './types';
import { CheckCircle2, Send, ShieldAlert, Zap } from 'lucide-react';
import { generateRecordId } from './utils/recordIds';
import { getCollectedPremium } from './utils/policyFinancials';

const CONFIGURATION_MODULES: ModuleNavigationItem[] = [
  { id: 'companies', label: 'Insurance companies', permission: 'read_settings' },
  { id: 'riskTypes', label: 'Risk class', permission: 'read_settings' },
  { id: 'users', label: 'Team', permission: 'read_settings' },
  { id: 'branches', label: 'Branches', permission: 'read_settings' },
  { id: 'currencies', label: 'Currencies', permission: 'read_settings' },
  { id: 'taxes', label: 'Tax Rates', permission: 'read_settings' },
  { id: 'claimStatuses', label: 'Claim Status', permission: 'read_settings' },
];

const PERSISTED_APP_TABS = new Set([
  'dashboard',
  'profile',
  'clients',
  'policies',
  'claims',
  'reminders',
  'accounts',
  'accounts-brokerage',
  'reports',
  'reports-production',
  'reports-expiring',
  'reports-officer',
  'reports-claims',
  'reports-brokerage',
  'settings',
]);
const ACTIVE_TAB_STORAGE_KEY = 'smartbroker.activeTab';
const ACTIVE_CONFIGURATION_MODULE_STORAGE_KEY = 'smartbroker.activeConfigurationModule';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [accountAccessError, setAccountAccessError] = useState<AccountAccessError | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceError, setWorkspaceError] = useState('');
  const [workspaceCreating, setWorkspaceCreating] = useState(false);
  const [activeTab, setActiveTab] = useState<string>(() => {
    const savedTab = window.localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
    return savedTab && PERSISTED_APP_TABS.has(savedTab) ? savedTab : 'dashboard';
  });
  const [activeProfileSection, setActiveProfileSection] = useState<'overview' | 'personal' | 'professional' | 'security' | 'activity' | 'documents'>('overview');
  const [activeConfigurationModule, setActiveConfigurationModule] = useState<string>(() =>
    window.localStorage.getItem(ACTIVE_CONFIGURATION_MODULE_STORAGE_KEY) || 'companies'
  );
  const [activeDrawer, setActiveDrawer] = useState<'clients-onboard' | 'claims-new' | 'policies-new' | null>(null);
  const [newPolicyFormKey, setNewPolicyFormKey] = useState<number>(Date.now());
  const [newPolicyClientId, setNewPolicyClientId] = useState<string | undefined>();
  const [newPolicyReturnTab, setNewPolicyReturnTab] = useState<'clients' | 'policies'>('policies');
  const [newClaimReturnTab, setNewClaimReturnTab] = useState<'clients' | 'claims'>('claims');

  useEffect(() => {
    window.localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, activeTab);
  }, [activeTab]);

  useEffect(() => {
    window.localStorage.setItem(ACTIVE_CONFIGURATION_MODULE_STORAGE_KEY, activeConfigurationModule);
  }, [activeConfigurationModule]);

  const handleNavigateTab = (tab: string) => {
    if (tab === 'settings' && permittedConfigurationModules.length === 0) return;
    if (tab === 'clients-onboard' || tab === 'claims-new' || tab === 'policies-new') {
      setActiveDrawer(tab);
      if (tab === 'policies-new') {
        setNewPolicyClientId(undefined);
        setNewPolicyReturnTab('policies');
        setNewPolicyFormKey(Date.now());
      }
      if (tab === 'claims-new') setNewClaimReturnTab('claims');
      return;
    }
    setActiveDrawer(null);
    setActiveTab(tab);
  };
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [clients, setClients] = useState<Client[]>(INITIAL_CLIENTS);
  const [policies, setPolicies] = useState<Policy[]>(INITIAL_POLICIES);
  const [documents, setDocuments] = useState<DocumentItem[]>(INITIAL_DOCUMENTS);
  const [claims, setClaims] = useState<Claim[]>(INITIAL_CLAIMS);
  const [reminders, setReminders] = useState<RenewalReminder[]>(INITIAL_RENEWAL_REMINDERS);
  const [notifications, setNotifications] = useState<NotificationLog[]>(INITIAL_NOTIFICATIONS);
  // const [prospects, setProspects] = useState<Prospect[]>(INITIAL_PROSPECTS);
  // const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);

  // Settings State
  const [insuranceCompanies, setInsuranceCompanies] = useState<InsuranceCompanySetting[]>(INITIAL_INSURANCE_COMPANIES);
  const [riskCategories, setRiskCategories] = useState<RiskCategorySetting[]>(INITIAL_RISK_CATEGORIES);
  const [riskTypes, setRiskTypes] = useState<RiskTypeSetting[]>(INITIAL_RISK_TYPES);
  const [roles, setRoles] = useState<UserRole[]>(INITIAL_ROLES);
  const [users, setUsers] = useState<UserAccount[]>(INITIAL_USERS);
  const [currencies, setCurrencies] = useState<CurrencySetting[]>(INITIAL_CURRENCIES);
  const [branches, setBranches] = useState<BranchSetting[]>(INITIAL_BRANCHES);
  const [taxSettings, setTaxSettings] = useState<TaxSettings>(INITIAL_TAX_SETTINGS);
  const [claimStatuses, setClaimStatuses] = useState<ClaimStatusSetting[]>(INITIAL_CLAIM_STATUSES);

  const currentUser = users.find((account) => account.email === user?.email);
  const currentRoleIds = currentUser?.roleIds?.length ? currentUser.roleIds : currentUser?.roleId ? [currentUser.roleId] : [];
  const currentRoles = roles.filter((role) => currentRoleIds.includes(role.id));
  const currentPermissions = currentUser?.customPermissions?.length
    ? currentUser.customPermissions
    : [...new Set(currentRoles.flatMap((role) => role.permissions))];
  // Auth accounts without an in-app team record have
  // no local role to inspect. Preserve their existing authenticated access.
  const canReadSettings = currentUser
    ? currentPermissions.includes('read_settings' as any)
    : Boolean(user);
  const permittedConfigurationModules = CONFIGURATION_MODULES.filter((module) =>
    !module.permission || canReadSettings
  );

  // Search & Modal Flags
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPolicyForModal, setSelectedPolicyForModal] = useState<Policy | null>(null);
  const [selectedOfficerForPolicies, setSelectedOfficerForPolicies] = useState<string>('all');
  const [selectedClaimForModal, setSelectedClaimForModal] = useState<Claim | null>(null);
  const [preselectedPolicyForClaim, setPreselectedPolicyForClaim] = useState<Policy | null>(null);

  // Toast Notification Banner
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  function triggerToast(msg: string) {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  }

  /* Temporarily disabled Marketing data handlers.
  const handleAddProspect = async (p: Prospect) => {
    await saveToDb('prospects', p.id, p);
    triggerToast(`New prospect "${p.companyName}" added to sales pipeline.`);
  };

  const handleUpdateProspect = async (p: Prospect) => {
    await saveToDb('prospects', p.id, p);
  };

  const handleConvertProspectToClient = async (p: Prospect) => {
    const newClient: Client = {
      id: `c-${Date.now()}`,
      name: p.contactName || p.companyName || 'Unknown',
      companyName: p.companyName,
      clientType: p.clientType as ClientType,
      industry: p.industry || '',
      ein: p.ein || '',
      email: p.email,
      phone: p.phone,
      address: p.address,
      location: p.location,
      relationshipOfficerId: p.assignedOfficer,
      status: 'Active',
      riskProfile: p.riskProfile || 'Medium Risk',
      preferredChannel: p.preferredChannel || 'Email',
      onboardingStep: 5,
      createdAt: new Date().toISOString(),
      primaryContact: p.contactName,
      annualRevenue: 0,
      employeeCount: 0,
      notes: p.notes,
    };
    
    // Add to clients list
    await saveToDb('clients', newClient.id, newClient);
    
    // Delete from prospects to clean up the pipeline
    // For now we just update status to 'Converted' in the UI if we don't have a deleteToDb helper
    // Actually we should delete from Firestore if we want to "move" it, but typically we just mark as converted.
    // The current ProspectingView shows converted ones as "Closed Won".
    // Let's just mark it as Converted/Closed Won and save to DB.
    const updatedProspect = { ...p, stage: 'Closed Won' as ProspectStage, status: 'Converted' };
    await saveToDb('prospects', p.id, updatedProspect);

    triggerToast(`Success! ${p.companyName} has been converted to an active client.`);
  };

  const handleDeleteProspect = async (id: string) => {
    await deleteFromDb('prospects', id);
    triggerToast(`Prospect removed from pipeline.`);
  };
  */

  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAccountAccessError(null);
      if (!currentUser) {
        setLoading(false);
      }
    });
    return () => unsubscribeAuth();
  }, []);

  useEffect(() => {
    if (!user || accountAccessError) return;

    let active = true;
    let requestPending = false;
    let lastSnapshot = '';
    let databaseErrorShown = false;

    const loadRecords = async () => {
      if (requestPending) return;
      requestPending = true;

      try {
        const records = await getDatabaseRecords();
        if (!active) return;

        const snapshot = JSON.stringify(records);
        if (snapshot !== lastSnapshot) {
          lastSnapshot = snapshot;
          setClients((records.clients ?? []) as Client[]);
          setPolicies((records.policies ?? []) as Policy[]);
          setClaims((records.claims ?? []) as Claim[]);
          setRoles(records.roles?.length ? records.roles as UserRole[] : INITIAL_ROLES);
          setUsers((records.users ?? []) as UserAccount[]);
          setInsuranceCompanies((records.insurance_companies ?? []) as InsuranceCompanySetting[]);
          setRiskCategories((records.risk_categories ?? []) as RiskCategorySetting[]);
          setRiskTypes((records.risk_types ?? []) as RiskTypeSetting[]);
          const savedCurrencies = (records.currencies ?? []) as CurrencySetting[];
          const ghanaCedi = savedCurrencies.find((currency) => currency.code.toUpperCase() === 'GHS')
            || INITIAL_CURRENCIES.find((currency) => currency.code === 'GHS')!;
          setCurrencies([
            { ...ghanaCedi, code: 'GHS', name: 'Ghana Cedi', symbol: 'GH₵', isBaseCurrency: true, status: 'Active' },
            ...savedCurrencies.filter((currency) => currency.code.toUpperCase() !== 'GHS').map((currency) => ({ ...currency, isBaseCurrency: false })),
          ]);
          setBranches((records.branches ?? []) as BranchSetting[]);
          const savedClaimStatuses = (records.claim_statuses ?? []) as ClaimStatusSetting[];
          const defaultStatusIds = new Set(INITIAL_CLAIM_STATUSES.map((status) => status.id));
          const savedStatusesById = new Map(savedClaimStatuses.map((status) => [status.id, status]));
          setClaimStatuses([
            ...INITIAL_CLAIM_STATUSES.map((status) => savedStatusesById.get(status.id) || status),
            ...savedClaimStatuses.filter((status) => !defaultStatusIds.has(status.id)),
          ]);
          // Marketing data is temporarily disabled; its database records are retained.
          // setProspects((records.prospects ?? []) as Prospect[]);
          // setCampaigns((records.campaigns ?? []) as Campaign[]);
          setTaxSettings((records.tax_settings?.[0] as TaxSettings | undefined) ?? INITIAL_TAX_SETTINGS);
          setDocuments((records.documents ?? []) as DocumentItem[]);
          setReminders((records.reminders ?? []) as RenewalReminder[]);
          setNotifications((records.notifications ?? []) as NotificationLog[]);
          setTransactions((records.transactions ?? []) as PaymentTransaction[]);
        }
        databaseErrorShown = false;
      } catch (error) {
        console.error('Failed to load application records from PostgreSQL:', error);
        if (error instanceof AccountAccessError) {
          setAccountAccessError(error);
          return;
        }
        if (active && !databaseErrorShown) {
          triggerToast(error instanceof Error ? error.message : 'Failed to load application data.');
        }
        databaseErrorShown = true;
      } finally {
        requestPending = false;
        if (active) setLoading(false);
      }
    };

    void loadRecords();
    const refreshInterval = window.setInterval(() => void loadRecords(), 5000);

    return () => {
      active = false;
      window.clearInterval(refreshInterval);
    };
  }, [user, accountAccessError]);

  // Automatic Idle Logout (15 Minutes of Inactivity)
  useEffect(() => {
    if (!user) return;

    let logoutTimer: NodeJS.Timeout;
    const INACTIVITY_LIMIT = 15 * 60 * 1000; // 15 minutes

    const resetTimer = () => {
      if (logoutTimer) clearTimeout(logoutTimer);
      logoutTimer = setTimeout(() => {
        signOut(auth);
        // Note: triggerToast might not be visible if the user is redirected to LoginView instantly
        // but we'll call it for consistency.
        triggerToast("Signed out due to inactivity.");
      }, INACTIVITY_LIMIT);
    };

    const events = ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart'];
    
    events.forEach(event => {
      window.addEventListener(event, resetTimer);
    });

    // Initial start
    resetTimer();

    return () => {
      if (logoutTimer) clearTimeout(logoutTimer);
      events.forEach(event => {
        window.removeEventListener(event, resetTimer);
      });
    };
  }, [user]);

  if (loading) {
    // @ts-ignore React JSX runtime types are unavailable in this project setup.
    return <Preloader />;
  }

  if (accountAccessError) {
    const createWorkspace = async (event: React.FormEvent) => {
      event.preventDefault();
      if (!user || workspaceCreating) return;
      setWorkspaceCreating(true);
      setWorkspaceError('');
      try {
        const response = await fetch(apiUrl('/api/tenants'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: workspaceName, displayName: user.displayName || '' }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Could not create the workspace.');
        setLoading(true);
        setAccountAccessError(null);
      } catch (error) {
        setWorkspaceError(error instanceof Error ? error.message : 'Could not create the workspace.');
      } finally {
        setWorkspaceCreating(false);
      }
    };

    return <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-xl shadow-slate-900/5 sm:p-9" role="alert">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700"><ShieldAlert className="h-7 w-7" /></div>
        <h1 className="mt-5 text-xl font-semibold text-slate-900">InsurePhelo access needs attention</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">{accountAccessError.message}</p>
        {accountAccessError.code === 'TENANT_REQUIRED' && <form onSubmit={createWorkspace} className="mt-6 space-y-3 text-left">
          <label htmlFor="workspace-name" className="block text-sm font-medium text-slate-700">Brokerage workspace name</label>
          <input id="workspace-name" required minLength={2} maxLength={80} value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="Example Insurance Brokers" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15" />
          {workspaceError && <p className="text-sm text-rose-600" role="alert">{workspaceError}</p>}
          <button type="submit" disabled={workspaceCreating} className="w-full rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:brightness-95 disabled:cursor-wait disabled:opacity-60">{workspaceCreating ? 'Creating workspace…' : 'Create workspace'}</button>
        </form>}
        <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
          <button type="button" onClick={() => { setLoading(true); setAccountAccessError(null); }} className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2">Retry access</button>
          <button type="button" onClick={() => void signOut(auth)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700">Sign out</button>
        </div>
      </section>
    </main>;
  }

  if (!user) {
    return <LoginView />;
  }

  // Add Client Handler
  const handleAddClient = async (newClient: Client) => {
    const now = new Date().toISOString();
    const clientWithTimestamp = {
      ...newClient,
      createdAt: newClient.createdAt || now,
      statusUpdatedAt: newClient.statusUpdatedAt || now,
    };
    await saveToDb('clients', clientWithTimestamp.id, clientWithTimestamp);
    triggerToast(`Client Onboarding Complete: ${newClient.companyName} is now active.`);
  };

  const handleUpdateClient = async (updatedClient: Client) => {
    const existingClient = clients.find((client) => client.id === updatedClient.id);
    const clientToSave = existingClient && existingClient.status !== updatedClient.status
      ? { ...updatedClient, statusUpdatedAt: new Date().toISOString() }
      : updatedClient;
    await saveToDb('clients', clientToSave.id, clientToSave);
    triggerToast(`Client profile updated: ${updatedClient.companyName}`);
  };

  // Add Policy Handler
  const handleAddPolicy = async (newPol: Policy) => {
    await saveToDb('policies', newPol.id, newPol);

    // Also generate a scheduled renewal reminder
    const newRem: RenewalReminder = {
      id: generateRecordId('rem'),
      policyId: newPol.id,
      clientId: newPol.clientId,
      clientName: newPol.clientName,
      policyName: newPol.riskType,
      policyNumber: newPol.policyNumber,
      insuranceCompany: newPol.insuranceCompany,
      expirationDate: newPol.expirationDate,
      daysToExpiry: 365,
      scheduledDate: new Date().toISOString().split('T')[0],
      status: 'Scheduled',
      channel: 'Both',
      emailSubject: `Upcoming Renewal Notice for ${newPol.clientName} - ${newPol.policyNumber}`,
      emailBody: `Dear Client,\n\nYour ${newPol.riskType} policy (${newPol.policyNumber}) is scheduled for renewal on ${newPol.expirationDate}.\n\nPlease contact your InsurePhelo account manager to confirm binder renewal.`,
      smsText: `InsurePhelo: ${newPol.clientName} policy ${newPol.policyNumber} renewal schedule generated. Reply RENEW to confirm.`,
      premium: newPol.annualPremium,
    };
    await saveToDb('reminders', newRem.id, newRem);
    triggerToast(`Commercial Policy ${newPol.policyNumber} added to repository.`);
  };

  const handleUpdatePolicy = async (updatedPol: Policy) => {
    await saveToDb('policies', updatedPol.id, updatedPol);
  };

  // File a claim for a policy
  const handleFileClaimForPolicy = (policy: Policy) => {
    const isPaid = getCollectedPremium(policy) > 0;
    if (!isPaid) {
      triggerToast(`Notice: Policy ${policy.policyNumber} has not received payment yet. Please record a payment before processing a claim.`);
      return;
    }
    setPreselectedPolicyForClaim(policy);
    handleNavigateTab('claims-new');
    triggerToast(`Filing First Notice of Loss for paid policy ${policy.policyNumber}`);
  };

  const handleCreatePolicyForClient = (client: Client) => {
    setNewPolicyClientId(client.id);
    setNewPolicyReturnTab('clients');
    setNewPolicyFormKey(Date.now());
    setActiveDrawer('policies-new');
  };

  const handleCreateClaimForClient = (client: Client) => {
    const paidPolicy = policies.find((policy) => policy.clientId === client.id && getCollectedPremium(policy) > 0);
    if (!paidPolicy) {
      triggerToast('A paid policy is required before a claim can be filed for this client.');
      return;
    }

    setPreselectedPolicyForClaim(paidPolicy);
    setNewClaimReturnTab('clients');
    setActiveDrawer('claims-new');
  };

  // Add Document Handler
  const handleAddDocument = async (newDoc: DocumentItem) => {
    await saveToDb('documents', newDoc.id, newDoc);
    triggerToast(`Metadata for "${newDoc.title}" saved. No file was uploaded.`);
  };

  // Add Claim Handler
  const handleAddClaim = async (newClaim: Claim) => {
    await saveToDb('claims', newClaim.id, newClaim);
    triggerToast(`First Notice of Loss ${newClaim.claimNumber} filed. Notification delivery is not configured.`);
  };

  // Update Claim Status
  const handleUpdateClaimStatus = async (claimId: string, newStatus: ClaimStatus, note: string, settledAmount?: number) => {
    const claimToUpdate = claims.find((c: { id: string; }) => c.id === claimId);
    if (!claimToUpdate) return;
    if (claimToUpdate.finalized) throw new Error('This claim has been finalized and cannot be changed.');
    if (settledAmount !== undefined && settledAmount > claimToUpdate.claimedAmount) {
      throw new Error('Settled amount cannot be greater than the loss amount.');
    }
    
    const newAct = {
      id: `act-${Date.now()}`,
      timestamp: new Date().toLocaleString(),
      title: `Stage Changed to ${newStatus}`,
      description: note,
      actor: 'Broker Claims Desk',
      notificationSent: {
        channel: 'Both' as const,
        recipient: claimToUpdate.clientName,
        deliveredAt: new Date().toLocaleTimeString(),
      },
    };
    
    const updatedClaim = {
      ...claimToUpdate,
      status: newStatus,
      activityLog: [newAct, ...claimToUpdate.activityLog],
      ...(settledAmount !== undefined ? { settledAmount } : {})
    };
    
    await saveToDb('claims', updatedClaim.id, updatedClaim);
    setClaims((current) => current.map((claim) => claim.id === updatedClaim.id ? updatedClaim : claim));

    // Also append to audit log
    const targetClaim = claims.find((c: Claim) => c.id === claimId);
    if (targetClaim) {
      const newNotif: NotificationLog = {
        id: `notif-${Date.now()}`,
        recipient: targetClaim.clientName,
        clientName: targetClaim.clientName,
        channel: 'SMS',
        type: 'Claim Status Alert',
        subjectOrTitle: `Claim ${targetClaim.claimNumber} Updated to ${newStatus}`,
        contentSnippet: `Your claim ${targetClaim.claimNumber} is now in ${newStatus} stage.`,
        timestamp: new Date().toLocaleString(),
        status: 'Delivered',
      };
      await saveToDb('notifications', newNotif.id, newNotif);
      triggerToast(`Claim ${targetClaim.claimNumber} updated to "${newStatus}". SMS & Email sent to client.`);
    }
  };

  const handleEditClaim = async (claimUpdate: Claim) => {
    const existingClaim = claims.find((claim) => claim.id === claimUpdate.id);
    if (!existingClaim) throw new Error('This claim could not be found. Refresh and try again.');
    if (existingClaim.finalized) throw new Error('This claim has been finalized and cannot be changed.');
    if (Number(claimUpdate.settledAmount || 0) > claimUpdate.claimedAmount) {
      throw new Error('Settled amount cannot be greater than the loss amount.');
    }

    const updatedClaim: Claim = {
      ...claimUpdate,
      activityLog: [{
        id: `act-${Date.now()}`,
        timestamp: new Date().toLocaleString(),
        title: 'Claim Details Updated',
        description: 'Claim information was edited.',
        actor: 'Broker Claims Desk',
      }, ...existingClaim.activityLog],
    };
    await saveToDb('claims', updatedClaim.id, updatedClaim);
    setClaims((current) => current.map((claim) => claim.id === updatedClaim.id ? updatedClaim : claim));
    triggerToast(`Claim ${updatedClaim.claimNumber} details updated.`);
  };

  const handleFinalizeClaim = async (claimId: string) => {
    const claimToFinalize = claims.find((claim) => claim.id === claimId);
    if (!claimToFinalize || claimToFinalize.finalized) return;
    if (claimToFinalize.status !== 'Paid') {
      triggerToast('The claim must be marked Paid before it can be finalized.');
      return;
    }
    const finalizedClaim: Claim = {
      ...claimToFinalize,
      finalized: true,
      activityLog: [{
        id: `act-${Date.now()}`,
        timestamp: new Date().toLocaleString(),
        title: 'Claim Finalized',
        description: 'Claim was finalized and locked from further edits.',
        actor: 'Broker Claims Desk',
      }, ...claimToFinalize.activityLog],
    };
    try {
      await saveToDb('claims', finalizedClaim.id, finalizedClaim);
      setClaims((current) => current.map((claim) => claim.id === finalizedClaim.id ? finalizedClaim : claim));
      triggerToast(`Claim ${finalizedClaim.claimNumber} finalized.`);
    } catch (error) {
      triggerToast(error instanceof Error ? error.message : 'Could not finalize the claim. Please try again.');
    }
  };

  // Single Renewal Dispatch Handler
  const handleDispatchReminder = async (reminderId: string) => {
    const rem = reminders.find((r: RenewalReminder) => r.id === reminderId);
    if (rem) {
      const updatedRem = {
        ...rem,
        status: 'Sent' as const,
        sentAt: new Date().toLocaleString(),
      };
      await saveToDb('reminders', updatedRem.id, updatedRem);

      const newEmailNotif: NotificationLog = {
        id: `notif-${Date.now()}-e`,
        recipient: rem.clientName,
        clientName: rem.clientName,
        channel: 'Email',
        type: 'Renewal Reminder',
        subjectOrTitle: rem.emailSubject,
        contentSnippet: rem.emailBody.substring(0, 100),
        timestamp: new Date().toLocaleString(),
        status: 'Delivered',
      };
      const newSmsNotif: NotificationLog = {
        id: `notif-${Date.now()}-s`,
        recipient: rem.clientName,
        clientName: rem.clientName,
        channel: 'SMS',
        type: 'Renewal Reminder',
        subjectOrTitle: `SMS Alert: ${rem.policyName} Renewal`,
        contentSnippet: rem.smsText,
        timestamp: new Date().toLocaleString(),
        status: 'Delivered',
      };

      await saveToDb('notifications', newEmailNotif.id, newEmailNotif);
      await saveToDb('notifications', newSmsNotif.id, newSmsNotif);
      triggerToast(`Renewal Notice (Email + SMS) dispatched to ${rem.clientName} for policy ${rem.policyNumber}!`);
    }
  };

  // Batch Renewal Dispatch Handler
  const handleDispatchAllReminders = async () => {
    const nowTime = new Date().toLocaleString();
    const unsentReminders = reminders.filter((r: RenewalReminder) => r.status !== 'Sent');

    for (const r of unsentReminders) {
      const updatedRem = {
        ...r,
        status: 'Sent' as const,
        sentAt: nowTime,
      };
      await saveToDb('reminders', updatedRem.id, updatedRem);

      const newEmailNotif: NotificationLog = {
        id: `notif-${Date.now()}-${r.id}-e`,
        recipient: r.clientName,
        clientName: r.clientName,
        channel: 'Email',
        type: 'Renewal Reminder',
        subjectOrTitle: r.emailSubject,
        contentSnippet: r.emailBody.substring(0, 100),
        timestamp: nowTime,
        status: 'Delivered',
      };
      const newSmsNotif: NotificationLog = {
        id: `notif-${Date.now()}-${r.id}-s`,
        recipient: r.clientName,
        clientName: r.clientName,
        channel: 'SMS',
        type: 'Renewal Reminder',
        subjectOrTitle: `SMS Alert: ${r.policyName} Renewal`,
        contentSnippet: r.smsText,
        timestamp: nowTime,
        status: 'Delivered',
      };

      await saveToDb('notifications', newEmailNotif.id, newEmailNotif);
      await saveToDb('notifications', newSmsNotif.id, newSmsNotif);
    }

    triggerToast(`Batch Dispatch Complete: All pending renewal notices sent via Email & SMS.`);
  };

  const handleDispatchPolicyRenewalDirect = (pol: Policy): void => {
    const matchingRem: RenewalReminder | undefined = reminders.find((r: RenewalReminder) => r.policyId === pol.id);
    if (matchingRem) {
      handleDispatchReminder(matchingRem.id);
    } else {
      triggerToast(`Renewal Notice triggered for ${pol.clientName} (${pol.policyNumber}).`);
    }
  };

  /* Temporarily disabled Marketing campaign dispatch and persistence.
  const handleAddCampaign = async (camp: Campaign) => {
    // 1. Save the campaign record
    await saveToDb('campaigns', camp.id, camp);

    // 2. If status is 'Sent', trigger the actual messages
    if (camp.status === 'Sent') {
      // Find the targeted clients
      let targetClients = clients;
      if (camp.segment === 'Corporate Clients') {
        targetClients = clients.filter(c => c.clientType === 'Corporate');
      } else if (camp.segment === 'Individual Clients') {
        targetClients = clients.filter(c => c.clientType === 'Individual');
      }

      for (const client of targetClients) {
        if (camp.channel === 'Email' || camp.channel === 'Newsletter') {
          // Write to 'mail' collection for Trigger Email extension
          const mailId = `mail-${Date.now()}-${client.id}`;
          await saveToDb('mail', mailId, {
            to: [client.email],
            message: {
              subject: camp.subject,
              text: camp.body,
              html: camp.body.replace(/\n/g, '<br>'),
            },
            campaignId: camp.id,
            sentAt: new Date().toISOString(),
          });
        }
        
        if (camp.channel === 'SMS') {
          // Write to 'messages' collection for Twilio SMS extension
          const msgId = `sms-${Date.now()}-${client.id}`;
          await saveToDb('messages', msgId, {
            to: client.phone,
            body: camp.body,
            campaignId: camp.id,
            sentAt: new Date().toISOString(),
          });
        }
      }
      triggerToast(`Campaign "${camp.name}" dispatched to ${targetClients.length} clients via ${camp.channel}.`);
    } else {
      triggerToast(`Campaign "${camp.name}" has been scheduled.`);
    }
  };
  */

  const expiringCount = policies.filter(
    (p) => (p.daysRemaining !== undefined && p.daysRemaining <= 30) || p.status === 'Expiring Soon'
  ).length;

  const openClaimsCount = claims.filter((c) => c.status !== 'Paid' && c.status !== 'Discharge Voucher' && c.status !== 'Repudiated').length;
  const supportAccentColor = activeTab.startsWith('reports')
    ? 'var(--accent-reports)'
    : activeTab.startsWith('claims')
      ? 'var(--accent-claims)'
      : activeTab === 'dashboard'
        ? 'var(--accent-dashboard)'
        : activeTab === 'clients'
          ? 'var(--accent-clients)'
          : activeTab === 'policies'
            ? 'var(--accent-policies)'
            : activeTab === 'reminders'
              ? 'var(--accent-reminders)'
              : 'var(--accent-default)';

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-indigo-50/30 to-blue-50/40 text-apple-dark font-sans antialiased selection:bg-apple-blue/20 flex transition-colors duration-300 relative overflow-x-clip">
      {/* Subtle Ambient Background Gradient Orbs */}
      <div className="fixed top-0 right-1/4 w-[600px] h-[600px] bg-gradient-to-b from-blue-200/20 via-indigo-200/15 to-transparent rounded-full blur-3xl pointer-events-none -z-10" />
      <div className="fixed bottom-0 left-1/3 w-[500px] h-[500px] bg-gradient-to-t from-slate-200/30 via-sky-100/20 to-transparent rounded-full blur-3xl pointer-events-none -z-10" />
      {/* Sidebar Navigation */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(tab: string) => {
          handleNavigateTab(tab);
          setSidebarOpen(false);
        }}
        expiringCount={expiringCount}
        openClaimsCount={openClaimsCount}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        isExpanded={sidebarExpanded}
        onToggleExpand={() => setSidebarExpanded(!sidebarExpanded)}
      />

      {/* Main Content Area */}
      <div className={`min-w-0 flex-1 ${sidebarExpanded ? 'lg:ml-64' : 'lg:ml-20'} flex flex-col min-h-screen relative transition-all duration-300`}>
        {/* Toast Alert Popup */}
        {toastMessage && (
          <div className="fixed top-8 left-1/2 -translate-x-1/2 z-[100] bg-white/90 backdrop-blur-md border border-black/5 text-apple-dark px-4 py-3 rounded-2xl shadow-[0_8px_32px_rgba(0,0,0,0.12)] flex items-center gap-3 animate-slideDown">
            <div className="w-8 h-8 rounded-full bg-apple-blue/10 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-apple-blue" />
            </div>
            <div className="text-sm pr-2">
              <span className="type-notification-heading block">Notification</span>
              <span className="type-notification-description text-black/60">{toastMessage}</span>
            </div>
          </div>
        )}

        {/* Global Utility Header */}
        <Header
          setActiveTab={handleNavigateTab}
          expiringCount={expiringCount}
          openClaimsCount={openClaimsCount}
          onQuickClaim={() => {
            handleNavigateTab('claims-new');
          }}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          currentUser={currentUser}
          onOpenProfile={() => {
            setActiveProfileSection('overview');
            handleNavigateTab('profile');
          }}
          onOpenAccountSettings={() => {
            setActiveProfileSection('personal');
            handleNavigateTab('profile');
          }}
          onOpenSecurity={() => {
            setActiveProfileSection('security');
            handleNavigateTab('profile');
          }}
          onOpenReminder={(actionUrl) => {
            const destination = new URL(actionUrl, window.location.origin);
            if (destination.origin !== window.location.origin) return;
            const destinationTab = decodeURIComponent(destination.pathname.split('/').filter(Boolean)[0] || 'reminders');
            handleNavigateTab(destinationTab);
          }}
          moduleNavigation={activeTab === 'settings' && permittedConfigurationModules.length ? {
            items: permittedConfigurationModules,
            activeModule: activeConfigurationModule,
            onNavigate: (moduleId) => {
              setActiveConfigurationModule(moduleId);
              handleNavigateTab('settings');
            },
          } : undefined}
        />

        {/* Workspace Content */}
        <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8 overflow-x-hidden">
          <div className="mx-auto w-full min-w-0 max-w-[1600px] mobile-container">
              {activeTab === 'profile' && (
                user && <UserProfileView
                  authUser={user}
                  account={currentUser}
                  roles={roles}
                  documents={documents}
                  clients={clients}
                  canViewDocuments={currentPermissions.includes('read_policies' as any)}
                  canManageDocuments={currentPermissions.includes('create_policies' as any)}
                  onAddDocument={handleAddDocument}
                  initialSection={activeProfileSection}
                  onNameSaved={(name) => setUsers((accounts) => accounts.map((account) => account.id === currentUser?.id ? { ...account, name } : account))}
                />
              )}

              {activeTab === 'dashboard' && (
                <DashboardView 
                  clients={clients} 
                  policies={policies} 
                  claims={claims} 
                  riskTypes={riskTypes}
                  onNavigateTab={handleNavigateTab} 
                  users={users}
                />
              )}

            {/* Temporarily disabled Marketing campaigns and prospecting views.
            {activeTab === 'marketing' && (
              <MarketingView
                clients={clients}
                policies={policies}
                campaigns={campaigns}
                onAddCampaign={handleAddCampaign}
              />
            )}

            {activeTab === 'marketing-prospecting' && (
              <ProspectingView
                prospects={prospects}
                onAddProspect={handleAddProspect}
                onUpdateProspect={handleUpdateProspect}
                onDeleteProspect={handleDeleteProspect}
                onConvertToClient={handleConvertProspectToClient}
                users={users}
                riskTypes={riskTypes}
              />
            )}

            {activeTab === 'marketing-new-prospect' && (
              <NewProspectView
                users={users}
                riskTypes={riskTypes}
                onAddProspect={handleAddProspect}
                onBack={() => setActiveTab('marketing-prospecting')}
              />
            )}
            */}

            {activeTab === 'clients' && (
              <ClientsView
                clients={clients}
                policies={policies}
                documents={documents}
                claims={claims}
                users={users}
                searchQuery={searchQuery}
                sidebarExpanded={sidebarExpanded}
                onAddClient={handleAddClient}
                onUpdateClient={handleUpdateClient}
                onNavigateTab={handleNavigateTab}
                onCreatePolicy={handleCreatePolicyForClient}
                onCreateClaim={handleCreateClaimForClient}
              />
            )}

            {<AnimatePresence>
              {activeDrawer === 'clients-onboard' && (
                <motion.div key="clients-onboard" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }} className="fixed inset-0 z-[70]">
                  <OnboardClientView
                users={users}
                onAddClient={handleAddClient}
                onBack={() => handleNavigateTab('clients')}
                  />
                </motion.div>
              )}
            </AnimatePresence>}

            {activeTab === 'policies' && (
              <PoliciesView
                policies={policies}
                clients={clients}
                onAddPolicy={handleAddPolicy}
                onUpdatePolicy={handleUpdatePolicy}
                onDispatchPolicyRenewal={handleDispatchPolicyRenewalDirect}
                onFileClaimForPolicy={handleFileClaimForPolicy}
                onNewPolicy={() => handleNavigateTab('policies-new')}
                selectedPolicyFilter={selectedPolicyForModal}
                insuranceCompanies={insuranceCompanies}
                riskTypes={riskTypes}
                branches={branches}
                users={users}
                initialFilterOfficer={selectedOfficerForPolicies}
                searchQuery={searchQuery}
                taxSettings={taxSettings}
                riskCategories={riskCategories}
              />
            )}

            {<AnimatePresence>
              {activeDrawer === 'policies-new' && (
                <motion.div key="policies-new" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }} className="fixed inset-0 z-[70]">
                  <NewPolicyView
                key={newPolicyFormKey}
                onAddPolicy={handleAddPolicy}
                onBack={() => handleNavigateTab(newPolicyReturnTab)}
                clients={clients}
                initialClientId={newPolicyClientId}
                insuranceCompanies={insuranceCompanies}
                riskTypes={riskTypes}
                branches={branches}
                users={users}
                currencies={currencies}
                taxSettings={taxSettings}
                riskCategories={riskCategories}
                  />
                </motion.div>
              )}
            </AnimatePresence>}

            {activeTab === 'claims' && (
              <ClaimsView
                claims={claims}
                clients={clients}
                policies={policies}
                currencies={currencies}
                onAddClaim={handleAddClaim}
                onUpdateClaimStatus={handleUpdateClaimStatus}
                onEditClaim={handleEditClaim}
                onFinalizeClaim={handleFinalizeClaim}
                onNavigateTab={handleNavigateTab}
                selectedClaimFilter={selectedClaimForModal}
                claimStatuses={claimStatuses}
              />
            )}

            {<AnimatePresence>
              {activeDrawer === 'claims-new' && (
                <motion.div key="claims-new" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }} className="fixed inset-0 z-[70]">
                  <NewClaimView
                clients={clients}
                policies={policies}
                onAddClaim={handleAddClaim}
                onNavigateTab={(tab) => handleNavigateTab(tab === 'claims' ? newClaimReturnTab : tab)}
                preselectedPolicy={preselectedPolicyForClaim}
                claimStatuses={claimStatuses}
                  />
                </motion.div>
              )}
            </AnimatePresence>}

            {activeTab === 'reminders' && (
              <RemindersView
                reminders={reminders}
                policies={policies}
                clients={clients}
                notifications={notifications}
                onDispatchReminder={handleDispatchReminder}
                onDispatchAll={handleDispatchAllReminders}
              />
            )}

            {(activeTab === 'accounts' || activeTab === 'accounts-brokerage') && (
              <AccountsView
                policies={policies}
                clients={clients}
                currencies={currencies}
                onUpdatePolicy={handleUpdatePolicy}
                riskTypes={riskTypes}
                initialSubTab={activeTab === 'accounts-brokerage' ? 'brokerage' : undefined}
                isDedicatedBrokeragePage={activeTab === 'accounts-brokerage'}
                transactions={transactions}
                onAddTransaction={async (newTxn) => {
                  await saveToDb('transactions', newTxn.id, newTxn);
                  setTransactions((current) => [
                    ...current.filter((transaction) => transaction.id !== newTxn.id),
                    newTxn,
                  ]);
                }}
                taxSettings={taxSettings}
              />
            )}
            

            {activeTab === 'reports' && (
              <ReportsLanding onSelectReport={handleNavigateTab} />
            )}

            {activeTab.startsWith('reports-') && (
              <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
                {activeTab === 'reports-production' ? (
                  <ProductionReport policies={policies} riskTypes={riskTypes} taxSettings={taxSettings} />
                ) : activeTab === 'reports-expiring' ? (
                  <ExpiringPoliciesReport policies={policies} />
                ) : activeTab === 'reports-officer' ? (
                  <RelationshipOfficerReport 
                    users={users} 
                    policies={policies} 
                    riskTypes={riskTypes}
                    onOfficerClick={(officerId) => {
                      setSelectedOfficerForPolicies(officerId);
                      setActiveTab('policies');
                    }}
                  />
                ) : activeTab === 'reports-claims' ? (
                  <ClaimsReport claims={claims} policies={policies} />
                ) : activeTab === 'reports-brokerage' ? (
                  <BrokerageReport policies={policies} riskTypes={riskTypes} />
                ) : (
                  <ProductionReport policies={policies} riskTypes={riskTypes} taxSettings={taxSettings} />
                )}
              </div>
            )}

            {activeTab === 'settings' && (
              <SettingsView
                activeModule={activeConfigurationModule}
                policies={policies}
                claims={claims}
                insuranceCompanies={insuranceCompanies}
                setInsuranceCompanies={setInsuranceCompanies}
                riskCategories={riskCategories}
                setRiskCategories={setRiskCategories}
                riskTypes={riskTypes}
                setRiskTypes={setRiskTypes}
                users={users}
                setUsers={setUsers}
                roles={roles}
                setRoles={setRoles}
                currencies={currencies}
                setCurrencies={setCurrencies}
                branches={branches}
                setBranches={setBranches}
                taxSettings={taxSettings}
                setTaxSettings={setTaxSettings}
                claimStatuses={claimStatuses}
                setClaimStatuses={setClaimStatuses}
              />
            )}
          </div>
        </main>
      </div>
      <SupportWidget accentColor={supportAccentColor} />
    </div>
  );
}
