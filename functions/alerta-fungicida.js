// ===== Alerta de fungicida =====
// Regras (combinadas com o responsável técnico):
// - só contam as aplicações verdadeiras de fungicida; as aplicações V0 ficam de fora;
// - cada aplicação verdadeira de fungicida gera um alerta 12 dias depois (faltam 3 dias);
// - o vencimento de cada aplicação é 15 dias depois;
// - só são consideradas as 4 primeiras aplicações verdadeiras de fungicida do talhão:
//   depois da quarta, não há mais alertas.

export const DIAS_ALERTA = 12;
export const DIAS_VENCIMENTO = 15;
export const MAX_ENTRADAS_FUNGICIDA = 4;

const somaDias = (iso, dias) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + dias);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const ehV0 = (ap) => /\bV0\b/i.test(ap.obs || '');

// Retorna um alerta por aplicação verdadeira de fungicida (até a 4ª de cada talhão).
// { id, talhao, aplicacaoId, data, alerta, vencimento, produtos, diasParaVencer, ativo }
export function calcularAlertasFungicida({ aplicacoes = [], produtos = [], hoje }) {
  const ehFungicida = (produtoId) => produtos.find((p) => p.id === produtoId)?.segmento === 'Fungicida';
  const nomesFungicida = (ap) => (ap.itens || []).filter((it) => ehFungicida(it.produtoId)).map((it) => it.produtoNome);

  const porTalhao = {};
  aplicacoes
    .filter((ap) => ap.talhao && ap.data && !ehV0(ap) && nomesFungicida(ap).length)
    .forEach((ap) => { (porTalhao[ap.talhao] ||= []).push(ap); });

  const alertas = [];
  Object.entries(porTalhao).forEach(([talhao, lista]) => {
    lista.sort((a, b) => a.data.localeCompare(b.data));
    lista.slice(0, MAX_ENTRADAS_FUNGICIDA).forEach((ap) => {
      const alerta = somaDias(ap.data, DIAS_ALERTA);
      const vencimento = somaDias(ap.data, DIAS_VENCIMENTO);
      const diasParaVencer = Math.round((new Date(vencimento + 'T00:00:00') - new Date(hoje + 'T00:00:00')) / 86400000);
      alertas.push({
        id: `${talhao}|${ap.data}`,
        talhao,
        aplicacaoId: ap.id,
        data: ap.data,
        alerta,
        vencimento,
        produtos: nomesFungicida(ap),
        diasParaVencer,
        ativo: hoje >= alerta && diasParaVencer >= 0 // aviso já chegou e o produto ainda não venceu
      });
    });
  });
  return alertas;
}

// Texto do aviso
export function textoAlerta(a, diasRestantes) {
  const dataBR = (s) => s.split('-').reverse().join('/');
  const prazo = diasRestantes <= 0 ? `vence hoje (${dataBR(a.vencimento)})` : `vence em ${dataBR(a.vencimento)} (faltam ${diasRestantes} dia(s))`;
  return { titulo: `Fungicida – ${a.talhao}`, corpo: `${a.produtos.join(', ')} ${prazo}.` };
}

// Id numérico estável para agendar/cancelar a notificação
export function idNotificacao(texto) {
  let h = 0;
  for (const ch of texto) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h % 2000000000) + 1;
}
