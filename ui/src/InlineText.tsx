import { Fragment, ReactNode, useMemo } from "react";
import { Inline, parseInline, parseParagraphs } from "./inlineMarkdown";
import { openExternal } from "./wails";

/** A text's inline Markdown, drawn. */
export function InlineText({ text }: { text: string }) {
  const nodes = useMemo(() => parseInline(text), [text]);
  return <>{draw(nodes)}</>;
}

/** Paragraphs of inline Markdown and fenced code blocks, which is what a caption is. */
export function MarkdownText({ text }: { text: string }) {
  const paragraphs = useMemo(() => parseParagraphs(text), [text]);
  return (
    <div className="flex flex-col gap-2">
      {paragraphs.map((paragraph, index) =>
        paragraph.kind === "prose" ? (
          <p key={index}>
            <InlineText text={paragraph.text} />
          </p>
        ) : (
          <pre
            key={index}
            data-language={paragraph.language}
            className="overflow-x-auto whitespace-pre rounded-md border border-border bg-card px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground"
          >
            {paragraph.code}
          </pre>
        ),
      )}
    </div>
  );
}

function draw(nodes: Inline[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={index}>{node.text}</Fragment>;
      case "code":
        return (
          <code key={index} className="rounded bg-muted box-decoration-clone px-1 py-px font-mono text-[0.88em] text-foreground">
            {node.text}
          </code>
        );
      case "strong":
        return (
          <strong key={index} className="font-semibold text-foreground">
            {draw(node.children)}
          </strong>
        );
      case "em":
        return <em key={index}>{draw(node.children)}</em>;
      case "link": {
        const className = "text-foreground underline decoration-muted-foreground/50 underline-offset-2";
        return (
          <a
            key={index}
            href={node.href}
            className={`${className} rounded-sm outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring`}
            onClick={(event) => {
              event.preventDefault();
              openExternal(node.href);
            }}
          >
            {draw(node.children)}
          </a>
        );
      }
    }
  });
}
