"""KiCad action "Open in BetterSPICE": entry point started by KiCad's IPC plugin system.

KiCad 9 and 10 run IPC plugins from the PCB editor only. This script asks the running KiCad which
project is open (through kicad-python), then hands the project folder to betterspice_launch.
Run it by hand with `--project <folder>` or `--schematic <file>` to use it without KiCad.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import betterspice_launch as bl  # noqa: E402


def project_dir_from_kicad():
    """Ask the running KiCad for the open project's folder. Raises bl.PluginError with a plain message."""
    try:
        from kipy import KiCad
        from kipy.proto.common.types import DocumentType
    except ImportError as e:
        raise bl.PluginError(
            "The KiCad API library (kicad-python) is not installed for this plugin: %s. "
            "KiCad installs it on first use and needs an internet connection for that." % e
        )
    try:
        kicad = KiCad()
        failure = None
        for kind in ("DOCTYPE_SCHEMATIC", "DOCTYPE_PCB"):  # schematic first: KiCad 11 and later
            try:
                docs = kicad.get_open_documents(getattr(DocumentType, kind))
            except Exception as e:
                failure = e
                continue
            for doc in docs:
                path = doc.project.path
                if path:
                    return path
        if failure is not None:
            raise bl.PluginError("Cannot reach KiCad: %s" % failure)
    except bl.PluginError:
        raise
    except Exception as e:
        raise bl.PluginError("Cannot reach KiCad: %s" % e)
    raise bl.PluginError("KiCad reports no open project. Open the board in the PCB editor and run the action again.")


def main(argv):
    if any(a in ("--project", "--schematic", "--dry-run", "--help", "-h") for a in argv):
        return bl.main(argv)
    try:
        return bl.run(project_dir_from_kicad())
    except bl.PluginError as e:
        bl.notify("Open in BetterSPICE", str(e), "error")
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
