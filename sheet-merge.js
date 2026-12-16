/**
 * STEADY 表格合并（纯函数）。
 * 打开应用时的自动拉取与「从表格拉取恢复」共用同一套规则：
 * 同一 id 以表格为准，表格里的新 id 补进手机，只存在于手机的记录保留。
 * 不访问网络，也不写回表格。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.SteadySheetMerge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SHEET_PULL_COOLDOWN_MS = 60 * 1000;

  const LOG_SIG_FIELDS = [
    'timestamp', 'dateStr', 'category', 'actionId', 'actionName',
    'isBodyweight', 'weightKg', 'reps', 'sets', 'durationMin',
    'bodyWeightSnap', 'effort', 'dose', 'note'
  ];

  function sigPart(value) {
    if (value == null || value === '') return '';
    if (typeof value === 'boolean') return value ? '1' : '0';
    return String(value);
  }

  function logSignature(log) {
    if (!log) return '';
    return LOG_SIG_FIELDS.map(key => sigPart(log[key])).join('\u001f');
  }

  function normalizeSheetLog(row) {
    return {
      id: String(row.id),
      timestamp: Number(row.timestamp) || Date.parse(row.dateStr) || Date.now(),
      dateStr: String(row.dateStr || ''),
      category: String(row.category || 'strength'),
      actionId: String(row.actionId || ''),
      actionName: String(row.actionName || '记录'),
      isBodyweight: row.isBodyweight === true || row.isBodyweight === 'true' || row.isBodyweight === 'TRUE',
      weightKg: row.weightKg !== '' && row.weightKg !== null ? Number(row.weightKg) : '',
      reps: row.reps !== '' && row.reps !== null ? Number(row.reps) : '',
      sets: row.sets !== '' && row.sets !== null ? Number(row.sets) : '',
      durationMin: row.durationMin !== '' && row.durationMin !== null ? Number(row.durationMin) : '',
      bodyWeightSnap: row.bodyWeightSnap !== '' && row.bodyWeightSnap !== null ? Number(row.bodyWeightSnap) : '',
      effort: String(row.effort || ''),
      dose: Number(row.dose) || 0,
      note: String(row.note || '')
    };
  }

  /**
   * 拉取进行中本地发生的修改：这些 id 保留手机上的结果。
   * 拉取开始后被删掉的 id 也放进来，避免用本次已过期的表格响应把它们加回去。
   * 拉取开始之后才在手机上新记的 id 不在这里——它们本来就不在表格响应里。
   */
  function idsToKeepLocal(snapshotLogs, currentLogs) {
    const snap = new Map();
    (Array.isArray(snapshotLogs) ? snapshotLogs : []).forEach(log => {
      if (!log || log.id == null || log.id === '') return;
      snap.set(String(log.id), logSignature(log));
    });

    const currentIds = new Set();
    const keep = new Set();
    (Array.isArray(currentLogs) ? currentLogs : []).forEach(log => {
      if (!log || log.id == null || log.id === '') return;
      const id = String(log.id);
      currentIds.add(id);
      if (!snap.has(id)) return;
      if (snap.get(id) !== logSignature(log)) keep.add(id);
    });

    snap.forEach((_, id) => {
      if (!currentIds.has(id)) keep.add(id);
    });
    return keep;
  }

  function mergeLogsById(localLogs, sheetLogs, keepLocalIds) {
    const keep = keepLocalIds instanceof Set ? keepLocalIds : new Set(keepLocalIds || []);
    const map = new Map();
    (Array.isArray(localLogs) ? localLogs : []).forEach(log => {
      if (!log || log.id == null || log.id === '') return;
      map.set(String(log.id), log);
    });

    let added = 0;
    let overwritten = 0;
    const seen = new Set();

    (Array.isArray(sheetLogs) ? sheetLogs : []).forEach(row => {
      if (!row || row.id == null || row.id === '') return;
      const idStr = String(row.id);
      if (keep.has(idStr)) return;

      const normalized = normalizeSheetLog(row);
      if (seen.has(idStr)) {
        if (logSignature(map.get(idStr)) !== logSignature(normalized)) {
          map.set(idStr, normalized);
        }
        return;
      }
      seen.add(idStr);

      if (!map.has(idStr)) {
        added++;
        map.set(idStr, normalized);
        return;
      }
      if (logSignature(map.get(idStr)) !== logSignature(normalized)) {
        overwritten++;
        map.set(idStr, normalized);
      }
    });

    const logs = Array.from(map.values()).sort((a, b) => b.timestamp - a.timestamp);
    return { logs, added, overwritten };
  }

  function shouldAutoPull(opts) {
    const o = opts || {};
    if (!o.hasUrl) return false;
    if (o.inFlight) return false;
    const cooldown = o.cooldownMs == null ? SHEET_PULL_COOLDOWN_MS : o.cooldownMs;
    const last = o.lastPullAt || 0;
    if (last && (o.now - last) < cooldown) return false;
    return true;
  }

  return {
    SHEET_PULL_COOLDOWN_MS,
    logSignature,
    normalizeSheetLog,
    idsToKeepLocal,
    mergeLogsById,
    shouldAutoPull
  };
});
