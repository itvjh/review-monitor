// Shared by Node and the generated n8n validators. Keep this factory self-contained for bundling.
module.exports = function createReplyLanguage(detector) {
  const supported = new Set(detector.supportedLanguages.map(code => detector.toISO2(code)));
  const normalize = value => {
    const code = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
    const iso = detector.toISO2(code);
    return supported.has(iso) ? iso : '';
  };
  const original = value => {
    const text = String(value || '').trim();
    const translated = /\((?:Bản dịch tự động của Google|Translated by Google)\)/i.exec(text);
    const source = /\((?:Bản gốc|Original)\)/i.exec(text);
    if (source) return text.slice(source.index + source[0].length, translated && translated.index > source.index ? translated.index : undefined).trim();
    return translated ? null : text;
  };
  const letters = text => (String(text).match(/\p{L}/gu) || []).length;
  const guess = text => {
    const scores = detector.detectAll(text);
    const top = scores[0], second = scores[1];
    if (!top || top.accuracy < 0.55 || second && top.accuracy - second.accuracy < 0.15) return '';
    return normalize(top.lang);
  };
  const target = row => {
    const text = original(row.review_text);
    const declared = normalize(row.language);
    if (text === null) return declared;
    if (!letters(text)) return 'en';
    const detected = letters(text) >= 8 ? guess(text) : '';
    // Longer original reviews provide an independent check of the AI's language metadata.
    return letters(text) >= 20 && detected ? detected : declared || detected;
  };
  const withoutNames = (reply, row) => {
    let text = String(reply || '').trim();
    // The whole names, then each word of the guest's name: "SEUNGWOO (South Korea)" is greeted as "SEUNGWOO님", whose Latin letters
    // would otherwise read as another language.
    const guestWords = String(row.reviewer_name || '').split(/[^\p{L}]+/u).filter((w) => w.length >= 3);
    for (const name of [row.reviewer_name, row.business_name, row.businesses?.business_name, ...guestWords]) {
      if (!name || String(name).length < 3) continue;
      const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // A name may carry a suffix in another script ("SEUNGWOO님", "Cho様"): only a letter of the name's own script ends the match.
      const script = /\p{Script=Latin}/u.test(name) ? '\\p{Script=Latin}' : '\\p{L}';
      text = text.replace(new RegExp(`(?<!${script})${escaped}(?!${script})`, 'giu'), ' ');
    }
    return text;
  };
  const body = (reply, row) => {
    const paragraphs = withoutNames(reply, row).split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    if (paragraphs.length >= 3) {
      if (paragraphs[0].split(/\s+/).length <= 15) paragraphs.shift();
      if (paragraphs[paragraphs.length - 1].split(/\s+/).length <= 25) paragraphs.pop();
    }
    return paragraphs.join('\n\n');
  };
  const check = (row, reply) => {
    const expected = target(row);
    const content = body(reply, row);
    const untranslatedEnglish = expected && expected !== 'en' && /(?:^|\n)\s*(?:Dear\b|Thank you and best regards\b|Best regards\b|Kind regards\b|Sincerely\b)/i.test(withoutNames(reply, row));
    // Check greetings/closings too: a Russian body can still contain an untranslated Vietnamese greeting.
    const wrongParagraph = withoutNames(reply, row).split(/\n\s*\n/).map(p => letters(p) >= 12 ? guess(p) : '').find(code => code && expected && code !== expected);
    const detected = untranslatedEnglish ? 'en' : wrongParagraph || (letters(content) >= 12 ? guess(content) : '');
    const ok = Boolean(expected && detected && expected === detected);
    return {
      ok, expected: expected || 'unknown', detected: detected || 'unknown',
      message: ok ? '' : !expected || !detected
        ? 'Không xác minh được ngôn ngữ bản trả lời. Hãy tạo lại bản nháp hoặc viết câu trả lời rõ hơn.'
        : `Bản trả lời dùng ngôn ngữ ${detected}, nhưng đánh giá dùng ${expected}. Hãy tạo lại bản nháp hoặc sửa đúng ngôn ngữ.`,
    };
  };
  return { normalize, original, target, check };
};
