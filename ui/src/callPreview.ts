/** A request line apart: the verb, where it goes, and the path it asks for there. */
export interface RequestLineParts {
  verb: string;
  origin: string;
  path: string;
}

export function requestLineParts(line: string): RequestLineParts {
  const space = line.indexOf(" ");
  const verb = space < 0 ? "" : line.slice(0, space);
  const target = space < 0 ? line : line.slice(space + 1);
  const scheme = target.indexOf("://");
  if (scheme < 0) return { verb, origin: "", path: target };
  const slash = target.indexOf("/", scheme + 3);
  const end = slash >= 0 ? slash : target.search(/[?#]/);
  return end < 0 ? { verb, origin: target, path: "" } : { verb, origin: target.slice(0, end), path: target.slice(end) };
}

const CREDENTIAL = /^(authorization|cookie|proxy-authorization)$|key|token|secret/i;

/**
 * The one header worth stating while the rest are folded: the credential, which is
 * what says whose call this is. Without one there is nothing to single out.
 */
export function leadingHeader(headers: { [name: string]: string } | undefined): string | undefined {
  const name = Object.keys(headers ?? {}).find((candidate) => CREDENTIAL.test(candidate));
  return name === undefined ? undefined : `${name} ${headers![name]}`;
}
