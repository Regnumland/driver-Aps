// Точка входу для збірки SDK Firebase у site/vendor/firebase.js (npm run build:firebase).
// Беремо лише те, що потрібно апці — так файл менший.
export { initializeApp, deleteApp } from 'firebase/app';
export {
  initializeAuth, inMemoryPersistence, indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence, setPersistence, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, updateProfile,
  sendPasswordResetEmail, connectAuthEmulator, updatePassword, reauthenticateWithCredential, EmailAuthProvider,
} from 'firebase/auth';
export {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField, collection, query, where, onSnapshot, writeBatch,
  terminate, clearIndexedDbPersistence, waitForPendingWrites,
} from 'firebase/firestore';
// Серверні функції (створення облікових записів — лише на сервері)
export { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
// Пуш-сповіщення (Firebase Cloud Messaging)
export { getMessaging, getToken, deleteToken, onMessage, isSupported as messagingSupported } from 'firebase/messaging';
