// Busca os bytes ORIGINAIS de uma imagem pública (sem recompressão), para hosts que não
// mandam CORS. Não guarda nada, não loga a URL, só aceita hosts de imagem conhecidos da Hive.
export const config = { runtime: 'edge' };

const HOSTS = [
  /^images\.hive\.blog$/, /^files\.peakd\.com$/, /^images\.ecency\.com$/, /^img\.inleo\.io$/,
  /^cdn\.steemitimages\.com$/, /^steemitimages\.com$/, /^files\.3speak\.tv$/,
  /^ipfs\.skatehive\.app$/, /\.mypinata\.cloud$/, /^gateway\.pinata\.cloud$/, /^ipfs\.io$/,
  /^[a-z0-9-]+\.b-cdn\.net$/, /^i\.ibb\.co$/, /^i\.imgur\.com$/, /^usercontent\.one$/,
];
const MAX = 30 * 1024 * 1024;

export default async function handler(req) {
  const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
  let alvo;
  try { alvo = new URL(new URL(req.url).searchParams.get('u') || ''); } catch { return new Response('bad url', { status: 400, headers: cors }); }
  if (alvo.protocol !== 'https:' || !HOSTS.some((r) => r.test(alvo.hostname))) {
    return new Response('host not allowed', { status: 403, headers: cors });
  }
  const r = await fetch(alvo.toString(), { redirect: 'follow', headers: { 'user-agent': 'metadata.skatehive.app' } }).catch(() => null);
  if (!r || !r.ok) return new Response('upstream ' + (r ? r.status : 'error'), { status: 502, headers: cors });
  const tipo = r.headers.get('content-type') || '';
  if (!/^(image|video)\/|application\/octet-stream/.test(tipo)) return new Response('not media', { status: 415, headers: cors });
  const tam = Number(r.headers.get('content-length') || 0);
  if (tam > MAX) return new Response('too big', { status: 413, headers: cors });
  return new Response(r.body, { status: 200, headers: { ...cors, 'content-type': tipo } });
}
