import express from 'express';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import { prisma } from './src/prisma';
import { createRecordRouter } from './src/api/recordRoutes';
import { createSupabaseAuthMiddleware } from './src/api/auth';
import type { AuthenticatedRequest } from './src/api/auth';
import { INITIAL_ROLES } from './src/mockData';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT ?? 3002);

async function configureServer() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
  const verifyAccessToken = async (token: string) => {
    if (!supabaseUrl || !supabaseAnonKey) throw new Error('Supabase server environment is not configured.');
    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw Object.assign(new Error('Supabase rejected the access token.'), { code: String(response.status) });
    const user = await response.json() as { id: string; email?: string };
    return { uid: user.id, email: user.email };
  };
  const requireSupabaseAuth = createSupabaseAuthMiddleware(verifyAccessToken);

  app.use(express.json({ limit: '10mb' }));

  const allowedOrigins = new Set(
    (process.env.CORS_ORIGINS || process.env.APP_URL || '')
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.vary('Origin');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    } else if (origin && req.method === 'OPTIONS') {
      return res.sendStatus(403);
    }
    return next();
  });

  app.get('/api/prisma/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return res.json({ success: true, database: 'connected' });
    } catch (error) {
      console.error('Prisma database health check failed:', error);
      return res.status(503).json({ success: false, database: 'unavailable' });
    }
  });

  const legacyLoginAttempts = new Map<string, { count: number; windowStarted: number }>();
  app.post('/api/auth/migrate-firebase-login', async (req, res) => {
    const now = Date.now();
    for (const [key, value] of legacyLoginAttempts) {
      if (now - value.windowStarted >= 15 * 60_000) legacyLoginAttempts.delete(key);
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const attempt = legacyLoginAttempts.get(ip);
    if (attempt && now - attempt.windowStarted < 15 * 60_000 && attempt.count >= 8) {
      return res.status(429).json({ error: 'Too many sign-in attempts. Try again later.' });
    }
    if (!attempt || now - attempt.windowStarted >= 15 * 60_000) legacyLoginAttempts.set(ip, { count: 1, windowStarted: now });
    else legacyLoginAttempts.set(ip, { ...attempt, count: attempt.count + 1 });

    const firebaseApiKey = process.env.FIREBASE_WEB_API_KEY;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!firebaseApiKey || !supabaseUrl || !serviceRoleKey) {
      return res.status(503).json({ error: 'Legacy sign-in migration is not configured on the server.' });
    }
    if (!email || !password || password.length > 4096) return res.status(400).json({ error: 'Enter your email and password.' });

    try {
      const firebaseResponse = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseApiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      });
      if (!firebaseResponse.ok) return res.status(401).json({ error: 'Email or password is incorrect.' });
      const firebaseUser = await firebaseResponse.json() as {
        localId: string; email: string; emailVerified?: boolean; displayName?: string; photoUrl?: string;
      };

      const adminHeaders = {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
      };
      const listedUsers = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=1&per_page=1000`, { headers: adminHeaders });
      if (!listedUsers.ok) return res.status(503).json({ error: 'Could not look up the Supabase account for this email.' });
      const usersPayload = await listedUsers.json() as { users?: Array<{ id: string; email?: string }> };
      const existing = usersPayload.users?.find((user) => user.email?.toLowerCase() === firebaseUser.email.toLowerCase());
      const payload = {
        email: firebaseUser.email,
        password,
        // Firebase has just verified the existing credential, so complete the Supabase
        // email identity without forcing a second email confirmation during cutover.
        email_confirm: true,
        user_metadata: {
          firebase_uid: firebaseUser.localId,
          ...(firebaseUser.displayName ? { full_name: firebaseUser.displayName } : {}),
          ...(firebaseUser.photoUrl ? { avatar_url: firebaseUser.photoUrl } : {}),
        },
      };
      const destination = existing
        ? `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(existing.id)}`
        : `${supabaseUrl}/auth/v1/admin/users`;
      const supabaseResponse = await fetch(destination, {
        method: existing ? 'PUT' : 'POST',
        headers: adminHeaders,
        body: JSON.stringify(payload),
      });
      if (!supabaseResponse.ok) {
        console.error('Supabase first-login migration failed with status:', supabaseResponse.status);
        return res.status(503).json({ error: 'Your Firebase sign-in was verified, but account migration failed. Please try again or contact an administrator.' });
      }
      return res.json({ success: true, migrated: !existing });
    } catch (error) {
      console.error('Firebase first-login migration failed:', error instanceof Error ? error.message : 'Unknown error');
      return res.status(503).json({ error: 'The account migration service is unavailable.' });
    }
  });

  app.use(createRecordRouter({
    prisma,
    verifyAccessToken,
  }));
  app.post('/api/auth/invite', requireSupabaseAuth, async (req, res) => {
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!serviceRoleKey) return res.status(503).json({ error: 'Team invitations are not configured. Set SUPABASE_SERVICE_ROLE_KEY on the server.' });
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    try {
      const identity = (req as AuthenticatedRequest).authUser;
      const [userRecords, roleRecords] = await Promise.all([
        prisma.appRecord.findMany({ where: { collection: 'users' } }),
        prisma.appRecord.findMany({ where: { collection: 'roles' } }),
      ]);
      const actor = userRecords.find(({ data }) => data && typeof data === 'object' && 'email' in data
        && typeof data.email === 'string' && data.email.trim().toLowerCase() === (identity?.email || '').trim().toLowerCase());
      if (actor && actor.data && typeof actor.data === 'object' && 'status' in actor.data && actor.data.status === 'Suspended') {
        return res.status(403).json({ error: 'This SmartBroker account is suspended.' });
      }
      if (userRecords.length && !actor) return res.status(403).json({ error: 'This account is not provisioned in SmartBroker.' });
      const actorData = actor?.data && typeof actor.data === 'object' ? actor.data as Record<string, unknown> : {};
      const assignedIds = Array.isArray(actorData.roleIds)
        ? actorData.roleIds.filter((value): value is string => typeof value === 'string')
        : typeof actorData.roleId === 'string' ? [actorData.roleId] : [];
      const permissions = Array.isArray(actorData.customPermissions) && actorData.customPermissions.length
        ? actorData.customPermissions
        : [
          ...INITIAL_ROLES.filter((role) => assignedIds.includes(role.id)).flatMap((role) => role.permissions),
          ...roleRecords.filter((role) => assignedIds.includes(role.id) && role.data && typeof role.data === 'object' && 'permissions' in role.data && Array.isArray(role.data.permissions))
            .flatMap((role) => (role.data as { permissions: unknown[] }).permissions),
        ];
      if (userRecords.length && !permissions.includes('create_settings')) {
        return res.status(403).json({ error: 'Your role does not allow team invitations.' });
      }
      const response = await fetch(`${supabaseUrl}/auth/v1/invite`, {
        method: 'POST',
        headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          data: {},
          redirect_to: (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || (process.env.VERCEL_ENV === 'production' ? 'https://insurance-phelo.vercel.app' : undefined))
            ? `${(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || 'https://insurance-phelo.vercel.app').replace(/\/+$/, '')}/invite/accept`
            : undefined,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return res.status(response.status).json({ error: result.msg || result.message || 'Could not invite this user.' });
      return res.json({ success: true });
    } catch (error) {
      console.error('Supabase invitation failed:', error);
      return res.status(503).json({ error: 'Supabase invitation service is unavailable.' });
    }
  });
  app.use('/api/gemini', requireSupabaseAuth);
  app.use('/api/reminders/send', requireSupabaseAuth);

  // Initialize Gemini client lazily/safely
  const getAiClient = () => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  };

  // API Route: Document Parser via Gemini
  app.post('/api/gemini/parse-document', async (req, res) => {
    try {
      const { textContent, filename } = req.body;
      if (typeof textContent !== 'string' || !textContent.trim()) {
        return res.status(400).json({ success: false, error: 'Document text is required.' });
      }
      const ai = getAiClient();

      if (!ai) return res.status(503).json({ success: false, error: 'Document analysis is not configured.' });

      const prompt = `You are an expert insurance document analyst. Analyze the following document snippet or text from file "${filename || 'document.txt'}":
      
      "${textContent}"

      Extract structured JSON with fields:
      - documentType: string (e.g. Policy Certificate, Loss Run Report, Endorsement, Claim Evidence, Tax/Legal)
      - policyNumber: string
      - insuranceCompanyName: string
      - policyType: string
      - coverageLimit: string
      - annualPremium: string
      - effectiveDate: string (YYYY-MM-DD format if possible)
      - expirationDate: string (YYYY-MM-DD format if possible)
      - keyTerms: array of strings
      - summary: string concise 2-sentence summary
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-3.6-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });

      const extracted = JSON.parse(response.text || '{}');
      return res.json({ success: true, extracted });
    } catch (error: any) {
      console.error('Error parsing document:', error);
      return res.status(500).json({
        success: false,
        error: error.message || 'Failed to analyze document',
      });
    }
  });

  // API Route: Draft Renewal Reminder Copy
  app.post('/api/gemini/draft-reminder', async (req, res) => {
    try {
      const { clientName, policyName, policyNumber, insuranceCompany, daysToExpiry, expirationDate, premium } = req.body;
      const ai = getAiClient();

      if (!ai) return res.status(503).json({ success: false, error: 'Reminder drafting is not configured.' });

      const prompt = `You are a professional insurance broker assistant. Draft a personalized renewal reminder email and SMS for:
      - Client Name: ${clientName}
      - Policy Name: ${policyName}
      - Policy #: ${policyNumber}
      - Insurance Company: ${insuranceCompany}
      - Days Until Expiry: ${daysToExpiry} days
      - Expiration Date: ${expirationDate}
      - Estimated Premium: $${premium}

      Return a JSON object with:
      - email: { subject: string, body: string }
      - sms: string (under 160 characters, direct and actionable)
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-3.6-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });

      const draft = JSON.parse(response.text || '{}');
      return res.json({ success: true, ...draft });
    } catch (error: any) {
      console.error('Error drafting reminder:', error);
      return res.status(500).json({ success: false, error: error.message });
    }
  });

  // API Route: Assess Claim Risk
  app.post('/api/gemini/assess-claim', async (req, res) => {
    try {
      const { claimTitle, lossDescription, claimedAmount, policyType, policyLimit } = req.body;
      const ai = getAiClient();

      if (!ai) return res.status(503).json({ success: false, error: 'Claim assessment is not configured.' });

      const prompt = `Analyze this insurance claim for risk assessment and coverage alignment:
      - Claim Title: ${claimTitle}
      - Policy Type: ${policyType}
      - Policy Limit: ${policyLimit}
      - Claimed Loss Amount: $${claimedAmount}
      - Description: ${lossDescription}

      Return JSON with:
      - riskLevel: "Low Risk" | "Moderate Risk" | "High Risk" | "Potential Fraud Warning"
      - coverageScopeScore: number 0 to 100
      - recommendation: string
      - keyFactors: array of strings
      - suggestedNextSteps: array of strings
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-3.6-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });

      const assessment = JSON.parse(response.text || '{}');
      return res.json({ success: true, assessment });
    } catch (error: any) {
      console.error('Error assessing claim:', error);
      return res.status(500).json({ success: false, error: error.message });
    }
  });

  // API Route: Continuous Coverage Audit / Gap Analysis
  app.post('/api/gemini/coverage-audit', async (req, res) => {
    try {
      const { clientName, industry, annualRevenue, employeeCount, currentPolicies } = req.body;
      const ai = getAiClient();

      if (!ai) return res.status(503).json({ success: false, error: 'Coverage audit is not configured.' });

      const prompt = `Evaluate coverage gaps for client:
      - Name: ${clientName}
      - Industry: ${industry}
      - Revenue: $${annualRevenue}
      - Employees: ${employeeCount}
      - Active Policies: ${JSON.stringify(currentPolicies || [])}

      Return JSON with:
      - overallHealthScore: number 0 to 100
      - riskGrade: string (e.g. A, B+, B, C)
      - identifiedGaps: array of objects { coverageType: string, gapReason: string, priority: "High"|"Medium"|"Low", estimatedCost: string }
      - recommendations: array of strings
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-3.6-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });

      const audit = JSON.parse(response.text || '{}');
      return res.json({ success: true, audit });
    } catch (error: any) {
      console.error('Error conducting coverage audit:', error);
      return res.status(500).json({ success: false, error: error.message });
    }
  });

  // Simulated Email/SMS Delivery Dispatch
  app.post('/api/reminders/send', (req, res) => {
    const { clientEmail, clientPhone, channel, subject, message, policyId } = req.body;
    const sentAt = new Date().toISOString();
    return res.json({
      success: true,
      dispatchId: `DISP-${Math.floor(100000 + Math.random() * 900000)}`,
      status: 'Delivered',
      sentAt,
      channel,
      recipient: channel === 'SMS' ? clientPhone : clientEmail,
      messagePreview: message.substring(0, 100) + '...',
    });
  });

  // Vite middleware for dev or Static serve for prod
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const publicPath = path.join(process.cwd(), 'public');
    const preventHtmlCaching = (res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };
    app.use(express.static(publicPath, {
      setHeaders: (res, filePath) => {
        if (path.basename(filePath) === 'index.html') preventHtmlCaching(res);
      },
    }));
    app.get('*', (req, res) => {
      preventHtmlCaching(res);
      res.sendFile(path.join(publicPath, 'index.html'));
    });
  }

  // Vercel detects the default export and runs this Express app as a
  // serverless function. Keep the listener for local development only.
  if (process.env.NODE_ENV !== 'production') {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`SmartBroker Express server running on http://0.0.0.0:${PORT}`);
    });
  }
}

void configureServer();

export default app;
