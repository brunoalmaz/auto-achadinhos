// Monta a arte do achadinho: moldura do Assopra + foto do produto + preço no selo roxo.
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';

const AREA = { x: 60, y: 322, w: 880, h: 612 }; // espaço branco todo, pode encostar no Gus e no preço // espaço da foto
const SELO = { cx: 660, cy: 1056 };              // centro do selo de preço

let moldura = null;

const CHAMADAS = ['OFERTA', 'DESCONTÃO', 'BAIXOU', 'IMPERDÍVEL', 'SUPER OFERTA', 'PREÇO BOM', 'CORRE', 'ACHADINHO', 'APROVEITA', 'PROMOÇÃO', '12X NO CARTÃO'];

export async function gerarArte({ foto, preco }) {
  if (!moldura) moldura = await readFile(new URL('../assets/moldura-achadinho.png', import.meta.url));
  const camadas = [];
  if (foto) {
    // corta a borda branca da foto e amplia o produto para ocupar o espaço (sem distorcer)
    let base = await sharp(foto).flatten({ background: '#ffffff' }).png().toBuffer();
    try { base = await sharp(base).trim({ background: '#ffffff', threshold: 25 }).toBuffer(); } catch { /* foto sem borda */ }
    const img = await sharp(base).resize(AREA.w, AREA.h, { fit: 'inside' }).png().toBuffer();
    const { width, height } = await sharp(img).metadata();
    camadas.push({ input: img, left: AREA.x + Math.round((AREA.w - width) / 2), top: AREA.y + Math.round((AREA.h - height) / 2) });
  }
  // Sem preço na imagem (o preço fica só no texto da mensagem): a caixa roxa mostra uma chamada sorteada.
  const valor = CHAMADAS[Math.floor(Math.random() * CHAMADAS.length)];
  if (valor) {
    const texto = valor;
    const tam = Math.min(56, Math.floor(330 / (texto.length * 0.62))); // cabe na caixa roxa
    const svg = `<svg width="1000" height="1162" xmlns="http://www.w3.org/2000/svg"><text x="${SELO.cx}" y="${SELO.cy}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${tam}" fill="#ffffff">${texto}</text></svg>`;
    camadas.push({ input: Buffer.from(svg), left: 0, top: 0 });
  }
  return sharp(moldura).composite(camadas).jpeg({ quality: 88 }).toBuffer();
}

/** Baixa a imagem de um post de canal (mídia de canal não é criptografada). */
export async function baixarFotoCanal(imageMessage) {
  const caminho = imageMessage?.directPath;
  if (!caminho) return null;
  const r = await fetch(`https://mmg.whatsapp.net${caminho}`);
  return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/** Foto limpa do produto, tirada da página da loja (og:image / imagem principal). */
export async function fotoDaLoja(link) {
  if (!link) return null;
  try {
    const r = await fetch(link, { redirect: 'follow', headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' } });
    const html = await r.text();
    const achar = (re) => html.match(re)?.[1]?.replace(/&amp;/g, '&');
    let url = achar(/"hiRes":"(https:[^"]+)"/) || achar(/id="landingImage"[^>]*data-old-hires="(https:[^"]+)"/)
      || achar(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || achar(/<meta[^>]+content="([^"]+)"[^>]+property="og:image"/i);
    if (!url) return null;
    url = url.replace(/-[A-Z]\.(jpg|webp)$/i, '-O.$1'); // Mercado Livre: versão grande
    const img = await fetch(url, { headers: { 'User-Agent': UA } });
    return img.ok ? Buffer.from(await img.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** true se a borda da foto é (quase) toda branca — produto em fundo limpo. */
export async function fundoBranco(foto) {
  const { data, info } = await sharp(foto).flatten({ background: '#ffffff' }).resize(100, 100, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  let brancos = 0, total = 0;
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
    if (x > 3 && x < 96 && y > 3 && y < 96) continue;
    const i = (y * 100 + x) * info.channels;
    total++;
    if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) brancos++;
  }
  return brancos / total > 0.92;
}

async function baixar(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!r.ok || !/image/.test(r.headers.get('content-type') || '')) return null;
    return Buffer.from(await r.arrayBuffer());
  } catch { return null; }
}

/** Nome do produto limpo pra busca (tira chamadas, emojis, "+ Frete Grátis" etc.). */
function termoBusca(nome) {
  return String(nome || '').replace(/\(.*?\)|\+ ?frete gr[aá]tis|via \S+|[^\p{L}\p{N}\s".-]/giu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
}

/** Procura foto de fundo branco na rede: 1º catálogo do Mercado Livre, 2º Google Imagens (se tiver chave). */
export async function buscarFotoNaRede(nome) {
  const q = termoBusca(nome);
  if (!q) return null;
  const candidatas = [];
  try {
    const r = await fetch(`https://api.mercadolibre.com/sites/MLB/search?q=${encodeURIComponent(q)}&limit=5`, { headers: { 'User-Agent': UA } });
    if (r.ok) { const res = (await r.json()).results || []; console.log(`   (busca ML: ${res.length} resultado(s))`); for (const it of res) if (it.thumbnail_id) candidatas.push(`https://http2.mlstatic.com/D_NQ_NP_${it.thumbnail_id}-O.webp`); }
    else console.log(`   (busca ML: ${r.status})`);
  } catch (e) { console.log(`   (busca ML: ${e.message})`); }
  const { GOOGLE_CSE_KEY: key, GOOGLE_CSE_CX: cx } = process.env;
  if (key && cx) {
    try {
      const r = await fetch(`https://www.googleapis.com/customsearch/v1?key=${key}&cx=${cx}&searchType=image&num=6&q=${encodeURIComponent(q)}`);
      const j = await r.json();
      if (r.ok) for (const it of j.items || []) candidatas.push(it.link);
      else console.log(`   (busca Google: ${r.status} ${j.error?.message || ''})`.slice(0, 200));
    } catch (e) { console.log(`   (busca Google: ${e.message})`); }
  } else console.log('   (busca Google: sem chave)');
  console.log(`   (candidatas: ${candidatas.length})`);
  for (const url of candidatas) {
    const f = await baixar(url);
    if (f && await fundoBranco(f).catch(() => false)) return f;
  }
  return null;
}

/** Foto boa pra arte: loja primeiro, depois a rede. */
/**
 * Foto para a arte a partir da imagem da planilha.
 * Se a imagem já é uma arte antiga do achadinho (1000x1162, com banner e preço), recorta só o produto.
 * Se é uma foto comum, usa inteira.
 */
export async function fotoDaImagemPlanilha(img) {
  if (!img) return null;
  const { width, height } = await sharp(img).metadata();
  if (width && height && Math.abs(width / height - 1000 / 1162) < 0.02) {
    const base = await sharp(img).resize(1000, 1162, { fit: 'fill' }).toBuffer();
    return sharp(base).extract({ left: AREA.x, top: AREA.y, width: AREA.w, height: AREA.h }).png().toBuffer();
  }
  return img;
}

export async function fotoBoa(link) {
  // busca na rede desligada (Google fechou a API, ML bloqueia); sem foto boa, a oferta fica em ATENÇÃO e é revisada a cada 2 dias.
  const f = await fotoDaLoja(link);
  if (f && await fundoBranco(f).catch(() => false)) return f;
  return null;
}

/** Nome real do produto na página da loja (pra trocar títulos tipo "IPHONE 15 VOLTOU NO PREÇINHO"). */
export async function nomeNaLoja(link) {
  try {
    const r = await fetch(link, { redirect: 'follow', headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' } });
    const html = await r.text();
    const t = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i)?.[1] || html.match(/id="productTitle"[^>]*>\s*([^<]+)/)?.[1] || html.match(/<title>([^<]+)<\/title>/i)?.[1];
    if (!t) return null;
    const limpo = t.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s*[|:-]\s*(Amazon\.com\.br|Mercado Livre|MercadoLivre|KaBuM!?|Shopee Brasil|AliExpress).*$/i, '').replace(/^Amazon\.com\.br\s*:\s*/i, '').trim();
    if (limpo.length < 8 || /robot|captcha|p[aá]gina n[aã]o encontrada|sign in/i.test(limpo)) return null;
    return limpo.slice(0, 160);
  } catch { return null; }
}

/** Título com cara de chamada (quase tudo maiúsculo). */
export function pareceChamada(nome) {
  const letras = String(nome || '').replace(/[^A-Za-zÀ-ú]/g, '');
  return letras.length > 6 && letras.replace(/[^A-ZÀ-Ý]/g, '').length / letras.length > 0.7;
}

/**
 * Lê preço e disponibilidade na página da loja.
 * Volta { preco, esgotado } ou null se a loja bloqueou / não deu pra ler.
 */
const UAS = [
  UA,
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
];

/**
 * Preço atual e riscado do produto, direto da página do link.
 * Tenta até 3 vezes (navegadores diferentes, com pausa) antes de desistir,
 * e na Amazon usa a página limpa do produto (/dp/ASIN) quando o link tem rastreio.
 */
export async function precoNaLoja(link, seguiu = false) {
  if (!link) return null;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    if (tentativa) await new Promise((r) => setTimeout(r, 2500 * tentativa));
    const r = await lerPrecoUmaVez(link, seguiu, UAS[tentativa % UAS.length], tentativa).catch(() => null);
    if (r) return r;
  }
  return null;
}

const numBR = (v) => {
  const t = String(v || '').replace(/[^\d.,]/g, '');
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.')) || 0;
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, '')) || 0;
  return Number(t) || 0;
};

async function baixarPagina(url, ua) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': ua, 'Accept-Language': 'pt-BR,pt;q=0.9', Accept: 'text/html,application/xhtml+xml' } });
  return { r, html: await r.text() };
}

async function lerPrecoUmaVez(link, seguiu, ua, tentativa) {
  let { r, html } = await baixarPagina(link, ua);
  if (r.status === 404 || r.status === 410) return { preco: 0, esgotado: true };
  // Amazon: a partir da 2ª tentativa, abre a página limpa do produto (sem rastreio de afiliado).
  const asin = (r.url || '').match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i)?.[1];
  if (asin && tentativa > 0) ({ r, html } = await baixarPagina(`https://www.amazon.com.br/dp/${asin}?th=1&psc=1`, ua));
  if (/captcha|robot check|api-services-support@amazon|validateCaptcha/i.test(html)) return null;
  // Link de afiliado do Mercado Livre abre o perfil com o produto em destaque.
  if (!seguiu && /mercadolivre\.com\.br\/social\//i.test(r.url || '')) {
    const dec = html.split('\\u00' + '2F').join('/').split('\\u00' + '2f').join('/').split('\\/').join('/');
    const ini = Math.max(0, dec.search(/card-featured|featured/i));
    const card = dec.slice(ini, ini + 8000);
    const atual = Number(card.match(/"current_price"\s*:\s*\{\s*"value"\s*:\s*([\d.]+)/)?.[1] || 0);
    const antes = Number(card.match(/"previous_price"\s*:\s*\{\s*"value"\s*:\s*([\d.]+)/)?.[1] || 0);
    if (atual > 0) return { preco: atual, esgotado: false, de: antes > atual ? antes : 0 };
    const re = /https:\/\/(?:www|produto)\.mercadolivre\.com\.br\/[^"'\s<>\\]*?(?:\/p\/MLB\d+|MLB-?\d+)[^"'\s<>\\]*/i;
    const m = dec.slice(ini).match(re) || dec.match(re);
    return m ? lerPrecoUmaVez(m[0].replace(/&amp;/g, '&'), true, ua, tentativa) : null;
  }
  const esgotado = /schema\.org\/(OutOfStock|SoldOut|Discontinued)|"availability"\s*:\s*"[^"]*(OutOfStock|SoldOut)|publica[çc][aã]o pausada|id="outOfStock"/i.test(html);
  const ehAmazon = /amazon\.com/i.test(r.url || link);
  let preco = 0, de = 0;
  if (ehAmazon) {
    // Só a caixa de compra principal (corePrice). Nada de outros vendedores/parcelas.
    const core = html.match(/id="(?:corePriceDisplay_desktop_feature_div|corePrice_feature_div|corePrice_mobile_feature_div|apex_desktop)"[\s\S]{0,6000}/)?.[0] || '';
    const amz = (core || html).match(/priceToPay[\s\S]{0,800}?a-price-whole">([\d.]+)[\s\S]{0,300}?a-price-fraction">(\d{2})/);
    preco = amz ? numBR(`${amz[1]},${amz[2]}`) : numBR(core.match(/priceToPay[\s\S]{0,400}?a-offscreen">R\$\s*([\d.,]+)/)?.[1]);
    de = numBR(core.match(/a-text-price[^"]*"[^>]*data-a-strike="true"[\s\S]{0,200}?a-offscreen">R\$\s*([\d.,]+)/)?.[1])
      || numBR(core.match(/basisPrice[\s\S]{0,400}?a-offscreen">R\$\s*([\d.,]+)/)?.[1])
      || numBR(html.match(/"basisPrice"[^}]*?"amount"\s*:\s*"?([\d.,]+)/)?.[1]);
  } else {
    preco = numBR(html.match(/itemprop="price"\s+content="(\d+(?:\.\d+)?)"/)?.[1])
      || numBR(html.match(/"offers"[^}]*?"price"\s*:\s*"?([\d.,]+)"?/)?.[1]);
    const ml = html.match(/andes-money-amount--previous[\s\S]{0,600}?andes-money-amount__fraction[^>]*>([\d.]+)<\/span>(?:[\s\S]{0,250}?andes-money-amount__cents[^>]*>(\d{2})<)?/);
    de = numBR(html.match(/"original_price"\s*:\s*(\d+(?:\.\d+)?)/)?.[1])
      || (ml ? numBR(ml[1].replace(/\./g, '')) + (Number(ml[2] || 0) / 100) : 0);
  }
  if (!preco && !esgotado) return null;
  return { preco, esgotado, de: de > preco ? de : 0 };
}
