// Dado pessoal no TEXTO dos posts: procura e troca. Roda só no navegador; os termos digitados não são guardados.
export const URL_RE = /https?:\/\/[^\s)"'<>\]]+/g;
export const MIDIA = /\.(jpe?g|png|webp|heic|gif|mp4|mov)(\?|$)/i;
export const HOST_MIDIA = /(images\.(hive|ecency)\.blog|images\.ecency\.com|files\.peakd\.com|ipfs\.skatehive\.app|pinata|\/ipfs\/|i\.ibb\.co|i\.imgur\.com|img\.inleo\.io|steemitimages\.com|b-cdn\.net)/i;
const ehMidia = (u) => MIDIA.test(u) || HOST_MIDIA.test(u);

// Padrões do detector. "aniversario" só marca o post (trocar a palavra não esconde a data do post): a saída é cifrar.
export const PADROES = {
  contato: [
    /[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi, // e-mail
    /(?<![\w/.,-])(?:\+\d{1,3}[\s.-]?)?\(?\d{2,3}\)?[\s.-]?9?\d{4}[\s.-]\d{4}(?![\w/-])/g, // telefone com separador
  ],
  documento: [
    /(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g, // CPF
    /(?<!\d)\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?!\d)/g, // CNPJ
    /(?<!\d)\d{1,2}\.\d{3}\.\d{3}-[\dxX](?![\w])/g, // RG
  ],
  idade: [/(?<![\p{L}\p{N}])\d{1,2}\s?(?:anos(?: de idade)?|years? old|y\.?o\.?|años)(?![\p{L}])/giu],
  aniversario: [/(?<![\p{L}])(?:anivers[aá]rio|niver|birthday|b-?day|cumplea[nñ]os|nasci (?:em|no dia)|born (?:on|in))(?![\p{L}])/giu],
};
export const SO_MARCA = new Set(['aniversario']);

// Termo digitado -> regex que ignora acento e maiúscula, e casa espaço com hífen/_/. (como em links e tags).
const ACENTO = { a: 'aáàâãä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôõö', u: 'uúùûü', c: 'cç', n: 'nñ' };
export function termoRe(t) {
  const base = t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const s = [...base].map((ch) => (/\s/.test(ch) ? '[\\s_.+-]+' : ACENTO[ch] ? `[${ACENTO[ch]}]` : ch.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&'))).join('');
  return new RegExp(`(?<![\\p{L}\\p{N}])${s}(?![\\p{L}\\p{N}])`, 'giu');
}
export const termosDe = (txt) => [...new Set(String(txt || '').split(/[,;\n]/).map((x) => x.trim()).filter((x) => x.length >= 3))];

// regras ativas: [{cat, re}]
export function regras(filtros, termos) {
  const r = []; // detector antes dos termos: um e-mail com o seu nome sai inteiro, não pela metade
  for (const cat of Object.keys(PADROES)) if (filtros[cat]) for (const re of PADROES[cat]) r.push({ cat, re });
  if (filtros.termos) for (const t of termos) r.push({ cat: 'termos', re: termoRe(t) });
  return r;
}

// Separa o texto em pedaços de link e de texto comum.
function pedacos(txt) {
  const out = []; let i = 0;
  for (const m of txt.matchAll(URL_RE)) { if (m.index > i) out.push({ t: txt.slice(i, m.index) }); out.push({ t: m[0], url: true }); i = m.index + m[0].length; }
  if (i < txt.length) out.push({ t: txt.slice(i) });
  return out;
}

// O que aparece no texto: [{cat, trecho}]. Links de mídia nunca contam; outro link conta se tiver um termo seu.
export function achar(txt, rs) {
  const vistos = new Map();
  for (const p of pedacos(String(txt || ''))) {
    if (p.url && ehMidia(p.t)) continue;
    for (const { cat, re } of rs) {
      if (p.url && cat !== 'termos') continue;
      for (const m of p.t.matchAll(re)) { const k = cat + '|' + m[0].toLowerCase(); if (!vistos.has(k)) vistos.set(k, { cat, trecho: p.url ? p.t : m[0] }); }
    }
  }
  return [...vistos.values()];
}

// Troca no texto. Link com termo seu (que não é foto) sai inteiro. Devolve {texto, n}.
export function trocar(txt, rs, subst = '') {
  let n = 0;
  const troca = rs.filter((r) => !SO_MARCA.has(r.cat));
  let out = pedacos(String(txt || '')).map((p) => {
    if (p.url) {
      if (ehMidia(p.t)) return p.t;
      return troca.some((r) => r.cat === 'termos' && (r.re.lastIndex = 0, r.re.test(p.t))) ? (n++, '') : p.t; // link sai sempre: um substituto no lugar do endereço viraria link quebrado
    }
    let t = p.t;
    for (const { re } of troca) t = t.replace(re, () => (n++, subst));
    return t;
  }).join('');
  if (n) out = out.replace(/\[\s*\]\(\s*\)/g, '').replace(/\]\(\s*\)/g, ']'); // link que perdeu o endereço vira texto
  return { texto: out, n };
}
