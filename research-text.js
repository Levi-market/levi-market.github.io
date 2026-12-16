const hanBefore = /\p{Script=Han}[\p{Pe}”’」』]*$/u;
const hanAfter = /^[\p{Ps}“‘「『]*\p{Script=Han}/u;
const numberBeforeHan = /^[+−-]?\d+(?:\.\d+)?\s*\p{Script=Han}/u;

export function formatSummaryText(text) {
  return text?.replace(/[ \t\u3000]*,[ \t\u3000]*/g, (separator, index) => {
    const before = text.slice(0, index);
    const after = text.slice(index + separator.length);
    // Keep the separators inside numbers such as 1,234 and 1,234,567.89.
    if (separator === ',' && /\d$/.test(before) && /^\d{3}(?!\d)/.test(after)) return separator;
    return hanBefore.test(before) || hanAfter.test(after) ||
      (/[％%]$/.test(before) && numberBeforeHan.test(after)) ? '，' : separator;
  });
}
