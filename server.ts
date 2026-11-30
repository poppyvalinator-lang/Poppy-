import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';

// -----------------------------------------------------------------------------
// Zablon Chat Backend Server
// -----------------------------------------------------------------------------
// Why do we have a small Express server?
// Passwords (like FRIEND_PASSWORD and ADMIN_PASSWORD) should NEVER be placed in
// frontend React code because anyone can inspect browser JavaScript.
// Keeping password checks here on the server ensures secrets stay hidden in .env.
// -----------------------------------------------------------------------------

const app = express();
const PORT = 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Read JSON request bodies (limit size to prevent oversized payload abuse).
app.use(express.json({ limit: '16kb' }));

// Ephemeral signing secret for short-lived session tokens (falls back to a random
// key in memory if SESSION_SECRET is not provided in environment variables).
const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

// Local server-only store for salted scrypt password hashes created during
// first-time setup (used ONLY when .env passwords are not set yet).
const DATA_DIR = path.resolve(process.cwd(), '.data');
const PASSCODE_FILE = path.join(DATA_DIR, 'passcodes.json');

const OWNER_ADMIN_EMAIL = 'kirimisavlon@gmail.com';

// Initialize Firebase Admin SDK with only projectId so we can verify Google
// Sign-In ID tokens during admin password recovery (needs no IAM permissions).
function getFirebaseProjectId(): string | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
    if (
      typeof parsed.projectId === 'string' &&
      parsed.projectId.length > 0 &&
      parsed.projectId !== 'remixed-project-id'
    ) {
      return parsed.projectId;
    }
    return null;
  } catch {
    return null;
  }
}

const FIREBASE_PROJECT_ID = getFirebaseProjectId();
const firebaseAdminApp = FIREBASE_PROJECT_ID
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: FIREBASE_PROJECT_ID })
  : null;

interface StoredPasscodes {
  friendHash: string;
  adminHash: string;
  claimedAt: string;
}

// Hashes a plain-text password with a random salt using Node's built-in scrypt.
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

// Safely compares a typed password against a stored "salt:hash" string.
function verifyHashedPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expectedBuffer = Buffer.from(keyHex, 'hex');
  const actualBuffer = crypto.scryptSync(password, salt, 64);
  if (expectedBuffer.length !== actualBuffer.length) return false;
  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}

// Safely compares a typed password against an environment variable string.
function verifyPlainEnvPassword(input: string, envValue: string): boolean {
  const inputHash = crypto.createHash('sha256').update(input).digest();
  const envHash = crypto.createHash('sha256').update(envValue).digest();
  return crypto.timingSafeEqual(inputHash, envHash);
}

// Reads the saved first-run password hashes if they exist.
function readStoredPasscodes(): StoredPasscodes | null {
  try {
    if (!fs.existsSync(PASSCODE_FILE)) return null;
    const raw = fs.readFileSync(PASSCODE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredPasscodes>;
    if (typeof parsed.friendHash === 'string' && typeof parsed.adminHash === 'string') {
      return {
        friendHash: parsed.friendHash,
        adminHash: parsed.adminHash,
        claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

// Creates a signed session token (valid for 24 hours) so the client can prove
// it passed the password check without storing passwords in the browser.
function createSessionToken(role: 'friend' | 'admin', name: string): string {
  const payload = {
    role,
    name,
    exp: Date.now() + 24 * 60 * 60 * 1000,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

// Verifies a Bearer token sent in the Authorization header.
function verifySessionToken(token: string): { role: 'friend' | 'admin'; name: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(encodedPayload)
    .digest('base64url');

  const sigBufA = Buffer.from(providedSig);
  const sigBufB = Buffer.from(expectedSig);
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as {
      role?: unknown;
      name?: unknown;
      exp?: unknown;
    };
    if (
      (parsed.role === 'friend' || parsed.role === 'admin') &&
      typeof parsed.name === 'string' &&
      typeof parsed.exp === 'number' &&
      parsed.exp > Date.now()
    ) {
      return { role: parsed.role, name: parsed.name };
    }
    return null;
  } catch {
    return null;
  }
}

// Helper to check whether passwords are configured via .env or first-time setup.
function getPasswordConfigState() {
  const envFriend = (process.env.FRIEND_PASSWORD || '').trim();
  const envAdmin = (process.env.ADMIN_PASSWORD || '').trim();
  const stored = readStoredPasscodes();

  const friendConfigured = envFriend.length > 0 || stored !== null;
  const adminConfigured = envAdmin.length > 0 || stored !== null;

  return {
    configured: friendConfigured && adminConfigured,
    usingEnv: envFriend.length > 0 && envAdmin.length > 0,
    envFriend,
    envAdmin,
    stored,
  };
}

// -----------------------------------------------------------------------------
// API Routes
// -----------------------------------------------------------------------------

// Tells the frontend whether passwords have been configured yet.
app.get('/api/auth/status', (_req: Request, res: Response) => {
  const state = getPasswordConfigState();
  res.json({
    configured: state.configured,
    usingEnv: state.usingEnv,
  });
});

// One-time setup route: lets Zablon choose the Friend and Admin passwords
// right in the browser if .env variables have not been set yet.
app.post('/api/auth/setup', (req: Request, res: Response) => {
  const state = getPasswordConfigState();
  if (state.configured) {
    res.status(409).json({ error: 'Passwords are already configured.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const friendPassword = typeof body?.friendPassword === 'string' ? body.friendPassword.trim() : '';
  const adminPassword = typeof body?.adminPassword === 'string' ? body.adminPassword.trim() : '';

  if (friendPassword.length < 4 || friendPassword.length > 100) {
    res.status(400).json({ error: 'Friend password must be between 4 and 100 characters.' });
    return;
  }
  if (adminPassword.length < 6 || adminPassword.length > 100) {
    res.status(400).json({ error: 'Admin password must be between 6 and 100 characters.' });
    return;
  }
  if (friendPassword === adminPassword) {
    res.status(400).json({ error: 'Admin password must be different from the friend password.' });
    return;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const record: StoredPasscodes = {
    friendHash: hashPassword(friendPassword),
    adminHash: hashPassword(adminPassword),
    claimedAt: new Date().toISOString(),
  };
  fs.writeFileSync(PASSCODE_FILE, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });

  res.status(201).json({ ok: true });
});

// Verifies either the Friend shared password or Zablon's Admin password.
app.post('/api/auth/login', (req: Request, res: Response) => {
  const state = getPasswordConfigState();
  if (!state.configured) {
    res.status(503).json({ error: 'Passwords have not been set up yet. Complete first-time setup first.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const role = body?.role;
  const password = typeof body?.password === 'string' ? body.password : '';
  const rawName = typeof body?.name === 'string' ? body.name.trim() : '';

  if (role !== 'friend' && role !== 'admin') {
    res.status(400).json({ error: 'Invalid login role.' });
    return;
  }

  if (password.length === 0 || password.length > 100) {
    res.status(400).json({ error: 'Please enter a password.' });
    return;
  }

  if (role === 'friend') {
    if (rawName.length < 1 || rawName.length > 60) {
      res.status(400).json({ error: 'Please enter your name (1 to 60 characters).' });
      return;
    }

    // Check .env password first; fall back to hashed setup password if .env is empty.
    const isMatch = state.envFriend.length > 0
      ? verifyPlainEnvPassword(password, state.envFriend)
      : state.stored !== null && verifyHashedPassword(password, state.stored.friendHash);

    if (!isMatch) {
      res.status(401).json({ error: 'Wrong password. Please check the shared password from Zablon.' });
      return;
    }

    const token = createSessionToken('friend', rawName);
    res.json({ ok: true, role: 'friend', name: rawName, token });
    return;
  }

  // Admin login check
  const isAdminMatch = state.envAdmin.length > 0
    ? verifyPlainEnvPassword(password, state.envAdmin)
    : state.stored !== null && verifyHashedPassword(password, state.stored.adminHash);

  if (!isAdminMatch) {
    res.status(401).json({ error: 'Wrong admin password. Please try again.' });
    return;
  }

  const token = createSessionToken('admin', 'Zablon');
  res.json({ ok: true, role: 'admin', name: 'Zablon', token });
});

// Lets Zablon reset a forgotten admin password by proving his identity with
// his verified owner Google account (kirimisavlon@gmail.com).
app.post('/api/auth/reset-admin', async (req: Request, res: Response) => {
  const state = getPasswordConfigState();
  if (state.envAdmin.length > 0) {
    res.status(409).json({
      error: 'Admin password is set via the ADMIN_PASSWORD environment variable. Update it in .env or Secrets.',
    });
    return;
  }

  if (!firebaseAdminApp) {
    res.status(503).json({ error: 'Firebase project is not configured on this server.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const idToken = typeof body?.idToken === 'string' ? body.idToken.trim() : '';
  const newAdminPassword = typeof body?.newAdminPassword === 'string' ? body.newAdminPassword.trim() : '';

  if (!idToken) {
    res.status(400).json({ error: 'Google verification token is missing.' });
    return;
  }

  if (newAdminPassword.length < 6 || newAdminPassword.length > 100) {
    res.status(400).json({ error: 'New admin password must be between 6 and 100 characters.' });
    return;
  }

  try {
    const decoded = await getAdminAuth(firebaseAdminApp).verifyIdToken(idToken);
    if (!decoded.email_verified || decoded.email !== OWNER_ADMIN_EMAIL) {
      res.status(403).json({
        error: `Only Zablon's verified Google account (${OWNER_ADMIN_EMAIL}) can reset the admin password.`,
      });
      return;
    }

    const existing = state.stored;
    if (existing && verifyHashedPassword(newAdminPassword, existing.friendHash)) {
      res.status(400).json({ error: 'Admin password must be different from the friend password.' });
      return;
    }
    if (state.envFriend.length > 0 && verifyPlainEnvPassword(newAdminPassword, state.envFriend)) {
      res.status(400).json({ error: 'Admin password must be different from the friend password.' });
      return;
    }

    fs.mkdirSync(DATA_DIR, { recursive: true });
    const record: StoredPasscodes = {
      friendHash: existing ? existing.friendHash : hashPassword(crypto.randomBytes(16).toString('hex')),
      adminHash: hashPassword(newAdminPassword),
      claimedAt: new Date().toISOString(),
    };
    fs.writeFileSync(PASSCODE_FILE, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });

    const token = createSessionToken('admin', 'Zablon');
    res.json({ ok: true, role: 'admin', name: 'Zablon', token });
  } catch {
    res.status(401).json({ error: 'Could not verify your Google account. Please sign in again and retry.' });
  }
});

// Optional check for an existing in-memory session token.
app.get('/api/auth/session', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const session = token ? verifySessionToken(token) : null;
  if (!session) {
    res.status(401).json({ error: 'Session invalid or expired.' });
    return;
  }
  res.json({ ok: true, ...session });
});

// -----------------------------------------------------------------------------
// Frontend Hosting (Vite in Development, Built Files in Production)
// -----------------------------------------------------------------------------
async function startServer() {
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Zablon Chat server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Zablon Chat server:', err);
  process.exit(1);
});
