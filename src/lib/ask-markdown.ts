// Small, safe markdown reader for Ask replies: paragraphs, bullet and numbered lists,
// headings, **bold**, *italic*, `code` and [label](link). Returns plain data (no HTML),
// so nothing the AI writes is ever injected as markup.

export type Inline =
  | { t: "text"; text: string }
  | { t: "bold"; children: Inline[] }
  | { t: "italic"; children: Inline[] }
  | { t: "code"; text: string }
  | { t: "link"; href: string; children: Inline[] };

export type Block =
  | { t: "p"; lines: Inline[][] }
  | { t: "h"; children: Inline[] }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; items: Inline[][]; start: number };

const INLINE = /(\*\*([^*]+?)\*\*|__([^_]+?)__|`([^`]+)`|\[([^\]]+)\]\(((?:\/|https?:\/\/)[^)\s]*)\)|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w]))/g;
export const MAX_REPLY_CHARS = 12000;
const MAX_INLINE_CHARS = 2000;
const MAX_DEPTH = 8;

export function parseInline(text: string, depth = 0): Inline[] {
  // Bound work before matching; every recursive call owns its regex cursor.
  if (depth >= MAX_DEPTH || text.length > MAX_INLINE_CHARS) return [{ t: "text", text }];
  const out: Inline[] = [];
  let last = 0;
  const re = new RegExp(INLINE.source, "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ t: "text", text: text.slice(last, m.index) });
    if (m[2] ?? m[3]) out.push({ t: "bold", children: parseInline(m[2] ?? m[3] ?? "", depth + 1) });
    else if (m[4] != null) out.push({ t: "code", text: m[4] });
    else if (m[5] != null) out.push({ t: "link", href: m[6] ?? "/", children: parseInline(m[5], depth + 1) });
    else out.push({ t: "italic", children: parseInline(m[7] ?? m[8] ?? "", depth + 1) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: "text", text: text.slice(last) });
  return out;
}

export function parseMarkdown(text: string): Block[] {
  text = text.slice(0, MAX_REPLY_CHARS);
  const blocks: Block[] = [];
  let para: Inline[][] = [];
  const flush = () => { if (para.length) blocks.push({ t: "p", lines: para }); para = []; };
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const num = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    const head = /^\s*#{1,6}\s+(.*)$/.exec(line);
    const prev = blocks[blocks.length - 1];
    if (!line.trim()) { flush(); continue; }
    if (bullet) {
      flush();
      if (prev?.t === "ul") prev.items.push(parseInline(bullet[1] ?? ""));
      else blocks.push({ t: "ul", items: [parseInline(bullet[1] ?? "")] });
    } else if (num) {
      flush();
      if (prev?.t === "ol") prev.items.push(parseInline(num[2] ?? ""));
      else blocks.push({ t: "ol", start: Number(num[1]) || 1, items: [parseInline(num[2] ?? "")] });
    } else if (head) {
      flush();
      blocks.push({ t: "h", children: parseInline(head[1] ?? "") });
    } else para.push(parseInline(line.trim()));
  }
  flush();
  return blocks;
}
