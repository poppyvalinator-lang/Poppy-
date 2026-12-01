import { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { LogOut } from 'lucide-react';
import { auth } from './firebase';
import { AdminDashboard } from './components/AdminDashboard';
import { ChatRoom } from './components/ChatRoom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import type { VerifiedSession } from './types';

/**
 * Root component for Zablon Chat.
 * Waits for Firebase Auth and password configuration status before rendering
 * either the Login screen, the Friend's private chat, or Zablon's Admin inbox.
 */
export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [passwordsConfigured, setPasswordsConfigured] = useState<boolean | null>(null);
  const [usingEnvPasswords, setUsingEnvPasswords] = useState(false);

  // Holds the verified login role ('friend' or 'admin') in memory.
  const [session, setSession] = useState<VerifiedSession | null>(null);

  // Listen to Firebase Auth state changes.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Check whether the server has FRIEND_PASSWORD and ADMIN_PASSWORD configured.
  async function loadPasswordStatus() {
    try {
      const res = await fetch('/api/auth/status');
      const data = (await res.json()) as { configured?: boolean; usingEnv?: boolean };
      setPasswordsConfigured(Boolean(data.configured));
      setUsingEnvPasswords(Boolean(data.usingEnv));
    } catch {
      setPasswordsConfigured(false);
    }
  }

  useEffect(() => {
    void loadPasswordStatus();
  }, []);

  // Clears the active session. Friends keep their device's anonymous chat ID
  // so logging back in later restores their conversation with Zablon.
  async function handleSignOut() {
    const currentRole = session?.role;
    setSession(null);
    if (currentRole === 'admin') {
      await signOut(auth);
    }
  }

  // Wait briefly while initial auth and server status load.
  if (!authReady || passwordsConfigured === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f7f8fa] text-sm text-slate-500">
        Loading Zablon Chat...
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {!session || !firebaseUser ? (
        <LoginScreen
          firebaseUser={firebaseUser}
          passwordsConfigured={passwordsConfigured}
          usingEnvPasswords={usingEnvPasswords}
          onPasswordsConfigured={() => void loadPasswordStatus()}
          onAuthenticated={(verified) => setSession(verified)}
        />
      ) : session.role === 'admin' ? (
        <AdminDashboard onSignOut={() => void handleSignOut()} />
      ) : (
        /* Friend View: balanced 2-column frame on desktop, full-screen chat on mobile */
        <div className="h-[100dvh] w-full flex bg-[#f7f8fa] overflow-hidden">
          <aside className="hidden lg:flex lg:w-72 shrink-0 flex-col justify-between bg-white border-r border-slate-200 p-6">
            <div>
              <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
                Zablon Chat
              </h1>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                You are in a private one-to-one chat with Zablon. Other friends cannot see your messages.
              </p>

              <div className="mt-8 pt-6 border-t border-slate-100 space-y-3 text-sm">
                <div>
                  <span className="block text-xs text-slate-400">Signed in as</span>
                  <span className="font-medium text-slate-900">{session.name}</span>
                </div>
                <div>
                  <span className="block text-xs text-slate-400">Chatting with</span>
                  <span className="font-medium text-slate-900">Zablon</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </aside>

          <main className="flex-1 min-w-0 h-full">
            <ChatRoom
              friendUid={firebaseUser.uid}
              friendName={session.name}
              viewerRole="friend"
              viewerName={session.name}
              onSignOut={() => void handleSignOut()}
            />
          </main>
        </div>
      )}
    </ErrorBoundary>
  );
}
