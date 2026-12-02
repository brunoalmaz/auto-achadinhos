// Lê as últimas postagens dos canais de cupom (CANAIS_CUPOM) e joga na aba "Hora do Cupom".
// Só lê; não envia nada. Filtra só tecnologia/games e não repete link já importado.
import { proto } from 'baileys';
import { conectar, desconectar } from './whatsapp.js';
import { criarAuth, Planilha } from './planilha.js';
import { agoraSP, ajustarDe } from './util.js';
import { interpretar, TEMAS } from './cupom.js';
import { notaTermometro } from './termometro.js';
import { fotoBoa, nomeNaLoja, pareceChamada } from './arte.js';

function* nos(n) { if (!n || typeof n !== 'object') return; yield n; if (Array.isArray(n.content)) for (const c of n.content) yield* nos(c); }

/** true se o link leva a um produto (não a perfil de loja, vitrine ou página de cupons). Na dúvida, aceita. */
async function linkDeProduto(link) {
  try {
    const r = await fetch(link, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' } });
    const u = r.url || link;
    if (/\/(social|perfil|loja|lojas|store|ofertas|cupons?|coupons?|promocoes|vitrine|search|busca)(\/|\?|$)|lista\.mercadolivre|shopee\.com\.br\/?(\?|$)|\/m\/|universal-link/i.test(u)
      && !/MLB-?\d{6,}|\/p\/MLB|\/dp\/|\/gp\/product|-i\.\d+\.\d+|\/produto\//i.test(u)) return false;
    return true;
  } catch { return true; }
}

export async function importarCupons(sock, planilha, dados, { links, limite = 10, porCanal = 25 } = {}) {
  const codigos = [...String(links || dados.config.canaisCupom.join(' ')).matchAll(/channel\/([\w-]+)/g)].map((m) => m[1]);
  const ja = new Set((dados.cupons || []).map((c) => c.linkOriginal));
  const achadas = [];
  for (const c of codigos) {
    let m; try { m = await sock.newsletterMetadata('invite', c); } catch (e) { console.log(`⚠️ canal ${c}: ${e.message}`); continue; }
    const nome = m?.thread_metadata?.name?.text || c;
    let r; try { r = await sock.query({ tag: 'iq', attrs: { type: 'get', xmlns: 'newsletter', to: 's.whatsapp.net' }, content: [{ tag: 'messages', attrs: { type: 'jid', jid: m.id, count: String(porCanal) } }] }); } catch (e) { console.log(`⚠️ canal ${c}: ${e.message}`); continue; }
    for (const x of nos(r)) {
      if (x.tag !== 'message') continue;
      const pt = x.content?.find?.((y) => y.tag === 'plaintext');
      if (!pt?.content) continue;
      const msg = proto.Message.decode(pt.content);
      const texto = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || '';
      const o = interpretar(texto);
      if (!o || !o.cupom || ja.has(o.link) || (!notaTermometro(`${o.produto} ${texto}`, dados.termometro) && !TEMAS.test(`${o.produto} ${texto}`))) continue;
      if (/^(acesse|aqui|link|resgate|clique|no link|na loja)$/i.test(o.cupom.trim())) continue;
      if (!(await linkDeProduto(o.link))) continue; // link de perfil/loja/vitrine, sem produto
      ja.add(o.link);
      const t = Number(x.attrs?.t || 0) * 1000;
      const quando = t ? new Date(t).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }).replace(',', '') : agoraSP().dataHoraTexto;
      achadas.push({ nota: notaTermometro(o.produto, dados.termometro), t, linha: [quando, nome, o.produto, o.loja, o.de, o.por, o.cupom, o.link, '', false, '', ''] });
    }
  }
  const novas = achadas.sort((a, b) => b.nota - a.nota || b.t - a.t).slice(0, limite).map((a) => a.linha);
  if (novas.length) {
    // grava logo abaixo da última linha preenchida na coluna A (o append caía na coluna J por causa das caixas de seleção)
    const colA = await planilha.sheets.spreadsheets.values.get({ spreadsheetId: planilha.id, range: "'Hora do Cupom'!A:A" });
    const ini = (colA.data.values || []).length + 1;
    await planilha.sheets.spreadsheets.values.update({
      spreadsheetId: planilha.id, range: `'Hora do Cupom'!A${ini}:L${ini + novas.length - 1}`, valueInputOption: 'RAW',
      requestBody: { values: novas },
    });
  }
  console.log(`🎟️ Importadas ${novas.length} oferta(s) com cupom (de ${achadas.length} encontradas).`);
  return novas.length;
}

/**
 * Achadinhos do dia: lê os canais de referência e joga na aba Ofertas com Ativo = FALSE.
 * Coluna "Referencia" leva o link original; "Link afiliado" fica vazio pro Gus colocar o dele.
 */
export async function importarAchadinhos(sock, planilha, dados, { limite = 40, porCanal = 60 } = {}) {
  const codigos = [...dados.config.canaisCupom.join(' ').matchAll(/channel\/([\w-]+)/g)].map((m) => m[1]);
  const atual = await planilha.sheets.spreadsheets.values.get({ spreadsheetId: planilha.id, range: 'Ofertas!B:C' });
  const ja = new Set((atual.data.values || []).flat().map((v) => String(v).trim().toLowerCase()));
  const achadas = [];
  for (const c of codigos) {
    let m; try { m = await sock.newsletterMetadata('invite', c); } catch (e) { console.log(`⚠️ canal ${c}: ${e.message}`); continue; }
    let r; try { r = await sock.query({ tag: 'iq', attrs: { type: 'get', xmlns: 'newsletter', to: 's.whatsapp.net' }, content: [{ tag: 'messages', attrs: { type: 'jid', jid: m.id, count: String(porCanal) } }] }); } catch (e) { console.log(`⚠️ canal ${c}: ${e.message}`); continue; }
    for (const x of nos(r)) {
      if (x.tag !== 'message') continue;
      const pt = x.content?.find?.((y) => y.tag === 'plaintext');
      if (!pt?.content) continue;
      const msg = proto.Message.decode(pt.content);
      const texto = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || '';
      const o = interpretar(texto);
      if (o?.produto) o.produto = o.produto.replace(/^\s*[\w\sÀ-ú]*\]\s*/, '').replace(/\s*via (Mercado Livre|Amazon|Shopee|AliExpress|KaBuM)\S*\s*$/i, '').trim();
      const nota = o?.produto ? notaTermometro(o.produto, dados.termometro) : 0;
      if (!o?.produto || !o.link || !o.por || (!nota && !TEMAS.test(o.produto))) continue;
      if (/liberado cupom|fa[çc]a parte|come[çc]ou a|grupo/i.test(o.produto)) continue;
      const chave = o.link.toLowerCase(), chaveP = o.produto.toLowerCase();
      if (ja.has(chave) || ja.has(chaveP)) continue;
      ja.add(chave); ja.add(chaveP);
      const num = (v) => Number(String(v || '').replace(/[^\d,]/g, '').replace(',', '.')) || 0;
      const desc = num(o.de) > num(o.por) ? `${Math.round((1 - num(o.por) / num(o.de)) * 100)}%` : '';
      const aj = ajustarDe(o.de, o.por);
      achadas.push({ nota, t: Number(x.attrs?.t || 0), linha: [agoraSP().hojeTexto, o.link, o.produto, o.loja || '', aj ? aj.de : (o.de || ''), o.por, aj ? aj.desconto : desc, o.cupom || '', '', '', '', '', '', false, '', '', ''] });
    }
  }
  // Bússola: primeiro o que combina com o tema mais quente do Termômetro, depois o mais recente.
  const novas = achadas.sort((a, b) => b.nota - a.nota || b.t - a.t).slice(0, limite).map((a) => a.linha);
  for (const l of novas) {
    // confere se a loja tem foto de fundo branco; se não, já sinaliza
    if (pareceChamada(l[2])) { const n = await nomeNaLoja(l[1]); if (n) l[2] = n; }
    let ok = false;
    try { ok = !!(await fotoBoa(l[1], l[2])); } catch { /* sem foto */ }
    // sem foto: não mexe no status; anota só na coluna Conferência (T)
    l.push('', '', ok ? '' : 'sem foto da loja');
  }
  if (novas.length) {
    // grava logo abaixo da última oferta (o append jogava pro fim da aba por causa das caixas de seleção)
    const colC = await planilha.sheets.spreadsheets.values.get({ spreadsheetId: planilha.id, range: 'Ofertas!C:C' });
    const ini = (colC.data.values || []).length + 1;
    await planilha.sheets.spreadsheets.values.update({
      spreadsheetId: planilha.id, range: `Ofertas!A${ini}:T${ini + novas.length - 1}`, valueInputOption: 'RAW',
      requestBody: { values: novas },
    });
  }
  console.log(`🛍️ Importados ${novas.length} achadinho(s) (inativos, aguardando o link do Gus).`);
  return novas.length;
}

// Rodando direto (workflow "Importar cupons").
if (process.argv[1]?.endsWith('importarCupons.js')) {
  const planilha = new Planilha(criarAuth(), process.env.PLANILHA_ID);
  const dados = await planilha.carregar();
  const { sock } = await conectar();
  try {
    await importarCupons(sock, planilha, dados, { links: process.env.CANAIS, limite: Number(process.env.QTD || dados.config.cupomQtd || 5) });
  } finally {
    await desconectar(sock);
  }
}
