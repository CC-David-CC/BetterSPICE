"""Find the project's root schematic, find BetterSPICE, import the schematic and open it.

Standard library only, so it runs under any Python 3.9 or newer, with or without KiCad.
"""
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import webbrowser
import zipfile

DOWNLOAD_URL = "https://bspicesim.com/#download"
WEB_APP_URL = "https://app.bspicesim.com"
ZIP_LIMIT = 20 * 1024 * 1024
IMPORT_TIMEOUT_S = 120


class PluginError(Exception):
    """An error with a message that is shown to the user as it is."""


# ----------------------------------------------------------------------------- the schematic


def _read(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def find_root_schematic(project_dir, hint_stem=None):
    """The root sheet of the project in `project_dir`, as an absolute path.

    The root is the .kicad_sch that no other .kicad_sch of the folder lists as a sub-sheet.
    When several qualify, the one named like the .kicad_pro (or like `hint_stem`) wins.
    """
    project_dir = os.path.abspath(project_dir)
    if not os.path.isdir(project_dir):
        raise PluginError("The project folder %s does not exist." % project_dir)
    sheets = sorted(
        p for p in glob.glob(os.path.join(project_dir, "*.kicad_sch"))
        if not os.path.basename(p).startswith("_autosave-")
    )
    if not sheets:
        raise PluginError(
            "No schematic (.kicad_sch) in %s. Save the schematic in the schematic editor first." % project_dir
        )
    stems = [os.path.splitext(os.path.basename(p))[0] for p in glob.glob(os.path.join(project_dir, "*.kicad_pro"))]
    if hint_stem:
        stems.append(hint_stem)
    referenced = set()
    for p in sheets:
        text = _read(p)
        for m in re.finditer(r'\(property\s+"Sheetfile"\s+"([^"]+)"', text):
            referenced.add(os.path.normcase(os.path.basename(m.group(1).replace("\\", "/"))))
        for m in re.finditer(r'\(file\s+"([^"]+)"\)', text):
            referenced.add(os.path.normcase(os.path.basename(m.group(1).replace("\\", "/"))))
    roots = [p for p in sheets if os.path.normcase(os.path.basename(p)) not in referenced]
    if not roots:
        roots = sheets
    for stem in stems:
        for p in roots:
            if os.path.splitext(os.path.basename(p))[0] == stem:
                return p
    if len(roots) == 1:
        return roots[0]
    names = ", ".join(os.path.basename(p) for p in roots)
    raise PluginError(
        "Cannot tell which schematic is the root sheet (%s). "
        "Run the action again with --schematic <file> to choose one." % names
    )


# ----------------------------------------------------------------------------- finding BetterSPICE


class App:
    def __init__(self, gui, cli, source):
        self.gui = gui  # path to the program that opens the window (or the .app bundle on macOS)
        self.cli = cli  # path to bspice, or None
        self.source = source

    def __repr__(self):
        return "App(gui=%r, cli=%r, source=%r)" % (self.gui, self.cli, self.source)


def _exe(name):
    return name + (".exe" if sys.platform == "win32" else "")


def _in_dir(directory, source):
    """An App for an install folder, or None when it holds no BetterSPICE program."""
    if not directory:
        return None
    directory = os.path.expandvars(os.path.expanduser(directory))
    if sys.platform == "darwin" and directory.endswith(".app"):
        macos = os.path.join(directory, "Contents", "MacOS")
        gui = os.path.join(macos, "betterspice")
        if os.path.isfile(gui):
            cli = os.path.join(macos, "bspice")
            return App(directory, cli if os.path.isfile(cli) else shutil.which("bspice"), source)
        return None
    gui = os.path.join(directory, _exe("betterspice"))
    if os.path.isfile(gui):
        cli = os.path.join(directory, _exe("bspice"))
        return App(gui, cli if os.path.isfile(cli) else shutil.which("bspice"), source)
    return None


def _registry_dirs():
    out = []
    if sys.platform != "win32":
        return out
    try:
        import winreg
    except ImportError:
        return out
    probes = [
        (winreg.HKEY_CURRENT_USER, r"Software\BetterSPICE\BetterSPICE", ""),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\BetterSPICE\BetterSPICE", ""),
        (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall\BetterSPICE", "InstallLocation"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall\BetterSPICE", "InstallLocation"),
    ]
    for hive, key, value in probes:
        try:
            with winreg.OpenKey(hive, key) as k:
                data, _ = winreg.QueryValueEx(k, value)
                if data:
                    out.append(str(data).strip('"'))
        except OSError:
            pass
    return out


def find_betterspice(environ=None):
    """The installed desktop app, or None. Checks, in order: BETTERSPICE_HOME, the registry (Windows),
    the standard install folders, then PATH. A folder only counts when the program is really there."""
    env = os.environ if environ is None else environ
    candidates = []
    if env.get("BETTERSPICE_HOME"):
        candidates.append((env["BETTERSPICE_HOME"], "BETTERSPICE_HOME"))
    if sys.platform == "win32":
        candidates += [(d, "registry") for d in _registry_dirs()]
        local = env.get("LOCALAPPDATA", "")
        for base in (local, os.path.join(local, "Programs"), env.get("ProgramFiles", ""), env.get("ProgramFiles(x86)", "")):
            if base:
                candidates.append((os.path.join(base, "BetterSPICE"), "standard folder"))
    elif sys.platform == "darwin":
        candidates += [("/Applications/BetterSPICE.app", "standard folder"),
                       (os.path.expanduser("~/Applications/BetterSPICE.app"), "standard folder")]
    else:
        candidates += [("/usr/bin", "standard folder"), ("/usr/local/bin", "standard folder"),
                       ("/opt/BetterSPICE", "standard folder"), ("/opt/betterspice", "standard folder"),
                       (os.path.expanduser("~/.local/bin"), "standard folder")]
    for directory, source in candidates:
        app = _in_dir(directory, source)
        if app:
            return app
    on_path = shutil.which("betterspice")
    if on_path:
        return _in_dir(os.path.dirname(on_path), "PATH")
    if sys.platform.startswith("linux"):  # an AppImage has no install folder
        for pattern in ("~/Applications/BetterSPICE*.AppImage", "~/Downloads/BetterSPICE*.AppImage"):
            hits = sorted(glob.glob(os.path.expanduser(pattern)))
            if hits:
                return App(hits[-1], shutil.which("bspice"), "AppImage")
    return None


# ----------------------------------------------------------------------------- commands


def work_dir(project_dir):
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", os.path.basename(os.path.abspath(project_dir))) or "project"
    return os.path.join(tempfile.gettempdir(), "betterspice-kicad", name)


def import_command(app, schematic, out_dir):
    stem = os.path.splitext(os.path.basename(schematic))[0]
    bsc = os.path.join(out_dir, stem + ".bsc")
    report = os.path.join(out_dir, stem + ".import-report.json")
    return [app.cli, "import", schematic, "--out", bsc, "--report", report], bsc, report


def launch_command(app, bsc):
    if sys.platform == "darwin":
        return ["open", "-a", app.gui, bsc]
    return [app.gui, bsc]


# ----------------------------------------------------------------------------- messages


def notify(title, message, kind="info"):
    """Show a message in a native dialog when one exists, and always on stderr (KiCad collects that)."""
    print("%s: %s" % (title, message), file=sys.stderr, flush=True)
    try:
        if sys.platform == "win32":
            import ctypes
            icon = 0x10 if kind == "error" else 0x40
            ctypes.windll.user32.MessageBoxW(None, message, title, icon)
        elif sys.platform == "darwin":
            script = 'display dialog %s with title %s buttons {"OK"} default button "OK"' % (_as_quote(message), _as_quote(title))
            subprocess.run(["osascript", "-e", script], stdin=subprocess.DEVNULL, timeout=600, check=False)
        else:
            has_display = os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")
            if shutil.which("zenity") and has_display:
                flag = "--error" if kind == "error" else "--info"
                subprocess.run(["zenity", flag, "--title", title, "--text", message], stdin=subprocess.DEVNULL, timeout=600, check=False)
            elif shutil.which("kdialog") and has_display:
                flag = "--error" if kind == "error" else "--msgbox"
                subprocess.run(["kdialog", "--title", title, flag, message], stdin=subprocess.DEVNULL, timeout=600, check=False)
    except Exception:
        pass


def _as_quote(text):
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def ask_yes_no(title, message):
    """True for Yes. With no dialog available the answer is Yes, so the action still does something."""
    print("%s: %s" % (title, message), file=sys.stderr, flush=True)
    try:
        if sys.platform == "win32":
            import ctypes
            return ctypes.windll.user32.MessageBoxW(None, message, title, 0x24) == 6
        if sys.platform == "darwin":
            script = 'display dialog %s with title %s buttons {"No", "Yes"} default button "Yes"' % (_as_quote(message), _as_quote(title))
            r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=600)
            return r.returncode == 0 and "Yes" in r.stdout
        if shutil.which("zenity"):
            return subprocess.run(["zenity", "--question", "--title", title, "--text", message], stdin=subprocess.DEVNULL, timeout=600).returncode == 0
        if shutil.which("kdialog"):
            return subprocess.run(["kdialog", "--title", title, "--yesno", message], stdin=subprocess.DEVNULL, timeout=600).returncode == 0
    except Exception:
        pass
    return True


# ----------------------------------------------------------------------------- the browser route


def zip_project(project_dir, zip_path):
    """A .zip of the project's schematics and the files they need, for the browser app's Import."""
    keep = (".kicad_sch", ".kicad_pro", ".kicad_sym", ".sp", ".cir", ".lib", ".mod", ".sub", ".model", ".ibs")
    names = {"sym-lib-table", "fp-lib-table"}
    total = 0
    os.makedirs(os.path.dirname(zip_path), exist_ok=True)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for entry in sorted(os.listdir(project_dir)):
            full = os.path.join(project_dir, entry)
            if not os.path.isfile(full) or entry.startswith("_autosave-"):
                continue
            if entry.lower().endswith(keep) or entry in names:
                total += os.path.getsize(full)
                if total > ZIP_LIMIT:
                    raise PluginError("The project files are larger than 20 MB. Import the .kicad_sch by hand in the browser app.")
                z.write(full, entry)
    return zip_path


def reveal(path):
    try:
        if sys.platform == "win32":
            subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
        elif sys.platform == "darwin":
            subprocess.Popen(["open", "-R", path])
        else:
            subprocess.Popen(["xdg-open", os.path.dirname(path)])
    except OSError:
        pass


def browser_route(project_dir, schematic):
    zip_path = os.path.join(work_dir(project_dir), os.path.basename(os.path.abspath(project_dir)) + ".zip")
    zip_project(project_dir, zip_path)
    webbrowser.open(WEB_APP_URL)
    reveal(zip_path)
    notify(
        "Open in BetterSPICE",
        "The browser app is open. Drop %s on its window to import the project. "
        "Vendor models need the desktop app: %s" % (os.path.basename(zip_path), DOWNLOAD_URL),
    )
    return 0


# ----------------------------------------------------------------------------- the action


def plan(project_dir, schematic=None):
    """Everything the action would do, without doing it. Used by --dry-run and the tests."""
    sch = os.path.abspath(schematic) if schematic else find_root_schematic(project_dir)
    app = find_betterspice()
    out_dir = work_dir(project_dir)
    info = {"project": os.path.abspath(project_dir), "schematic": sch, "app": repr(app), "out_dir": out_dir}
    if app and app.cli:
        cmd, bsc, report = import_command(app, sch, out_dir)
        info["import_command"] = cmd
        info["launch_command"] = launch_command(app, bsc)
    elif app:
        info["launch_command"] = launch_command(app, sch)
        info["note"] = "bspice not found: the app opens and the schematic is imported by hand (Ctrl+I)"
    else:
        info["note"] = "BetterSPICE not installed: offers the browser app and the download link"
    return info


def run(project_dir, schematic=None, launch=True):
    sch = os.path.abspath(schematic) if schematic else find_root_schematic(project_dir)
    app = find_betterspice()
    if app is None:
        if ask_yes_no(
            "Open in BetterSPICE",
            "BetterSPICE is not installed on this computer.\n\n"
            "Run it in the browser instead? Vendor models need the desktop app.\n\n"
            "Download the desktop app: %s" % DOWNLOAD_URL,
        ):
            return browser_route(project_dir, sch)
        webbrowser.open(DOWNLOAD_URL)
        return 0
    if not app.cli:
        # The window only opens .bsc files given on its command line, so without bspice the import is by hand.
        if launch:
            subprocess.Popen(launch_command(app, sch), **_detached())
        reveal(sch)
        notify("Open in BetterSPICE",
               "BetterSPICE is open. Press Ctrl+I and pick %s." % sch)
        return 0
    out_dir = work_dir(project_dir)
    os.makedirs(out_dir, exist_ok=True)
    cmd, bsc, report = import_command(app, sch, out_dir)
    if os.path.exists(bsc):
        os.remove(bsc)
    try:
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=IMPORT_TIMEOUT_S)
    except subprocess.TimeoutExpired:
        raise PluginError("The import took longer than %d seconds and was stopped." % IMPORT_TIMEOUT_S)
    except OSError as e:
        raise PluginError("Cannot run %s: %s" % (app.cli, e))
    if not os.path.isfile(bsc):
        detail = (res.stderr.strip() or res.stdout.strip() or "no message")[-600:]
        raise PluginError("BetterSPICE could not import %s.\n\n%s" % (os.path.basename(sch), detail))
    if launch:
        subprocess.Popen(launch_command(app, bsc), **_detached())
    summary = (res.stdout.strip().splitlines() or [""])[0]
    print("Imported: %s" % summary, file=sys.stderr, flush=True)
    return 0


def _detached():
    kw = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "close_fds": True}
    if sys.platform == "win32":
        kw["creationflags"] = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    else:
        kw["start_new_session"] = True
    return kw


USAGE = """Open in BetterSPICE (command line)
  open_in_betterspice.py --project <folder> [--schematic <file.kicad_sch>] [--dry-run] [--no-launch]
  --dry-run     print what would run and run nothing
  --no-launch   import, but do not open the window
"""


def main(argv):
    if "--help" in argv or "-h" in argv:
        print(USAGE)
        return 0
    def opt(name):
        return argv[argv.index(name) + 1] if name in argv and argv.index(name) + 1 < len(argv) else None
    project, schematic = opt("--project"), opt("--schematic")
    if not project and schematic:
        project = os.path.dirname(os.path.abspath(schematic))
    if not project:
        print(USAGE)
        return 2
    try:
        if "--dry-run" in argv:
            print(json.dumps(plan(project, schematic), indent=2))
            return 0
        return run(project, schematic, launch="--no-launch" not in argv)
    except PluginError as e:
        notify("Open in BetterSPICE", str(e), "error")
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
