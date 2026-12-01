// Rubik's Cube solver — an original implementation of Kociemba's two-phase
// algorithm (Herbert Kociemba's method; coordinates, move tables and pruning
// tables derived here from first principles). Three search axes (U/D, F/B,
// R/L) are tried per cube and the shortest solution wins; every search runs
// on a fixed node budget, never the clock, so two runs are byte-identical.
//
// Input:  /input/<id>/cube.txt  (or $MAKEFUN_INPUT_DIR) — a 54-facelet string
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR) — moves in the
// half-turn metric, e.g. "U R2 F' D". Node 22, standard library only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---------------------------------------------------------------- cube model
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF DL
// DB FR FL BL BR (0..11). A face turn is the cubie permutation it performs:
// at position i sits the cubie that was at move.cp[i], twisted by move.co[i].
const MOVES = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet indices (Kociemba's 54-letter string, faces U R F D L B, 9 each).
const FC = (f: string, n: number): number => 9 * FACES.indexOf(f) + n - 1;
const CORNER_AT = [
  [FC('U', 9), FC('R', 1), FC('F', 3)], [FC('U', 7), FC('F', 1), FC('L', 3)],
  [FC('U', 1), FC('L', 1), FC('B', 3)], [FC('U', 3), FC('B', 1), FC('R', 3)],
  [FC('D', 3), FC('F', 9), FC('R', 7)], [FC('D', 1), FC('L', 9), FC('F', 7)],
  [FC('D', 7), FC('B', 9), FC('L', 7)], [FC('D', 9), FC('R', 9), FC('B', 7)],
];
const EDGE_AT = [
  [FC('U', 6), FC('R', 2)], [FC('U', 8), FC('F', 2)], [FC('U', 4), FC('L', 2)], [FC('U', 2), FC('B', 2)],
  [FC('D', 6), FC('R', 8)], [FC('D', 2), FC('F', 8)], [FC('D', 4), FC('L', 8)], [FC('D', 8), FC('B', 8)],
  [FC('F', 6), FC('R', 4)], [FC('F', 4), FC('L', 6)], [FC('B', 6), FC('L', 4)], [FC('B', 4), FC('R', 6)],
];
const CORNER_COLOURS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOURS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubies { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

function solved(): Cubies {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

/** Apply face turn `face` once to the cubies (in place). */
function turnFace(c: Cubies, face: number): void {
  const m = MOVES[face];
  const cp = new Array(8);
  const co = new Array(8);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[m.cp[i]]; co[i] = (c.co[m.cp[i]] + m.co[i]) % 3; }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[m.ep[i]]; eo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

/** Apply move number m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter). */
function applyMove(c: Cubies, m: number): void {
  const face = (m / 3) | 0;
  for (let k = 0; k <= m % 3; k++) turnFace(c, face);
}

/** The cube a facelet string names, or null when it names none. */
function fromFacelets(s: string): Cubies | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solved();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_AT[i][ori]] !== 'U' && s[CORNER_AT[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_AT[i][(ori + 1) % 3]];
    const b = s[CORNER_AT[i][(ori + 2) % 3]];
    const j = CORNER_COLOURS.findIndex((cc) => cc[0] === s[CORNER_AT[i][ori]] && cc[1] === a && cc[2] === b);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_AT[i][0]];
    const b = s[EDGE_AT[i][1]];
    let j = EDGE_COLOURS.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOURS.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  // Parity: a reachable cube has corner parity == edge parity, corner twist
  // summing to 0 mod 3, and edge flips summing to 0 mod 2. A single swapped
  // edge, a single twisted corner or a single flipped edge fails one of
  // these while still passing the round-trip check below, so check them here.
  if (permParity(c.cp) !== permParity(c.ep)) return null;
  if (c.co.reduce((a, b) => a + b, 0) % 3 !== 0) return null;
  if (c.eo.reduce((a, b) => a + b, 0) % 2 !== 0) return null;
  if (toFacelets(c) !== s) return null;
  return c;
}

/** The facelet string of a cube. */
function toFacelets(c: Cubies): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_AT[i][(n + c.co[i]) % 3]] = CORNER_COLOURS[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_AT[i][(n + c.eo[i]) % 2]] = EDGE_COLOURS[c.ep[i]][n];
  return out.join('');
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- rotations
// Whole-cube rotations as (position permutation + colour relabelling), so the
// rotated cube is again a valid state with standard centres. X turns the top
// toward the front (U->F axis), Z turns the right face up (R->U axis).
function rotPos(map: ((r: number, c: number) => [number, number, number])[]): number[] {
  const perm = new Array<number>(54);
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const [tf, rf, cf] = map[f](r, c);
    perm[tf * 9 + rf * 3 + cf] = f * 9 + r * 3 + c;
  }
  return perm;
}
const ROT_X_POS = rotPos([
  (r, c) => [2, r, c], (r, c) => [1, 2 - c, r], (r, c) => [3, r, c],
  (r, c) => [5, 2 - r, 2 - c], (r, c) => [4, c, 2 - r], (r, c) => [0, 2 - r, 2 - c],
]);
const ROT_Z_POS = rotPos([
  (r, c) => [4, 2 - c, r], (r, c) => [0, 2 - c, r], (r, c) => [2, 2 - c, r],
  (r, c) => [1, 2 - c, r], (r, c) => [3, 2 - c, r], (r, c) => [5, c, 2 - r],
]);
const ROT_X_LETTER: Record<string, string> = { U: 'F', R: 'R', F: 'D', D: 'B', L: 'L', B: 'U' };
const ROT_Z_LETTER: Record<string, string> = { U: 'L', R: 'U', F: 'F', D: 'R', L: 'D', B: 'B' };

function rotateFacelets(s: string, pos: number[], letter: Record<string, string>): string {
  let out = '';
  for (let i = 0; i < 54; i++) out += letter[s[pos[i]]];
  return out;
}

/** Map a move of the rotated cube back to the original cube's frame. */
function unrotateMove(m: number, letter: Record<string, string>): number {
  const inv: Record<string, string> = {};
  for (const k of Object.keys(letter)) inv[letter[k]] = k;
  return FACES.indexOf(inv[FACES[(m / 3) | 0]]) * 3 + (m % 3);
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];
const cnk = (n: number, k: number): number => {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};

/** Corner twist 0..2186 (first seven corners, base 3). */
const twistOf = (co: number[]): number => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
};
/** Edge flip 0..2047 (first eleven edges, base 2). */
const flipOf = (eo: number[]): number => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
};

function setTwist(c: Cubies, v: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; parity += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function setFlip(c: Cubies, v: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; parity += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = (2 - (parity % 2)) % 2;
}

/**
 * Index of the pieces lo..hi inside a permutation: a combination part (which
 * slots hold them) times (count)! plus a factorial part (their order). With
 * fromEnd the slots are read from the far end (used for the FR..BR edges).
 */
function permIndex(p: number[], lo: number, hi: number, fromEnd: boolean): number {
  const n = p.length;
  const m = hi - lo;
  const our: number[] = [];
  let a = 0;
  let x = 0;
  if (fromEnd) {
    for (let j = n - 1; j >= 0; j--) {
      if (p[j] >= lo && p[j] <= hi) { a += cnk(n - 1 - j, x + 1); our[m - x] = p[j]; x++; }
    }
  } else {
    for (let j = 0; j < n; j++) {
      if (p[j] >= lo && p[j] <= hi) { a += cnk(j, x + 1); our[x] = p[j]; x++; }
    }
  }
  let b = 0;
  for (let j = m; j >= 0; j--) {
    let k = 0;
    while (our[j] !== lo + j) {
      const t = our[0];
      for (let i = 0; i < j; i++) our[i] = our[i + 1];
      our[j] = t;
      k++;
    }
    b = (j + 1) * b + k;
  }
  return a * FACT[m + 1] + b;
}

/** Inverse of permIndex: write the permutation of pieces lo..hi for `index`. */
function permSet(p: number[], lo: number, hi: number, fromEnd: boolean, index: number): void {
  const n = p.length;
  const m = hi - lo;
  let b = index % FACT[m + 1];
  let a = (index / FACT[m + 1]) | 0;
  const our: number[] = [];
  for (let i = 0; i <= m; i++) our[i] = lo + i;
  for (let j = 1; j <= m; j++) {
    let k = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (k-- > 0) {
      const t = our[j];
      for (let i = j; i > 0; i--) our[i] = our[i - 1];
      our[0] = t;
    }
  }
  for (let i = 0; i < n; i++) p[i] = -1;
  let x = m;
  if (fromEnd) {
    for (let j = 0; j < n; j++) {
      const c = cnk(n - 1 - j, x + 1);
      if (a >= c) { p[j] = our[m - x]; a -= c; x--; }
    }
  } else {
    for (let j = n - 1; j >= 0; j--) {
      const c = cnk(j, x + 1);
      if (a >= c) { p[j] = our[x]; a -= c; x--; }
    }
  }
}

/** Inversion parity of a permutation of any length (0 even, 1 odd). */
const permParity = (p: number[]): number => {
  let s = 0;
  for (let i = p.length - 1; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (p[j] > p[i]) s++;
  return s % 2;
};

// Coordinate sizes.
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRBR = 11880;
const N_SLICE = 495;
const N_SLICE24 = 24;
const N_URFDLF = 20160;
const N_URDF = 20160;
const N_URUL = 1320;
const N_UBDF = 1320;

// Phase 2's moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN2 = new Uint8Array(18);
for (const m of MOVES2) IN2[m] = 1;
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// ---------------------------------------------------------------- tables
interface Tables {
  twist: Int32Array; flip: Int32Array; frbr: Int32Array;
  urfdlf: Int32Array; urdf: Int32Array; urul: Int32Array; ubdf: Int32Array;
  merge: Int32Array;
  sliceFlip: Uint8Array; sliceTwist: Uint8Array; flipTwist: Uint8Array;
  sliceUrfdlfParity: Uint8Array; sliceUrdfParity: Uint8Array;
}

function buildMoveTable(kind: string, size: number, tab: Tables): Int32Array {
  const out = new Int32Array(size * 18);
  const c = solved();
  for (let i = 0; i < size; i++) {
    if (kind === 'twist') setTwist(c, i);
    else if (kind === 'flip') setFlip(c, i);
    else if (kind === 'frbr') permSet(c.ep, 8, 11, true, i);
    else if (kind === 'urfdlf') permSet(c.cp, 0, 5, false, i);
    else if (kind === 'urdf') permSet(c.ep, 0, 5, false, i);
    else if (kind === 'urul') permSet(c.ep, 0, 2, false, i);
    else if (kind === 'ubdf') permSet(c.ep, 3, 5, false, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        turnFace(c, f);
        const m = f * 3 + k;
        out[i * 18 + m] = kind === 'twist' ? twistOf(c.co)
          : kind === 'flip' ? flipOf(c.eo)
          : kind === 'frbr' ? permIndex(c.ep, 8, 11, true)
          : kind === 'urfdlf' ? permIndex(c.cp, 0, 5, false)
          : kind === 'urdf' ? permIndex(c.ep, 0, 5, false)
          : kind === 'urul' ? permIndex(c.ep, 0, 2, false)
          : permIndex(c.ep, 3, 5, false);
      }
      turnFace(c, f);
    }
  }
  return out;
}

/** Breadth-first distances from 0 over `size` states, following `moves`. */
function pruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const tab = new Uint8Array(size).fill(255);
  tab[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (tab[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (tab[j] === 255) { tab[j] = depth + 1; done++; }
      }
    }
  }
  return tab;
}

function buildTables(): Tables {
  const tab = {} as Tables;
  tab.twist = buildMoveTable('twist', N_TWIST, tab);
  tab.flip = buildMoveTable('flip', N_FLIP, tab);
  tab.frbr = buildMoveTable('frbr', N_FRBR, tab);
  tab.urfdlf = buildMoveTable('urfdlf', N_URFDLF, tab);
  tab.urdf = buildMoveTable('urdf', N_URDF, tab);
  tab.urul = buildMoveTable('urul', N_URUL, tab);
  tab.ubdf = buildMoveTable('ubdf', N_UBDF, tab);
  // Merge the two 3-edge halves (UR..UL and UB..DF) into UR..DF.
  tab.merge = new Int32Array(336 * 336);
  const a = solved();
  const b = solved();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      permSet(a.ep, 0, 2, false, x);
      permSet(b.ep, 3, 5, false, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      tab.merge[x * 336 + y] = bad ? -1 : permIndex(b.ep, 0, 5, false);
    }
  }
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  tab.sliceFlip = pruningTable(N_SLICE * N_FLIP, all18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return tab.flip[flip * 18 + m] * N_SLICE + ((tab.frbr[slice * N_SLICE24 * 18 + m] / N_SLICE24) | 0);
  });
  tab.sliceTwist = pruningTable(N_SLICE * N_TWIST, all18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return tab.twist[twist * 18 + m] * N_SLICE + ((tab.frbr[slice * N_SLICE24 * 18 + m] / N_SLICE24) | 0);
  });
  // Exact distance in the (flip, twist) projection — a third phase-1 bound.
  {
    const N = N_FLIP * N_TWIST;
    const ft = new Uint8Array(N).fill(255);
    ft[0] = 0;
    let frontier = [0];
    for (let depth = 0; frontier.length > 0; depth++) {
      const next: number[] = [];
      for (let q = 0; q < frontier.length; q++) {
        const p = frontier[q];
        const fl = (p / N_TWIST) | 0;
        const tw = p % N_TWIST;
        for (let m = 0; m < 18; m++) {
          const r = tab.flip[fl * 18 + m] * N_TWIST + tab.twist[tw * 18 + m];
          if (ft[r] === 255) { ft[r] = depth + 1; next.push(r); }
        }
      }
      frontier = next;
    }
    tab.flipTwist = ft;
  }
  tab.sliceUrfdlfParity = pruningTable(N_SLICE24 * N_URFDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE24;
    const c = (i / 2 / N_SLICE24) | 0;
    return (tab.urfdlf[c * 18 + m] * N_SLICE24 + tab.frbr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  tab.sliceUrdfParity = pruningTable(N_SLICE24 * N_URDF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE24;
    const c = (i / 2 / N_SLICE24) | 0;
    return (tab.urdf[c * 18 + m] * N_SLICE24 + tab.frbr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  return tab;
}

// ---------------------------------------------------------------- the search
const NODES_PER_AXIS = 3000000;
const MAX_LEN = 22;

// Faces allowed after `last` (6 = any): never the same face twice running,
// and opposite faces only in the order U D, R L, F B. Precomputed once:
// NEXT1[last] = all 18 moves in face order; NEXT2[last] = phase-2 moves.
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let f = 0; f < 6; f++) if (last === 6 || (f !== last && f !== last - 3)) for (let p = 0; p < 3; p++) out.push(f * 3 + p);
  return Int8Array.from(out);
});
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

/** Solve one cube (in the U/D axis) within a fixed node budget. */
function solveAxis(tab: Tables, cube: Cubies): number[] | null {
  const flip0 = flipOf(cube.eo);
  const twist0 = twistOf(cube.co);
  const frbr0 = permIndex(cube.ep, 8, 11, true);
  const slice0 = (frbr0 / N_SLICE24) | 0;
  const parity0 = permParity(cube.cp);
  const urfdlf0 = permIndex(cube.cp, 0, 5, false);
  const urul0 = permIndex(cube.ep, 0, 2, false);
  const ubdf0 = permIndex(cube.ep, 3, 5, false);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = MAX_LEN + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(tab.sliceFlip[N_SLICE * flip + slice], tab.sliceTwist[N_SLICE * twist + slice], tab.flipTwist[flip * N_TWIST + twist]);
  const dist2 = (urdf: number, urfdlf: number, frbr: number, parity: number): number =>
    Math.max(tab.sliceUrdfParity[(N_SLICE24 * urdf + frbr) * 2 + parity], tab.sliceUrfdlfParity[(N_SLICE24 * urfdlf + frbr) * 2 + parity]);

  function phase2(depth: number, togo: number, urdf: number, urfdlf: number, frbr: number, parity: number, last: number): boolean {
    if (++spent > NODES_PER_AXIS) { stop = true; return false; }
    if (togo === 0) return dist2(urdf, urfdlf, frbr, parity) === 0;
    if (dist2(urdf, urfdlf, frbr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, tab.urdf[urdf * 18 + m], tab.urfdlf[urfdlf * 18 + m], tab.frbr[frbr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urfdlf = urfdlf0;
    let frbr = frbr0;
    let parity = parity0;
    let urul = urul0;
    let ubdf = ubdf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urfdlf = tab.urfdlf[urfdlf * 18 + m];
      frbr = tab.frbr[frbr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urul = tab.urul[urul * 18 + m];
      ubdf = tab.ubdf[ubdf * 18 + m];
    }
    const urdf = tab.merge[urul * 336 + ubdf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urdf, urfdlf, frbr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urdf, urfdlf, frbr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > NODES_PER_AXIS) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, tab.flip[flip * 18 + m], tab.twist[twist * 18 + m], (tab.frbr[slice * N_SLICE24 * 18 + m] / N_SLICE24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ---------------------------------------------------------------- main
const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const tab = buildTables();
const axes: { pos: number[] | null; letter: Record<string, string> | null }[] = [
  { pos: null, letter: null },
  { pos: ROT_X_POS, letter: ROT_X_LETTER },
  { pos: ROT_Z_POS, letter: ROT_Z_LETTER },
];

for (const id of readdirSync(INPUT).sort()) {
  // One bad instance must never take the other nine down: any failure
  // (unreadable cube.txt, a foreign file, an impossible cube) writes an
  // empty solution for that instance only and the run continues, exit 0.
  let out = '\n';
  try {
    const facelets = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
    let bestMoves: number[] | null = null;
    for (const ax of axes) {
      const turned = ax.pos ? rotateFacelets(facelets, ax.pos, ax.letter as Record<string, string>) : facelets;
      const cube = fromFacelets(turned);
      if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
      const moves = solveAxis(tab, cube);
      if (moves !== null && (bestMoves === null || moves.length < bestMoves.length)) {
        bestMoves = ax.letter ? moves.map((m) => unrotateMove(m, ax.letter as Record<string, string>)) : moves;
      }
    }
    out = (bestMoves ?? []).map(moveName).join(' ') + '\n';
  } catch {
    out = '\n';
  }
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), out);
}
