const Report = require('../models/report');
const Scan = require('../models/reportScan');
const Sync = require('../models/dashboardSync');
const { HttpError } = require('../models/httpError');
const view = require('../views/render');
const { split } = require('../models/reviewText');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const daysOf = (url) => { const d = Number(url.searchParams.get('days')); return [7, 14, 30].includes(d) ? d : 30; };

// GET /api/report?days=7|14|30
exports.index = async (req, res, url) => {
  view.json(res, 200, await Report.build(daysOf(url)));
};

// GET /api/report/scan -> progress of the report scan
exports.scanStatus = (req, res) => view.json(res, 200, Scan.status());

// POST /api/report/scan {platforms?: [...]} -> reads 30 days back and saves the reviews the database lacks
exports.scan = (req, res, url, body) => {
  let input;
  try { input = JSON.parse(body || '{}'); } catch { throw new HttpError(400, 'JSON không hợp lệ.'); }
  view.json(res, 202, Scan.start(input && input.platforms, 30));
};

// GET /api/report/reviews?business_id=<uuid>&days=7|14|30 -> every review of that property in the period, with its details
exports.reviews = async (req, res, url) => {
  const id = url.searchParams.get('business_id') || '';
  if (!UUID.test(id)) throw new HttpError(400, 'business_id không hợp lệ.');
  const rows = await Report.reviews(id, daysOf(url));
  view.json(res, 200, { items: rows.map((r) => ({ ...r, text_parts: split(r.review_text) })) });
};

// GET /api/report/sync -> when the reviews were last sent to the VJH dashboard, and how it went
exports.syncStatus = (req, res) => view.json(res, 200, Sync.status());

// POST /api/report/sync -> sends the last 35 days now (a send already running is joined, not doubled) and answers when it is done
exports.sync = async (req, res) => {
  if (!Sync.status().configured) throw new HttpError(409, 'Chưa cấu hình DASHBOARD_SYNC_URL và DASHBOARD_SYNC_TOKEN trong .env.');
  await Sync.kick();
  const s = Sync.status();
  if (s.lastError) throw new HttpError(502, 'Đồng bộ lỗi: ' + s.lastError);
  view.json(res, 200, s);
};
