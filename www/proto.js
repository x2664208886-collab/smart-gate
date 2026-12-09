/* proto.js — 帧协议层（与 iOS 版 ZJTFrame 对齐）
 * 帧布局：[HDR 2B][CMD 1B][LEN 1B][PAYLOAD nB][CHK 1~2B]
 * 命令字与帧头可由「高级参数」覆盖
 */
(function (global) {

  const CMD = {
    open: 0x01, close: 0x02, enter: 0x03, exit: 0x04, trigger: 0x05,
    readCfg: 0x10, writeCfg: 0x11, serial: 0x12, display: 0x13,
    password: 0x14, nonce: 0x15, records: 0x20, whitelist: 0x21,
    defaults: 0x30, led: 0x40
  };

  let header = [0xAA, 0x55];

  function setHeader(hex) {
    const b = hexToBytes(hex);
    if (b && b.length === 2) header = [b[0], b[1]];
  }

  /* ---------- 校验 ---------- */
  function sum8(bytes) {
    let s = 0;
    for (const b of bytes) s = (s + b) & 0xff;
    return s;
  }
  function xor8(bytes) {
    let x = 0;
    for (const b of bytes) x ^= b;
    return x;
  }
  function crc16modbus(bytes) {
    let crc = 0xffff;
    for (const b of bytes) {
      crc ^= b;
      for (let i = 0; i < 8; i++) crc = (crc & 1) ? ((crc >> 1) ^ 0xa001) : (crc >> 1);
    }
    return crc & 0xffff;
  }
  function crc16ccitt(bytes) {
    let crc = 0xffff;
    for (const b of bytes) {
      crc ^= b << 8;
      for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc & 0xffff;
  }

  /* ---------- 组帧 ---------- */
  function buildFrame(cmd, payload, checksumType) {
    payload = payload || [];
    const out = [...header, cmd & 0xff, payload.length & 0xff, ...payload];
    switch (checksumType) {
      case 0: break;
      case 1: out.push(sum8(out)); break;
      case 2: out.push(xor8(out)); break;
      case 3: {
        const c = crc16modbus(out);
        out.push(c & 0xff, (c >> 8) & 0xff);
        break;
      }
      case 4: {
        const c = crc16ccitt(out);
        out.push((c >> 8) & 0xff, c & 0xff);
        break;
      }
      default: out.push(sum8(out));
    }
    return new Uint8Array(out);
  }

  function candidates(cmd, payload) {
    const list = [];
    for (let t = 0; t <= 4; t++) list.push(buildFrame(cmd, payload, t));
    return list;
  }

  /* 从一帧反推校验类型 */
  function detectChecksum(bytes) {
    if (bytes.length < 5) return 0;
    const body = bytes.slice(0, bytes.length - 1);
    if (sum8(body) === bytes[bytes.length - 1]) return 1;
    if (xor8(body) === bytes[bytes.length - 1]) return 2;
    if (bytes.length >= 6) {
      const b2 = bytes.slice(0, bytes.length - 2);
      const lo = bytes[bytes.length - 2], hi = bytes[bytes.length - 1];
      if (crc16modbus(b2) === (lo | (hi << 8))) return 3;
      if (crc16ccitt(b2) === ((lo << 8) | hi)) return 4;
    }
    return 0;
  }

  /* ---------- TLV ---------- */
  function tlv(pairs) {
    const out = [];
    for (const [t, v] of pairs) {
      const bytes = v instanceof Uint8Array ? v : new TextEncoder().encode(String(v));
      out.push(t & 0xff, bytes.length & 0xff, ...bytes);
    }
    return out;
  }
  const u8 = v => [v & 0xff];
  const u16 = v => [(v >> 8) & 0xff, v & 0xff];
  const u32 = v => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];

  /* ---------- 工具 ---------- */
  function hexToBytes(hex) {
    const s = String(hex).replace(/[\s:]/g, '');
    if (s.length % 2) return null;
    const out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) {
      const v = parseInt(s.substr(i * 2, 2), 16);
      if (isNaN(v)) return null;
      out[i] = v;
    }
    return out;
  }
  function bytesToHex(bytes, sep) {
    return [...bytes].map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(sep === undefined ? ' ' : sep);
  }
  /* 从帧里找连续 ASCII 数字串（≥5 位），滚动密码样本用 */
  function asciiDigits(bytes) {
    let cur = '';
    for (const b of bytes) {
      if (b >= 0x30 && b <= 0x39) cur += String.fromCharCode(b);
      else { if (cur.length >= 5) return cur; cur = ''; }
    }
    return cur.length >= 5 ? cur : null;
  }

  global.Proto = {
    CMD, setHeader, buildFrame, candidates, detectChecksum,
    tlv, u8, u16, u32, hexToBytes, bytesToHex, asciiDigits,
    sum8, xor8, crc16modbus, crc16ccitt
  };
})(window);
