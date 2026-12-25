import { ChevronDown, ChevronRight, CircleAlert, Folder, FileIcon, Plus, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "./components/button";
import { Checkbox } from "./components/checkbox";
import { FormControl } from "./components/form-control";
import { IconButton } from "./components/icon-button";
import { Input } from "./components/input";
import { cn } from "./cn";
import { useState, useRef, useEffect, useCallback, useMemo, type ComponentType } from "react";
import { AppSurface, CustomFormProps, appHeaders, appParameters, appType, appTypes, buildApp, getAppType, typeForwardsHeaders } from "./appTypes";
import { ChoiceCard, ChoiceList, ChoiceRow, choiceLabel } from "./ChoiceRow";
import { PreviewPill } from "./PreviewPill";
import { deriveGenericName, uniqueAppName } from "./appForms";
import { FormHints, FormHintsContext, FormSection } from "./FormSection";
import { AppNameField } from "./AppNameField";
import { GrpcForm } from "./GrpcForm";
import { McpForm } from "./McpForm";
import { GraphqlForm } from "./GraphqlForm";
import { OpenAiForm } from "./OpenAiForm";
import { OpenApiForm } from "./OpenApiForm";
import { ReadOnlyBanner } from "./ReadOnlyBanner";
import { AgentNotes } from "./agentHints";
import { VariableSuggestInput } from "./VariableSuggestInput";
import { FolderProblem, FolderProblemKind, InspectFolderResponse, WorkspaceApp } from "./server/api";
import { getApiClient } from "./server/connection";
import { desktop, isWailsEnvironment } from "./wails";
import { PHONE_QUERY } from "./phone";
import { useMediaQuery } from "./useMediaQuery";

const CUSTOM_FORMS: Record<string, ComponentType<CustomFormProps>> = {
  grpc: GrpcForm,
  openai: OpenAiForm,
  mcp: McpForm,
  openapi: OpenApiForm,
  graphql: GraphqlForm,
};

// Kept as a list rather than a map so a name stays where it is while it is typed.
interface HeaderEntry {
  name: string;
  value: string;
}

interface AppFormProps {
  mode: "create" | "edit";
  initialData?: WorkspaceApp;
  allApps: WorkspaceApp[];
  // Usable in parameter values as ${NAME}, and offered when "${" is typed.
  variables: { [key: string]: string };
  readOnly?: boolean;
  // A phone draws no footer: Save is handed to the header, where iOS keeps it.
  onSaveControlChange?: (control: AppFormSaveControl | undefined) => void;
  onSubmit: (app: WorkspaceApp, originalName?: string) => void;
  onCancel: () => void;
  // A phone has no row menu to hold Delete, so the form carries it there.
  onDelete?: (appName: string) => void;
  // What the agent that opened the form read up on about the API.
  agentNotes?: AgentNotes;
  kaja?: CustomFormProps["kaja"];
  onReload?: () => void;
  // The experimental built-ins are offered only under the Apps feature preview.
  appsPreviewEnabled?: boolean;
  // A new app's type is asked here. Absent where the type was handed over with the
  // form, which is an agent's.
  onTypeChange?: (type: string) => void;
}

export interface AppFormSaveControl {
  label: string;
  disabled: boolean;
  onSave: () => void;
}

// missingRequiredParameter returns the label of the first required parameter left
// empty, or undefined if all are set. It also enforces requireOneOf groups.
function missingRequiredParameter(type: string, parameters: Record<string, string>): string | undefined {
  const definition = getAppType(type);
  if (!definition) return undefined;
  for (const parameter of definition.parameters) {
    if (parameter.optional) continue;
    if (!(parameters[parameter.key] ?? "").trim()) return parameter.label;
  }
  for (const group of definition.requireOneOf ?? []) {
    if (group.every((key) => !(parameters[key] ?? "").trim())) {
      const first = definition.parameters.find((parameter) => parameter.key === group[0]);
      return first?.label ?? group[0];
    }
  }
  return undefined;
}

interface AdvancedSectionProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  headers: HeaderEntry[];
  onHeadersChange: (update: (previous: HeaderEntry[]) => HeaderEntry[]) => void;
  variables: { [key: string]: string };
  readOnly: boolean;
}

// AdvancedSection holds what the app's own configuration can't derive: the headers it
// sends with every request.
function AdvancedSection({ open, onOpenChange, headers, onHeadersChange, variables, readOnly }: AdvancedSectionProps) {
  const configured = headers.filter((header) => header.name.trim()).length;

  return (
    <div className="flex flex-col gap-4">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        className="flex items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground"
        aria-expanded={open}
      >
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>Advanced</span>
        {configured > 0 && <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs">{configured} changed</span>}
      </button>

      {open && (
        <div className="flex flex-col gap-2">
          <span className="text-sm text-foreground">Headers sent with every request</span>
          {headers.map((header, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                className="w-48"
                value={header.name}
                placeholder="X-Tenant-Id"
                disabled={readOnly}
                onChange={(event) => onHeadersChange((previous) => previous.map((entry, i) => (i === index ? { ...entry, name: event.target.value } : entry)))}
              />
              <div className="flex-1">
                <VariableSuggestInput
                  value={header.value}
                  onValueChange={(value) => onHeadersChange((previous) => previous.map((entry, i) => (i === index ? { ...entry, value } : entry)))}
                  variables={variables}
                  placeholder="Value"
                  disabled={readOnly}
                />
              </div>
              <IconButton
                icon={Trash2}
                aria-label="Remove header"
                variant="ghost"
                size="sm"
                disabled={readOnly}
                onClick={() => onHeadersChange((previous) => previous.filter((_, i) => i !== index))}
              />
            </div>
          ))}
          {!readOnly && (
            <button
              type="button"
              onClick={() => onHeadersChange((previous) => [...previous, { name: "", value: "" }])}
              className="flex items-center gap-1.5 self-start text-xs text-muted-foreground hover:text-foreground"
            >
              <Plus size={14} />
              <span>Add header</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function AppForm({
  mode,
  initialData,
  allApps,
  variables,
  readOnly = false,
  onSaveControlChange,
  onSubmit,
  onCancel,
  onDelete,
  agentNotes,
  kaja,
  onReload,
  appsPreviewEnabled = false,
  onTypeChange,
}: AppFormProps) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [name, setName] = useState("");
  const [type, setType] = useState("");
  const [parameters, setParameters] = useState<Record<string, string>>({});
  const [headers, setHeaders] = useState<HeaderEntry[]>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // The parameter value itself holds the file's text content.
  const [uploadNames, setUploadNames] = useState<Record<string, string>>({});
  // What a custom form last read, and whether it holds enough to create the app.
  const [surface, setSurface] = useState<AppSurface | undefined>(undefined);
  const [customReady, setCustomReady] = useState(false);

  const getCurrentApp = useCallback(
    (appName: string): WorkspaceApp => {
      const definition = getAppType(type);
      const params: Record<string, string> = {};
      for (const parameter of definition?.parameters ?? []) {
        const value = (parameters[parameter.key] ?? "").trim();
        if (value) params[parameter.key] = value;
      }
      const headerMap: Record<string, string> = {};
      for (const header of headers) {
        const headerName = header.name.trim();
        if (headerName) headerMap[headerName] = header.value;
      }
      return buildApp(appName, type, params, headerMap);
    },
    [type, parameters, headers],
  );

  // No app is a new one whose type hasn't been picked yet.
  const updateFormFromApp = useCallback((app: WorkspaceApp | undefined) => {
    setName(app?.name ?? "");
    setType(app ? appType(app) : "");
    setParameters(app ? appParameters(app) : {});
    setHeaders(Object.entries(app ? appHeaders(app) : {}).map(([headerName, value]) => ({ name: headerName, value })));
    setUploadNames({});
    setSurface(undefined);
    setCustomReady(false);
  }, []);

  const handleUpload = useCallback((key: string, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setParameters((prev) => ({ ...prev, [key]: String(reader.result ?? "") }));
      setUploadNames((prev) => ({ ...prev, [key]: file.name }));
    };
    reader.readAsText(file);
  }, []);

  // In create mode initialData carries just the type picked above the form; in edit
  // mode it is the full app. This runs during render rather than in an effect so the
  // fields are already the new app's when a keyed custom form below mounts — otherwise
  // it would mount against the previous app's parameters and read the wrong document.
  const [loaded, setLoaded] = useState<{ mode: string; app?: WorkspaceApp; generation: number } | null>(null);
  if (loaded?.mode !== mode || loaded?.app !== initialData) {
    setLoaded({ mode, app: initialData, generation: (loaded?.generation ?? 0) + 1 });
    updateFormFromApp(initialData);
  }

  const submitLabel = mode === "edit" ? "Save" : "Add app";

  const originalName = mode === "edit" ? initialData?.name : undefined;
  const duplicateName = name.trim() !== "" && allApps.some((p) => p.name === name.trim() && p.name !== originalName);
  const takenNames = useMemo(() => allApps.map((app) => app.name).filter((appName) => appName !== originalName), [allApps, originalName]);

  const definition = getAppType(type);
  const customForm = Boolean(definition?.customForm);
  const CustomForm = CUSTOM_FORMS[type] ?? OpenApiForm;

  // A new app is named for what it describes, so its form has no Name field. A custom
  // form derives the name from what it read; a plain one from its fields here, and a
  // type's own name is what is left where neither says anything. The field comes back
  // where the name can't be used, which is a name an agent handed over that is taken.
  const nameField = mode === "edit" || duplicateName;
  const appName = name.trim() || (mode === "create" ? uniqueAppName((customForm ? "" : deriveGenericName(type, parameters)) || type, takenNames) : "");

  const handleSubmit = () => {
    const app = getCurrentApp(appName);
    if (app.name && appType(app)) onSubmit(app, mode === "edit" ? initialData?.name : undefined);
  };
  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  const handleCancel = () => onCancel();

  const folderKey = definition?.parameters.find((parameter) => parameter.type === "folder")?.key;
  const folder = useFolderCheck(folderKey ? (parameters[folderKey] ?? "") : "");

  const isValid = Boolean(appName && type && !missingRequiredParameter(type, parameters) && !duplicateName && (!customForm || customReady) && !folder?.problem);

  // The margin is for an agent's notes, which a phone has no room for and has no agent to write.
  const hinted = Boolean(agentNotes && !readOnly && !phone && Object.keys(agentNotes.hints).length > 0);
  const formHints = useMemo<FormHints | undefined>(
    () =>
      hinted && agentNotes
        ? { notes: agentNotes, parameters, known: new Set((getAppType(type)?.parameters ?? []).map((parameter) => parameter.key)) }
        : undefined,
    [hinted, agentNotes, parameters, type],
  );

  // Read rather than depended on: the caller hands a new function every render.
  const onSaveControlChangeRef = useRef(onSaveControlChange);
  onSaveControlChangeRef.current = onSaveControlChange;
  useEffect(() => {
    if (!phone || readOnly) return;
    onSaveControlChangeRef.current?.({ label: submitLabel, disabled: !isValid, onSave: () => handleSubmitRef.current() });
    return () => onSaveControlChangeRef.current?.(undefined);
  }, [phone, readOnly, submitLabel, isValid]);

  return (
    <div className="flex h-full flex-col bg-background">
      {readOnly && <ReadOnlyBanner>Apps are configured in kaja.json.</ReadOnlyBanner>}

      <div className="@container min-h-0 flex-1 overflow-auto">
        <FormHintsContext.Provider value={formHints}>
          <div className={cn(formHints ? "max-w-[1000px]" : "max-w-[640px]", phone ? "px-4 py-5" : "px-6 py-7")}>
            <div className={cn("flex flex-col", phone ? "gap-5" : "gap-7")}>
              {mode === "create" && onTypeChange && !readOnly && (
                <FormSection>
                  <TypeChoice type={type} appsPreviewEnabled={appsPreviewEnabled} onTypeChange={onTypeChange} />
                </FormSection>
              )}
              {!type ? null : customForm ? (
                // Keyed by the app being loaded: switching apps in the sidebar, or picking another
                // type above, starts the form over rather than reading the next
                // server behind the previous one's transport and credentials.
                <CustomForm
                  key={loaded?.generation}
                  nameField={nameField}
                  name={name}
                  onNameChange={setName}
                  duplicateName={duplicateName}
                  takenNames={takenNames}
                  parameters={parameters}
                  onParametersChange={setParameters}
                  variables={variables}
                  readOnly={readOnly}
                  onSurfaceChange={setSurface}
                  onReadyChange={setCustomReady}
                  kaja={readOnly ? undefined : kaja}
                  onReload={mode === "edit" ? onReload : undefined}
                />
              ) : (
                <>
                  {nameField && (
                    <FormSection>
                      <AppNameField id="app-name" name={name} onNameChange={setName} duplicate={duplicateName} readOnly={readOnly} />
                    </FormSection>
                  )}

                  {(definition?.parameters ?? []).map((parameter, index) => {
                    // A picked parameter names a folder outside the workspace, which the
                    // desktop is granted by the picker alone, so there the field states
                    // what was picked rather than taking a path on trust.
                    const picked = isWailsEnvironment() ? parameter.picked : undefined;
                    const checked = parameter.key === folderKey ? folder : undefined;
                    const pick = async () => {
                      const app = await desktop();
                      const path = parameter.type === "folder" ? await app.OpenDirectoryDialog(checked?.path ?? "") : await app.OpenFileDialog();
                      if (path) setParameters((prev) => ({ ...prev, [parameter.key]: path }));
                    };
                    const caption = picked?.caption ?? parameter.caption;
                    return (
                      <FormSection key={parameter.key} fields={[parameter.key]} lead={index === 0}>
                        <FormControl>
                          <FormControl.Label>{parameter.label}</FormControl.Label>
                          {parameter.type === "boolean" ? (
                            <Checkbox
                              checked={parameters[parameter.key] === "true"}
                              disabled={readOnly}
                              onCheckedChange={(checked) => setParameters((prev) => ({ ...prev, [parameter.key]: checked === true ? "true" : "" }))}
                            />
                          ) : parameter.type === "upload" ? (
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <label className={cn(buttonVariants({ variant: "outline" }), "cursor-pointer", readOnly && "pointer-events-none opacity-50")}>
                                <FileIcon size={16} />
                                {(parameters[parameter.key] ?? "").trim() ? "Change file" : "Choose file"}
                                <input
                                  type="file"
                                  accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml,text/plain"
                                  hidden
                                  disabled={readOnly}
                                  onChange={(e) => {
                                    handleUpload(parameter.key, e.target.files?.[0]);
                                    e.target.value = "";
                                  }}
                                />
                              </label>
                              <span className="text-xs text-muted-foreground">
                                {uploadNames[parameter.key] ?? ((parameters[parameter.key] ?? "").trim() ? "Spec loaded" : "No file chosen")}
                              </span>
                            </div>
                          ) : (
                            <VariableSuggestInput
                              value={parameters[parameter.key] ?? ""}
                              onValueChange={(value) => setParameters((prev) => ({ ...prev, [parameter.key]: value }))}
                              variables={variables}
                              placeholder={picked ? picked.placeholder : parameter.placeholder}
                              disabled={readOnly}
                              readOnly={!!picked}
                              onClick={picked && !readOnly ? pick : undefined}
                              className={checked?.problem ? "border-amber-500/40 bg-amber-500/10" : undefined}
                              trailingAction={
                                (parameter.type === "file" || parameter.type === "folder") && isWailsEnvironment() ? (
                                  <IconButton
                                    icon={parameter.type === "folder" ? Folder : FileIcon}
                                    aria-label={parameter.type === "folder" ? "Select folder" : "Select file"}
                                    variant="ghost"
                                    size="sm"
                                    tooltip="native"
                                    onClick={pick}
                                    disabled={readOnly}
                                  />
                                ) : undefined
                              }
                            />
                          )}
                          {checked?.problem ? (
                            <FolderWarning problem={checked.problem} picked={!!picked} />
                          ) : (
                            caption && <FormControl.Caption>{caption}</FormControl.Caption>
                          )}
                        </FormControl>
                      </FormSection>
                    );
                  })}
                </>
              )}

              {type && typeForwardsHeaders(type) && (!customForm || surface) && (
                <FormSection>
                  <AdvancedSection
                    open={advancedOpen}
                    onOpenChange={setAdvancedOpen}
                    headers={headers}
                    onHeadersChange={setHeaders}
                    variables={variables}
                    readOnly={readOnly}
                  />
                </FormSection>
              )}

              {phone && mode === "create" && (
                <Button variant="outline" className="mt-4 h-11 text-[15px]" onClick={handleCancel}>
                  Cancel
                </Button>
              )}
              {phone && mode === "edit" && !readOnly && onDelete && initialData && (
                <Button variant="outline" className="mt-4 h-11 text-[15px] text-destructive hover:text-destructive" onClick={() => onDelete(initialData.name)}>
                  <Trash2 size={16} />
                  Delete app
                </Button>
              )}
            </div>
          </div>
        </FormHintsContext.Provider>
      </div>

      {/* Ends where the fields do rather than at the window's edge, which on a wide
          screen was a long way from what Save saves. */}
      {!phone && (
        <div className="border-t border-border">
          <div className="flex max-w-[640px] items-center justify-end gap-2 px-6 py-4">
            <Button variant="outline" onClick={handleCancel}>
              {readOnly ? "Close" : "Cancel"}
            </Button>
            {!readOnly && (
              <Button onClick={handleSubmit} disabled={!isValid}>
                {submitLabel}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// TypeChoice asks what a new app speaks, as the first question on its form rather than
// in a dialog in front of it, so the app has one place from the + to Add app.
function TypeChoice({ type, appsPreviewEnabled, onTypeChange }: { type: string; appsPreviewEnabled: boolean; onTypeChange: (type: string) => void }) {
  const phone = useMediaQuery(PHONE_QUERY);
  // A phone folds the list to the type chosen, so the form it opens is on screen rather than under four other types.
  const [choosing, setChoosing] = useState(!type);
  const folded = phone && !choosing && Boolean(type);
  const offered = appTypes.filter((candidate) => (!candidate.preview || appsPreviewEnabled) && (!folded || candidate.type === type));
  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium text-foreground">Type</label>
      <ChoiceList label="Type">
        {offered.map((candidate) => {
          const selected = candidate.type === type;
          return (
            <ChoiceCard key={candidate.type} selected={selected}>
              <ChoiceRow
                selected={selected}
                disabled={false}
                onSelect={() => {
                  if (folded) return setChoosing(true);
                  setChoosing(false);
                  onTypeChange(candidate.type);
                }}
                icon={candidate.icon}
              >
                {/* A phone has no width for the sentence beside the name, so it goes under it, whole. */}
                <span className="flex min-w-0 items-center gap-3 max-sm:flex-1 max-sm:flex-col max-sm:items-start max-sm:gap-0 max-sm:py-1">
                  <span className={cn("shrink-0", choiceLabel(selected))}>{candidate.label}</span>
                  <span className="truncate text-xs text-muted-foreground max-sm:whitespace-normal">{candidate.description}</span>
                </span>
                {candidate.preview && <PreviewPill />}
                {folded && <span className="ml-auto shrink-0 pl-2 text-[15px] text-muted-foreground">Change</span>}
              </ChoiceRow>
            </ChoiceCard>
          );
        })}
      </ChoiceList>
    </div>
  );
}

// useFolderCheck asks whether the folder app could open the folder the field names,
// after typing stops, keeping only the latest answer.
function useFolderCheck(path: string): InspectFolderResponse | undefined {
  const [checked, setChecked] = useState<{ path: string; response: InspectFolderResponse }>();
  useEffect(() => {
    if (!path.trim()) return;
    let current = true;
    const timer = setTimeout(() => {
      getApiClient()
        .inspectFolder({ folder: { path } })
        .then(({ response }) => current && setChecked({ path, response }))
        .catch(() => {});
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [path]);
  return path.trim() && checked?.path === path ? checked.response : undefined;
}

// A refused folder on the desktop is one nobody picked, and picking it is the fix.
function FolderWarning({ problem, picked }: { problem: FolderProblem; picked: boolean }) {
  const message =
    picked && problem.kind === FolderProblemKind.FOLDER_PROBLEM_REFUSED ? "Kaja has no access to this folder yet. Pick it to grant access." : problem.message;
  return (
    <span className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
      <CircleAlert size={14} className="mt-0.5 shrink-0" />
      {message}
    </span>
  );
}
