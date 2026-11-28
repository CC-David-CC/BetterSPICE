#!/usr/bin/env python3
"""Linux smoke run of the app and the CLI in a THROWAWAY WSL distro (V5, 1.0.0): scripts/release/test_linux_smoke.sh on a
built AppImage, as root, in a distro imported for this run from a root file system tar and removed afterwards.

  python tools/test/linux-smoke.py --appimage <BetterSPICE-<v>-Linux-x86_64.AppImage> --version <v> --rootfs <distro.tar>
                                   [--name bsv5smoke] [--keep]

The root file system: the release's own Ubuntu build distro exported once (wsl --export <build distro> <tar>, read-only
on that distro), or the ubuntu-base tar the release downloads (scripts/release/build_linux.py). The headless app start needs
Xvfb in that root file system; without it the script says so and skips that part (it never installs anything, and never
uses WSLg: no window can reach the Windows desktop). Prints the script's PASS / FAIL / SKIP lines; exit code 1 on a failure.

Memory: the WSL VM keeps what it read in its page cache after a distro stops (an 8 GB import or export held 8.4 GB, and the PC
fell to 0.6 GB free). So this script refuses to start below 4 GB free RAM, stops the import or the run when free RAM falls
under 1.5 GB or the time limit passes, and at the
end, once its own distro is removed and no other distribution is running, shuts the VM down (wsl --shutdown) and prints the
free RAM. It never shuts the VM down while any distribution runs (another job's or the owner's).
"""
import argparse, os, shutil, subprocess, sys, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
# other jobs' distros and the owner's own: never imported over, run or removed by this script
FORBIDDEN = {'tok', 'p2u', 'p2a', 'p2n', 'p2i', 'ubuntu', 'ubuntu-24.04', 'debian', 'arch', 'wp5lin'}


def wslpath(p):
    p = os.path.abspath(p).replace('\\', '/')
    return f'/mnt/{p[0].lower()}{p[2:]}' if len(p) > 1 and p[1] == ':' else p


def registered():
    out = subprocess.run(['wsl.exe', '-l', '-q'], capture_output=True, stdin=subprocess.DEVNULL).stdout.decode('utf-16-le', 'ignore')
    return [l.strip().strip('\x00') for l in out.splitlines() if l.strip()]


def running():
    out = subprocess.run(['wsl.exe', '-l', '-q', '--running'], capture_output=True, stdin=subprocess.DEVNULL).stdout.decode('utf-16-le', 'ignore')
    return [l.strip().strip('\x00') for l in out.splitlines() if l.strip().strip('\x00')]


def free_gb():
    r = subprocess.run(['powershell', '-NoProfile', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory'], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    try:
        return int(r.stdout.strip()) / 1024 / 1024
    except ValueError:
        return None


def release_vm():
    """wsl --shutdown, only when no distribution runs; then the free RAM."""
    left = running()
    if left:
        print(f'linux-smoke: the WSL VM stays up, distributions still running: {left}')
    else:
        subprocess.run(['wsl.exe', '--shutdown'], stdin=subprocess.DEVNULL, capture_output=True)
        print('linux-smoke: WSL VM shut down (no distribution was running)')
    print(f'linux-smoke: free RAM {free_gb():.1f} GB')


def guarded(cmd, name, timeout, floor=1.5):
    """Run a wsl.exe command; stop it (and the distro) when free RAM falls under `floor` GB or after `timeout` s."""
    p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL)
    why = []
    def watch():
        t0 = time.time()
        while p.poll() is None:
            g = free_gb()
            if g is not None and g < floor:
                why.append(f'free RAM {g:.1f} GB, under {floor} GB')
            elif time.time() - t0 > timeout:
                why.append(f'over {timeout} s')
            if why:
                p.kill()
                subprocess.run(['wsl.exe', '--terminate', name], stdin=subprocess.DEVNULL, capture_output=True)
                return
            time.sleep(3)
    th = threading.Thread(target=watch, daemon=True)
    th.start()
    rc = p.wait()
    th.join(5)
    if why:
        print(f'linux-smoke: stopped ({why[0]})')
        return 1
    return rc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--appimage', default=os.environ.get('BS_LINUX_APPIMAGE', ''), help='default: BS_LINUX_APPIMAGE')
    ap.add_argument('--version', default=os.environ.get('BS_LINUX_VERSION', ''), help='default: BS_LINUX_VERSION')
    ap.add_argument('--rootfs', default=os.environ.get('BS_LINUX_ROOTFS', ''), help='default: BS_LINUX_ROOTFS')
    ap.add_argument('--name', default='bsv5smoke')
    ap.add_argument('--dir', default='D:/BetterSPICE-temp/wsl')
    ap.add_argument('--keep', action='store_true', help='leave the distro registered (for a look inside)')
    ap.add_argument('--timeout', type=int, default=1200)
    a = ap.parse_args()
    if not (a.appimage and a.version and a.rootfs):
        print('no AppImage, version or root file system given (--appimage/--version/--rootfs or BS_LINUX_*): skipped')
        return 0
    name = a.name
    if name.lower() in FORBIDDEN or name.lower().startswith(('tok', 'p2', 'bsu-', 'bsa-')):
        sys.exit(f'linux-smoke: refusing the distro name {name}: it belongs to another job')
    if name in registered():
        sys.exit(f'linux-smoke: a distro {name} exists already: remove it first (wsl --unregister {name}) if it is a leftover of this script')
    g = free_gb()
    if g is not None and g < 4:
        sys.exit(f'linux-smoke: only {g:.1f} GB RAM free, 4 GB needed: not started')
    for f in (a.appimage, a.rootfs):
        if not os.path.isfile(f):
            sys.exit(f'linux-smoke: {f} not found')
    disk = os.path.join(a.dir, name)
    os.makedirs(disk, exist_ok=True)
    rc = guarded(['wsl.exe', '--import', name, disk, a.rootfs, '--version', '2'], name, 1200)
    if rc:
        subprocess.run(['wsl.exe', '--unregister', name], stdin=subprocess.DEVNULL, capture_output=True)
        shutil.rmtree(disk, ignore_errors=True)
        release_vm()
        sys.exit(f'linux-smoke: wsl --import failed ({rc})')
    rel = wslpath(os.path.join(REPO, 'scripts', 'release'))
    rc = 1
    try:
        # line endings: the checkout may have CRLF; bash reads a copy with LF
        cmd = (f"for f in test_linux_smoke.sh smoke_core.sh; do tr -d '\\r' < '{rel}/'$f > /root/$f; done && "
               f"bash /root/test_linux_smoke.sh '{wslpath(a.appimage)}' '{a.version}' '{wslpath(REPO)}'")
        rc = guarded(['wsl.exe', '-d', name, '-u', 'root', '--cd', '/root', '-e', 'bash', '-c', cmd], name, a.timeout)
    finally:
        subprocess.run(['wsl.exe', '--terminate', name], stdin=subprocess.DEVNULL, capture_output=True)
        if not a.keep:
            subprocess.run(['wsl.exe', '--unregister', name], stdin=subprocess.DEVNULL, capture_output=True)
            shutil.rmtree(disk, ignore_errors=True)
            release_vm()
    return 0 if rc == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
