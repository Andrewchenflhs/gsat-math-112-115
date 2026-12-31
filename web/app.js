(() => {
  const DATA = window.GSAT_DATA || { categories: [], questions: [], trends: {} };
  const STORAGE_KEY = "gsat_math_progress_v1";

  const FORMAT_LABEL = {
    single: "單選題",
    multi: "多選題",
    fill: "選填題",
    nonmc: "非選擇題"
  };

  const DIFF_LABEL = { 1: "基礎", 2: "中階", 3: "進階" };

  // State
  let state = loadState();
  let currentView = "overview";
  let overviewSubject = "all"; // all | math_a | math_b

  // Study mode state
  let studyCatId = null;
  let studySubject = "all";
  let studyYear = "all";
  let studyIdx = 0;
  let studyUserInput = null;
  let studySubmitted = false;

  // Mistakes mode state
  let mistakeFilter = "active"; // active | mastered
  let mistakeRedoQueue = null;
  let mistakeRedoIdx = 0;
  let mistakeInput = null;
  let mistakeSubmitted = false;

  // Mock exam state
  let mockSession = null; // { title, questions, answers, flagged, currentIdx, startTime, limitSec, timerId, finished, result }

  function defaultState() {
    return {
      attempts: {},   // qid -> { correct, count, wrongCount, lastAnswer, lastAt }
      mistakes: {},   // qid -> { wrongCount, mastered, lastWrongAt }
      history: []     // { id, type, title, total, correct, score, maxScore, durationSec, at }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return { ...defaultState(), ...parsed };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    updateMistakeBadge();
  }

  function updateMistakeBadge() {
    const activeCount = Object.values(state.mistakes).filter(m => !m.mastered).length;
    const badge = document.getElementById("mistakeCountBadge");
    if (badge) {
      badge.textContent = activeCount;
      badge.className = "badge" + (activeCount === 0 ? " zero" : "");
    }
  }

  function recordAttempt(q, isCorrect, userAns) {
    const now = new Date().toISOString();
    const prev = state.attempts[q.id] || { correct: false, count: 0, wrongCount: 0 };
    state.attempts[q.id] = {
      correct: isCorrect,
      count: prev.count + 1,
      wrongCount: prev.wrongCount + (isCorrect ? 0 : 1),
      lastAnswer: userAns,
      lastAt: now
    };
    if (!isCorrect) {
      const prevM = state.mistakes[q.id] || { wrongCount: 0, mastered: false };
      state.mistakes[q.id] = {
        wrongCount: prevM.wrongCount + 1,
        mastered: false,
        lastWrongAt: now
      };
    }
    saveState();
  }

  function renderMath(el) {
    if (window.renderMathInElement && el) {
      window.renderMathInElement(el, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false }
        ],
        throwOnError: false
      });
    }
  }

  function getCatMap() {
    const map = {};
    (DATA.categories || []).forEach(c => { map[c.id] = c; });
    return map;
  }

  function subjBadge(subj) {
    return subj === "math_a"
      ? `<span class="tag tag-a">數學A</span>`
      : `<span class="tag tag-b">數學B</span>`;
  }

  function normalizeFill(str) {
    return String(str || "").trim().replace(/\s+/g, "").replace(/－/g, "-");
  }

  function gradeQuestion(q, userAns) {
    if (q.format === "single") {
      return String(userAns) === String(q.answer);
    }
    if (q.format === "multi") {
      const expected = String(q.answer).split(",").map(s => s.trim()).filter(Boolean).sort().join(",");
      const got = (Array.isArray(userAns) ? userAns : []).map(String).sort().join(",");
      return expected === got;
    }
    if (q.format === "fill") {
      return normalizeFill(userAns) === normalizeFill(q.answer);
    }
    // nonmc: user self-assesses 'ok' or 'bad'
    return userAns === "ok";
  }

  // GSAT Multi-choice partial score (out of 5 pts): 0 wrong -> 5, 1 wrong -> 3, 2 wrong -> 1, >=3 wrong -> 0
  function scoreMultiGSAT(expectedStr, gotArr) {
    if (!gotArr || gotArr.length === 0) return 0;
    const exp = new Set(String(expectedStr).split(",").map(s => s.trim()).filter(Boolean));
    const got = new Set(gotArr.map(String));
    let k = 0;
    for (let opt = 1; opt <= 5; opt++) {
      const s = String(opt);
      if (exp.has(s) !== got.has(s)) k++;
    }
    return Math.max(0, 5 - 2 * k);
  }

  // Navigation
  document.getElementById("navTabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-btn");
    if (!btn) return;
    switchView(btn.dataset.view);
  });

  function switchView(view) {
    currentView = view;
    document.querySelectorAll(".nav-btn").forEach(b => {
      b.classList.toggle("active", b.dataset.view === view);
    });
    render();
  }

  // Formula Modal
  const formulaModal = document.getElementById("formulaModal");
  document.getElementById("btnFormula").addEventListener("click", () => {
    formulaModal.classList.remove("hidden");
  });
  document.getElementById("closeFormula").addEventListener("click", () => {
    formulaModal.classList.add("hidden");
  });
  formulaModal.addEventListener("click", (e) => {
    if (e.target === formulaModal) formulaModal.classList.add("hidden");
  });
  formulaModal.querySelectorAll("[data-formula]").forEach(btn => {
    btn.addEventListener("click", () => {
      formulaModal.querySelectorAll("[data-formula]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("formulaImg").src = `assets/formulas_${btn.dataset.formula}.png`;
    });
  });

  // Main Render
  function render() {
    const main = document.getElementById("mainView");
    if (currentView === "overview") renderOverview(main);
    else if (currentView === "study") renderStudy(main);
    else if (currentView === "mistakes") renderMistakes(main);
    else if (currentView === "mock") renderMock(main);
    else if (currentView === "history") renderHistory(main);
    renderMath(main);
    updateMistakeBadge();
  }

  // ==================== 1. OVERVIEW ====================
  function renderOverview(main) {
    const qs = DATA.questions || [];
    const filtered = overviewSubject === "all" ? qs : qs.filter(q => q.subject === overviewSubject);
    const cats = DATA.categories || [];

    const catStats = cats.map(c => {
      const cqs = filtered.filter(q => q.category === c.id);
      const aCount = qs.filter(q => q.category === c.id && q.subject === "math_a").length;
      const bCount = qs.filter(q => q.category === c.id && q.subject === "math_b").length;
      const subtopics = [...new Set(cqs.map(q => q.subtopic).filter(Boolean))].slice(0, 5);
      return { ...c, count: cqs.length, aCount, bCount, subtopics };
    }).sort((a, b) => b.count - a.count);

    const maxCount = Math.max(1, ...catStats.map(c => c.count));

    main.innerHTML = `
      <div class="section-header">
        <div>
          <h2>近 4 年學測數學（112–115）題型分析與分類</h2>
          <div class="muted">共收錄 ${qs.length} 題官方試題與截圖（數學A 80 題、數學B 80 題），點擊任一題型即可進入自學練習</div>
        </div>
        <div class="pill-group" id="ovSubjFilter">
          <button class="tab-pill ${overviewSubject === 'all' ? 'active' : ''}" data-subj="all">全部 (${qs.length})</button>
          <button class="tab-pill ${overviewSubject === 'math_a' ? 'active' : ''}" data-subj="math_a">數學A (80)</button>
          <button class="tab-pill ${overviewSubject === 'math_b' ? 'active' : ''}" data-subj="math_b">數學B (80)</button>
        </div>
      </div>

      <div class="grid-4" style="margin-bottom:18px;">
        <div class="stat-card">
          <div class="stat-label">收錄年份</div>
          <div class="stat-value">112–115</div>
          <div class="stat-sub">最近 4 屆大考中心試題</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">核心題型分類</div>
          <div class="stat-value">${cats.length} 類</div>
          <div class="stat-sub">涵蓋 108 課綱數A與數B</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">高頻必考前 3 名</div>
          <div class="stat-value" style="font-size:18px;margin-top:8px;">${catStats.slice(0,3).map(c=>c.name).join("、")}</div>
          <div class="stat-sub">合計佔 ${catStats.slice(0,3).reduce((s,c)=>s+c.count,0)} / ${filtered.length} 題</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">我的已練題數</div>
          <div class="stat-value">${Object.keys(state.attempts).length} / ${qs.length}</div>
          <div class="stat-sub">持續累積熟練度</div>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;">各題型出題頻率分佈</h3>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${catStats.map(c => `
            <div class="ov-bar-row" data-cat="${c.id}" style="cursor:pointer;">
              <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:600;margin-bottom:4px;">
                <span>${c.icon || "📘"} ${c.name} <span class="muted" style="font-weight:400;">(${c.subtopics.join("・")})</span></span>
                <span>${c.count} 題 (${Math.round(c.count / Math.max(1, filtered.length) * 100)}%)</span>
              </div>
              <div class="progress-bar" style="height:10px;">
                <div class="progress-fill" style="width:${(c.count / maxCount) * 100}%"></div>
              </div>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;">共同題型與數A／數B 命題差異分析</h3>
        <div class="grid-2">
          <div class="guide-box" style="margin:0;">
            <h3>📌 數A、數B 共同核心高頻題型</h3>
            <ul style="margin:6px 0 0;padding-left:18px;font-size:14px;">
              <li><strong>排列組合與機率期望值</strong>：每年必考 2～3 題，常結合生活情境（抽獎、路徑、條件機率與貝氏定理）。</li>
              <li><strong>三角函數與三角測量</strong>：正餘弦定理、面積公式與實際測量應用年年入題。</li>
              <li><strong>數列與級數／指對數</strong>：等比成長模型、遞迴數列與對數首尾數／生活倍數計算。</li>
              <li><strong>數據分析</strong>：標準化、相關係數與迴歸直線（最小平方法）為必考基礎分。</li>
            </ul>
          </div>
          <div class="guide-box" style="margin:0;background:linear-gradient(180deg,#f5f3ff 0%,#fff 100%);border-color:#ddd6fe;">
            <h3 style="color:#5b21b6;">🎯 數A vs 數B 鑑別題型重點</h3>
            <ul style="margin:6px 0 0;padding-left:18px;font-size:14px;">
              <li><strong>數學A 專屬重點</strong>：空間向量外積與體積、空間直線與平面、三階方陣與平面線性變換、三角函數疊合與和差角、複數／高階多項式。</li>
              <li><strong>數學B 專屬重點</strong>：圓錐截痕與單點透視、地球經緯度大圓距離、生活化比例與線性規劃、週期現象與平面幾何應用。</li>
              <li><strong>混合題（第 18–20 題）</strong>：皆以題組呈現，第 18 題多為單選引導，19–20 題需書寫推導或計算過程。</li>
            </ul>
          </div>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;">題型分類明細表（點擊進入自學）</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>題型</th><th>數A 題數</th><th>數B 題數</th><th>常見子題型</th><th></th></tr>
            </thead>
            <tbody>
              ${catStats.map(c => `
                <tr>
                  <td><strong>${c.icon || "📘"} ${c.name}</strong></td>
                  <td>${c.aCount} 題</td>
                  <td>${c.bCount} 題</td>
                  <td class="muted">${c.subtopics.join("、")}</td>
                  <td><button class="btn btn-primary btn-sm go-study-btn" data-cat="${c.id}">自學練習 →</button></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    main.querySelectorAll("#ovSubjFilter .tab-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        overviewSubject = btn.dataset.subj;
        render();
      });
    });
    main.querySelectorAll(".ov-bar-row, .go-study-btn").forEach(el => {
      el.addEventListener("click", () => {
        studyCatId = el.dataset.cat;
        studyIdx = 0;
        studyUserInput = null;
        studySubmitted = false;
        switchView("study");
      });
    });
  }

  // ==================== 2. STUDY BY TOPIC ====================
  function renderStudy(main) {
    const cats = DATA.categories || [];
    const qs = DATA.questions || [];

    if (!studyCatId) {
      main.innerHTML = `
        <div class="section-header">
          <div>
            <h2>題型自學練習模式</h2>
            <div class="muted">先掌握各題型核心觀念與公式，再逐題練習歷屆試題與詳解</div>
          </div>
        </div>
        <div class="grid-3">
          ${cats.map(c => {
            const cqs = qs.filter(q => q.category === c.id);
            const done = cqs.filter(q => state.attempts[q.id]?.correct).length;
            const wrong = cqs.filter(q => state.mistakes[q.id] && !state.mistakes[q.id].mastered).length;
            const pct = cqs.length ? Math.round((done / cqs.length) * 100) : 0;
            return `
              <div class="topic-card" data-cat="${c.id}">
                <div>
                  <div class="topic-title">
                    <span>${c.icon || "📘"} ${c.name}</span>
                    ${wrong > 0 ? `<span class="badge">${wrong} 錯題</span>` : ""}
                  </div>
                  <p class="muted" style="margin:6px 0 0;font-size:13px;">${c.description || ""}</p>
                </div>
                <div>
                  <div class="topic-meta" style="margin-bottom:6px;">
                    <span>共 ${cqs.length} 題</span>
                    <span>已答對 ${done} 題 (${pct}%)</span>
                  </div>
                  <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      `;
      main.querySelectorAll(".topic-card").forEach(card => {
        card.addEventListener("click", () => {
          studyCatId = card.dataset.cat;
          studyIdx = 0;
          studyUserInput = null;
          studySubmitted = false;
          render();
        });
      });
      return;
    }

    const cat = getCatMap()[studyCatId];
    let pool = qs.filter(q => q.category === studyCatId);
    if (studySubject !== "all") pool = pool.filter(q => q.subject === studySubject);
    if (studyYear !== "all") pool = pool.filter(q => String(q.year) === studyYear);

    if (studyIdx >= pool.length) studyIdx = Math.max(0, pool.length - 1);
    const q = pool[studyIdx];

    main.innerHTML = `
      <div class="section-header">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
          <button class="btn btn-secondary btn-sm" id="btnBackTopics">← 所有題型</button>
          <h2 style="margin:0;">${cat?.icon || "📘"} ${cat?.name || studyCatId}</h2>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <select id="studySubjSel" class="tab-pill">
            <option value="all" ${studySubject==='all'?'selected':''}>全部考科</option>
            <option value="math_a" ${studySubject==='math_a'?'selected':''}>只看數學A</option>
            <option value="math_b" ${studySubject==='math_b'?'selected':''}>只看數學B</option>
          </select>
          <select id="studyYearSel" class="tab-pill">
            <option value="all" ${studyYear==='all'?'selected':''}>全部年份</option>
            <option value="115" ${studyYear==='115'?'selected':''}>115 學年度</option>
            <option value="114" ${studyYear==='114'?'selected':''}>114 學年度</option>
            <option value="113" ${studyYear==='113'?'selected':''}>113 學年度</option>
            <option value="112" ${studyYear==='112'?'selected':''}>112 學年度</option>
          </select>
        </div>
      </div>

      <div class="guide-box">
        <h3>📖 題型自學重點與核心公式</h3>
        <div style="font-size:14px;">${cat?.guide || cat?.description || ""}</div>
      </div>

      ${pool.length === 0 ? `<div class="card">目前篩選條件下沒有題目，請切換考科或年份。</div>` : `
        <div class="card" style="margin-bottom:14px;padding:12px 16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <span class="muted">題目導覽（第 ${studyIdx + 1} / ${pool.length} 題）</span>
            <span class="muted" style="font-size:12px;">綠框：曾答對｜紅框：錯題待複習</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${pool.map((pq, i) => {
              const att = state.attempts[pq.id];
              const isM = state.mistakes[pq.id] && !state.mistakes[pq.id].mastered;
              let cls = "mock-num-btn";
              if (i === studyIdx) cls += " current";
              if (isM) cls += " flagged";
              else if (att?.correct) cls += " answered";
              return `<button class="${cls}" style="width:auto;padding:0 10px;" data-qidx="${i}">${pq.year}${pq.subject==='math_a'?'A':'B'}-${pq.qnum}</button>`;
            }).join("")}
          </div>
        </div>
        ${renderQuestionCard(q, "study", studyUserInput, studySubmitted)}
      `}
    `;

    document.getElementById("btnBackTopics").addEventListener("click", () => {
      studyCatId = null;
      render();
    });
    document.getElementById("studySubjSel").addEventListener("change", (e) => {
      studySubject = e.target.value;
      studyIdx = 0; studyUserInput = null; studySubmitted = false;
      render();
    });
    document.getElementById("studyYearSel").addEventListener("change", (e) => {
      studyYear = e.target.value;
      studyIdx = 0; studyUserInput = null; studySubmitted = false;
      render();
    });
    main.querySelectorAll("[data-qidx]").forEach(btn => {
      btn.addEventListener("click", () => {
        studyIdx = Number(btn.dataset.qidx);
        studyUserInput = null;
        studySubmitted = false;
        render();
      });
    });

    if (q) {
      bindQuestionCardEvents(main, q, "study", {
        getInput: () => studyUserInput,
        setInput: (v) => { studyUserInput = v; },
        onSubmit: (isCorrect, val) => {
          studySubmitted = true;
          recordAttempt(q, isCorrect, val);
          state.history.unshift({
            id: Date.now(),
            type: "practice",
            title: `${cat?.name || ""}｜${q.year} ${q.subject === "math_a" ? "數A" : "數B"} 第${q.qnum}題`,
            total: 1,
            correct: isCorrect ? 1 : 0,
            score: isCorrect ? 100 : 0,
            maxScore: 100,
            durationSec: 0,
            at: new Date().toISOString()
          });
          if (state.history.length > 200) state.history.length = 200;
          saveState();
          render();
        },
        onNext: studyIdx < pool.length - 1 ? () => {
          studyIdx++; studyUserInput = null; studySubmitted = false; render();
        } : null,
        onPrev: studyIdx > 0 ? () => {
          studyIdx--; studyUserInput = null; studySubmitted = false; render();
        } : null
      });
    }
  }

  function renderQuestionCard(q, mode, userInput, submitted) {
    const isMC = q.format === "single" || q.format === "multi";
    const isFill = q.format === "fill";
    const isNonMC = q.format === "nonmc";

    let inputHtml = "";
    if (q.format === "single") {
      inputHtml = `<div class="option-buttons">
        ${[1,2,3,4,5].map(n => {
          let cls = "opt-btn";
          if (submitted) {
            if (String(n) === String(q.answer)) cls += " correct";
            else if (String(n) === String(userInput)) cls += " wrong";
          } else if (String(n) === String(userInput)) cls += " selected";
          return `<button class="${cls}" data-opt="${n}" ${submitted ? "disabled" : ""}>(${n})</button>`;
        }).join("")}
      </div>`;
    } else if (q.format === "multi") {
      const sel = new Set((Array.isArray(userInput) ? userInput : []).map(String));
      const exp = new Set(String(q.answer).split(",").map(s => s.trim()));
      inputHtml = `<div class="muted" style="margin-bottom:8px;">多選題（可複選多個選項，選好後按「送出答案」）：</div>
        <div class="option-buttons">
          ${[1,2,3,4,5].map(n => {
            const s = String(n);
            let cls = "opt-btn";
            if (submitted) {
              if (exp.has(s)) cls += " correct";
              else if (sel.has(s)) cls += " wrong";
            } else if (sel.has(s)) cls += " selected";
            return `<button class="${cls}" data-opt="${n}" ${submitted ? "disabled" : ""}>(${n})</button>`;
          }).join("")}
        </div>`;
    } else if (isFill) {
      inputHtml = `<div class="muted" style="margin-bottom:8px;">選填題（請依題號空格順序輸入數字或負號 -，例如 <code>-35</code> 或 <code>24</code>）：</div>
        <input type="text" class="fill-input" id="fillAnsInput" value="${userInput || ""}" placeholder="輸入答案..." ${submitted ? "disabled" : ""} />`;
    } else if (isNonMC) {
      inputHtml = `<div class="muted" style="margin-bottom:8px;">非選擇題：請先在紙上推導作答，再點擊「顯示解析與評分原則」並自我檢核。</div>`;
    }

    let feedbackHtml = "";
    if (submitted) {
      const ok = gradeQuestion(q, userInput);
      const officialAns = isNonMC ? (q.nonmc_answer || "詳見評分原則") : q.answer;
      feedbackHtml = `
        <div class="feedback-banner ${ok ? "ok" : "bad"}">
          <span>${ok ? "✅ 答對了！觀念很穩！" : `❌ 再檢查看看！官方參考答案：${officialAns}`}</span>
          ${mode === "mistake" && ok ? `<button class="btn btn-success btn-sm" id="btnMarkMastered">✓ 標記為已掌握</button>` : ""}
        </div>
        <div class="solution-box">
          <h4>💡 詳解與解題步驟</h4>
          ${q.key_concepts?.length ? `<div style="margin-bottom:8px;">${q.key_concepts.map(k => `<span class="tag">${k}</span>`).join(" ")}</div>` : ""}
          <div class="solution-content">${escapeHtml(q.solution || "暫無詳解")}</div>
          ${q.rubric ? `<div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--border);font-size:13px;color:var(--text-muted);"><strong>官方評分原則：</strong><br/>${escapeHtml(q.rubric)}</div>` : ""}
        </div>
      `;
    }

    return `
      <div class="card">
        <div class="q-header">
          <div class="q-tags">
            ${subjBadge(q.subject)}
            <span class="tag">${q.year} 學年度 第 ${q.qnum} 題</span>
            <span class="tag">${FORMAT_LABEL[q.format] || q.format}</span>
            <span class="tag tag-diff-${q.difficulty || 2}">${DIFF_LABEL[q.difficulty || 2]}</span>
            ${q.subtopic ? `<span class="tag">${q.subtopic}</span>` : ""}
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn btn-ghost btn-sm" id="btnPrevQ">← 上一題</button>
            <button class="btn btn-ghost btn-sm" id="btnNextQ">下一題 →</button>
          </div>
        </div>

        <div class="q-image-box">
          ${q.stem_image ? `
            <img src="${q.stem_image}" alt="題組題幹" />
            <div class="stem-divider">▼ 第 ${q.qnum} 小題</div>
          ` : ""}
          <img src="${q.image}" alt="${q.id}" />
        </div>

        <div class="answer-area">
          ${inputHtml}
          <div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;">
            ${!submitted ? (
              isNonMC
                ? `<button class="btn btn-primary" id="btnRevealNonMC">顯示解析與評分原則</button>`
                : `<button class="btn btn-primary" id="btnSubmitQ">送出答案</button>`
            ) : ""}
            ${!submitted && isNonMC ? `
              <button class="btn btn-success hidden" id="btnSelfOk">✓ 我算對了</button>
              <button class="btn btn-danger hidden" id="btnSelfBad">✗ 算錯／需加強（加入錯題本）</button>
            ` : ""}
          </div>
          ${isNonMC && !submitted ? `<div id="nonmcPreview" class="hidden"></div>` : ""}
        </div>

        ${feedbackHtml}
      </div>
    `;
  }

  function bindQuestionCardEvents(container, q, mode, handlers) {
    const prevBtn = document.getElementById("btnPrevQ");
    const nextBtn = document.getElementById("btnNextQ");
    if (prevBtn) {
      if (handlers.onPrev) prevBtn.addEventListener("click", handlers.onPrev);
      else prevBtn.disabled = true;
    }
    if (nextBtn) {
      if (handlers.onNext) nextBtn.addEventListener("click", handlers.onNext);
      else nextBtn.disabled = true;
    }

    if (q.format === "single") {
      container.querySelectorAll("[data-opt]").forEach(btn => {
        btn.addEventListener("click", () => {
          handlers.setInput(btn.dataset.opt);
          container.querySelectorAll("[data-opt]").forEach(b => b.classList.toggle("selected", b === btn));
        });
      });
    } else if (q.format === "multi") {
      container.querySelectorAll("[data-opt]").forEach(btn => {
        btn.addEventListener("click", () => {
          const cur = new Set((Array.isArray(handlers.getInput()) ? handlers.getInput() : []).map(String));
          const val = String(btn.dataset.opt);
          if (cur.has(val)) cur.delete(val); else cur.add(val);
          handlers.setInput([...cur].sort());
          btn.classList.toggle("selected", cur.has(val));
        });
      });
    } else if (q.format === "fill") {
      const inp = document.getElementById("fillAnsInput");
      if (inp) {
        inp.addEventListener("input", () => handlers.setInput(inp.value));
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") document.getElementById("btnSubmitQ")?.click();
        });
      }
    }

    const submitBtn = document.getElementById("btnSubmitQ");
    if (submitBtn) {
      submitBtn.addEventListener("click", () => {
        const val = handlers.getInput();
        if (q.format === "single" && !val) return alert("請先選擇一個選項！");
        if (q.format === "multi" && (!val || val.length === 0)) return alert("請至少選擇一個選項！");
        if (q.format === "fill" && !normalizeFill(val)) return alert("請輸入答案！");
        handlers.onSubmit(gradeQuestion(q, val), val);
      });
    }

    const revealBtn = document.getElementById("btnRevealNonMC");
    if (revealBtn) {
      revealBtn.addEventListener("click", () => {
        revealBtn.classList.add("hidden");
        document.getElementById("btnSelfOk").classList.remove("hidden");
        document.getElementById("btnSelfBad").classList.remove("hidden");
        const preview = document.getElementById("nonmcPreview");
        preview.classList.remove("hidden");
        preview.innerHTML = `
          <div class="solution-box">
            <h4>💡 官方參考答案：${escapeHtml(q.nonmc_answer || "詳見評分原則")}</h4>
            <div class="solution-content">${escapeHtml(q.solution || "")}</div>
            ${q.rubric ? `<div style="margin-top:10px;font-size:13px;color:var(--text-muted);"><strong>官方評分原則：</strong><br/>${escapeHtml(q.rubric)}</div>` : ""}
          </div>
        `;
        renderMath(preview);
      });
      document.getElementById("btnSelfOk")?.addEventListener("click", () => handlers.onSubmit(true, "ok"));
      document.getElementById("btnSelfBad")?.addEventListener("click", () => handlers.onSubmit(false, "bad"));
    }

    const masterBtn = document.getElementById("btnMarkMastered");
    if (masterBtn) {
      masterBtn.addEventListener("click", () => {
        if (state.mistakes[q.id]) {
          state.mistakes[q.id].mastered = true;
          saveState();
          alert("已標記為「已掌握」！繼續保持 💪");
          if (handlers.onNext) handlers.onNext();
          else { mistakeRedoQueue = null; render(); }
        }
      });
    }
  }

  // ==================== 3. MISTAKES ====================
  function renderMistakes(main) {
    const qsMap = Object.fromEntries((DATA.questions || []).map(q => [q.id, q]));
    const catMap = getCatMap();

    if (mistakeRedoQueue) {
      const q = mistakeRedoQueue[mistakeRedoIdx];
      if (!q) { mistakeRedoQueue = null; render(); return; }
      main.innerHTML = `
        <div class="section-header">
          <div style="display:flex;align-items:center;gap:12px;">
            <button class="btn btn-secondary btn-sm" id="btnExitRedo">← 返回錯題列表</button>
            <h2 style="margin:0;">錯題重作模式（第 ${mistakeRedoIdx + 1} / ${mistakeRedoQueue.length} 題）</h2>
          </div>
        </div>
        ${renderQuestionCard(q, "mistake", mistakeInput, mistakeSubmitted)}
      `;
      document.getElementById("btnExitRedo").addEventListener("click", () => {
        mistakeRedoQueue = null;
        render();
      });
      bindQuestionCardEvents(main, q, "mistake", {
        getInput: () => mistakeInput,
        setInput: (v) => { mistakeInput = v; },
        onSubmit: (isCorrect, val) => {
          mistakeSubmitted = true;
          recordAttempt(q, isCorrect, val);
          render();
        },
        onNext: mistakeRedoIdx < mistakeRedoQueue.length - 1 ? () => {
          mistakeRedoIdx++; mistakeInput = null; mistakeSubmitted = false; render();
        } : null,
        onPrev: mistakeRedoIdx > 0 ? () => {
          mistakeRedoIdx--; mistakeInput = null; mistakeSubmitted = false; render();
        } : null
      });
      return;
    }

    const entries = Object.entries(state.mistakes)
      .map(([qid, m]) => ({ q: qsMap[qid], ...m }))
      .filter(x => x.q && (mistakeFilter === "active" ? !x.mastered : x.mastered))
      .sort((a, b) => new Date(b.lastWrongAt) - new Date(a.lastWrongAt));

    main.innerHTML = `
      <div class="section-header">
        <div>
          <h2>錯題記錄與重作本</h2>
          <div class="muted">凡是在自學或模擬考答錯的題目都會自動收錄於此，反覆重作直到完全掌握！</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <div class="pill-group">
            <button class="tab-pill ${mistakeFilter === 'active' ? 'active' : ''}" data-mf="active">待複習 (${Object.values(state.mistakes).filter(m=>!m.mastered).length})</button>
            <button class="tab-pill ${mistakeFilter === 'mastered' ? 'active' : ''}" data-mf="mastered">已掌握 (${Object.values(state.mistakes).filter(m=>m.mastered).length})</button>
          </div>
          ${entries.length > 0 ? `<button class="btn btn-primary" id="btnStartAllRedo">🔥 全部開始重作 (${entries.length})</button>` : ""}
        </div>
      </div>

      ${entries.length === 0 ? `
        <div class="card" style="text-align:center;padding:48px 20px;">
          <div style="font-size:36px;margin-bottom:8px;">🎉</div>
          <h3 style="margin:0 0 6px;">${mistakeFilter === 'active' ? '目前沒有待複習的錯題！' : '尚未有已掌握的錯題記錄'}</h3>
          <div class="muted">前往「題型自學」或「模擬考試」開始練習吧！</div>
        </div>
      ` : `
        <div class="grid-2">
          ${entries.map((item, idx) => `
            <div class="card" style="margin:0;display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
              <div>
                <div class="q-tags" style="margin-bottom:8px;">
                  ${subjBadge(item.q.subject)}
                  <span class="tag">${item.q.year} 第 ${item.q.qnum} 題</span>
                  <span class="tag">${catMap[item.q.category]?.name || ""}</span>
                  <span class="tag tag-diff-3">錯 ${item.wrongCount} 次</span>
                </div>
                <div style="font-weight:600;font-size:14px;">${item.q.summary || item.q.subtopic || ""}</div>
              </div>
              <div style="display:flex;gap:8px;justify-content:flex-end;">
                <button class="btn btn-ghost btn-sm toggle-master-btn" data-qid="${item.q.id}">
                  ${item.mastered ? "移回待複習" : "標記已掌握"}
                </button>
                <button class="btn btn-primary btn-sm redo-one-btn" data-idx="${idx}">重作此題 →</button>
              </div>
            </div>
          `).join("")}
        </div>
      `}
    `;

    main.querySelectorAll("[data-mf]").forEach(btn => {
      btn.addEventListener("click", () => { mistakeFilter = btn.dataset.mf; render(); });
    });
    document.getElementById("btnStartAllRedo")?.addEventListener("click", () => {
      mistakeRedoQueue = entries.map(e => e.q);
      mistakeRedoIdx = 0; mistakeInput = null; mistakeSubmitted = false;
      render();
    });
    main.querySelectorAll(".redo-one-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        mistakeRedoQueue = entries.map(e => e.q);
        mistakeRedoIdx = Number(btn.dataset.idx);
        mistakeInput = null; mistakeSubmitted = false;
        render();
      });
    });
    main.querySelectorAll(".toggle-master-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.qid;
        if (state.mistakes[qid]) {
          state.mistakes[qid].mastered = !state.mistakes[qid].mastered;
          saveState();
          render();
        }
      });
    });
  }

  // ==================== 4. MOCK EXAM ====================
  function renderMock(main) {
    if (!mockSession) {
      const cats = DATA.categories || [];
      main.innerHTML = `
        <div class="section-header">
          <div>
            <h2>模擬考試中心</h2>
            <div class="muted">可選擇「完整學測全真模擬」或「自訂題型與題數」進行計時測驗</div>
          </div>
        </div>

        <div class="grid-2">
          <!-- Mode A: Full GSAT Mock -->
          <div class="card" style="margin:0;">
            <h3 style="margin:0 0 8px;">📝 完整學測全真模擬（20 題／100 分鐘）</h3>
            <p class="muted" style="margin:0 0 14px;">比照大考中心真實配分：單選 6 題（每題 5 分）、多選 6 題（每題 5 分，錯 1 個扣 2 分）、選填 5 題（每題 5 分）、混合題 3 題（15 分）。</p>
            <div style="margin-bottom:12px;">
              <label style="font-weight:600;font-size:13px;display:block;margin-bottom:6px;">選擇試卷模式：</label>
              <select id="fullMockSelect" class="fill-input" style="width:100%;font-size:15px;">
                <option value="115_math_a">115 學年度 學測數學A 原卷（20 題）</option>
                <option value="115_math_b">115 學年度 學測數學B 原卷（20 題）</option>
                <option value="114_math_a">114 學年度 學測數學A 原卷（20 題）</option>
                <option value="114_math_b">114 學年度 學測數學B 原卷（20 題）</option>
                <option value="113_math_a">113 學年度 學測數學A 原卷（20 題）</option>
                <option value="113_math_b">113 學年度 學測數學B 原卷（20 題）</option>
                <option value="112_math_a">112 學年度 學測數學A 原卷（20 題）</option>
                <option value="112_math_b">112 學年度 學測數學B 原卷（20 題）</option>
                <option value="rand_math_a">🎲 仿學測隨機組卷：數學A（6單+6多+5填+3混）</option>
                <option value="rand_math_b">🎲 仿學測隨機組卷：數學B（6單+6多+5填+3混）</option>
              </select>
            </div>
            <button class="btn btn-primary" id="btnStartFullMock" style="width:100%;">開始完整學測模擬 →</button>
          </div>

          <!-- Mode B: Custom Mock -->
          <div class="card" style="margin:0;">
            <h3 style="margin:0 0 8px;">⚙️ 自訂題型模擬練習</h3>
            <p class="muted" style="margin:0 0 12px;">針對弱點題型自由組卷，設定題數與考科進行強化測驗。</p>

            <div style="display:flex;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
              <div style="flex:1;min-width:120px;">
                <label style="font-weight:600;font-size:13px;display:block;margin-bottom:4px;">考科範圍</label>
                <select id="customSubj" class="fill-input" style="width:100%;font-size:14px;padding:8px;">
                  <option value="all">數A + 數B 混合</option>
                  <option value="math_a">僅 數學A</option>
                  <option value="math_b">僅 數學B</option>
                </select>
              </div>
              <div style="flex:1;min-width:120px;">
                <label style="font-weight:600;font-size:13px;display:block;margin-bottom:4px;">題目數量</label>
                <select id="customCount" class="fill-input" style="width:100%;font-size:14px;padding:8px;">
                  <option value="5">5 題（約 20 分鐘）</option>
                  <option value="10" selected>10 題（約 40 分鐘）</option>
                  <option value="15">15 題（約 60 分鐘）</option>
                  <option value="20">20 題（約 80 分鐘）</option>
                </select>
              </div>
            </div>

            <label style="font-weight:600;font-size:13px;display:block;margin-bottom:6px;">
              選擇測驗題型（<a href="#" id="toggleAllCats">全選／全不選</a>）：
            </label>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:6px;margin-bottom:14px;max-height:190px;overflow-y:auto;padding:4px;">
              ${cats.map(c => `
                <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;">
                  <input type="checkbox" class="custom-cat-cb" value="${c.id}" checked />
                  <span>${c.name}</span>
                </label>
              `).join("")}
            </div>
            <button class="btn btn-success" id="btnStartCustomMock" style="width:100%;">開始自訂模擬考 →</button>
          </div>
        </div>
      `;

      document.getElementById("toggleAllCats").addEventListener("click", (e) => {
        e.preventDefault();
        const cbs = [...main.querySelectorAll(".custom-cat-cb")];
        const allChecked = cbs.every(cb => cb.checked);
        cbs.forEach(cb => { cb.checked = !allChecked; });
      });

      document.getElementById("btnStartFullMock").addEventListener("click", () => {
        const val = document.getElementById("fullMockSelect").value;
        startFullMock(val);
      });

      document.getElementById("btnStartCustomMock").addEventListener("click", () => {
        const subj = document.getElementById("customSubj").value;
        const count = Number(document.getElementById("customCount").value);
        const selCats = [...main.querySelectorAll(".custom-cat-cb:checked")].map(cb => cb.value);
        if (selCats.length === 0) return alert("請至少勾選一種題型！");
        startCustomMock(subj, count, selCats);
      });
      return;
    }

    // If finished -> Show Score Report & Review
    if (mockSession.finished) {
      const res = mockSession.result;
      const catMap = getCatMap();
      main.innerHTML = `
        <div class="section-header">
          <div>
            <h2>📊 模擬考成績單：${mockSession.title}</h2>
            <div class="muted">作答時間：${formatDuration(res.durationSec)}｜答錯題目已自動收錄至「錯題重作本」</div>
          </div>
          <button class="btn btn-primary" id="btnNewMock">返回模擬考大廳</button>
        </div>

        <div class="grid-4" style="margin-bottom:18px;">
          <div class="stat-card">
            <div class="stat-label">模擬總分</div>
            <div class="stat-value" style="color:var(--primary);">${res.score} / ${res.maxScore}</div>
            <div class="stat-sub">得分率 ${Math.round((res.score / Math.max(1, res.maxScore)) * 100)}%</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">完全答對題數</div>
            <div class="stat-value" style="color:var(--success);">${res.correctCount} / ${res.total}</div>
            <div class="stat-sub">正確率 ${Math.round((res.correctCount / Math.max(1, res.total)) * 100)}%</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">作答耗時</div>
            <div class="stat-value">${formatDuration(res.durationSec)}</div>
            <div class="stat-sub">平均每題 ${Math.round(res.durationSec / Math.max(1, res.total))} 秒</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">待複習錯題</div>
            <div class="stat-value" style="color:var(--danger);">${res.wrongCount} 題</div>
            <div class="stat-sub">已加入錯題本</div>
          </div>
        </div>

        <div class="card">
          <h3 style="margin:0 0 12px;">逐題作答檢討與詳解</h3>
          <div style="display:flex;flex-direction:column;gap:14px;">
            ${mockSession.questions.map((q, i) => {
              const item = res.items[i];
              return `
                <div style="border:1px solid var(--border);border-radius:10px;padding:14px;background:${item.isCorrect ? '#f0fdf4' : '#fef2f2'};">
                  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
                    <div class="q-tags">
                      <strong>第 ${i + 1} 題</strong>
                      ${subjBadge(q.subject)}
                      <span class="tag">${q.year} 第 ${q.qnum} 題</span>
                      <span class="tag">${catMap[q.category]?.name || ""}</span>
                    </div>
                    <div>
                      <strong>${item.isCorrect ? "✅ 正確" : "❌ 錯誤"}（+${item.earned} / ${item.possible} 分）</strong>
                    </div>
                  </div>
                  <div class="q-image-box" style="margin-bottom:10px;">
                    ${q.stem_image ? `<img src="${q.stem_image}" alt="題組" /><div class="stem-divider">▼ 小題</div>` : ""}
                    <img src="${q.image}" alt="${q.id}" />
                  </div>
                  <div style="font-size:14px;margin-bottom:8px;">
                    你的作答：<strong>${item.userDisplay || "未作答"}</strong> ｜ 官方答案：<strong>${q.format === "nonmc" ? (q.nonmc_answer || "詳見評分原則") : q.answer}</strong>
                  </div>
                  <details>
                    <summary style="cursor:pointer;font-weight:600;color:var(--primary);">展開詳解與評分原則</summary>
                    <div class="solution-box" style="margin-top:8px;">
                      <div class="solution-content">${escapeHtml(q.solution || "")}</div>
                      ${q.rubric ? `<div style="margin-top:8px;font-size:13px;color:var(--text-muted);"><strong>評分原則：</strong><br/>${escapeHtml(q.rubric)}</div>` : ""}
                    </div>
                  </details>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      `;
      document.getElementById("btnNewMock").addEventListener("click", () => {
        mockSession = null;
        render();
      });
      return;
    }

    // Active Mock Exam Runner
    const idx = mockSession.currentIdx;
    const q = mockSession.questions[idx];
    const userAns = mockSession.answers[idx];
    const catMap = getCatMap();

    main.innerHTML = `
      <div class="section-header">
        <div>
          <h2 style="margin:0;">${mockSession.title}</h2>
          <div class="muted">第 ${idx + 1} / ${mockSession.questions.length} 題（${catMap[q.category]?.name || ""}）</div>
        </div>
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="timer-box" id="mockTimerDisplay">--:--</div>
          <button class="btn btn-danger" id="btnFinishMock">交卷看成績</button>
        </div>
      </div>

      <div class="mock-layout">
        <div>
          <div class="card">
            <div class="q-header">
              <div class="q-tags">
                <strong>第 ${idx + 1} 題</strong>
                ${subjBadge(q.subject)}
                <span class="tag">${q.year} 學年度 原第 ${q.qnum} 題</span>
                <span class="tag">${FORMAT_LABEL[q.format]}</span>
              </div>
              <button class="btn btn-ghost btn-sm" id="btnFlagMock">
                ${mockSession.flagged.has(idx) ? "🚩 已標記" : "🏳️ 標記此題"}
              </button>
            </div>
            <div class="q-image-box">
              ${q.stem_image ? `<img src="${q.stem_image}" alt="題組" /><div class="stem-divider">▼ 第 ${q.qnum} 小題</div>` : ""}
              <img src="${q.image}" alt="${q.id}" />
            </div>
            <div class="answer-area">
              ${renderMockInput(q, userAns)}
            </div>
            <div style="display:flex;justify-content:space-between;">
              <button class="btn btn-secondary" id="mockPrevBtn" ${idx === 0 ? "disabled" : ""}>← 上一題</button>
              <button class="btn btn-primary" id="mockNextBtn" ${idx === mockSession.questions.length - 1 ? "disabled" : ""}>下一題 →</button>
            </div>
          </div>
        </div>

        <div class="card" style="position:sticky;top:74px;">
          <h4 style="margin:0 0 10px;">題號導覽</h4>
          <div class="mock-nav-grid">
            ${mockSession.questions.map((_, i) => {
              let cls = "mock-num-btn";
              if (i === idx) cls += " current";
              if (mockSession.flagged.has(i)) cls += " flagged";
              else if (hasMockAnswer(mockSession.answers[i])) cls += " answered";
              return `<button class="${cls}" data-mnav="${i}">${i + 1}</button>`;
            }).join("")}
          </div>
          <div class="muted" style="margin-top:12px;font-size:12px;">
            藍底：已作答｜黃底：已標記｜白底：未作答
          </div>
        </div>
      </div>
    `;

    updateTimerDisplay();
    document.getElementById("btnFinishMock").addEventListener("click", () => {
      if (confirm("確定要交卷並結算成績嗎？")) finishMockSession();
    });
    document.getElementById("btnFlagMock").addEventListener("click", () => {
      if (mockSession.flagged.has(idx)) mockSession.flagged.delete(idx);
      else mockSession.flagged.add(idx);
      render();
    });
    document.getElementById("mockPrevBtn").addEventListener("click", () => {
      mockSession.currentIdx--; render();
    });
    document.getElementById("mockNextBtn").addEventListener("click", () => {
      mockSession.currentIdx++; render();
    });
    main.querySelectorAll("[data-mnav]").forEach(b => {
      b.addEventListener("click", () => { mockSession.currentIdx = Number(b.dataset.mnav); render(); });
    });

    // Bind mock inputs
    if (q.format === "single") {
      main.querySelectorAll("[data-opt]").forEach(b => {
        b.addEventListener("click", () => {
          mockSession.answers[idx] = b.dataset.opt;
          render();
        });
      });
    } else if (q.format === "multi") {
      main.querySelectorAll("[data-opt]").forEach(b => {
        b.addEventListener("click", () => {
          const cur = new Set((Array.isArray(mockSession.answers[idx]) ? mockSession.answers[idx] : []).map(String));
          const v = String(b.dataset.opt);
          if (cur.has(v)) cur.delete(v); else cur.add(v);
          mockSession.answers[idx] = [...cur].sort();
          render();
        });
      });
    } else if (q.format === "fill") {
      const inp = document.getElementById("mockFillInput");
      inp?.addEventListener("input", () => { mockSession.answers[idx] = inp.value; });
    } else if (q.format === "nonmc") {
      main.querySelectorAll("[data-nonmc]").forEach(b => {
        b.addEventListener("click", () => {
          mockSession.answers[idx] = b.dataset.nonmc;
          render();
        });
      });
    }
  }

  function renderMockInput(q, userAns) {
    if (q.format === "single") {
      return `<div class="option-buttons">${[1,2,3,4,5].map(n =>
        `<button class="opt-btn ${String(userAns)===String(n)?'selected':''}" data-opt="${n}">(${n})</button>`
      ).join("")}</div>`;
    }
    if (q.format === "multi") {
      const sel = new Set((Array.isArray(userAns) ? userAns : []).map(String));
      return `<div class="muted" style="margin-bottom:8px;">多選題（可複選）：</div>
        <div class="option-buttons">${[1,2,3,4,5].map(n =>
          `<button class="opt-btn ${sel.has(String(n))?'selected':''}" data-opt="${n}">(${n})</button>`
        ).join("")}</div>`;
    }
    if (q.format === "fill") {
      return `<div class="muted" style="margin-bottom:8px;">選填題（請輸入數字與負號 -）：</div>
        <input type="text" class="fill-input" id="mockFillInput" value="${userAns || ""}" placeholder="輸入答案..." />`;
    }
    return `<div class="muted" style="margin-bottom:8px;">非選擇題：請在紙上完成作答（交卷後可對照官方評分原則與詳解）。</div>
      <div style="display:flex;gap:8px;">
        <button class="btn ${userAns==='done'?'btn-primary':'btn-secondary'}" data-nonmc="done">✓ 我已在紙上作答完成</button>
      </div>`;
  }

  function hasMockAnswer(v) {
    if (Array.isArray(v)) return v.length > 0;
    return v !== undefined && v !== null && String(v).trim() !== "";
  }

  function startFullMock(key) {
    const qs = DATA.questions || [];
    let picked = [];
    let title = "";
    if (key.startsWith("rand_")) {
      const subj = key.replace("rand_", "");
      const pool = qs.filter(q => q.subject === subj);
      const singles = shuffle(pool.filter(q => q.format === "single")).slice(0, 6);
      const multis = shuffle(pool.filter(q => q.format === "multi")).slice(0, 6);
      const fills = shuffle(pool.filter(q => q.format === "fill")).slice(0, 5);
      // pick one random stem (18-20)
      const years = [...new Set(pool.map(q => q.year))];
      const ry = years[Math.floor(Math.random() * years.length)];
      const group = pool.filter(q => q.year === ry && q.qnum >= 18).sort((a,b)=>a.qnum-b.qnum);
      picked = [...singles, ...multis, ...fills, ...group];
      title = `仿學測隨機組卷（${subj === "math_a" ? "數學A" : "數學B"}）`;
    } else {
      const [yr, subj] = [key.split("_")[0], key.slice(4)];
      picked = qs.filter(q => String(q.year) === yr && q.subject === subj).sort((a,b) => a.qnum - b.qnum);
      title = `${yr} 學年度學測 ${subj === "math_a" ? "數學A" : "數學B"} 全真模擬`;
    }
    launchMockSession(title, picked, 100 * 60);
  }

  function startCustomMock(subj, count, catIds) {
    let pool = (DATA.questions || []).filter(q => catIds.includes(q.category));
    if (subj !== "all") pool = pool.filter(q => q.subject === subj);
    const picked = shuffle(pool).slice(0, count);
    if (picked.length === 0) return alert("所選條件下沒有足夠題目！");
    const title = `自訂模擬考（${picked.length} 題）`;
    launchMockSession(title, picked, picked.length * 4 * 60);
  }

  function launchMockSession(title, questions, limitSec) {
    if (mockSession?.timerId) clearInterval(mockSession.timerId);
    mockSession = {
      title,
      questions,
      answers: {},
      flagged: new Set(),
      currentIdx: 0,
      startTime: Date.now(),
      limitSec,
      finished: false,
      result: null,
      timerId: setInterval(() => {
        if (!mockSession || mockSession.finished) return;
        updateTimerDisplay();
      }, 1000)
    };
    render();
  }

  function updateTimerDisplay() {
    const el = document.getElementById("mockTimerDisplay");
    if (!el || !mockSession) return;
    const elapsed = Math.floor((Date.now() - mockSession.startTime) / 1000);
    const remain = Math.max(0, mockSession.limitSec - elapsed);
    const mm = String(Math.floor(remain / 60)).padStart(2, "0");
    const ss = String(remain % 60).padStart(2, "0");
    el.textContent = `${mm}:${ss}`;
    el.classList.toggle("urgent", remain <= 300);
    if (remain === 0 && !mockSession.finished) finishMockSession();
  }

  function finishMockSession() {
    if (!mockSession || mockSession.finished) return;
    clearInterval(mockSession.timerId);
    const durationSec = Math.floor((Date.now() - mockSession.startTime) / 1000);
    let score = 0, maxScore = 0, correctCount = 0, wrongCount = 0;

    const items = mockSession.questions.map((q, i) => {
      const ans = mockSession.answers[i];
      const possible = 5;
      maxScore += possible;
      let earned = 0;
      let isCorrect = false;
      let userDisplay = "";

      if (q.format === "single") {
        userDisplay = ans ? `(${ans})` : "未作答";
        isCorrect = String(ans) === String(q.answer);
        earned = isCorrect ? 5 : 0;
      } else if (q.format === "multi") {
        userDisplay = Array.isArray(ans) && ans.length ? ans.map(x=>`(${x})`).join(",") : "未作答";
        earned = scoreMultiGSAT(q.answer, ans);
        isCorrect = earned === 5;
      } else if (q.format === "fill") {
        userDisplay = ans || "未作答";
        isCorrect = normalizeFill(ans) === normalizeFill(q.answer);
        earned = isCorrect ? 5 : 0;
      } else {
        userDisplay = ans === "done" ? "已在紙上作答（請依詳解核對）" : "未作答";
        isCorrect = ans === "done";
        earned = isCorrect ? 5 : 0;
      }

      score += earned;
      if (isCorrect) correctCount++;
      else wrongCount++;

      if (q.format !== "nonmc") {
        recordAttempt(q, isCorrect, userDisplay);
      }
      return { isCorrect, earned, possible, userDisplay };
    });

    mockSession.finished = true;
    mockSession.result = {
      score, maxScore, correctCount, wrongCount,
      total: mockSession.questions.length,
      durationSec,
      items
    };

    state.history.unshift({
      id: Date.now(),
      type: "mock",
      title: mockSession.title,
      total: mockSession.questions.length,
      correct: correctCount,
      score,
      maxScore,
      durationSec,
      at: new Date().toISOString()
    });
    if (state.history.length > 200) state.history.length = 200;
    saveState();
    render();
  }

  // ==================== 5. HISTORY ====================
  function renderHistory(main) {
    const qs = DATA.questions || [];
    const cats = DATA.categories || [];
    const attemptedIds = Object.keys(state.attempts);
    const totalAttempts = attemptedIds.reduce((s, id) => s + state.attempts[id].count, 0);
    const totalCorrectNow = attemptedIds.filter(id => state.attempts[id].correct).length;
    const acc = attemptedIds.length ? Math.round((totalCorrectNow / attemptedIds.length) * 100) : 0;

    const mocks = state.history.filter(h => h.type === "mock").slice(0, 15).reverse();
    const avgMock = mocks.length
      ? Math.round(mocks.reduce((s, m) => s + (m.score / Math.max(1, m.maxScore)) * 100, 0) / mocks.length)
      : 0;

    main.innerHTML = `
      <div class="section-header">
        <div>
          <h2>學習歷程與進步分析</h2>
          <div class="muted">追蹤你的累積練習量、各題型掌握度與模擬考成績趨勢</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-secondary btn-sm" id="btnExportProgress">匯出學習紀錄</button>
          <button class="btn btn-ghost btn-sm" id="btnResetProgress">清除紀錄</button>
        </div>
      </div>

      <div class="grid-4" style="margin-bottom:18px;">
        <div class="stat-card">
          <div class="stat-label">已練習題數</div>
          <div class="stat-value">${attemptedIds.length} / ${qs.length}</div>
          <div class="stat-sub">累計作答 ${totalAttempts} 次</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">整體正確率</div>
          <div class="stat-value" style="color:var(--success);">${acc}%</div>
          <div class="stat-sub">目前掌握 ${totalCorrectNow} 題</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">模擬考平均得分率</div>
          <div class="stat-value" style="color:var(--primary);">${mocks.length ? avgMock + '%' : '尚無'}</div>
          <div class="stat-sub">已完成 ${mocks.length} 次模擬考</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">待複習錯題</div>
          <div class="stat-value" style="color:var(--danger);">${Object.values(state.mistakes).filter(m=>!m.mastered).length}</div>
          <div class="stat-sub">建議優先重作</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card" style="margin:0;">
          <h3 style="margin:0 0 12px;">📈 模擬考得分率趨勢</h3>
          ${mocks.length < 1 ? `<div class="muted" style="padding:30px 0;text-align:center;">完成模擬考後，這裡會繪製你的成績進步曲線！</div>` : renderTrendSVG(mocks)}
        </div>

        <div class="card" style="margin:0;">
          <h3 style="margin:0 0 12px;">🎯 各題型掌握度</h3>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${cats.map(c => {
              const cqs = qs.filter(q => q.category === c.id);
              const done = cqs.filter(q => state.attempts[q.id]?.correct).length;
              const pct = cqs.length ? Math.round((done / cqs.length) * 100) : 0;
              return `
                <div>
                  <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:600;">
                    <span>${c.name}</span><span>${done}/${cqs.length} (${pct}%)</span>
                  </div>
                  <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;">🕒 最近學習與測驗紀錄</h3>
        ${state.history.length === 0 ? `<div class="muted">尚無學習紀錄，快去練題吧！</div>` : `
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>時間</th><th>類型</th><th>內容</th><th>結果／得分</th><th>耗時</th></tr></thead>
              <tbody>
                ${state.history.slice(0, 30).map(h => `
                  <tr>
                    <td class="muted">${new Date(h.at).toLocaleString("zh-TW", { month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit" })}</td>
                    <td><span class="tag">${h.type === "mock" ? "模擬考" : "題型自學"}</span></td>
                    <td>${escapeHtml(h.title)}</td>
                    <td><strong>${h.type === "mock" ? `${h.score} / ${h.maxScore} 分 (${h.correct}/${h.total}題)` : (h.correct ? "✅ 答對" : "❌ 答錯")}</strong></td>
                    <td class="muted">${h.durationSec ? formatDuration(h.durationSec) : "-"}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;

    document.getElementById("btnExportProgress").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `gsat_math_progress_${new Date().toISOString().slice(0,10)}.json`;
      a.click();
    });

    document.getElementById("btnResetProgress").addEventListener("click", () => {
      if (confirm("確定要清除所有作答、錯題與學習歷程紀錄嗎？此動作無法復原。")) {
        state = defaultState();
        saveState();
        render();
      }
    });
  }

  function renderTrendSVG(mocks) {
    const w = 460, h = 190, pad = 28;
    const pts = mocks.map((m, i) => {
      const pct = Math.round((m.score / Math.max(1, m.maxScore)) * 100);
      const x = mocks.length === 1 ? w / 2 : pad + (i / (mocks.length - 1)) * (w - pad * 2);
      const y = h - pad - (pct / 100) * (h - pad * 2);
      return { x, y, pct, title: m.title };
    });
    const poly = pts.map(p => `${p.x},${p.y}`).join(" ");
    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;">
        <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h-pad}" stroke="#cbd5e1" />
        <line x1="${pad}" y1="${h-pad}" x2="${w-pad}" y2="${h-pad}" stroke="#cbd5e1" />
        <text x="4" y="${pad+4}" font-size="11" fill="#64748b">100%</text>
        <text x="10" y="${h-pad}" font-size="11" fill="#64748b">0%</text>
        ${pts.length > 1 ? `<polyline fill="none" stroke="#2563eb" stroke-width="3" points="${poly}" />` : ""}
        ${pts.map(p => `
          <circle cx="${p.x}" cy="${p.y}" r="5" fill="#2563eb" />
          <text x="${p.x}" y="${p.y - 10}" text-anchor="middle" font-size="11" font-weight="700" fill="#1e293b">${p.pct}%</text>
        `).join("")}
      </svg>
    `;
  }

  // Utilities
  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}分${String(s).padStart(2, "0")}秒`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  // Init
  render();
  window.addEventListener("load", () => {
    renderMath(document.getElementById("mainView"));
  });
})();
