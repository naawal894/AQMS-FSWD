"""Run AQMS API, React frontend, and forecast worker together."""

from argparse import ArgumentParser
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"


def find_python() -> str:
    candidates = (
        ROOT / ".venv" / "Scripts" / "python.exe",
        ROOT / ".venv" / "bin" / "python",
    )
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return sys.executable


def find_npm() -> str:
    npm = shutil.which("npm.cmd") if os.name == "nt" else shutil.which("npm")
    return npm or shutil.which("npm") or "npm"


def start_process(name: str, command: list[str], cwd: Path) -> tuple[str, subprocess.Popen]:
    print(f"[aqms] starting {name}: {' '.join(command)}", flush=True)
    kwargs: dict[str, object] = {"cwd": str(cwd)}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    return name, subprocess.Popen(command, **kwargs)  # noqa: S603


def stop_process(name: str, proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    print(f"[aqms] stopping {name}...", flush=True)
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
        else:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
            proc.wait(timeout=5)
    except Exception:
        proc.kill()


def main() -> int:
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--worker", action="store_true", help="Enable alert delivery as well as automatic forecast refresh")
    args = parser.parse_args()

    py = find_python()
    npm = find_npm()
    procs: list[tuple[str, subprocess.Popen]] = []

    try:
        procs.append(start_process("api", [py, "-m", "uvicorn", "app.main:app", "--reload"], ROOT))
        procs.append(start_process("web", [npm, "run", "dev"], FRONTEND))
        worker = [py, "-m", "app.worker"]
        if not args.worker:
            worker.append("--no-alerts")
        procs.append(start_process("worker", worker, ROOT))

        print("[aqms] API: http://127.0.0.1:8000 (docs: /docs) | Web: http://127.0.0.1:5173", flush=True)
        print("[aqms] Press Ctrl+C to stop all services.", flush=True)

        while True:
            for name, proc in procs:
                code = proc.poll()
                if code is not None:
                    print(f"[aqms] {name} exited with code {code}; shutting down remaining services.", flush=True)
                    return code
            time.sleep(0.5)
    except KeyboardInterrupt:
        print("\n[aqms] received Ctrl+C; stopping all services...", flush=True)
        return 0
    finally:
        for name, proc in reversed(procs):
            stop_process(name, proc)


if __name__ == "__main__":
    raise SystemExit(main())
