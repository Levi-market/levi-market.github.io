const han = /\p{Script=Han}/u;
const hanBefore = /\p{Script=Han}[\p{Pe}”’」』]*$/u;
const hanAfter = /^[\p{Ps}“‘「『]*\p{Script=Han}/u;
const numberBeforeHan = /^[+−-]?\d+(?:\.\d+)?\s*\p{Script=Han}/u;
const hanInClause = /\p{Script=Han}[^，。！？；：\r\n,;:!?]{0,24}$/u;
const hanStartsClause = /^[^，。！？；：\r\n,;:!?]{0,16}\p{Script=Han}/u;
const abbreviation = /\b(?:Inc|Ltd|Corp|Co|Jr|Sr|No|etc|vs|(?:[a-z]\.)+[a-z])$/i;
const fullWidth = { ',': '，', ';': '；', ':': '：', '.': '。', '?': '？', '!': '！', '...': '……' };
const urlOrPunctuation = /(?:https?:\/\/|www\.)[^\s\p{Script=Han}，。！？；：、（）「」【】<>"'()]+|[ \t\u3000]*(?:\.{3}(?!\.)|[!?]+|[,;:.])[ \t\u3000]*/giu;

export function formatSummaryText(text) {
  if (typeof text !== 'string' || !han.test(text)) return text;
  const withPairedMarks = text
    .replace(/\(([^()\r\n]+)\)/g, (match, inside) => han.test(inside) ? '（' + inside.trim() + '）' : match)
    .replace(/\[([^\[\]\r\n]+)\](?!\s*\()/g, (match, inside) => han.test(inside) ? '［' + inside.trim() + '］' : match)
    .replace(/"([^"\r\n]+)"/g, (match, inside) => han.test(inside) ? '「' + inside.trim() + '」' : match)
    .replace(/(?<![a-z\d])'([^'\r\n]+)'(?![a-z\d])/gi, (match, inside) => han.test(inside) ? '『' + inside.trim() + '』' : match);
  return withPairedMarks.replace(urlOrPunctuation, (mark, index) => {
    const symbol = mark.trim();
    const normalized = fullWidth[symbol] ?? (/^[!?]+$/.test(symbol) ? symbol.replace(/[!?]/g, char => fullWidth[char]) : null);
    if (!normalized) return mark;
    const before = withPairedMarks.slice(0, index);
    const after = withPairedMarks.slice(index + mark.length);
    const unspaced = mark === symbol;
    const adjacentHan = hanBefore.test(before) || hanAfter.test(after);
    if (symbol === ',') {
      if (unspaced && /\d$/.test(before) && /^\d{3}(?!\d)/.test(after)) return mark;
      return adjacentHan || (/[％%]$/.test(before) && numberBeforeHan.test(after)) ? '，' : mark;
    }
    if (symbol === ':' && /\d$/.test(before) && /^\d/.test(after)) return mark;
    if (symbol === '.' && (abbreviation.test(before) || before.endsWith('.') || after.startsWith('.') ||
        (unspaced && /[a-z0-9]$/i.test(before) && /^[a-z0-9]/i.test(after)))) return mark;
    const endOfClause = !after || hanStartsClause.test(after) || /^[」』）”]/.test(after);
    return adjacentHan || (endOfClause && hanInClause.test(before)) ? normalized : mark;
  });
}
