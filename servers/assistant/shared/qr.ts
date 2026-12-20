/**
 * 纯 TS 二维码编码（byte 模式、纠错级别 M）与画布规格计算。
 *
 * 不依赖 DOM / 第三方包：字节数据 → 纠错码 → 矩阵，供 NSH `Canvas` 按模块绘制。
 * 算法遵循 ISO/IEC 18004（QR Code Model 2），移植自 MIT 许可的 qrcode
 * （Copyright (c) 2009 Kazuhiko Arase / 2011 Ryan Day）。
 */

export interface QrMatrix {
  /** 矩阵边长（模块数，不含静区） */
  size: number
  /** 行优先的模块表，1 = 黑 */
  data: Uint8Array;
  version: number;
}

const CODEWORDS_COUNT = [
  0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901,
  991, 1085, 1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051, 2185, 2323, 2465, 2611, 2761,
  2876, 3034, 3196, 3362, 3532, 3706,
];

/** 纠错级别 M 的分块数（版本 1–40） */
const BLOCKS_M = [
  1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25,
  26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
];

/** 纠错级别 M 的纠错码字数（版本 1–40） */
const EC_CODEWORDS_M = [
  10, 16, 26, 36, 48, 64, 72, 88, 110, 130, 150, 176, 198, 216, 240, 280, 308, 338, 364, 416,
  442, 476, 504, 560, 588, 644, 700, 728, 784, 812, 868, 924, 980, 1036, 1064, 1120, 1204, 1260,
  1316, 1372,
];

const EXP_TABLE = new Uint8Array(512);
const LOG_TABLE = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP_TABLE[i] = x;
    LOG_TABLE[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP_TABLE[i] = EXP_TABLE[i - 255];
}

function gfMul(x: number, y: number): number {
  if (x === 0 || y === 0) return 0;
  return EXP_TABLE[LOG_TABLE[x] + LOG_TABLE[y]];
}

function polyMul(p1: Uint8Array, p2: Uint8Array): Uint8Array {
  const coeff = new Uint8Array(p1.length + p2.length - 1);
  for (let i = 0; i < p1.length; i += 1) {
    for (let j = 0; j < p2.length; j += 1) coeff[i + j] ^= gfMul(p1[i], p2[j]);
  }
  return coeff;
}

function polyMod(divident: Uint8Array, divisor: Uint8Array): Uint8Array {
  let result = new Uint8Array(divident);
  while (result.length - divisor.length >= 0) {
    const coeff = result[0];
    for (let i = 0; i < divisor.length; i += 1) result[i] ^= gfMul(divisor[i], coeff);
    let offset = 0;
    while (offset < result.length && result[offset] === 0) offset += 1;
    result = result.slice(offset);
  }
  return result;
}

function generateEcPolynomial(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) poly = polyMul(poly, new Uint8Array([1, EXP_TABLE[i]]));
  return poly;
}

function encodeEc(data: Uint8Array, degree: number): Uint8Array {
  const genPoly = generateEcPolynomial(degree);
  const padded = new Uint8Array(data.length + degree);
  padded.set(data);
  const remainder = polyMod(padded, genPoly);
  const start = degree - remainder.length;
  if (start > 0) {
    const buff = new Uint8Array(degree);
    buff.set(remainder, start);
    return buff;
  }
  return remainder;
}

class BitBuffer {
  buffer: number[] = [];
  length = 0;
  put(num: number, length: number): void {
    for (let i = 0; i < length; i += 1) {
      this.putBit(((num >>> (length - i - 1)) & 1) === 1);
    }
  }
  putBit(bit: boolean): void {
    const bufIndex = Math.floor(this.length / 8);
    if (this.buffer.length <= bufIndex) this.buffer.push(0);
    if (bit) this.buffer[bufIndex] |= 0x80 >>> this.length % 8;
    this.length += 1;
  }
}

function symbolTotalCodewords(version: number): number {
  return CODEWORDS_COUNT[version];
}

function symbolSize(version: number): number {
  return version * 4 + 17;
}

function getBchDigit(data: number): number {
  let digit = 0;
  let value = data;
  while (value !== 0) {
    digit += 1;
    value >>>= 1;
  }
  return digit;
}

function createData(version: number, bytes: Uint8Array): Uint8Array {
  const ecTotal = EC_CODEWORDS_M[version - 1];
  const total = symbolTotalCodewords(version);
  const dataBits = (total - ecTotal) * 8;
  const buffer = new BitBuffer();
  // Byte 模式：4 bit 模式指示 + 8/16 bit 字符计数 + 数据
  buffer.put(4, 4);
  buffer.put(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) buffer.put(byte, 8);
  if (buffer.length + 4 <= dataBits) buffer.put(0, 4);
  while (buffer.length % 8 !== 0) buffer.putBit(false);
  const remaining = (dataBits - buffer.length) / 8;
  for (let i = 0; i < remaining; i += 1) buffer.put(i % 2 ? 0x11 : 0xec, 8);

  const dataBytes = new Uint8Array(buffer.buffer);
  const blocks = BLOCKS_M[version - 1];
  const totalDataCodewords = total - ecTotal;
  const blocksInGroup2 = total % blocks;
  const blocksInGroup1 = blocks - blocksInGroup2;
  const totalInGroup1 = Math.floor(total / blocks);
  const dataInGroup1 = Math.floor(totalDataCodewords / blocks);
  const dataInGroup2 = dataInGroup1 + 1;
  const ecCount = totalInGroup1 - dataInGroup1;
  const dcData: Uint8Array[] = [];
  const ecData: Uint8Array[] = [];
  let offset = 0;
  let maxDataSize = 0;
  for (let b = 0; b < blocks; b += 1) {
    const dataSize = b < blocksInGroup1 ? dataInGroup1 : dataInGroup2;
    const block = dataBytes.slice(offset, offset + dataSize);
    dcData.push(block);
    ecData.push(encodeEc(block, ecCount));
    offset += dataSize;
    maxDataSize = Math.max(maxDataSize, dataSize);
  }
  const out = new Uint8Array(total);
  let index = 0;
  for (let i = 0; i < maxDataSize; i += 1) {
    for (let r = 0; r < blocks; r += 1) {
      if (i < dcData[r].length) out[index++] = dcData[r][i];
    }
  }
  for (let i = 0; i < ecCount; i += 1) {
    for (let r = 0; r < blocks; r += 1) out[index++] = ecData[r][i];
  }
  return out;
}

class BitMatrix {
  readonly size: number;
  readonly data: Uint8Array;
  readonly reservedBit: Uint8Array;
  constructor(size: number) {
    this.size = size;
    this.data = new Uint8Array(size * size);
    this.reservedBit = new Uint8Array(size * size);
  }
  set(row: number, col: number, value: boolean | number, reserved = false): void {
    const index = row * this.size + col;
    this.data[index] = value ? 1 : 0;
    if (reserved) this.reservedBit[index] = 1;
  }
  get(row: number, col: number): number {
    return this.data[row * this.size + col];
  }
  xor(row: number, col: number, value: boolean): void {
    this.data[row * this.size + col] ^= value ? 1 : 0;
  }
  isReserved(row: number, col: number): boolean {
    return this.reservedBit[row * this.size + col] === 1;
  }
}

function alignmentCoords(version: number): number[] {
  if (version === 1) return [];
  const posCount = Math.floor(version / 7) + 2;
  const size = symbolSize(version);
  const intervals = size === 145 ? 26 : Math.ceil((size - 13) / (2 * posCount - 2)) * 2;
  const positions: number[] = [size - 7];
  for (let i = 1; i < posCount - 1; i += 1) positions[i] = positions[i - 1] - intervals;
  positions.push(6);
  return positions.reverse();
}

function setupFinder(matrix: BitMatrix): void {
  const size = matrix.size;
  const positions = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ];
  for (const [row, col] of positions) {
    for (let r = -1; r <= 7; r += 1) {
      if (row + r <= -1 || size <= row + r) continue;
      for (let c = -1; c <= 7; c += 1) {
        if (col + c <= -1 || size <= col + c) continue;
        const dark =
          (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
          (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        matrix.set(row + r, col + c, dark, true);
      }
    }
  }
}

function setupTiming(matrix: BitMatrix): void {
  const size = matrix.size;
  for (let r = 8; r < size - 8; r += 1) {
    const value = r % 2 === 0;
    matrix.set(r, 6, value, true);
    matrix.set(6, r, value, true);
  }
}

function setupAlignment(matrix: BitMatrix, version: number): void {
  const pos = alignmentCoords(version);
  for (let i = 0; i < pos.length; i += 1) {
    for (let j = 0; j < pos.length; j += 1) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === pos.length - 1) ||
        (i === pos.length - 1 && j === 0)
      ) {
        continue;
      }
      const row = pos[i];
      const col = pos[j];
      for (let r = -2; r <= 2; r += 1) {
        for (let c = -2; c <= 2; c += 1) {
          const dark = r === -2 || r === 2 || c === -2 || c === 2 || (r === 0 && c === 0);
          matrix.set(row + r, col + c, dark, true);
        }
      }
    }
  }
}

const G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
const G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);
const G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);

function formatBits(mask: number): number {
  // 纠错级别 M 的 bit 为 0
  const data = mask;
  let d = data << 10;
  while (getBchDigit(d) - getBchDigit(G15) >= 0) {
    d ^= G15 << (getBchDigit(d) - getBchDigit(G15));
  }
  return ((data << 10) | d) ^ G15_MASK;
}

function versionBits(version: number): number {
  let d = version << 12;
  while (getBchDigit(d) - getBchDigit(G18) >= 0) {
    d ^= G18 << (getBchDigit(d) - getBchDigit(G18));
  }
  return (version << 12) | d;
}

function setupFormatInfo(matrix: BitMatrix, mask: number): void {
  const size = matrix.size;
  const bits = formatBits(mask);
  for (let i = 0; i < 15; i += 1) {
    const mod = ((bits >> i) & 1) === 1;
    if (i < 6) matrix.set(i, 8, mod, true);
    else if (i < 8) matrix.set(i + 1, 8, mod, true);
    else matrix.set(size - 15 + i, 8, mod, true);
    if (i < 8) matrix.set(8, size - i - 1, mod, true);
    else if (i < 9) matrix.set(8, 15 - i - 1 + 1, mod, true);
    else matrix.set(8, 15 - i - 1, mod, true);
  }
  matrix.set(size - 8, 8, 1, true);
}

function setupVersionInfo(matrix: BitMatrix, version: number): void {
  const size = matrix.size;
  const bits = versionBits(version);
  for (let i = 0; i < 18; i += 1) {
    const row = Math.floor(i / 3);
    const col = (i % 3) + size - 8 - 3;
    const mod = ((bits >> i) & 1) === 1;
    matrix.set(row, col, mod, true);
    matrix.set(col, row, mod, true);
  }
}

function setupData(matrix: BitMatrix, data: Uint8Array): void {
  const size = matrix.size;
  let inc = -1;
  let row = size - 1;
  let bitIndex = 7;
  let byteIndex = 0;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (;;) {
      for (let c = 0; c < 2; c += 1) {
        if (!matrix.isReserved(row, col - c)) {
          let dark = false;
          if (byteIndex < data.length) dark = ((data[byteIndex] >>> bitIndex) & 1) === 1;
          matrix.set(row, col - c, dark);
          bitIndex -= 1;
          if (bitIndex === -1) {
            byteIndex += 1;
            bitIndex = 7;
          }
        }
      }
      row += inc;
      if (row < 0 || size <= row) {
        row -= inc;
        inc = -inc;
        break;
      }
    }
  }
}

function maskAt(pattern: number, i: number, j: number): boolean {
  switch (pattern) {
    case 0:
      return (i + j) % 2 === 0;
    case 1:
      return i % 2 === 0;
    case 2:
      return j % 3 === 0;
    case 3:
      return (i + j) % 3 === 0;
    case 4:
      return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
    case 5:
      return ((i * j) % 2) + ((i * j) % 3) === 0;
    case 6:
      return (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
    case 7:
      return (((i * j) % 3) + ((i + j) % 2)) % 2 === 0;
    default:
      throw new Error(`bad mask: ${pattern}`);
  }
}

function applyMask(pattern: number, data: BitMatrix): void {
  const size = data.size;
  for (let col = 0; col < size; col += 1) {
    for (let row = 0; row < size; row += 1) {
      if (data.isReserved(row, col)) continue;
      data.xor(row, col, maskAt(pattern, row, col));
    }
  }
}

function penalty(data: BitMatrix): number {
  const size = data.size;
  let points = 0;
  // N1
  for (let row = 0; row < size; row += 1) {
    let sameCol = 0;
    let sameRow = 0;
    let lastCol: number | null = null;
    let lastRow: number | null = null;
    for (let col = 0; col < size; col += 1) {
      let module = data.get(row, col);
      if (module === lastCol) sameCol += 1;
      else {
        if (sameCol >= 5) points += 3 + (sameCol - 5);
        lastCol = module;
        sameCol = 1;
      }
      module = data.get(col, row);
      if (module === lastRow) sameRow += 1;
      else {
        if (sameRow >= 5) points += 3 + (sameRow - 5);
        lastRow = module;
        sameRow = 1;
      }
    }
    if (sameCol >= 5) points += 3 + (sameCol - 5);
    if (sameRow >= 5) points += 3 + (sameRow - 5);
  }
  // N2
  for (let row = 0; row < size - 1; row += 1) {
    for (let col = 0; col < size - 1; col += 1) {
      const sum =
        data.get(row, col) +
        data.get(row, col + 1) +
        data.get(row + 1, col) +
        data.get(row + 1, col + 1);
      if (sum === 4 || sum === 0) points += 3;
    }
  }
  // N3
  for (let row = 0; row < size; row += 1) {
    let bitsCol = 0;
    let bitsRow = 0;
    for (let col = 0; col < size; col += 1) {
      bitsCol = ((bitsCol << 1) & 0x7ff) | data.get(row, col);
      if (col >= 10 && (bitsCol === 0x5d0 || bitsCol === 0x05d)) points += 40;
      bitsRow = ((bitsRow << 1) & 0x7ff) | data.get(col, row);
      if (col >= 10 && (bitsRow === 0x5d0 || bitsRow === 0x05d)) points += 40;
    }
  }
  // N4
  let darkCount = 0;
  for (let i = 0; i < data.data.length; i += 1) darkCount += data.data[i];
  const k = Math.abs(Math.ceil((darkCount * 100) / data.data.length / 5) - 10);
  points += k * 10;
  return points;
}

function capacityFor(version: number): number {
  const total = symbolTotalCodewords(version);
  const ec = EC_CODEWORDS_M[version - 1];
  const dataBits = (total - ec) * 8;
  const reserved = 4 + (version < 10 ? 8 : 16);
  return Math.floor((dataBits - reserved) / 8);
}

/** 编码文本（UTF-8）为 QR 矩阵（纠错级别 M，自动选择最小版本）。 */
export function createQrMatrix(text: string): QrMatrix {
  if (!text) throw new Error("No input text");
  const bytes = new TextEncoder().encode(text);
  let version = 0;
  for (let candidate = 1; candidate <= 40; candidate += 1) {
    if (bytes.length <= capacityFor(candidate)) {
      version = candidate;
      break;
    }
  }
  if (!version) throw new Error("The amount of data is too big to be stored in a QR Code");
  const codewords = createData(version, bytes);
  const size = symbolSize(version);
  const modules = new BitMatrix(size);
  setupFinder(modules);
  setupTiming(modules);
  setupAlignment(modules, version);
  setupFormatInfo(modules, 0);
  if (version >= 7) setupVersionInfo(modules, version);
  setupData(modules, codewords);

  let bestPattern = 0;
  let lowerPenalty = Infinity;
  for (let pattern = 0; pattern < 8; pattern += 1) {
    setupFormatInfo(modules, pattern);
    applyMask(pattern, modules);
    const score = penalty(modules);
    applyMask(pattern, modules);
    if (score < lowerPenalty) {
      lowerPenalty = score;
      bestPattern = pattern;
    }
  }
  applyMask(bestPattern, modules);
  setupFormatInfo(modules, bestPattern);
  return { size, data: modules.data, version };
}

/** 每模块最小边长（CSS px）：低于 4px 时手机相机无法稳定识别 */
export const QR_MIN_CELL_CSS = 4;
/** 画布边长上限（CSS px） */
export const QR_MAX_CSS = 420;
/** 画布内静区（模块数） */
export const QR_QUIET_ZONE_MODULES = 2;

export interface QrCanvasPlan {
  size: number;
  cssSize: number;
  cell: number;
  totalModules: number;
}

/** 矩阵边长 → 画布规格（设备像素 / CSS 边长 / 每模块设备像素）。 */
export function planQrCanvas(moduleCount: number, dpr: number): QrCanvasPlan {
  const modules = Number.isFinite(moduleCount) ? Math.max(21, Math.trunc(moduleCount)) : 21;
  const totalModules = modules + QR_QUIET_ZONE_MODULES * 2;
  const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const maxCellCss = Math.floor(QR_MAX_CSS / totalModules);
  const cellCss = Math.max(1, Math.min(QR_MIN_CELL_CSS, maxCellCss));
  const cell = Math.max(1, Math.round(cellCss * scale));
  const size = cell * totalModules;
  return { size, cssSize: size / scale, cell, totalModules };
}
