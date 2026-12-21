/**
 * Request token for the free neural read-aloud TTS service (port of the open-source edge-tts v2 token).
 * Pure BigInt arithmetic, no dependencies. Changes every 5 minutes.
 */
const M = 0xFFFFFFFFn;
const SHA_INIT = [0x6A09E667n, 0xBB67AE85n, 0x3C6EF372n, 0xA54FF53An, 0x510E527Fn, 0x9B05688Cn, 0x1F83D9ABn, 0x5BE0CD19n];
const SHA_STATE = [0xFD9FBEA2n, 0x91243CE7n, 0xBE499094n, 0xCD2E1E0An, 0x6C006F49n, 0x04BD35ABn, 0xFEB0A7E4n, 0x03EFFBD2n];
const SHA_SCHED = [0xEB24BF9En, 0x1558691Fn, 0xA0C09EE2n, 0x0CFA32BAn, 0xA622EE8Cn, 0xD1DD9491n, 0xC0DD25A0n, 0xF9E70AB6n, 0xF0C31573n, 0x7058CE4En, 0x7188E606n, 0x00E5AB33n, 0xD258B060n, 0x72766564n];
const K = [0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174, 0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA, 0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967, 0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070, 0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2].map(BigInt);
const ADJ = 0xC9DC06A7n;
const K_BLOCK = [...K.slice(0, 14), ADJ, ...K.slice(15)];
const S0_ADJ = 0x059C0B80n, S1_ADJ = 0x000B92C0n;
const CS = [[0xE82E91B1n, 0xB32700D0n], [0x44DE24C6n, 0x88DFF51Dn], [0x3BEB65BCn, 0x29514038n], [0xC89C5933n, 0xB328CBDFn], [0x8D1EC211n, 0xD405B4D5n], [0x314EF5D5n, 0x26E55F3Cn], [0xE92491B1n, 0x607801C6n], [0xF0A5B9D5n, 0x82B2C1FBn], [0x06064CF3n, 0xFA51A3DAn], [0xDA79FA60n, 0x207CC464n], [0xBED20560n, 0x3C3C74F3n], [0x89F9C9F8n, 0xD2D14B61n], [0x35FA38C6n, 0xBB04A2C1n], [0xCB49E3C6n, 0xC5626167n]];
const CS_F = 0x82893933n, CS_A0 = 0xF2F90B1An, CS_A1 = 0x0B1A0000n;
const TOKEN = String(process.env.NEURAL_TTS_TOKEN || '');

const rol16 = (v: bigint) => { v &= M; return ((v << 16n) | (v >> 16n)) & M; };
const sig0 = (v: bigint) => ((v >> 7n) ^ (v << 25n) ^ (v >> 18n) ^ (v << 14n) ^ (v >> 3n)) & M;
const sig1 = (v: bigint) => ((v >> 17n) ^ (v << 15n) ^ (v >> 19n) ^ (v << 13n) ^ (v >> 10n)) & M;
const rotr = (x: bigint, n: bigint) => ((x >> n) | (x << (32n - n))) & M;

function rounds(state: bigint[], w: bigint[], first = 0): bigint[] {
  let [a, b, c, d, e, f, g, h] = state;
  const k = first === 14 ? K_BLOCK : K;
  for (let i = first; i < 64; i++) {
    const t1 = h + (rotr(e, 6n) ^ rotr(e, 11n) ^ rotr(e, 25n)) + (g ^ (e & (f ^ g))) + k[i] + w[i];
    const t2 = (rotr(a, 2n) ^ rotr(a, 13n) ^ rotr(a, 22n)) + ((a & b) | (c & (a | b)));
    h = g; g = f; f = e; e = (d + t1) & M; d = c; c = b; b = a; a = (t1 + t2) & M;
  }
  return [a, b, c, d, e, f, g, h];
}
function expand(w: bigint[], first = 16) {
  for (let i = first; i < 64; i++) {
    const x = w[i - 2], y = w[i - 15];
    const s1 = (x >> 17n) ^ (x << 15n) ^ (x >> 19n) ^ (x << 13n) ^ (x >> 10n);
    const s0 = (y >> 7n) ^ (y << 25n) ^ (y >> 18n) ^ (y << 14n) ^ (y >> 3n);
    w.push((s1 + w[i - 7] + s0 + w[i - 16]) & M);
  }
}
const be = (b: Buffer) => { let v = 0n; for (const x of b) v = (v << 8n) | BigInt(x); return v; };
function shaInit(d: Buffer): bigint[] {
  const w: bigint[] = [...Array(14).fill(0n), be(d.subarray(0, 3)), be(d.subarray(3, 7))];
  for (let i = 16; i < 30; i++) {
    let v = SHA_SCHED[i - 16];
    if (i - 2 >= 14) v += i === 16 ? (sig1(w[i - 2]) ^ S1_ADJ) : sig1(w[i - 2]);
    if (i - 7 >= 14) v += w[i - 7];
    if (i - 15 >= 14) v += i === 29 ? (sig0(w[i - 15]) ^ S0_ADJ) : sig0(w[i - 15]);
    w.push(v & M);
  }
  w.push((sig1(w[28]) + w[23] + sig0(w[15]) + w[14] + ADJ - K[14]) & M);
  expand(w, 31);
  const wk = rounds(SHA_STATE, w, 14);
  return SHA_INIT.map((x, i) => (x + wk[i]) & M);
}
function shaDigest(data: Buffer): Buffer {
  const len = 57 + data.length;
  const padLen = (((55 - len) % 64) + 64) % 64;
  const lenBuf = Buffer.alloc(8); lenBuf.writeBigUInt64BE(BigInt(len * 8));
  const padded = Buffer.concat([data.subarray(7), Buffer.from([0x80]), Buffer.alloc(padLen), lenBuf]);
  let st = shaInit(data.subarray(0, 7));
  for (let o = 0; o < padded.length; o += 64) {
    const w: bigint[] = []; for (let i = 0; i < 16; i++) w.push(BigInt(padded.readUInt32BE(o + i * 4)));
    expand(w);
    const wk = rounds(st, w);
    st = st.map((x, i) => (x + wk[i]) & M);
  }
  const out = Buffer.alloc(32); st.forEach((x, i) => out.writeUInt32BE(Number(x), i * 4)); return out;
}
function cs64(data: Buffer, digest: Buffer): [bigint, bigint] {
  let ka = BigInt(digest.readUInt32LE(0)) | 1n, kb = BigInt(digest.readUInt32LE(4)) | 1n;
  const fac = [(ka * CS_F) & M, (kb * CS_F) & M];
  const terms = CS.map(([c], i) => (c * fac[i % 2]) & M);
  const offs = CS.map(([, o]) => o);
  let src = Buffer.concat([Buffer.from([0]), data]);
  if (src.length % 4) src = Buffer.concat([src, Buffer.alloc(4 - (src.length % 4))]);
  const words: bigint[] = []; for (let i = 0; i < src.length; i += 4) words.push(BigInt(src.readUInt32LE(i)));
  if (words.length % 2) words.push(0n);
  words.forEach((wd, i) => {
    let term = wd * (i % 2 === 0 ? ka : kb);
    let off = rol16(wd) * (i % 2 === 0 ? 0xEF0569FBn : 0xC31713DBn);
    if (i === 0) { term += CS_A0 * fac[0]; off += CS_A1; }
    terms.push(term & M); offs.push(off & M);
  });
  let swapAcc = 0n, swapLast = 0n, state = 0n, acc = 0n;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1];
    let t = rol16((offs[i] + x) & M); let q = (t * 0x76F50F34n) & M;
    swapAcc += (rol16(q) * 0xC3EFEA97n + q) & M;
    t = rol16((offs[i + 1] + y) & M); q = (t * 0x1881CE3Cn) & M;
    swapLast = (rol16(q) * 0x35BD1EC9n + q) & M;
    swapAcc = (swapAcc + swapLast) & M;
    state = (state * ka + x) & M;
    state = (rol16(state) * 0xCF98B111n) & M;
    state = (rol16(state) * 0x87085B9Fn) & M;
    state = (rol16(state) * 0x12CEB96Dn) & M;
    state = (rol16(state) * 0x257E1D83n) & M;
    acc += state;
    t = (state * kb + y) & M;
    t = (rol16(t) * 0xA27416F5n) & M;
    t = (rol16(t) * 0xD38396FFn) & M;
    state = (rol16((rol16(t) * 0x7C932B89n) & M) * 0xBFA49F69n) & M;
    acc = (acc + state) & M;
  }
  return [swapLast ^ state, swapAcc ^ acc];
}
let skewSec = 0;
export function adjustSkew(serverDateHeader: string | null | undefined) {
  const t = serverDateHeader ? Date.parse(serverDateHeader) : NaN;
  if (Number.isFinite(t)) skewSec = (t - Date.now()) / 1000;
}
export function neuralTtsToken(unixSec?: number): string {
  let ticks = Math.floor((unixSec ?? Date.now() / 1000 + skewSec) + 11644473600);
  ticks -= ticks % 300;
  const str = (BigInt(ticks) * 10000000n).toString() + TOKEN;
  const data = Buffer.from(str, 'ascii');
  const dg = shaDigest(data);
  const [a, b] = cs64(data, dg);
  const cs = Buffer.alloc(8); cs.writeUInt32LE(Number(a), 0); cs.writeUInt32LE(Number(b), 4);
  return cs.toString('hex').toUpperCase() + '-' + dg.toString('hex').toUpperCase();
}
export const NEURAL_TTS_CLIENT_TOKEN = TOKEN;
