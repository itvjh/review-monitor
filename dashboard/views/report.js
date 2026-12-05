// Report page: per platform and property, the reviews of the chosen period (answered ones included) and the 10 most recent reviews.
let days = 30, platform = '', biz = '', report = null, moderator = false, scanTimer = null, details = null; // details: { id, days, items } of the chosen property
const keep = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
try { days = Number(localStorage.getItem('reportDays')) || 30; platform = localStorage.getItem('reportPlatform') || ''; biz = localStorage.getItem('reportBiz') || ''; } catch (e) {}
if (![7, 14, 30].includes(days)) days = 30;
if (platform && !PLATFORMS[platform]) platform = '';

const notice = (text, type = '') => { $('notice').replaceChildren(); if (text) $('notice').append(el('div', 'banner ' + type, text)); };
const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
const avg = (s) => (s.average === null ? '—' : s.average.toFixed(2).replace('.', ',') + ' ★');
const dateOf = (r) => r.review_date ? new Date(r.review_date + 'T00:00:00').toLocaleDateString('vi-VN') : (r.review_date_raw || '—');
const isAnswered = (r) => r.has_owner_reply || r.reply_status === 'posted';
// Set by the report scan: gone from the platform in two scans in a row, or not seen in the last one.
const removalTag = (r) => (r.removed_at ? el('span', 'chip urgent', 'Đã bị xóa trên nền tảng') : Number(r.missing_count) ? el('span', 'chip warn', 'Không thấy ở lần quét gần nhất') : null);
const replyState = (r) => (r.removed_at ? 'Đã bị xóa' : isAnswered(r) ? 'Đã trả lời' : r.reply_status === 'approved' ? 'Đang chờ đăng' : 'Chưa');

function starBar(stars, total) {
  const box = el('div', 'star-bars');
  for (const n of [5, 4, 3, 2, 1]) {
    const row = el('div', 'star-row');
    const bar = el('span', 'star-track'); const fill = el('span', 'star-fill' + (n <= 2 ? ' low' : n === 3 ? ' mid' : ''));
    fill.style.width = total ? (stars[n] / total) * 100 + '%' : '0';
    bar.append(fill);
    row.append(el('span', 'star-label', n + '★'), bar, el('span', 'count', String(stars[n])));
    box.append(row);
  }
  return box;
}

function businessCard(b) {
  const s = b.summary;
  const c = el('article', 'card report-card');
  const head = el('div', 'head');
  head.append(el('span', 'biz', b.name), el('span', 'meta', 'Mã ' + b.external_id));
  const stats = el('div', 'report-stats');
  for (const [label, value] of [['Đánh giá', s.total], ['Điểm TB', avg(s)], ['Đã trả lời', s.answered + ' (' + pct(s.answered, s.total) + ')'], ['Chưa trả lời', s.total - s.answered]]) {
    const k = el('div', 'stat'); k.append(el('b', '', String(value)), el('span', '', label)); stats.append(k);
  }
  c.append(head, stats, starBar(s.stars, s.total));
  const details = el('details', 'latest');
  details.append(el('summary', '', `10 đánh giá gần nhất (${b.latest.length})`));
  if (!b.latest.length) details.append(el('p', 'meta', 'Chưa có đánh giá nào trong database.'));
  else {
    const table = el('table', 'latest-table');
    const thead = el('tr'); for (const h of ['Ngày', 'Sao', 'Khách', 'Nội dung', 'Trả lời']) thead.append(el('th', '', h));
    table.append(thead);
    for (const r of b.latest) {
      const tr = el('tr');
      const text = (r.review_text || '').replace(/\s+/g, ' ').trim();
      tr.append(el('td', 'nowrap', dateOf(r)), el('td', 'nowrap', '★'.repeat(r.rating)), el('td', '', r.reviewer_name || 'Ẩn danh'),
        el('td', text ? '' : 'meta', text ? (text.length > 220 ? text.slice(0, 220) + '…' : text) : 'Chỉ chấm sao'),
        el('td', 'nowrap', replyState(r)));
      table.append(tr);
    }
    const wrap = el('div', 'table-wrap'); wrap.append(table); details.append(wrap);
  }
  c.append(details);
  return c;
}

// One review in full: stars, date, guest, the text (original and translation), the owner reply and where the reply stands.
function detailCard(r) {
  const c = el('article', 'card');
  const head = el('div', 'head'); const main = el('div', 'head-main');
  main.append(el('span', 'biz', r.reviewer_name || 'Ẩn danh'), el('span', 'meta', dateOf(r)));
  head.append(main, starsEl(r.rating));
  const meta = el('div', 'card-meta');
  meta.append(el('span', 'chip ' + (isAnswered(r) ? 'ok' : 'warn'), isAnswered(r) ? 'Đã trả lời' : r.reply_status === 'approved' ? 'Đang chờ đăng' : r.reply_status === 'pending' ? 'Có bản nháp chờ duyệt' : 'Chưa trả lời'));
  if (removalTag(r)) meta.append(removalTag(r));
  if (r.sentiment) meta.append(el('span', 'chip', { positive: 'Tích cực', neutral: 'Trung lập', negative: 'Tiêu cực' }[r.sentiment] || r.sentiment));
  c.append(head, meta, reviewBody(r));
  if (r.summary) c.append(el('p', 'meta', 'Tóm tắt: ' + r.summary));
  const reply = r.owner_reply || (r.reply_status === 'posted' ? r.reply_final : '');
  if (reply) { const d = el('div', 'text owner-reply'); d.append(el('span', 'text-label', 'Phản hồi của chủ sở hữu'), el('div', 'text-body', reply)); c.append(d); }
  return c;
}

async function loadDetails() {
  if (!biz) { details = null; return; }
  if (details && details.id === biz && details.days === days) return;
  try {
    const res = await fetch(`/api/report/reviews?business_id=${biz}&days=${days}`, { cache: 'no-store' });
    const j = await res.json(); if (!res.ok) throw new Error(j.error);
    details = { id: biz, days, items: j.items };
  } catch (e) { details = null; notice('Không tải được chi tiết đánh giá: ' + e.message); }
}

function fillBusinesses(shown) {
  const sel = $('biz'); sel.replaceChildren(el('option', '', 'Tất cả cơ sở')); sel.firstChild.value = '';
  for (const p of shown) {
    if (platform && p.id !== platform) continue;
    const g = el('optgroup'); g.label = p.name;
    for (const b of p.businesses) { const o = el('option', '', `${b.name} (${b.summary.total})`); o.value = b.id; g.append(o); }
    sel.append(g);
  }
  if (biz && !sel.querySelector(`option[value="${biz}"]`)) { biz = ''; keep('reportBiz', ''); }
  sel.value = biz;
}

function render() {
  if (!report) return;
  segmented($('days'), [[7, '7 ngày'], [14, '14 ngày'], [30, '30 ngày']], days, (v) => { days = v; keep('reportDays', v); details = null; load(); });
  const shown = report.platforms.filter((p) => p.businesses.length);
  segmented($('platforms'), [['', 'Tất cả', shown.reduce((n, p) => n + p.summary.total, 0)], ...shown.map((p) => [p.id, p.name, p.summary.total, p.id])], platform, (v) => { platform = v; keep('reportPlatform', v); render(); });
  fillBusinesses(shown);
  let list = platform ? shown.filter((p) => p.id === platform) : shown;
  if (biz) list = list.map((p) => ({ ...p, summary: p.businesses.find((b) => b.id === biz)?.summary || p.summary, businesses: p.businesses.filter((b) => b.id === biz) })).filter((p) => p.businesses.length);
  const all = list.map((p) => p.summary);
  const total = all.reduce((n, s) => n + s.total, 0), ans = all.reduce((n, s) => n + s.answered, 0);
  const weighted = all.reduce((n, s) => n + (s.average || 0) * s.total, 0);
  $('kpis').replaceChildren();
  for (const [label, value, tone] of [['Đánh giá ' + days + ' ngày', total, ''], ['Điểm trung bình', total ? (weighted / total).toFixed(2).replace('.', ',') + ' ★' : '—', ''], ['Đã trả lời', pct(ans, total), ''], ['1-3 sao', all.reduce((n, s) => n + s.stars[1] + s.stars[2] + s.stars[3], 0), 'warn']]) {
    const k = el('div', 'kpi ' + (value && tone ? tone : '')); k.append(el('b', '', String(value)), el('span', '', label)); $('kpis').append(k);
  }
  const box = $('list'); box.replaceChildren();
  if (!list.length) return box.append(el('div', 'empty-state', 'Chưa có cơ sở nào.'));
  for (const p of list) {
    const h = el('div', 'section'); const t = el('h2'); t.append(platformBadge(p.id), el('span', 'count', `${p.summary.total} đánh giá · ${avg(p.summary)} · trả lời ${pct(p.summary.answered, p.summary.total)}`));
    h.append(t); box.append(h);
    p.businesses.forEach((b) => box.append(businessCard(b)));
  }
  if (biz && details && details.id === biz) {
    const h = el('div', 'section'); const t = el('h2'); t.append(document.createTextNode(`Tất cả đánh giá trong ${days} ngày`), el('span', 'count', `${details.items.length} bài`));
    h.append(t); box.append(h);
    if (!details.items.length) box.append(el('div', 'empty-state', 'Không có đánh giá nào trong khoảng thời gian này.'));
    details.items.forEach((r) => box.append(detailCard(r)));
  }
  box.append(el('p', 'meta', `Từ ${new Date(report.since + 'T00:00:00').toLocaleDateString('vi-VN')} (theo ngày khách gửi đánh giá). Cập nhật ${new Date(report.generatedAt).toLocaleTimeString('vi-VN')}.`));
}

async function load() {
  try {
    const res = await fetch('/api/report?days=' + days, { cache: 'no-store' });
    const j = await res.json(); if (!res.ok) throw new Error(j.error);
    report = j; await loadDetails(); render();
  } catch (e) { notice('Không tải được báo cáo: ' + e.message); }
}

// CSV: one line per review of the 10 most recent of each property, plus the period figures of that property.
function csv() {
  if (!report) return;
  const q = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const save = (lines, name) => { const a = el('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click(); URL.revokeObjectURL(a.href); };
  if (biz && details && details.id === biz) { // one property: every review of the period in full
    const name = (report.platforms.flatMap((p) => p.businesses.map((b) => [b.id, p.name + ' - ' + b.name])).find(([id]) => id === biz) || [, ''])[1];
    const lines = [['Cơ sở', 'Ngày', 'Sao', 'Khách', 'Nội dung', 'Phản hồi của chủ sở hữu', 'Trạng thái trả lời', 'Tóm tắt'].map(q).join(',')];
    for (const r of details.items) lines.push([name, r.review_date || r.review_date_raw, r.rating, r.reviewer_name, r.review_text, r.owner_reply || (r.reply_status === 'posted' ? r.reply_final : ''), replyState(r), r.summary].map(q).join(','));
    return save(lines, `danh-gia-${name.replace(/[^\p{L}\p{N}]+/gu, '-')}-${days}-ngay.csv`);
  }
  const lines = [['Nền tảng', 'Cơ sở', `Đánh giá ${days} ngày`, 'Điểm TB', 'Đã trả lời', 'Ngày', 'Sao', 'Khách', 'Nội dung', 'Trạng thái trả lời'].map(q).join(',')];
  for (const p of report.platforms) for (const b of p.businesses) {
    const head = [p.name, b.name, b.summary.total, b.summary.average, b.summary.answered];
    if (!b.latest.length) lines.push([...head, '', '', '', '', ''].map(q).join(','));
    for (const r of b.latest) lines.push([...head, r.review_date || r.review_date_raw, r.rating, r.reviewer_name, (r.review_text || '').replace(/\s+/g, ' '), replyState(r)].map(q).join(','));
  }
  const a = el('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `bao-cao-danh-gia-${days}-ngay-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

function showScan(s) {
  $('scan').disabled = !moderator || s.running;
  if (s.running) notice(`Đang quét bổ sung (từ ${s.since}): ${s.done}/${s.total || '?'} cơ sở${s.current ? ' · ' + s.current : ''} · đã lưu ${s.saved} đánh giá mới.`, 'warn');
  else if (s.finishedAt) notice(`Quét bổ sung xong: lưu thêm ${s.saved} đánh giá` + (s.removed ? `, ${s.removed} đánh giá đã bị xóa trên nền tảng` : '') + '.' + (s.errors.length ? ' Lỗi: ' + s.errors.join(' | ') : ''), s.errors.length ? 'warn' : 'ok');
}
async function pollScan() {
  clearTimeout(scanTimer);
  try {
    const s = await (await fetch('/api/report/scan', { cache: 'no-store' })).json();
    showScan(s);
    if (s.running) scanTimer = setTimeout(pollScan, 3000);
    else if (s.finishedAt) load();
  } catch (e) { scanTimer = setTimeout(pollScan, 5000); }
}
$('scan').addEventListener('click', async () => {
  if (!(await confirmDialog('Quét lại 30 ngày gần nhất trên mọi nền tảng và lưu các đánh giá còn thiếu (kể cả bài đã trả lời, không phân tích AI)? Có thể mất vài phút.', 'Quét'))) return;
  try {
    const res = await fetch('/api/report/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const j = await res.json(); if (!res.ok) throw new Error(j.error);
    showScan(j); scanTimer = setTimeout(pollScan, 3000);
  } catch (e) { notice(e.message); }
});
$('csv').addEventListener('click', csv);

// Manual send to the VJH review dashboard (the server also sends by itself after crawls and every few minutes).
function showSync(s) {
  if (!s.configured) { $('sync-status').textContent = 'Đồng bộ dashboard: chưa cấu hình (DASHBOARD_SYNC_URL, DASHBOARD_SYNC_TOKEN trong .env).'; $('sync').disabled = true; return; }
  const when = s.lastAt ? new Date(s.lastAt).toLocaleString('vi-VN') : 'chưa gửi lần nào';
  const what = s.lastError ? `lỗi: ${s.lastError}` : s.lastResult ? `${s.lastResult.sources ?? '?'} cơ sở, ${s.lastResult.reviews ?? '?'} đánh giá` : '';
  $('sync-status').textContent = `Đồng bộ dashboard lần gần nhất: ${when}${what ? ' · ' + what : ''}.`;
}
const loadSync = async () => { try { showSync(await (await fetch('/api/report/sync', { cache: 'no-store' })).json()); } catch (e) {} };
$('sync').addEventListener('click', async () => {
  const b = $('sync'); b.disabled = true; b.textContent = 'Đang đồng bộ…';
  try {
    const res = await fetch('/api/report/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const j = await res.json(); if (!res.ok) throw new Error(j.error);
    showSync(j); notice(`Đã đồng bộ ${j.lastResult?.reviews ?? ''} đánh giá sang dashboard.`, 'ok');
  } catch (e) { notice(e.message); loadSync(); }
  finally { b.disabled = false; b.textContent = 'Đồng bộ dashboard'; }
});
$('biz').addEventListener('change', async (e) => { biz = e.target.value; keep('reportBiz', biz); await loadDetails(); render(); });
whoAmI.then((me) => { moderator = me.role === 'moderator'; $('role').textContent = moderator ? '' : 'Chế độ chỉ xem'; $('scan').hidden = !moderator; $('sync').hidden = !moderator; pollScan(); loadSync(); });
load();
