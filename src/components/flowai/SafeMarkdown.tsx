import React from "react";

interface SafeMarkdownProps {
  content: string;
  className?: string;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[([^\]]+)\]\(([^)]+)\)|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-slate-900 dark:text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[0.85em] text-slate-800 dark:text-slate-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[") && match[2] && match[3]) {
      const label = match[2];
      const href = match[3].trim();
      if (isSafeHttpUrl(href)) {
        nodes.push(
          <a
            key={`${keyPrefix}-a-${idx}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 dark:text-blue-400 underline underline-offset-2 hover:text-blue-700"
          >
            {label}
          </a>
        );
      } else {
        nodes.push(label);
      }
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`${keyPrefix}-i-${idx}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }

    lastIndex = tokenRegex.lastIndex;
    idx += 1;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

/**
 * Renderizador Markdown 100% seguro em nós React puros (sem dangerouslySetInnerHTML).
 */
export const SafeMarkdown: React.FC<SafeMarkdownProps> = ({ content, className = "" }) => {
  const lines = String(content || "").replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Frontmatter YAML skip in preview if present at top
    if (i === 0 && trimmed === "---") {
      let endIdx = i + 1;
      while (endIdx < lines.length && lines[endIdx].trim() !== "---") {
        endIdx += 1;
      }
      if (endIdx < lines.length) {
        i = endIdx + 1;
        continue;
      }
    }

    // Code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="my-2 p-3 rounded-lg bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto border border-slate-800"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      if (level === 1) {
        blocks.push(
          <h3 key={`h1-${i}`} className="text-base font-bold text-slate-900 dark:text-white mt-3 mb-1.5">
            {renderInline(text, `h1-${i}`)}
          </h3>
        );
      } else if (level === 2) {
        blocks.push(
          <h4 key={`h2-${i}`} className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-3 mb-1">
            {renderInline(text, `h2-${i}`)}
          </h4>
        );
      } else {
        blocks.push(
          <h5 key={`h3-${i}`} className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300 mt-2.5 mb-1">
            {renderInline(text, `h3-${i}`)}
          </h5>
        );
      }
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-slate-200 dark:border-slate-700" />);
      i += 1;
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${startIdx}`} className="my-1.5 pl-4 list-disc space-y-1 text-sm text-slate-700 dark:text-slate-200">
          {items.map((item, itemIdx) => (
            <li key={`li-${startIdx}-${itemIdx}`} className="leading-relaxed">
              {renderInline(item, `ul-${startIdx}-${itemIdx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${startIdx}`} className="my-1.5 pl-4 list-decimal space-y-1 text-sm text-slate-700 dark:text-slate-200">
          {items.map((item, itemIdx) => (
            <li key={`oli-${startIdx}-${itemIdx}`} className="leading-relaxed">
              {renderInline(item, `ol-${startIdx}-${itemIdx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Markdown table
    if (trimmed.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const headerCells = trimmed
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim());
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        const rowCells = lines[i]
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
        bodyRows.push(rowCells);
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-2 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200">
              <tr>
                {headerCells.map((h, hIdx) => (
                  <th key={hIdx} className="px-3 py-2 font-semibold border-b border-slate-200 dark:border-slate-700">
                    {renderInline(h, `th-${i}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3 py-1.5 text-slate-700 dark:text-slate-200 tabular-nums">
                      {renderInline(cell, `td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    const pStart = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,3}\s+|[-*+]\s+|\d+\.\s+|```|---|\*\*\*)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${pStart}`} className="my-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
        {renderInline(paraLines.join(" "), `p-${pStart}`)}
      </p>
    );
  }

  return <div className={`space-y-1 ${className}`}>{blocks}</div>;
};
