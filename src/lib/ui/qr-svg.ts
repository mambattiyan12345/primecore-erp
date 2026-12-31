/**
 * Zero-dependency, standards-compliant ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M).
 * Supports Versions 1–12 (up to 287 UTF-8 bytes) with full GF(256) Reed-Solomon ECC,
 * BCH(15,5) format bits, BCH(18,6) version bits (V7+), and ISO 4-rule mask optimization.
 * Produces camera-scannable SVG matrices for UPI deep links (`upi://pay?...`) offline.
 */

interface QrVersionSpec {
  version: number;
  dataCodewords: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1DataCw: number;
  g2Blocks: number;
  g2DataCw: number;
  alignment: number[];
}

// ISO/IEC 18004 Table 9 (Error Correction Level M, EC bits = 0b00)
const QR_SPECS_M: QrVersionSpec[] = [
  { version: 1, dataCodewords: 16, ecPerBlock: 10, g1Blocks: 1, g1DataCw: 16, g2Blocks: 0, g2DataCw: 0, alignment: [] },
  { version: 2, dataCodewords: 28, ecPerBlock: 16, g1Blocks: 1, g1DataCw: 28, g2Blocks: 0, g2DataCw: 0, alignment: [6, 18] },
  { version: 3, dataCodewords: 44, ecPerBlock: 26, g1Blocks: 1, g1DataCw: 44, g2Blocks: 0, g2DataCw: 0, alignment: [6, 22] },
  { version: 4, dataCodewords: 64, ecPerBlock: 18, g1Blocks: 2, g1DataCw: 32, g2Blocks: 0, g2DataCw: 0, alignment: [6, 26] },
  { version: 5, dataCodewords: 86, ecPerBlock: 24, g1Blocks: 2, g1DataCw: 43, g2Blocks: 0, g2DataCw: 0, alignment: [6, 30] },
  { version: 6, dataCodewords: 108, ecPerBlock: 16, g1Blocks: 4, g1DataCw: 27, g2Blocks: 0, g2DataCw: 0, alignment: [6, 34] },
  { version: 7, dataCodewords: 124, ecPerBlock: 18, g1Blocks: 4, g1DataCw: 31, g2Blocks: 0, g2DataCw: 0, alignment: [6, 22, 38] },
  { version: 8, dataCodewords: 154, ecPerBlock: 22, g1Blocks: 2, g1DataCw: 38, g2Blocks: 2, g2DataCw: 39, alignment: [6, 24, 42] },
  { version: 9, dataCodewords: 182, ecPerBlock: 22, g1Blocks: 3, g1DataCw: 36, g2Blocks: 2, g2DataCw: 37, alignment: [6, 26, 46] },
  { version: 10, dataCodewords: 216, ecPerBlock: 26, g1Blocks: 4, g1DataCw: 43, g2Blocks: 1, g2DataCw: 44, alignment: [6, 28, 50] },
  { version: 11, dataCodewords: 254, ecPerBlock: 30, g1Blocks: 1, g1DataCw: 50, g2Blocks: 4, g2DataCw: 51, alignment: [6, 30, 54] },
  { version: 12, dataCodewords: 290, ecPerBlock: 22, g1Blocks: 6, g1DataCw: 36, g2Blocks: 2, g2DataCw: 37, alignment: [6, 32, 58] },
];

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

export function computeReedSolomonEc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

export function computeFormatBits(maskPattern: number): number {
  // ECC Level M = 0b00
  const data = (0b00 << 3) | (maskPattern & 0x7);
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit--) {
    if ((rem >> bit) & 1) {
      rem ^= 0x537 << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

export function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let bit = 17; bit >= 12; bit--) {
    if ((rem >> bit) & 1) {
      rem ^= 0x1f25 << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function appendBits(out: number[], value: number, bitCount: number) {
  for (let i = bitCount - 1; i >= 0; i--) {
    out.push((value >>> i) & 1);
  }
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function evaluatePenalty(modules: boolean[][], size: number): number {
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in rows/cols
  for (let r = 0; r < size; r++) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (modules[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 solid blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns (10111010000 or 00001011101)
  const patA = [true, false, true, true, true, false, true, false, false, false, false];
  const patB = [false, false, false, false, true, false, true, true, true, false, true];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      let matchA = true;
      let matchB = true;
      for (let k = 0; k < 11; k++) {
        if (modules[r][c + k] !== patA[k]) matchA = false;
        if (modules[r][c + k] !== patB[k]) matchB = false;
      }
      if (matchA || matchB) penalty += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r <= size - 11; r++) {
      let matchA = true;
      let matchB = true;
      for (let k = 0; k < 11; k++) {
        if (modules[r + k][c] !== patA[k]) matchA = false;
        if (modules[r + k][c] !== patB[k]) matchB = false;
      }
      if (matchA || matchB) penalty += 40;
    }
  }

  // Rule 4: Dark module ratio deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const pct = (darkCount * 100) / (size * size);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

export interface QrMatrixResult {
  version: number;
  size: number;
  mask: number;
  modules: boolean[][];
}

export function encodeQrMatrix(text: string): QrMatrixResult {
  const utf8 = new TextEncoder().encode(text);

  // Pick smallest QR version (ECC Level M) that fits Byte mode header + payload
  let spec: QrVersionSpec | undefined;
  for (const candidate of QR_SPECS_M) {
    const countBits = candidate.version <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + utf8.length * 8;
    if (neededBits <= candidate.dataCodewords * 8) {
      spec = candidate;
      break;
    }
  }
  if (!spec) {
    // Gracefully truncate ultra-long URI payloads to max V12-M capacity (287 bytes)
    spec = QR_SPECS_M[QR_SPECS_M.length - 1];
  }
  const countBits = spec.version <= 9 ? 8 : 16;
  const maxBytes = Math.floor((spec.dataCodewords * 8 - 4 - countBits) / 8);
  const payload = utf8.length > maxBytes ? utf8.slice(0, maxBytes) : utf8;

  // Build data bit stream: Byte Mode (0100) + Length + Payload + Terminator + Pad bytes (0xEC, 0x11)
  const bits: number[] = [];
  appendBits(bits, 0b0100, 4);
  appendBits(bits, payload.length, countBits);
  for (let i = 0; i < payload.length; i++) {
    appendBits(bits, payload[i], 8);
  }
  const capacityBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      byte = (byte << 1) | bits[i * 8 + b];
    }
    dataCw[i] = byte;
  }
  const padCycle = [0xec, 0x11];
  let padIdx = 0;
  for (let i = bits.length / 8; i < spec.dataCodewords; i++) {
    dataCw[i] = padCycle[padIdx % 2];
    padIdx++;
  }

  // Split into RS blocks and interleave data + EC codewords
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < spec.g1Blocks; b++) {
    const blk = dataCw.slice(offset, offset + spec.g1DataCw);
    offset += spec.g1DataCw;
    dataBlocks.push(blk);
    ecBlocks.push(computeReedSolomonEc(blk, spec.ecPerBlock));
  }
  for (let b = 0; b < spec.g2Blocks; b++) {
    const blk = dataCw.slice(offset, offset + spec.g2DataCw);
    offset += spec.g2DataCw;
    dataBlocks.push(blk);
    ecBlocks.push(computeReedSolomonEc(blk, spec.ecPerBlock));
  }

  const maxDataLen = Math.max(spec.g1DataCw, spec.g2DataCw);
  const finalBytes: number[] = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalBytes.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      finalBytes.push(ec[i]);
    }
  }

  const finalBits: number[] = [];
  for (const byte of finalBytes) {
    appendBits(finalBits, byte, 8);
  }

  // Construct base matrix with function patterns
  const size = spec.version * 4 + 17;
  const baseModules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunc = (r: number, c: number, val: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    baseModules[r][c] = val;
    isFunction[r][c] = true;
  };

  // Finder patterns + 1-module white separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (isBorder || isCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    setFunc(6, i, dark);
    setFunc(i, 6, dark);
  }

  // Alignment patterns
  const centers = spec.alignment;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      const cr = centers[i];
      const cc = centers[j];
      // Skip corners overlapping finders
      if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Reserve format info strips + fixed dark module (4*v + 9, 8)
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    if (i < 7) setFunc(size - 1 - i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Version info blocks (Version 7+)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(b, a, bit);
      setFunc(a, b, bit);
    }
  }

  // Place interleaved data + EC bits in standard zig-zag order
  let bitIdx = 0;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let offsetCol = 0; offsetCol < 2; offsetCol++) {
        const c = rightCol - offsetCol;
        if (!isFunction[r][c]) {
          baseModules[r][c] = bitIdx < finalBits.length ? finalBits[bitIdx] === 1 : false;
          bitIdx++;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 mask patterns and select lowest ISO penalty
  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestModules: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row, r) =>
      row.map((val, c) => (isFunction[r][c] ? val : maskCondition(mask, r, c) ? !val : val))
    );

    // Write format info bits for this mask
    const fmt = computeFormatBits(mask);
    // Bit 14 (MSB) -> bit 0 (LSB)
    const fmtBit = (pos: number) => ((fmt >>> pos) & 1) === 1;

    // Top-left horizontal (cols 0..5, 7, 8)
    for (let c = 0; c <= 5; c++) candidate[8][c] = fmtBit(14 - c);
    candidate[8][7] = fmtBit(8);
    candidate[8][8] = fmtBit(7);
    candidate[7][8] = fmtBit(6);
    for (let r = 5; r >= 0; r--) candidate[r][8] = fmtBit(r);

    // Bottom-left vertical (bits 14..8) & Top-right horizontal (bits 7..0)
    for (let i = 0; i < 7; i++) candidate[size - 1 - i][8] = fmtBit(14 - i);
    for (let i = 0; i < 8; i++) candidate[8][size - 8 + i] = fmtBit(7 - i);

    const penalty = evaluatePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return {
    version: spec.version,
    size,
    mask: bestMask,
    modules: bestModules,
  };
}
