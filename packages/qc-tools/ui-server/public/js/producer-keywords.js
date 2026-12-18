// producer-keywords.js — shared classic-script scope; loaded before studio initialization.
const GITHUB_COPY_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"></path></svg>';
    const GITHUB_CHECK_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"></path></svg>';

    const KEYWORD_LANG_META = {
      zh: { short: '中', label: '中文' },
      en: { short: '英', label: '英文' },
      ja: { short: '日', label: '日语' },
    };

    function normalizeKeywordLangClient(lang) {
      const v = String(lang || '').trim().toLowerCase();
      if (v === 'en' || v === 'english' || v === '英文') return 'en';
      if (v === 'ja' || v === 'jp' || v === 'japanese' || v === '日语' || v === '日本語') return 'ja';
      return 'zh';
    }

    function buildStep0BestKeywordHtml(idx, sceneOrKw) {
      const isObj = sceneOrKw && typeof sceneOrKw === 'object';
      const sceneObj = isObj ? sceneOrKw : {};
      const byLang = (sceneObj.search_keywords_by_lang && typeof sceneObj.search_keywords_by_lang === 'object')
        ? sceneObj.search_keywords_by_lang
        : {};
      const activeLang = normalizeKeywordLangClient(sceneObj.selected_search_keyword_lang || 'zh');
      const kw = String(
        isObj
          ? (sceneObj.selected_search_keyword || byLang[activeLang] || (sceneObj.search_keyword_candidates && sceneObj.search_keyword_candidates[0]) || '')
          : (sceneOrKw || '')
      ).trim();

      if (!kw) {
        return `
          <div class="flex items-center justify-between gap-1 text-[9px] text-info font-bold">
            <span>🔎 Step 0 · 最佳搜索词</span>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" id="kwGenBtn_zh_${idx}" onclick="extractSearchKeywordsForRow(${idx}, { lang: 'zh' })"
                class="px-1.5 py-0.5 rounded bg-info-soft hover:bg-info-solid text-info hover:text-ink-inverse border border-info-line font-bold text-[9px] cursor-pointer transition shrink-0" title="提炼中文搜索词">
                中文
              </button>
              <button type="button" id="kwGenBtn_en_${idx}" onclick="extractSearchKeywordsForRow(${idx}, { lang: 'en' })"
                class="px-1.5 py-0.5 rounded bg-info-soft hover:bg-info-solid text-info hover:text-ink-inverse border border-info-line font-bold text-[9px] cursor-pointer transition shrink-0" title="提炼英文搜索词（适合 Pexels）">
                英文
              </button>
              <button type="button" id="kwGenBtn_ja_${idx}" onclick="extractSearchKeywordsForRow(${idx}, { lang: 'ja' })"
                class="px-1.5 py-0.5 rounded bg-info-soft hover:bg-info-solid text-info hover:text-ink-inverse border border-info-line font-bold text-[9px] cursor-pointer transition shrink-0" title="提炼日语搜索词（适合日本本土素材）">
                日语
              </button>
            </div>
          </div>
          <div class="flex gap-2 text-[10px] opacity-50"><button disabled>🎬 Pexels</button><button disabled>Google 视频</button></div>
        `;
      }

      const safeKw = escapeHtml(kw);
      const langPills = ['zh', 'en', 'ja'].map((code) => {
        const meta = KEYWORD_LANG_META[code];
        const isActive = code === activeLang;
        const hasCached = Boolean(byLang[code]);
        const cls = isActive
          ? 'bg-info-solid text-ink-inverse border-info-line font-black'
          : (hasCached
              ? 'bg-info-soft text-info border-info-line hover:bg-info-solid hover:text-ink-inverse font-bold'
              : 'bg-surface text-ink-secondary border-line hover:border-info-line hover:text-info font-bold');
        const tip = isActive
          ? `当前为${meta.label}搜索词`
          : (hasCached ? `切换到已提炼的${meta.label}词：${escapeHtml(byLang[code])}` : `提炼${meta.label}搜索词`);
        return `<button type="button" id="kwGenBtn_${code}_${idx}" onclick="selectOrExtractKeywordLang(${idx}, '${code}')" title="${tip}"
          class="px-1.5 py-0.5 rounded border text-[9px] cursor-pointer transition shrink-0 ${cls}">${meta.short}</button>`;
      }).join('');

      return `
        <div class="grid gap-1 text-[10px]">
          <div class="flex items-center gap-1"><strong>生成搜索词</strong> ${langPills}
            <button type="button" id="kwGenBtn_${idx}" title="重新生成" onclick="extractSearchKeywordsForRow(${idx}, {lang:'${activeLang}', forceChange:true})">↻</button>
          </div>
          <div class="flex gap-1">
            <input id="pickerKeyword_${idx}" aria-label="本次素材搜索词" class="min-w-0 flex-1 rounded border px-1" value="${safeKw}">
            <button type="button" title="复制搜索词" onclick="copySearchKeyword(event, document.getElementById('pickerKeyword_${idx}').value, this)">${GITHUB_COPY_SVG}</button>
          </div>
          <div class="flex gap-2">
            <button type="button" class="rounded border px-2" onclick="openPexelsPickerForRow(${idx})">🎬 Pexels</button>
            <button type="button" class="rounded border px-2" onclick="openPexelsPickerForRow(${idx}, true)">Google 视频</button>
          </div>
        </div>
      `;
    }

    async function copySearchKeyword(e, kw, btnEl) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      const text = String(kw || '').trim();
      if (!text) return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        if (btnEl) {
          btnEl.innerHTML = GITHUB_CHECK_SVG;
          btnEl.classList.add('text-ok');
          setTimeout(() => {
            btnEl.innerHTML = GITHUB_COPY_SVG;
            btnEl.classList.remove('text-ok');
          }, 1500);
        }
        showToast('📋 已复制搜索词：' + text);
      } catch (err) {
        showToast('⚠️ 复制失败，请手动选中复制');
      }
    }

    async function selectOrExtractKeywordLang(idx, lang) {
      const scene = manifestData?.scenes?.[idx];
      if (!scene) return false;
      const targetLang = normalizeKeywordLangClient(lang);
      const cached = scene.search_keywords_by_lang && scene.search_keywords_by_lang[targetLang];
      const currentLang = normalizeKeywordLangClient(scene.selected_search_keyword_lang || 'zh');
      if (cached) {
        if (targetLang === currentLang && scene.selected_search_keyword === cached) return true;
        scene.selected_search_keyword = cached;
        scene.selected_search_keyword_lang = targetLang;
        scene.search_keyword_candidates = [cached];
        const wrap = document.getElementById('step0KwWrap_' + idx);
        if (wrap) wrap.innerHTML = buildStep0BestKeywordHtml(idx, scene);
        showToast('✅ 已切换为' + KEYWORD_LANG_META[targetLang].label + '搜索词：' + cached);
        fetch('/api/extract-search-keywords?project=' + encodeURIComponent(activeProjectId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: activeProjectId,
            sceneId: scene.scene_id,
            lang: targetLang,
            keyword: cached,
            selectOnly: true,
            persist: true,
          }),
        }).catch(() => {});
        return true;
      }
      return extractSearchKeywordsForRow(idx, { lang: targetLang });
    }

    async function extractSearchKeywordsForRow(idx, { silent = false, forceChange = false, lang, onError } = {}) {
      const scene = manifestData?.scenes?.[idx];
      if (!scene) return false;
      const targetLang = normalizeKeywordLangClient(lang || scene.selected_search_keyword_lang || 'zh');
      const langBtn = document.getElementById('kwGenBtn_' + targetLang + '_' + idx);
      const refreshBtn = document.getElementById('kwGenBtn_' + idx);
      const activeBtn = forceChange ? (refreshBtn || langBtn) : (langBtn || refreshBtn);
      const origBtnText = activeBtn ? activeBtn.textContent : '';
      const prevKw = (scene.search_keywords_by_lang && scene.search_keywords_by_lang[targetLang])
        || scene.selected_search_keyword
        || (scene.search_keyword_candidates && scene.search_keyword_candidates[0])
        || '';
      if (activeBtn) {
        activeBtn.disabled = true;
        activeBtn.textContent = '⏳';
      }
      const recentKeywords = [];
      const seenRecent = new Set();
      const allScenes = manifestData?.scenes || [];
      for (let j = idx - 1; j >= Math.max(0, idx - 12) && recentKeywords.length < 8; j--) {
        const prevSc = allScenes[j];
        if (!prevSc) continue;
        const prevLangKw = prevSc.search_keywords_by_lang && prevSc.search_keywords_by_lang[targetLang];
        const fallbackKw = normalizeKeywordLangClient(prevSc.selected_search_keyword_lang || 'zh') === targetLang
          ? prevSc.selected_search_keyword
          : '';
        const kwVal = String(prevLangKw || fallbackKw || '').trim();
        if (kwVal && !seenRecent.has(kwVal)) {
          seenRecent.add(kwVal);
          recentKeywords.push(kwVal);
        }
      }
      try {
        const keywordModel = (document.getElementById('currentKeywordModelInput')?.value || visualConfig.keywordModel || visualConfig.textModel || '').trim();
        const res = await fetch('/api/extract-search-keywords?project=' + encodeURIComponent(activeProjectId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: activeProjectId,
            sceneId: scene.scene_id,
            narrationText: scene.narration_text || '',
            chapterRef: scene.chapter_ref || '',
            keywordModel,
            lang: targetLang,
            excludeKeyword: forceChange ? prevKw : '',
            recentKeywords,
            persist: true,
          }),
        });
        const data = await res.json();
        if (!data.ok) {
          if (onError) onError(data.error || '未知错误');
          if (!silent) showToast('❌ 搜索词提炼失败：' + (data.error || '未知错误'));
          if (activeBtn) {
            activeBtn.disabled = false;
            activeBtn.textContent = origBtnText;
          }
          return false;
        }
        const bestKw = data.keyword || (data.keywords && data.keywords[0]) || '';
        const resolvedLang = normalizeKeywordLangClient(data.lang || targetLang);
        scene.selected_search_keyword = bestKw;
        scene.selected_search_keyword_lang = resolvedLang;
        scene.search_keywords_by_lang = {
          ...(scene.search_keywords_by_lang || {}),
          ...(bestKw ? { [resolvedLang]: bestKw } : {}),
        };
        scene.search_keyword_candidates = bestKw ? [bestKw] : [];
        const wrap = document.getElementById('step0KwWrap_' + idx);
        if (wrap) {
          wrap.innerHTML = buildStep0BestKeywordHtml(idx, scene);
        }
        if (!silent) showToast('✅ 最佳' + KEYWORD_LANG_META[resolvedLang].label + '搜索词：' + bestKw);
        return true;
      } catch (err) {
        if (onError) onError(err.message);
        if (!silent) showToast('❌ 搜索词提炼请求出错：' + err.message);
        if (activeBtn) {
          activeBtn.disabled = false;
          activeBtn.textContent = origBtnText;
        }
        return false;
      }
    }

    function stopPexelsPickPoller() {
      if (typeof window === 'undefined') return;
      if (window._pexelsPickPollTimer) {
        clearInterval(window._pexelsPickPollTimer);
        window._pexelsPickPollTimer = null;
      }
      if (window._pexelsPickResumeHandler) {
        document.removeEventListener('visibilitychange', window._pexelsPickResumeHandler);
        window.removeEventListener('focus', window._pexelsPickResumeHandler);
        window.removeEventListener('pageshow', window._pexelsPickResumeHandler);
        window._pexelsPickResumeHandler = null;
      }
    }

    function openPexelsPickerForRow(idx, google = false) {
      const scene = manifestData?.scenes?.[idx];
      if (!scene) return;
      const kw = String(
        document.getElementById('pickerKeyword_' + idx)?.value ?? (scene.selected_search_keyword
          || (scene.search_keyword_candidates && scene.search_keyword_candidates[0])
          || '')
      ).trim();
      if (!kw) {
        showToast('请先提炼一个搜索词，再打开选片窗口');
        return;
      }
      const pexelsUrl = `https://www.pexels.com/search/videos/?q=${encodeURIComponent(kw)}&orientation=landscape#whyvideo_row=${idx}`;
      const isIOS = typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
      const isSafari = typeof navigator !== 'undefined' && /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
      const width = 1040;
      const height = 760;
      const left = Math.max(40, Math.round(((window.screen && window.screen.availWidth) || 1440) - width - 40));
      const top = Math.max(40, Math.round((((window.screen && window.screen.availHeight) || 900) - height) / 2));
      const features = isIOS ? '' : `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;
      if (typeof window !== 'undefined') {
        stopPexelsPickPoller();
        try {
          if (window._pexelsPickerWin && !window._pexelsPickerWin.closed) {
            window._pexelsPickerWin.close();
          }
        } catch (e) {}
        const popup = window.open('about:blank', isIOS ? '_blank' : 'whyvideo_pexels_picker', features);
        if (!popup) {
          showToast('⚠️ 浏览器拦截了窗口弹出，请在浏览器设置中允许本站点弹窗后重试');
          return;
        }
        window._pexelsPickerWin = popup;
        window._pexelsPickerRowIdx = idx;
        try { popup.focus(); } catch (e) {}
        showToast(`🎬 正在打开素材搜索（${kw}），点击视频卡片「🎯 选入分镜」将自动回填链接`);

        const project = activeProjectId;
        const startedAt = Date.now();
        const originParam = '&whyvideo_origin=' + encodeURIComponent(window.location.origin);
        fetch('/api/pexels-pick/start?project=' + encodeURIComponent(activeProjectId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: activeProjectId, rowIdx: idx }),
        })
          .then((r) => r.json())
          .then((startData) => {
            if (!startData || !startData.ok || !startData.token) return;
            const pickToken = startData.token;
            if (popup !== window._pexelsPickerWin || project !== activeProjectId) return;
            popup.location.href = google
              ? 'https://www.google.com/search?tbm=vid&q=' + encodeURIComponent(kw) + '#whyvideo_pick=' + pickToken + originParam
              : pexelsUrl + '&whyvideo_pick=' + pickToken + originParam;
            let ticks = 0;
            let polling = false;
            const pollOnce = async () => {
              if (polling) return;
              if (Date.now() - startedAt > 10 * 60 * 1000) {
                stopPexelsPickPoller();
                return;
              }
              polling = true;
              ticks++;
              try {
                const stRes = await fetch('/api/pexels-pick/status?token=' + encodeURIComponent(pickToken) + '&consume=1');
                const stData = await stRes.json();
                if (popup !== window._pexelsPickerWin || project !== activeProjectId) return;
                if (stData && stData.picked && stData.picked.url) {
                  stopPexelsPickPoller();
                  applyPickedPexelsUrl(idx, stData.picked.url, { ...stData.picked, google });
                  return;
                }
                if (!google && ticks === 9 && stData && !stData.extensionConnected && !window._pexelsExtWarned) {
                  window._pexelsExtWarned = true;
                  showToast(isIOS || isSafari
                    ? '💡 未检测到「WhyVideo 素材选片助手」Safari 扩展：请在「设置 → Safari → 扩展」中开启并允许访问网页'
                    : '💡 未检测到「WhyVideo Pexels 选片助手」扩展：请在 chrome://extensions 开启开发者模式并加载 packages/pexels-picker-extension，即可一键选入 1080p 并自动关窗');
                }
              } catch (e) {} finally {
                polling = false;
              }
            };
            window._pexelsPickPollTimer = setInterval(pollOnce, 400);
            window._pexelsPickResumeHandler = () => {
              if (!document.hidden) pollOnce();
            };
            document.addEventListener('visibilitychange', window._pexelsPickResumeHandler);
            window.addEventListener('focus', window._pexelsPickResumeHandler);
            window.addEventListener('pageshow', window._pexelsPickResumeHandler);
          })
          .catch(() => { try { popup.close(); } catch (e) {} showToast('无法启动选片，请重试'); });
      }
    }

    function closePexelsPickerWindow() {
      if (typeof window === 'undefined') return;
      stopPexelsPickPoller();
      try {
        if (window._pexelsPickerWin && !window._pexelsPickerWin.closed) {
          window._pexelsPickerWin.close();
        }
      } catch (e) {}
      window._pexelsPickerWin = null;
      window._pexelsPickerRowIdx = null;
    }

    function applyPickedPexelsUrl(idx, pickedUrl, meta = {}) {
      const url = String(pickedUrl || '').trim();
      if (!url) return false;
      if (typeof window !== 'undefined') {
        window._pendingDownloadUrls = window._pendingDownloadUrls || {};
        window._pendingDownloadUrls[idx] = url;
      }
      const input = document.getElementById('urlDownloadInput_' + idx);
      if (input) {
        input.value = url;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const metaEl = document.getElementById('urlPickedMeta_' + idx);
      if (metaEl) {
        const dur = Number(meta.durationSec);
        const sceneDur = (typeof getSharedVisualTiming === 'function')
          ? Number((getSharedVisualTiming(idx).durationMs / 1000).toFixed(1))
          : 0;
        if (meta.google) {
          metaEl.textContent = meta.currentTimeSec == null
            ? '已选入链接，请填写起始秒数'
            : '已定位到 ' + meta.currentTimeSec.toFixed(1) + ' 秒，点击「从该秒下载」截取 ' + sceneDur + ' 秒';
          metaEl.classList.remove('hidden');
        } else if (Number.isFinite(dur) && dur > 0) {
          const maxStart = sceneDur > 0 ? Math.max(0, Number((dur - sceneDur).toFixed(1))) : null;
          metaEl.textContent = maxStart !== null
            ? `🎬 已选 Pexels 1080p（原片 ${dur.toFixed(1)}s · 起始秒建议 ≤ ${maxStart}s）`
            : `🎬 已选 Pexels 1080p（原片 ${dur.toFixed(1)}s）`;
          metaEl.classList.remove('hidden');
        } else {
          metaEl.textContent = '🎬 已回填视频链接，可直接点击「前几秒」或「从该秒下载」';
          metaEl.classList.remove('hidden');
        }
      }
      const startInput = document.getElementById('urlDownloadStart_' + idx);
      if (startInput) {
        startInput.value = Number.isFinite(meta.currentTimeSec) ? meta.currentTimeSec.toFixed(1) : '';
      }
      closePexelsPickerWindow();
      const nextButton = document.getElementById((meta.currentTimeSec > 0 ? 'urlDownloadOffsetBtn_' : 'urlDownloadHeadBtn_') + idx);
      nextButton?.focus();
      showToast('✅ 已选入视频并关闭小窗，请点「前几秒」或「从该秒下载」');
      return true;
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('message', (event) => {
        const data = event && event.data;
        if (!data || data.type !== 'WHYVIDEO_PEXELS_PICK') return;
        const rowIdx = Number.isInteger(data.rowIdx) ? data.rowIdx : window._pexelsPickerRowIdx;
        if (!Number.isInteger(rowIdx) || rowIdx < 0) return;
        applyPickedPexelsUrl(rowIdx, data.url || data.pageUrl, {
          durationSec: data.durationSec,
          currentTimeSec: data.currentTimeSec,
        });
      });
    }

    let _batchKeywordRunning = false;
    let _batchKeywordAbort = false;

    function closeBatchKeywordLangMenu() {
      const menu = document.getElementById('batchKeywordLangMenu');
      if (menu) menu.classList.add('hidden');
    }

    function onBatchExtractKeywordsBtnClick(e) {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      if (_batchKeywordRunning) {
        _batchKeywordAbort = true;
        const btn = document.getElementById('btnBatchExtractKeywords');
        if (btn) btn.textContent = '⏳ 正在停止...';
        closeBatchKeywordLangMenu();
        return;
      }
      const menu = document.getElementById('batchKeywordLangMenu');
      if (menu) {
        menu.classList.toggle('hidden');
      } else {
        batchExtractAllSearchKeywords('zh');
      }
    }

    function startBatchExtractSearchKeywords(lang) {
      closeBatchKeywordLangMenu();
      return batchExtractAllSearchKeywords(normalizeKeywordLangClient(lang));
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('click', (e) => {
        const wrap = document.getElementById('batchExtractKeywordsWrap');
        if (wrap && !wrap.contains(e.target)) {
          closeBatchKeywordLangMenu();
        }
      });
    }

    async function batchExtractAllSearchKeywords(lang = 'zh') {
      const targetLang = normalizeKeywordLangClient(lang);
      const langLabel = KEYWORD_LANG_META[targetLang].label;
      const btn = document.getElementById('btnBatchExtractKeywords');
      if (_batchKeywordRunning) {
        _batchKeywordAbort = true;
        if (btn) btn.textContent = '⏳ 正在停止...';
        return;
      }
      const scenes = manifestData?.scenes || [];
      if (scenes.length === 0) {
        showToast('当前工程没有镜头');
        return;
      }
      const hasLangKeyword = (scene) => {
        if (!scene) return false;
        const byLang = scene.search_keywords_by_lang && typeof scene.search_keywords_by_lang === 'object'
          ? scene.search_keywords_by_lang
          : null;
        if (byLang && typeof byLang[targetLang] === 'string' && byLang[targetLang].trim()) return true;
        const curLang = normalizeKeywordLangClient(scene.selected_search_keyword_lang || 'zh');
        return curLang === targetLang && Boolean(String(scene.selected_search_keyword || '').trim());
      };
      const missingIndices = scenes.reduce((acc, s, i) => {
        if (!hasLangKeyword(s)) acc.push(i);
        return acc;
      }, []);
      const targetIndices = missingIndices.length > 0 ? missingIndices : scenes.map((_, i) => i);

      _batchKeywordRunning = true;
      _batchKeywordAbort = false;
      let done = 0;
      let okCount = 0;
      const total = targetIndices.length;
      const updateBtn = () => {
        if (btn) btn.textContent = _batchKeywordAbort
          ? '⏳ 正在停止 (' + done + '/' + total + ')'
          : '⏹️ 停止提炼 [' + langLabel + '] (' + done + '/' + total + ')';
      };
      updateBtn();

      // Each request persists the manifest and advances the project's revision.
      // Wait for it before the next request so the project write lock is released.
      const failures = [];
      for (const idx of targetIndices) {
        if (_batchKeywordAbort) break;
        const ok = await extractSearchKeywordsForRow(idx, {
          silent: true,
          lang: targetLang,
          onError: (error) => failures.push(scenes[idx].scene_id + '：' + error),
        });
        done++;
        if (ok) okCount++;
        updateBtn();
      }

      const wasAborted = _batchKeywordAbort;
      _batchKeywordRunning = false;
      _batchKeywordAbort = false;
      if (btn) btn.textContent = '✨ 一键 AI 提炼全部搜索词 ▾';
      showToast(wasAborted ? ('⏹️ 已停止，完成 ' + okCount + '/' + done + ' 个镜头') : ('🎉 批量提炼完成：成功 ' + okCount + '/' + total + ' 个[' + langLabel + ']镜头'));
      if (!wasAborted) {
        showCompletionModal({
          icon: '🔎',
          title: okCount === total ? ('批量提炼' + langLabel + '关键词已完成') : '批量提炼结束，部分镜头失败',
          message: '成功提炼 ' + okCount + '/' + total + ' 个镜头的' + langLabel + '最佳搜索词。',
          detail: okCount < total
            ? ('有 ' + (total - okCount) + ' 个镜头失败，可在对应镜头行点击「' + langLabel + '」按钮重试。' + (failures.length ? '\n失败原因：' + failures.slice(0, 3).join('；') : ''))
            : '全部镜头均已就绪，可直接点击「🎬 Pexels」选片或复制搜索词检索素材。',
        });
      }
    }
