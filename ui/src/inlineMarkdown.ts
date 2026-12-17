export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong" | "em"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] };

const CODE = /(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/y;
const STRONG = /\*\*(?!\s)([^\n]*?[^\s])\*\*(?!\*)/y;
const EM = /\*(?![\s*])((?:[^*\n]|\*\*[^*\n]+\*\*)*(?:[^\s*]|\*\*[^*\n]+\*\*))\*(?![\w*])/y;
const EM_UNDERSCORE = /_(?![\s_])([^\n]*?[^\s_])_(?!\w)/y;
// The target may be one private-use character, which is how the steps stand an expression
// in for a value before a run.
const LINK = /\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+|[\uE000-\uF8FF])\)/y;

/**
 * Reads the inline half of Markdown. Text often carries values an API sent, so a mark counts
 * only where it can't be part of a word or a sum: `snake_case`, `5*3*2` and `__init__` are
 * themselves.
 */
export function parseInline(source: string): Inline[] {
  const nodes: Inline[] = [];
  let plain = "";
  const push = (node: Inline) => {
    if (plain) nodes.push({ kind: "text", text: plain });
    plain = "";
    nodes.push(node);
  };
  const match = (pattern: RegExp, at: number) => {
    pattern.lastIndex = at;
    return pattern.exec(source);
  };

  let at = 0;
  while (at < source.length) {
    const character = source[at];
    const inWord = at > 0 && /\w/.test(source[at - 1]);
    let found: RegExpExecArray | null = null;
    if (character === "\\" && /[`*_[\]]/.test(source[at + 1] ?? "")) {
      plain += source[at + 1];
      at += 2;
      continue;
    }
    if (character === "`") {
      found = match(CODE, at);
      if (found) push({ kind: "code", text: found[2].replace(/^ (.*`.*) $/, "$1") });
    } else if (character === "*") {
      found = match(STRONG, at);
      if (found) push({ kind: "strong", children: parseInline(found[1]) });
      else if (!inWord && (found = match(EM, at))) push({ kind: "em", children: parseInline(found[1]) });
    } else if (character === "_" && !inWord) {
      found = match(EM_UNDERSCORE, at);
      if (found) push({ kind: "em", children: parseInline(found[1]) });
    } else if (character === "[") {
      found = match(LINK, at);
      if (found) push({ kind: "link", href: found[2], children: parseInline(found[1]) });
    }
    if (found) {
      at += found[0].length;
      continue;
    }
    // A run of marks that opened nothing is text whole, or its tail would be tried as a shorter one.
    const run = character === "`" || character === "*" || character === "_" ? character : undefined;
    do plain += source[at++];
    while (run !== undefined && source[at] === run);
  }
  if (plain) nodes.push({ kind: "text", text: plain });
  return nodes;
}

/** The text as it reads without its marks, for what can't draw them. */
export function plainText(source: string): string {
  const flatten = (nodes: Inline[]): string => nodes.map((node) => ("text" in node ? node.text : flatten(node.children))).join("");
  return flatten(parseInline(source));
}
