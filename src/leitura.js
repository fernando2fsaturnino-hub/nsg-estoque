// Leitura automática de fotos (notas fiscais e caderno de aplicações) com o Gemini
// pelo Firebase AI Logic. Não há chave no código: o acesso é feito pelo próprio projeto Firebase.
import { getAI, getGenerativeModel, GoogleAIBackend } from 'firebase/ai';

// tenta em ordem; se um modelo for desativado pelo Google, passa para o próximo
const MODELOS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];
let ai = null;

// foto em resolução melhor para leitura (a guardada no banco é menor)
export function fotoParaLeitura(file, max = 1800, q = 0.82) {
  return new Promise((ok, erro) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      ok(c.toDataURL('image/jpeg', q));
    };
    img.onerror = erro; img.src = url;
  });
}

function catalogo(produtos) {
  return produtos.map((p) => `${p.id} | ${p.nome} | unidade: ${p.unid}${p.marca ? ' | ' + p.marca : ''}${p.ativo ? ' | ' + p.ativo : ''}`).join('\n');
}

function promptNota(ctx) {
  return `Você lê fotos de NOTAS FISCAIS (DANFE) de insumos agrícolas de uma fazenda no Brasil.
Responda SOMENTE com um JSON válido, sem texto antes ou depois, neste formato:
{"tipoDocumento":"entrada" ou "devolucao","nf":"número da nota","fornecedor":"razão social do emitente (ou do destinatário, se for devolução emitida pela fazenda)","dataEmissao":"AAAA-MM-DD","vencimento":"AAAA-MM-DD do 1º vencimento da fatura/duplicata ou vazio","nfReferenciada":"número da nota original citada (só em devolução) ou vazio","itens":[{"descricao":"texto do produto como está na nota","produtoId":"id do catálogo ou null","quantidade":número,"unidadeNota":"unidade escrita na nota","lote":"","validade":"AAAA-MM-DD ou vazio","valorTotal":número do valor total do item em reais}]}

Regras:
- É "devolucao" quando a natureza da operação fala em devolução ou o CFOP é 1202, 2202, 5202, 6202, 1411, 2411, 5411 ou 6411. Senão é "entrada".
- Para cada item, escolha no CATÁLOGO o produto correspondente (mesmo nome comercial; ignore diferenças de embalagem, maiúsculas e acentos). Se não houver correspondente claro, use null.
- "quantidade" deve estar NA UNIDADE DO CATÁLOGO do produto escolhido. Converta embalagens: ex. 20 galões de 10 L = 200 (L); 4 caixas de 4 x 5 L = 80 (L); 50 sacos de 25 kg = 1250 (kg); mL→L e g→kg. Se a nota já estiver em L ou kg, use direto.
- Lote e validade ficam geralmente em "dados adicionais" ou na descrição do item.
- Números com ponto decimal (ex. 1250.5). Datas sempre AAAA-MM-DD. Não invente: o que não estiver legível fica vazio ou null.

CATÁLOGO (id | nome | unidade | marca | ativo):
${catalogo(ctx.produtos)}`;
}

function promptCaderno(ctx) {
  return `Você lê fotos de FICHAS / CADERNO DE APLICAÇÃO de defensivos e fertilizantes de uma fazenda no Brasil (anotações à mão ou impressas).
Responda SOMENTE com um JSON válido, sem texto antes ou depois, neste formato:
{"aplicacoes":[{"data":"AAAA-MM-DD","talhao":"nome do talhão EXATAMENTE como na lista, ou o texto lido se não houver","area":número de hectares,"vazao":número L/ha ou null,"operador":"","obs":"alvo, estádio, tipo de aplicação etc.","itens":[{"descricao":"produto como escrito","produtoId":"id do catálogo ou null","dose":número por hectare NA UNIDADE DO CATÁLOGO}]}]}

Regras:
- Uma foto pode ter várias aplicações (lotes/talhões ou datas diferentes): uma entrada por talhão e data.
- Se a mesma aplicação cobrir vários talhões (ex.: "talhões 1, 2, 3 e 4"), repita uma entrada completa para CADA talhão, com os mesmos produtos e doses e a área de cada um (se a ficha só trouxer a área total, use a área de cada talhão da lista).
- Se a ficha trouxer só a quantidade total do produto e a área, calcule a dose = total ÷ área.
- Converta a dose para a unidade do catálogo: mL/ha → L/ha (÷1000), g/ha → kg/ha (÷1000).
- Escolha o produto no CATÁLOGO pelo nome comercial (ignore maiúsculas, acentos e abreviações óbvias). Sem correspondente claro: null.
- Ano: se a data não tiver ano, use ${ctx.ano}. Datas AAAA-MM-DD. Não invente valores.

TALHÕES (nome | área ha):
${ctx.talhoes.map((t) => `${t.nome} | ${t.area}`).join('\n')}

CATÁLOGO (id | nome | unidade | marca | ativo):
${catalogo(ctx.produtos)}`;
}

function promptProduto(ctx) {
  return `Você lê fotos de RÓTULOS, BULAS, GALÕES/EMBALAGENS ou NOTAS FISCAIS de insumos agrícolas no Brasil, para CADASTRAR produtos.
Responda SOMENTE com um JSON válido, sem texto antes ou depois, neste formato:
{"produtos":[{"nome":"nome comercial curto (ex.: Fox Xpro, Roundup WG)","marca":"fabricante","segmento":"um destes: ${ctx.segmentos.join(', ')}","unid":"L, kg ou doses","emb":número do volume/peso da embalagem em L ou kg ou null,"ativo":"princípio(s) ativo(s) com concentração, ou garantias do fertilizante","dose":"dose recomendada para soja e milho (e alvo principal) se aparecer na bula, ex. Soja: 0,4–0,6 L/ha (ferrugem)","obs":"classe/grupo químico, nº de registro MAPA, intervalo de segurança e reentrada, se aparecerem","jaCadastradoId":"id do catálogo se esse produto já existir, ou null"}]}

Regras:
- Líquidos em L; sólidos (pó, grânulos, WG, sementes de cobertura) em kg; inoculantes/biológicos vendidos em doses: "doses".
- Uma nota fiscal pode ter vários produtos: um item para cada. Bula ou rótulo: normalmente um produto só.
- Não invente: o que não estiver legível fica vazio ou null.

CATÁLOGO JÁ CADASTRADO (id | nome | unidade | marca | ativo):
${catalogo(ctx.produtos)}`;
}

function promptRecomendacao(ctx) {
  return `Você lê a IMAGEM de uma RECOMENDAÇÃO TÉCNICA de aplicação (modelo da AgroSatur Consultoria ou parecido) de uma fazenda no Brasil.
Responda SOMENTE com um JSON válido, sem texto antes ou depois, neste formato:
{"titulo":"nome da aplicação, ex.: 2ª Aplicação de Fungicida","estagio":"estágio da cultura ou vazio","data":"AAAA-MM-DD ou vazio","vazao":número L/ha ou null,"tanque":litros do tanque ou null,"obs":"orientações específicas desta aplicação, ou vazio","talhoes":[{"nome":"nome EXATAMENTE como na lista, ou o texto lido se não houver","area":hectares ou null,"data":"AAAA-MM-DD só se o lote tiver data própria, senão vazio"}],"itens":[{"descricao":"produto como escrito","produtoId":"id do catálogo ou null","dose":número da coluna DOSE / ha exatamente como escrito (null se mudar por talhão),"unidade":"mL, L, g, kg ou doses, como escrito","porTalhao":[{"nome":"mesmo nome usado em talhoes","dose":número}]}]}

Regras:
- Use SÓ a coluna de dose por hectare. Não use as colunas de tanque cheio, último tanque, total, quantidades por talhão nem o teste de garrafa.
- "porTalhao": preencha SÓ quando a dose mudar de um talhão para outro ou o produto for só em alguns talhões (ex.: "210 mL (Lote 3) / 150 mL (Lotes 1, 2 e Sede 2)", "1,5 L (só Sede 2)", ou traço "—" na tabela de quantidades por talhão). Liste cada talhão que recebe, com a dose dele; não liste os que não recebem. Se a dose for igual em todos os talhões, use [].
- NÃO converta a unidade da dose. Mantenha os itens na ordem de mistura da tabela. "Volume de calda" não é produto.
- Em "obs" não repita o texto padrão (metade da água, um produto por vez, tanques cheios, não deixar calda parada, vento, temperatura, chuva).
- Escolha o produto no CATÁLOGO pelo nome comercial (ignore marca, maiúsculas e acentos). Sem correspondente claro: null.
- Ano: se a data não tiver ano, use ${ctx.ano}. Não invente valores.

TALHÕES (nome | área ha):
${ctx.talhoes.map((t) => `${t.nome} | ${t.area}`).join('\n')}

CATÁLOGO (id | nome | unidade | marca | ativo):
${catalogo(ctx.produtos)}`;
}

function extrairJSON(txt) {
  const t = String(txt || '').replace(/```json|```/g, '').trim();
  const i = t.indexOf('{'); const f = t.lastIndexOf('}');
  if (i < 0 || f < i) throw new Error('A leitura não retornou dados.');
  return JSON.parse(t.slice(i, f + 1));
}

export function mensagemErro(e) {
  const s = String(e?.message || e || '');
  const cod = (s.match(/\[(\d{3})/) || [])[1] || '';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'Sem internet para ler a foto. Use "Só enviar a foto" e leia depois.';
  if (/app.?check/i.test(s)) return 'Leitura bloqueada pelo App Check do Firebase (código ' + (cod || '?') + ').';
  if (/SERVICE_DISABLED|has not been used|not.?enabled/i.test(s)) return 'A leitura automática ainda está sendo ativada no Firebase. Tente de novo em alguns minutos.';
  if (/quota|RESOURCE_EXHAUSTED|429/i.test(s)) return 'Limite de leituras atingido. Tente de novo em alguns minutos.';
  if (/API key|API_KEY/i.test(s)) return 'A chave do app não tem permissão para a leitura (código ' + (cod || '?') + ').';
  return 'Não consegui ler a foto' + (cod ? ' (código ' + cod + ')' : '') + ': ' + s.replace(/^.*?:\s*\[\d{3}[^\]]*\]\s*/, '').slice(0, 160);
}

// tipo: 'nota', 'caderno' ou 'produto'
export async function lerFoto(app, dataUrl, tipo, ctx) {
  if (!ai) ai = getAI(app, { backend: new GoogleAIBackend() });
  const base64 = dataUrl.split(',')[1];
  const texto = tipo === 'recomendacao' ? promptRecomendacao(ctx) : tipo === 'caderno' ? promptCaderno(ctx) : tipo === 'produto' ? promptProduto(ctx) : promptNota(ctx);
  const partes = [{ text: texto }, { inlineData: { mimeType: 'image/jpeg', data: base64 } }];
  let ultimoErro;
  for (const nome of MODELOS) {
    try {
      const modelo = getGenerativeModel(ai, { model: nome, generationConfig: { temperature: 0, responseMimeType: 'application/json' } });
      const r = await modelo.generateContent(partes);
      return extrairJSON(r.response.text());
    } catch (e) {
      ultimoErro = e;
      // só tenta outro modelo se o problema for o modelo não existir
      // tenta o próximo modelo se este não existir ou estiver sem cota (ex.: modelo que exige faturamento no Gemini)
      if (!/not.?found|\[404|\[429|RESOURCE_EXHAUSTED|quota|is not supported|unsupported model|model.*(retired|deprecated|unavailable)/i.test(String(e?.message || ''))) throw e;
    }
  }
  throw ultimoErro;
}
