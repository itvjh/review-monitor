// One repair attempt only. Preserve analysis even when the model or language check fails.
const row = $('Validate AI').item.json;
let draft = '';
try {
  if (!$json.error) draft = String(JSON.parse($json.candidates[0].content.parts.map(p => p.text).join('')).reply_draft || '').trim().slice(0, 3500);
} catch (_) { /* malformed output is never saved as a draft */ }
const checked = ReplyLanguage.check(row, draft);
return { json: { ...row, reply_draft: checked.ok ? draft : '', reply_language_error: checked.ok ? null : checked.message } };
