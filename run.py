"""Start the ShowBell website from a plain Windows Python installation."""
import argparse
from http.client import HTTPConnection, HTTPException
from pathlib import Path
import subprocess
import sys
import webbrowser


ROOT = Path(__file__).resolve().parent
PYTHON = ROOT / ".phone-env" / "Scripts" / "python.exe"


def already_running(port):
    connection = HTTPConnection("127.0.0.1", port, timeout=2)
    try:
        connection.request("GET", "/")
        response = connection.getresponse()
        return response.status == 200 and b"<title>ShowBell</title>" in response.read(4096)
    except (OSError, HTTPException):
        return False
    finally:
        connection.close()


def prepare():
    if not PYTHON.exists():
        print("Creating the ShowBell environment...", flush=True)
        subprocess.run([sys.executable, "-m", "venv", ".phone-env"], cwd=ROOT, check=True)
    check = subprocess.run([PYTHON, "-c", "import mobile_server"], cwd=ROOT,
                           stderr=subprocess.DEVNULL)
    if check.returncode:
        print("Installing website dependencies...", flush=True)
        subprocess.run([PYTHON, "-m", "ensurepip"], cwd=ROOT, check=True)
        subprocess.run([PYTHON, "-m", "pip", "install", "-r", "requirements-phone.txt"],
                       cwd=ROOT, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-open", action="store_true", help="Do not open a browser tab")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Choose a port between 1 and 65535.")
    url = f"http://127.0.0.1:{args.port}/"
    if already_running(args.port):
        print("ShowBell is already running at", url)
        if not args.no_open:
            webbrowser.open(url)
        return 0

    prepare()
    command = [PYTHON, "-u", "mobile_server.py", "--lan", "--port", str(args.port)]
    if not args.no_open:
        command.append("--open")
    print("On this PC:", url, flush=True)
    print("Keep this window open. Press Ctrl+C to stop.", flush=True)
    return subprocess.call(command, cwd=ROOT)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("ShowBell stopped.")
    except (OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Could not start ShowBell. {error}")
