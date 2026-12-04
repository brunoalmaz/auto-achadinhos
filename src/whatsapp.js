// Conexão com o WhatsApp (Baileys) e localização dos grupos/comunidade.

import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  useMultiFileAuthState,
  proto,
  generateMessageID,
  prepareWAMessageMedia,
} from 'baileys';
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import pino from 'pino';
import sharp from 'sharp';
import { normalizar, esperar } from './util.js';

// Desde 2026 o WhatsApp recusa conexões que se identificam como "WEB" (erro 405 antes do QR).
// O bot passa a se apresentar como app de Mac.
// Para voltar a se apresentar como Mac, defina WA_COMO_MAC=1 no workflow.
if (process.env.WA_COMO_MAC === '1') {
  proto.ClientPayload.UserAgent.Platform.WEB = proto.ClientPayload.UserAgent.Platform.MACOS;
}

export class SemSessaoError extends Error {}
export class DeslogadoError extends Error {}

/**
 * Conecta usando a sessão salva na pasta `auth/`.
 * - modoLogin=false: se não houver sessão válida, falha com SemSessaoError (não mostra QR).
 * - modoLogin=true: chama onQR(qr) a cada QR novo até a pessoa ler com o celular.
 */
export async function conectar({ pasta = 'auth', modoLogin = false, onQR, onCodigo, timeoutMs = 120_000, limpou = false } = {}) {
  const { state, saveCreds } = await useMultiFileAuthState(pasta);
  let version;
  try {
    // versão atual do WhatsApp Web (a da biblioteca fica velha e o WhatsApp recusa)
    const r = await fetchLatestWaWebVersion();
    if (r?.isLatest) version = r.version;
  } catch { /* tenta a da biblioteca */ }
  if (!version) {
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch {
      version = undefined; // usa a versão embutida no Baileys
    }
  }
  const logger = pino({ level: process.env.LOG_WA || 'warn' });

  // Conectar por código (em vez de QR): número do bot com DDI, só dígitos. Ex.: 5511999998888
  const numeroCodigo = String(process.env.NUMERO_PAREAMENTO || '').replace(/\D/g, '');
  let pediuCodigo = false;

  return new Promise((resolve, reject) => {
    let tentativas = 0;
    let terminou = false;
    const fim = (fn, v) => { if (!terminou) { terminou = true; clearTimeout(timer); fn(v); } };
    const timer = setTimeout(() => fim(reject, new Error('Tempo esgotado conectando ao WhatsApp')), timeoutMs);

    const iniciar = () => {
      const sock = makeWASocket({
        version,
        auth: state,
        logger,
        // Aparece em "Aparelhos conectados" como um navegador comum (Chrome), por QR ou por código.
        browser: process.env.WA_COMO_MAC === '1' ? Browsers.macOS('Desktop') : Browsers.ubuntu('Chrome'),
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        generateHighQualityLinkPreview: false,
      });
      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('connection.update', (u) => {
        if (u.qr) {
          if (!modoLogin) {
            sock.end(undefined);
            fim(reject, new SemSessaoError('WhatsApp sem sessão: rode o workflow "Conectar WhatsApp" e leia o QR Code.'));
            return;
          }
          if (numeroCodigo && !state.creds.registered) {
            if (!pediuCodigo) {
              pediuCodigo = true;
              sock.requestPairingCode(numeroCodigo)
                .then((c) => {
                  const cod = String(c).match(/.{1,4}/g).join('-');
                  console.log('\n==============================================');
                  console.log(`  CÓDIGO PARA CONECTAR: ${cod}`);
                  console.log('  No celular: Aparelhos conectados > Conectar aparelho >');
                  console.log('  Conectar com número de telefone, e digite o código.');
                  console.log('==============================================\n');
                  onCodigo?.(cod);
                })
                .catch((e) => console.log(`Não consegui gerar o código: ${e.message}`));
            }
          }
          onQR?.(u.qr); // o QR continua aparecendo junto com o código
        }
        if (u.connection === 'open') fim(resolve, { sock: Object.assign(sock, { _pasta: pasta }), saveCreds });
        if (u.connection === 'close' && !terminou) {
          const codigo = u.lastDisconnect?.error?.output?.statusCode;
          if (codigo === DisconnectReason.loggedOut) {
            // Na hora de conectar, sessão removida no celular: apaga a sessão velha e gera QR novo sozinho.
            if (modoLogin && !limpou && !terminou) {
              console.log('Sessão antiga não vale mais. Apagando e gerando QR novo...');
              terminou = true; clearTimeout(timer);
              try { sock.end(undefined); } catch { /* ignora */ }
              rm(pasta, { recursive: true, force: true })
                .then(() => conectar({ pasta, modoLogin, onQR, onCodigo, timeoutMs, limpou: true }))
                .then(resolve, reject);
              return;
            }
            fim(reject, new DeslogadoError('WhatsApp deslogado (aparelho removido no celular). Conecte de novo.'));
            return;
          }
          // 515 (restartRequired) é normal logo depois de ler o QR.
          if (tentativas++ < 4) setTimeout(iniciar, codigo === DisconnectReason.restartRequired ? 500 : 3000);
          else fim(reject, new Error(`WhatsApp fechou a conexão (código ${codigo ?? '?'})`));
        }
      });
    };
    iniciar();
  });
}

export async function desconectar(sock) {
  await esperar(4000); // dá tempo das mensagens saírem e das chaves serem salvas
  try { atual(sock).end(undefined); } catch { /* ignora */ }
}

/**
 * Procura no WhatsApp os grupos da aba Grupos pelo nome e devolve o ID (jid) de cada um.
 * Para COMUNIDADE, devolve o grupo de avisos da comunidade.
 */
export async function localizarGrupos(sock, grupos) {
  const todos = Object.values(await sock.groupFetchAllParticipating());
  const achados = [];
  for (const g of grupos) {
    const alvo = normalizar(g.nome);
    let meta = null;
    if (g.tipo === 'COMUNIDADE') {
      const pai = todos.find((m) => m.isCommunity && normalizar(m.subject) === alvo);
      meta = (pai && todos.find((m) => m.isCommunityAnnounce && m.linkedParent === pai.id))
        || todos.find((m) => m.isCommunityAnnounce && normalizar(m.subject) === alvo);
    } else {
      meta = todos.find((m) => !m.isCommunity && normalizar(m.subject) === alvo);
    }
    achados.push({ ...g, jidEncontrado: meta?.id || '' });
  }
  // Lista do que dá pra postar: grupos comuns e o grupo de avisos de cada comunidade
  // (a comunidade em si não recebe mensagem; quem recebe é o grupo de avisos dela).
  const porId = Object.fromEntries(todos.map((m) => [m.id, m]));
  const disponiveis = todos
    .filter((m) => !m.isCommunity)
    .map((m) => (m.isCommunityAnnounce
      ? { nome: porId[m.linkedParent]?.subject || m.subject, tipo: 'COMUNIDADE', id: m.id }
      : { nome: m.subject, tipo: 'GRUPO', id: m.id }))
    .sort((a, b) => a.tipo.localeCompare(b.tipo) || a.nome.localeCompare(b.nome, 'pt-BR'));
  return { achados, disponiveis };
}

/**
 * Canais do WhatsApp: o WhatsApp não deixa listar, então o bot acha cada canal pelo link
 * (whatsapp.com/channel/CODIGO). Só dá pra postar se o número for admin/dono do canal.
 */
export async function lerCanais(sock, links) {
  const canais = [];
  for (const link of links) {
    const codigo = String(link).match(/channel\/([\w-]+)/)?.[1] || String(link).trim();
    if (!codigo) continue;
    try {
      const m = await sock.newsletterMetadata('invite', codigo);
      if (!m?.id) throw new Error('canal não encontrado');
      let papel = String(m.viewer_metadata?.role || '').toUpperCase();
      if (!papel) {
        try { papel = String((await sock.newsletterMetadata('jid', m.id))?.viewer_metadata?.role || '').toUpperCase(); } catch { /* segue sem papel */ }
      }
      const nome = String(m.thread_metadata?.name?.text || m.name || codigo).trim();
      // Sem papel informado, o canal entra mesmo assim: se o número não for admin, o envio falha e aparece no Log.
      const bloqueado = ['SUBSCRIBER', 'GUEST'].includes(papel);
      console.log(`  ${bloqueado ? '⚠️ ' : '✅'} Canal "${nome}" (${papel || 'papel não informado'})${bloqueado ? ' — o número só segue o canal; precisa ser admin pra postar' : ''}`);
      if (!bloqueado) canais.push({ nome, tipo: 'CANAL', id: m.id });
    } catch (e) {
      console.log(`  ❌ Canal ${codigo}: ${e.message}`);
    }
  }
  return canais;
}

async function _enviarPost(sock, jid, { texto, imagem }) {
  if (imagem && jid.endsWith('@newsletter')) return enviarImagemCanal(sock, jid, imagem, texto);
  if (imagem) return sock.sendMessage(jid, { image: imagem, caption: texto });
  return sock.sendMessage(jid, { text: texto });
}

/**
 * Link com prévia (título, descrição e miniatura), montada a partir das
 * tags og: da página. Se a página não responder, manda o link sem prévia.
 */
async function _enviarLink(sock, jid, url) {
  let linkPreview = null;
  try {
    const html = await (await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } })).text();
    const og = (k) => {
      const m = html.match(new RegExp(`<meta[^>]+property=["']og:${k}["'][^>]+content=["']([^"']*)["']`, 'i'))
        || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:${k}["']`, 'i'));
      return m ? m[1].replace(/&amp;/g, '&').replace(/&#039;|&#39;/g, "'").replace(/&quot;/g, '"') : '';
    };
    const title = og('title');
    if (title) {
      linkPreview = { 'canonical-url': url, 'matched-text': url, title, description: og('description') };
      const img = og('image');
      if (img) {
        const buf = Buffer.from(await (await fetch(img)).arrayBuffer());
        linkPreview.jpegThumbnail = await sharp(buf).resize(300, 300, { fit: 'cover' }).jpeg({ quality: 80 }).toBuffer();
        // Grupos: o WhatsApp só mostra a prévia se a miniatura subir para o servidor
        if (!jid.endsWith('@newsletter')) {
          try {
            const { imageMessage } = await prepareWAMessageMedia({ image: buf }, { upload: sock.waUploadToServer, mediaTypeOverride: 'thumbnail-link' });
            if (imageMessage) {
              linkPreview.highQualityThumbnail = imageMessage;
              if (imageMessage.jpegThumbnail) linkPreview.jpegThumbnail = Buffer.from(imageMessage.jpegThumbnail);
            }
          } catch (e) {
            console.log(`   ⚠️ miniatura do link não subiu: ${e.message}`);
          }
        }
      }
    }
  } catch (e) {
    console.log(`   ⚠️ prévia do link falhou: ${e.message}`);
  }
  return sock.sendMessage(jid, linkPreview ? { text: url, linkPreview } : { text: url });
}

function tipoImagem(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x52 && buf[1] === 0x49) return 'image/webp';
  return 'image/jpeg';
}

/**
 * Canal (newsletter): a imagem precisa subir no caminho próprio de canal
 * (/newsletter/newsletter-image) e a mensagem leva o "media_id" devolvido.
 * Sem isso o WhatsApp descarta a imagem em silêncio.
 */
async function enviarImagemCanal(sock, jid, imagem, legenda) {
  const buf = Buffer.isBuffer(imagem) ? imagem : Buffer.from(imagem);
  const sha = createHash('sha256').update(buf).digest();
  const token = sha.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  let info = await sock.refreshMediaConn(false);
  let resp = null;
  for (const { hostname } of info.hosts) {
    const url = `https://${hostname}/newsletter/newsletter-image/${token}?auth=${encodeURIComponent(info.auth)}&token=${token}`;
    try {
      const r = await fetch(url, {
        method: 'POST',
        body: buf,
        headers: { 'Content-Type': 'application/octet-stream', Origin: 'https://web.whatsapp.com' },
      });
      const j = await r.json();
      if (j?.direct_path || j?.url) { resp = j; break; }
      info = await sock.refreshMediaConn(true);
    } catch { /* tenta o próximo host */ }
  }
  if (!resp) throw new Error('upload da imagem do canal falhou');
  const msg = proto.Message.fromObject({
    imageMessage: {
      url: resp.url,
      directPath: resp.direct_path,
      mimetype: tipoImagem(buf),
      fileSha256: sha,
      fileLength: buf.length,
      caption: legenda || undefined,
    },
  });
  const id = generateMessageID();
  // O Baileys não põe o atributo "mediatype" no nó do canal; o servidor recusa (erro 479). Montamos na mão.
  await sock.sendNode({
    tag: 'message',
    attrs: { to: jid, id, type: 'media', ...(resp.handle ? { media_id: resp.handle } : {}) },
    content: [{ tag: 'plaintext', attrs: { mediatype: 'image' }, content: proto.Message.encode(msg).finish() }],
  });
  return { key: { id, remoteJid: jid } };
}

/** Enquete nativa do WhatsApp. varias=true deixa marcar mais de uma opção. */
async function _enviarEnquete(sock, jid, { pergunta, opcoes, varias }) {
  if (jid.endsWith('@newsletter')) {
    // canal: a biblioteca descarta o <meta polltype>; monta a mensagem na mão
    const msg = { pollCreationMessageV3: { name: pergunta, options: opcoes.slice(0, 12).map((o) => ({ optionName: o })), selectableOptionsCount: 1 } };
    const { proto: P } = await import('baileys');
    await sock.sendNode({
      tag: 'message',
      attrs: { to: jid, id: '3EB0' + createHash('md5').update(String(Math.random())).digest('hex').slice(0, 16).toUpperCase(), type: 'poll' },
      content: [
        { tag: 'plaintext', attrs: {}, content: P.Message.encode(msg).finish() },
        { tag: 'meta', attrs: { polltype: 'creation' } },
      ],
    });
    return;
  }
  return sock.sendMessage(jid, { poll: { name: pergunta, values: opcoes.slice(0, 12), selectableCount: varias ? 0 : 1 } });
}

/*
 * Reconexão automática em todo envio (ofertas, cupom, enquete, fechamento).
 * A conexão cai nas esperas longas ("Connection Closed"): antes de mandar,
 * confere se está aberta; se cair no meio, reconecta e tenta mais uma vez.
 * Quem chamou continua com o mesmo objeto: a conexão nova fica ligada nele.
 */
function atual(sock) {
  let s = sock;
  while (s?._substituto) s = s._substituto;
  return s;
}
async function trocarConexao(sock) {
  const velho = atual(sock);
  try { velho.end(undefined); } catch { /* ignora */ }
  console.log('   🔄 conexão caiu, reconectando...');
  const { sock: novo } = await conectar({ pasta: velho._pasta || 'auth' });
  velho._substituto = novo;
  return novo;
}
// Confirmação do WhatsApp: o servidor responde cada mensagem com um "ack".
// Sem esse ack (ou com erro nele) a mensagem não foi entregue, mesmo sem erro no envio.
function ouvirAcks(s) {
  if (!s?.ws || s._acks) return;
  s._acks = new Map();
  s._espera = new Map();
  s.ws.on('CB:ack,class:message', (n) => {
    const a = n?.attrs || {};
    if (!a.id) return;
    s._acks.set(a.id, a);
    s._espera.get(a.id)?.(a);
  });
}
function esperarAck(s, id, ms = 20000) {
  if (!s?._acks || !id) return Promise.resolve({ semControle: true });
  if (s._acks.has(id)) return Promise.resolve(s._acks.get(id));
  return new Promise((res) => {
    const t = setTimeout(() => { s._espera.delete(id); res(null); }, ms);
    s._espera.set(id, (a) => { clearTimeout(t); s._espera.delete(id); res(a); });
  });
}
async function enviarConfirmado(s, fn) {
  ouvirAcks(s);
  const r = await fn(s);
  const id = r?.key?.id;
  const ack = await esperarAck(s, id);
  if (ack === null) throw new Error('WhatsApp não confirmou o recebimento (sem ack)');
  if (ack.error) throw new Error(`WhatsApp recusou a mensagem (erro ${ack.error})`);
  return r;
}
async function comReconexao(sock, fn) {
  let s = atual(sock);
  if (s?.ws && s.ws.isOpen === false) {
    try { s = await trocarConexao(sock); } catch (e) { console.log(`   ⚠️ reconexão: ${e.message}`); }
  }
  try {
    return await enviarConfirmado(s, fn);
  } catch (e) {
    // Só manda de novo se a conexão caiu ou o WhatsApp recusou (a mensagem não saiu).
    // Sem confirmação (ack atrasado) NÃO reenvia: a mensagem pode já ter chegado e duplicaria.
    if (!/connection (closed|lost|terminated)|recusou/i.test(e.message || '')) throw e;
    console.log(`   ⚠️ ${e.message}: reconectando e mandando de novo`);
    s = await trocarConexao(sock);
    return enviarConfirmado(s, fn);
  }
}
export function enviarPost(sock, jid, conteudo) { return comReconexao(sock, (s) => _enviarPost(s, jid, conteudo)); }
export function enviarLink(sock, jid, url) { return comReconexao(sock, (s) => _enviarLink(s, jid, url)); }
export function enviarEnquete(sock, jid, enquete) { return comReconexao(sock, (s) => _enviarEnquete(s, jid, enquete)); }
