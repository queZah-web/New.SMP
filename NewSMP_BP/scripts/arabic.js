// Arabic text for the menus.
// v3.36: since Minecraft 26.70 the game joins the Arabic letters and writes right-to-left BY ITSELF
// (chat, signs, menus). So the text is no longer shaped or reversed here (that would turn it
// backwards now): long lines are only cut into lines of at most MAX characters, colour codes kept.
// Text without Arabic letters is returned unchanged.

export const MAX = 28;
const AR = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** one logical line -> array of { ch, st } (st = the colour + bold/italic codes active for that character, "" = none) + whether the line has codes */
function parse(line) {
  const out = []; let color = "", fmt = "", codes = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "§" && i + 1 < line.length) {
      const c = line[i + 1].toLowerCase(); i++; codes = true;
      if (c === "r") { color = ""; fmt = ""; }
      else if (/[klmno]/.test(c)) { if (!fmt.includes("§" + c)) fmt += "§" + c; }
      else { color = "§" + c; fmt = ""; }                         // a colour code also ends bold / italic
    } else out.push({ ch: line[i], st: color + fmt });
  }
  return { chars: out, codes };
}

/** cut into pieces of at most `max` visible characters, at spaces */
function wrap(chars, max) {
  if (chars.length <= max) return [chars];
  const lines = []; let cur = [];
  const words = []; let w = [];
  for (const c of chars) { if (c.ch === " ") { words.push(w); w = []; } else w.push(c); }
  words.push(w);
  for (const word of words) {
    if (cur.length && cur.length + 1 + word.length > max) { lines.push(cur); cur = []; }
    if (cur.length) cur.push({ ch: " ", st: word[0]?.st ?? "" });
    cur = cur.concat(word);
  }
  if (cur.length) lines.push(cur);
  return lines;
}

/** the text of one line (or several lines separated by \n) ready to be shown (logical order: the game draws it) */
export function arText(text, max = MAX) {
  if (typeof text !== "string" || !AR.test(text)) return text;
  try {
    return text.split("\n").map((line) => {
      if (!AR.test(line)) return line;
      const { chars, codes } = parse(line);
      if (chars.length <= max) return line;
      return wrap(chars, max).map((cs) => {
        let out = "", st = null;
        for (const c of cs) {
          if (codes && c.st !== st) (out += "§r" + c.st), (st = c.st);
          out += c.ch;
        }
        return out;
      }).join("\n");
    }).join("\n");
  } catch (e) {
    return text;
  }
}
