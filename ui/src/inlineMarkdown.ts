export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong" | "em"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] };

const CODE = /(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/y;
const STRONG = /\*\*(?!\s)([^\n]*?[^\s])\*\*(?!\*)/y;
const EM = /\*(?![\s*])((?:[^*\n]|\*\*[^*\n]+\*\*)*(?:[^\s*]|\*\*[^*\n]+\*\*))\*(?![\w*])/y;
const EM_UNDERSCORE = /_(?![\s_])([^\n]*?[^\s_])_(?!\w)/y;
const LINK = /\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/y;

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

export type Paragraph = { kind: "prose"; text: string } | { kind: "fence"; language?: string; code: string };

/**
 * Reads lines as paragraphs of inline Markdown and fenced code blocks, which is all a caption
 * draws. Lines of prose run on into one paragraph and a blank line ends it; a fence left open
 * runs to the end.
 */
export function parseParagraphs(source: string): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let prose: string[] = [];
  let fence: { marker: string; language?: string; lines: string[] } | undefined;
  const flush = () => {
    if (prose.length > 0) paragraphs.push({ kind: "prose", text: prose.join(" ") });
    prose = [];
  };
  for (const line of source.split("\n")) {
    if (fence) {
      if (line.trim().startsWith(fence.marker) && line.trim().replace(/`+|~+/, "") === "") {
        paragraphs.push({ kind: "fence", language: fence.language, code: fence.lines.join("\n") });
        fence = undefined;
      } else fence.lines.push(line);
      continue;
    }
    const opens = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/.exec(line);
    if (opens) {
      flush();
      fence = { marker: opens[1], language: opens[2] || undefined, lines: [] };
    } else if (line.trim() === "") flush();
    else prose.push(line.trim());
  }
  flush();
  if (fence) paragraphs.push({ kind: "fence", language: fence.language, code: fence.lines.join("\n") });
  return paragraphs;
}
