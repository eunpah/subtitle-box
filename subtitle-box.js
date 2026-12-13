// 자막상자: 漫播·猫耳FM 큰 자막 + 번역 + 병음 오버레이
// build.py 가 이 파일을 북마클릿(install.html)으로 변환합니다. 수정 후 python3 build.py 를 다시 실행하세요.
// 다시 누르면 닫힙니다(토글).
(async () => {
  const HOST_ID = 'manbo-sub-overlay';
  const prev = document.getElementById(HOST_ID);
  if (prev) { prev.__cleanup && prev.__cleanup(); prev.remove(); return; }

  /* ---------- 저장소 (이 브라우저에만 저장) ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  const trKey = (cid) => 'manboSubTr:' + cid;

  /* ---------- LRC 처리 ---------- */
  const TS = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
  function parseLrc(text) {
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      const stamps = [...line.matchAll(TS)];
      if (!stamps.length) continue;
      const body = line.replace(TS, '').trim();
      for (const m of stamps) out.push({ t: +m[1] * 60 + parseFloat(m[2]), text: body });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  const keyOf = (t) => t.toFixed(2);

  // 번역 붙이기: [시간]이 있으면 시간으로, 없으면(그냥 텍스트) 줄 순서로 맞춤
  function applyTranslation(lines, trText) {
    lines.forEach((l) => { l.tr = ''; });
    if (!trText) return 0;
    const spoken = lines.filter((l) => l.text);
    const timed = parseLrc(trText);
    if (timed.length) {
      const map = new Map(timed.filter((x) => x.text).map((x) => [keyOf(x.t), x.text]));
      let hit = 0;
      spoken.forEach((l) => { const v = map.get(keyOf(l.t)); if (v) { l.tr = v; hit++; } });
      const trs = timed.filter((x) => x.text).map((x) => x.text);
      // 번역이 거의 전체인데 시간이 대부분 안 맞으면(시간이 바뀐 경우) 순서로 맞춤
      if (hit < spoken.length * 0.5 && trs.length >= spoken.length * 0.8) {
        spoken.forEach((l, i) => { l.tr = trs[i] || ''; });
        return Math.min(trs.length, spoken.length);
      }
      return hit;
    }
    const trs = trText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    spoken.forEach((l, i) => { l.tr = trs[i] || ''; });
    return Math.min(trs.length, spoken.length);
  }

  /* ---------- 사이트 구분: 漫播 / 猫耳FM(missevan) ---------- */
  const MISSEVAN = /(^|\.)missevan\.com$/.test(location.hostname);

  // 猫耳FM 재생기는 화면에 붙어 있지 않아서 찾을 수 없음 →
  // 재생기가 자기 재생 시간을 읽거나 재생/정지할 때 그 재생기를 붙잡아 둠 (상자를 닫으면 원래대로)
  let hookedMedia = null;
  const MP = HTMLMediaElement.prototype;
  const ctDesc = Object.getOwnPropertyDescriptor(MP, 'currentTime');
  const origPlay = MP.play, origPause = MP.pause;
  function hookMedia() {
    Object.defineProperty(MP, 'currentTime', {
      configurable: true, enumerable: ctDesc.enumerable,
      get() { hookedMedia = this; return ctDesc.get.call(this); },
      set(v) { hookedMedia = this; ctDesc.set.call(this, v); },
    });
    MP.play = function () { hookedMedia = this; return origPlay.apply(this, arguments); };
    MP.pause = function () { hookedMedia = this; return origPause.apply(this, arguments); };
  }
  function unhookMedia() { Object.defineProperty(MP, 'currentTime', ctDesc); MP.play = origPlay; MP.pause = origPause; }
  if (MISSEVAN) hookMedia();

  const lrcTime = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return '[' + String(m).padStart(2, '0') + ':' + s.toFixed(2).padStart(5, '0') + ']'; };
  // [{t, end?, text}] → LRC 글 (끝나는 시간이 있으면 빈 줄로 표시 → 대사가 끝나면 자막도 사라짐)
  function toLrc(items) {
    items.sort((a, b) => a.t - b.t);
    const out = [];
    items.forEach((it, i) => {
      out.push(lrcTime(it.t) + it.text);
      const next = items[i + 1];
      if (it.end != null && (!next || next.t - it.end > 0.05)) out.push(lrcTime(it.end));
    });
    return out.join('\n');
  }

  // 猫耳FM: 공식 자막 파일(subtitle_url)이 있으면 그것, 없으면 자막팀이 올린 화면 아래 고정 탄막
  async function loadMissevan() {
    const q = new URLSearchParams(location.search);
    const id = q.get('id') || (location.pathname.match(/\/sound\/(\d+)/) || [])[1];
    if (!id) throw new Error('회차를 찾지 못했어요. 회차 재생 페이지에서 눌러 주세요.');
    const snd = (await (await fetch('/sound/getsound?soundid=' + id)).json()).info.sound;
    let items = [], source = '';
    if (snd.subtitle_url) {
      const subs = await (await fetch(snd.subtitle_url)).json();
      items = subs.map((s) => ({ t: s.start_time / 1000, end: s.end_time / 1000, text: (s.role ? s.role + '：' : '') + String(s.content || '').trim() }));
      source = '공식 자막';
    } else {
      const xml = await (await fetch('/x/sound/danmaku/list?sound_id=' + id + '&opaque_ctx=' + encodeURIComponent(snd.opaque_ctx || ''))).text();
      const ds = [...new DOMParser().parseFromString(xml, 'text/xml').querySelectorAll('d')].map((d) => {
        const p = (d.getAttribute('p') || '').split(',');
        return { t: +p[0], mode: +p[1], user: p[6], text: (d.textContent || '').trim() };
      }).filter((d) => d.mode === 4 && d.text);
      // 아래 고정 탄막을 여러 개(5개 이상) 올린 계정 = 자막팀. 한두 개 올린 일반 사용자는 제외
      const cnt = {}; ds.forEach((d) => { cnt[d.user] = (cnt[d.user] || 0) + 1; });
      const seen = new Set();
      items = ds.filter((d) => cnt[d.user] >= 5).filter((d) => { const k = d.t.toFixed(2) + d.text; if (seen.has(k)) return false; seen.add(k); return true; })
        .map((d) => ({ t: d.t, text: d.text }));
      // 탄막 자막은 끝나는 시간이 없음 → 다음 대사까지, 단 다음 대사가 멀면 6초 뒤에 지움
      items.sort((a, b) => a.t - b.t).forEach((it, i) => { const n = items[i + 1]; if (!n || n.t - it.t > 6) it.end = it.t + 6; });
      source = '탄막 자막';
    }
    const raw = items.length ? toLrc(items) : '';
    return { id, cid: 'mv:' + id, title: snd.soundstr || '', source, raw, lines: parseLrc(raw) };
  }

  /* ---------- 현재 회차 찾기 (漫播) ---------- */
  async function currentIds() {
    const q = new URLSearchParams(location.search);
    if (q.get('_specific_parameter') && window.cryptoUtils) {
      const r = await window.cryptoUtils.handleUrl(location.href);
      return { id: r.id, cid: r.collectId };
    }
    return { id: q.get('id'), cid: q.get('collectId') };
  }
  async function api(path) {
    const j = await (await fetch('/web_manbo/' + path)).json();
    if (j.code !== 200) throw new Error(j.msg || 'API 오류');
    return j.data;
  }
  async function loadEpisode() {
    if (MISSEVAN) return loadMissevan();
    let { id, cid } = await currentIds();
    if (!cid && id) {
      const d = await api('dramaDetail?dramaId=' + id);
      const first = (d.setRespList || []).find((s) => s.setLrcUrl);
      cid = first && first.setIdStr;
    }
    if (!cid) throw new Error('회차를 찾지 못했어요. 회차를 하나 선택한 뒤 다시 눌러 주세요.');
    const set = await api('dramaSetDetail?dramaSetId=' + cid);
    const raw = set.setLrcUrl ? await (await fetch(set.setLrcUrl)).text() : '';
    return { id, cid, title: set.setTitle || '', raw, lines: parseLrc(raw) };
  }

  /* ---------- 병음 (pinyin-pro 라이브러리를 인터넷에서 불러와 자동 생성) ---------- */
  const PY_URL = 'https://cdn.jsdelivr.net/npm/pinyin-pro@3.29.5/dist/index.js';
  let py = window.pinyinPro || null, pyState = py ? 'ok' : 'loading';
  function loadPinyin(done) {
    if (py) return done();
    const s = document.createElement('script');
    const amd = window.define; window.define = undefined; // 페이지에 AMD 로더가 있어도 전역으로 불러오도록
    s.src = PY_URL;
    s.onload = () => { window.define = amd; py = window.pinyinPro || null; pyState = py ? 'ok' : 'fail'; done(); };
    s.onerror = () => { window.define = amd; pyState = 'fail'; done(); };
    document.head.appendChild(s);
  }
  // 한 줄 → [[글자, 병음 또는 null], ...] (문장 단위로 변환해야 다음자를 문맥으로 고름)
  function pyParts(text) {
    try {
      const all = py.pinyin(text, { type: 'all' });
      if (Array.isArray(all) && all.length && typeof all[0] === 'object') return all.map((x) => [x.origin, x.isZh ? x.pinyin : null]);
    } catch (e) {}
    const chars = [...text], arr = py.pinyin(text, { type: 'array' });
    return chars.map((c, i) => [c, /\p{Script=Han}/u.test(c) ? arr[i] : null]);
  }

  /* ---------- UI ---------- */
  const host = document.createElement('div');
  host.id = HOST_ID;
  // 너비: 노트북에서는 960px, 큰 화면(아이맥 등)에서는 창의 60%까지 넓어지되 1400px에서 멈춤
  host.style.cssText = 'position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%);width:min(96vw, max(960px, 60vw), 1400px);';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font-family: -apple-system, "PingFang SC", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }
  .panel { position: relative; background: #25252a; /* 불투명: 뒤 화면을 어둡게 해도 상자 색이 그대로 (예전 반투명이 흰 페이지 위에서 보이던 색) */ color: #f2f2f2; border-radius: 14px; box-shadow: 0 8px 32px rgba(0,0,0,.45); border: 1px solid rgba(255,255,255,.08); }
  .bar { border-radius: 14px 14px 0 0; position: relative; display: flex; align-items: center; gap: 6px; padding: 8px 10px; background: rgba(255,255,255,.06); user-select: none; }
  .grp { display: flex; gap: 4px; margin-left: 8px; }
  .pill { display: none; margin: 0 auto; width: max-content; padding: 7px 16px; border-radius: 99px; background: rgba(18,18,24,.92); border: 1px solid rgba(255,255,255,.12); box-shadow: 0 4px 16px rgba(0,0,0,.4); }
  .folded .panel { display: none; }
  .folded .pill { display: block; }
  .dd { position: relative; }
  .menu, .pop { position: absolute; right: 0; top: calc(100% + 4px); z-index: 3; display: none; padding: 4px; background: #26262f; border: 1px solid rgba(255,255,255,.14); border-radius: 10px; box-shadow: 0 6px 20px rgba(0,0,0,.4); }
  .menu { right: 10px; min-width: 190px; }
  .pop { min-width: 84px; }
  .pop.up { top: auto; bottom: calc(100% + 4px); right: auto; left: 50%; transform: translateX(-50%); }
  /* 글자 크기 목록: 상자가 화면 아래에 있어서 위로 열고, 길면 스크롤 */
  .pop.upr { top: auto; bottom: calc(100% + 4px); min-width: 150px; }
  .pop .h { font-size: 12px; color: #999; padding: 6px 10px 2px; }
  .pop hr { border: 0; border-top: 1px solid rgba(255,255,255,.12); margin: 4px 6px; }
  .pop .note { color: #888; font-size: 11px; margin-left: 4px; }
  .menu.show, .pop.show { display: block; }
  .menu button, .pop button { display: block; width: 100%; padding: 7px 10px; background: transparent; }
  .menu button:hover, .pop button:hover { background: rgba(255,255,255,.1); }
  .pop button.cur { color: #bff0cf; }
  .pop button.cur::after { content: ' ✓'; }
  .menu .danger { color: #ff9b9b; }
  .title { flex: 1; min-width: 0; font-size: 13px; color: #bbb; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  button { all: unset; cursor: pointer; font-size: 13px; padding: 4px 9px; border-radius: 7px; background: rgba(255,255,255,.1); color: #eee; white-space: nowrap; }
  button:hover { background: rgba(255,255,255,.2); }
  button.primary { background: #8a5cf6; }
  button.on { background: #2b5a3c; color: #bff0cf; }
  button.dim { opacity: .45; }
  button.wait { box-shadow: inset 0 0 0 1px #8a5cf6; color: #d9ccff; }
  /* ☀/☾ 은 글자 폭이 달라서 폭을 고정 → 눌러도 옆 버튼이 움직이지 않음 */
  #dim { display: inline-block; width: 1em; text-align: center; }
  .stage { padding: 14px 20px 18px; text-align: center; }
  .ctx { color: #8d8d99; font-size: calc(var(--fs) * .5); min-height: 1.4em; line-height: 1.4; }
  .zh { font-size: var(--fs); line-height: 1.35; font-weight: 600; margin: 6px 0 2px; min-height: 1.35em; }
  /* 두 줄로 넘어갈 때 마지막 한두 글자만 떨어지지 않게 줄 길이를 고르게 나눔 */
  .zh, .ko { text-wrap: balance; }
  /* 병음: 글자마다 [병음 / 한자]를 위아래로 쌓음. .p 의 margin-bottom 이 병음-한자 간격 */
  .zh.py { line-height: 1.2; }
  /* 병음이 켜져 있으면 대사가 없을 때도 병음+한자 한 줄 높이를 비워 둠 → 상자가 출렁이지 않음 */
  .py-on .zh { min-height: var(--pyh, 2.05em); }
  .cc { display: inline-flex; flex-direction: column; align-items: center; vertical-align: bottom; padding-top: .3em; }
  .nb { display: inline-flex; align-items: flex-end; vertical-align: bottom; white-space: nowrap; }
  .cc .p { font-size: .42em; line-height: 1; font-weight: 400; color: #c7c0ea; margin-bottom: .25em; padding: 0 .12em; white-space: nowrap; }
  .ko { font-size: calc(var(--fs) * var(--ko, .85)); line-height: 1.35; color: #ffd27a; min-height: 1.35em; margin-bottom: 6px; }
  .hide-ko .ko, .hide-ko .row .k { display: none; }
  /* 목록은 상자 위에 떠서 열림 → 상자와 버튼 위치가 안 바뀜 */
  .list { position: absolute; left: 0; right: 0; bottom: calc(100% + 6px); z-index: 1; overflow: auto; display: none; background: rgba(18,18,24,.96); border: 1px solid rgba(255,255,255,.12); border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,.45); }
  .list.below { bottom: auto; top: calc(100% + 6px); }
  /* 단축키 안내 카드: 목록처럼 상자 위에 떠서 열림 */
  .keys { position: absolute; right: 12px; bottom: calc(100% + 6px); z-index: 2; display: none; padding: 10px 14px 12px; background: rgba(18,18,24,.97); border: 1px solid rgba(255,255,255,.14); border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,.45); font-size: 13px; color: #ddd; }
  .keys.show { display: block; }
  .keys .kh { display: flex; justify-content: space-between; align-items: center; gap: 24px; margin-bottom: 6px; color: #bbb; font-weight: 600; }
  .keys .kh button { padding: 2px 8px; }
  .keys table { border-collapse: collapse; }
  .keys td { padding: 4px 0; vertical-align: middle; }
  .keys td:first-child { padding-right: 18px; white-space: nowrap; color: #999; }
  kbd { display: inline-block; min-width: 1.6em; text-align: center; padding: 1px 6px; border-radius: 5px; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.2); font: 12px -apple-system, sans-serif; color: #eee; }
  .list.show { display: block; }
  /* 북마크: 아랫줄 별(좋아요)·물음표(궁금해요) 아이콘(담으면 색이 채워짐) + 상자 위에 뜨는 북마크 목록 */
  .bmb { padding: 4px 9px; }
  .bmb svg { width: 15px; height: 15px; display: block; }
  .ico .o { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linejoin: round; }
  .ico .q { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
  .ico .d { fill: currentColor; }
  #bm.saved, .bml .mk.like.on { color: #ffcf5a; }
  #bmq.saved, .bml .mk.ask.on { color: #7cc4ff; }
  #bm.saved { background: rgba(255,207,90,.18); }
  #bmq.saved { background: rgba(124,196,255,.18); }
  .saved .ico .o, .on .ico .o { fill: currentColor; }
  .saved .ico .q, .on .ico .q { stroke: #16161c; }
  .saved .ico .d, .on .ico .d { fill: #16161c; }
  .bml { position: absolute; left: 0; right: 0; bottom: calc(100% + 6px); z-index: 2; display: none; overflow: auto; background: rgba(18,18,24,.97); border: 1px solid rgba(255,255,255,.12); border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,.45); }
  .bml.show { display: block; }
  .bml.below { bottom: auto; top: calc(100% + 6px); }
  .bml .sh { position: sticky; top: 0; display: flex; align-items: center; gap: 6px; padding: 8px 12px; background: #1d1d25; border-bottom: 1px solid rgba(255,255,255,.08); font-size: 13px; color: #bbb; }
  .bml .sh .t { flex: 1; font-weight: 600; }
  .bml .ep { padding: 8px 12px 2px; font-size: 12px; color: #9a92c9; }
  .bml .ep .o { color: #777; margin-left: 6px; }
  .bml .it { display: grid; grid-template-columns: 52px 1fr 52px 24px; gap: 8px; padding: 6px 12px; font-size: 15px; line-height: 1.45; cursor: pointer; }
  .bml .it:hover { background: rgba(255,255,255,.06); }
  .bml .tm { color: #888; font-size: 12px; padding-top: 3px; font-variant-numeric: tabular-nums; }
  .bml .py2 { color: #a49fc4; font-size: 12px; }
  .bml .k { color: #ffd27a; font-size: 14px; }
  .bml .mks { display: flex; gap: 4px; padding-top: 2px; }
  .bml .mk { width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; border-radius: 6px; color: #555; }
  .bml .mk:hover { background: rgba(255,255,255,.1); color: #aaa; }
  .bml .mk svg { width: 14px; height: 14px; }
  .bml .x { color: #777; text-align: center; padding-top: 2px; }
  .bml .x:hover { color: #ff9b9b; }
  .bml .note { padding: 8px 12px 10px; font-size: 12px; color: #777; border-top: 1px solid rgba(255,255,255,.06); }
  .bml .empty { padding: 16px 12px; font-size: 13px; color: #999; }
  .row { display: grid; grid-template-columns: 52px 1fr; gap: 8px; padding: 6px 12px; cursor: pointer; font-size: 15px; line-height: 1.4; }
  .row:hover { background: rgba(255,255,255,.06); }
  .row.cur { background: rgba(138,92,246,.28); }
  .row .t { color: #888; font-size: 12px; padding-top: 2px; font-variant-numeric: tabular-nums; }
  .row .k { color: #ffd27a; }
  .tr { display: none; border-top: 1px solid rgba(255,255,255,.08); padding: 10px 12px; }
  .tr.show { display: block; }
  .tr p { margin: 0 0 8px; font-size: 13px; color: #bbb; line-height: 1.5; }
  textarea { width: 100%; height: 140px; background: #0d0d12; color: #eee; border: 1px solid #333; border-radius: 8px; padding: 8px; font-size: 13px; resize: vertical; }
  .btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .msg { font-size: 12px; color: #9fd9b0; margin-top: 6px; min-height: 1em; white-space: pre-line; }
  .ctrl { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px; padding: 8px 10px; border-top: 1px solid rgba(255,255,255,.08); }
  .ctrl .play { min-width: 44px; text-align: center; font-size: 15px; }
  .time { font-size: 12px; color: #999; font-variant-numeric: tabular-nums; margin-left: 6px; }
</style>
<div id="wrap">
<div class="panel">
  <div class="bar" id="bar">
    <span class="title" id="title">불러오는 중…</span>
    <span class="grp">
      <span class="dd"><button id="fsBtn" title="글자 크기">가 100%</button><div class="pop upr" id="fsPop"></div></span>
    </span>
    <span class="grp">
      <button id="togglePy" title="병음 (P)">병음</button>
      <button id="toggleKo" title="번역 (T)">번역</button>
    </span>
    <span class="grp">
      <button id="toggleList" title="전체 대사 목록 열기/닫기">목록</button>
      <button id="more" title="더보기">⋯</button>
      <button id="dim" title="뒤 화면 어둡게 (D)">☀</button>
      <button id="center" title="가운데로 옮기기 (M)">↕</button>
      <button id="full" title="전체화면 (F)">⛶</button>
      <button id="fold" title="아래로 접기">접기</button>
      <button id="close" title="닫기">✕</button>
    </span>
    <div class="menu" id="menu">
      <button id="showBm">북마크 목록</button>
      <button id="toggleTr">번역 넣기…</button>
      <button id="dlLrc">원문 LRC 다운로드</button>
      <button id="widthBtn">상자 너비: 보통</button>
      <button id="showKeys">단축키 보기</button>
      <button id="clearTr" class="danger">이 회차 번역 지우기</button>
    </div>
  </div>
  <div class="stage">
    <div class="ctx" id="prev"></div>
    <div class="zh" id="zh"></div>
    <div class="ko" id="ko"></div>
    <div class="ctx" id="next"></div>
  </div>
  <div class="ctrl">
    <button id="prevLine" title="이전 대사 (←) — 대사 중간이면 그 대사 처음으로">⏮ 이전</button>
    <button id="back5" title="5초 뒤로 (Shift+←)">−5초</button>
    <button id="play" class="primary play" title="재생 / 일시정지 (Space)">▶</button>
    <button id="fwd5" title="5초 앞으로 (Shift+→)">+5초</button>
    <button id="nextLine" title="다음 대사 (→)">다음 ⏭</button>
    <button id="loop" title="지금 대사만 계속 반복 (R)">한 줄 반복</button>
    <button id="ab" title="누른 지점을 A, 다시 누른 지점을 B로 정해 그 사이를 반복, 한 번 더 누르면 해제 (B)">A-B 반복</button>
    <button id="bm" class="bmb" title="좋아요 — 지금 대사 담기 (S)"><svg class="ico" viewBox="0 0 18 18"><path class="o" d="M9 1.6l2.25 4.6 5.05.73-3.65 3.56.86 5.03L9 13.15l-4.51 2.37.86-5.03L1.7 6.93l5.05-.73z"/></svg></button>
    <button id="bmq" class="bmb" title="궁금해요 — 지금 대사 담기 (Q)"><svg class="ico" viewBox="0 0 18 18"><circle class="o" cx="9" cy="9" r="7.4"/><path class="q" d="M6.9 7.1a2.2 2.2 0 1 1 3.1 2c-.65.3-1 .75-1 1.4v.4"/><circle class="d" cx="9" cy="13.2" r="1"/></svg></button>
    <span class="dd"><button id="speed" title="재생 속도 (- 느리게 / = 빠르게)">1×</button><div class="pop up" id="speedPop"></div></span>
    <span class="time" id="time">0:00 / 0:00</span>
  </div>
  <div class="list" id="list"></div>
  <div class="bml" id="bml"></div>
  <input type="file" id="bmFile" accept=".md,.txt,.json,text/markdown,text/plain" hidden>
  <div class="keys" id="keys">
    <div class="kh"><span>단축키</span><button id="keysClose" title="닫기 (Esc)">✕</button></div>
    <table>
      <tr><td><kbd>Space</kbd></td><td>재생 / 일시정지</td></tr>
      <tr><td><kbd>←</kbd> / <kbd>→</kbd></td><td>이전 / 다음 대사</td></tr>
      <tr><td><kbd>Shift</kbd>+<kbd>←</kbd> / <kbd>→</kbd></td><td>5초 뒤로 / 앞으로</td></tr>
      <tr><td><kbd>R</kbd></td><td>한 줄 반복</td></tr>
      <tr><td><kbd>B</kbd></td><td>A-B 반복 (A → B → 해제)</td></tr>
      <tr><td><kbd>-</kbd> / <kbd>=</kbd></td><td>배속 느리게 / 빠르게</td></tr>
      <tr><td><kbd>P</kbd> / <kbd>T</kbd></td><td>병음 / 번역 켜고 끄기</td></tr>
      <tr><td><kbd>S</kbd> / <kbd>Q</kbd></td><td>지금 대사 좋아요 / 궁금해요 (한 번 더 누르면 해제)</td></tr>
      <tr><td><kbd>D</kbd></td><td>뒤 화면 어둡게 켜고 끄기</td></tr>
      <tr><td><kbd>M</kbd></td><td>가운데 / 아래로 옮기기</td></tr>
      <tr><td><kbd>F</kbd></td><td>전체화면 켜고 끄기 (Esc로도 나감)</td></tr>
      <tr><td><kbd>?</kbd></td><td>이 안내 열기 / 닫기</td></tr>
      <tr><td><kbd>Esc</kbd></td><td>안내 닫기 → 어둡게 끄기 → 아래로</td></tr>
    </table>
  </div>
  <div class="tr" id="tr">
    <p>번역을 붙여넣거나 파일을 고르세요. <b>[00:06.37]번역문</b> 같은 LRC 형식이면 시간으로, 시간 없이 한 줄씩 쓴 텍스트면 대사 순서대로 맞춥니다. 넣은 번역은 이 브라우저에 회차별로 저장됩니다.</p>
    <textarea id="trText" placeholder="[00:06.37]내레이션: 도도히 흐르는 장강은 동쪽으로 흘러가고…"></textarea>
    <div class="btns">
      <button class="primary" id="applyTr">붙여넣은 번역 적용</button>
      <button id="pickFile">파일에서 불러오기</button>
      <button id="pickDir" title="번역 폴더(예: 한국어)를 고르면 안의 .ko.lrc를 회차 제목으로 맞춰 모두 저장">여러 회차 한꺼번에…</button>
      <button id="closeTr">닫기</button>
    </div>
    <div class="msg" id="msg"></div>
    <input type="file" id="file" accept=".lrc,.txt,text/plain" hidden>
    <input type="file" id="dir" webkitdirectory multiple hidden>
  </div>
</div>
<button class="pill" id="unfold" title="자막상자 펼치기">▴ 자막상자</button>
</div>`;
  document.body.appendChild(host);
  const $ = (id) => root.getElementById(id);

  /* ---------- 상태 ---------- */
  let ep = null, lastIdx = -2, lastHref = location.href, loading = false, hasTr = false;
  const media = () => (MISSEVAN ? hookedMedia : null) || document.querySelector('video, audio');
  const fmt = (t) => { const m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + String(s).padStart(2, '0'); };
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- 펼침 목록 (글자 크기·배속·⋯ 메뉴): 바깥을 누르면 닫힘 ---------- */
  const hidePops = () => root.querySelectorAll('.menu.show, .pop.show').forEach((p) => p.classList.remove('show'));
  function openPop(pop, items) {
    const wasOpen = pop.classList.contains('show');
    hidePops();
    if (wasOpen) return;
    pop.innerHTML = '';
    for (const it of items) {
      if (it.header) { const h = document.createElement('div'); h.className = 'h'; h.textContent = it.header; pop.appendChild(h); continue; }
      if (it.sep) { pop.appendChild(document.createElement('hr')); continue; }
      const b = document.createElement('button');
      b.textContent = it.label;
      if (it.note) { const n = document.createElement('span'); n.className = 'note'; n.textContent = it.note; b.appendChild(n); }
      if (it.cur) b.className = 'cur';
      b.onclick = () => { it.pick(); hidePops(); };
      pop.appendChild(b);
    }
    pop.classList.add('show');
    fitPop(pop);
  }
  // 목록을 버튼 위·아래 중 다 들어가는 쪽으로 열고, 어느 쪽도 모자라면 넓은 쪽에 맞춰 스크롤
  // (상자가 아래에 있으면 위로, 가운데에 있으면 공간 따라)
  function fitPop(pop) {
    const r = pop.parentElement.getBoundingClientRect();
    const above = r.top - 12, below = innerHeight - r.bottom - 12;
    pop.style.maxHeight = ''; pop.style.overflowY = '';
    const h = pop.scrollHeight;
    const preferUp = pop.classList.contains('upr') || pop.classList.contains('up');
    const up = preferUp ? (h <= above || above >= below) : !(h <= below || below >= above);
    pop.style.top = up ? 'auto' : 'calc(100% + 4px)';
    pop.style.bottom = up ? 'calc(100% + 4px)' : 'auto';
    if (h > (up ? above : below)) { pop.style.maxHeight = Math.max(120, up ? above : below) + 'px'; pop.style.overflowY = 'auto'; }
  }
  root.addEventListener('click', (e) => { if (!e.target.closest('.menu, .pop, #more, #fsBtn, #speed')) hidePops(); });
  const outside = (e) => { if (e.target !== host) hidePops(); };
  document.addEventListener('click', outside, true);

  /* 글자 크기 */
  /* 글자 크기 + 번역 크기(중국어 대비 %, 작은 쪽을 촘촘하게). 둘 다 기억됨 */
  const FS_BASE = 30, FS_STEPS = [70, 85, 100, 120, 140, 170, 200], KO_STEPS = [60, 70, 75, 80, 85, 100];
  let fsPct = store.get('manboSubFsPct', 100), koPct = store.get('manboSubKoPct', 85);
  const applyFs = () => {
    const panel = root.querySelector('.panel');
    panel.style.setProperty('--fs', (FS_BASE * fsPct / 100) + 'px');
    panel.style.setProperty('--ko', koPct / 100);
    $('fsBtn').textContent = '가 ' + fsPct + '%';
    $('fsBtn').title = '글자 크기 ' + fsPct + '% · 번역 크기 ' + koPct + '%';
    store.set('manboSubFsPct', fsPct); store.set('manboSubKoPct', koPct);
  };
  $('fsBtn').onclick = (e) => {
    e.stopPropagation();
    openPop($('fsPop'), [
      { header: '글자 크기' },
      ...FS_STEPS.map((p) => ({ label: p + '%', cur: p === fsPct, pick: () => { fsPct = p; applyFs(); } })),
      { sep: true },
      { header: '번역 크기 (중국어 대비)' },
      ...KO_STEPS.map((p) => ({ label: p + '%', note: p === 100 ? '중국어와 같게' : '', cur: p === koPct, pick: () => { koPct = p; applyFs(); } })),
    ]);
  };
  applyFs();

  /* 배속 */
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  $('speed').onclick = (e) => {
    e.stopPropagation();
    const v = media(); if (!v) return;
    openPop($('speedPop'), SPEEDS.map((s) => ({ label: s + '×', cur: Math.abs(v.playbackRate - s) < 0.01, pick: () => { v.playbackRate = s; } })));
  };

  /* 번역 켜기/끄기: 초록=켜짐, 회색=꺼짐, 흐림=이 회차 번역 없음(누르면 번역 넣기) */
  let showKo = store.get('manboSubShowKo', true);
  function updateKoBtn() {
    const b = $('toggleKo');
    // 번역이 없는 회차거나 번역을 꺼 두면 번역 줄 자리를 아예 없앰 (빈 줄이 남지 않게)
    root.querySelector('.panel').classList.toggle('hide-ko', !showKo || !hasTr);
    b.classList.toggle('on', hasTr && showKo);
    b.classList.toggle('dim', !hasTr);
    b.title = !hasTr ? '이 회차는 번역이 없어요 (누르면 번역 넣기)' : (showKo ? '번역 숨기기' : '번역 보이기') + ' (T)';
  }
  $('toggleKo').onclick = () => {
    if (!hasTr) { $('tr').classList.add('show'); return; }
    showKo = !showKo; store.set('manboSubShowKo', showKo); updateKoBtn();
  };

  /* 병음 켜기/끄기 */
  let showPy = store.get('manboSubShowPy', true);
  function updatePyBtn() {
    const b = $('togglePy');
    b.classList.toggle('on', showPy && pyState === 'ok');
    b.classList.toggle('dim', pyState !== 'ok');
    b.title = pyState === 'loading' ? '병음 불러오는 중…' : pyState === 'fail' ? '병음을 불러오지 못했어요 (인터넷 연결 확인)' : (showPy ? '병음 숨기기' : '병음 보이기') + ' (P)';
    root.querySelector('.panel').classList.toggle('py-on', showPy && pyState === 'ok');
    lastIdx = -2;
  }
  $('togglePy').onclick = () => {
    if (pyState === 'fail') { pyState = 'loading'; updatePyBtn(); loadPinyin(updatePyBtn); return; }
    showPy = !showPy; store.set('manboSubShowPy', showPy); updatePyBtn();
  };
  updatePyBtn();
  loadPinyin(updatePyBtn);

  /* 목록 */
  $('toggleList').onclick = () => {
    const list = $('list');
    const open = !list.classList.contains('show');
    if (open) {
      const r = host.getBoundingClientRect();
      const below = innerHeight - r.bottom > r.top;
      list.classList.toggle('below', below);
      list.style.maxHeight = Math.max(120, Math.min(innerHeight * 0.5, (below ? innerHeight - r.bottom : r.top) - 16)) + 'px';
    }
    list.classList.toggle('show', open);
    $('toggleList').classList.toggle('on', open); lastIdx = -2;
    if (open) { $('keys').classList.remove('show'); $('bml').classList.remove('show'); } // 같은 자리에 뜨니까 다른 것은 닫음
  };

  /* ⋯ 메뉴 */
  $('more').onclick = (e) => {
    e.stopPropagation();
    const m = $('menu'), wasOpen = m.classList.contains('show');
    hidePops(); if (!wasOpen) m.classList.add('show');
  };
  $('menu').addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') setTimeout(hidePops, 0); });
  $('toggleTr').onclick = () => $('tr').classList.add('show');
  $('closeTr').onclick = () => $('tr').classList.remove('show');

  /* 단축키 안내 카드: ⋯ → 단축키 보기, 또는 ? 키. ✕ / Esc / 바깥 클릭으로 닫힘 */
  function toggleKeys(force) {
    const k = $('keys'), open = force != null ? force : !k.classList.contains('show');
    if (open && folded) { folded = false; applyFold(); } // 접혀 있으면 펼친 뒤 보여 줌
    k.classList.toggle('show', open);
    if (open) { $('list').classList.remove('show'); $('toggleList').classList.remove('on'); $('bml').classList.remove('show'); }
  }
  $('showKeys').onclick = () => toggleKeys(true);
  $('keysClose').onclick = () => toggleKeys(false);
  root.addEventListener('click', (e) => { if (!e.target.closest('#keys, #showKeys')) toggleKeys(false); });
  const keysOutside = (e) => { if (e.target !== host) toggleKeys(false); };
  document.addEventListener('click', keysOutside, true);

  /* ---------- 북마크: 지금 대사 저장 (아랫줄 별=좋아요 S 키, 물음표=궁금해요 Q 키) ----------
     한 대사에 둘 다 붙일 수 있음. 둘 다 꺼지면 북마크에서 빠짐. 예전 북마크(종류 없음)는 좋아요로 봄
     이 브라우저·이 사이트에 저장. 다른 브라우저로는 내보내기(마크다운 파일) → 가져오기로 옮김(같은 대사는 합침) */
  const BM_KEY = 'manboSubBm', SITE = MISSEVAN ? '猫耳FM' : '漫播';
  let bms = store.get(BM_KEY, []);
  for (const b of bms) if (b.like == null && b.ask == null) b.like = true;
  const STAR = '<svg class="ico" viewBox="0 0 18 18"><path class="o" d="M9 1.6l2.25 4.6 5.05.73-3.65 3.56.86 5.03L9 13.15l-4.51 2.37.86-5.03L1.7 6.93l5.05-.73z"/></svg>', QUES = '<svg class="ico" viewBox="0 0 18 18"><circle class="o" cx="9" cy="9" r="7.4"/><path class="q" d="M6.9 7.1a2.2 2.2 0 1 1 3.1 2c-.65.3-1 .75-1 1.4v.4"/><circle class="d" cx="9" cy="13.2" r="1"/></svg>';
  const bmId = (cid, t) => cid + '@' + t.toFixed(2);
  const saveBms = () => store.set(BM_KEY, bms);
  // 대사 사이 빈 구간이면 방금 끝난 대사를 가리킴
  function curSpoken() { const v = media(); return ep && v && ep.lines.length ? spokenAt(v.currentTime + 0.1) : -1; }
  function updateBmBtn() {
    const i = curSpoken();
    const b = i >= 0 ? bms.find((z) => z.id === bmId(ep.cid, ep.lines[i].t)) : null;
    $('bm').classList.toggle('saved', !!(b && b.like));
    $('bmq').classList.toggle('saved', !!(b && b.ask));
  }
  // kind: 'like'(좋아요) / 'ask'(궁금해요)
  function setMark(b, kind, on) {
    b[kind] = on;
    if (!b.like && !b.ask) bms = bms.filter((z) => z !== b);
  }
  function toggleBm(kind) {
    const i = curSpoken(); if (i < 0) return;
    const l = ep.lines[i], id = bmId(ep.cid, l.t), b = bms.find((z) => z.id === id);
    if (b) setMark(b, kind, !b[kind]);
    else {
      let pyStr = '';
      try { if (py) pyStr = (l.py || pyParts(l.text)).map(([c, p]) => p || c).join(' ').replace(/\s+([，。！？、：；…—,.!?])/g, '$1'); } catch (e) {}
      const pv = ep.lines[i - 1], nx = ep.lines[i + 1];
      bms.push({ id, site: SITE, cid: ep.cid, ep: ep.title, url: location.href, t: l.t, zh: l.text, py: pyStr, ko: l.tr || '',
        before: pv ? pv.text : '', after: nx ? nx.text : '', like: kind === 'like', ask: kind === 'ask', at: new Date().toISOString() });
    }
    saveBms(); updateBmBtn();
    if ($('bml').classList.contains('show')) renderBms();
  }
  $('bm').onclick = () => toggleBm('like');
  $('bmq').onclick = () => toggleBm('ask');

  function renderBms() {
    const el = $('bml'); el.innerHTML = '';
    const head = document.createElement('div'); head.className = 'sh';
    const t = document.createElement('span'); t.className = 't'; t.textContent = '북마크 · 좋아요 ' + bms.filter((b) => b.like).length + ' · 궁금해요 ' + bms.filter((b) => b.ask).length; head.appendChild(t);
    for (const [label, fn] of [['내보내기', exportBms], ['가져오기', () => $('bmFile').click()], ['비우기', clearBms], ['✕', () => toggleBml(false)]]) {
      const b = document.createElement('button'); b.textContent = label;
      b.onclick = (e) => { e.stopPropagation(); fn(); }; head.appendChild(b);
    }
    el.appendChild(head);
    if (!bms.length) {
      el.insertAdjacentHTML('beforeend', '<div class="empty">아직 북마크가 없어요. 아랫줄 별(S 키)은 좋아요, 물음표(Q 키)는 궁금해요로 지금 대사를 담아요.</div>');
      return;
    }
    const groups = new Map();
    for (const b of [...bms].sort((a, c) => a.ep.localeCompare(c.ep) || a.t - c.t)) {
      if (!groups.has(b.cid)) groups.set(b.cid, []);
      groups.get(b.cid).push(b);
    }
    const cids = [...groups.keys()].sort((a, c) => (ep && a === ep.cid ? -1 : ep && c === ep.cid ? 1 : 0)); // 지금 회차를 맨 위로
    for (const cid of cids) {
      const list = groups.get(cid), here = !!ep && cid === ep.cid;
      const h = document.createElement('div'); h.className = 'ep'; h.textContent = list[0].ep;
      const o = document.createElement('span'); o.className = 'o'; o.textContent = here ? '· 지금 회차' : '· 누르면 그 회차로'; h.appendChild(o);
      el.appendChild(h);
      for (const b of list) {
        const it = document.createElement('div'); it.className = 'it';
        const tm = document.createElement('span'); tm.className = 'tm'; tm.textContent = fmt(b.t);
        const body = document.createElement('span'); body.append(b.zh);
        if (b.py) { const p = document.createElement('span'); p.className = 'py2'; p.textContent = b.py; body.append(document.createElement('br'), p); }
        if (b.ko) { const k = document.createElement('span'); k.className = 'k'; k.textContent = b.ko; body.append(document.createElement('br'), k); }
        const mks = document.createElement('span'); mks.className = 'mks';
        for (const [kind, svg, name] of [['like', STAR, '좋아요'], ['ask', QUES, '궁금해요']]) {
          const m = document.createElement('span'); m.className = 'mk ' + kind + (b[kind] ? ' on' : ''); m.innerHTML = svg;
          m.title = name + (b[kind] ? ' 끄기' : ' 켜기') + (b[kind] && !(kind === 'like' ? b.ask : b.like) ? ' (끄면 북마크에서 빠져요)' : '');
          m.onclick = (e) => { e.stopPropagation(); setMark(b, kind, !b[kind]); saveBms(); updateBmBtn(); renderBms(); };
          mks.appendChild(m);
        }
        const x = document.createElement('span'); x.className = 'x'; x.textContent = '✕'; x.title = '북마크 지우기';
        x.onclick = (e) => { e.stopPropagation(); bms = bms.filter((z) => z.id !== b.id); saveBms(); updateBmBtn(); renderBms(); };
        it.onclick = () => { if (here) seek(b.t + 0.01); else if (b.url) location.href = b.url; };
        it.append(tm, body, mks, x); el.appendChild(it);
      }
    }
    el.insertAdjacentHTML('beforeend', '<div class="note">줄을 누르면 그 대사로 이동해요. 오른쪽 별·물음표를 눌러 종류를 바꿀 수 있어요. 북마크는 이 브라우저·이 사이트에만 있어요. 다른 브라우저로 옮기려면 내보내기 → 가져오기.</div>');
  }
  // 비우기: 정리 문서에 옮긴 뒤 상자의 북마크를 모두 지움 (이 사이트 것만)
  function clearBms() {
    if (!bms.length) return;
    if (!confirm('북마크 ' + bms.length + '개(좋아요 ' + bms.filter((b) => b.like).length + ' · 궁금해요 ' + bms.filter((b) => b.ask).length + ')를 모두 지울까요?\n정리 문서에 옮긴 뒤에 지우세요. 지운 뒤에는 되돌릴 수 없어요.')) return;
    bms = []; saveBms(); updateBmBtn(); renderBms();
  }
  function toggleBml(force) {
    const el = $('bml'), open = force != null ? force : !el.classList.contains('show');
    if (open) {
      if (folded) { folded = false; applyFold(); }
      const r = host.getBoundingClientRect(), below = innerHeight - r.bottom > r.top;
      el.classList.toggle('below', below);
      el.style.maxHeight = Math.max(160, Math.min(innerHeight * 0.55, (below ? innerHeight - r.bottom : r.top) - 16)) + 'px';
      renderBms();
      $('list').classList.remove('show'); $('toggleList').classList.remove('on'); $('keys').classList.remove('show');
    }
    el.classList.toggle('show', open);
  }
  $('showBm').onclick = () => toggleBml(true);

  // 내보내기: 사람이 읽는 마크다운(궁금해요 → 좋아요, 회차별) + 맨 아래 숨은 데이터(가져오기용)
  // 궁금해요에는 앞뒤 대사를 함께 적음(뜻을 풀 때 문맥). 둘 다인 대사는 양쪽에 다 나옴
  function exportBms() {
    const sorted = [...bms].sort((a, c) => a.ep.localeCompare(c.ep) || a.t - c.t);
    const ask = sorted.filter((b) => b.ask), like = sorted.filter((b) => b.like);
    let md = '# 자막상자 북마크\n\n내보낸 날: ' + new Date().toISOString().slice(0, 10) + ' · ' + SITE + '에서 · 궁금해요 ' + ask.length + '개 · 좋아요 ' + like.length + '개\n';
    const section = (name, list, withCtx) => {
      md += '\n## ' + name + '\n';
      if (!list.length) { md += '\n(없음)\n'; return; }
      let cur = null;
      for (const b of list) {
        if (b.ep !== cur) { cur = b.ep; md += '\n### ' + (b.url ? '[' + b.ep + '](' + b.url + ')' : b.ep) + '\n\n'; }
        md += '- **[' + fmt(b.t) + ']** ' + b.zh + (b.py ? '  \n  ' + b.py : '') + (b.ko ? '  \n  ' + b.ko : '');
        if (withCtx && (b.before || b.after)) md += (b.before ? '  \n  앞: ' + b.before : '') + (b.after ? '  \n  뒤: ' + b.after : '');
        md += '\n';
      }
    };
    section('궁금해요', ask, true);
    section('좋아요', like, false);
    md += '\n<!-- subtitle-box-bookmarks\n' + JSON.stringify(bms).replace(/-->/g, '--\\u003e') + '\n-->\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    a.download = '자막상자 북마크 (' + SITE + ').md';
    a.click();
  }
  // 가져오기: 내보낸 파일의 숨은 데이터를 읽어 합침 (이미 있는 대사는 건너뜀)
  $('bmFile').onchange = async () => {
    const f = $('bmFile').files[0]; if (!f) return;
    const text = await f.text(); $('bmFile').value = '';
    const m = text.match(/<!-- subtitle-box-bookmarks\n([\s\S]*?)\n-->/);
    let arr = null; try { arr = JSON.parse(m ? m[1] : text); } catch (e) {}
    if (!Array.isArray(arr)) { alert('북마크 파일이 아니에요. 자막상자에서 내보낸 파일을 골라 주세요.'); return; }
    // 같은 대사는 합침: 좋아요·궁금해요 표시는 어느 한쪽에라도 있으면 켬
    const have = new Map(bms.map((b) => [b.id, b])); let n = 0, u = 0;
    for (const b of arr) {
      if (!b || !b.id || !b.zh) continue;
      if (b.like == null && b.ask == null) b.like = true;
      const old = have.get(b.id);
      if (!old) { bms.push(b); have.set(b.id, b); n++; continue; }
      let ch = false;
      for (const k of ['like', 'ask']) if (b[k] && !old[k]) { old[k] = true; ch = true; }
      for (const k of ['before', 'after']) if (b[k] && !old[k]) old[k] = b[k];
      if (ch) u++;
    }
    saveBms(); updateBmBtn(); renderBms();
    alert(n + '개를 새로 가져왔어요.' + (u ? ' 이미 있던 ' + u + '개는 좋아요·궁금해요 표시를 합쳤어요.' : ''));
  };

  /* 상자 너비: 보통 / 넓게 (⋯ 메뉴). 브라우저(컴퓨터)마다 따로 기억
     보통: 노트북 960px, 큰 화면은 창의 60%까지(최대 1400px) / 넓게: 창의 90%(최대 1600px) — 반 화면으로 띄워 볼 때용 */
  const WIDTHS = { normal: 'min(96vw, max(960px, 60vw), 1400px)', wide: 'min(90vw, 1600px)' };
  let boxWidth = store.get('manboSubWidth', 'normal');
  function applyWidth() {
    host.style.width = WIDTHS[boxWidth] || WIDTHS.normal;
    $('widthBtn').textContent = '상자 너비: ' + (boxWidth === 'wide' ? '넓게' : '보통');
    store.set('manboSubWidth', boxWidth);
  }
  $('widthBtn').onclick = () => { boxWidth = boxWidth === 'wide' ? 'normal' : 'wide'; applyWidth(); };
  applyWidth();

  /* 가운데 ↔ 아래: 위치만 바꿈 (기억하지 않음: 열 때는 항상 아래에서 시작) */
  let centered = false;
  // 가운데 = 브라우저 창 전체의 한가운데. 페이지 영역(innerHeight)만 보면 탭·주소줄 높이의 절반만큼
  // 아래로 치우쳐 보여서, 그 절반(outerHeight - innerHeight)/2 만큼 올림. 상자가 페이지 위로 넘치지 않게 막음.
  function placeCenter() {
    const chrome = Math.max(0, outerHeight - innerHeight);
    const half = host.getBoundingClientRect().height / 2;
    host.style.top = Math.max(half + 8, innerHeight / 2 - chrome / 2) + 'px';
  }
  function onResize() { if (centered) placeCenter(); }
  window.addEventListener('resize', onResize);
  function setCentered(on) {
    centered = on;
    if (on && folded) { folded = false; applyFold(); }
    host.style.top = on ? '50%' : '';
    host.style.bottom = on ? 'auto' : '24px';
    host.style.transform = on ? 'translate(-50%, -50%)' : 'translateX(-50%)';
    if (on) placeCenter();
    const b = $('center');
    b.classList.toggle('on', on);
    b.title = (on ? '아래로 옮기기' : '가운데로 옮기기') + ' (M)';
    $('list').classList.remove('show'); $('toggleList').classList.remove('on');
  }
  $('center').onclick = () => setCentered(!centered);

  /* 전체화면: 영상만이 아니라 페이지 전체를 전체화면으로 (그래야 자막상자도 보임).
     나갈 때는 다시 누르거나 브라우저의 Esc. 버튼은 상태를 따라 초록으로 채워짐 */
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  function toggleFull() {
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else {
      const el = document.documentElement;
      const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
      if (p && p.catch) p.catch(() => {});
    }
  }
  function onFullChange() {
    const on = !!fsEl(), b = $('full');
    b.classList.toggle('on', on);
    b.title = on ? '전체화면 끄기 (F)' : '전체화면 (F)';
    if (centered) placeCenter();
  }
  $('full').onclick = toggleFull;
  document.addEventListener('fullscreenchange', onFullChange);
  document.addEventListener('webkitfullscreenchange', onFullChange);
  onFullChange();

  /* 어둡게: 뒤 화면만 어둡게 (상자 바탕·글자색은 그대로). 위치와 따로, 상태는 기억함.
     버튼은 지금 상태를 보여 줌: 평소 ☀ / 어둡게 켜짐 ☾(초록) */
  let dimmed = store.get('manboSubDim', false);
  const backdrop = document.createElement('div');
  backdrop.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.55);display:none;';
  document.body.appendChild(backdrop);
  function setDim(on) {
    dimmed = on; store.set('manboSubDim', on);
    backdrop.style.display = on && !folded ? 'block' : 'none'; // 접어 두면 어둡게도 잠시 숨김
    const b = $('dim');
    b.textContent = on ? '☾' : '☀';
    b.classList.toggle('on', on);
    b.title = on ? '어둡게 켜짐 — 누르면 원래대로 (D)' : '뒤 화면 어둡게 (D)';
  }
  $('dim').onclick = () => setDim(!dimmed);
  backdrop.addEventListener('click', () => setDim(false)); // 어두운 곳을 누르면 어둡게만 꺼짐

  /* 접기 / 펼치기 (상태는 기억됨) */
  let folded = store.get('manboSubFolded', false);
  const applyFold = () => {
    if (folded && centered) setCentered(false); // 접으면 아래 자리로
    $('wrap').classList.toggle('folded', folded);
    store.set('manboSubFolded', folded);
    backdrop.style.display = dimmed && !folded ? 'block' : 'none';
    if (folded) { hidePops(); $('list').classList.remove('show'); $('toggleList').classList.remove('on'); }
  };
  $('fold').onclick = () => { folded = true; applyFold(); };
  $('unfold').onclick = () => { folded = false; applyFold(); };
  applyFold();
  setDim(dimmed); // 기억해 둔 어둡게 상태 적용

  /* ---------- 번역 ---------- */
  function setTranslation(text, save) {
    const n = applyTranslation(ep.lines, text);
    if (save) { if (text) store.set(trKey(ep.cid), text); else store.del(trKey(ep.cid)); }
    hasTr = n > 0; updateKoBtn();
    renderList(); lastIdx = -2;
    return n;
  }
  function trResult(n) {
    const total = ep.lines.filter((l) => l.text).length;
    if (!n) return '맞는 줄을 찾지 못했어요. 형식을 확인해 주세요.';
    return n >= total ? `전체 ${total}줄에 번역을 넣었어요.` : `전체 ${total}줄 중 ${n}줄만 맞았어요. 시간 표시가 원문과 같은지 확인해 주세요.`;
  }
  function renderList() {
    $('list').innerHTML = ep.lines.map((l, i) => l.text
      ? `<div class="row" data-i="${i}"><span class="t">${fmt(l.t)}</span><span>${esc(l.text)}${l.tr ? `<br><span class="k">${esc(l.tr)}</span>` : ''}</span></div>` : '').join('');
  }
  $('list').addEventListener('click', (e) => {
    const row = e.target.closest('.row');
    if (row) { const i = +row.dataset.i; seek(ep.lines[i].t + 0.01); if (loopLine != null) loopLine = i; }
  });

  /* ---------- 재생 조절 ---------- */
  let loopLine = null; // 반복 중인 대사의 ep.lines 인덱스
  function seek(t) {
    const v = media(); if (!v) return;
    v.currentTime = Math.max(0, Math.min(t, (v.duration || t + 1) - 0.05));
    lastIdx = -2;
  }
  function lineAt(t) { let i = -1; for (let k = 0; k < ep.lines.length && ep.lines[k].t <= t; k++) i = k; return i; }
  function spokenAt(t) { let i = lineAt(t); while (i >= 0 && !ep.lines[i].text) i--; return i; }
  function lineEnd(i) { const v = media(); return i + 1 < ep.lines.length ? ep.lines[i + 1].t : (v && v.duration) || Infinity; }
  function gotoLine(dir) {
    const v = media(); if (!v || !ep || !ep.lines.length) return;
    const sp = ep.lines.map((l, i) => (l.text ? i : -1)).filter((i) => i >= 0);
    const t = v.currentTime + 0.1;
    let k = -1; for (let j = 0; j < sp.length && ep.lines[sp[j]].t <= t; j++) k = j;
    let target = dir < 0 ? (k >= 0 && t - ep.lines[sp[k]].t > 1.5 ? k : k - 1) : k + 1;
    target = Math.max(0, Math.min(sp.length - 1, target));
    seek(ep.lines[sp[target]].t + 0.01);
    if (loopLine != null) loopLine = sp[target];
  }
  $('prevLine').onclick = () => gotoLine(-1);
  $('nextLine').onclick = () => gotoLine(1);
  $('back5').onclick = () => { const v = media(); if (v) seek(v.currentTime - 5); };
  $('fwd5').onclick = () => { const v = media(); if (v) seek(v.currentTime + 5); };
  $('play').onclick = () => { const v = media(); if (v) { if (v.paused) v.play().catch(() => {}); else v.pause(); } };
  $('loop').onclick = () => {
    const v = media();
    if (loopLine != null || !v || !ep) { loopLine = null; return; }
    const i = spokenAt(v.currentTime + 0.1);
    if (i >= 0) { loopLine = i; abA = abB = null; }
  };

  /* A-B 반복: 첫 번째 누름=A, 두 번째=B(반복 시작), 세 번째=해제. 누른 순간 그대로 */
  let abA = null, abB = null;
  $('ab').onclick = () => {
    const v = media(); if (!v) return;
    const t = v.currentTime;
    if (abA == null) { abA = t; loopLine = null; }
    else if (abB == null) {
      if (Math.abs(t - abA) < 0.3) return; // 거의 같은 지점이면 무시
      if (t < abA) { abB = abA; abA = t; } else abB = t;
      seek(abA);
    } else { abA = abB = null; }
  };

  async function reload() {
    loading = true;
    loopLine = null; abA = abB = null; // 회차가 바뀌면 반복 해제
    try {
      ep = await loadEpisode();
      $('title').textContent = ep.title + (ep.lines.length ? '' : ' (자막 없음)');
      $('title').title = ep.title + (MISSEVAN ? '\n猫耳FM 회차 ID: ' + ep.id + ' (' + (ep.source || '자막 없음') + ')' : '\n드라마 ID: ' + ep.id + ' / 회차 ID: ' + ep.cid);
      setTranslation(store.get(trKey(ep.cid), ''), false);
      updateBmBtn();
    } catch (e) {
      ep = null; $('title').textContent = '오류: ' + e.message;
    }
    loading = false;
  }

  /* 번역 넣기 */
  $('applyTr').onclick = () => {
    if (!ep) return;
    $('msg').textContent = trResult(setTranslation($('trText').value.trim(), true));
  };
  $('pickFile').onclick = () => $('file').click();
  $('file').onchange = async () => {
    const f = $('file').files[0]; if (!f || !ep) return;
    const text = await f.text();
    $('trText').value = text;
    $('msg').textContent = f.name + ': ' + trResult(setTranslation(text.trim(), true));
    $('file').value = '';
  };
  /* 여러 회차 한꺼번에: 번역 폴더를 통째로 고르면(하위 폴더 포함) 안의 .ko.lrc 파일을
     파일 이름 속 회차 제목으로 이 드라마의 회차와 맞춰 회차마다 저장. 원문(.lrc)은 건너뜀.
     파일 이름 예: '016 第十六回 ….ko.lrc', '06 张绣宛城之战….ko.lrc'(= 特别节目-第6期：…), '预告.ko.lrc' */
  const normTitle = (s) => s.replace(/\.ko\.lrc$/i, '').replace(/^\d+\s+/, '').replace(/^特别节目-第\d+期[：:]/, '').replace(/[^\p{L}\p{N}]/gu, '');
  if (MISSEVAN) $('pickDir').style.display = 'none'; // 회차 목록을 받는 방법이 漫播에만 있음
  $('pickDir').onclick = () => $('dir').click();
  $('dir').onchange = async () => {
    const files = [...$('dir').files].filter((f) => /\.ko\.lrc$/i.test(f.name));
    $('dir').value = '';
    if (!ep) return;
    if (!files.length) { $('msg').textContent = '고른 폴더에서 .ko.lrc 번역 파일을 찾지 못했어요.'; return; }
    $('msg').textContent = '회차 목록을 받아오는 중…';
    let sets;
    try { sets = (await api('dramaDetail?dramaId=' + ep.id)).setRespList || []; }
    catch (e) { $('msg').textContent = '회차 목록을 받아오지 못했어요: ' + e.message; return; }
    const byTitle = new Map(sets.map((s) => [normTitle(s.setTitle || ''), s.setIdStr]));
    let added = 0, replaced = 0, cur = null;
    const miss = [], failed = [];
    for (const f of files) {
      const cid = byTitle.get(normTitle(f.name));
      const text = cid ? (await f.text()).trim() : '';
      if (!cid || !text) { miss.push(f.name); continue; }
      const had = store.get(trKey(cid), null) != null;
      store.set(trKey(cid), text);
      if (store.get(trKey(cid), null) !== text) { failed.push(f.name); continue; } // 저장 공간이 모자라면 저장이 안 됨
      had ? replaced++ : added++;
      if (cid === ep.cid) cur = text;
    }
    if (cur != null) { $('trText').value = cur; setTranslation(cur, false); }
    let m = `${files.length}개 파일 중 ${added + replaced}개를 회차에 맞춰 넣었어요 (새로 ${added} · 바꿈 ${replaced}).`;
    if (cur != null) m += ' 지금 회차에도 바로 적용했어요.';
    if (miss.length) m += '\n회차를 찾지 못한 파일: ' + miss.join(', ');
    if (failed.length) m += '\n저장 공간이 모자라 넣지 못한 파일: ' + failed.join(', ');
    $('msg').textContent = m;
  };
  $('clearTr').onclick = () => {
    if (!ep || !confirm('이 회차에 넣은 번역을 지울까요?\n(번역 파일은 지워지지 않아요)')) return;
    setTranslation('', true); $('trText').value = ''; $('msg').textContent = '이 회차 번역을 지웠어요.';
  };
  $('dlLrc').onclick = () => {
    if (!ep || !ep.raw) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ep.raw], { type: 'text/plain' }));
    a.download = ep.title.replace(/[\\/:*?"<>|]/g, '_') + '.lrc';
    a.click();
  };
  $('close').onclick = () => { cleanup(); host.remove(); };

  /* ---------- 재생 시간에 맞춰 표시 ---------- */
  function setZh(line) {
    const el = $('zh');
    el.textContent = '';
    const usePy = showPy && py && line && line.text;
    el.classList.toggle('py', !!usePy);
    if (!line || !line.text) return;
    if (!usePy) { el.textContent = line.text; return; }
    if (!line.py) { try { line.py = pyParts(line.text); } catch (e) { line.py = [[line.text, null]]; } }
    for (const [ch, p] of line.py) {
      // 문장부호 등 병음 없는 글자도 같은 모양으로 쌓아야 줄이 가지런함
      const c = document.createElement('span'), pe = document.createElement('span'), he = document.createElement('span');
      c.className = 'cc'; pe.className = 'p';
      pe.textContent = p || ' '; he.textContent = ch;
      c.append(pe, he);
      const last = el.lastChild;
      if (!p && last) {
        // 문장부호는 앞 글자와 묶어서 줄바꿈 때 다음 줄 맨 앞으로 떨어지지 않게
        let nb = last;
        if (!last.classList.contains('nb')) { nb = document.createElement('span'); nb.className = 'nb'; el.replaceChild(nb, last); nb.append(last); }
        nb.append(c);
      } else el.append(c);
    }
  }
  function tick() {
    if (location.href !== lastHref && !loading) { lastHref = location.href; reload(); return; }
    const v = media();
    if (v) {
      $('play').textContent = v.paused ? '▶' : '⏸';
      $('time').textContent = fmt(v.currentTime) + ' / ' + fmt(v.duration || 0);
      $('speed').textContent = (+v.playbackRate.toFixed(2)) + '×';
    }
    $('loop').classList.toggle('on', loopLine != null);
    const ab = $('ab');
    ab.textContent = abA == null ? 'A-B 반복' : abB == null ? 'A ' + fmt(abA) + ' → B?' : 'A-B ' + fmt(abA) + '–' + fmt(abB);
    ab.classList.toggle('wait', abA != null && abB == null);
    ab.classList.toggle('on', abB != null);
    // A-B 반복: B에 닿으면 A로. 사용자가 구간 밖으로 멀리 옮기면 해제
    if (v && abB != null) {
      if (v.currentTime < abA - 1 || v.currentTime > abB + 1) abA = abB = null;
      else if (v.currentTime >= abB) { seek(abA); return; }
    }
    if (!ep || !v || !ep.lines.length) return;
    // 한 줄 반복: 대사가 끝나면 처음으로. 사용자가 멀리 옮기면 반복 해제
    if (loopLine != null) {
      const s = ep.lines[loopLine].t, e = lineEnd(loopLine);
      if (v.currentTime < s - 1 || v.currentTime > e + 1) loopLine = null;
      else if (v.currentTime >= e - 0.05) { seek(s + 0.01); return; }
    }
    const i = lineAt(v.currentTime + 0.1);
    if (i === lastIdx) return;
    lastIdx = i;
    updateBmBtn();
    const cur = ep.lines[i];
    let p = i - 1; while (p >= 0 && !ep.lines[p].text) p--;
    let n = i + 1; while (n < ep.lines.length && !ep.lines[n].text) n++;
    setZh(cur);
    $('ko').textContent = cur && cur.text ? (cur.tr || '') : '';
    $('prev').textContent = p >= 0 ? ep.lines[p].text : '';
    $('next').textContent = n < ep.lines.length ? ep.lines[n].text : '';
    root.querySelectorAll('.row.cur').forEach((r) => r.classList.remove('cur'));
    const row = root.querySelector(`.row[data-i="${i}"]`);
    if (row) { row.classList.add('cur'); if ($('list').classList.contains('show')) row.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }
  /* ---------- 키보드 단축키 ----------
     자막상자가 열려 있는 동안은 아래 키를 자막상자가 먼저 받고 사이트에는 넘기지 않음
     (漫播·猫耳FM의 Space, 漫播의 ←→ 와 겹치기 때문). 글자 입력 중일 때는 작동하지 않음.
     한글 입력 상태에서도 되도록 e.key 대신 e.code(키 위치)로 구분 */
  function stepSpeed(dir) {
    const v = media(); if (!v) return;
    let i = SPEEDS.findIndex((s) => Math.abs(s - v.playbackRate) < 0.01);
    if (i < 0) i = SPEEDS.indexOf(1);
    v.playbackRate = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i + dir))];
  }
  const KEYS = {
    Space: () => $('play').click(),
    ArrowLeft: (e) => (e.shiftKey ? $('back5') : $('prevLine')).click(),
    ArrowRight: (e) => (e.shiftKey ? $('fwd5') : $('nextLine')).click(),
    KeyR: () => $('loop').click(),
    KeyB: () => $('ab').click(),
    KeyP: () => $('togglePy').click(),
    KeyT: () => $('toggleKo').click(),
    Minus: () => stepSpeed(-1),
    Equal: () => stepSpeed(1),
    KeyM: () => setCentered(!centered),
    KeyF: () => toggleFull(),
    KeyD: () => setDim(!dimmed),
    KeyS: () => toggleBm('like'),
    KeyQ: () => toggleBm('ask'),
    Slash: () => toggleKeys(), // Shift+/ = ?
    // Esc: 열려 있는 안내·목록 → 어둡게 → 가운데 순서로 하나씩 되돌림
    Escape: () => {
      const popup = $('keys').classList.contains('show') || $('bml').classList.contains('show') || root.querySelector('.menu.show, .pop.show');
      if (popup) { toggleKeys(false); toggleBml(false); hidePops(); } else if (dimmed) setDim(false); else if (centered) setCentered(false);
    },
  };
  function ourKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey || !KEYS[e.code]) return false;
    if (e.code === 'Slash' && !e.shiftKey) return false; // 그냥 / 는 사이트에 양보
    if (e.code === 'Escape' && !centered && !dimmed && !$('keys').classList.contains('show') && !$('bml').classList.contains('show') && !root.querySelector('.menu.show, .pop.show')) return false; // 할 일이 없으면 양보
    const t = (e.composedPath && e.composedPath()[0]) || e.target;
    return !(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))); // 글자 입력 중이면 양보
  }
  function onKey(e) {
    if (!ourKey(e)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    KEYS[e.code](e);
  }
  // 키를 뗄 때 반응하는 사이트도 있어서, 우리가 받은 키는 떼는 것도 사이트에 넘기지 않음
  function onKeyUp(e) { if (ourKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);
  // 상자 버튼을 마우스로 누른 뒤 포커스가 남아 있으면 Space가 그 버튼을 한 번 더 누르게 됨 → 바로 포커스 해제
  root.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b) b.blur(); });

  const timer = setInterval(tick, 150);
  function cleanup() { clearInterval(timer); backdrop.remove(); window.removeEventListener('resize', onResize); document.removeEventListener('fullscreenchange', onFullChange); document.removeEventListener('webkitfullscreenchange', onFullChange); document.removeEventListener('click', outside, true); document.removeEventListener('click', keysOutside, true); window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKeyUp, true); if (MISSEVAN) unhookMedia(); }
  host.__cleanup = cleanup;

  updateKoBtn();
  await reload();
})();
