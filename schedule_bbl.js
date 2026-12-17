/* Shared fixture dates and lockout countdown. */
(function () {
  "use strict";

  function fmtDateShort(iso) {
    if (!iso) return "TBA";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "TBA";
    return d.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "Australia/Sydney" });
  }

  function fmtTimeSyd(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Australia/Sydney" }).replace(/\s/g, "").toLowerCase();
  }

  function fmtCountdown(iso) {
    if (!iso) return "";
    const ms = new Date(iso).getTime() - Date.now();
    if (ms <= 0) return "LOCKED";
    const mins = Math.floor(ms / 60000);
    const days = Math.floor(mins / 1440);
    const hrs = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (days > 0) return `${days}d ${hrs}h`;
    if (hrs > 0) return `${hrs}h ${m}m`;
    return `${m}m`;
  }

  window.SCLabSchedule = { fmtDateShort, fmtTimeSyd, fmtCountdown };
})();
