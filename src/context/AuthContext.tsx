import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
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
  signOut: () => Promise<void>;
  toggleTheme: () => void;
  updatePreferences: (updates: EditableProfileFields) => Promise<void>;
  deleteProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function applyThemeClass(mode: ThemeMode) {
  const root = document.documentElement;
  if (mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('documind_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  useEffect(() => {
    applyThemeClass(theme);
    localStorage.setItem('documind_theme', theme);
  }, [theme]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (!firebaseUser) {
        setProfile(null);
        setAuthReady(true);
        return;
      }

      const ref = doc(db, 'users', firebaseUser.uid);
      try {
        const snap = await getDoc(ref);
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
            preferredModel: 'gemini-helium',
            theme,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(ref, newProfile);
          setProfile(newProfile as unknown as UserProfile);
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
        } catch {
          // Keep user signed in with fallback UI profile so they can see auth state
          setProfile({
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || 'DocuMind User',
            photoURL: firebaseUser.photoURL || undefined,
            role: firebaseUser.email === ADMIN_EMAIL ? 'admin' : 'user',
            plan: 'free',
            preferredLanguage: 'en',
            preferredModel: 'gemini-helium',
            theme,
          });
        }
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, []);

  const isAdmin = Boolean(
    user && (
      (user.email === ADMIN_EMAIL && user.emailVerified) ||
      profile?.role === 'admin'
    )
  );

  const signInWithGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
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
    try {
      await deleteDoc(doc(db, 'users', user.uid));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}`);
    }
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
