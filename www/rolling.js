/* rolling.js — 滚动密码分析（Web 版，与 iOS 的 ZJTRolling 对齐）
 * 纯前端实现：不需要 secure context，file:// 直接可用
 */
(function (global) {

  /* ---------------- MD5（自带实现，避免 crypto.subtle 的 https 限制） ---------------- */
  function md5(input) {
    function rotl(x, c) { return (x << c) | (x >>> (32 - c)); }
    function add(a, b) { return (a + b) & 0xffffffff; }
    const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
      5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
      4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
      6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
    const K = [];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;

    const bytes = new TextEncoder().encode(input);
    const bitLen = bytes.length * 8;
    const withPad = new Uint8Array((((bytes.length + 8) >> 6) + 1) * 64);
    withPad.set(bytes);
    withPad[bytes.length] = 0x80;
    const dv = new DataView(withPad.buffer);
    dv.setUint32(withPad.length - 8, bitLen >>> 0, true);
    dv.setUint32(withPad.length - 4, Math.floor(bitLen / 0x100000000), true);

    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const M = new Array(16);
    for (let off = 0; off < withPad.length; off += 64) {
      for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        const tmp = D;
        D = C; C = B;
        B = add(B, rotl(add(add(A, F), add(K[i], M[g])), S[i]));
        A = tmp;
      }
      a0 = add(a0, A); b0 = add(b0, B); c0 = add(c0, C); d0 = add(d0, D);
    }
    const out = new Uint8Array(16);
    const ov = new DataView(out.buffer);
    ov.setUint32(0, a0, true); ov.setUint32(4, b0, true);
    ov.setUint32(8, c0, true); ov.setUint32(12, d0, true);
    return [...out].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------------- KeeLoq (HCS301) ---------------- */
  const NLF = 0x3A5C742E;
  const nlfIdx = d => ((d >>> 31) & 1) | (((d >>> 26) & 1) << 1) | (((d >>> 20) & 1) << 2)
    | (((d >>> 9) & 1) << 3) | (((d >>> 1) & 1) << 4);

  function keyBit(lo, hi, i) {
    const b = i & 63;
    return b < 32 ? (lo >>> b) & 1 : (hi >>> (b - 32)) & 1;
  }
  function keeLoqEnc(data, lo, hi) {
    data = data >>> 0;
    for (let i = 0; i < 528; i++) {
      const nlf = (NLF >>> nlfIdx(data)) & 1;
      const t = nlf ^ (data & 1) ^ keyBit(lo, hi, i);
      data = ((data >>> 1) | (t << 31)) >>> 0;
    }
    return data >>> 0;
  }
  function keeLoqDec(data, lo, hi) {
    data = data >>> 0;
    for (let i = 527; i >= 0; i--) {
      const prev = (data << 1) >>> 0;
      const nlf = (NLF >>> nlfIdx(prev)) & 1;
      const b0 = ((data >>> 31) ^ nlf ^ keyBit(lo, hi, i)) & 1;
      data = (prev | b0) >>> 0;
    }
    return data >>> 0;
  }
  function keyFromPass(pwd) {
    const b = new TextEncoder().encode(pwd);
    let lo = 0, hi = 0;
    for (let i = 0; i < 4; i++) lo = ((lo << 8) | (b[i] || 0)) >>> 0;
    for (let i = 4; i < 8; i++) hi = ((hi << 8) | (b[i] || 0)) >>> 0;
    return { lo, hi };
  }
  const WEAK_KEYS = [
    [0x00000000, 0x00000000], [0xFFFFFFFF, 0xFFFFFFFF],
    [0x89ABCDEF, 0x01234567], [0x9ABCDEF0, 0x12345678],
    [0x9B3A5E15, 0x5CEC67A9], [0xCAFEBABE, 0xDEADBEEF],
    [0x88888888, 0x88888888], [0x53589793, 0x31415926]
  ];

  /* ---------------- LCG ---------------- */
  function modInverse(a, m) {
    let t = 0n, newT = 1n, r = BigInt(m), newR = ((a % m) + m) % m;
    newR = BigInt(newR);
    const M = BigInt(m);
    while (newR !== 0n) {
      const q = r / newR;
      [t, newT] = [newT, t - q * newT];
      [r, newR] = [newR, r - q * newR];
    }
    if (r > 1n) return 0n;
    return ((t % M) + M) % M;
  }
  function fitLCG(nums, m) {
    if (nums.length < 3) return null;
    const M = BigInt(m);
    const x1 = BigInt(nums[0]), x2 = BigInt(nums[1]), x3 = BigInt(nums[2]);
    const d1 = ((x2 - x1) % M + M) % M, d2 = ((x3 - x2) % M + M) % M;
    const inv = modInverse(d1, m);
    if (inv === 0n) return null;
    const a = (d2 * inv) % M;
    const c = ((x2 - a * x1) % M + M) % M;
    let x = x1;
    for (let i = 1; i < nums.length; i++) {
      x = (a * x + c) % M;
      if (x !== BigInt(nums[i])) return null;
    }
    return { a, c, m: M };
  }
  function lcgNext(st) {
    return ((st.a * BigInt(st.last) + st.c) % st.m).toString();
  }

  /* ---------------- 分析 ---------------- */
  function analyze(samples) {
    // samples: [{code, ts}]
    const out = { kind: 'unknown', conf: 0, detail: '', params: {} };
    if (!samples.length) { out.detail = '没有样本'; return out; }

    const uniq = [...new Set(samples.map(s => s.code))];
    if (uniq.length === 1) {
      out.kind = 'fixed'; out.conf = 1;
      out.detail = '所有样本相同 → 固定码，直接回放即可';
      return out;
    }
    const allDigits = samples.every(s => /^\d+$/.test(s.code));
    if (!allDigits) {
      out.kind = 'binary'; out.conf = .4;
      out.detail = '非纯数字 → 疑似二进制跳码（KeeLoq / HCS301），走弱密钥匹配';
      return out;
    }
    const nums = samples.map(s => s.code);
    if (nums.length >= 3) {
      const n = nums.map(Number);
      const d1 = n[1] - n[0], d2 = n[2] - n[1];
      if (d1 === d2) {
        out.kind = 'counter'; out.conf = .7;
        out.detail = '等差递增 → 计数器型，缺 secret 无法外推';
        return out;
      }
      const m = Math.pow(10, nums[0].length);
      const st = fitLCG(n, m);
      if (st) {
        st.last = n[n.length - 1];
        out.kind = 'lcg'; out.conf = .9;
        out.params = { a: st.a.toString(), c: st.c.toString(), m: st.m.toString(), last: st.last };
        out.detail = `二阶差分恒定 → LCG  a=${st.a} c=${st.c} m=${st.m}（可无限外推）`;
        return out;
      }
    }
    // 同时间窗多码
    const buckets = {};
    samples.forEach(s => {
      const k = Math.floor(s.ts / 30000);
      (buckets[k] = buckets[k] || new Set()).add(s.code);
    });
    if (Object.values(buckets).some(v => v.size > 1)) {
      out.kind = 'challenge'; out.conf = .75;
      out.detail = '同一时间窗出现多个不同码 → 挑战应答，须抓 nonce→response 对';
      return out;
    }
    out.kind = 'timehash'; out.conf = .35;
    out.detail = '随时序变化但非线性 → 先跑弱哈希搜索，再考虑提密钥';
    return out;
  }

  /* ---------------- 弱哈希搜索（异步分批，避免卡 UI） ---------------- */
  const HASHES = ['md5'];
  const TPLS = ['{tok}{v}', '{v}{tok}', '{tok}:{v}', '{tok}-{v}', '{tok}{v}{tok}', '{v}', '{tok}'];

  function digest(src) { return md5(src); }

  function truncHex(h, len, mode) {
    if (mode === 0 || mode === 1) {
      const digits = h.replace(/[^0-9]/g, '');
      if (digits.length >= len) return mode === 0 ? digits.slice(0, len) : digits.slice(-len);
      return (digits + '0'.repeat(len)).slice(0, len);
    }
    if (mode === 2) {
      let v = 0n;
      const mod = 10n ** BigInt(len);
      for (let i = 0; i < h.length; i += 2) v = (v * 256n + BigInt(parseInt(h.substr(i, 2), 16))) % mod;
      return v.toString().padStart(len, '0');
    }
    let s = '';
    for (let i = 0; i < h.length && s.length < len; i += 2) s += (parseInt(h.substr(i, 2), 16) % 10);
    return s.slice(0, len).padStart(len, '0');
  }

  function normalize(code, len) {
    const d = String(code).replace(/[^0-9]/g, '');
    if (len > 0 && d.length >= len) return d.slice(-len);
    return d.padStart(len, '0');
  }

  async function bruteHash(samples, tokens, len, windows, onProgress) {
    const hits = [];
    const want0 = normalize(samples[0].code, len);
    let tried = 0, total = tokens.length * windows.length * TPLS.length * 4;
    for (const tok of tokens) {
      for (const w of windows) {
        for (const tpl of TPLS) {
          for (let mode = 0; mode < 4; mode++) {
            tried++;
            if (tried % 200 === 0) {
              onProgress && onProgress(tried / total);
              await new Promise(r => setTimeout(r, 0));
            }
            const v0 = Math.floor(samples[0].ts / (w * 1000));
            const src = tpl.replace('{tok}', tok).replace('{v}', v0);
            if (truncHex(digest(src), len, mode) !== want0) continue;
            let ok = true;
            for (const s of samples) {
              const v = Math.floor(s.ts / (w * 1000));
              const src2 = tpl.replace('{tok}', tok).replace('{v}', v);
              if (truncHex(digest(src2), len, mode) !== normalize(s.code, len)) { ok = false; break; }
            }
            if (ok) hits.push({ token: tok, window: w, template: tpl, trunc: mode, len });
          }
        }
      }
    }
    return hits;
  }

  /* ---------------- 预测 ---------------- */
  function predict(a, count) {
    count = count || 3;
    const out = [];
    if (a.kind === 'lcg') {
      let st = { a: BigInt(a.params.a), c: BigInt(a.params.c), m: BigInt(a.params.m), last: a.params.last };
      for (let i = 0; i < count; i++) {
        const nx = lcgNext(st);
        st.last = nx;
        out.push(nx.padStart(a.params.m.length - 1, '0'));
      }
      return out;
    }
    return out;
  }

  global.Rolling = {
    md5, keeLoqEnc, keeLoqDec, keyFromPass, WEAK_KEYS,
    analyze, bruteHash, predict, fitLCG
  };
})(window);
