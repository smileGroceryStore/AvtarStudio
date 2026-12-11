import './studio.css';
import { hydrateIcons, icon, labelButton } from './icons.js';
import { installModelLibrary } from './model-library.js';
import { initAvatar } from './avatar.js';
import { initAvatar2D } from './avatar2d.js';
import { attachWidgetDrag } from './widget-drag.js';
import { installHitMask } from './hit-mask.js';

const widget = location.pathname === '/widget';
const output = location.pathname === '/output' || widget;
const desktop = new URLSearchParams(location.search).get('desktop') === '1';
const $ = id => document.getElementById(id);

if (output) {
  document.documentElement.classList.add('output-mode');
  document.body.append($('viewport'));
  if (!widget) {
    const error = document.createElement('div');
    error.id = 'outputError';
    error.hidden = true;
    document.body.append(error);
  }
}

if (widget) {
  document.documentElement.classList.add('widget-mode');
  attachWidgetDrag(
    [$('viewport')],
    () => window.pywebview?.api,
    (x, y) => activeMode === '2d' ? avatar2d.hitTest(x, y) : avatar3d.hitTest(x, y),
  );
  document.addEventListener('contextmenu', event => {
    event.preventDefault();
    const api = window.pywebview?.api;
    if (api?.show_widget_menu) api.show_widget_menu().catch(error => console.error(error));
  });
}

const statusLabels = {
  ready: '已就绪 · 点击开始捕捉',
  starting: '正在启动摄像头与追踪模型…',
  stopping: '正在释放摄像头…',
  tracking: '正在跟随你的动作',
  calibrating: '校准中 · 请正对镜头，保持自然表情',
  'no-face': '未检测到脸部 · 请调整取景',
  error: '捕捉未启动',
};

const petNames = { mint: '薄荷猫耳', rose: '樱花兔耳', blue: '冰蓝机甲' };

const rangeKeys = ['blinkSensitivity', 'sensitivity', 'expression', 'smoothing', 'zoom', 'height'];
const checkboxKeys = ['mirror', 'body', 'hands', 'clothingClearance'];
const radioKeys = ['background', 'idlePose'];

let state = null;
let ready = false;
let activeMode = '3d';
let ws = null;
let connected = false;
let toastTimer = null;
let saveTimer = null;
let modelVersion = null;
let modelLoading = false;
let modelLoadText = '等待加载角色';
let library = null;

// ---------------------------------------------------------------------------
// 舞台浮层（模型加载进度 / 启动 / 校准引导）
// ---------------------------------------------------------------------------
function updateOverlay() {
  if (output) return;
  const overlay = $('stageOverlay');
  const title = $('overlayTitle');
  const detail = $('overlayDetail');
  const progress = $('overlayProgress');
  if (modelLoading && activeMode === '3d') {
    overlay.hidden = false;
    overlay.className = 'stage-overlay';
    title.textContent = '正在加载 3D 角色';
    detail.textContent = state?.avatarName ? state.avatarName.replace(/\.vrm$/i, '') : '请稍候…';
    return;
  }
  progress.hidden = true;
  if (state?.status === 'calibrating') {
    overlay.hidden = false;
    overlay.className = 'stage-overlay is-soft is-calibrating';
    title.textContent = '正在校准姿态';
    detail.textContent = '请正对镜头、睁眼并保持自然表情约 1 秒';
  } else if (state?.status === 'starting') {
    overlay.hidden = false;
    overlay.className = 'stage-overlay is-soft';
    title.textContent = '正在启动捕捉';
    detail.textContent = '初始化摄像头与本地追踪模型…';
  } else {
    overlay.hidden = true;
  }
}

function setLoadProgress(ratio) {
  if (output || !modelLoading) return;
  const progress = $('overlayProgress');
  progress.hidden = false;
  progress.firstElementChild.style.width = `${Math.round(ratio * 100)}%`;
}

// ---------------------------------------------------------------------------
// 3D & 2D 渲染器
// ---------------------------------------------------------------------------
const avatar3d = initAvatar({
  output,
  widget,
  onProgress: setLoadProgress,
  onLoad: text => {
    ready = true;
    modelLoading = false;
    modelLoadText = text;
    document.documentElement.dataset.avatarReady = 'true';
    if (!output) {
      $('modelStatus').textContent = activeMode === '2d' ? '已加载 · 2D 动态伙伴' : text;
      updateOverlay();
    }
  },
  onError: message => {
    modelLoading = false;
    if (!output) updateOverlay();
    notify(message, true);
  },
});

const avatar2d = initAvatar2D({ viewport: $('viewport'), output, widget });
if (widget) {
  installHitMask(
    () => activeMode === '2d' ? avatar2d.hitMask() : avatar3d.hitMask(),
    () => window.pywebview?.api,
  );
}

const avatar = {
  load(url) {
    modelLoading = true;
    if (!output) {
      $('overlayProgress').hidden = true;
      $('overlayProgress').firstElementChild.style.width = '0%';
      updateOverlay();
    }
    avatar3d.load(url);
  },
  setState(next) {
    if (next.testBlink) {
      next = { ...next, rig: { ...next.rig, expressions: { ...next.rig?.expressions, blink: 1, blinkLeft: 1, blinkRight: 1 } } };
    }
    activeMode = next.settings?.avatarMode || '3d';
    $('c').hidden = activeMode === '2d';
    avatar2d.setState(next, activeMode === '2d');
    avatar3d.setState(next);
    if (activeMode === '2d') {
      ready = true;
      document.documentElement.dataset.avatarReady = 'true';
    }
  },
};

// ---------------------------------------------------------------------------
// 通知与接口调用
// ---------------------------------------------------------------------------
function notify(message, error = false) {
  if (widget) {
    if (error) console.error(message);
    return;
  }
  if (output) {
    const el = $('outputError');
    el.textContent = message;
    el.hidden = !error;
    return;
  }
  const toast = $('toast');
  if (!message) { toast.hidden = true; return; }
  toast.classList.toggle('error', error);
  toast.innerHTML = `${icon(error ? 'alert' : 'info')}<span class="toast-text"></span><button type="button" class="toast-close" aria-label="关闭提示">${icon('close')}</button>`;
  toast.querySelector('.toast-text').textContent = message;
  toast.querySelector('.toast-close').onclick = () => { toast.hidden = true; clearTimeout(toastTimer); };
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 9000 : 3200);
}

async function command(action, extra = {}) {
  const response = await fetch('/api/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...extra }),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

// ---------------------------------------------------------------------------
// 滑杆与设置持久化
// ---------------------------------------------------------------------------
const pendingSettings = new Map();
const inFlightSettings = new Set();
let saving = false;

function formatSetting(key, value) {
  if (key === 'smoothing') return `${Math.round(value * 100)}%`;
  if (key === 'height') return Number(value).toFixed(2);
  return `${Number(value).toFixed(2)}×`;
}

function updateRangeUI(el, key, value) {
  const min = Number(el.min), max = Number(el.max);
  const pct = max > min ? ((Number(value) - min) / (max - min)) * 100 : 0;
  el.style.setProperty('--fill', `${Math.max(0, Math.min(100, pct))}%`);
  const out = $(key + 'Value');
  if (out) out.textContent = formatSetting(key, value);
}

function setSaveNote(isSaving) {
  const note = document.querySelector('.sidebar-note');
  if (!note) return;
  note.classList.toggle('is-saving', isSaving);
  note.innerHTML = `${icon('check')}${isSaving ? '正在保存设置…' : '设置自动保存在本机'}`;
}

async function saveSettings() {
  if (saving) return;
  saving = true;
  setSaveNote(true);
  try {
    while (pendingSettings.size) {
      const batch = Object.fromEntries(pendingSettings);
      pendingSettings.clear();
      for (const key of Object.keys(batch)) inFlightSettings.add(key);
      await command('settings', { settings: batch });
      inFlightSettings.clear();
    }
  } catch (e) {
    notify('设置保存失败：' + e.message, true);
  } finally {
    saving = false;
    inFlightSettings.clear();
    setSaveNote(false);
  }
}

function queueSetting(key, value, immediate = false) {
  pendingSettings.set(key, value);
  if (state) {
    state.settings[key] = value;
    avatar.setState(state);
    applyStageClasses(state.settings);
  }
  clearTimeout(saveTimer);
  if (immediate) saveSettings();
  else saveTimer = setTimeout(saveSettings, 160);
}

function applyStageClasses(settings) {
  const stage = $('stage');
  if (!stage || !settings) return;
  stage.classList.toggle('green', settings.background === 'green');
  stage.classList.toggle('transparent', settings.background === 'transparent');
  stage.classList.toggle('mirrored', !!settings.mirror);
  const mirrorBtn = document.querySelector('[data-toggle-setting="mirror"]');
  if (mirrorBtn) mirrorBtn.setAttribute('aria-pressed', String(!!settings.mirror));
}

function setTag(id, text, tone) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = 'tag' + (tone ? ` is-${tone}` : '');
}

function updateConnectionPill() {
  if (output) return;
  const el = $('connection');
  if (!connected) {
    el.textContent = '重连中';
    el.className = 'pill pill-pending';
  } else if (state?.error) {
    el.textContent = '捕捉异常';
    el.className = 'pill pill-error';
  } else if (state?.status === 'tracking') {
    el.textContent = '捕捉中';
    el.className = 'pill pill-live';
  } else {
    el.textContent = '本地服务已连接';
    el.className = 'pill pill-ok';
  }
}

// ---------------------------------------------------------------------------
// 状态渲染
// ---------------------------------------------------------------------------
function update(next) {
  state = next;
  avatar.setState(next);
  if (modelVersion !== next.avatarVersion && next.hasAvatar) {
    modelVersion = next.avatarVersion;
    avatar.load(`/api/avatar?v=${modelVersion}`);
  }
  if (output) return;

  const is2D = activeMode === '2d';
  const displayName = is2D
    ? `2D · ${petNames[next.settings?.petColor] || '猫耳伙伴'}`
    : (next.avatarName || '未命名角色').replace(/\.vrm$/i, '');

  $('avatarName').textContent = next.avatarName;
  $('avatarMonogram').textContent = is2D ? '2D' : 'VRM';
  $('stageMode').textContent = is2D ? '2D' : '3D';
  $('stageAvatarName').textContent = displayName;
  $('empty').hidden = next.hasAvatar || is2D;
  if (is2D) $('modelStatus').textContent = '已加载 · 2D 动态伙伴';
  else if (ready) $('modelStatus').textContent = modelLoadText;

  // 状态条与顶栏指示
  $('status').textContent = next.error || statusLabels[next.status] || next.status;
  const dot = $('statusDot');
  dot.className = 'dot ' + (
    next.error ? 'is-error'
    : next.status === 'tracking' ? 'is-live'
    : next.status === 'starting' || next.status === 'calibrating' || next.status === 'stopping' ? 'is-busy'
    : 'is-ready'
  );
  updateConnectionPill();
  updateOverlay();

  // 帧率与性能遥测
  const stages = next.stageMs || {};
  const camera = next.camera || {};
  const latency = Number(next.inferenceMs ?? 0);
  $('fps').textContent = next.running ? `${next.fps.toFixed(1)} FPS` : '— FPS';
  $('fps').title = `并行推理 ${next.inferenceMs ?? 0} ms；面部 ${stages.face ?? 0} ms / 身体 ${stages.pose ?? 0} ms / 手部 ${stages.hands ?? 0} ms`;
  $('hudFps').replaceChildren(
    document.createTextNode(next.fps.toFixed(1)),
    Object.assign(document.createElement('small'), { textContent: ' FPS' }),
  );
  $('hudLatency').replaceChildren(
    document.createTextNode(next.running ? latency.toFixed(0) : '—'),
    Object.assign(document.createElement('small'), { textContent: ' MS' }),
  );
  $('fpsMeter').style.width = `${Math.min(100, (next.fps / 30) * 100)}%`;
  const latencyMeter = $('latencyMeter');
  latencyMeter.style.width = `${next.running ? Math.min(100, (latency / 100) * 100) : 0}%`;
  latencyMeter.classList.toggle('is-warn', next.running && latency > 60);

  // 闭眼信号双条
  const eye = next.rig?.eyeSignal || {};
  const leftPct = Math.round((eye.closedLeft || 0) * 100);
  const rightPct = Math.round((eye.closedRight || 0) * 100);
  $('eyeSignal').textContent = next.testBlink ? '测试中' : next.running ? `${leftPct}% / ${rightPct}%` : '—';
  $('eyeLeftMeter').style.setProperty('--v', `${next.testBlink ? 100 : next.running ? leftPct : 0}%`);
  $('eyeRightMeter').style.setProperty('--v', `${next.testBlink ? 100 : next.running ? rightPct : 0}%`);
  $('blinkStatus').textContent = next.testBlink
    ? '模型闭眼测试中'
    : next.running ? `闭眼信号：左 ${leftPct}% · 右 ${rightPct}%` : '闭眼测试无需开启摄像头';

  $('trackingInfo').textContent = next.running
    ? `相机 ${camera.width || '—'}×${camera.height || '—'} · ${camera.fps || '—'} FPS；并行处理 ${latency.toFixed(0)} ms；采集后 ${Number(next.processingAgeMs || 0).toFixed(0)} ms`
    : '开启捕捉后显示相机分辨率与处理耗时';

  // 捕捉主按钮与设备选择
  const captureBtn = $('capture');
  if (next.status === 'starting') {
    labelButton(captureBtn, '正在启动…', 'play');
    captureBtn.classList.add('is-busy');
    captureBtn.classList.remove('is-active');
  } else {
    labelButton(captureBtn, next.running ? '停止捕捉' : '开始捕捉', next.running ? 'stop' : 'play');
    captureBtn.classList.toggle('is-active', next.running);
    captureBtn.classList.remove('is-busy');
  }
  $('calibrate').disabled = !next.running;
  $('cameraIndex').disabled = next.running;
  $('cameraIndex').value = String(next.cameraIndex);
  $('avatarFile').disabled = next.running;
  $('importAvatar').disabled = next.running;

  // 追踪标签
  setTag(
    'faceTag',
    `面部 · ${next.status === 'tracking' ? '已跟随' : next.status === 'calibrating' ? '校准中' : next.status === 'no-face' ? '未检测到' : '待机'}`,
    next.status === 'tracking' ? 'on' : next.status === 'calibrating' || next.status === 'no-face' ? 'wait' : '',
  );
  const bodyActive = !!(next.rig?.pose?.leftUpperArm || next.rig?.pose?.rightUpperArm);
  setTag(
    'bodyTag',
    `上半身 · ${next.settings?.body === false ? '已关闭' : bodyActive ? '已跟随' : '待机'}`,
    next.settings?.body === false ? 'off' : bodyActive ? 'on' : '',
  );
  const handActive = !!(next.rig?.hands?.left || next.rig?.hands?.right);
  setTag(
    'handTag',
    `手部 · ${next.settings?.hands === false ? '已关闭' : handActive ? '已跟随' : next.running ? '等待入画' : '待机'}`,
    next.settings?.hands === false ? 'off' : handActive ? 'on' : next.running ? 'wait' : '',
  );

  // 同步设置表单
  for (const key of rangeKeys) {
    const el = $(key);
    if (!el || pendingSettings.has(key) || inFlightSettings.has(key)) continue;
    const value = next.settings[key];
    if (value !== undefined) {
      el.value = value;
      updateRangeUI(el, key, value);
    }
  }
  for (const key of checkboxKeys) {
    const el = $(key);
    if (!el || pendingSettings.has(key) || inFlightSettings.has(key)) continue;
    if (next.settings[key] !== undefined) el.checked = !!next.settings[key];
  }
  for (const key of radioKeys) {
    if (pendingSettings.has(key) || inFlightSettings.has(key)) continue;
    const value = next.settings[key];
    for (const input of document.querySelectorAll(`input[data-setting="${key}"]`)) {
      input.checked = input.value === value;
    }
  }

  // 预设按钮高亮
  const preset = next.settings.hands && next.settings.body ? 'full'
    : next.settings.body ? 'body'
    : !next.settings.hands ? 'chat' : '';
  for (const button of document.querySelectorAll('[data-preset]')) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === preset));
  }

  applyStageClasses(next.settings);
  library?.refresh(next);
  cameraPreview();
}

function cameraPreview() {
  const visible = $('showCamera').checked && state?.running;
  $('cam').hidden = !visible;
  $('cameraPlaceholder').hidden = visible;
  if (visible && !$('cam').hasAttribute('src')) $('cam').src = '/camera?t=' + Date.now();
  if (!visible) $('cam').removeAttribute('src');
}

// ---------------------------------------------------------------------------
// 文件上传（按钮选择 & 拖拽导入共用）
// ---------------------------------------------------------------------------
async function uploadAvatarFile(file) {
  if (!file) return;
  if (state?.running) { notify('捕捉进行中，请先停止捕捉再导入角色。', true); return; }
  if (!file.name.toLowerCase().endsWith('.vrm')) { notify('请选择 .vrm 格式的模型文件', true); return; }
  if (file.size > 100 * 1024 * 1024) { notify('文件超过 100 MB 限制', true); return; }
  try {
    notify('正在导入角色…');
    const response = await fetch('/api/avatar', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Avatar-Name': encodeURIComponent(file.name),
      },
      body: file,
    });
    if (!response.ok) throw new Error(await response.text());
    update(await response.json());
    if (state?.settings?.avatarMode === '2d') {
      update(await command('settings', { settings: { avatarMode: '3d' } }));
    }
    notify('角色已保存，下次启动仍可使用。');
  } catch (error) {
    notify(error.message, true);
  }
}

// ---------------------------------------------------------------------------
// WebSocket 连接与自动重连
// ---------------------------------------------------------------------------
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => {
    connected = true;
    if (!output) updateConnectionPill();
    else notify('', false);
  };
  ws.onmessage = e => {
    try { update(JSON.parse(e.data)); } catch (err) { console.error(err); }
  };
  ws.onclose = () => {
    connected = false;
    avatar.setState({ rig: {}, settings: state?.settings || {} });
    if (!output) {
      updateConnectionPill();
      $('status').textContent = '本地服务未连接，正在重连…';
      $('statusDot').className = 'dot is-error';
    } else {
      notify('本地服务连接已中断，正在重连…', true);
    }
    setTimeout(connect, 1500);
  };
}

// ---------------------------------------------------------------------------
// 控制台交互初始化
// ---------------------------------------------------------------------------
if (!output) {
  hydrateIcons();

  // 区分桌面版与 Web 版
  if (desktop) {
    document.documentElement.classList.add('desktop-mode');
    document.querySelector('.version').textContent = '桌面版';
    document.querySelector('.local-tag').innerHTML = `${icon('pet')}本机运行 · 支持桌面挂件`;
    $('desktopDock').hidden = false;
  } else {
    document.documentElement.classList.add('web-mode');
    document.title = '映身 Web · 虚拟主播工作台';
    document.querySelector('.version').textContent = 'WEB 版';
    $('webHelp').hidden = false;
  }

  // 初始化带图标按钮
  labelButton($('capture'), '开始捕捉', 'play');
  labelButton($('calibrate'), '重新校准', 'target');
  labelButton($('testBlink'), '测试闭眼（1 秒）', 'eye');
  labelButton($('naturalMotion'), '应用自然跟随参数', 'sparkle');
  labelButton($('reset'), '恢复全部默认参数', 'reset');
  labelButton($('copy'), '复制', 'copy');
  labelButton($('openOutput'), '打开纯净输出', 'external');
  labelButton($('desktopPet'), '挂到桌面', 'pet');
  labelButton($('desktopHideConsole'), '仅显示挂件', 'window');
  labelButton($('desktopBackground'), '后台运行', 'tray');

  // 检查器 Tabs（支持键盘方向键、Home、End）
  const tabs = [...document.querySelectorAll('.panel-tabs [role="tab"]')];
  function selectTab(index, focus = false) {
    tabs.forEach((tab, i) => {
      const selected = i === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const pane = $(tab.getAttribute('aria-controls'));
      if (pane) pane.hidden = !selected;
    });
    if (focus) tabs[index].focus();
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => selectTab(i);
    tab.onkeydown = e => {
      let next = i;
      if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (i + tabs.length - 1) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      else return;
      e.preventDefault();
      selectTab(next, true);
    };
  });
  selectTab(0);

  // 桌面原生桥接
  const attachNative = () => {
    if (!window.pywebview?.api) return;
    for (const [id, action] of [
      ['desktopPet', 'open_widget'],
      ['desktopHideConsole', 'collapse_console'],
      ['desktopBackground', 'run_background'],
    ]) {
      const button = $(id);
      button.disabled = false;
      button.onclick = async () => {
        try { await window.pywebview.api[action](); }
        catch (e) { notify('桌面挂件操作失败：' + e.message, true); }
      };
    }
  };
  window.addEventListener('pywebviewready', attachNative);
  attachNative();

  // 角色库
  library = installModelLibrary({ command, update, notify, getState: () => state });

  // 导入按钮 & 拖拽导入
  $('importAvatar').onclick = () => $('avatarFile').click();
  $('avatarFile').onchange = async e => {
    await uploadAvatarFile(e.target.files[0]);
    e.target.value = '';
  };

  const stage = $('stage');
  let dragDepth = 0;
  stage.addEventListener('dragenter', e => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      dragDepth++;
      stage.classList.add('is-dragover');
    }
  });
  stage.addEventListener('dragover', e => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  });
  stage.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) stage.classList.remove('is-dragover');
  });
  stage.addEventListener('drop', async e => {
    e.preventDefault();
    dragDepth = 0;
    stage.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) await uploadAvatarFile(file);
  });

  // 全屏预览（按钮 + F 键）
  const fsBtn = $('fullscreen');
  if (!document.fullscreenEnabled) {
    fsBtn.disabled = true;
    fsBtn.title = '当前浏览器不支持全屏';
  }
  async function toggleFullscreen() {
    if (!document.fullscreenEnabled) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stage.requestFullscreen();
    } catch {
      notify('全屏未开启，请检查浏览器权限', true);
    }
  }
  fsBtn.onclick = toggleFullscreen;
  document.addEventListener('fullscreenchange', () => {
    const active = !!document.fullscreenElement;
    fsBtn.innerHTML = icon(active ? 'shrink' : 'expand');
    fsBtn.title = active ? '退出全屏（F）' : '全屏预览（F）';
    fsBtn.setAttribute('aria-pressed', String(active));
  });
  document.addEventListener('keydown', e => {
    if (e.key.toLowerCase() !== 'f' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '')) return;
    e.preventDefault();
    toggleFullscreen();
  });

  // 舞台镜像快捷按钮
  document.querySelector('[data-toggle-setting="mirror"]').onclick = () => {
    const checkbox = $('mirror');
    checkbox.checked = !checkbox.checked;
    queueSetting('mirror', checkbox.checked, true);
  };

  // 更多菜单外部点击关闭
  const moreMenu = $('moreMenu');
  document.addEventListener('click', e => {
    if (moreMenu.open && !moreMenu.contains(e.target)) moreMenu.open = false;
  });

  // 捕捉控制
  $('capture').onclick = async () => {
    const button = $('capture');
    button.disabled = true;
    try {
      if (!ready && !state?.running) throw new Error('请等待角色加载完成');
      update(await command(state?.running ? 'stop' : 'start', { cameraIndex: Number($('cameraIndex').value) }));
    } catch (e) {
      notify(e.message, true);
    } finally {
      button.disabled = false;
    }
  };
  $('calibrate').onclick = async () => {
    try {
      await command('calibrate');
      notify('请正对镜头、睁眼并保持自然表情约 1 秒。');
    } catch (e) { notify(e.message, true); }
  };
  $('testBlink').onclick = async () => {
    moreMenu.open = false;
    try {
      await command('test-blink');
      notify('正在测试模型闭眼。若角色能闭眼，说明模型通道可用。');
    } catch (e) { notify(e.message, true); }
  };
  $('naturalMotion').onclick = async () => {
    moreMenu.open = false;
    try {
      await command('settings', { settings: { body: true, hands: true, smoothing: 0.4, sensitivity: 1, expression: 1.2 } });
      notify('已应用自然跟随参数：平滑 40%，上半身与手部追踪已开启。');
    } catch (e) { notify(e.message, true); }
  };

  // 捕捉模式预设
  for (const button of document.querySelectorAll('[data-preset]')) {
    button.onclick = async () => {
      try {
        const preset = button.dataset.preset;
        const settings = preset === 'chat'
          ? { body: false, hands: false, smoothing: 0.4 }
          : preset === 'body'
          ? { body: true, hands: false, smoothing: 0.55 }
          : { body: true, hands: true, smoothing: 0.55 };
        await command('settings', { settings });
        notify('已切换到「' + button.textContent.trim() + '」模式');
      } catch (e) { notify(e.message, true); }
    };
  }

  // 滑杆监听 + 双击数值单项复位
  for (const key of rangeKeys) {
    const el = $(key);
    updateRangeUI(el, key, el.value);
    el.addEventListener('input', () => {
      const value = Number(el.value);
      updateRangeUI(el, key, value);
      queueSetting(key, value);
    });
    const out = $(key + 'Value');
    if (out && el.dataset.default !== undefined) {
      out.title = '双击恢复默认';
      out.ondblclick = () => {
        const def = Number(el.dataset.default);
        el.value = def;
        updateRangeUI(el, key, def);
        queueSetting(key, def, true);
        notify('已恢复默认值');
      };
    }
  }

  // 开关监听
  for (const key of checkboxKeys) {
    const el = $(key);
    el.addEventListener('input', () => queueSetting(key, el.checked, true));
  }

  // 单选分段控件监听（背景双向同步、待机动作）
  for (const input of document.querySelectorAll('input[data-setting]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const key = input.dataset.setting;
      const value = input.value;
      for (const peer of document.querySelectorAll(`input[data-setting="${key}"]`)) {
        peer.checked = peer.value === value;
      }
      queueSetting(key, value, true);
    });
  }

  // 恢复默认参数
  $('reset').onclick = () => {
    const defaults = {
      blinkSensitivity: 1, sensitivity: 1, expression: 1.3, smoothing: 0.55,
      zoom: 1, height: 0, background: 'studio', mirror: false,
      body: true, hands: true, clothingClearance: true,
    };
    for (const [key, value] of Object.entries(defaults)) pendingSettings.set(key, value);
    saveSettings();
    notify('已恢复全部默认参数');
  };

  // OBS 输出地址与一键复制
  const obsUrl = $('obsUrl');
  obsUrl.value = new URL('/output', location.origin).href;
  obsUrl.onclick = () => obsUrl.select();
  let copyTimer = null;
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(obsUrl.value);
      labelButton($('copy'), '已复制', 'check');
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => labelButton($('copy'), '复制', 'copy'), 1800);
      notify('OBS 地址已复制。浏览器来源设为 1280 × 720。');
    } catch {
      obsUrl.select();
      notify('请复制选中的 OBS 地址：' + obsUrl.value);
    }
  };

  $('showCamera').onchange = cameraPreview;
}

fetch('/api/state')
  .then(r => { if (!r.ok) throw new Error('本地服务不可用'); return r.json(); })
  .then(update)
  .catch(e => notify(e.message, true));
connect();
