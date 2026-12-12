import { parse } from "@babel/parser";
import type { Comment } from "@babel/types";

export interface DeclarationMember {
  name: string;
  // As the declaration writes it, so it reads the way the editor's hover does.
  type: string;
  optional: boolean;
  doc?: string;
}

/**
 * The members of an interface declaration, read off its text — what a request is
 * written with, field by field. Undefined for anything that is not an interface, which
 * the caller shows as the declaration itself.
 */
export function declarationMembers(text: string): DeclarationMember[] | undefined {
  let file;
  try {
    file = parse(text, { sourceType: "module", plugins: ["typescript"], attachComment: true });
  } catch {
    return undefined;
  }

  for (const statement of file.program.body) {
    const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type !== "TSInterfaceDeclaration") continue;

    const members: DeclarationMember[] = [];
    for (const member of declaration.body.body) {
      if (member.type !== "TSPropertySignature") continue;
      const key = member.key;
      const name = key.type === "Identifier" ? key.name : key.type === "StringLiteral" ? key.value : undefined;
      if (name === undefined) continue;
      const annotation = member.typeAnnotation?.typeAnnotation;
      members.push({
        name,
        type: annotation ? text.slice(annotation.start!, annotation.end!) : "unknown",
        optional: member.optional === true,
        doc: docOf(member.leadingComments),
      });
    }
    return members;
  }
  return undefined;
}

function docOf(comments: readonly Comment[] | null | undefined): string | undefined {
  const block = comments?.findLast((comment) => comment.type === "CommentBlock" && comment.value.startsWith("*"));
  if (!block) return undefined;
  const doc = block.value
    .split("\n")
    .map((line) => line.replace(/^\s*\*+\s?/, "").trim())
    .filter((line) => line !== "")
    .join(" ")
    .trim();
  return doc || undefined;
}
