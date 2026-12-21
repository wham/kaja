package api

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// The scripts are the .ts files in the workspace folder, the one holding kaja.json. A
// folder in Files is a real directory under it: creating one, renaming it and moving a
// file all hit disk immediately, so there is no staged state to reconcile.
//
// Every name crossing this boundary - the window's own sidebar, an agent, a browser -
// is reduced to a relative path and opened through an os.Root, which is the whole
// access boundary: a path is a name to resolve inside the folder, never a handle to
// follow out of it.
//
// Writing is refused where this kaja does not own the workspace it opened, which is
// the one answer canUpdateWorkspace reports.

// Absolute because the path is what identifies a script to the client.
func (s *ApiService) scriptsDir() string {
	return s.WorkspaceDir()
}

// CanWriteWorkspace reports whether this kaja may write the workspace it opened. The
// agent switchboard asks it to decide whether the tools that write a script are
// offered at all.
func (s *ApiService) CanWriteWorkspace() bool {
	return s.canUpdateWorkspace
}

// ScriptPath is the absolute path a name resolves to, which is what identifies a
// script to the UI. A name that resolves to nothing is reported back as it arrived, so
// the caller's own error shows.
func (s *ApiService) ScriptPath(name string) string {
	dir := s.scriptsDir()
	relative, err := relativeScriptPath(dir, name)
	if err != nil {
		return name
	}
	return filepath.Join(dir, filepath.FromSlash(relative))
}

// ScriptFolder is the relative path a folder's name resolves to, reported back as it
// arrived when it resolves to nothing.
func (s *ApiService) ScriptFolder(name string) string {
	relative, err := relativeFolderPath(name)
	if err != nil {
		return name
	}
	return relative
}

// ListScripts returns every *.ts file under the workspace's scripts folder, at any
// depth, each with the folder it sits in. A missing folder is not a failure: most
// workspaces ship no scripts, and an empty list is the honest answer for one that
// doesn't.
func (s *ApiService) ListScripts(ctx context.Context, req *ListScriptsRequest) (*ListScriptsResponse, error) {
	dir := s.scriptsDir()
	scripts := make([]*Script, 0, 16)
	err := walkScripts(dir, func(relative string) {
		scripts = append(scripts, &Script{
			Path:   filepath.Join(dir, filepath.FromSlash(relative)),
			Name:   scriptBase(relative),
			Folder: scriptDir(relative),
		})
	}, nil)
	if err != nil {
		return nil, fmt.Errorf("failed to list scripts: %w", err)
	}
	sort.Slice(scripts, func(i, j int) bool {
		if scripts[i].Folder != scripts[j].Folder {
			return strings.ToLower(scripts[i].Folder) < strings.ToLower(scripts[j].Folder)
		}
		return strings.ToLower(scripts[i].Name) < strings.ToLower(scripts[j].Name)
	})

	slog.Info("Listed scripts", "dir", dir, "count", len(scripts))

	return &ListScriptsResponse{Scripts: scripts}, nil
}

// A folder of protos or certificates is not a place a script is filed, so only a folder
// holding a script, or nothing, is listed.
func (s *ApiService) ListScriptFolders(ctx context.Context, req *ListScriptFoldersRequest) (*ListScriptFoldersResponse, error) {
	dir := s.scriptsDir()
	holds := map[string]bool{}
	all := []string{}
	err := walkScripts(dir, func(relative string) {
		for parent := scriptDir(relative); parent != ""; parent = scriptDir(parent) {
			holds[parent] = true
		}
	}, func(relative string) { all = append(all, relative) })
	if err != nil {
		return nil, fmt.Errorf("failed to list script folders: %w", err)
	}
	folders := []string{}
	for _, folder := range all {
		if holds[folder] || folderIsEmpty(filepath.Join(dir, filepath.FromSlash(folder))) {
			folders = append(folders, folder)
		}
	}
	sort.Strings(folders)
	return &ListScriptFoldersResponse{Folders: folders}, nil
}

func folderIsEmpty(path string) bool {
	entries, err := os.ReadDir(path)
	return err == nil && len(entries) == 0
}

// Kaja shows only the scripts in a folder, so it moves or deletes one whole only when
// that is all it holds.
func holdsOnlyScripts(root *os.Root, relative string) error {
	return fs.WalkDir(root.FS(), relative, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path != relative && strings.HasPrefix(entry.Name(), ".") {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if entry.IsDir() || isScriptFile(entry.Name()) && entry.Type().IsRegular() {
			return nil
		}
		return fmt.Errorf("%s holds %s, which is not a script, so Kaja leaves the folder alone", relative, path)
	})
}

// ReadScript reads one script.
func (s *ApiService) ReadScript(ctx context.Context, req *ReadScriptRequest) (*ReadScriptResponse, error) {
	dir := s.scriptsDir()
	relative, err := relativeScriptPath(dir, req.Name)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, fmt.Errorf("failed to open the scripts folder: %w", err)
	}
	defer root.Close()

	content, err := root.ReadFile(relative)
	if err != nil {
		return nil, fmt.Errorf("failed to read script %s: %w", relative, err)
	}
	return &ReadScriptResponse{Script: scriptAt(dir, relative, string(content))}, nil
}

// WriteScript writes content back to a script that already exists.
func (s *ApiService) WriteScript(ctx context.Context, req *WriteScriptRequest) (*WriteScriptResponse, error) {
	dir, root, err := s.openScriptsForWriting()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	relative, err := relativeScriptPath(dir, req.Name)
	if err != nil {
		return nil, err
	}
	if _, err := root.Stat(relative); err != nil {
		return nil, err
	}
	if err := root.WriteFile(relative, []byte(req.Content), 0644); err != nil {
		return nil, err
	}
	return &WriteScriptResponse{Script: scriptAt(dir, relative, req.Content)}, nil
}

// CreateScript writes a new script and returns it.
func (s *ApiService) CreateScript(ctx context.Context, req *CreateScriptRequest) (*CreateScriptResponse, error) {
	dir, root, err := s.openScriptsForWriting()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	relative, err := newScriptPath(dir, req.Name)
	if err != nil {
		return nil, err
	}
	if err := writeNewScript(root, relative, req.Content); err != nil {
		return nil, err
	}
	return &CreateScriptResponse{Script: scriptAt(dir, relative, req.Content)}, nil
}

// CopyScript writes the file again under a new name, which may file it elsewhere.
func (s *ApiService) CopyScript(ctx context.Context, req *CopyScriptRequest) (*CopyScriptResponse, error) {
	dir, root, err := s.openScriptsForWriting()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	from, err := relativeScriptPath(dir, req.Name)
	if err != nil {
		return nil, err
	}
	to, err := newScriptPath(dir, req.NewName)
	if err != nil {
		return nil, err
	}
	content, err := root.ReadFile(from)
	if err != nil {
		return nil, fmt.Errorf("failed to read script %s: %w", from, err)
	}
	if err := writeNewScript(root, to, string(content)); err != nil {
		return nil, err
	}
	return &CopyScriptResponse{Script: scriptAt(dir, to, string(content))}, nil
}

// writeNewScript writes a script that must not exist yet, making the folder it names.
func writeNewScript(root *os.Root, relative string, content string) error {
	if folder := scriptDir(relative); folder != "" {
		if err := root.MkdirAll(folder, 0755); err != nil {
			return err
		}
	}
	// O_EXCL is the collision check as well as the create, so there is no window
	// between asking whether the name is taken and taking it.
	file, err := root.OpenFile(relative, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		if errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("a script named %q already exists", relative)
		}
		return err
	}
	if _, err := file.WriteString(content); err != nil {
		file.Close()
		return err
	}
	return file.Close()
}

// RenameScript renames a script and, when the new name carries a folder, moves it
// there.
func (s *ApiService) RenameScript(ctx context.Context, req *RenameScriptRequest) (*RenameScriptResponse, error) {
	dir, root, err := s.openScriptsForWriting()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	from, err := relativeScriptPath(dir, req.Name)
	if err != nil {
		return nil, err
	}
	to, err := newScriptPath(dir, req.NewName)
	if err != nil {
		return nil, err
	}
	if to != from {
		if folder := scriptDir(to); folder != "" {
			if err := root.MkdirAll(folder, 0755); err != nil {
				return nil, err
			}
		}
		if takenByAnother(root, from, to) {
			return nil, fmt.Errorf("a script named %q already exists", to)
		}
		if err := root.Rename(from, to); err != nil {
			return nil, err
		}
	}
	content, err := root.ReadFile(to)
	if err != nil {
		return nil, err
	}
	return &RenameScriptResponse{Script: scriptAt(dir, to, string(content))}, nil
}

// DeleteScript removes a script.
func (s *ApiService) DeleteScript(ctx context.Context, req *DeleteScriptRequest) (*DeleteScriptResponse, error) {
	dir, root, err := s.openScriptsForWriting()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	relative, err := relativeScriptPath(dir, req.Name)
	if err != nil {
		return nil, err
	}
	if err := root.Remove(relative); err != nil {
		return nil, err
	}
	return &DeleteScriptResponse{}, nil
}

// CreateScriptFolder makes a directory under the scripts root.
func (s *ApiService) CreateScriptFolder(ctx context.Context, req *CreateScriptFolderRequest) (*CreateScriptFolderResponse, error) {
	_, root, err := s.openScriptsForWriting()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	relative, err := relativeFolderPath(req.Name)
	if err != nil {
		return nil, err
	}
	if _, err := root.Stat(relative); err == nil {
		return nil, fmt.Errorf("a folder named %q already exists", relative)
	}
	if err := root.MkdirAll(relative, 0755); err != nil {
		return nil, err
	}
	return &CreateScriptFolderResponse{Folder: relative}, nil
}

// RenameScriptFolder renames a directory where it is.
func (s *ApiService) RenameScriptFolder(ctx context.Context, req *RenameScriptFolderRequest) (*RenameScriptFolderResponse, error) {
	_, root, err := s.openScriptsForWriting()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	from, err := relativeFolderPath(req.Name)
	if err != nil {
		return nil, err
	}
	base, err := relativeFolderPath(req.NewName)
	if err != nil {
		return nil, err
	}
	if strings.Contains(base, "/") {
		return nil, fmt.Errorf("a folder name is a name, not a path: %q", req.NewName)
	}
	to := base
	if parent := scriptDir(from); parent != "" {
		to = parent + "/" + base
	}
	if to != from {
		if takenByAnother(root, from, to) {
			return nil, fmt.Errorf("a folder named %q already exists", to)
		}
		if err := holdsOnlyScripts(root, from); err != nil {
			return nil, err
		}
		if err := root.Rename(from, to); err != nil {
			return nil, err
		}
	}
	return &RenameScriptFolderResponse{Folder: to}, nil
}

func (s *ApiService) DeleteScriptFolder(ctx context.Context, req *DeleteScriptFolderRequest) (*DeleteScriptFolderResponse, error) {
	if !s.canUpdateWorkspace {
		return nil, ErrScriptsReadOnly
	}
	relative, err := relativeFolderPath(req.Name)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(s.scriptsDir())
	if err != nil {
		if os.IsNotExist(err) {
			return &DeleteScriptFolderResponse{}, nil
		}
		return nil, err
	}
	defer root.Close()
	if _, err := root.Stat(relative); err != nil {
		if os.IsNotExist(err) {
			return &DeleteScriptFolderResponse{}, nil
		}
		return nil, err
	}
	if err := holdsOnlyScripts(root, relative); err != nil {
		return nil, err
	}
	if err := root.RemoveAll(relative); err != nil {
		return nil, err
	}
	return &DeleteScriptFolderResponse{}, nil
}

// CopyScriptFolder copies a folder and everything filed there to a path that is free.
// Only regular files are copied, so a symlink inside the folder is left behind rather
// than followed. Copying a folder into itself would copy what it is still writing, so
// that destination is refused before anything is written.
func (s *ApiService) CopyScriptFolder(ctx context.Context, req *CopyScriptFolderRequest) (*CopyScriptFolderResponse, error) {
	_, root, err := s.openScriptsForWriting()
	if err != nil {
		return nil, err
	}
	defer root.Close()

	from, err := relativeFolderPath(req.Name)
	if err != nil {
		return nil, err
	}
	to, err := relativeFolderPath(req.NewName)
	if err != nil {
		return nil, err
	}
	if to == from || strings.HasPrefix(to, from+"/") {
		return nil, fmt.Errorf("a folder cannot be copied into itself: %q", to)
	}
	info, err := root.Stat(from)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("not a folder: %q", req.Name)
	}
	if _, err := root.Stat(to); err == nil {
		return nil, fmt.Errorf("a folder named %q already exists", to)
	}
	err = fs.WalkDir(root.FS(), from, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		target := to + strings.TrimPrefix(path, from)
		if entry.IsDir() {
			return root.MkdirAll(target, 0755)
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		content, err := root.ReadFile(path)
		if err != nil {
			return err
		}
		return root.WriteFile(target, content, 0644)
	})
	if err != nil {
		return nil, err
	}
	return &CopyScriptFolderResponse{Folder: to}, nil
}

// ErrScriptsReadOnly is every write a served workspace refuses. It is the sentence an
// agent is answered with too, which is why it names what a kaja here can still do.
var ErrScriptsReadOnly = errors.New("this Kaja serves a workspace it does not own, so scripts here can be read and run, not written")

// openScriptsForWriting is the gate and the root every write goes through, so refusing
// and resolving are never spelled out twice. The folder is created first: filing a
// script somewhere new needs no trip to make the place.
func (s *ApiService) openScriptsForWriting() (string, *os.Root, error) {
	if !s.canUpdateWorkspace {
		return "", nil, ErrScriptsReadOnly
	}
	dir := s.scriptsDir()
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", nil, fmt.Errorf("failed to open the scripts folder: %w", err)
	}
	return dir, root, nil
}

// takenByAnother reports whether the destination of a rename holds something other
// than the source itself. A case-only rename - "foo.ts" to "Foo.ts" - is a real rename
// with one file under both names on a case-insensitive filesystem, where a plain stat
// of the destination finds the source and reads as a collision.
func takenByAnother(root *os.Root, from string, to string) bool {
	destination, err := root.Stat(to)
	if err != nil {
		return false
	}
	source, err := root.Stat(from)
	if err != nil {
		return true
	}
	return !os.SameFile(source, destination)
}

func scriptAt(dir string, relative string, content string) *Script {
	return &Script{
		Path:    filepath.Join(dir, filepath.FromSlash(relative)),
		Name:    scriptBase(relative),
		Folder:  scriptDir(relative),
		Content: content,
	}
}

// relativeScriptPath reduces whatever the caller has - an absolute path from a
// listing, or a relative one typed by hand - to the name of a script inside the root.
func relativeScriptPath(root string, name string) (string, error) {
	relative, err := insideScripts(root, name)
	if err != nil {
		return "", err
	}
	if !isScriptFile(scriptBase(relative)) {
		return "", fmt.Errorf("not a script: %q", name)
	}
	return relative, nil
}

// newScriptPath is the same, for a name that doesn't exist yet: the extension is
// implied, because naming a draft asks for a name and not for a filename.
func newScriptPath(root string, name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed != "" && !strings.HasSuffix(trimmed, ".ts") {
		trimmed += ".ts"
	}
	return relativeScriptPath(root, trimmed)
}

func relativeFolderPath(name string) (string, error) {
	return insideScripts("", name)
}

// insideScripts turns a name into a clean, slash-separated path relative to the
// scripts root, or fails. filepath.IsLocal is the canonical barrier: it rejects
// absolute paths, "..", and anything else that would leave the folder.
func insideScripts(root string, name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return "", fmt.Errorf("empty script name")
	}
	if root != "" && filepath.IsAbs(trimmed) {
		relative, err := filepath.Rel(root, trimmed)
		if err != nil {
			return "", fmt.Errorf("invalid script path %q", name)
		}
		trimmed = relative
	}
	trimmed = filepath.ToSlash(filepath.Clean(filepath.FromSlash(trimmed)))
	if !filepath.IsLocal(filepath.FromSlash(trimmed)) {
		return "", fmt.Errorf("invalid script path %q", name)
	}
	for _, part := range strings.Split(trimmed, "/") {
		if strings.HasPrefix(part, ".") {
			return "", fmt.Errorf("invalid script path %q", name)
		}
	}
	return trimmed, nil
}

// isScriptFile is what the sidebar lists: a .ts file, dotfiles left out.
func isScriptFile(name string) bool {
	return strings.HasSuffix(name, ".ts") && !strings.HasPrefix(name, ".")
}

func scriptBase(relative string) string {
	at := strings.LastIndex(relative, "/")
	if at == -1 {
		return relative
	}
	return relative[at+1:]
}

// scriptDir is the folder part of a slash-separated relative path, empty at the root.
// filepath.Dir answers "." there, which is a folder name nothing has.
func scriptDir(relative string) string {
	at := strings.LastIndex(relative, "/")
	if at == -1 {
		return ""
	}
	return relative[:at]
}

// walkScripts visits every script and every directory under root, relative and
// slash-separated. Dot-directories are stepped over whole, and a root that isn't there
// is an empty workspace rather than a failure.
func walkScripts(root string, onFile func(relative string), onFolder func(relative string)) error {
	info, err := os.Stat(root)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	if !info.IsDir() {
		return nil
	}

	return filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path == root {
			return nil
		}
		relative, relErr := filepath.Rel(root, path)
		if relErr != nil {
			return relErr
		}
		relative = filepath.ToSlash(relative)
		if strings.HasPrefix(entry.Name(), ".") {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if entry.IsDir() {
			if onFolder != nil {
				onFolder(relative)
			}
			return nil
		}
		if onFile != nil && isScriptFile(entry.Name()) {
			onFile(relative)
		}
		return nil
	})
}

// timing
