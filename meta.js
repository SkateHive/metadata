// Leitura e reescrita de metadados SEM recomprimir a imagem (mexe só nos blocos de metadado).
// JPEG, PNG e WebP. Usa exifr (leitura) e piexif (montar o EXIF novo), ambos em vendor/.

const px = () => globalThis.piexif;

export function tipo(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  const ftyp = String.fromCharCode(...b.slice(4, 8)), marca = String.fromCharCode(...b.slice(8, 12));
  if (ftyp === 'ftyp') return /heic|heix|mif1|msf1|avif/.test(marca) ? 'heic' : 'video';
  return '?';
}

// O que a foto entrega. Devolve { gps:[lat,lon]|null, camera, data, serial, software, local, autor, orientacao, sensivel }
export async function ler(bytes) {
  let m = {};
  try {
    m = (await globalThis.exifr.parse(bytes, {
      tiff: true, exif: true, gps: true, xmp: true, iptc: true, ifd1: false, icc: false,
      makerNote: false, userComment: false, mergeOutput: true, translateValues: false, reviveValues: true,
    })) || {};
  } catch { m = {}; }
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const lat = num(m.latitude), lon = num(m.longitude);
  const gps = lat !== null && lon !== null && !(lat === 0 && lon === 0) ? [lat, lon] : null;
  const camera = [m.Make, m.Model].filter(Boolean).join(' ').trim() || null;
  const d = m.DateTimeOriginal || m.CreateDate || m.DateCreated || null;
  const data = d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : null;
  const serial = m.BodySerialNumber || m.SerialNumber || m.LensSerialNumber || m.InternalSerialNumber || m.CameraSerialNumber || m.ImageUniqueID || null;
  const local = [m.City, m.State, m.Country, m.Location, m.Sublocation].filter((x) => typeof x === 'string' && x).join(', ') || null;
  const autor = [m.Artist, m.Copyright, m.OwnerName, m.Creator, m.CameraOwnerName].filter((x) => typeof x === 'string' && x).join(', ') || null;
  const software = typeof m.Software === 'string' ? m.Software : null;
  const sensivel = !!(gps || serial || local || autor || camera || data);
  return { gps, camera, data, serial, software, local, autor, orientacao: num(m.Orientation) || 1, sensivel };
}

// ---------- JPEG ----------
function jpegLimpo(b) {
  if (!(b[0] === 0xff && b[1] === 0xd8)) throw new Error('jpeg inválido');
  const partes = [b.slice(0, 2)];
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new Error('jpeg: marcador perdido');
    const mk = b[i + 1];
    if (mk === 0xff) { i++; continue; }
    if (mk === 0xda) { // SOS: daqui até o EOI é imagem; corta o que vier depois (gain map, miniaturas, dados de fabricante)
      let j = i + 2 + ((b[i + 2] << 8) | b[i + 3]);
      while (j < b.length - 1 && !(b[j] === 0xff && b[j + 1] === 0xd9)) j++;
      partes.push(b.slice(i, Math.min(j + 2, b.length)));
      break;
    }
    if (mk === 0xd8 || (mk >= 0xd0 && mk <= 0xd7) || mk === 0x01) { partes.push(b.slice(i, i + 2)); i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    const seg = b.slice(i, i + 2 + len);
    const id = String.fromCharCode(...b.slice(i + 4, i + 4 + 12));
    const fora =
      mk === 0xe1 || // EXIF, XMP
      mk === 0xed || // IPTC / Photoshop
      mk === 0xfe || // comentário
      (mk === 0xe2 && !id.startsWith('ICC_PROFILE')) || // MPF etc.; ICC fica (cor certa)
      (mk >= 0xe3 && mk <= 0xef && mk !== 0xee); // APP3..APP15 de fabricante (APP14 Adobe fica)
    if (!fora) partes.push(seg);
    i += 2 + len;
  }
  return juntar(partes);
}

function exifBloco(isca, orientacao) {
  const P = px();
  const z = { '0th': {}, Exif: {}, GPS: {} };
  if (orientacao && orientacao !== 1) z['0th'][P.ImageIFD.Orientation] = orientacao;
  if (isca) {
    z['0th'][P.ImageIFD.Make] = isca.make;
    z['0th'][P.ImageIFD.Model] = isca.model;
    z.Exif[P.ExifIFD.DateTimeOriginal] = isca.data;
    z.Exif[P.ExifIFD.DateTimeDigitized] = isca.data;
    const [lat, lon] = isca.gps;
    z.GPS[P.GPSIFD.GPSVersionID] = [2, 3, 0, 0];
    z.GPS[P.GPSIFD.GPSLatitudeRef] = lat >= 0 ? 'N' : 'S';
    z.GPS[P.GPSIFD.GPSLatitude] = P.GPSHelper.degToDmsRational(Math.abs(lat));
    z.GPS[P.GPSIFD.GPSLongitudeRef] = lon >= 0 ? 'E' : 'W';
    z.GPS[P.GPSIFD.GPSLongitude] = P.GPSHelper.degToDmsRational(Math.abs(lon));
  }
  if (!Object.keys(z['0th']).length && !isca) return null;
  return P.dump(z); // string binária "Exif\0\0" + TIFF
}

function jpegComExif(limpo, exifStr) {
  if (!exifStr) return limpo;
  const ex = Uint8Array.from(exifStr, (c) => c.charCodeAt(0));
  const seg = new Uint8Array(4 + ex.length);
  seg[0] = 0xff; seg[1] = 0xe1; seg[2] = (ex.length + 2) >> 8; seg[3] = (ex.length + 2) & 0xff; seg.set(ex, 4);
  return juntar([limpo.slice(0, 2), seg, limpo.slice(2)]);
}

// ---------- PNG ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u) => { let c = 0xffffffff; for (const x of u) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function pngChunk(tipo4, dados) {
  const out = new Uint8Array(12 + dados.length), dv = new DataView(out.buffer);
  dv.setUint32(0, dados.length); out.set([...tipo4].map((c) => c.charCodeAt(0)), 4); out.set(dados, 8);
  dv.setUint32(8 + dados.length, crc32(out.slice(4, 8 + dados.length)));
  return out;
}
function pngReescrito(b, exifStr) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const partes = [b.slice(0, 8)];
  let i = 8, pos = false;
  while (i < b.length) {
    const len = dv.getUint32(i), t = String.fromCharCode(...b.slice(i + 4, i + 8));
    const ch = b.slice(i, i + 12 + len);
    if (t === 'IDAT' && !pos && exifStr) { partes.push(pngChunk('eXIf', Uint8Array.from(exifStr.slice(6), (c) => c.charCodeAt(0)))); pos = true; }
    if (!['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(t)) partes.push(ch);
    i += 12 + len;
    if (t === 'IEND') break;
  }
  return juntar(partes);
}

// ---------- WebP ----------
function webpReescrito(b, exifStr) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const partes = []; let i = 12, vp8x = null;
  while (i + 8 <= b.length) {
    const t = String.fromCharCode(...b.slice(i, i + 4)), len = dv.getUint32(i + 4, true), tot = 8 + len + (len & 1);
    const ch = b.slice(i, i + tot);
    if (t === 'VP8X') { vp8x = ch; partes.push(ch); }
    else if (t !== 'EXIF' && t !== 'XMP ') partes.push(ch);
    i += tot;
  }
  let usarExif = false;
  if (vp8x) { vp8x[8] &= ~0x0c; if (exifStr) { vp8x[8] |= 0x08; usarExif = true; } }
  if (usarExif) {
    const tiff = Uint8Array.from(exifStr.slice(6), (c) => c.charCodeAt(0));
    const ch = new Uint8Array(8 + tiff.length + (tiff.length & 1));
    ch.set([69, 88, 73, 70], 0); new DataView(ch.buffer).setUint32(4, tiff.length, true); ch.set(tiff, 8);
    partes.push(ch);
  }
  const corpo = juntar(partes), out = new Uint8Array(12 + corpo.length);
  out.set(b.slice(0, 12)); new DataView(out.buffer).setUint32(4, 4 + corpo.length, true); out.set(corpo, 12);
  return { bytes: out, isca: usarExif };
}

// ---------- API ----------
// modo: 'limpar' | 'isca'. Devolve { bytes, isca|null } ou lança erro se o formato não é suportado.
export function reescrever(bytes, info, modo) {
  const t = tipo(bytes);
  const isca = modo === 'isca' ? sortearIsca() : null;
  if (t === 'jpg') return { bytes: jpegComExif(jpegLimpo(bytes), exifBloco(isca, info.orientacao)), isca };
  if (t === 'png') return { bytes: pngReescrito(bytes, isca ? exifBloco(isca, 1) : null), isca };
  if (t === 'webp') { const r = webpReescrito(bytes, isca ? exifBloco(isca, 1) : null); return { bytes: r.bytes, isca: r.isca ? isca : null }; }
  throw new Error('formato ' + t + ' ainda não suportado');
}

// Lugares PÚBLICOS: pistas e marcos conhecidos. Nunca casa de ninguém.
const LUGARES = [
  [41.3833, 2.1667], [51.5065, -0.1171], [33.985, -118.4729], [39.9543, -75.1652], [35.6264, 139.6614],
  [-23.5874, -46.6576], [45.5231, -122.6644], [38.77, -9.094], [52.473, 13.401], [-37.82, 144.976],
  [19.4326, -99.1332], [-34.6037, -58.3816], [64.1417, -21.9266], [48.8584, 2.2945], [40.758, -73.9855],
  [-33.8568, 151.2153], [1.2834, 103.8607], [59.3293, 18.0686], [25.1972, 55.2744], [60.1699, 24.9384],
  [37.8199, -122.4783], [55.6761, 12.5683], [-33.9249, 18.4241], [43.6532, -79.3832], [50.0755, 14.4378],
];
// Pontos já usados como isca (inclui os da primeira versão do script). Foto com GPS a ~400 m de um
// deles é tratada como isca, não como vazamento. Pode errar uma foto real tirada no próprio marco: aceitável.
const PONTOS_ISCA = [...LUGARES, [0, -30], [0, 0], [55.7539, 37.6208], [-23.5874, -46.6576]];
export const ehIsca = (gps) => !!gps && PONTOS_ISCA.some(([a, b]) => Math.abs(gps[0] - a) < 0.004 && Math.abs(gps[1] - b) < 0.004);

const CAMERAS = [['Canon', 'Canon EOS 5D Mark II'], ['NIKON CORPORATION', 'NIKON D750'], ['FUJIFILM', 'X100V'], ['SONY', 'ILCE-7M3'],
  ['Google', 'Pixel 8'], ['samsung', 'SM-S918B'], ['GoPro', 'HERO11 Black'], ['Leica Camera AG', 'LEICA M10'], ['Panasonic', 'DC-GH5'],
  ['OnePlus', 'CPH2449'], ['Apple', 'iPhone 6s'], ['OM Digital Solutions', 'TG-6']];
const r = (a, b) => a + Math.random() * (b - a), ri = (a, b) => Math.floor(r(a, b + 1)), p2 = (n) => String(n).padStart(2, '0');
export function sortearIsca() {
  const [la, lo] = LUGARES[ri(0, LUGARES.length - 1)], [make, model] = CAMERAS[ri(0, CAMERAS.length - 1)];
  return {
    gps: [+(la + r(-0.003, 0.003)).toFixed(6), +(lo + r(-0.003, 0.003)).toFixed(6)], make, model,
    data: `${ri(2009, 2025)}:${p2(ri(1, 12))}:${p2(ri(1, 28))} ${p2(ri(0, 23))}:${p2(ri(0, 59))}:${p2(ri(0, 59))}`,
  };
}

function juntar(partes) {
  const n = partes.reduce((s, p) => s + p.length, 0), out = new Uint8Array(n);
  let o = 0; for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}
