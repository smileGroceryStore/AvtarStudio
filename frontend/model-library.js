import { icon } from './icons.js';

// 内置角色：3D 为 VRM 文件，2D 为原创 SVG 造型（color 对应 petColor）。
export const models = [
  {id:'a',name:'3D · 清新学院 · A',title:'清新学院',sub:'VRoid 示例 A',file:'AvatarSample_A.vrm',thumb:'linear-gradient(135deg,#4f8fb8,#2b4f6e)'},
  {id:'b',name:'3D · 星饰少女 · B',title:'星饰少女',sub:'VRoid 示例 B',file:'AvatarSample_B.vrm',thumb:'linear-gradient(135deg,#b07ab8,#5a3a6e)'},
  {id:'c',name:'3D · 黑发少年 · C',title:'黑发少年',sub:'VRoid 示例 C',file:'AvatarSample_C.vrm',thumb:'linear-gradient(135deg,#59667a,#2a313d)'},
  {id:'sample',name:'3D · 银发休闲',title:'银发休闲',sub:'52 表情绑定',file:'sample.vrm',thumb:'linear-gradient(135deg,#8d9bab,#4a5563)'},
  {id:'darkness',name:'3D · 暗色街头 · Darkness Shibu',title:'暗色街头',sub:'Darkness Shibu',file:'Darkness_Shibu.vrm',thumb:'linear-gradient(135deg,#5b4a6b,#231c2b)'},
  {id:'fumiriya',name:'3D · 金发衬衫 · Fumiriya',title:'金发衬衫',sub:'Sakurada Fumiriya',file:'Sakurada_Fumiriya.vrm',thumb:'linear-gradient(135deg,#c9a45a,#6d5427)'},
  {id:'unitychan',name:'3D · Unity Chan · 科幻运动',title:'Unity Chan',sub:'科幻运动',file:'UnityChan.vrm',thumb:'linear-gradient(135deg,#e07b7b,#7a3340)'},
  {id:'cat',name:'2D · 薄荷猫耳',title:'薄荷猫耳',sub:'2D 动态伙伴',color:'mint',thumb:'linear-gradient(135deg,#79d8c1,#2f7c6b)'},
  {id:'bunny',name:'2D · 樱花兔耳',title:'樱花兔耳',sub:'2D 动态伙伴',color:'rose',thumb:'linear-gradient(135deg,#efadca,#9a4f72)'},
  {id:'cyber',name:'2D · 冰蓝机甲',title:'冰蓝机甲',sub:'2D 动态伙伴',color:'blue',thumb:'linear-gradient(135deg,#93c5fd,#3b5f9a)'},
];

const kindOf = model => model.color ? '2d' : model.personal ? 'personal' : '3d';

/** 当前状态对应的角色 id；未匹配（如手动导入的皮套）返回 null。 */
export function activeModelId(list, state) {
  if (!state?.settings) return null;
  if (state.settings.avatarMode === '2d') return list.find(m => m.color === state.settings.petColor)?.id ?? null;
  return list.find(m => m.file && `${m.name}.vrm` === state.avatarName)?.id ?? null;
}

export function installModelLibrary({command, update, notify, getState}) {
  const grid = document.getElementById('modelLibrary');
  const label = document.getElementById('modelLibraryLabel');
  const filterBar = document.getElementById('libraryFilter');
  const lock = document.getElementById('libraryLock');
  const available = models.map(m => ({...m}));
  let filter = 'all', loadingId = null, lastKey = '';

  function card(model) {
    const kind = kindOf(model);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'model-card';
    button.dataset.model = model.id;
    button.dataset.kind = kind;
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', 'false');
    button.title = model.notice ? `${model.name}\n${model.notice}` : model.name;
    const title = model.title || model.name.replace(/^(3D|2D)\s*·\s*/, '');
    const glyph = model.color ? icon('palette') : `<b>${[...title][0]}</b>`;
    button.innerHTML = `<span class="model-thumb" style="--thumb:${model.thumb || 'linear-gradient(135deg,#3f6f6a,#1f3633)'}">${glyph}<span class="model-badge">${kind === '2d' ? '2D' : kind === 'personal' ? '我的' : '3D'}</span><span class="model-check">${icon('check')}</span></span><span class="model-info"><strong></strong><small></small></span>`;
    button.querySelector('strong').textContent = title;
    button.querySelector('small').textContent = model.sub || model.notice || (kind === 'personal' ? '本机角色库' : 'VRM');
    button.onclick = () => apply(model, button);
    return button;
  }

  function render() {
    grid.replaceChildren(...available.map(card));
    label.innerHTML = `角色库<small>${available.length} 款</small>`;
    filterBar.querySelector('[data-filter=personal]').hidden = !available.some(m => m.personal);
    applyFilter();
    refresh(getState(), true);
  }

  function applyFilter() {
    for (const b of filterBar.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
    for (const c of grid.children) c.hidden = filter !== 'all' && c.dataset.kind !== filter;
  }
  filterBar.onclick = event => {
    const b = event.target.closest('[data-filter]');
    if (b) { filter = b.dataset.filter; applyFilter(); }
  };

  async function apply(model, button) {
    const state = getState();
    if (state?.running) { notify('捕捉进行中，请先停止捕捉再切换角色。', true); return; }
    if (loadingId) return;
    if (activeModelId(available, state) === model.id) return;
    loadingId = model.id; button.classList.add('is-loading'); refresh(getState(), true);
    try {
      if (model.file) {
        if (`${model.name}.vrm` === state?.avatarName) {
          // 同一个 VRM 已在服务端，只需切回 3D，无需重新上传。
          update(await command('settings', {settings: {avatarMode: '3d'}}));
        } else {
          const asset = await fetch(model.assetUrl || '/assets/models/' + model.file);
          if (!asset.ok) throw new Error('模型文件读取失败');
          const response = await fetch('/api/avatar', {method: 'POST', headers: {'Content-Type': 'application/octet-stream', 'X-Avatar-Name': encodeURIComponent(model.name + '.vrm')}, body: await asset.blob()});
          if (!response.ok) throw new Error(await response.text());
          update(await response.json());
          update(await command('settings', {settings: {avatarMode: '3d'}}));
        }
      } else {
        update(await command('settings', {settings: {avatarMode: '2d', petColor: model.color}}));
      }
      notify('已切换：' + (model.title || model.name) + (model.notice ? ' · ' + model.notice : ''));
    } catch (error) {
      notify('切换失败：' + error.message, true);
    } finally {
      loadingId = null; button.classList.remove('is-loading'); refresh(getState(), true);
    }
  }

  /** 根据最新状态同步选中项与可用性（仅在变化时写 DOM）。 */
  function refresh(state, force = false) {
    const active = activeModelId(available, state);
    const running = !!state?.running;
    const key = `${active}|${running}|${loadingId}`;
    if (!force && key === lastKey) return;
    lastKey = key;
    lock.hidden = !running;
    for (const c of grid.children) {
      c.setAttribute('aria-selected', String(c.dataset.model === active));
      c.disabled = running || (!!loadingId && c.dataset.model !== loadingId);
    }
  }

  render();
  fetch('/api/library').then(r => r.ok ? r.json() : []).then(list => {
    if (!Array.isArray(list) || !list.length) return;
    for (const m of list) available.push({...m, personal: true, title: m.name, sub: m.notice || '本机角色库', thumb: 'linear-gradient(135deg,#3f7f74,#1d3a35)'});
    render();
  }).catch(error => console.warn('个人角色库读取失败', error));

  return {refresh, models: available};
}
