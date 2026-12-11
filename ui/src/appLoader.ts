import { MethodInfo } from "@protobuf-ts/runtime-rpc";
import { createClient } from "./client";
import { addImport, defaultMessage, FieldSet, Imports } from "./defaultInput";
import { Clients, createAppRef, Method, App, AppRef, Service, serviceId } from "./apps";
import { buildReflection, Reflection } from "./protoReflection";
import { WorkspaceApp } from "./server/api";
import { loadSources, Manifest, Source } from "./sources";
import { moduleSpecifier } from "./appImports";
import { appType } from "./appTypes";
import { DEPRECATION_NOTE } from "./deprecation";
import { unsupportedReason } from "./streaming";
import { defaultSelection, selectionText } from "./graphqlSelect";

// Generate editor code for a method on demand. `fields` is how much of the request is
// written out: the whole shape for a person clicking the method in the tree, the
// required fields alone for a reader who has the declarations already (see FieldSet).
export function generateMethodEditorCode(app: App, service: Service, method: Method, fields: FieldSet = "all"): string {
  const source = app.sources.find((s) => s.importPath === service.sourcePath);
  if (!source) {
    return `// Error: Could not find source for service ${service.name}`;
  }

  const serviceInfo = app.reflection.services.get(service.typeName);
  if (!serviceInfo) {
    return `// Error: Could not find service info for ${service.name}`;
  }

  const methodInfo = serviceInfo.methods.find((m) => m.name === method.name);
  if (!methodInfo) {
    return `// Error: Could not find method info for ${method.name}`;
  }

  return methodEditorCode(methodInfo, service.name, source, app, fields, method.deprecated === true);
}

export function loadApp(manifest: Manifest, configuration: WorkspaceApp): App {
  const reflection = buildReflection(manifest.modules);
  const sources = loadSources(manifest, reflection, configuration.name);
  const services: Service[] = [];

  manifest.modules.forEach((module, index) => {
    const source = sources[index];
    for (const service of module.services) {
      // The package is the type name without the service ("quirks.v1.Quirks" -> "quirks.v1").
      const lastDotIndex = service.typeName.lastIndexOf(".");
      const packageName = lastDotIndex > 0 ? service.typeName.substring(0, lastDotIndex) : "";
      const methods: Method[] = service.methods.map((method) => ({
        name: method.name,
        serverStreaming: method.serverStreaming === true,
        clientStreaming: method.clientStreaming === true,
        input: method.input,
        output: method.output,
        doc: method.doc,
        http: httpRequest(method.options),
        selects: defaultSelection(method.options) !== undefined || undefined,
        deprecated: method.deprecated,
      }));

      services.push({
        name: service.name,
        packageName,
        sourcePath: source.importPath,
        typeName: service.typeName,
        methods,
      });
    }
  });

  const appRef = createAppRef(configuration);

  return {
    compilation: { status: "pending", warnings: 0 },
    configuration,
    appRef,
    services,
    clients: createClients(services, reflection, appRef),
    sources,
    reflection,
  };
}

function createClients(services: Service[], reflection: Reflection, appRef: AppRef): Clients {
  const clients: Clients = {};

  for (const service of services) {
    clients[serviceId(service)] = createClient(service, reflection, appRef);
  }

  return clients;
}

// Imports are collected against the module each name is declared in, and only
// turned into specifiers here: two modules that both answer to the app's name
// are one import line, not two.
export function importLines(app: App, imports: Imports): string[] {
  const bySpecifier: Imports = {};
  for (const path in imports) {
    const declaring = app.sources.find((s) => s.importPath === path);
    for (const name of imports[path]) {
      const specifier = declaring ? moduleSpecifier(app, declaring, name) : path;
      (bySpecifier[specifier] ??= new Set()).add(name);
    }
  }
  return Object.entries(bySpecifier).map(([path, names]) => `import { ${[...names].join(", ")} } from ${JSON.stringify(path)};`);
}

function methodEditorCode(methodInfo: MethodInfo, serviceName: string, source: Source, app: App, fields: FieldSet, deprecated: boolean): string {
  const imports = addImport({}, serviceName, source);
  // A GraphQL argument left out takes the server's default, and one written out is sent:
  // `first: 0` asks for nothing and `after: ""` is a cursor that names no place. So the
  // call is written with what the field insists on, whoever is reading it.
  const input = defaultMessage(methodInfo.I, app.sources, imports, new Set(), appType(app.configuration) === "graphql" ? "required" : fields);

  const lines = importLines(app, imports);
  lines.push("");

  // The call is written out even where Kaja won't make it, because the request is
  // still what the method takes and reading it is why you clicked. What the editor
  // says about it — the method is not on the service — reads as Kaja having lost the
  // method, so the line above says whose decision it was. A deprecated method is the
  // other way round: the editor strikes the call through and says nothing about who
  // did it, which is what the line above answers.
  const unsupported = unsupportedReason(methodInfo, appType(app.configuration));
  for (const note of [deprecated ? DEPRECATION_NOTE : undefined, unsupported]) {
    if (note) lines.push(`// ${note}`);
  }

  const selection = defaultSelection(methodInfo.options);
  lines.push(`${serviceName}.${methodInfo.name}(${input}${selection === undefined ? "" : `, ${selectionText(selection)}`});`);

  return lines.join("\n") + "\n";
}

// httpRequest reads the HTTP request a method transcodes to, when the app wrote one
// onto the method. See server/pkg/apps/openapi/http.proto.
function httpRequest(options: { [key: string]: unknown } | undefined): string | undefined {
  const value = options?.["kaja.http_request"];
  return typeof value === "string" && value !== "" ? value : undefined;
}
