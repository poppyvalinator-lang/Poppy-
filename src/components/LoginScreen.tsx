import React, { useState } from 'react';
import { signInAnonymously, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, ShieldCheck, User as UserIcon } from 'lucide-react';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  MAX_NAME_LENGTH,
  OperationType,
  OWNER_ADMIN_EMAIL,
  VALID_ID_PATTERN,
} from '../firebase';
import type { UserRole, VerifiedSession } from '../types';

interface LoginScreenProps {
  firebaseUser: User | null;
  passwordsConfigured: boolean;
  usingEnvPasswords: boolean;
  onPasswordsConfigured: () => void;
  onAuthenticated: (session: VerifiedSession) => void;
}

/**
 * Login screen for Zablon Chat.
 * Handles:
 * 1. First-time password setup (if .env passwords are not set yet)
 * 2. Friend login (name + shared password)
 * 3. Zablon's separate admin login (admin password)
 * 4. Google Sign-In step so Firestore security rules can verify each user's UID
 */
export function LoginScreen({
  firebaseUser,
  passwordsConfigured,
  usingEnvPasswords,
  onPasswordsConfigured,
  onAuthenticated,
}: LoginScreenProps) {
  // Switch between Friend login and Zablon's Admin login.
  const [activeTab, setActiveTab] = useState<UserRole>('friend');

  // Form inputs for Friend & Admin login.
  const [friendName, setFriendName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Form inputs for first-time setup (only shown if .env has no passwords yet).
  const [setupFriendPass, setSetupFriendPass] = useState('');
  const [setupAdminPass, setSetupAdminPass] = useState('');

  // Loading & error messages.
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Holds the verified server session while waiting for the user to finish Google Sign-In.
  const [pendingSession, setPendingSession] = useState<VerifiedSession | null>(null);

  // State for resetting a forgotten admin password using Zablon's Google account.
  const [isResettingAdmin, setIsResettingAdmin] = useState(false);
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);

  // Optional setup form toggle (never shown by default on app launch).
  const [showSetupForm, setShowSetupForm] = useState(false);

  // Checks if the current Firebase Google user is allowed to open the Admin inbox.
  async function checkIsAdminUser(user: User): Promise<boolean> {
    if (user.emailVerified && user.email === OWNER_ADMIN_EMAIL) {
      return true;
    }
    if (!VALID_ID_PATTERN.test(user.uid)) return false;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      return adminSnap.exists();
    } catch {
      return false;
    }
  }

  // Creates or updates the friend's private conversation document in Firestore.
  async function ensureFriendConversation(user: User, cleanName: string) {
    if (!VALID_ID_PATTERN.test(user.uid)) {
      throw new Error('Invalid user ID format.');
    }
    const convPath = `conversations/${user.uid}`;
    const convRef = doc(db, 'conversations', user.uid);
    try {
      const existingSnap = await getDoc(convRef);
      if (!existingSnap.exists()) {
        await setDoc(convRef, {
          friendUid: user.uid,
          friendName: cleanName,
          lastMessageText: '',
          lastMessageSender: 'none',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (existingSnap.data().friendName !== cleanName) {
        await updateDoc(convRef, {
          friendName: cleanName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, convPath);
    }
  }

  // Completes login once both the app password AND Firebase Google Auth are ready.
  async function finalizeWithFirebaseUser(session: VerifiedSession, user: User) {
    if (session.role === 'friend') {
      await ensureFriendConversation(user, session.name);
      onAuthenticated(session);
      return;
    }

    const allowedAdmin = await checkIsAdminUser(user);
    if (!allowedAdmin) {
      setErrorMessage(
        `Signed in as ${user.email || 'another account'}. Please sign in with Zablon's owner Google account (${OWNER_ADMIN_EMAIL}) to open the admin inbox.`
      );
      setPendingSession(session);
      return;
    }
    onAuthenticated(session);
  }

  // Handles first-time password setup when .env is empty.
  async function handleSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage('');
    setIsSubmitting(true);

    try {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          friendPassword: setupFriendPass.trim(),
          adminPassword: setupAdminPass.trim(),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setErrorMessage(data.error || 'Could not save passwords. Please try again.');
        return;
      }
      setSetupFriendPass('');
      setSetupAdminPass('');
      setShowSetupForm(false);
      onPasswordsConfigured();
    } catch {
      setErrorMessage('Could not reach the server. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  // Handles Friend or Admin password login.
  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage('');

    const cleanName = friendName.trim().slice(0, MAX_NAME_LENGTH);
    if (activeTab === 'friend' && cleanName.length === 0) {
      setErrorMessage('Please type your name so Zablon knows who is messaging.');
      return;
    }
    if (!password) {
      setErrorMessage('Please enter the password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: activeTab,
          password,
          name: activeTab === 'friend' ? cleanName : 'Zablon',
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        role?: UserRole;
        name?: string;
        token?: string;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.token || !data.role || !data.name) {
        setErrorMessage(data.error || 'Incorrect password. Please try again.');
        return;
      }

      const verifiedSession: VerifiedSession = {
        role: data.role,
        name: data.name,
        token: data.token,
      };

      // Friends log in directly with only their name + shared password (no Google account needed).
      if (verifiedSession.role === 'friend') {
        let friendUser = firebaseUser;
        if (!friendUser || !friendUser.isAnonymous) {
          if (friendUser) {
            await signOut(auth);
          }
          try {
            const anonCred = await signInAnonymously(auth);
            friendUser = anonCred.user;
          } catch (authErr) {
            const errMsg = authErr instanceof Error ? authErr.message : '';
            if (
              errMsg.includes('operation-not-allowed') ||
              errMsg.includes('admin-restricted-operation')
            ) {
              setErrorMessage(
                'Anonymous sign-in is not turned on yet in Firebase Console. Enable Authentication -> Sign-in method -> Anonymous so friends can join without a Google account.'
              );
              return;
            }
            throw authErr;
          }
        }
        await finalizeWithFirebaseUser(verifiedSession, friendUser);
        return;
      }

      // Admin login: if already signed into Google, verify admin account right away.
      if (firebaseUser && !firebaseUser.isAnonymous) {
        await finalizeWithFirebaseUser(verifiedSession, firebaseUser);
      } else {
        // Otherwise show Step 2 so Google's popup opens directly from a button click.
        setPendingSession(verifiedSession);
      }
    } catch {
      setErrorMessage('Network error while checking password. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  // Opens Google Sign-In popup when the user clicks "Continue with Google".
  async function handleGoogleConnect() {
    if (!pendingSession) return;
    setErrorMessage('');
    setIsSubmitting(true);
    try {
      const credential = await signInWithPopup(auth, googleProvider);
      await finalizeWithFirebaseUser(pendingSession, credential.user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled.';
      if (msg.includes('popup-closed-by-user')) {
        setErrorMessage('Sign-in popup was closed. Click the button again to continue.');
      } else {
        setErrorMessage('Could not complete Google sign-in. Please allow popups and try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  // Verifies Zablon's Google account and saves a new admin password on the server.
  async function handleAdminPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage('');

    const cleanPass = newAdminPassword.trim();
    if (cleanPass.length < 6 || cleanPass.length > 100) {
      setErrorMessage('New admin password must be between 6 and 100 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      let verifiedUser = firebaseUser;
      if (!verifiedUser || verifiedUser.email !== OWNER_ADMIN_EMAIL || !verifiedUser.emailVerified) {
        const credential = await signInWithPopup(auth, googleProvider);
        verifiedUser = credential.user;
      }

      if (verifiedUser.email !== OWNER_ADMIN_EMAIL || !verifiedUser.emailVerified) {
        setErrorMessage(
          `Signed in as ${verifiedUser.email || 'another account'}. Please sign in with ${OWNER_ADMIN_EMAIL} to reset the admin password.`
        );
        return;
      }

      const idToken = await verifiedUser.getIdToken(true);
      const res = await fetch('/api/auth/reset-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken, newAdminPassword: cleanPass }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        role?: UserRole;
        name?: string;
        token?: string;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.token || !data.role || !data.name) {
        setErrorMessage(data.error || 'Could not reset admin password. Please try again.');
        return;
      }

      setNewAdminPassword('');
      setIsResettingAdmin(false);
      onPasswordsConfigured();
      onAuthenticated({ role: data.role, name: data.name, token: data.token });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user')) {
        setErrorMessage('Google sign-in popup was closed. Please try again.');
      } else {
        setErrorMessage('Could not verify your Google account. Please allow popups and try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f7f8fa] flex flex-col justify-center py-8 px-4 sm:px-6">
      <div className="w-full max-w-md mx-auto">
        {/* App Header */}
        <div className="text-center mb-8">
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Zablon Chat
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Private one-to-one messaging with Zablon
          </p>
        </div>

        {/* Main Card */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs">
          {showSetupForm && !passwordsConfigured ? (
            /* Optional Password Setup Card (only opened if user explicitly clicks it) */
            <form onSubmit={handleSetupSubmit} className="space-y-5">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Set chat passwords
                </h2>
                <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                  Set the shared password for your friends and your private admin password. You can also set{' '}
                  <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">FRIEND_PASSWORD</code> and{' '}
                  <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">ADMIN_PASSWORD</code> in{' '}
                  <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">.env</code>.
                </p>
              </div>

              {errorMessage && (
                <div role="alert" className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-700">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div>
                <label htmlFor="setup-friend-pass" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Shared Friend Password
                </label>
                <input
                  id="setup-friend-pass"
                  type="text"
                  value={setupFriendPass}
                  onChange={(e) => setSetupFriendPass(e.target.value)}
                  placeholder="Enter shared friend password"
                  required
                  minLength={4}
                  maxLength={100}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                />
              </div>

              <div>
                <label htmlFor="setup-admin-pass" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Zablon Admin Password
                </label>
                <input
                  id="setup-admin-pass"
                  type="password"
                  value={setupAdminPass}
                  onChange={(e) => setSetupAdminPass(e.target.value)}
                  placeholder="Choose a private admin password"
                  required
                  minLength={6}
                  maxLength={100}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {isSubmitting ? 'Saving...' : 'Save Passwords'}
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSetupForm(false);
                  setErrorMessage('');
                }}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                Back to login
              </button>
            </form>
          ) : pendingSession ? (
            /* Step 2: Connect Google Account for Firestore security isolation */
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    Password verified
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                    {pendingSession.role === 'admin'
                      ? 'Sign in with Zablon’s Google account to unlock all private friend conversations.'
                      : `Hi ${pendingSession.name}! Connect your Google account so your chat with Zablon stays private and locked to you.`}
                  </p>
                </div>
              </div>

              {errorMessage && (
                <div role="alert" className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-700">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleConnect}
                disabled={isSubmitting}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {isSubmitting
                  ? 'Connecting...'
                  : firebaseUser
                    ? 'Switch Google Account'
                    : 'Continue with Google'}
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setPendingSession(null);
                  setErrorMessage('');
                }}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                Back to password login
              </button>
            </div>
          ) : isResettingAdmin ? (
            /* Reset Forgotten Admin Password via Owner Google Account */
            <form onSubmit={handleAdminPasswordReset} className="space-y-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Reset admin password
                </h2>
                <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                  Verify your identity with Zablon’s Google account ({OWNER_ADMIN_EMAIL}) to set a new admin password.
                </p>
              </div>

              {errorMessage && (
                <div role="alert" className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-700">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div>
                <label htmlFor="new-admin-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                  New Admin Password
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="new-admin-password"
                    type={showResetPassword ? 'text' : 'password'}
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    placeholder="Choose a new admin password (6+ chars)"
                    required
                    minLength={6}
                    maxLength={100}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-11 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPassword((prev) => !prev)}
                    aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg"
                  >
                    {showResetPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {isSubmitting ? 'Verifying & saving...' : 'Verify with Google & Reset'}
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsResettingAdmin(false);
                  setErrorMessage('');
                  setNewAdminPassword('');
                }}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                Back to login
              </button>
            </form>
          ) : (
            /* Step 1: Standard Friend or Zablon Admin Login */
            <div>
              {/* Mode Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'friend'}
                  onClick={() => {
                    setActiveTab('friend');
                    setErrorMessage('');
                    setPassword('');
                  }}
                  className={`min-h-[40px] rounded-lg text-sm font-medium transition-colors whitespace-nowrap px-3 ${
                    activeTab === 'friend'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Friend Login
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'admin'}
                  onClick={() => {
                    setActiveTab('admin');
                    setErrorMessage('');
                    setPassword('');
                  }}
                  className={`min-h-[40px] rounded-lg text-sm font-medium transition-colors whitespace-nowrap px-3 ${
                    activeTab === 'admin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Zablon (Admin)
                </button>
              </div>

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                {errorMessage && (
                  <div role="alert" className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-700">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                {activeTab === 'friend' && (
                  <div>
                    <label htmlFor="friend-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Your Name
                    </label>
                    <div className="relative">
                      <UserIcon className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="friend-name"
                        type="text"
                        value={friendName}
                        onChange={(e) => setFriendName(e.target.value)}
                        placeholder="Enter your name"
                        maxLength={MAX_NAME_LENGTH}
                        autoComplete="name"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="chat-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                    {activeTab === 'admin' ? 'Admin Password' : 'Shared Password'}
                  </label>
                  <div className="relative">
                    <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="chat-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        activeTab === 'admin'
                          ? 'Enter Zablon’s admin password'
                          : 'Enter the shared password'
                      }
                      maxLength={100}
                      autoComplete="current-password"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-11 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full min-h-[44px] mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  {isSubmitting
                    ? 'Checking...'
                    : activeTab === 'admin'
                      ? 'Open Admin Inbox'
                      : 'Enter Private Chat'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>

              {activeTab === 'admin' && !usingEnvPasswords && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                  {!passwordsConfigured && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowSetupForm(true);
                        setErrorMessage('');
                      }}
                      className="min-h-[40px] px-3 text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4"
                    >
                      Configure passwords
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsResettingAdmin(true);
                      setErrorMessage('');
                    }}
                    className="min-h-[40px] px-3 text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4"
                  >
                    Forgot admin password?
                  </button>
                </div>
              )}

              <p className="mt-4 text-xs text-slate-500 text-center leading-relaxed">
                {activeTab === 'friend'
                  ? 'Your messages are private and visible only to you and Zablon.'
                  : usingEnvPasswords
                    ? 'Admin credentials are verified on the server from .env.'
                    : 'Sign in with Zablon’s admin password to view all friend conversations.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
