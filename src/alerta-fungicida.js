// ===== Alerta de fungicida =====
// Regras (combinadas com o responsável técnico, 21/12/2026):
// - a V0 conta como a primeira entrada de fungicida do talhão;
// - cada entrada gera um aviso 12 dias depois; o intervalo vence em 15 dias:
//     V0 -> avisa a 1ª aplicação, 1ª -> avisa a 2ª, 2ª -> avisa a 3ª, 3ª -> avisa a 4ª;
// - a partir da 4ª aplicação de fungicida não sai mais aviso (só as 4 primeiras entradas geram aviso);
// - o aviso se repete todo dia, do dia do alerta até o vencimento, e para assim que a
//   próxima aplicação de fungicida do talhão é lançada;
// - lançamentos do mesmo talhão com menos de 7 dias entre si são a mesma entrada
//   (aplicação que levou mais de um dia).

export const DIAS_ALERTA = 12;
export const DIAS_VENCIMENTO = 15;
export const MAX_ENTRADAS_COM_AVISO = 4; // V0, 1ª, 2ª e 3ª
const DIAS_MESMA_ENTRADA = 7;

export const somaDias = (iso, dias) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + dias);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const difDias = (a, b) => Math.round((new Date(a + 'T00:00:00') - new Date(b + 'T00:00:00')) / 86400000);

export const ehV0 = (ap) => /\bV0\b/i.test(ap.obs || '');

// Retorna um alerta por entrada (V0, 1ª, 2ª e 3ª) de cada talhão.
// { id, talhao, aplicacaoId, data, alerta, vencimento, produtos, proxima, diasParaVencer, ativo }
export function calcularAlertasFungicida({ aplicacoes = [], produtos = [], hoje }) {
  const ehFungicida = (produtoId) => produtos.find((p) => p.id === produtoId)?.segmento === 'Fungicida';
  const nomesFungicida = (ap) => (ap.itens || []).filter((it) => ehFungicida(it.produtoId)).map((it) => it.produtoNome);

  const porTalhao = {};
  aplicacoes
    .filter((ap) => ap.talhao && ap.data && (ehV0(ap) || nomesFungicida(ap).length))
    .forEach((ap) => { (porTalhao[ap.talhao] ||= []).push(ap); });

  const alertas = [];
  Object.entries(porTalhao).forEach(([talhao, lista]) => {
    lista.sort((a, b) => a.data.localeCompare(b.data));
    // junta lançamentos próximos (mesma aplicação feita em mais de um dia)
    const entradas = [];
    lista.forEach((ap) => {
      const ult = entradas[entradas.length - 1];
      if (ult && difDias(ap.data, ult.data) < DIAS_MESMA_ENTRADA) ult.aps.push(ap);
      else entradas.push({ data: ap.data, aps: [ap] });
    });
    entradas.slice(0, MAX_ENTRADAS_COM_AVISO).forEach((en, i) => {
      const alerta = somaDias(en.data, DIAS_ALERTA);
      const vencimento = somaDias(en.data, DIAS_VENCIMENTO);
      const diasParaVencer = difDias(vencimento, hoje);
      const proximaFeita = entradas[i + 1] && entradas[i + 1].data <= hoje;
      alertas.push({
        id: `${talhao}|${en.data}`,
        talhao,
        aplicacaoId: en.aps[0].id,
        data: en.data,
        alerta,
        vencimento,
        produtos: [...new Set(en.aps.flatMap(nomesFungicida))],
        proxima: i + 1, // número da aplicação de fungicida que está para vencer
        diasParaVencer,
        proximaFeita: !!proximaFeita,
        ativo: hoje >= alerta && diasParaVencer >= 0 && !proximaFeita
      });
    });
  });
  return alertas;
}

// Dias em que o aviso deve sair, de hoje (ou do dia do alerta) até o vencimento
export function diasDeAviso(a, hoje) {
  if (a.proximaFeita) return [];
  const dias = [];
  for (let d = a.alerta > hoje ? a.alerta : hoje; d <= a.vencimento; d = somaDias(d, 1)) dias.push(d);
  return dias;
}

// Texto do aviso para um dia
export function textoAlerta(a, dia) {
  const dataBR = (s) => s.split('-').reverse().join('/');
  const restantes = difDias(a.vencimento, dia);
  const prazo = restantes <= 0 ? `vence hoje (${dataBR(a.vencimento)})` : `vence em ${dataBR(a.vencimento)} (${restantes === 1 ? 'falta 1 dia' : `faltam ${restantes} dias`})`;
  return {
    titulo: `Fungicida – ${a.talhao}`,
    corpo: `${a.proxima}ª aplicação de fungicida ${prazo}. Última entrada em ${dataBR(a.data)}${a.produtos.length ? ' (' + a.produtos.join(', ') + ')' : ''}.`
  };
}

// Id numérico estável para agendar/cancelar a notificação
export function idNotificacao(texto) {
  let h = 0;
  for (const ch of texto) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h % 2000000000) + 1;
}
