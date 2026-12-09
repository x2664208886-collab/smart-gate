/* ble.js — Web Bluetooth 封装
 * 浏览器限制：requestDevice 会弹系统选择框，没有静默扫描 API。
 * 因此「手动搜索」= 唤起浏览器设备选择器，选中后进入列表。
 */
(function (global) {

  const state = {
    device: null, server: null, tx: null, rx: null,
    connected: false, checksumLocked: false, checksumType: 1,
    lastAck: null, ackResolve: null, rssi: null,
    services: [], uuidOverride: null
  };

  const logFns = [];
  const stateFns = [];
  function onLog(fn) { logFns.push(fn); }
  function onState(fn) { stateFns.push(fn); }
  function log(line) { logFns.forEach(f => f(line)); }
  function emit() { stateFns.forEach(f => f({ ...state })); }

  const hex = b => Proto.bytesToHex(b);
  const now = () => {
    const d = new Date();
    return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
  };

  /* ---------- 搜索 ---------- */
  async function requestDevice() {
    if (!navigator.bluetooth) {
      throw new Error('当前浏览器不支持 Web Bluetooth（请用 Chrome / Edge，并确保是 https 或 localhost）');
    }
    const optionalServices = [
      '0000fff0-0000-1000-8000-00805f9b34fb',
      '0000ffe0-0000-1000-8000-00805f9b34fb',
      '0000ff00-0000-1000-8000-00805f9b34fb',
      '0000180a-0000-1000-8000-00805f9b34fb',
      '00001800-0000-1000-8000-00805f9b34fb',
      '00001801-0000-1000-8000-00805f9b34fb'
    ];
    log('REQUEST 打开浏览器设备选择器…');
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices
    });
    log('FOUND ' + device.name + ' / ' + device.id);
    return device;
  }

  /* ---------- 连接 ---------- */
  async function connect(device) {
    if (!device) throw new Error('没有选中设备');
    state.device = device;
    device.addEventListener('gattserverdisconnected', () => {
      state.connected = false;
      log('DISCONNECTED');
      emit();
    });
    log('CONNECTING…');
    const server = await device.gatt.connect();
    state.server = server;
    state.connected = true;
    log('LINKED');
    emit();

    const services = await server.getPrimaryServices();
    state.services = services;
    log('SERVICES ' + services.length + ' 个');

    for (const svc of services) {
      let chars = [];
      try { chars = await svc.getCharacteristics(); } catch (e) { continue; }
      log('  SERVICE ' + svc.uuid);
      for (const ch of chars) {
        const p = ch.properties;
        log('    CHAR ' + ch.uuid + ' r=' + !!p.read + ' w=' + !!p.write + ' wn=' + !!p.writeWithoutResponse + ' n=' + !!p.notify);
        if (!state.rx && (p.notify || p.indicate)) {
          state.rx = ch;
          try { await ch.startNotifications(); ch.addEventListener('characteristicvaluechanged', onNotify); }
          catch (e) { log('  RX subscribe fail: ' + e.message); }
        }
        if (!state.tx && (p.write || p.writeWithoutResponse)) state.tx = ch;
      }
    }
    if (!state.tx) throw new Error('未发现可写特征，请检查服务权限或填自定义 UUID');
    log('TX=' + state.tx.uuid + '  RX=' + (state.rx ? state.rx.uuid : '无通知'));
    emit();
    return true;
  }

  async function disconnect() {
    try { if (state.device && state.device.gatt.connected) state.device.gatt.disconnect(); } catch (e) { }
    state.connected = false; state.tx = null; state.rx = null;
    log('DISCONNECT');
    emit();
  }

  /* ---------- 收 ---------- */
  function onNotify(e) {
    const v = e.target.value;
    const bytes = new Uint8Array(v.buffer);
    log('RX  ' + hex(bytes));
    state.lastAck = bytes;
    const digits = Proto.asciiDigits(bytes);
    if (digits) {
      document.dispatchEvent(new CustomEvent('zjt:sample', { detail: { code: digits, ts: Date.now() } }));
    }
    if (state.ackResolve) { const r = state.ackResolve; state.ackResolve = null; r(bytes); }
  }

  /* ---------- 发 ---------- */
  function write(bytes) {
    return new Promise(async (resolve, reject) => {
      if (!state.tx) return reject(new Error('未连接'));
      const p = state.tx.properties;
      try {
        log('TX  ' + hex(bytes));
        if (p.write) await state.tx.writeValue(bytes);
        else await state.tx.writeValueWithoutResponse(bytes);
        resolve(true);
      } catch (err) { reject(err); }
    });
  }

  function waitAck(timeout) {
    return new Promise(resolve => {
      const t = setTimeout(() => { state.ackResolve = null; resolve(null); }, timeout || 350);
      state.ackResolve = bytes => { clearTimeout(t); resolve(bytes); };
    });
  }

  /* 校验算法自动判定：依次试 5 种，收到通知即锁定 */
  async function send(cmd, payload, opts) {
    opts = opts || {};
    const tries = (state.checksumLocked && !opts.force) ? [state.checksumType] : [0, 1, 2, 3, 4];
    for (const t of tries) {
      const frame = Proto.buildFrame(cmd, payload, t);
      const ackPromise = waitAck(opts.timeout || 400);
      try { await write(frame); } catch (e) { return { ok: false, err: e.message }; }
      const ack = await ackPromise;
      if (ack) {
        if (!state.checksumLocked) {
          state.checksumLocked = true;
          state.checksumType = t;
          log('LOCK checksum=' + t);
        }
        return { ok: true, ack };
      }
      if (opts.noRetry) break;
    }
    return { ok: false, err: '无 ACK（可能帧格式/特征不符，去日志抓 P1 样本）' };
  }

  async function rawConvert() { }

  function sendRawHex(hexStr) {
    const b = Proto.hexToBytes(hexStr);
    if (!b) return Promise.reject(new Error('hex 非法'));
    return write(b);
  }

  global.BLE = {
    state, onLog, onState, log, now,
    requestDevice, connect, disconnect, send, write, waitAck, sendRawHex
  };
})(window);
