// Termômetro de ofertas: lê os temas de game do momento e diz quanto cada produto combina com eles.
// É a bússola do buscador de achadinhos e da ordem da fila.

export const TERMOMETRO_ID = process.env.TERMOMETRO_ID || '1pxIjcGtbXupr5OGrfkhJ1k9Q5p-F0_Wjv9XPf7FCilo';

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Tema | Temperatura | Por que | Desde | Até | Palavras | Parte do dia | Status */
export function lerTermometro(linhas) {
  return (linhas || []).slice(1).map((l) => {
    const temp = norm(l[1]);
    const peso = temp.includes('quente') ? 3 : temp.includes('morno') ? 2 : temp.includes('base') ? 1 : 0;
    const parte = Number(String(l[6] || '').replace(/[^\d]/g, '')) || 0;
    const palavras = [l[0], ...String(l[5] || '').split(/[,;\n]+/)].map((p) => norm(p).trim()).filter((p) => p.length >= 2);
    // Desde/Até: o tema só vale dentro do período (vazio = sem limite).
    const data = (v) => { const m = String(v || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], 3)) : null; };
    const desde = data(l[3]), ate = data(l[4]), agora = new Date();
    const noPeriodo = (!desde || agora >= desde) && (!ate || agora < new Date(ate.getTime() + 86400000));
    return { tema: String(l[0] || '').trim(), peso, parte, palavras, ativo: noPeriodo && !/pausad|encerrad/.test(norm(l[7])) };
  }).filter((t) => t.tema && t.ativo && t.peso > 0 && t.palavras.length);
}

/** Nota do produto: quanto mais quente o tema e maior a parte do dia, maior a nota. 0 = não combina. */
export function notaTermometro(texto, temas) {
  const t = ` ${norm(texto).replace(/[^a-z0-9]+/g, ' ')} `;
  let nota = 0;
  for (const tema of temas || []) {
    const bate = tema.palavras.some((p) => t.includes(` ${p.replace(/[^a-z0-9]+/g, ' ').trim()} `));
    if (bate) nota = Math.max(nota, tema.peso * (1 + tema.parte / 100));
  }
  return nota;
}

export async function carregarTermometro(sheets) {
  try {
    const r = await sheets.spreadsheets.values.get({ spreadsheetId: TERMOMETRO_ID, range: "'Termômetro'!A1:J" });
    return lerTermometro(r.data.values);
  } catch (e) {
    console.log(`⚠️ Termômetro não lido: ${e.message}`);
    return [];
  }
}
