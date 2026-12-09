/* app.js v2 — 设备扫描/破解四模块/控制台/智能近场/日志 */
(function () {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const LOG = [];
  const SAMPLES = [];
  const FRAMES = [];            // 抓帧缓存（破解模块原料）
  const PAIRS = [];             // nonce→response 缓存
  let currentDevice = null;
  let selectedId = null;
  let probing = false;
  let dictRunning = false;
  let lastNonceRx = null;
  let autoNearOn = false;
  let autoAction = 'open';
  const lastAutoAt = {};

  /* ---------- 基础 ---------- */
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(() => t.classList.remove('show'), ms || 2000);
  }

  function log(line) {
    const s = '[' + BLE.now() + '] ' + line;
    LOG.push(s);
    if (LOG.length > 800) LOG.shift();
    const box = $('#logBox');
    if (box) {
      box.textContent = LOG.join('\n');
      box.scrollTop = box.scrollHeight;
    }
  }

  function go(page) {
    $$('.page').forEach(p => p.classList.toggle('active', p.dataset.page === page));
    $$('.tabbtn').forEach(b => b.classList.toggle('active', b.dataset.go === page));
    const titles = { device: '控制台', crack: '破解五模块', smart: '智能近场', log: '日志' };
    $('#navTitle').textContent = titles[page] || '';
    $('#main').scrollTop = 0;
  }

  /* ---------- 状态条 + 连接事件 ---------- */
  BLE.onState(st => {
    const dot = $('#dotState');
    dot.className = 'dot' + (st.connected ? ' on' : '');
    $('#statusText').textContent = st.connected
      ? '已连接 ' + deviceDisplayName(st.device) : '未连接';
    $('#btnRename').hidden = !st.connected;
    $('#statusRssi').textContent = st.checksumLocked ? `校验=${st.checksumType}` : '校验=自动';
    // 靠近自动执行
    if (st.connected && st.device) {
      const favs = loadFavs();
      const fav = favs.find(f => f.id === st.device.id || (f.name && st.device.name && st.device.name.indexOf(f.name) >= 0));
      if (fav && autoNearOn) {
        const now = Date.now();
        if (now - (lastAutoAt[fav.id] || 0) > 60000) {
          lastAutoAt[fav.id] = now;
          log('AUTO 靠近收藏设备「' + (fav.note || fav.name) + '」→ 自动执行 ' + autoAction);
          setTimeout(() => {
            BLE.send(Proto.CMD[autoAction === 'trigger' ? 'trigger' : autoAction], [], { timeout: 700 })
              .then(r => log('AUTO 结果 ' + (r.ok ? 'ok' : r.err)));
          }, 800);
          toast('已自动执行：' + autoAction);
        }
      }
    }
  });

  BLE.onLog(line => {
    log(line);
    if (!probing) return;
    const m = line.match(/(TX|RX)\s+([0-9A-Fa-f ]{8,})/);
    if (!m) return;
    const bytes = Proto.hexToBytes(m[1] + ' ' + m[2]);
    if (!bytes) return;
    FRAMES.push(bytes);
    if (FRAMES.length > 60) FRAMES.shift();
    // nonce→response 配对：RX 短帧(非 AA55 帧头)记为 nonce，紧跟的 TX 记 response
    if (m[1] === 'RX' && bytes.length >= 4 && bytes.length <= 20 &&
        !(bytes[0] === 0xAA && bytes[1] === 0x55)) {
      lastNonceRx = Proto.bytesToHex(bytes);
    } else if (m[1] === 'TX' && lastNonceRx) {
      PAIRS.push({ nonce: lastNonceRx, resp: Proto.bytesToHex(bytes) });
      lastNonceRx = null;
      if (PAIRS.length > 20) PAIRS.shift();
    }
  });

  /* ---------- 设备扫描 ---------- */
  $('#scanToggle').addEventListener('change', async e => {
    if (e.target.checked) {
      $('#scanHint').textContent = '扫描开启：请在设备选择器中选设备';
      try {
        const d = await BLE.requestDevice();
        currentDevice = d;
        renderDevices([d]);
        $('#scanHint').textContent = '已选择 ' + (d.name || d.id);
      } catch (err) {
        e.target.checked = false;
        $('#scanHint').textContent = '已取消';
      }
    } else {
      $('#scanHint').textContent = '扫描已关闭';
      if (BLE.state.connected) BLE.disconnect();
    }
  });
  $('#btnManualScan').onclick = async () => {
    try {
      const d = await BLE.requestDevice();
      currentDevice = d;
      renderDevices([d]);
      toast('已选择 ' + (d.name || ''));
    } catch (e) { }
  };

  function renderDevices(list) {
    const box = $('#devList');
    const favs = loadFavs();
    const devs = loadDevices();
    // 合并历史设备（档案里记录过、本次没扫到的）
    const merged = list.slice();
    Object.keys(devs).forEach(id => {
      if (!merged.some(d => d.id === id)) {
        merged.push({ id, name: devs[id].name || id.slice(0, 8), _history: true });
      }
    });
    if (!merged.length) { box.innerHTML = '<div class="empty">还没有设备</div>'; $('#devCount').textContent = 0; return; }
    box.innerHTML = '';
    merged.forEach((d, i) => {
      const rec = devs[d.id] || {};
      const isFav = favs.some(f => f.id === d.id);
      const hasPwd = !!rec.password;
      const el = document.createElement('div');
      el.className = 'dev' + (selectedId === d.id ? ' sel' : '');
      el.innerHTML = `<span class="r"></span>
        <span class="nm">${i + 1}:${escapeHtml(rec.note || d.name || '(无名设备)')}
          ${d._history ? '<small class="sig">·历史</small>' : ''}
          ${hasPwd ? '<small class="sig" style="color:#3ddc84">·已记密码</small>' : ''}</span>
        <input class="note" placeholder="备注" value="${escapeHtml(rec.note || '')}">
        <button class="star ${isFav ? 'on' : ''}" title="收藏">★</button>
        <button class="btn g sm">连接</button>`;
      el.querySelector('.star').onclick = () => toggleFav(d, el.querySelector('.note').value, el.querySelector('.star'));
      el.querySelector('.note').onchange = e => {
        const cur = getDevice(d.id);
        cur.id = d.id; cur.name = cur.name || d.name; cur.note = e.target.value;
        saveDevice(d.id, cur);
        renderFavLists();
        toast('已备注：' + e.target.value);
      };
      el.querySelector('.btn').onclick = async ev => {
        ev.stopPropagation();
        if (d._history) {
          toast('历史设备需重新扫描选择（浏览器要求用户手势）');
          try { currentDevice = await BLE.requestDevice(); } catch (e) { return; }
          renderDevices([currentDevice]);
          return;
        }
        await doConnect(d);
      };
      el.onclick = () => { selectedId = d.id; renderDevices(list); };
      box.appendChild(el);
    });
    $('#devCount').textContent = merged.length;
  }

  function escapeHtml(s) { return String(s || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])); }
  function getNote(d) {
    const f = loadFavs().find(x => x.id === d.id);
    return f ? f.note : '';
  }
  function loadFavs() {
    try { return JSON.parse(localStorage.getItem('zjt.favs') || '[]'); } catch (e) { return []; }
  }
  /* 设备档案：id → {name, note, password}，实现「输一次密码，下次免输」+「连接后备注」 */
  function loadDevices() {
    try { return JSON.parse(localStorage.getItem('zjt.devices') || '{}'); } catch (e) { return {}; }
  }
  function saveDevice(id, obj) {
    const d = loadDevices();
    d[id] = obj;
    localStorage.setItem('zjt.devices', JSON.stringify(d));
    return d;
  }
  function getDevice(id) { return loadDevices()[id] || {}; }
  function deviceDisplayName(d) {
    const rec = getDevice(d ? d.id : null);
    if (rec && rec.note) return rec.note;
    return d && d.name ? d.name : (d ? d.id.slice(0, 8) : '');
  }
  function saveFavs(favs) { localStorage.setItem('zjt.favs', JSON.stringify(favs)); renderFavLists(); }
  function toggleFav(d, note, starEl) {
    let favs = loadFavs();
    const i = favs.findIndex(x => x.id === d.id);
    if (i >= 0) { favs.splice(i, 1); starEl.classList.remove('on'); toast('已取消收藏'); }
    else {
      favs.push({ id: d.id, name: d.name || '', note: note || '', action: 'open' });
      starEl.classList.add('on');
      toast('已收藏' + (note ? '：' + note : ''));
    }
    saveFavs(favs);
  }
  function saveNote(d, note) {
    const favs = loadFavs();
    const f = favs.find(x => x.id === d.id);
    if (f) { f.note = note; saveFavs(favs); }
  }
  function renderFavLists() {
    const favs = loadFavs();
    const favBox = $('#favList');
    if (favs.length) {
      favBox.innerHTML = '';
      favs.forEach(f => {
        const el = document.createElement('div');
        el.className = 'dev';
        el.innerHTML = `<span class="r" style="background:#f5a623;border-color:#f5a623"></span>
          <span class="nm">${escapeHtml(f.note || f.name || f.id.slice(0, 6))}</span>
          <button class="btn r sm" data-del="${f.id}">删除</button>`;
        el.querySelector('.btn').onclick = () => {
          saveFavs(loadFavs().filter(x => x.id !== f.id));
          toast('已删除');
        };
        favBox.appendChild(el);
      });
    } else {
      favBox.innerHTML = '<div class="empty">扫描到设备后点 ★ 收藏，可备注并设置靠近自动开闸</div>';
    }
    const smartBox = $('#smartList');
    if (smartBox) {
      if (favs.length) {
        smartBox.innerHTML = '';
        favs.forEach(f => {
          const el = document.createElement('div');
          el.className = 'dev';
          el.innerHTML = `<span class="star on">★</span>
            <span class="nm">${escapeHtml(f.note || f.name || '')}</span>
            <span class="sig">${escapeHtml(f.id.slice(0, 6))}</span>`;
          smartBox.appendChild(el);
        });
      } else {
        smartBox.innerHTML = '<div class="empty">还没有收藏设备</div>';
      }
    }
  }

  async function doConnect(d) {
    // 查档案：有记住的密码就直接用，没有才问一次
    const rec = getDevice(d.id);
    let pwd = rec && rec.password ? rec.password : null;
    if (pwd === null) {
      pwd = prompt('首次连接，输入蓝牙连接密码\n（5~16 位字母数字；以后连接不再询问）', '12345678');
      if (pwd === null) return;   // 取消
    }
    try {
      log('CONNECT ' + d.name + (rec.password ? '（使用已保存密码）' : ''));
      await BLE.connect(d);
      selectedId = d.id;
      // 自动密码握手
      if (pwd) {
        const r = await BLE.send(Proto.CMD.password, Proto.tlv([[0x01, pwd]]));
        log(r.ok ? '密码握手成功' : '密码握手失败：' + (r.err || ''));
        // 握手成功才记住密码
        if (r.ok || !rec.password) {
          const cur = getDevice(d.id);
          cur.id = d.id; cur.name = d.name; cur.password = pwd;
          if (cur.note == null) cur.note = '';
          saveDevice(d.id, cur);
          log('已记住密码（下次自动连接）');
        }
      }
      toast('已连接 ' + deviceDisplayName(d));
      // 控制按钮就在本页，不跳转
    } catch (e) {
      log('CONNECT FAIL ' + e.message);
      toast('连接失败：' + e.message, 2600);
    }
  }

  /* ---------- 底部导航 ---------- */
  $$('.tabbtn').forEach(b => b.onclick = () => go(b.dataset.go));

  /* 连接后改备注（状态条按钮） */
  $('#btnRename').onclick = () => {
    const st = BLE.state;
    if (!st.device) return;
    const cur = getDevice(st.device.id);
    const note = prompt('给「' + (st.device.name || '') + '」备注', cur.note || '');
    if (note === null) return;
    cur.id = st.device.id; cur.name = st.device.name; cur.note = note;
    saveDevice(st.device.id, cur);
    renderFavLists();
    $('#statusText').textContent = '已连接 ' + (note || st.device.name);
    toast('已备注：' + note);
  };

  /* ---------- 破解四模块 ---------- */
  $$('.crack-card').forEach(card => {
    card.querySelector('button').onclick = () => openCrack(card.dataset.mod);
  });
  $('#btnSheetClose').onclick = () => { $('#crackSheet').hidden = true; };

  let bruteStop = false;
  function openCrack(mod) {
    const def = Crack.MODULES[mod];
    $('#sheetTitle').textContent = def.title;
    const body = $('#sheetBody');
    const isBrute = (mod === 'brute');

    body.innerHTML = `<p class="tip">${def.desc}</p>`
      + (isBrute ? `
      <div class="card">
        <div class="frow"><label>掩码</label><input id="brMask" placeholder="如 888888**（* 为未知位，留空跳过）"></div>
        <div class="frow"><label>最大位数</label>
          <select id="brMax"><option>4</option><option>5</option><option selected>6</option><option>7</option><option>8</option></select></div>
        <div class="frow"><label>帧间隔ms</label><input id="brRate" value="100" inputmode="numeric"></div>
        <div class="frow"><label>冷却ms</label><input id="brCool" value="5000" inputmode="numeric"></div>
      </div>
      <div class="card">
        <div class="kv"><span>策略① 字典</span><label class="switch small"><input type="checkbox" id="swDict" checked><span class="slider"></span></label></div>
        <div class="kv"><span>策略② 掩码</span><label class="switch small"><input type="checkbox" id="swMask" checked><span class="slider"></span></label></div>
        <div class="kv"><span>策略③ 数字递增</span><label class="switch small"><input type="checkbox" id="swNumeric" checked><span class="slider"></span></label></div>
        <div class="kv"><span>策略④ 滚动预测</span><label class="switch small"><input type="checkbox" id="swRolling" checked><span class="slider"></span></label></div>
        <div class="kv"><span>策略⑤ 重放</span><label class="switch small"><input type="checkbox" id="swReplay" checked><span class="slider"></span></label></div>
      </div>` : '')
      + `<div class="stepbox" id="stepBox"></div>
      <div class="dictline" id="crackOut">等待开始…</div>
      <div class="row-actions">
        <button class="btn ${isBrute ? 'b' : 'r'} grow" id="btnCrackRun">${isBrute ? '开始暴力破解' : '自动测试'}</button>
        ${isBrute ? '<button class="btn w" id="btnBrPause">暂停</button>' : ''}
        ${isBrute ? '<button class="btn w" id="btnBrReset">重置断点</button>' : ''}
        <button class="btn w" id="btnCrackClose2">关闭</button>
      </div>`;

    $('#btnCrackClose2').onclick = () => { bruteStop = true; $('#crackSheet').hidden = true; };
    renderSteps(def.steps.map(s => ({ name: s, state: 'wait', detail: '' })));

    if (isBrute) {
      $('#btnBrPause').onclick = () => { bruteStop = true; toast('已请求暂停（进度已存，下次续跑）'); };
      $('#btnBrReset').onclick = () => { localStorage.removeItem('zjt.brute.pos'); toast('断点已清除'); };
    }

    $('#btnCrackRun').onclick = async () => {
      const btn = $('#btnCrackRun');
      btn.disabled = true;
      btn.textContent = '运行中…';
      $('#crackOut').textContent = '运行中…';
      bruteStop = false;

      let opts = {};
      if (isBrute) {
        opts = {
          mask: $('#brMask').value.trim(),
          maxDigits: +$('#brMax').value,
          rateMs: Math.max(60, +$('#brRate').value || 100),
          cooldownMs: Math.max(1000, +$('#brCool').value || 5000),
          useDict: $('#swDict').checked, useMask: $('#swMask').checked,
          useNumeric: $('#swNumeric').checked, useRolling: $('#swRolling').checked,
          useReplay: $('#swReplay').checked, resume: true
        };
        // 滚动预测前置：先分析样本 + 弱哈希搜索
        let rollingHits = [];
        if (opts.useRolling && SAMPLES.length >= 2) {
          $('#crackOut').textContent = '先做滚动样本分析…';
          const a = Rolling.analyze(SAMPLES);
          if (a.kind === 'timehash' || a.kind === 'unknown') {
            rollingHits = await Rolling.bruteHash(SAMPLES,
              ['COPCMD', 'QY', '888888', 'A0622130', 'KF', '22', '12345678'],
              SAMPLES[0].code.length, [1, 30, 60, 300], () => { });
          }
          opts.rollingHits = rollingHits;
        }
      }

      try {
        const ctx = {
          frames: FRAMES.slice(), pairs: PAIRS.slice(),
          samples: SAMPLES.slice(), opts,
          stopFlag: () => bruteStop
        };
        const r = await Crack.run(mod, ctx, onStep, l => {
          $('#crackOut').textContent = ($('#crackOut').textContent + '\n' + l).slice(-900);
          log('[破解] ' + l);
        });
        $('#crackOut').textContent += '\n\n结果: ' + JSON.stringify(r, null, 1);
        toast('模块跑完');
      } catch (e) {
        $('#crackOut').textContent += '\n\n中止: ' + e.message;
        toast(e.message, 2600);
      }
      btn.disabled = false;
      btn.textContent = isBrute ? '开始暴力破解' : '自动测试';
    };
    $('#crackSheet').hidden = false;
  }
  function renderSteps(steps) {
    const box = $('#stepBox');
    if (!box) return;
    box.innerHTML = '';
    steps.forEach((s, i) => {
      const el = document.createElement('div');
      el.className = 'step ' + s.state;
      el.innerHTML = `<span class="no">${i + 1}</span>
        <span class="tx">${s.name}${s.detail ? '<small>' + escapeHtml(s.detail) + '</small>' : ''}</span>
        <span class="st">${s.state === 'ok' ? '✓' : s.state === 'fail' ? '✕' : s.state === 'run' ? '…' : ''}</span>`;
      box.appendChild(el);
    });
  }
  function onStep(steps) { renderSteps(steps); }

  /* ---------- 控制台 ---------- */
  function holdButton(el, onFire) {
    let timer = null;
    const start = e => {
      e.preventDefault();
      el.classList.add('holding');
      timer = setTimeout(() => { el.classList.remove('holding'); onFire(); }, 1500);
    };
    const cancel = () => { el.classList.remove('holding'); clearTimeout(timer); };
    el.addEventListener('touchstart', start, { passive: false });
    el.addEventListener('touchend', cancel);
    el.addEventListener('touchcancel', cancel);
    el.addEventListener('mousedown', start);
    el.addEventListener('mouseup', cancel);
    el.addEventListener('mouseleave', cancel);
  }
  async function gateAction(cmd, name) {
    if (!BLE.state.connected) return toast('未连接，先去「设备」页连接');
    const r = await BLE.send(cmd, [], { timeout: 700 });
    log('ACTION ' + name + ' ' + (r.ok ? 'ok' : r.err));
    toast(r.ok ? name + ' 已下发' : name + ' 失败：' + r.err, r.ok ? 1600 : 2600);
  }
  holdButton($('#btnOpen'), () => gateAction(Proto.CMD.open, '开闸'));
  holdButton($('#btnClose'), () => gateAction(Proto.CMD.close, '关闸'));
  $('#btnTrigger').onclick = () => gateAction(Proto.CMD.trigger, '触发识别');
  $('#btnAuto').onclick = () => { autoNearOn = true; $('#autoNear').checked = true; toast('已开启靠近自动开闸'); go('smart'); };

  /* 滚动码 */
  $('#btnRoll').onclick = async () => {
    if (SAMPLES.length < 2) {
      $('#rollState').textContent = '样本不足(去日志页)';
      return toast('先到日志页抓 ≥2 个口令样本');
    }
    const a = Rolling.analyze(SAMPLES);
    const p = a.kind === 'lcg' ? Rolling.predict(a, 3) : [];
    $('#rollState').textContent = a.detail + (p.length ? ' 预测:' + p.join(',') : '');
    $('#analysisBox').hidden = false;
    $('#analysisBox').textContent = '模型 ' + a.kind + '\n' + a.detail + '\n' + (p.length ? '下 3 个：' + p.join(', ') : '');
    log('[滚动] ' + a.detail);
  };

  /* 智能调试参数面板 */
  $('#btnOpenParams').onclick = () => { $('#paramSheet').hidden = false; };
  $('#btnParamClose').onclick = () => { $('#paramSheet').hidden = true; };
  $$('#serialTabs .tab').forEach(t => t.onclick = () => {
    $$('#serialTabs .tab').forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    log('SERIAL tab=' + t.dataset.port);
  });
  $('#stopBits').addEventListener('input', () => {
    const v = parseFloat($('#stopBits').value);
    if (v === 1.5) toast('注意：1.5 停止位在 RS485 屏显链路可能导致无显示');
  });
  $('#btnParamReset').onclick = () => {
    $('#baudRate').value = 19200; $('#dataBits').value = 8; $('#stopBits').value = 1;
    $('#parity').value = 0; $('#ledType').value = 'KF'; $('#screenRows').value = 4;
    $('#scrollSpeed').value = 30; $('#volume').value = 80; $('#rs485Port').value = 1;
    toast('已恢复出厂参数');
  };
  $('#btnParamSave').onclick = async () => {
    saveConfig();
    if (!BLE.state.connected) return toast('已存本地（未连接，连接后下发）');
    const serial = Proto.tlv([
      [0x01, Proto.u8(+$('#rs485Port').value)],
      [0x02, Proto.u32(+$('#baudRate').value)],
      [0x03, Proto.u8(+$('#dataBits').value)],
      [0x04, Proto.u16(Math.round(parseFloat($('#stopBits').value) * 10))],
      [0x05, Proto.u8(+$('#parity').value)]
    ]);
    const display = Proto.tlv([
      [0x10, $('#ledType').value || 'KF'],
      [0x11, Proto.u8(+$('#screenRows').value)],
      [0x12, Proto.u8(+$('#scrollSpeed').value)],
      [0x13, Proto.u8(+$('#volume').value)],
      [0x14, Proto.u8(+$('#rs485Port').value)]
    ]);
    const r1 = await BLE.send(Proto.CMD.serial, serial);
    const r2 = await BLE.send(Proto.CMD.display, display);
    toast((r1.ok && r2.ok) ? '串口+屏显参数已下发' : '部分失败：' + (r1.err || r2.err), 2400);
  };

  /* ---------- 密码自动测试 ---------- */
  $('#btnDictStart').onclick = async () => {
    if (dictRunning) return;
    if (!BLE.state.connected) return toast('未连接设备');
    dictRunning = true;
    $('#btnDictStart').disabled = true;
    $('#dictResult').textContent = '测试中…';
    const res = await Crack.dictAttack($('#dictSel').value, p => {
      $('#dictNow').textContent = `${p.idx + 1}/${p.total}  ${p.pwd}`;
      $('#dictProgress').style.width = ((p.idx + 1) / p.total * 100) + '%';
    }, hit => {
      $('#dictResult').textContent = '命中：' + hit;
      $('#dictResult').style.color = '#5b8f22';
      log('[字典] 密码命中：' + hit);
    });
    if (!res.hit) { $('#dictResult').textContent = '未命中（换全量字典或走对应加密模块）'; $('#dictResult').style.color = '#d9534f'; }
    $('#btnDictStart').disabled = false;
    dictRunning = false;
  };
  $('#btnDictStop').onclick = () => { dictRunning = false; };

  /* ---------- 智能近场 ---------- */
  $('#autoNear').addEventListener('change', e => { autoNearOn = e.target.checked; toast(autoNearOn ? '已开启：连接收藏设备自动执行' : '已关闭'); });
  $('#autoAction').addEventListener('change', e => { autoAction = e.target.value; });
  $('#autoRange').addEventListener('change', () => toast('范围已设（Web 端以连接建立为准）'));

  /* ---------- 日志 ---------- */
  $('#btnLogClear').onclick = () => { LOG.length = 0; $('#logBox').textContent = '(暂无日志)'; };
  $('#btnLogExport').onclick = () => {
    const blob = new Blob([LOG.join('\n')], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'zjt-log-' + Date.now() + '.txt';
    a.click();
  };
  $('#btnProbe').onclick = () => {
    probing = !probing;
    $('#btnProbe').textContent = probing ? '停止抓帧' : '开始抓帧';
    $('#btnProbe').className = 'btn grow ' + (probing ? 'r' : 'w');
    log(probing ? 'PROBE begin' : 'PROBE end');
  };
  document.addEventListener('zjt:sample', e => {
    const { code, ts } = e.detail;
    SAMPLES.push({ code, ts });
    if (SAMPLES.length > 60) SAMPLES.shift();
    $('#sampleBox').textContent = SAMPLES.map(s =>
      new Date(s.ts).toTimeString().slice(0, 8) + '  ' + s.code).join('\n') || '(无)';
  });
  $('#btnAnalyze').onclick = async () => {
    if (SAMPLES.length < 2) return toast('至少 2 个样本');
    const box = $('#analysisBox');
    box.hidden = false;
    box.textContent = '分析中…';
    const a = Rolling.analyze(SAMPLES);
    let out = `模型：${a.kind}（${a.conf.toFixed(2)}）\n${a.detail}`;
    if (a.kind === 'lcg') out += '\n预测：' + Rolling.predict(a, 5).join(', ');
    if (a.kind === 'timehash') {
      box.textContent = out + '\n跑弱哈希搜索…';
      const hits = await Rolling.bruteHash(SAMPLES, ['COPCMD', 'QY', '888888', 'A0622130', 'KF', '22'],
        SAMPLES[0].code.length, [1, 30, 60, 300], p => { box.textContent = out + `\n搜索 ${(p * 100).toFixed(0)}%`; });
      out += hits.length ? '\n命中：' + JSON.stringify(hits[0]) : '\n未命中（需提密钥）';
    }
    box.textContent = out;
    log('[滚动] ' + a.detail);
  };

  /* ---------- 配置持久化 ---------- */
  const FIELDS = ['baudRate', 'dataBits', 'stopBits', 'parity', 'ledType', 'screenRows',
    'scrollSpeed', 'volume', 'rs485Port', 'ipAddress', 'protocol'];
  function saveConfig() {
    const o = {};
    FIELDS.forEach(f => { const el = $('#' + f); if (el) o[f] = el.value; });
    localStorage.setItem('zjt.config', JSON.stringify(o));
  }
  function loadConfig() {
    let o = {};
    try { o = JSON.parse(localStorage.getItem('zjt.config') || '{}'); } catch (e) { }
    FIELDS.forEach(f => {
      const el = $('#' + f);
      if (el && o[f] != null) el.value = o[f];
    });
  }

  /* ---------- 启动 ---------- */
  function boot() {
    loadConfig();
    renderFavLists();
    renderDevices([]);
    log('ZJT v3 启动 · 破解五模块 + 控制台');
    log(navigator.bluetooth ? 'Web Bluetooth 可用' : 'Web Bluetooth 不可用（请用 Chrome/Edge）');
    if (!navigator.bluetooth) $('#scanHint').textContent = '当前浏览器不支持 Web Bluetooth';
    const qp = new URLSearchParams(location.search);
    const q = qp.get('page');
    if (q) go(q);
    const qm = qp.get('mod');
    if (qm) setTimeout(() => openCrack(qm), 600);
  }
  boot();
})();
