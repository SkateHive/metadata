import { tipo, ler, reescrever, ehIsca } from './meta.js';
import { T, idioma, setIdioma } from './i18n.js';
import { URL_RE, MIDIA, HOST_MIDIA, regras, achar, trocar, termosDe, SO_MARCA } from './texto.js';

const API = ['https://api.hive.blog', 'https://api.deathwing.me', 'https://techcoderx.com', 'https://api.openhive.network'];
const DOAR_PARA = 'skatehive';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dormir = (ms) => new Promise((o) => setTimeout(o, ms));

const est = { conta: '', posts: [], imagens: new Map(), parar: false, rodando: false, modo: 'limpar', dono: false, fora: new Set(), verTudo: false,
  // Filtros por tipo (caixinhas). Os termos digitados ficam só na memória da aba: nunca vão para localStorage.
  filtros: { gps: true, serial: true, local: true, autor: true, resto: false, termos: true, contato: true, documento: true, idade: true, aniversario: true },
  termos: [], subst: '', foraTexto: new Set() };
const DEV = location.hostname === '127.0.0.1' && /[?&]dev\b/.test(location.search);

// ---------- infra ----------
async function rpc(method, params) {
  let last;
  for (const u of API) {
    try {
      const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method, params, id: 1 }) });
      const j = await r.json();
      if ('result' in j) return j.result;
      last = j.error?.message || 'rpc';
    } catch (e) { last = e.message; }
  }
  throw new Error(last);
}
const kc = (fn, ...a) => new Promise((ok, no) => window.hive_keychain[fn](...a, (r) => (r && r.success ? ok(r) : no(new Error((r && (r.message || r.error)) || 'recusado')))));
const LIMITE = /limit|429|quota|too many|rate/i;
async function comCalma(fn, aviso) {
  for (let n = 1; ; n++) {
    try { return await fn(); } catch (e) {
      if (!LIMITE.test(e.message) || n > 8 || est.parar) throw e;
      for (let s = Math.min(60 * 2 ** (n - 1), 900); s > 0 && !est.parar; s--) { aviso?.(T('limite', { s, n })); await dormir(1000); }
    }
  }
}
// Bytes originais: direto (se o host manda CORS) ou pelo /api/raw (sem recomprimir). Nunca pelo proxy da Hive: ele apaga o GPS e esconderia o problema.
async function baixar(url) {
  const tentar = async (u) => { const r = await fetch(u, { mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error(r.status); return new Uint8Array(await r.arrayBuffer()); };
  try { return await tentar(url); } catch { return await tentar('/api/raw?u=' + encodeURIComponent(url)); }
}
function semProxy(u) { // https://images.hive.blog/0x0/https://... -> https://...
  const m = u.match(/^https:\/\/images\.(?:hive|ecency)\.blog\/(?:\d+x\d+|p)\/(https?:\/\/.+)$/);
  return m ? m[1] : u;
}

// ---------- 1. conta ----------
function keychainOk() { return !!window.hive_keychain; }
// Hive Keychain e Skate Wallet injetam o mesmo window.hive_keychain, mas podem chegar depois do carregamento.
const nomeCarteira = () => (window.hive_keychain?.isSkateWallet ? 'Skate Wallet' : 'Hive Keychain');
const esperarCarteira = (ms = 5000) => new Promise((ok) => { const t0 = Date.now(); const f = () => (keychainOk() || Date.now() - t0 > ms ? ok(keychainOk()) : setTimeout(f, 200)); f(); });

// Cache da leitura das fotos (só neste navegador): a URL de uma foto não muda, então o resultado vale por 30 dias.
const CACHE_K = 'mdcache:v1', CACHE_MS = 30 * 864e5;
let cache = {};
const cacheLer = () => { try { const c = JSON.parse(localStorage.getItem(CACHE_K) || '{}'); for (const k in c) if (Date.now() - c[k].t > CACHE_MS) delete c[k]; return c; } catch { return {}; } };
const cacheGravar = () => { try { localStorage.setItem(CACHE_K, JSON.stringify(cache)); } catch {} };
async function entrar(e) {
  e?.preventDefault();
  const conta = $('#conta').value.trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z][a-z0-9.-]{2,15}$/.test(conta)) return aviso(T('contaInvalida'));
  const [a] = await rpc('condenser_api.get_accounts', [[conta]]).catch(() => []);
  if (!a) return aviso(T('contaNaoExiste'));
  est.conta = conta; est.dono = DEV; est.fora = new Set(); est.foraTexto = new Set(); est.verTudo = false;
  history.replaceState(null, '', '#@' + conta);
  await escanear();
}
// Prova de dono: o Keychain assina uma frase com a Posting key e conferimos se a chave pública é da conta.
// Sem isso, mostramos só os números — o app não pode virar ferramenta de doxxing de terceiros.
async function provar() {
  try {
    const r = await kc('requestSignBuffer', est.conta, `metadata.skatehive.app · ${est.conta} · ${new Date().toISOString()}`, 'Posting');
    const [a] = await rpc('condenser_api.get_accounts', [[est.conta]]);
    const chaves = (a?.posting?.key_auths || []).map((k) => k[0]);
    if (!r.publicKey || !chaves.includes(r.publicKey)) throw new Error(T('naoEhDono'));
    est.dono = true; resumo();
  } catch (e) { aviso(e.message); }
}
function aviso(msg) { $('#aviso').textContent = msg; $('#aviso').hidden = !msg; }

// ---------- 2. escanear ----------
async function escanear() {
  aviso('');
  mostrar('scan');
  est.posts = []; est.imagens = new Map();
  const prog = (t) => ($('#scan-status').textContent = t);
  for (const sort of ['posts', 'comments']) {
    let start = null;
    for (;;) {
      const p = { sort, account: est.conta, limit: 20, ...(start ? { start_author: start[0], start_permlink: start[1] } : {}) };
      let res = await comCalma(() => rpc('bridge.get_account_posts', p), prog);
      if (start) res = res.slice(1);
      if (!res.length) break;
      for (const post of res) {
        if (post.author !== est.conta) continue;
        const meta = post.json_metadata || {};
        const urls = new Set((post.body.match(URL_RE) || []).map((u) => u.replace(/[.,;]+$/, '')).filter((u) => MIDIA.test(u) || HOST_MIDIA.test(u)));
        for (const u of Array.isArray(meta.image) ? meta.image : []) if (typeof u === 'string' && u.startsWith('http')) urls.add(u);
        const cifrado = !!meta.encrypted || /^🔒/.test(post.body || '');
        est.posts.push({ permlink: post.permlink, titulo: post.title || '', criado: post.created, urls: [...urls], body: post.body || '', tags: Array.isArray(meta.tags) ? meta.tags.filter((t) => typeof t === 'string') : [], cifrado });
        for (const u of urls) if (!est.imagens.has(semProxy(u))) est.imagens.set(semProxy(u), { url: semProxy(u), estado: 'fila', posts: 0 });
        for (const u of new Set([...urls].map(semProxy))) est.imagens.get(u).posts++;
      }
      prog(T('lendoPosts', { n: est.posts.length }));
      start = [res[res.length - 1].author, res[res.length - 1].permlink];
    }
  }
  const lista = [...est.imagens.values()];
  let feitos = 0;
  cache = cacheLer();
  for (const img of lista) { const c = cache[img.url]; if (c) { Object.assign(img, { estado: c.estado, tipo: c.tipo, info: c.info }); feitos++; } }
  const trabalhador = async () => {
    for (let img; (img = lista.find((x) => x.estado === 'fila')); ) {
      img.estado = 'lendo';
      try {
        const b = await baixar(img.url);
        img.tipo = tipo(b);
        if (['jpg', 'png', 'webp'].includes(img.tipo)) { img.info = await ler(b); img.estado = ehIsca(img.info.gps) ? 'isca' : img.info.sensivel ? 'exposta' : 'limpa'; }
        else if (img.tipo === 'heic') { img.info = await ler(b); img.estado = img.info.sensivel ? 'naoEditavel' : 'limpa'; }
        else img.estado = img.tipo === 'video' ? 'video' : 'outro';
      } catch { img.estado = 'erro'; }
      if (img.estado !== 'erro') cache[img.url] = { estado: img.estado, tipo: img.tipo, info: img.info, t: Date.now() };
      feitos++;
      if (feitos % 20 === 0) cacheGravar();
      prog(T('lendoFotos', { n: feitos, t: lista.length }));
      if (feitos % 10 === 0) resumo();
    }
  };
  await Promise.all([1, 2, 3, 4].map(trabalhador));
  cacheGravar();
  resumo();
  mostrar('resultado');
}

function contagem() {
  const c = { total: 0, gps: 0, outro: 0, limpa: 0, video: 0, erro: 0, naoEditavel: 0, isca: 0 };
  for (const i of est.imagens.values()) {
    c.total++;
    if (i.estado === 'exposta') i.info.gps ? c.gps++ : c.outro++;
    else if (i.estado === 'limpa' || i.estado === 'outro' || i.estado === 'isca') c.limpa++;
    if (i.estado === 'isca') c.isca++;
    else if (i.estado === 'video') c.video++;
    else if (i.estado === 'naoEditavel') c.naoEditavel++;
    else if (i.estado === 'erro') c.erro++;
  }
  return c;
}
function resumo() {
  const c = contagem();
  $('#n-posts').textContent = est.posts.length;
  $('#n-gps').textContent = c.gps;
  $('#n-outro').textContent = c.outro;
  $('#n-limpa').textContent = c.limpa;
  $('#n-resto').textContent = c.video + c.erro + c.naoEditavel;
  const rs = rsAtivas();
  $('#n-texto').textContent = est.posts.filter((p) => achadosDe(p, rs).length).length;
  $('#veredito').innerHTML = c.gps
    ? T('vereditoGps', { n: c.gps })
    : c.outro ? T('vereditoOutro', { n: c.outro }) : T('vereditoLimpo');
  if (c.isca) $('#veredito').innerHTML += ' <span class="mudo">' + T('iscasJa', { n: c.isca }) + '</span>';
  $('#prova').hidden = est.dono || !(c.gps + c.outro);
  for (const el of document.querySelectorAll('.so-dono')) el.hidden = !est.dono || (el.dataset.tela && !el.dataset.tela.split(' ').includes(est.tela));
  if (!est.dono) { $('#galeria').innerHTML = ''; $('#lugares').innerHTML = ''; $('#textos').innerHTML = ''; atualizarPlano(); return; }
  textos();
  lugares();
  const expostas = [...est.imagens.values()].filter((i) => i.estado === 'exposta').sort((a, b) => !!b.info.gps - !!a.info.gps);
  const LIM = est.verTudo ? 1e9 : 48;
  $('#galeria').innerHTML = expostas.slice(0, LIM).map((i) => {
    const f = i.info, chips = [
      f.gps && `<span class="chip vermelho">📍 ${f.gps.map((x) => x.toFixed(3)).join(', ')}</span>`,
      f.camera && `<span class="chip">📷 ${esc(f.camera)}</span>`,
      f.data && `<span class="chip">🗓 ${esc(f.data)}</span>`,
      f.serial && `<span class="chip vermelho">#️⃣ ${T('serial')}</span>`,
      f.local && `<span class="chip vermelho">🏙 ${esc(f.local)}</span>`,
      f.autor && `<span class="chip">👤 ${esc(f.autor)}</span>`,
    ].filter(Boolean).join('');
    const mapa = f.gps ? `<a class="mini" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=${f.gps[0]}&mlon=${f.gps[1]}#map=17/${f.gps[0]}/${f.gps[1]}">${T('verMapa')}</a>` : '';
    const marcado = alvoDaTroca(i, true) && !est.fora.has(i.url);
    return `<figure class="${marcado ? '' : 'desmarcada'}"><label class="marca-foto" title="${esc(T('incluir'))}"><input type="checkbox" data-url="${esc(i.url)}" ${marcado ? 'checked' : ''}></label><img loading="lazy" referrerpolicy="no-referrer" src="https://images.hive.blog/256x256/${esc(i.url)}" alt=""><figcaption>${chips}${mapa}</figcaption></figure>`;
  }).join('') + (expostas.length > LIM ? `<button class="sec ver-tudo" id="ver-tudo">${T('verTudo', { n: expostas.length })}</button>` : '');
  for (const cb of document.querySelectorAll('#galeria input[type=checkbox]')) cb.onchange = () => { cb.checked ? est.fora.delete(cb.dataset.url) : est.fora.add(cb.dataset.url); cb.closest('figure').classList.toggle('desmarcada', !cb.checked); atualizarPlano(); };
  const vt = $('#ver-tudo'); if (vt) vt.onclick = () => { est.verTudo = true; resumo(); };
  atualizarPlano();
}

// Onde as fotos se concentram: agrupa pontos a ~150 m. O ponto com mais fotos costuma ser casa, trabalho ou a pista de sempre.
function lugares() {
  const pts = [...est.imagens.values()].filter((i) => i.estado === 'exposta' && i.info.gps);
  const grupos = [];
  for (const i of pts) {
    const [la, lo] = i.info.gps;
    const g = grupos.find((g) => Math.abs(g.la - la) < 0.0015 && Math.abs(g.lo - lo) < 0.0015);
    if (g) { g.n++; g.datas.push(i.info.data); } else grupos.push({ la, lo, n: 1, datas: [i.info.data] });
  }
  grupos.sort((a, b) => b.n - a.n);
  if (!grupos.length) { $('#lugares').innerHTML = ''; return; }
  const linha = (g, k) => {
    const ds = g.datas.filter(Boolean).sort(), per = ds.length ? (ds[0] === ds[ds.length - 1] ? ds[0] : `${ds[0]} → ${ds[ds.length - 1]}`) : '';
    return `<li class="${k === 0 && g.n > 2 ? 'quente' : ''}"><b>${g.n}</b> ${T(g.n > 1 ? 'fotosAqui' : 'fotoAqui')} <span class="mudo">${per}</span> <a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=${g.la}&mlon=${g.lo}#map=17/${g.la}/${g.lo}">${T('verMapa')}</a></li>`;
  };
  $('#lugares').innerHTML = `<h3>${T('lugaresTitulo', { n: grupos.length })}</h3>${grupos[0].n > 2 ? `<p class="amarelo pequeno">${T('lugarQuente', { n: grupos[0].n })}</p>` : ''}<ol>${grupos.slice(0, 6).map(linha).join('')}</ol>`;
}

// Lista dos posts com dado pessoal no texto. Só para o dono: aqui aparece o trecho em si.
function textos() {
  if (!est.dono) { $('#textos').innerHTML = ''; return; }
  const rs = rsAtivas();
  const lista = est.posts.map((p) => ({ p, a: achadosDe(p, rs) })).filter((x) => x.a.length);
  if (!lista.length) { $('#textos').innerHTML = ''; return; }
  const LIM = est.verTudoTexto ? 1e9 : 40;
  $('#textos').innerHTML = `<h3>${T('textosTitulo', { n: lista.length })}</h3><ul class="textos">` + lista.slice(0, LIM).map(({ p, a }) => {
    const marcado = !est.foraTexto.has(p.permlink);
    const chips = a.slice(0, 8).map((x) => `<span class="chip ${SO_MARCA.has(x.cat) ? '' : 'vermelho'}">${T('cat_' + x.cat)}: ${esc(x.trecho.length > 60 ? x.trecho.slice(0, 57) + '…' : x.trecho)}</span>`).join('') + (a.length > 8 ? `<span class="chip">+${a.length - 8}</span>` : '');
    return `<li class="${marcado ? '' : 'desmarcada'}"><label><input type="checkbox" data-permlink="${esc(p.permlink)}" ${marcado ? 'checked' : ''}> <a target="_blank" rel="noopener noreferrer" href="https://skatehive.app/post/@${est.conta}/${esc(p.permlink)}">${esc(p.titulo || T('comentario'))}</a></label><div>${chips}</div></li>`;
  }).join('') + '</ul>' + (lista.length > LIM ? `<button class="sec ver-tudo" id="ver-tudo-texto">${T('verTudo', { n: lista.length })}</button>` : '');
  for (const cb of document.querySelectorAll('#textos input[type=checkbox]')) cb.onchange = () => { cb.checked ? est.foraTexto.delete(cb.dataset.permlink) : est.foraTexto.add(cb.dataset.permlink); cb.closest('li').classList.toggle('desmarcada', !cb.checked); atualizarPlano(); };
  const vt = $('#ver-tudo-texto'); if (vt) vt.onclick = () => { est.verTudoTexto = true; textos(); };
}

// Relatório local: gerado e baixado no navegador, sem passar por servidor.
function relatorio() {
  const s = salvo(), c = contagem(), rs = rsAtivas(), L = [];
  const link = (pl) => `https://skatehive.app/post/@${est.conta}/${pl}`;
  L.push(`# ${T('relTitulo', { c: est.conta })}`, '', T('relGerado', { d: new Date().toLocaleString() }), '');
  L.push(`## ${T('relNumeros')}`, `- ${T('posts')}: ${est.posts.length}`, `- ${T('comGps')}: ${c.gps}`, `- ${T('comOutro')}: ${c.outro}`, `- ${T('limpas')}: ${c.limpa}`, `- ${T('comTexto')}: ${est.posts.filter((p) => achadosDe(p, rs).length).length}`, '');
  L.push(`## ${T('relFotos')}`);
  for (const p of est.posts) {
    const fotos = [...new Set(p.urls.map(semProxy))].map((u) => est.imagens.get(u)).filter((i) => i && i.estado === 'exposta');
    if (!fotos.length) continue;
    L.push(`- [${p.titulo || T('comentario')}](${link(p.permlink)})`);
    for (const i of fotos) {
      const f = i.info, d = [f.gps && `GPS ${f.gps.map((x) => x.toFixed(5)).join(', ')}`, f.serial && T('serial'), f.local && f.local, f.autor && f.autor, f.camera, f.data].filter(Boolean).join(' · ');
      L.push(`  - ${i.url} — ${d}${s.mapa?.[i.url] ? ` → ${T('relTrocada')} ${s.mapa[i.url]}` : ''}`);
    }
  }
  L.push('', `## ${T('relTexto')}`);
  for (const p of est.posts) { const a = achadosDe(p, rs); if (a.length) L.push(`- [${p.titulo || T('comentario')}](${link(p.permlink)}): ${a.map((x) => `${T('cat_' + x.cat)} "${x.trecho}"`).join('; ')}`); }
  L.push('', `## ${T('relFeito')}`);
  for (const [pl, t] of Object.entries(s.editados || {})) L.push(`- ${new Date(t).toLocaleString()} · ${T(s.cifrados?.[pl] ? 'relCifrado' : 'relFotosTrocadas')} · ${link(pl)}`);
  for (const [pl, x] of Object.entries(s.textos || {})) L.push(`- ${new Date(x.t).toLocaleString()} · ${T('relTextoTrocado', { n: x.n })} · ${link(pl)}`);
  L.push('', T('relAviso'));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([L.join('\n')], { type: 'text/markdown' }));
  a.download = `privacidade-${est.conta}-${new Date().toISOString().slice(0, 10)}.md`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- 3. plano + execução ----------
const CHAVE = () => 'mdsh:' + est.conta;
const salvo = () => { try { return JSON.parse(localStorage.getItem(CHAVE()) || '{}'); } catch { return {}; } };
const gravar = (s) => { try { localStorage.setItem(CHAVE(), JSON.stringify(s)); } catch {} };
// images.hive.blog aceita 300 uploads por conta a cada 7 dias. O servidor não informa o saldo; contamos os nossos.
const COTA = 300, SEMANA = 7 * 864e5;
const cotaUsada = () => { try { return JSON.parse(localStorage.getItem('cota:' + est.conta) || '[]').filter((t) => Date.now() - t < SEMANA); } catch { return []; } };
const diasAteLiberar = () => { const u = cotaUsada(); return u.length ? Math.max(1, Math.ceil((Math.min(...u) + SEMANA - Date.now()) / 864e5)) : 7; };
const cotaMais = () => { try { localStorage.setItem('cota:' + est.conta, JSON.stringify([...cotaUsada(), Date.now()])); } catch {} };

function alvoDaTroca(img, ignorarFora) {
  if (!img || img.estado !== 'exposta' || (!ignorarFora && est.fora.has(img.url))) return false;
  const f = est.filtros, i = img.info;
  return !!(f.resto || (f.gps && i.gps) || (f.serial && i.serial) || (f.local && i.local) || (f.autor && i.autor));
}
// Achados no texto de um post (título, corpo e tags), com os filtros de agora. Post cifrado não conta.
const rsAtivas = () => regras(est.filtros, est.termos);
function achadosDe(p, rs = rsAtivas()) {
  if (p.cifrado || salvo().cifrados?.[p.permlink]) return [];
  return achar(`${p.titulo}\n${p.body}\n${p.tags.join(' ')}`, rs);
}
const editavel = (p) => p.trocas.length || p.achados.some((a) => !SO_MARCA.has(a.cat));
function plano() {
  const s = salvo(), rs = rsAtivas();
  return est.posts
    .filter((p) => !p.cifrado && !s.cifrados?.[p.permlink])
    .map((p) => ({ ...p,
      trocas: s.editados?.[p.permlink] ? [] : [...new Set(p.urls.map(semProxy))].filter((u) => alvoDaTroca(est.imagens.get(u))),
      achados: est.foraTexto.has(p.permlink) ? [] : achadosDe(p, rs) }))
    .filter((p) => p.trocas.length || p.achados.length)
    .sort((a, b) => temGps(b) - temGps(a)); // posts com GPS primeiro: se a cota acabar, o pior já foi
}
const temGps = (p) => (p.trocas.some((u) => est.imagens.get(u)?.info.gps) ? 1 : 0);
function atualizarPlano() {
  const pl = plano(), ed = pl.filter(editavel), fotos = new Set(pl.flatMap((p) => p.trocas)).size;
  const txt = ed.filter((p) => p.achados.some((a) => !SO_MARCA.has(a.cat))).length, marca = pl.length - ed.length;
  $('#plano-resumo').textContent = T('planoResumo', { f: fotos, t: txt, p: ed.length }) + (marca ? ' ' + T('soCifrar', { n: marca }) : '');
  $('#ir').disabled = !ed.length || !keychainOk() || !est.dono || est.rodando;
  $('#ir').textContent = T(salvo().n ? 'continuar' : 'ir');
  $('#sem-keychain').hidden = keychainOk();
  $('#cota').textContent = pl.length ? T('cota', { r: Math.max(0, COTA - cotaUsada().length), c: COTA }) : '';
  $('#cripto').hidden = $('#cripto-dica').hidden = !pl.length || !est.dono;
  $('#cripto').disabled = !keychainOk() || est.rodando;
}

async function subir(bytes, nome) {
  const pre = new TextEncoder().encode('ImageSigningChallenge');
  const ch = new Uint8Array(pre.length + bytes.length); ch.set(pre); ch.set(bytes, pre.length);
  const r = await kc('requestSignBuffer', est.conta, JSON.stringify({ type: 'Buffer', data: Array.from(ch) }), 'Posting');
  const fd = new FormData(); fd.append('file', new Blob([bytes]), nome);
  const up = await fetch(`https://images.hive.blog/${est.conta}/${r.result}`, { method: 'POST', body: fd });
  const j = await up.json().catch(() => ({}));
  if (up.status === 429 || /qouta|quota/i.test(JSON.stringify(j))) throw new Error('COTA');
  if (!up.ok || !j.url) throw new Error('upload: ' + (j.error?.message || j.error?.name || up.status));
  cotaMais();
  return j.url;
}

async function executar() {
  est.parar = false; est.rodando = true;
  let trava = null; try { trava = await navigator.wakeLock?.request('screen'); } catch {}
  const t0 = Date.now();
  $('#ir').disabled = true; $('#pausar').hidden = false;
  mostrar('rodando');
  const s = salvo(); s.mapa ||= {}; s.editados ||= {}; s.n ||= 0;
  const pl = plano().filter(editavel), rs = rsAtivas();
  s.textos ||= {};
  const log = (t, cls = '') => { const li = document.createElement('li'); li.className = cls; li.innerHTML = t; $('#log').prepend(li); };
  const st = (t) => ($('#run-status').textContent = t);
  let i = 0;
  for (const p of pl) {
    if (est.parar) break;
    i++;
    $('#barra').style.width = Math.round((i / pl.length) * 100) + '%';
    if (i > 2) $('#eta').textContent = T('eta', { m: Math.max(1, Math.round((((Date.now() - t0) / (i - 1)) * (pl.length - i + 1)) / 60000)) });
    try {
      for (const u of p.trocas) {
        if (s.mapa[u]) continue;
        st(T('baixando', { i, t: pl.length }));
        const b = await baixar(u), img = est.imagens.get(u);
        const r = reescrever(b, img.info, est.modo);
        st(T('assinando', { i, t: pl.length }));
        const nome = `skatehive.${tipo(r.bytes)}`;
        s.mapa[u] = await comCalma(() => subir(r.bytes, nome), st);
        gravar(s);
        await dormir(4000);
      }
      st(T('editando', { i, t: pl.length }));
      const atual = await comCalma(() => rpc('condenser_api.get_content', [est.conta, p.permlink]), st);
      let body = atual.body, title = atual.title, meta = {}; try { meta = JSON.parse(atual.json_metadata || '{}'); } catch {}
      if (typeof meta === 'string') { try { meta = JSON.parse(meta); } catch { meta = {}; } }
      const antes = JSON.stringify([title, body, meta]);
      let n = 0, nt = 0;
      if (p.trocas.length) {
        for (const [a, b] of Object.entries(s.mapa)) { const k = body.split(a).length - 1; if (k) { body = body.split(a).join(b); n += k; } }
        if (Array.isArray(meta.image)) meta.image = meta.image.map((u) => s.mapa[semProxy(u)] || u);
      }
      // Texto: depois das fotos, para os links novos já estarem no corpo (links de foto nunca são tocados).
      const tb = trocar(body, rs, est.subst), tt = trocar(title, rs, est.subst);
      body = tb.texto; title = tt.texto; nt = tb.n + tt.n;
      if (typeof meta.description === 'string') { const d = trocar(meta.description, rs, est.subst); meta.description = d.texto; nt += d.n; }
      if (Array.isArray(meta.tags)) { const t0 = meta.tags.length; meta.tags = meta.tags.filter((t) => typeof t !== 'string' || !trocar(t, rs.filter((r) => r.cat === 'termos'), '').n); nt += t0 - meta.tags.length; }
      if (antes === JSON.stringify([title, body, meta])) { log(`⚠️ ${esc(p.titulo || p.permlink)}: ${T('linksSumiram')}`, 'amarelo'); continue; }
      await comCalma(() => kc('requestBroadcast', est.conta, [['comment', {
        parent_author: atual.parent_author, parent_permlink: atual.parent_permlink, author: est.conta, permlink: p.permlink,
        title, body, json_metadata: JSON.stringify(meta),
      }]], 'Posting'), st);
      if (p.trocas.length) s.editados[p.permlink] = Date.now();
      if (nt) s.textos[p.permlink] = { n: nt, t: Date.now() };
      s.n++; gravar(s);
      const orig = est.posts.find((x) => x.permlink === p.permlink);
      if (orig) Object.assign(orig, { body, titulo: title, tags: Array.isArray(meta.tags) ? meta.tags.filter((t) => typeof t === 'string') : orig.tags });
      log(`✅ <a target="_blank" rel="noopener" href="https://skatehive.app/post/@${est.conta}/${esc(p.permlink)}">${esc(title || T('comentario'))}</a> · ${T('feitoPost', { f: n, t: nt })}`);
    } catch (e) {
      if (e.message === 'COTA') { log(`⏳ ${esc(T('cotaAcabou', { d: diasAteLiberar() }))}`, 'amarelo'); break; }
      log(`❌ ${esc(p.titulo || p.permlink)}: ${esc(e.message)}`, 'vermelho');
      if (/recus|cancel|denied|user/i.test(e.message)) break;
    }
  }
  est.rodando = false; $('#pausar').hidden = true; $('#pausar').disabled = false; $('#eta').textContent = '';
  try { await trava?.release(); } catch {}
  const resta = plano().filter(editavel).length;
  st(resta ? T('pausado', { n: resta }) : T('pronto'));
  textos();
  if (!resta) mostrar('fim'); else { $('#ir').disabled = false; $('#ir').textContent = T('continuar'); }
  $('#fim-n').textContent = salvo().n || 0;
}

// ---------- 3b. plano B: cifrar o texto do que sobrou ----------
async function criptografar() {
  const pl = plano();
  if (!pl.length || !confirm(T('criptoConfirma', { n: pl.length }))) return;
  est.parar = false; est.rodando = true;
  $('#ir').disabled = $('#cripto').disabled = true; $('#pausar').hidden = false;
  mostrar('rodando');
  const s = salvo(); s.editados ||= {}; s.cifrados ||= {}; s.n ||= 0;
  const log = (t, cls = '') => { const li = document.createElement('li'); li.className = cls; li.innerHTML = t; $('#log').prepend(li); };
  const st = (t) => ($('#run-status').textContent = t);
  let i = 0;
  for (const p of pl) {
    if (est.parar) break;
    i++; st(T('criptografando', { i, t: pl.length })); $('#barra').style.width = Math.round((i / pl.length) * 100) + '%';
    try {
      const atual = await comCalma(() => rpc('condenser_api.get_content', [est.conta, p.permlink]), st);
      let meta = {}; try { meta = JSON.parse(atual.json_metadata || '{}'); } catch {}
      if (typeof meta === 'string') { try { meta = JSON.parse(meta); } catch { meta = {}; } }
      if (meta.encrypted) { s.editados[p.permlink] = Date.now(); gravar(s); continue; }
      // Memo cifrado para a própria conta: só quem tem a memo key de @conta decifra (Keychain: requestVerifyKey).
      const enc = await kc('requestEncodeMessage', est.conta, est.conta, '#' + JSON.stringify({ title: atual.title, body: atual.body }), 'Memo');
      const novoMeta = { app: 'metadata.skatehive.app', encrypted: 'memo-self', format: 'markdown', tags: Array.isArray(meta.tags) ? meta.tags.slice(0, 5) : undefined };
      await comCalma(() => kc('requestBroadcast', est.conta, [['comment', {
        parent_author: atual.parent_author, parent_permlink: atual.parent_permlink, author: est.conta, permlink: p.permlink,
        title: atual.parent_author ? '' : 'Private post', body: T('criptoCorpo') + '\n\n' + enc.result, json_metadata: JSON.stringify(novoMeta),
      }]], 'Posting'), st);
      s.editados[p.permlink] = s.cifrados[p.permlink] = Date.now(); s.n++; gravar(s);
      const orig = est.posts.find((x) => x.permlink === p.permlink); if (orig) orig.cifrado = true;
      log(`🔒 ${esc(p.titulo || T('comentario'))}`);
    } catch (e) {
      log(`❌ ${esc(p.titulo || p.permlink)}: ${esc(e.message)}`, 'vermelho');
      if (/recus|cancel|denied|user/i.test(e.message)) break;
    }
  }
  est.rodando = false; $('#pausar').hidden = true; $('#pausar').disabled = false;
  const resta = plano().length;
  st(resta ? T('pausado', { n: resta }) : T('pronto'));
  textos();
  if (!resta) mostrar('fim'); else { $('#ir').disabled = false; atualizarPlano(); }
  $('#fim-n').textContent = salvo().n || 0;
}

// ---------- 4. doação ----------
async function doar(valor) {
  const moeda = $('#moeda').value;
  try {
    await kc('requestTransfer', est.conta, DOAR_PARA, Number(valor).toFixed(3), 'metadata.skatehive.app 🛹', moeda, false);
    $('#doacao').innerHTML = `<p class="verde">${T('valeu')}</p>`;
  } catch (e) { aviso(e.message); }
}

// ---------- telas ----------
function mostrar(qual) {
  for (const s of document.querySelectorAll('[data-tela]')) s.hidden = !s.dataset.tela.split(' ').includes(qual) || (s.classList.contains('so-dono') && !est.dono);
  est.tela = qual;
}
function traduzir() {
  for (const el of document.querySelectorAll('[data-t]')) el.innerHTML = T(el.dataset.t);
  for (const el of document.querySelectorAll('[data-tp]')) el.placeholder = T(el.dataset.tp);
  document.documentElement.lang = idioma();
  $('#lang').textContent = idioma() === 'pt' ? 'EN' : 'PT';
  if (est.posts.length) resumo();
}

window.addEventListener('DOMContentLoaded', () => {
  traduzir();
  $('#lang').onclick = () => { setIdioma(idioma() === 'pt' ? 'en' : 'pt'); traduzir(); };
  $('#form').onsubmit = entrar;
  for (const r of document.querySelectorAll('input[name=modo]')) r.onchange = () => { est.modo = r.value; atualizarPlano(); };
  for (const cb of document.querySelectorAll('input[data-filtro]')) cb.onchange = () => { est.filtros[cb.dataset.filtro] = cb.checked; if (est.imagens.size || est.posts.length) resumo(); };
  let tm; $('#termos').oninput = () => { clearTimeout(tm); tm = setTimeout(() => { est.termos = termosDe($('#termos').value); if (est.posts.length) resumo(); }, 300); };
  $('#subst').oninput = () => { est.subst = $('#subst').value; };
  $('#relatorio').onclick = relatorio;
  $('#ir').onclick = executar;
  $('#cripto').onclick = criptografar;
  $('#provar').onclick = provar;
  window.addEventListener('beforeunload', (e) => { if (est.rodando) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', async () => { if (est.rodando && document.visibilityState === 'visible') { try { await navigator.wakeLock?.request('screen'); } catch {} } });
  $('#pausar').onclick = () => { est.parar = true; $('#pausar').disabled = true; };
  for (const b of document.querySelectorAll('[data-doar]')) b.onclick = () => doar(b.dataset.doar);
  $('#doar-outro').onclick = () => { const v = parseFloat($('#valor').value); if (v > 0) doar(v); };
  $('#pular').onclick = () => { $('#doacao').innerHTML = `<p class="mudo">${T('semProblema')}</p>`; };
  esperarCarteira().then((ok) => { $('#kc').innerHTML = ok ? `<span class="verde">● ${nomeCarteira()}</span>` : `<span class="mudo">○ Hive Keychain / Skate Wallet — <a href="https://hive-keychain.com" target="_blank" rel="noopener">${T('instalar')}</a></span>`; if (est.posts.length) atualizarPlano(); });
  const h = location.hash.match(/^#@([a-z0-9.-]+)/);
  if (h) { $('#conta').value = h[1]; }
  mostrar('inicio');
});
