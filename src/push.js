// ===== Notificações push (iPhone e navegador) =====
// Guarda o token do aparelho para o servidor (Cloud Function) mandar o aviso mesmo com o app fechado.
import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { VAPID_KEY } from './config.js';

export async function registrarPush(fbApp, db, email) {
  if (!VAPID_KEY) return false; // chave ainda não configurada
  if (!('serviceWorker' in navigator) || !(await isSupported())) return false;
  const reg = await navigator.serviceWorker.register('./firebase-messaging-sw.js');
  const token = await getToken(getMessaging(fbApp), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) return false;
  await setDoc(doc(db, 'tokensPush', token), { email: (email || '').toLowerCase(), plataforma: navigator.userAgent.slice(0, 200), atualizadoEm: serverTimestamp() }, { merge: true });
  return true;
}
