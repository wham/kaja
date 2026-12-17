import { Fragment, ReactNode, useMemo } from "react";
import { Inline, parseInline } from "./inlineMarkdown";
import { openExternal } from "./wails";

/** A text's inline Markdown, drawn. `slot` is what a private-use character stands for. */
export function InlineText({ text, slot }: { text: string; slot?: (character: string) => ReactNode }) {
  const nodes = useMemo(() => parseInline(text), [text]);
  return <>{draw(nodes, slot)}</>;
}

function draw(nodes: Inline[], slot?: (character: string) => ReactNode): ReactNode {
  const fill = (text: string) =>
    slot ? text.split(/([\uE000-\uF8FF])/).map((piece, index) => <Fragment key={index}>{index % 2 === 1 ? slot(piece) : piece}</Fragment>) : text;
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={index}>{fill(node.text)}</Fragment>;
      case "code":
        return (
          <code key={index} className="rounded bg-muted box-decoration-clone px-1 py-px font-mono text-[0.88em] text-foreground">
            {fill(node.text)}
          </code>
        );
      case "strong":
        return (
          <strong key={index} className="font-semibold text-foreground">
            {draw(node.children, slot)}
          </strong>
        );
      case "em":
        return <em key={index}>{draw(node.children, slot)}</em>;
      case "link": {
        const className = "text-foreground underline decoration-muted-foreground/50 underline-offset-2";
        if (!node.href.startsWith("http")) {
          return (
            <span key={index} className={className}>
              {draw(node.children, slot)}
            </span>
          );
        }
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
            {draw(node.children, slot)}
          </a>
        );
      }
    }
  });
}
