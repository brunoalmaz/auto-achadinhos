// Teste: gera a arte das ofertas da aba "Hora do Cupom" (foto da loja + preço "Por") e manda SÓ no canal de teste.
import { conectar, desconectar, enviarPost } from './whatsapp.js';
import { criarAuth, Planilha } from './planilha.js';
import { gerarArte, fotoBoa } from './arte.js';
import { montarMensagem, sortearModelo } from './mensagem.js';

const planilha = new Planilha(criarAuth(), process.env.PLANILHA_ID);
const dados = await planilha.carregar();
const destino = String(process.env.DESTINO || '').match(/channel\/([\w-]+)/)?.[1];
if (!destino) throw new Error('Informe o canal de teste');
const qtd = Number(process.env.QTD || (process.env.FONTE === 'ofertas' ? 2 : 3));
// FONTE=ofertas: usa ofertas já enviadas da aba Ofertas
const linhas = String(process.env.LINHAS || '').split(',').map(Number).filter(Boolean);
const brutas = [];
for (const l of linhas) {
  const r = await planilha.sheets.spreadsheets.values.get({ spreadsheetId: planilha.id, range: `Ofertas!A${l}:J${l}` });
  const v = r.data.values?.[0] || [];
  brutas.push({ produto: v[2], por: v[5], linkOriginal: v[9] || v[1], oferta: { produto: v[2], precoDe: v[4], precoPor: v[5], desconto: v[6], cupom: v[7], link: v[9] || v[1], loja: v[3] } });
}
const itens = linhas.length
  ? brutas
  : process.env.FONTE === 'ofertas'
  ? dados.ofertas.filter((o) => o.status === 'ENVIADO' && o.precoPor).slice(-12).reverse().map((o) => ({ produto: o.produto, por: o.precoPor, linkOriginal: o.link, oferta: o }))
  : dados.cupons.slice(0, qtd);
const { sock } = await conectar();
try {
  const t = await sock.newsletterMetadata('invite', destino);
  let enviados = 0;
  for (const c of itens) {
    if (enviados >= qtd) break;
    const foto = await fotoBoa(c.linkOriginal, c.produto);
    console.log(`${c.produto}: foto ${foto ? 'ok' : 'NÃO encontrada'}`);
    if (!foto) continue;
    const arte = await gerarArte({ foto, preco: c.por });
    await enviarPost(sock, t.id, { imagem: arte, texto: c.oferta ? montarMensagem(sortearModelo(dados.modelos), c.oferta) : `TESTE DE ARTE\n${c.produto} – ${c.por}` });
    enviados++;
  }
} finally {
  await desconectar(sock);
}
