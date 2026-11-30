// Testa a busca de fotos na rede (sem WhatsApp). Uso: NOMES="produto 1|produto 2" node src/testeBusca.js
import { buscarFotoNaRede, fotoDaLoja, fundoBranco } from './arte.js';

const nomes = String(process.env.NOMES || '').split('|').map((s) => s.trim()).filter(Boolean);
for (const n of nomes) {
  console.log(`\n🔎 ${n}`);
  const f = await buscarFotoNaRede(n);
  console.log(f ? `   ✅ achou foto (${f.length} bytes)` : '   ❌ nada');
}
if (process.env.LINK) {
  const f = await fotoDaLoja(process.env.LINK);
  console.log(`\nLoja: ${f ? (await fundoBranco(f) ? 'foto ok, fundo branco' : 'foto sem fundo branco') : 'bloqueou'}`);
}
