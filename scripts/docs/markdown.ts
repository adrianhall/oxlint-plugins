/**
 * @file Minimal GitHub-Flavored Markdown parser, renderer, and link helper for the documentation site generator. Uses
 *   only Node.js/ES built-ins so documentation builds stay deterministic and dependency-free.
 */

/**
 * Parsed frontmatter fields supported on documentation source pages.
 */
export interface PageFrontmatter {
  /**
   * Page title used in `<title>` and metadata.
   */
  readonly title: string;
  /**
   * Concise page summary used in `<meta name="description">` and `llms.txt`.
   */
  readonly description: string;
  /**
   * Navigation label shown in sidebars and menus (defaults to `title`).
   */
  readonly navTitle?: string;
  /**
   * Section heading grouping this page in sidebar navigation and `llms.txt`.
   */
  readonly section: string;
  /**
   * Numeric sort key controlling navigation and `llms.txt` order.
   */
  readonly order: number;
}

/**
 * A parsed Markdown document separated into frontmatter and body.
 */
export interface ParsedMarkdownDocument {
  /**
   * Validated frontmatter metadata.
   */
  readonly frontmatter: PageFrontmatter;
  /**
   * Markdown body following the closing frontmatter delimiter.
   */
  readonly body: string;
}

/**
 * Heading metadata collected while scanning or rendering Markdown.
 */
export interface MarkdownHeading {
  /**
   * Heading depth from 1 to 6.
   */
  readonly level: number;
  /**
   * Plain text content of the heading.
   */
  readonly text: string;
  /**
   * Unique GitHub-style anchor slug for the heading.
   */
  readonly id: string;
}

/**
 * Result of rendering Markdown to HTML.
 */
export interface RenderedMarkdown {
  /**
   * Rendered HTML fragment.
   */
  readonly html: string;
  /**
   * Ordered list of headings encountered in the document.
   */
  readonly headings: ReadonlyArray<MarkdownHeading>;
}

/**
 * Options controlling Markdown-to-HTML rendering.
 */
export interface RenderMarkdownOptions {
  /**
   * Transforms link destinations (`href`) before emitting `<a>` tags.
   */
  readonly resolveHref?: (href: string) => string;
}

const FRONTMATTER_DELIMITER = '---';

/**
 * Escapes HTML special characters for safe interpolation in element text and attribute values.
 *
 * @param text - Raw text to escape.
 * @returns HTML-escaped string.
 */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function stripInlineFormatting(text: string): string {
  return text
    .replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replaceAll(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replaceAll(/`([^`]+)`/g, '$1')
    .replaceAll(/\*\*([^*]+)\*\*/g, '$1')
    .replaceAll(/__([^_]+)__/g, '$1')
    .replaceAll(/\*([^*]+)\*/g, '$1')
    .replaceAll(/_([^_]+)_/g, '$1');
}

/**
 * Generates a GitHub-style anchor slug from heading text.
 *
 * @param text - Heading text (may contain inline Markdown).
 * @returns Lowercase URL-safe anchor identifier.
 */
export function slugifyHeading(text: string): string {
  const plain = stripInlineFormatting(text).trim().toLowerCase();
  return plain
    .replaceAll(/[^\p{L}\p{N}\s-]/gu, '')
    .replaceAll(/\s+/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '');
}

/**
 * Creates a stateful heading slugger that disambiguates duplicate headings (`foo`, `foo-1`, `foo-2`).
 *
 * @returns Function returning a unique slug for each heading.
 */
export function createSlugger(): (text: string) => string {
  const counts = new Map<string, number>();
  return (text: string): string => {
    const base = slugifyHeading(text) || 'section';
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${String(seen)}`;
  };
}

function unquoteYamlValue(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parses YAML-style key/value frontmatter from a documentation source file.
 *
 * @param source - Raw file contents beginning with `---`.
 * @param sourceLabel - File path used in error messages.
 * @returns Parsed frontmatter and remaining Markdown body.
 */
export function parseFrontmatter(source: string, sourceLabel: string): ParsedMarkdownDocument {
  const normalized = source.replaceAll('\r\n', '\n');
  const lines = normalized.split('\n');
  if (lines[0]?.trim() !== FRONTMATTER_DELIMITER) {
    throw new Error(`${sourceLabel}: missing opening frontmatter delimiter (---)`);
  }

  let closingIndex = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() === FRONTMATTER_DELIMITER) {
      closingIndex = index;
      break;
    }
  }
  if (closingIndex < 0) {
    throw new Error(`${sourceLabel}: missing closing frontmatter delimiter (---)`);
  }

  const fields = new Map<string, string>();
  for (let index = 1; index < closingIndex; index += 1) {
    const line = lines[index]?.trim() ?? '';
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }
    const separator = line.indexOf(':');
    if (separator < 1) {
      throw new Error(`${sourceLabel}: invalid frontmatter line '${line}'`);
    }
    const key = line.slice(0, separator).trim();
    const rawValue = line.slice(separator + 1);
    fields.set(key, unquoteYamlValue(rawValue));
  }

  const title = fields.get('title');
  const description = fields.get('description');
  const section = fields.get('section');
  const rawOrder = fields.get('order');
  if (!title || !description || !section || !rawOrder) {
    throw new Error(`${sourceLabel}: frontmatter requires title, description, section, and order`);
  }
  const order = Number(rawOrder);
  if (!Number.isFinite(order)) {
    throw new Error(`${sourceLabel}: frontmatter order must be a finite number; received '${rawOrder}'`);
  }

  const navTitle = fields.get('navTitle');
  const frontmatter: PageFrontmatter =
    navTitle !== undefined && navTitle.length > 0
      ? { title, description, navTitle, section, order }
      : { title, description, section, order };

  const body = `${lines
    .slice(closingIndex + 1)
    .join('\n')
    .trim()}\n`;
  return { frontmatter, body };
}

function findMatchingBracket(text: string, openIndex: number): number {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === '\\') {
      index += 1;
      continue;
    }
    if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function findClosingParen(text: string, openIndex: number): number {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === '\\') {
      index += 1;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

interface LinkDestination {
  readonly href: string;
  readonly suffix: string;
}

function parseLinkDestination(rawDestination: string): LinkDestination {
  const trimmed = rawDestination.trim();
  const titleMatch = /^(\S+)(\s+["'][^"']*["'])$/.exec(trimmed);
  if (titleMatch?.[1] !== undefined && titleMatch[2] !== undefined) {
    return { href: titleMatch[1], suffix: titleMatch[2] };
  }
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    return { href: trimmed.slice(1, -1), suffix: '' };
  }
  return { href: trimmed, suffix: '' };
}

function rewriteInlineMarkdownLinks(line: string, transform: (href: string) => string): string {
  let output = '';
  let index = 0;
  while (index < line.length) {
    const ch = line[index];
    if (ch === '`') {
      let tickCount = 1;
      while (line[index + tickCount] === '`') {
        tickCount += 1;
      }
      const fence = '`'.repeat(tickCount);
      const end = line.indexOf(fence, index + tickCount);
      if (end >= 0) {
        output += line.slice(index, end + tickCount);
        index = end + tickCount;
        continue;
      }
    }

    if (ch === '[') {
      const closeBracket = findMatchingBracket(line, index);
      if (closeBracket >= 0 && line[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(line, closeBracket + 1);
        if (closeParen >= 0) {
          const label = line.slice(index + 1, closeBracket);
          const rawDest = line.slice(closeBracket + 2, closeParen);
          const { href, suffix } = parseLinkDestination(rawDest);
          const rewritten = transform(href);
          output += `[${label}](${rewritten}${suffix})`;
          index = closeParen + 1;
          continue;
        }
      }
    }

    output += ch ?? '';
    index += 1;
  }
  return output;
}

/**
 * Rewrites all inline Markdown link destinations outside fenced code blocks and inline code spans.
 *
 * @param markdown - Source Markdown body.
 * @param transform - Callback returning the replacement link destination.
 * @returns Rewritten Markdown body.
 */
export function rewriteMarkdownLinks(markdown: string, transform: (href: string) => string): string {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  let activeFence: string | undefined;
  const result = lines.map((line) => {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch?.[1] !== undefined) {
      if (activeFence === undefined) {
        activeFence = fenceMatch[1][0]?.repeat(fenceMatch[1].length);
      } else if (line.trim().startsWith(activeFence)) {
        activeFence = undefined;
      }
      return line;
    }
    if (activeFence !== undefined) {
      return line;
    }
    return rewriteInlineMarkdownLinks(line, transform);
  });
  return result.join('\n');
}

/**
 * Extracts all Markdown link destinations (`[label](href)`) outside fenced code blocks and inline code spans.
 *
 * @param markdown - Markdown content to scan.
 * @returns Ordered list of link destinations.
 */
export function extractMarkdownLinks(markdown: string): ReadonlyArray<string> {
  const links: Array<string> = [];
  rewriteMarkdownLinks(markdown, (href) => {
    links.push(href);
    return href;
  });
  return links;
}

/**
 * Extracts all headings and their GitHub-style anchor IDs from a Markdown document.
 *
 * @param markdown - Markdown content to scan.
 * @returns Ordered heading list with unique `id` slugs.
 */
export function extractHeadings(markdown: string): ReadonlyArray<MarkdownHeading> {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  const slugger = createSlugger();
  const headings: Array<MarkdownHeading> = [];
  let activeFence: string | undefined;

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch?.[1] !== undefined) {
      if (activeFence === undefined) {
        activeFence = fenceMatch[1][0]?.repeat(fenceMatch[1].length);
      } else if (line.trim().startsWith(activeFence)) {
        activeFence = undefined;
      }
      continue;
    }
    if (activeFence !== undefined) {
      continue;
    }
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (headingMatch?.[1] !== undefined && headingMatch[2] !== undefined) {
      const text = stripInlineFormatting(headingMatch[2]);
      headings.push({
        level: headingMatch[1].length,
        text,
        id: slugger(headingMatch[2])
      });
    }
  }

  return headings;
}

function renderInline(text: string, resolveHref: (href: string) => string): string {
  let output = '';
  let index = 0;

  while (index < text.length) {
    const ch = text[index];

    // Backslash escape for punctuation.
    if (ch === '\\' && index + 1 < text.length) {
      const next = text[index + 1] ?? '';
      if (/^[\\`*_{}[\]()#+\-.!|<>]$/.test(next)) {
        output += escapeHtml(next);
        index += 2;
        continue;
      }
    }

    // Inline code span.
    if (ch === '`') {
      let tickCount = 1;
      while (text[index + tickCount] === '`') {
        tickCount += 1;
      }
      const fence = '`'.repeat(tickCount);
      const end = text.indexOf(fence, index + tickCount);
      if (end >= 0) {
        const codeContent = text.slice(index + tickCount, end).trim();
        output += `<code>${escapeHtml(codeContent)}</code>`;
        index = end + tickCount;
        continue;
      }
    }

    // Image ![alt](src)
    if (ch === '!' && text[index + 1] === '[') {
      const closeBracket = findMatchingBracket(text, index + 1);
      if (closeBracket >= 0 && text[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen >= 0) {
          const alt = text.slice(index + 2, closeBracket);
          const { href } = parseLinkDestination(text.slice(closeBracket + 2, closeParen));
          output += `<img src="${escapeHtml(resolveHref(href))}" alt="${escapeHtml(alt)}">`;
          index = closeParen + 1;
          continue;
        }
      }
    }

    // Link [label](href)
    if (ch === '[') {
      const closeBracket = findMatchingBracket(text, index);
      if (closeBracket >= 0 && text[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen >= 0) {
          const label = text.slice(index + 1, closeBracket);
          const { href } = parseLinkDestination(text.slice(closeBracket + 2, closeParen));
          const resolvedHref = resolveHref(href);
          output += `<a href="${escapeHtml(resolvedHref)}">${renderInline(label, resolveHref)}</a>`;
          index = closeParen + 1;
          continue;
        }
      }
    }

    // Autolink <https://...>
    if (ch === '<') {
      const autolinkMatch = /^<(https?:\/\/[^>\s]+)>/.exec(text.slice(index));
      if (autolinkMatch?.[1] !== undefined) {
        const url = autolinkMatch[1];
        output += `<a href="${escapeHtml(resolveHref(url))}">${escapeHtml(url)}</a>`;
        index += autolinkMatch[0].length;
        continue;
      }
    }

    // Bold **...**
    if (text.startsWith('**', index)) {
      const end = text.indexOf('**', index + 2);
      if (end > index + 2) {
        output += `<strong>${renderInline(text.slice(index + 2, end), resolveHref)}</strong>`;
        index = end + 2;
        continue;
      }
    }

    // Italic *...*
    if (ch === '*' && text[index + 1] !== '*' && text[index + 1] !== ' ') {
      const end = text.indexOf('*', index + 1);
      if (end > index + 1 && text[end - 1] !== ' ') {
        output += `<em>${renderInline(text.slice(index + 1, end), resolveHref)}</em>`;
        index = end + 1;
        continue;
      }
    }

    output += escapeHtml(ch ?? '');
    index += 1;
  }

  return output;
}

function splitTableRow(line: string): Array<string> {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: Array<string> = [];
  let current = '';
  let inCode = false;
  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index];
    if (ch === '\\' && trimmed[index + 1] === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch ?? '';
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) {
    return false;
  }
  return splitTableRow(trimmed).every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isBlockStart(lines: ReadonlyArray<string>, index: number): boolean {
  const line = lines[index] ?? '';
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return true;
  }
  if (/^(`{3,}|~{3,})/.test(trimmed)) {
    return true;
  }
  if (/^#{1,6}\s+/.test(trimmed)) {
    return true;
  }
  if (/^>\s?/.test(trimmed)) {
    return true;
  }
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
    return true;
  }
  if (/^(\s*)([-*+]|\d+\.)\s+/.test(line)) {
    return true;
  }
  const nextLine = lines[index + 1];
  if (trimmed.includes('|') && nextLine !== undefined && isTableSeparator(nextLine)) {
    return true;
  }
  return false;
}

/**
 * Renders a Markdown document body into semantic HTML and returns its extracted headings.
 *
 * @param markdown - Markdown body without frontmatter.
 * @param options - Optional link resolver.
 * @returns Rendered HTML and heading list.
 */
export function renderMarkdownToHtml(markdown: string, options: RenderMarkdownOptions = {}): RenderedMarkdown {
  const resolveHref = options.resolveHref ?? ((href: string) => href);
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  const slugger = createSlugger();
  const headings: Array<MarkdownHeading> = [];
  const blocks: Array<string> = [];

  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      index += 1;
      continue;
    }

    // Fenced code block.
    const fenceMatch = /^(`{3,}|~{3,})\s*([^\s`]*)/.exec(trimmed);
    if (fenceMatch?.[1] !== undefined) {
      const fenceChar = fenceMatch[1][0] ?? '`';
      const fenceToken = fenceChar.repeat(fenceMatch[1].length);
      const language = fenceMatch[2] ?? '';
      const codeLines: Array<string> = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith(fenceToken)) {
        codeLines.push(lines[index] ?? '');
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      const langClass = language.length > 0 ? ` class="language-${escapeHtml(language)}"` : '';
      const langAttr = language.length > 0 ? ` data-lang="${escapeHtml(language)}"` : '';
      blocks.push(`<pre${langAttr}><code${langClass}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Heading.
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch?.[1] !== undefined && headingMatch[2] !== undefined) {
      const level = headingMatch[1].length;
      const rawContent = headingMatch[2];
      const id = slugger(rawContent);
      headings.push({ level, text: stripInlineFormatting(rawContent), id });
      blocks.push(
        `<h${String(level)} id="${escapeHtml(id)}">${renderInline(rawContent, resolveHref)}</h${String(level)}>`
      );
      index += 1;
      continue;
    }

    // Horizontal rule.
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push('<hr>');
      index += 1;
      continue;
    }

    // Blockquote.
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: Array<string> = [];
      while (index < lines.length && /^>\s?/.test((lines[index] ?? '').trim())) {
        quoteLines.push((lines[index] ?? '').trim().replace(/^>\s?/, ''));
        index += 1;
      }
      const inner = renderMarkdownToHtml(quoteLines.join('\n'), { resolveHref });
      blocks.push(`<blockquote>${inner.html}</blockquote>`);
      continue;
    }

    // GFM Table.
    const nextLine = lines[index + 1];
    if (trimmed.includes('|') && nextLine !== undefined && isTableSeparator(nextLine)) {
      const headers = splitTableRow(trimmed);
      index += 2;
      const rows: Array<Array<string>> = [];
      while (index < lines.length) {
        const rowLine = (lines[index] ?? '').trim();
        if (rowLine.length === 0 || !rowLine.includes('|')) {
          break;
        }
        rows.push(splitTableRow(rowLine));
        index += 1;
      }
      const thead = `<thead><tr>${headers.map((cell) => `<th>${renderInline(cell, resolveHref)}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell, resolveHref)}</td>`).join('')}</tr>`)
        .join('')}</tbody>`;
      blocks.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Lists (unordered or ordered).
    const listMatch = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (listMatch?.[2] !== undefined && listMatch[3] !== undefined) {
      const ordered = /^\d+\.$/.test(listMatch[2]);
      const tag = ordered ? 'ol' : 'ul';
      const items: Array<string> = [];
      const itemPattern = ordered ? /^(\s*)\d+\.\s+(.*)$/ : /^(\s*)[-*+]\s+(.*)$/;

      while (index < lines.length) {
        const currentLine = lines[index] ?? '';
        const match = itemPattern.exec(currentLine);
        if (match === null) {
          break;
        }
        const itemLines: Array<string> = [match[2] ?? ''];
        index += 1;
        while (index < lines.length) {
          const contLine = lines[index] ?? '';
          if (contLine.trim().length === 0) {
            const lookahead = lines[index + 1];
            if (lookahead !== undefined && /^\s{2,}/.test(lookahead) && !itemPattern.test(lookahead)) {
              itemLines.push('');
              index += 1;
              continue;
            }
            break;
          }
          if (itemPattern.test(contLine)) {
            break;
          }
          if (/^\s{2,}/.test(contLine)) {
            itemLines.push(contLine.trim());
            index += 1;
            continue;
          }
          break;
        }
        items.push(`<li>${renderInline(itemLines.join(' ').trim(), resolveHref)}</li>`);
      }

      blocks.push(`<${tag}>${items.join('')}</${tag}>`);
      continue;
    }

    // Paragraph.
    const paragraphLines: Array<string> = [trimmed];
    index += 1;
    while (index < lines.length && !isBlockStart(lines, index)) {
      paragraphLines.push((lines[index] ?? '').trim());
      index += 1;
    }
    blocks.push(`<p>${renderInline(paragraphLines.join(' '), resolveHref)}</p>`);
  }

  return { html: blocks.join('\n'), headings };
}
