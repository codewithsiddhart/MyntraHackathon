import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut } from 'firebase/auth';

const auth = getAuth(initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}));

export const watchUser = cb => onAuthStateChanged(auth, cb);
export const logout = () => signOut(auth);

export async function login({ name, email, password, isNew }) {
  if (!isNew) {
    try { return (await signInWithEmailAndPassword(auth, email, password)).user.displayName; }
    catch (e) { throw e.code === 'auth/invalid-credential' ? new Error('Wrong email or password. New here? Choose Sign up.') : e; }
  }
  const { user } = await createUserWithEmailAndPassword(auth, email, password).catch(e => { throw e.code === 'auth/email-already-in-use' ? new Error('Account exists. Choose Sign in.') : e; });
  await updateProfile(user, { displayName: name });
  return name;
}

export async function api(path, method = 'GET', body) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Cannot reach the server. Is it running?');
  return data;
}
