// Envia o aviso de fungicida todo dia às 8h (horário de Fortaleza), mesmo com o app fechado.
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { calcularAlertasFungicida, textoAlerta, DIAS_ALERTA, DIAS_VENCIMENTO } from './alerta-fungicida.js';

initializeApp();
const db = getFirestore();
const SITE = 'https://nsg-estoque.web.app';
const REGIAO = 'southamerica-east1';

export const alertasFungicida = onSchedule(
  { schedule: '0 8 * * *', timeZone: 'America/Fortaleza', region: REGIAO },
  async () => {
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' });
    const [apSnap, prodSnap, tokSnap] = await Promise.all([
      db.collection('aplicacoes').get(), db.collection('produtos').get(), db.collection('tokensPush').get()
    ]);
    const aplicacoes = apSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const produtos = prodSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const tokens = tokSnap.docs.map((d) => d.id);
    const alertas = calcularAlertasFungicida({ aplicacoes, produtos, hoje })
      .filter((a) => a.alerta === hoje && a.diasParaVencer >= 0);
    if (!tokens.length) return;

    for (const a of alertas) {
      const ref = db.collection('alertasEnviados').doc(a.id.replace(/[/|]/g, '_'));
      if ((await ref.get()).exists) continue; // já enviado
      const { titulo, corpo } = textoAlerta(a, DIAS_VENCIMENTO - DIAS_ALERTA);
      for (let i = 0; i < tokens.length; i += 500) {
        const lote = tokens.slice(i, i + 500);
        const resp = await getMessaging().sendEachForMulticast({
          tokens: lote,
          notification: { title: titulo, body: corpo },
          webpush: { fcmOptions: { link: SITE }, notification: { icon: `${SITE}/icone.png` } }
        });
        // remove tokens de aparelhos que não existem mais
        await Promise.all(resp.responses.map((r, j) => (r.error?.code === 'messaging/registration-token-not-registered'
          ? db.collection('tokensPush').doc(lote[j]).delete() : null)));
      }
      await ref.set({ enviadoEm: new Date(), talhao: a.talhao, data: a.data });
    }
  }
);
