/* SC Lab BBL: Send to phone (QR code) and squad share link #s=... (share_bbl.js)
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
      s.onerror = () => reject(new Error("Offline. Copy the link instead."));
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
    back.setAttribute("role", "dialog");
    back.setAttribute("aria-modal", "true");
    const ic = window.SCLAB.ic || (() => "");
    back.innerHTML = `
      <div class="modal-card" style="max-width:420px;">
        <div class="modal-head">
          <div>
            <div class="modal-title">Send to phone</div>
            <div class="modal-sub">${sq.length} of 17 players, carried in the link itself. Nothing is uploaded.</div>
          </div>
          <button type="button" class="icon-btn" id="shCloseBtn" aria-label="Close">${ic("x")}</button>
        </div>
        <div style="padding:24px;display:flex;flex-direction:column;align-items:center;gap:18px;">
          <div id="shQrBox" style="width:212px;height:212px;background:#ffffff;border-radius:4px;padding:12px;display:grid;place-items:center;color:#141519;font:400 13px var(--ui);">Making the QR code</div>
          <div style="font:400 13px/1.4 var(--ui);color:var(--ink-3);text-align:center;">Scan with your phone camera, or copy the link.</div>
          <div style="width:100%;display:flex;gap:8px;">
            <input type="text" id="shLinkInp" readonly value="${esc(url)}" aria-label="Squad link" style="flex:1;min-width:0;padding:9px 11px;border:1px solid var(--line-2);background:var(--field);color:var(--ink-2);font:400 12.5px var(--num);outline:none;" />
            <button type="button" class="btn primary sm" id="shCopyBtn">Copy</button>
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
        navigator.clipboard.writeText(inp.value).then(() => { btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy"; }, 1600); });
      } else { inp.select(); document.execCommand("copy"); btn.textContent = "Copied"; }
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
    back.setAttribute("role", "dialog");
    back.setAttribute("aria-modal", "true");
    back.innerHTML = `
      <div class="modal-card" style="max-width:440px;">
        <div class="modal-head">
          <div>
            <div class="modal-title">Load this squad?</div>
            <div class="modal-sub">${players.length} players from the link. This replaces the squad saved on this device.</div>
          </div>
        </div>
        <div style="padding:18px 24px 22px;display:flex;flex-direction:column;gap:18px;">
          <div style="font:400 14px/1.55 var(--ui);color:var(--ink-2);">
            ${players.slice(0, 8).map((p) => esc(p.name)).join(", ")}${players.length > 8 ? ` and ${players.length - 8} more` : ""}
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button type="button" class="btn" id="impNoBtn">Keep mine</button>
            <button type="button" class="btn primary" id="impYesBtn">Load ${players.length} players</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(back);

    const dismiss = () => { clearShareHash(); back.remove(); };
    back.addEventListener("click", (e) => { if (e.target === back) dismiss(); });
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
