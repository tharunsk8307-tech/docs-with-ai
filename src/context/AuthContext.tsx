import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile as updateFirebaseProfile,
  type User,
} from 'firebase/auth';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { clearDriveAccessToken } from '../lib/googleDrive';
import { clearDbCache } from '../lib/db';
import '../lib/nativeBridge';
import type { PreferredLanguage, ThemeMode, UserProfile } from '../types';

const ADMIN_EMAIL = 'tharunsk8307@gmail.com';

type EditableProfileFields = Partial<
  Pick<
    UserProfile,
    'displayName' | 'preferredLanguage' | 'preferredModel' | 'theme' | 'bio' | 'organization' | 'jobTitle' | 'studyFocus'
  >
>;

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  isAdmin: boolean;
  theme: ThemeMode;
  signInWithGoogle: () => Promise<void>;
  signInWithIdentifier: (identifier: string, password: string) => Promise<void>;
  registerWithCredentials: (username: string, email: string, password: string) => Promise<void>;
  sendPasswordReset: (identifier: string) => Promise<void>;
  signOut: () => Promise<void>;
  toggleTheme: () => void;
  updatePreferences: (updates: EditableProfileFields) => Promise<void>;
  deleteProfile: () => Promise<void>;
}

const USERNAME_PATTERN = /^[a-z0-9_-]{3,30}$/;

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

function formatAuthError(err: unknown): Error {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return new Error('Invalid username/email or password.');
    case 'auth/invalid-email':
      return new Error('Please enter a valid email address.');
    case 'auth/email-already-in-use':
      return new Error('An account with this email address already exists.');
    case 'auth/weak-password':
      return new Error('Password is too weak. Use at least 8 characters.');
    case 'auth/too-many-requests':
      return new Error('Too many attempts. Please wait a moment and try again.');
    case 'auth/operation-not-allowed':
      return new Error('Email/Password sign-in is not enabled yet in Firebase Authentication. Please enable it in Firebase Console → Authentication → Sign-in method.');
    case 'auth/user-disabled':
      return new Error('This account has been disabled.');
    default:
      return err instanceof Error ? err : new Error('Authentication failed. Please try again.');
  }
}

async function resolveIdentifierToEmail(identifier: string): Promise<string | null> {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }
  const normalized = normalizeUsername(trimmed);
  if (!USERNAME_PATTERN.test(normalized)) {
    return null;
  }
  const snap = await getDoc(doc(db, 'usernames', normalized));
  if (!snap.exists()) return null;
  const email = snap.data()?.email;
  return typeof email === 'string' && email.includes('@') ? email.toLowerCase() : null;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function readStoredTheme(): ThemeMode {
  try {
    return window.localStorage.getItem('documind_theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function writeStoredTheme(mode: ThemeMode) {
  try {
    window.localStorage.setItem('documind_theme', mode);
  } catch {
    // Ignore storage errors in restricted/sandboxed browser contexts
  }
}

function applyThemeClass(mode: ThemeMode) {
  try {
    const root = document.documentElement;
    if (mode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  } catch {
    // Ignore DOM access errors outside standard browser contexts
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => readStoredTheme());

  useEffect(() => {
    applyThemeClass(theme);
    writeStoredTheme(theme);
  }, [theme]);

  useEffect(() => {
    let active = true;
    const readyTimeout = window.setTimeout(() => {
      if (active) setAuthReady(true);
    }, 6000);

    const unsubscribe = onAuthStateChanged(
      auth,
      async (firebaseUser) => {
        if (!active) return;
        setUser(firebaseUser);
        if (!firebaseUser) {
          setProfile(null);
          window.clearTimeout(readyTimeout);
          setAuthReady(true);
          return;
        }

        const ref = doc(db, 'users', firebaseUser.uid);
        try {
          const snap = await getDoc(ref);
          if (!active) return;
          if (snap.exists()) {
            const data = snap.data() as UserProfile;
            setProfile(data);
            if (data.theme === 'dark' || data.theme === 'light') {
              setTheme(data.theme);
            }
          } else {
            const newProfile: Record<string, unknown> = {
              uid: firebaseUser.uid,
              email: firebaseUser.email || '',
              displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'DocuMind User').slice(0, 120),
              photoURL: (firebaseUser.photoURL || '').slice(0, 1000),
              role: 'user',
              plan: 'free',
              preferredLanguage: 'en' as PreferredLanguage,
              preferredModel: 'gemini-3.5-flash-lite',
              theme,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            await setDoc(ref, newProfile);
            if (active) {
              setProfile(newProfile as unknown as UserProfile);
            }
          }
        } catch (err) {
          try {
            handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
          } catch {
            // Keep user signed in with fallback UI profile so they can see auth state
            if (active) {
              setProfile({
                uid: firebaseUser.uid,
                email: firebaseUser.email || '',
                displayName: firebaseUser.displayName || 'DocuMind User',
                photoURL: firebaseUser.photoURL || undefined,
                role: firebaseUser.email === ADMIN_EMAIL ? 'admin' : 'user',
                plan: 'free',
                preferredLanguage: 'en',
                preferredModel: 'gemini-3.5-flash-lite',
                theme,
              });
            }
          }
        } finally {
          window.clearTimeout(readyTimeout);
          if (active) setAuthReady(true);
        }
      },
      (err) => {
        console.error('Firebase auth state error:', err);
        window.clearTimeout(readyTimeout);
        if (active) {
          setUser(null);
          setProfile(null);
          setAuthReady(true);
        }
      }
    );

    return () => {
      active = false;
      window.clearTimeout(readyTimeout);
      unsubscribe();
    };
  }, []);

  const isAdmin = Boolean(
    user && (
      (user.email === ADMIN_EMAIL && user.emailVerified) ||
      profile?.role === 'admin'
    )
  );

  const signInWithGoogle = async () => {
    if (typeof window !== 'undefined' && window.DocsMindNativeAuth) {
      const idToken = await new Promise<string>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          delete window.__documindOnNativeGoogleToken;
          reject(new Error('Google sign-in timed out. Please try again.'));
        }, 120_000);

        window.__documindOnNativeGoogleToken = (token, errorMessage) => {
          window.clearTimeout(timeout);
          delete window.__documindOnNativeGoogleToken;
          if (token) {
            resolve(token);
          } else {
            reject(new Error(errorMessage || 'Google sign-in was cancelled.'));
          }
        };

        try {
          window.DocsMindNativeAuth?.requestGoogleSignIn();
        } catch (err) {
          window.clearTimeout(timeout);
          delete window.__documindOnNativeGoogleToken;
          reject(err instanceof Error ? err : new Error('Unable to launch Google sign-in.'));
        }
      });

      const credential = GoogleAuthProvider.credential(idToken);
      await signInWithCredential(auth, credential);
      return;
    }

    await signInWithPopup(auth, googleProvider);
  };

  const signInWithIdentifier = async (identifier: string, password: string) => {
    const trimmed = identifier.trim();
    if (!trimmed || !password) {
      throw new Error('Please enter your username or email address and password.');
    }

    const email = await resolveIdentifierToEmail(trimmed);
    if (!email) {
      throw new Error('Invalid username/email or password.');
    }

    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      throw formatAuthError(err);
    }
  };

  const registerWithCredentials = async (rawUsername: string, rawEmail: string, password: string) => {
    const username = normalizeUsername(rawUsername);
    const email = rawEmail.trim().toLowerCase();

    if (!USERNAME_PATTERN.test(username)) {
      throw new Error('Username must be 3–30 characters using letters, numbers, hyphens, or underscores.');
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Please enter a valid email address.');
    }
    if (password.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }

    const usernameRef = doc(db, 'usernames', username);
    const existingUsername = await getDoc(usernameRef);
    if (existingUsername.exists()) {
      throw new Error('That username is already taken. Please choose another.');
    }

    let credentialUser: User;
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      credentialUser = cred.user;
    } catch (err) {
      throw formatAuthError(err);
    }

    try {
      await updateFirebaseProfile(credentialUser, { displayName: rawUsername.trim() });
    } catch {
      // Non-fatal; Firestore profile stores the authoritative displayName/username
    }

    const profileRef = doc(db, 'users', credentialUser.uid);
    const newProfile: Record<string, unknown> = {
      uid: credentialUser.uid,
      email,
      username,
      displayName: rawUsername.trim().slice(0, 120),
      photoURL: '',
      role: 'user',
      plan: 'free',
      preferredLanguage: 'en' as PreferredLanguage,
      preferredModel: 'gemini-3.5-flash-lite',
      theme,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(usernameRef, {
        username,
        email,
        uid: credentialUser.uid,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Username collision during race; proceed without crashing the created auth session
    }

    try {
      await setDoc(profileRef, newProfile);
      setProfile(newProfile as unknown as UserProfile);
    } catch {
      // onAuthStateChanged fallback keeps UI working if profile write retries
    }

    try {
      await sendEmailVerification(credentialUser);
    } catch {
      // Email verification sending is best-effort
    }
  };

  const sendPasswordReset = async (identifier: string) => {
    const trimmed = identifier.trim();
    if (!trimmed) {
      throw new Error('Please enter your username or email address.');
    }

    const email = await resolveIdentifierToEmail(trimmed);
    if (!email) {
      // Return silently to avoid leaking whether a username exists
      return;
    }

    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/user-not-found') {
        return;
      }
      throw formatAuthError(err);
    }
  };

  const signOut = async () => {
    clearDriveAccessToken();
    clearDbCache();
    await firebaseSignOut(auth);
    try {
      window.DocsMindNativeAuth?.clearGoogleSession();
    } catch {
      // Ignore native bridge cleanup errors
    }
    setProfile(null);
  };

  const toggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user) {
      updateDoc(doc(db, 'users', user.uid), {
        theme: next,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const updatePreferences = async (updates: EditableProfileFields) => {
    if (!user) return;
    if (updates.theme) setTheme(updates.theme);
    const sanitized: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) sanitized.displayName = updates.displayName.slice(0, 120);
    if (updates.preferredLanguage !== undefined) sanitized.preferredLanguage = updates.preferredLanguage;
    if (updates.preferredModel !== undefined) sanitized.preferredModel = updates.preferredModel.slice(0, 64);
    if (updates.theme !== undefined) sanitized.theme = updates.theme;
    if (updates.bio !== undefined) sanitized.bio = updates.bio.slice(0, 600);
    if (updates.organization !== undefined) sanitized.organization = updates.organization.slice(0, 120);
    if (updates.jobTitle !== undefined) sanitized.jobTitle = updates.jobTitle.slice(0, 100);
    if (updates.studyFocus !== undefined) sanitized.studyFocus = updates.studyFocus.slice(0, 160);
    try {
      await updateDoc(doc(db, 'users', user.uid), sanitized);
      setProfile((prev) => (prev ? { ...prev, ...updates } : prev));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const deleteProfile = async () => {
    if (!user) return;
    if (profile?.username) {
      try {
        await deleteDoc(doc(db, 'usernames', profile.username));
      } catch {
        // Best-effort cleanup
      }
    }
    try {
      await deleteDoc(doc(db, 'users', user.uid));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}`);
    }
    clearDbCache();
    await firebaseSignOut(auth);
    setProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        isAdmin,
        theme,
        signInWithGoogle,
        signInWithIdentifier,
        registerWithCredentials,
        sendPasswordReset,
        signOut,
        toggleTheme,
        updatePreferences,
        deleteProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
