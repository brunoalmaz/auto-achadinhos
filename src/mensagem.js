// Monta o texto do post a partir de um modelo da aba Modelos.

import { limparPreco } from './util.js';

export const MODELO_PADRAO = [
  '🔥 ACHADINHO {marketplace} 🔥',
  '',
  '{produto}',
  '',
  'De ~R$ {preco_de}~ ({desconto} OFF)',
  '💰 *Por R$ {preco_por}*',
  '🎟️ Cupom: {cupom}',
  '',
  '👉 {link}',
].join('\n');

export function camposDaOferta(o) {
  return {
    produto: o.produto,
    marketplace: (o.marketplace || '').toUpperCase(),
    preco_de: limparPreco(o.precoDe),
    preco_por: limparPreco(o.precoPor),
    desconto: o.desconto && o.desconto !== '0%' ? o.desconto : '',
    cupom: o.cupom,
    // Preço já com o cupom aplicado (calculado na planilha pela aba Cupons).
    preco_cupom: limparPreco(o.precoCupom),
    // Linha pronta do cupom: com preço se a planilha calculou, senão só o código.
    cupom_info: !o.cupom ? '' : (limparPreco(o.precoCupom)
      ? `Com o cupom *${o.cupom}*, sai por *R$ ${limparPreco(o.precoCupom)}*${economia(o.precoPor, o.precoCupom)}`
      : `Use o cupom *${o.cupom}*`),
    // Frase final: fala do cupom só quando a oferta tem cupom.
    fechamento: o.cupom ? 'Corre, que a oferta e o cupom acabam rápido!' : 'Corre, que a oferta acaba rápido!',
    // Selo verdadeiro para quando a loja não mostra preço riscado.
    selo: o.selo || '',
    // Edição limitada / especial, reconhecida pelo nome do produto.
    edicao: edicaoEspecial(o.produto),
    link: o.link,
  };
}

/** Linha de edição limitada/especial pelo nome do produto (vazia se não for). */
export function edicaoEspecial(nome) {
  const t = String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/colecionador|collector|deluxe|edicao especial|special edition|specialist edition|premium edition|ultimate edition|gold edition|edicao de luxo|steelbook|anniversary edition|edicao de aniversario|bundle|kit/.test(t)) return '📦 *Edição especial: vem com itens extras*';
  if (/edicao limitada|limited edition|limited|limitada/.test(t)) return '⭐ *Edição limitada*';
  return '';
}

/** " (10% a menos)" quando o cupom baixa o preço. */
function economia(por, comCupom) {
  const n = (v) => Number(String(v || '').replace(/[^\d,]/g, '').replace(',', '.')) || 0;
  const p = n(por), c = n(comCupom);
  if (!p || !c || c >= p) return '';
  return ` (${Math.round((1 - c / p) * 100)}% a menos)`;
}

/**
 * Troca {campo} pelos valores. Linha que tem um campo vazio é removida inteira
 * (ex.: oferta sem cupom não mostra a linha do cupom).
 */
export function montarMensagem(modelo, oferta) {
  const campos = camposDaOferta(oferta);
  const linhas = String(modelo || MODELO_PADRAO).replace(/\r\n/g, '\n').split('\n');
  const saida = [];
  for (const linha of linhas) {
    const usados = [...linha.matchAll(/\{(\w+)\}/g)].map((m) => m[1].toLowerCase());
    const conhecidos = usados.filter((k) => k in campos);
    if (conhecidos.some((k) => !String(campos[k] ?? '').trim())) continue;
    // Campo que o bot não conhece nunca aparece escrito na mensagem: some, e a linha some se ficar vazia.
    const pronta = linha.replace(/\{(\w+)\}/g, (m, k) => (k.toLowerCase() in campos ? campos[k.toLowerCase()] : ''));
    if (usados.some((k) => !(k in campos))) continue;
    saida.push(pronta);
  }
  return saida.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function sortearModelo(modelos, aleatorio = Math.random) {
  if (!modelos.length) return MODELO_PADRAO;
  return modelos[Math.floor(aleatorio() * modelos.length)].texto;
}
