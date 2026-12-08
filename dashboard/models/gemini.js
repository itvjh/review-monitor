// Gemini access for on-demand reply drafts (the workflow drafts new reviews itself; this covers older ones and "regenerate").
const fs = require('fs');
const path = require('path');
const env = require('../../config/env');
const { HttpError } = require('./httpError');
const platforms = require('../../config/platforms');
const language = require('../../lib/replyLanguage');

const RULES = fs.readFileSync(path.join(__dirname, '..', '..', 'config', 'prompts', 'reply-rules.txt'), 'utf8').trim();
const MODEL = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

// A platform's own reply rule (config/platforms.js replyNote), appended so it wins over the general greeting.
const platformNote = (id) => (platforms[id] && platforms[id].replyNote ? `

PLATFORM RULE (overrides the rules above)
${platforms[id].replyNote}` : '');

exports.draftReply = async (r) => {
  const business = (r.businesses && r.businesses.business_name) || 'the business';
  const expected = language.target(r);
  const lang = expected ? `MANDATORY: write the entire reply in language "${expected}", including greeting and closing.` : 'Identify the original review language and reply in that language. Do not default to English.';
  const prompt = `Business: ${business}\nRating: ${r.rating}/5\nReviewer: ${(platforms[r.platform] || {}).noGuestName ? '(withheld by the platform: never use any guest name)' : r.reviewer_name}\nReview: ${language.original(r.review_text) ?? r.review_text ?? '(no text)'}\n${lang}\n\nWrite the owner's reply. Return only the reply text, nothing else.`;
  const generate = async (instruction) => {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: RULES + platformNote(r.platform) }] }, contents: [{ role: 'user', parts: [{ text: instruction }] }], generationConfig: { temperature: 0.4 } }),
      signal: AbortSignal.timeout(60000),
    }).catch((e) => { throw new HttpError(502, `Không gọi được Gemini (${e.name}).`); });
    if (res.status === 429) throw new HttpError(429, 'Gemini đã hết quota (gói Free). Thử lại sau ít phút hoặc bật billing.');
    if (!res.ok) throw new HttpError(502, `Gemini trả lỗi ${res.status}.`);
    const j = await res.json();
    const text = ((j.candidates && j.candidates[0] && j.candidates[0].content.parts) || []).map((p) => p.text || '').join('').trim();
    if (!text) throw new HttpError(502, 'Gemini không trả về nội dung.');
    return text;
  };
  let text = await generate(prompt);
  let checked = language.check(r, text);
  if (!checked.ok) {
    text = await generate(prompt + `\n\nThe previous attempt failed the independent language check (detected ${checked.detected}, required ${checked.expected}). Rewrite completely in the required language. Translate every sentence, the greeting and the closing lines included (no "Dear", no "Thank you and best regards", no "Team"); keep only proper names unchanged.`);
    checked = language.check(r, text);
  }
  if (!checked.ok) throw new HttpError(422, checked.message);
  return text;
};
