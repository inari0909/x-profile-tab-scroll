// ==UserScript==
// @name         X プロフィールタブをタブバーの位置で開く
// @namespace    https://github.com/inari0909/x-profile-tab-scroll
// @author       inari0909
// @license      MIT
// @homepageURL  https://github.com/inari0909/x-profile-tab-scroll
// @supportURL   https://github.com/inari0909/x-profile-tab-scroll/issues
// @updateURL    https://raw.githubusercontent.com/inari0909/x-profile-tab-scroll/main/x-profile-tab-scroll.user.js
// @downloadURL  https://raw.githubusercontent.com/inari0909/x-profile-tab-scroll/main/x-profile-tab-scroll.user.js
// @version      1.0.1
// @description  プロフィールを開いて数秒後にタブバーの位置へ自動で移動し、タブ切替時もページ最上部ではなくタブバーの位置（リストの先頭）で止めます。待ち時間はTampermonkeyのメニューから変更できます。
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
  'use strict';

  const STORAGE_KEY = 'x-profile-tab-scroll:pending';
  const NATURAL_KEY = 'x-profile-tab-scroll:naturalY';
  const TAB_SEGMENTS = new Set([
    'with_replies', 'media', 'likes', 'highlights', 'articles',
    'subscriptions', 'reposts', 'retweets', 'videos', 'photos',
  ]);
  const RESERVED = new Set([
    'home', 'explore', 'notifications', 'messages', 'i', 'settings',
    'search', 'compose', 'login', 'logout', 'signup', 'tos', 'privacy',
    'about', 'download', 'jobs', 'bookmarks', 'lists', 'communities',
    'premium', 'verified', 'account', 'intent', 'share', 'hashtag',
    'grok', 'history', 'articles', 'monetization',
  ]);
  // プロフィールを開いてから自動でタブバーへ移動するまでの秒数（初期値）。
  // Tampermonkeyのアイコンを押すと出るメニューから変更でき、0で無効になります。
  const DEFAULT_AUTO_SCROLL_DELAY_SECONDS = 1.5;

  function autoScrollDelaySeconds() {
    try {
      const value = parseFloat(GM_getValue(
        'autoScrollDelaySeconds', DEFAULT_AUTO_SCROLL_DELAY_SECONDS));
      return Number.isNaN(value) ? DEFAULT_AUTO_SCROLL_DELAY_SECONDS : value;
    } catch {
      return DEFAULT_AUTO_SCROLL_DELAY_SECONDS;
    }
  }

  try {
    GM_registerMenuCommand('自動スクロールまでの秒数を設定', () => {
      const current = autoScrollDelaySeconds();
      const input = prompt(
        'プロフィールを開いてからタブバーへ移動するまでの秒数' +
        '（0で無効、小数も可）', String(current));
      if (input === null) return;
      const value = parseFloat(input);
      if (Number.isNaN(value) || value < 0 || value > 60) {
        alert('0〜60の数値を入力してください。');
        return;
      }
      GM_setValue('autoScrollDelaySeconds', value);
      alert(value === 0
        ? '自動スクロールを無効にしました。'
        : value + '秒後にタブバーへ移動するよう設定しました。');
    });
  } catch {}

  const TAB_LABELS = [
    'ツイート', 'ポスト', '投稿', '返信', 'リツイート', 'リポスト', 'メディア',
    'いいね', 'ハイライト', '記事', '動画', '写真',
    'Posts', 'Replies', 'Reposts', 'Retweets', 'Media', 'Likes',
    'Highlights', 'Articles', 'Videos', 'Photos',
  ];

  function profileInfo(pathname) {
    const seg = pathname.split('/').filter(Boolean);
    if (seg.length < 1 || seg.length > 2) return null;
    const user = seg[0].toLowerCase();
    if (RESERVED.has(user)) return null;
    if (seg.length === 2 && !TAB_SEGMENTS.has(seg[1].toLowerCase())) return null;
    return { user, tab: seg[1] ? seg[1].toLowerCase() : '' };
  }

  function isProfileTabLink(a, user) {
    try {
      const url = new URL(a.href, location.href);
      if (url.hostname !== location.hostname) return false;
      const info = profileInfo(url.pathname);
      return !!info && info.user === user;
    } catch {
      return false;
    }
  }

  function labelMatches(text) {
    const normalized = (text || '').replace(/\s+/g, ' ').trim();
    if (!normalized || normalized.length > 40) return false;
    return TAB_LABELS.some((label) => normalized === label ||
      normalized.startsWith(label + ' ') ||
      normalized.startsWith(label + '・') ||
      normalized.endsWith(' ' + label));
  }

  function findTabBar(user) {
    const candidates = [];
    for (const el of document.querySelectorAll('[role="tablist"]')) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 100 || rect.height < 16 || rect.height > 200) continue;
      let score = 0;
      for (const a of el.querySelectorAll('a[href]')) {
        if (isProfileTabLink(a, user)) score += 2;
      }
      for (const t of el.querySelectorAll('[role="tab"], a, button')) {
        if (labelMatches(t.textContent)) score += 1;
      }
      if (score >= 2) candidates.push({ el, score });
    }
    if (candidates.length) {
      candidates.sort((a, b) => b.score - a.score);
      return candidates[0].el;
    }
    const links = [...document.querySelectorAll('a[href]')]
      .filter((a) => isProfileTabLink(a, user));
    let best = null;
    for (const link of links) {
      let el = link;
      for (let depth = 0; depth < 6 && el.parentElement; depth++) {
        el = el.parentElement;
        const rect = el.getBoundingClientRect();
        if (rect.height > 200 || rect.width < 100) continue;
        const inside = [...el.querySelectorAll('a[href]')]
          .filter((a) => isProfileTabLink(a, user)).length;
        if (inside >= 3 && (!best || rect.height < best.getBoundingClientRect().height)) {
          best = el;
        }
      }
    }
    return best;
  }

  function findScroller(el) {
    let node = el ? el.parentElement : null;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (/(auto|scroll)/.test(style.overflowY) &&
          node.scrollHeight > node.clientHeight + 50) {
        return node;
      }
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function isWindowScroller(scroller) {
    return scroller === document.scrollingElement ||
           scroller === document.documentElement;
  }

  function scrollTopOf(scroller) {
    return isWindowScroller(scroller) ? window.scrollY : scroller.scrollTop;
  }

  function stickyOffset(tabBar) {
    let node = tabBar;
    for (let depth = 0; depth < 4 && node; depth++) {
      const style = getComputedStyle(node);
      if (style.position === 'sticky' || style.position === 'fixed') {
        const top = parseFloat(style.top);
        if (!Number.isNaN(top)) return top;
      }
      node = node.parentElement;
    }
    return 0;
  }

  // タブバーの本来の位置（プロフィール欄の下）を覚えておく
  function rememberNaturalY(user) {
    const tabBar = findTabBar(user);
    if (!tabBar) return null;
    const scroller = findScroller(tabBar);
    const rect = tabBar.getBoundingClientRect();
    const offset = stickyOffset(tabBar);
    if (rect.top <= offset + 10) return null; // 固定表示中は本来の位置が分からない
    const scrollerTop = isWindowScroller(scroller)
      ? 0 : scroller.getBoundingClientRect().top;
    const naturalY = rect.top - scrollerTop + scrollTopOf(scroller) - offset;
    if (naturalY > 50) {
      try {
        sessionStorage.setItem(NATURAL_KEY + ':' + user + ':' + Math.round((window.devicePixelRatio || 1) * 100), String(naturalY));
      } catch {}
      return naturalY;
    }
    return null;
  }

  function cachedNaturalY(user) {
    try {
      const value = parseFloat(sessionStorage.getItem(NATURAL_KEY + ':' + user + ':' + Math.round((window.devicePixelRatio || 1) * 100)));
      return Number.isNaN(value) ? null : value;
    } catch {
      return null;
    }
  }

  let pending = null;
  let alignTimers = [];
  let userInteracted = false;

  function cancelAlign() {
    alignTimers.forEach(clearTimeout);
    alignTimers = [];
  }

  for (const type of ['wheel', 'touchmove', 'mousedown']) {
    addEventListener(type, () => { userInteracted = true; cancelAlign(); },
      { passive: true, capture: true });
  }
  addEventListener('keydown', (e) => {
    if (['PageDown', 'PageUp', 'End', 'Home', 'ArrowDown', 'ArrowUp', ' ']
        .includes(e.key)) {
      userInteracted = true;
      cancelAlign();
    }
  }, true);

  function alignToTabBar(user, behavior) {
    const tabBar = findTabBar(user);
    if (!tabBar) return false;
    const scroller = findScroller(tabBar);
    const rect = tabBar.getBoundingClientRect();
    const offset = stickyOffset(tabBar);
    const scrollerTop = isWindowScroller(scroller)
      ? 0 : scroller.getBoundingClientRect().top;
    let target = rect.top - scrollerTop + scrollTopOf(scroller) - offset;
    // タブバーが固定表示中だと target が現在の位置になってしまうため、
    // 覚えておいた本来の位置のほうが上ならそちらを使う
    const cached = cachedNaturalY(user);
    if (rect.top <= offset + 10 && cached && cached < target - 50) {
      target = cached;
    } else if (rect.top > offset + 10 && target > 50) {
      try {
        sessionStorage.setItem(NATURAL_KEY + ':' + user + ':' + Math.round((window.devicePixelRatio || 1) * 100), String(target));
      } catch {}
    }
    if (target < 50) return false;
    if (Math.abs(scrollTopOf(scroller) - target) < 4) return true;
    if (isWindowScroller(scroller)) {
      window.scrollTo({ top: target, behavior: behavior || 'instant' });
    } else {
      scroller.scrollTo({ top: target, behavior: behavior || 'instant' });
    }
    return true;
  }

  function scheduleAlign(user) {
    cancelAlign();
    userInteracted = false;
    for (const delay of [120, 300, 550, 850, 1250, 1750, 2400, 3200, 4200, 5400, 6800]) {
      alignTimers.push(setTimeout(() => {
        if (!userInteracted) alignToTabBar(user);
      }, delay));
    }
    alignTimers.push(setTimeout(() => {
      pending = null;
      try { sessionStorage.removeItem(STORAGE_KEY); } catch {}
    }, 7200));
  }

  // --- プロフィール到着後の自動スクロール ---
  let autoTimer = null;
  let lastProfileKey = null;

  function cancelAutoScroll() {
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = null;
  }

  // 自分で操作したら自動スクロールは取り消す
  for (const type of ['wheel', 'touchmove', 'mousedown']) {
    addEventListener(type, cancelAutoScroll, { passive: true, capture: true });
  }
  addEventListener('keydown', (e) => {
    if (['PageDown', 'PageUp', 'End', 'Home', 'ArrowDown', 'ArrowUp', ' ']
        .includes(e.key)) cancelAutoScroll();
  }, true);

  function scheduleAutoScroll(info) {
    cancelAutoScroll();
    const delay = autoScrollDelaySeconds();
    if (delay <= 0) return;
    const key = info.user + '/' + info.tab;
    const deadline = Date.now() + delay * 1000 + 8000;
    let lastNaturalY = null;
    const attempt = () => {
      autoTimer = null;
      const current = profileInfo(location.pathname);
      if (!current || current.user + '/' + current.tab !== key) return;
      const tabBar = findTabBar(current.user);
      // 読み込みが遅い画面では、待ち時間が過ぎてもタブバーが
      // まだ無いことがある。その場合は少し待って再試行する
      if (!tabBar) {
        if (Date.now() < deadline) autoTimer = setTimeout(attempt, 250);
        return;
      }
      const scroller = findScroller(tabBar);
      // すでに自分でスクロールしていたら何もしない
      if (scrollTopOf(scroller) > 60) return;
      const rect = tabBar.getBoundingClientRect();
      // タブバーがすでに画面内に見えているなら移動は不要
      if (rect.top + rect.height <= window.innerHeight) return;
      // 読み込み途中でタブバーの位置がまだ動いている間は待つ
      const naturalY = rect.top + scrollTopOf(scroller);
      if (lastNaturalY === null || Math.abs(naturalY - lastNaturalY) > 2) {
        lastNaturalY = naturalY;
        if (Date.now() < deadline) {
          autoTimer = setTimeout(attempt, 250);
          return;
        }
      }
      alignToTabBar(current.user, 'smooth');
    };
    autoTimer = setTimeout(attempt, delay * 1000);
  }

  function checkProfileArrival() {
    const info = profileInfo(location.pathname);
    const user = info ? info.user : null;
    if (user === lastProfileKey) return;
    lastProfileKey = user;
    // 同じ人のタブ切替では自動スクロールしない（タブ切替側で位置を合わせる）
    if (info) scheduleAutoScroll(info);
    else cancelAutoScroll();
  }

  function maybeAlignFromPending() {
    let data = pending;
    if (!data) {
      try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        if (raw) data = JSON.parse(raw);
      } catch {}
    }
    if (!data) return;
    if (Date.now() - data.ts > 10000) {
      pending = null;
      try { sessionStorage.removeItem(STORAGE_KEY); } catch {}
      return;
    }
    const info = profileInfo(location.pathname);
    if (!info || info.user !== data.user) return;
    scheduleAlign(data.user);
  }

  document.addEventListener('click', (e) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const info = profileInfo(location.pathname);
    if (!info) return;

    const tabBar = findTabBar(info.user);
    const link = e.target.closest && e.target.closest('a[href]');
    const tabEl = e.target.closest &&
      e.target.closest('[role="tab"], button, a');
    const insideTabBar = tabBar && tabBar.contains(e.target);
    const isTab = insideTabBar ||
      (link && isProfileTabLink(link, info.user)) ||
      (tabEl && labelMatches(tabEl.textContent));
    if (!isTab) return;
    if (link) {
      try {
        const dest = new URL(link.href, location.href);
        if (dest.pathname === location.pathname && !insideTabBar) return;
        if (dest.pathname === location.pathname &&
            link.getAttribute('aria-selected') === 'true') return;
      } catch {}
    }

    // タブバーが見えている状態で押されたら、固定表示まで
    // スクロールしていなくてもタブバーの位置で止める
    // （拡大表示ではプロフィール欄が画面を占め、少しだけ
    //   スクロールしてタブバーを出してから押す使い方になるため）
    const tabRect = tabBar ? tabBar.getBoundingClientRect() : null;
    if (tabRect && tabRect.top > window.innerHeight) return;

    rememberNaturalY(info.user);
    pending = { user: info.user, ts: Date.now(), fromPath: location.pathname };
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pending)); } catch {}
    // URLが変わらない切替方式でも効くよう、遷移を待たずに調整を予約する
    scheduleAlign(info.user);
  }, true);

  addEventListener('popstate', () => setTimeout(maybeAlignFromPending, 50));

  // プロフィール表示中はタブバーの本来の位置を定期的に覚える
  setInterval(() => {
    const info = profileInfo(location.pathname);
    if (info) rememberNaturalY(info.user);
    checkProfileArrival();
  }, 250);
  checkProfileArrival();

  maybeAlignFromPending();
})();
