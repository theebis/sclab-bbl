/* SCLab BBL — Send to Phone QR & Squad Share Link (#s=...) (share_bbl.js)
   Pure URL hash sharing (zero server uploads); loads qrcode-generator from jsDelivr on first open. */
(function () {
  "use strict";

  const QR_CDN = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js";
  let qrLoading = null;

  function loadQrLib() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    if (qrLoading) return qrLoading;
    qrLoading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = QR_CDN;
      s.onload = () => (window.qrcode ? resolve(window.qrcode) : reject(new Error("QR unavailable")));
      s.onerror = () => reject(new Error("Offline — copy link instead"));
      document.head.appendChild(s);
    });
    return qrLoading;
  }

  function encodeSquad(squad) {
    const ids = Object.keys(squad.ids || {}).map(Number).filter(Boolean);
    const payload = {
      i: ids,
      c: squad.captainId || 0,
      v: squad.vcId || 0,
      e: Object.keys(squad.emergencies || {}).map(Number).filter(Boolean)
    };
    const json = JSON.stringify(payload);
    return btoa(unescape(encodeURIComponent(json))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeHash(hashStr) {
    const m = /(?:^#|&)s=([A-Za-z0-9_-]+)/.exec(hashStr || "");
    if (!m) return null;
    try {
      let b64 = m[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      const obj = JSON.parse(decodeURIComponent(escape(atob(b64))));
      if (!obj || !Array.isArray(obj.i) || !obj.i.length) return null;
      return {
        ids: obj.i.map(Number).filter(Boolean).slice(0, 17),
        c: Number(obj.c) || null,
        v: Number(obj.v) || null,
        e: Array.isArray(obj.e) ? obj.e.map(Number).filter(Boolean).slice(0, 3) : []
      };
    } catch (e) {
      return null;
    }
  }

  function openShareModal() {
    if (!window.SCLAB) return;
    const { state, getSquadPlayers, esc } = window.SCLAB;
    const sq = getSquadPlayers();
    if (!sq.length) {
      if (window.SCLAB.showToast) window.SCLAB.showToast("Add at least 1 player to share your squad");
      return;
    }

    const code = encodeSquad(state.squad);
    const base = `${location.origin}${location.pathname}`;
    const url = `${base}#s=${code}`;

    let back = document.getElementById("sclabShareBack");
    if (back) back.remove();
    back = document.createElement("div");
    back.id = "sclabShareBack";
    back.className = "modal-back";
    back.innerHTML = `
      <div class="modal-card" style="max-width:410px;">
        <div class="sq-modal-head">
          <div>
            <div class="sq-modal-title">Send Squad to Phone</div>
            <div class="sq-modal-sub">${sq.length}/17 players encoded directly in the link (nothing uploaded)</div>
          </div>
          <button type="button" class="ghost-btn sm" id="shCloseBtn">Close</button>
        </div>
        <div style="padding:18px 16px;display:flex;flex-direction:column;align-items:center;gap:14px;">
          <div id="shQrBox" style="width:196px;height:196px;background:#ffffff;border-radius:12px;padding:10px;display:grid;place-items:center;color:#111;font-size:12px;">Loading QR...</div>
          <div style="width:100%;display:flex;gap:6px;">
            <input type="text" id="shLinkInp" readonly value="${esc(url)}" style="flex:1;padding:7px 9px;border-radius:8px;border:1px solid var(--border-strong);background:var(--bg-surface);font-size:11.5px;font-family:var(--mono);" />
            <button type="button" class="primary-btn sm" id="shCopyBtn">Copy</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(back);

    const close = () => back.remove();
    back.addEventListener("click", (e) => { if (e.target === back) close(); });
    document.getElementById("shCloseBtn").addEventListener("click", close);
    document.getElementById("shCopyBtn").addEventListener("click", () => {
      const inp = document.getElementById("shLinkInp");
      const btn = document.getElementById("shCopyBtn");
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(inp.value).then(() => { btn.textContent = "Copied!"; setTimeout(() => { btn.textContent = "Copy"; }, 1600); });
      } else { inp.select(); document.execCommand("copy"); btn.textContent = "Copied!"; }
    });

    loadQrLib().then((qrcode) => {
      const qr = qrcode(0, "M");
      qr.addData(url);
      qr.make();
      const box = document.getElementById("shQrBox");
      if (box) box.innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });
    }).catch((err) => {
      const box = document.getElementById("shQrBox");
      if (box) box.textContent = err.message;
    });
  }

  function checkPendingImport() {
    if (!window.SCLAB || !window.SCLAB.data) return;
    const imp = decodeHash(location.hash);
    if (!imp) return;
    const { state, getAllPlayers, saveState, renderAll, esc } = window.SCLAB;
    const validMap = Object.fromEntries(getAllPlayers().map((p) => [p.id, p]));
    const players = imp.ids.map((id) => validMap[id]).filter(Boolean);
    if (!players.length) return;

    const clearShareHash = () => {
      try { history.replaceState(null, "", location.pathname + location.search + "#squad"); } catch (e) {}
    };

    let back = document.getElementById("sclabImportBack");
    if (back) back.remove();
    back = document.createElement("div");
    back.id = "sclabImportBack";
    back.className = "modal-back";
    back.innerHTML = `
      <div class="modal-card" style="max-width:420px;">
        <div class="sq-modal-head">
          <div>
            <div class="sq-modal-title">Load Shared BBL|16 Squad?</div>
            <div class="sq-modal-sub">${players.length} players from link · replaces your current saved squad on this device</div>
          </div>
          <button type="button" class="ghost-btn sm" id="impCancelBtn">Cancel</button>
        </div>
        <div style="padding:14px 16px;display:flex;flex-direction:column;gap:12px;">
          <div style="font-size:12px;color:var(--text-secondary);line-height:1.5;">
            ${players.slice(0, 8).map((p) => esc(p.name)).join(", ")}${players.length > 8 ? ` + ${players.length - 8} more` : ""}
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button type="button" class="ghost-btn" id="impNoBtn">Keep mine</button>
            <button type="button" class="primary-btn" id="impYesBtn">Load Squad (${players.length})</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(back);

    const dismiss = () => { clearShareHash(); back.remove(); };
    document.getElementById("impCancelBtn").addEventListener("click", dismiss);
    document.getElementById("impNoBtn").addEventListener("click", dismiss);
    document.getElementById("impYesBtn").addEventListener("click", () => {
      const idsObj = {};
      players.forEach((p) => { idsObj[p.id] = true; });
      const emgObj = {};
      imp.e.forEach((id) => { if (idsObj[id]) emgObj[id] = true; });
      const solved = window.SCLabSquad.solveAssignment(players, {});
      state.squad = {
        ids: idsObj,
        slots: solved.slots,
        captainId: imp.c && idsObj[imp.c] ? imp.c : null,
        vcId: imp.v && idsObj[imp.v] ? imp.v : null,
        emergencies: emgObj
      };
      saveState();
      clearShareHash();
      back.remove();
      state.nav = "squad";
      renderAll();
    });
  }

  window.SCLabShare = { open: openShareModal, checkPendingImport, encodeSquad, decodeHash };
})();
