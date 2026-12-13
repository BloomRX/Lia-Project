"""Dispatch authorized Alethe plans and operator-approved local gates."""

import argparse
from codecs import BOM_UTF8, BOM_UTF16_BE, BOM_UTF16_LE
from contextlib import ExitStack, contextmanager
import datetime as dt
import errno
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import time
from typing import NamedTuple
import uuid
import xml.etree.ElementTree as ET
from xml.parsers import expat


SCRIPT = Path(__file__).resolve()
RUNNER = SCRIPT.parents[2] / ".agents/skills/alethe/scripts/orchestrate.py"
TASK_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
# A command-line value is recorded only when it looks like a Codex model name.
CODEX_MODEL_ARG = re.compile(r"(gpt-|o)[0-9][a-z0-9.-]{0,24}")
MODEL_LABEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
EFFORT_LABELS = ("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra")
WINDOWS = {300: "5h", 10080: "week"}
NS = "http://schemas.microsoft.com/windows/2004/02/mit/task"
GATE_ALLOWLIST_ENV = "ALETHE_QUEUE_GATE_ALLOWLIST"
GATE_FIELDS_V1 = {"argv", "cwd", "heavy", "timeout_seconds"}
GATE_DEFAULTS = {
    "min_memory_mib": 512, "min_disk_mib": 256, "disk_paths": [], "evidence_paths": [],
    "max_attempts": 2, "correction_gate": None, "diagnostic_lines": [],
}


class TaskCost(NamedTuple):
    quota_percent: int
    minutes_with_margin: int
    cpu_slots: int
    memory_mib: int


# Scheduling estimates for the whole plan, independent of measured account usage.
COSTS = {
    "small": TaskCost(5, 20, 1, 256),
    "medium": TaskCost(10, 50, 2, 512),
    "large": TaskCost(20, 125, 3, 1024),
}
QUOTA_RESERVE = 5
MEMORY_RESERVE_MIB = 512


def load_alethe():
    spec = importlib.util.spec_from_file_location("alethe_runner", RUNNER)
    runner = importlib.util.module_from_spec(spec)
    # The skill checkout is read-only.
    previous = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        spec.loader.exec_module(runner)
    finally:
        sys.dont_write_bytecode = previous
    return runner


alethe = load_alethe()


def read_record(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None


def gate_allowlist_path(directory, allowlist):
    if allowlist is None:
        raise ValueError("operator gate allowlist required")
    specified = Path(allowlist)
    if not specified.is_absolute():
        raise ValueError("gate allowlist path must be absolute")
    path = specified.resolve(strict=True)
    queue_root = directory.resolve()
    if (Path(os.path.abspath(specified)).is_relative_to(queue_root)
            or path.is_relative_to(queue_root) or not path.is_file()):
        raise ValueError("gate allowlist must be a file outside the queue")
    return path


def load_gate_policy(directory, allowlist):
    """Validate the allowlist header and return it with its normalized heavy lock."""
    path = gate_allowlist_path(directory, allowlist)
    queue_root = directory.resolve()
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if (not isinstance(data, dict) or type(data.get("version")) is not int
            or data["version"] != 1 or not isinstance(data.get("gates"), dict)):
        raise ValueError("invalid gate allowlist")
    lock = data.get("heavy_lock", str(queue_root / "heavy.lock"))
    lock = absolute_path(lock, "heavy_lock")
    # Resolve the parent only. The lock entry itself may belong to someone else.
    lock = lock.parent.resolve(strict=True) / lock.name if lock.parent != queue_root else lock
    return data, lock


def gate_definition(directory, allowlist, gate_id):
    data, lock = load_gate_policy(directory, allowlist)
    return validate_gate(data, gate_id, lock)


def validate_gate(data, gate_id, lock):
    gate = parse_gate(data, gate_id, lock)
    correction_id = gate["correction_gate"]
    if correction_id is not None:
        correction = parse_gate(data, correction_id, lock)
        if correction_id == gate_id or correction["correction_gate"] is not None:
            raise ValueError("a correction must be a separate gate without a correction")
        gate["correction_digest"] = gate_digest(correction)
    return gate


def absolute_path(value, label):
    if not isinstance(value, str) or "\x00" in value or not Path(value).is_absolute():
        raise ValueError(f"{label} must be an absolute path")
    return Path(value)


def parse_gate(data, gate_id, lock):
    if not isinstance(gate_id, str) or not TASK_ID.fullmatch(gate_id):
        raise ValueError("invalid gate ID")
    gate = data["gates"].get(gate_id)
    allowed_fields = GATE_FIELDS_V1 | GATE_DEFAULTS.keys() | {"control_files"}
    if not isinstance(gate, dict) or not GATE_FIELDS_V1 <= gate.keys() <= allowed_fields:
        raise ValueError("unknown gate or invalid gate definition")
    argv = gate["argv"]
    cwd = gate["cwd"]
    timeout = gate["timeout_seconds"]
    if (not isinstance(argv, list) or not argv or not argv[0]
            or any(not isinstance(arg, str) or "\x00" in arg for arg in argv)
            or not isinstance(cwd, str) or "\x00" in cwd
            or not Path(argv[0]).is_absolute() or not Path(cwd).is_absolute()
            or type(gate["heavy"]) is not bool or type(timeout) is not int or timeout <= 0):
        raise ValueError("invalid gate command, cwd, heavy flag or timeout")
    executable = Path(argv[0]).resolve(strict=True)
    workdir = Path(cwd).resolve(strict=True)
    if not executable.is_file() or not workdir.is_dir() or (os.name == "nt" and executable.suffix.lower() != ".exe"):
        raise ValueError("gate requires a native executable and an existing cwd")
    gate = {
        **GATE_DEFAULTS, **gate,
        "argv": [str(executable), *argv[1:]], "cwd": str(workdir), "heavy_lock": str(lock),
    }
    if any(type(gate[key]) is not int or gate[key] < 1
           for key in ("min_memory_mib", "min_disk_mib", "max_attempts")):
        raise ValueError("gate reserves and max_attempts must be positive integers")
    for key in ("disk_paths", "evidence_paths"):
        if not isinstance(gate[key], list):
            raise ValueError(f"{key} must be a list")
        gate[key] = [str(absolute_path(value, key)) for value in gate[key]]
    lines = gate["diagnostic_lines"]
    if not isinstance(lines, list) or any(
            not isinstance(line, str) or len(line) > 400 or not line.isprintable() for line in lines):
        raise ValueError("diagnostic_lines must contain public text literals")
    controls = gate.pop("control_files", [])
    if not isinstance(controls, list) or any(not isinstance(path, str) or not path or "\x00" in path
                                             for path in controls):
        raise GateControlError("control_files must contain file paths")
    hashes = gate_control_hashes(argv[1:], controls, workdir)
    if controls:
        gate["control_files"] = controls
    if hashes:
        gate["control_hashes"] = hashes
    return gate


class GateControlError(ValueError):
    pass


def gate_control_hashes(arguments, controls, cwd):
    hashes = {}
    digests = {}
    required = set(controls)
    for value in dict.fromkeys([*arguments, *controls]):
        path = cwd / value
        try:
            if not path.is_absolute():
                raise GateControlError("gate control file path must be absolute or relative to cwd")
            regular = stat.S_ISREG(path.stat().st_mode)
        except (FileNotFoundError, NotADirectoryError):
            regular = False
        except OSError as error:
            # Option values can be arbitrary text, including text that cannot be a filename.
            if value not in required and (error.errno == errno.ENAMETOOLONG
                                          or getattr(error, "winerror", None) in (123, 161, 206)):
                continue
            raise GateControlError("gate control file could not be checked") from error
        if not regular:
            if value in required:
                raise GateControlError("required gate control file is missing or is not a regular file")
            continue
        try:
            target = str(path.resolve(strict=True))
            if target not in digests:
                digest = hashlib.sha256()
                with open(target, "rb") as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(chunk)
                digests[target] = digest.hexdigest()
            hashes[value] = {"path": target, "sha256": digests[target]}
        except (OSError, RuntimeError) as error:
            raise GateControlError("gate control file could not be hashed") from error
    return hashes


def gate_digest(gate):
    return hashlib.sha256(json.dumps(gate, sort_keys=True).encode("utf-8")).hexdigest()


def legacy_gate_matches(task, gate, directory):
    """An old approval can migrate only with the old command and default policy."""
    legacy = {key: gate[key] for key in GATE_FIELDS_V1}
    return (
        not gate.get("control_hashes")
        and task["max_attempts"] == 1
        and gate["heavy_lock"] == str(directory / "heavy.lock")
        and all(gate[key] == value for key, value in GATE_DEFAULTS.items())
        and task["gate_digest"] == gate_digest(legacy)
    )


def create_windows_gate_process(job, args, cwd, output):
    import _winapi
    import ctypes
    from ctypes import wintypes as win
    import msvcrt

    class StartupInfo(ctypes.Structure):
        _fields_ = [
            ("cb", win.DWORD), ("lpReserved", win.LPWSTR), ("lpDesktop", win.LPWSTR),
            ("lpTitle", win.LPWSTR), ("dwX", win.DWORD), ("dwY", win.DWORD),
            ("dwXSize", win.DWORD), ("dwYSize", win.DWORD), ("dwXCountChars", win.DWORD),
            ("dwYCountChars", win.DWORD), ("dwFillAttribute", win.DWORD), ("dwFlags", win.DWORD),
            ("wShowWindow", win.WORD), ("cbReserved2", win.WORD), ("lpReserved2", ctypes.c_void_p),
            ("hStdInput", win.HANDLE), ("hStdOutput", win.HANDLE), ("hStdError", win.HANDLE),
        ]

    class StartupInfoEx(ctypes.Structure):
        _fields_ = [("startup", StartupInfo), ("attributes", ctypes.c_void_p)]

    class ProcessInfo(ctypes.Structure):
        _fields_ = [("handle", win.HANDLE), ("thread", win.HANDLE),
                    ("pid", win.DWORD), ("tid", win.DWORD)]

    pointer, size_t = ctypes.c_void_p, ctypes.c_size_t
    kernel = job.kernel
    initialize = kernel.InitializeProcThreadAttributeList
    initialize.argtypes, initialize.restype = [pointer, win.DWORD, win.DWORD, ctypes.POINTER(size_t)], win.BOOL
    update = kernel.UpdateProcThreadAttribute
    update.argtypes = [pointer, win.DWORD, size_t, pointer, size_t, pointer, pointer]
    update.restype = win.BOOL
    delete = kernel.DeleteProcThreadAttributeList
    delete.argtypes, delete.restype = [pointer], None
    create = kernel.CreateProcessW
    create.argtypes = [win.LPCWSTR, win.LPWSTR, pointer, pointer, win.BOOL, win.DWORD, pointer,
                       win.LPCWSTR, ctypes.POINTER(StartupInfoEx), ctypes.POINTER(ProcessInfo)]
    create.restype = win.BOOL

    PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x00020002
    PROC_THREAD_ATTRIBUTE_JOB_LIST = 0x0002000D
    EXTENDED_STARTUPINFO_PRESENT = 0x00080000
    size = size_t()
    initialize(None, 2, 0, ctypes.byref(size))  # The first call only returns the required buffer size.
    if not size.value:
        raise ctypes.WinError(ctypes.get_last_error())
    attributes = ctypes.create_string_buffer(size.value)
    with ExitStack() as stack:
        null_input = stack.enter_context(open(os.devnull, "rb"))
        current = _winapi.GetCurrentProcess()
        handles = (win.HANDLE * 2)()
        for index, stream in enumerate((null_input, output)):
            handle = _winapi.DuplicateHandle(current, msvcrt.get_osfhandle(stream.fileno()), current,
                                            0, True, _winapi.DUPLICATE_SAME_ACCESS)
            stack.callback(_winapi.CloseHandle, handle)
            handles[index] = handle
        if not initialize(attributes, 2, 0, ctypes.byref(size)):
            raise ctypes.WinError(ctypes.get_last_error())
        stack.callback(delete, attributes)
        jobs = (win.HANDLE * 1)(job.handle)
        for key, values in ((PROC_THREAD_ATTRIBUTE_HANDLE_LIST, handles), (PROC_THREAD_ATTRIBUTE_JOB_LIST, jobs)):
            if not update(attributes, 0, key, values, ctypes.sizeof(values), None, None):
                raise ctypes.WinError(ctypes.get_last_error())

        startup = StartupInfoEx()
        startup.startup.cb = ctypes.sizeof(startup)
        startup.startup.dwFlags = _winapi.STARTF_USESTDHANDLES
        startup.startup.hStdInput = handles[0]
        startup.startup.hStdOutput = startup.startup.hStdError = handles[1]
        startup.attributes = ctypes.cast(attributes, pointer)
        command = ctypes.create_unicode_buffer(subprocess.list2cmdline(args))
        flags = EXTENDED_STARTUPINFO_PRESENT | subprocess.CREATE_NO_WINDOW | alethe.WINDOWS_CREATE_SUSPENDED
        process = ProcessInfo()
        if not create(args[0], command, None, None, True, flags, None, str(cwd),
                      ctypes.byref(startup), ctypes.byref(process)):
            raise ctypes.WinError(ctypes.get_last_error())
        gate_child_created(process.pid)
        return process


def gate_child_created(pid):
    """Called as soon as the child exists; the orphan test kills the parent here."""


class GateCleanupError(RuntimeError):
    pass


def drain_windows_gate_job(job):
    import ctypes
    from ctypes import wintypes as win

    class BasicAccounting(ctypes.Structure):
        _fields_ = [
            ("TotalUserTime", ctypes.c_longlong), ("TotalKernelTime", ctypes.c_longlong),
            ("ThisPeriodTotalUserTime", ctypes.c_longlong), ("ThisPeriodTotalKernelTime", ctypes.c_longlong),
            ("TotalPageFaultCount", win.DWORD), ("TotalProcesses", win.DWORD),
            ("ActiveProcesses", win.DWORD), ("TotalTerminatedProcesses", win.DWORD),
        ]

    terminate = job.kernel.TerminateJobObject
    terminate.argtypes, terminate.restype = [win.HANDLE, win.UINT], win.BOOL
    query = job.kernel.QueryInformationJobObject
    query.argtypes = [win.HANDLE, ctypes.c_int, ctypes.c_void_p, win.DWORD, ctypes.c_void_p]
    query.restype = win.BOOL
    if not terminate(job.handle, 1):
        raise ctypes.WinError(ctypes.get_last_error())
    JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION = 1
    accounting = BasicAccounting()
    while True:
        if not query(job.handle, JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION,
                     ctypes.byref(accounting), ctypes.sizeof(accounting), None):
            raise ctypes.WinError(ctypes.get_last_error())
        if accounting.ActiveProcesses == 0:
            return
        time.sleep(0.01)


def run_gate(gate, output, record_child):
    args, cwd = gate["argv"], Path(gate["cwd"])
    timeout = gate["timeout_seconds"]
    if os.name == "nt":
        import _winapi
        import ctypes
        from ctypes import wintypes

        # The kernel attaches the suspended child before making it visible to the tick.
        job = alethe.WindowsJob()
        process = None
        try:
            try:
                process = create_windows_gate_process(job, args, cwd, output)
                record_child(process.pid)
                resume = job.kernel.ResumeThread
                resume.argtypes, resume.restype = [wintypes.HANDLE], wintypes.DWORD
                if resume(process.thread) == 0xFFFFFFFF:
                    raise ctypes.WinError(ctypes.get_last_error())
                remaining = timeout * 1000
                while remaining:
                    interval = min(remaining, _winapi.INFINITE - 1)
                    if _winapi.WaitForSingleObject(process.handle, interval) == _winapi.WAIT_OBJECT_0:
                        break
                    remaining -= interval
            finally:
                try:
                    drain_windows_gate_job(job)
                except (OSError, KeyboardInterrupt) as error:
                    raise GateCleanupError("gate Job could not be confirmed empty. Heavy lock retained.") from error
            _winapi.WaitForSingleObject(process.handle, _winapi.INFINITE)
            return _winapi.GetExitCodeProcess(process.handle), remaining == 0
        finally:
            job.close()
            if process is not None:
                _winapi.CloseHandle(process.thread)
                _winapi.CloseHandle(process.handle)
    process = alethe.start_process(args, cwd, subprocess.DEVNULL, output, subprocess.STDOUT)
    try:
        record_child(process.pid)
        return process.wait(timeout=timeout), False
    except subprocess.TimeoutExpired:
        alethe.stop_process_tree(process)
        return process.returncode, True
    except BaseException:
        alethe.stop_process_tree(process)
        raise


def profile_path(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("CODEX_HOME must be explicit and nonempty")
    profile = Path(value).expanduser().resolve()
    default = (Path.home() / ".codex").resolve()
    if profile == default or (profile.exists() and default.exists() and profile.samefile(default)):
        raise ValueError("CODEX_HOME must differ from the default .codex")
    return profile


def available_memory_mib():
    if os.name != "nt":
        return None
    import ctypes
    from ctypes import wintypes

    class MemoryStatus(ctypes.Structure):
        _fields_ = [
            ("length", wintypes.DWORD), ("load", wintypes.DWORD),
            ("total_physical", ctypes.c_ulonglong), ("available_physical", ctypes.c_ulonglong),
            ("total_page_file", ctypes.c_ulonglong), ("available_page_file", ctypes.c_ulonglong),
            ("total_virtual", ctypes.c_ulonglong), ("available_virtual", ctypes.c_ulonglong),
            ("available_extended_virtual", ctypes.c_ulonglong),
        ]

    status = MemoryStatus(length=ctypes.sizeof(MemoryStatus))
    query = alethe.windows_kernel().GlobalMemoryStatusEx
    query.argtypes = [ctypes.POINTER(MemoryStatus)]
    query.restype = wintypes.BOOL
    return status.available_physical // (1024 ** 2) if query(ctypes.byref(status)) else None


def gate_process_birth(pid):
    if os.name == "nt":
        # Absolute FILETIME includes the boot epoch and distinguishes reused PIDs.
        return windows_process_birth(pid)
    boot = Path("/proc/sys/kernel/random/boot_id").read_text().strip()
    try:
        fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
    except FileNotFoundError:
        return None
    return None if fields[0] == "Z" else f"{boot}:{fields[19]}"


def process_is_gone(identity):
    if not isinstance(identity, dict):
        return False
    pid, birth = identity.get("pid"), identity.get("birth")
    if type(pid) is not int or pid <= 0 or birth is None:
        return False
    try:
        return gate_process_birth(pid) != birth
    except (OSError, ValueError, IndexError, OverflowError):
        return False


def lease_marker(lock, token):
    return lock.with_name(f".{lock.name}.alethe-{token}")


def acquire_heavy_lock(lease):
    lock = Path(lease["lock"])
    marker = lease_marker(lock, lease["token"])
    with marker.open("x", encoding="ascii") as handle:
        handle.write(lease["token"])
        handle.flush()
        os.fsync(handle.fileno())
    try:
        # Publish only a complete marker. Linking cannot replace a third-party lock.
        os.link(marker, lock)
    except FileExistsError:
        return False
    return True


def unlink_windows_lock(lock, expected):
    import ctypes
    import msvcrt
    from ctypes import wintypes

    kernel = alethe.windows_kernel()
    open_file = kernel.CreateFileW
    open_file.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                          wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    open_file.restype = wintypes.HANDLE
    # Hold the checked link against replacement, and open reparse points as entries.
    handle = open_file(str(lock), 0x10000 | 0x80, 0x1 | 0x2, None, 3, 0x200000, None)
    if handle == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        fd = msvcrt.open_osfhandle(handle, os.O_RDONLY)
    except BaseException:
        kernel.CloseHandle(handle)
        raise
    try:
        if not os.path.samestat(os.fstat(fd), expected):
            return
        set_info = kernel.SetFileInformationByHandle
        set_info.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD]
        set_info.restype = wintypes.BOOL
        delete_file = wintypes.BYTE(1)  # FILE_DISPOSITION_INFO.DeleteFile
        if not set_info(handle, 4, ctypes.byref(delete_file), ctypes.sizeof(delete_file)):
            raise ctypes.WinError(ctypes.get_last_error())
    finally:
        os.close(fd)


def release_heavy_lock(lease):
    lock = Path(lease["lock"])
    marker = lease_marker(lock, lease["token"])
    try:
        if marker.is_symlink():
            return
        with marker.open("rb") as handle:
            if handle.read(33) != lease["token"].encode("ascii"):
                return
            expected = os.fstat(handle.fileno())
    except FileNotFoundError:
        return
    try:
        if os.path.samestat(lock.lstat(), expected):
            if os.name == "nt":
                unlink_windows_lock(lock, expected)
            else:
                lock.unlink()
    except FileNotFoundError:
        pass
    marker.unlink(missing_ok=True)


def gate_headroom(gate, directory):
    if os.path.lexists(gate["heavy_lock"]):
        return "heavy slot busy"
    try:
        memory = available_memory_mib()
        if memory is None or memory < gate["min_memory_mib"]:
            return "local memory headroom"
        evidence_volumes = []
        for path in map(Path, gate["evidence_paths"]):
            # Evidence may only be created by the gate. Check its existing ancestor.
            while not path.exists() and path != path.parent:
                path = path.parent
            evidence_volumes.append(path)
        for path in [gate["cwd"], directory, Path(gate["heavy_lock"]).parent,
                     *gate["disk_paths"], *evidence_volumes]:
            if shutil.disk_usage(path).free < gate["min_disk_mib"] * 1024 ** 2:
                return "local disk headroom"
    except OSError:
        return "local resource check unavailable"
    return None


def gate_revision(cwd):
    git = shutil.which("git")
    if git is None or (os.name == "nt" and Path(git).suffix.lower() != ".exe"):
        raise ValueError("git unavailable")
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("GIT_")}

    def read(*args):
        return subprocess.run(
            [git, "--no-optional-locks", "-c", "core.fsmonitor=false", *args],
            cwd=cwd, env=env, stdin=subprocess.DEVNULL, capture_output=True, check=True,
            timeout=15, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        ).stdout

    commit = read("rev-parse", "--verify", "HEAD").strip().decode("ascii")
    if not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", commit):
        raise ValueError("invalid git commit")
    return commit, bool(read("status", "--porcelain=v1", "--untracked-files=normal", "--ignore-submodules=none"))


def gate_diagnostic(log, public_lines):
    """Keep only complete, operator-declared public lines from the bounded tail."""
    try:
        with log.open("rb") as handle:
            size = handle.seek(0, os.SEEK_END)
            handle.seek(max(0, size - 8192))
            if size > 8192:
                handle.readline(8192)
            lines = handle.read(8192).decode("utf-8", errors="replace").splitlines()[-12:]
    except OSError:
        return None
    return [line if line in public_lines else "[output withheld]" for line in lines]


def write_queue_state(path, data):
    """Flush the queue journal before publishing receipts or starting a process."""
    staged = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        with staged.open("x", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2, ensure_ascii=False)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes

            replace = alethe.windows_kernel().MoveFileExW
            replace.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD]
            replace.restype = wintypes.BOOL
            if not replace(str(staged), str(path), 0x1 | 0x8):  # REPLACE_EXISTING | WRITE_THROUGH
                raise ctypes.WinError(ctypes.get_last_error())
        else:
            os.replace(staged, path)
            parent = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(parent)
            finally:
                os.close(parent)
    finally:
        staged.unlink(missing_ok=True)


@contextmanager
def queue_lock(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / ".queue.lock").open("a+b") as handle:
        if os.name == "nt":
            import msvcrt

            # Windows allows locking a byte beyond EOF. Keep the lock file in place.
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX)
            yield


def windows_process_birth(pid):
    """Return a live process creation time as a Windows FILETIME."""
    import ctypes
    from ctypes import wintypes

    kernel = alethe.windows_kernel()
    kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    kernel.GetProcessTimes.restype = wintypes.BOOL
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    handle = kernel.OpenProcess(0x1000 | 0x100000, False, pid)  # query limited information, synchronize
    if not handle:
        error = ctypes.get_last_error()
        if error == 87:  # ERROR_INVALID_PARAMETER, PID no longer exists
            return None
        raise ctypes.WinError(error)
    try:
        wait = kernel.WaitForSingleObject(handle, 0)
        if wait == 0:  # signaled, exited
            return None
        if wait != 258:  # WAIT_TIMEOUT, still running
            raise ctypes.WinError(ctypes.get_last_error())
        times = [wintypes.FILETIME() for _ in range(4)]
        if not kernel.GetProcessTimes(handle, *(ctypes.byref(item) for item in times)):
            raise ctypes.WinError(ctypes.get_last_error())
        created = times[0]
        return (created.dwHighDateTime << 32) | created.dwLowDateTime
    finally:
        kernel.CloseHandle(handle)


def filetime(stamp):
    elapsed = stamp - dt.datetime(1601, 1, 1, tzinfo=dt.timezone.utc)
    return (elapsed.days * 86400 + elapsed.seconds) * 10_000_000 + elapsed.microseconds * 10


def runner_birth(state, attempt, probe):
    pid = state.get("runnerPid")
    recorded_start = alethe.timestamp(state.get("startedAt"))
    if type(pid) is not int or pid <= 0 or recorded_start is None:
        raise ValueError("runner state lacks process identity")
    birth = probe(pid)
    if birth is None:
        return None
    expected = attempt.get("runner_birth")
    if birth == expected:
        return birth
    # Alethe records startedAt after spawning. The queue recorded its reservation before spawning.
    reserved = alethe.timestamp(attempt["reserved_at"])
    if not filetime(reserved) <= birth <= filetime(recorded_start) + 9:
        return None
    if expected is not None:
        # An older tick may have pinned the venv redirector before state.json switched to the real PID.
        raise ValueError("runner creation time disagrees with the recorded identity")
    return birth


def quota_windows(limits):
    for key in ("primary", "secondary"):
        raw = limits.get(key)
        if not isinstance(raw, dict):
            continue
        minutes = raw.get("window_minutes")
        used = raw.get("used_percent")
        reset = alethe.timestamp(raw.get("resets_at"))
        if type(used) not in (int, float) or not 0 <= used <= 100:
            used = None
        if type(minutes) is int and minutes in WINDOWS:
            yield WINDOWS[minutes], used, reset


def latest_windows(profile, *, after=None):
    latest = None
    now = dt.datetime.now(dt.timezone.utc) if after is not None else None
    for path in (profile / "sessions").rglob("rollout*.jsonl"):
        try:
            modified = alethe.timestamp(path.stat().st_mtime)
            with path.open("rb") as handle:
                for line in handle:
                    if b'"rate_limits"' not in line:
                        continue
                    try:
                        event = json.loads(line)
                    except (ValueError, UnicodeError):
                        continue  # a rollout can end in a partially written line
                    if not isinstance(event, dict):
                        continue
                    payload = event.get("payload")
                    limits = payload.get("rate_limits") if isinstance(payload, dict) else None
                    if limits is None:
                        limits = event.get("rate_limits")
                    if not isinstance(limits, dict) or limits.get("limit_id", "codex") != "codex":
                        continue
                    observed = alethe.timestamp(event.get("timestamp"))
                    if after is not None and (observed is None or not after < observed <= now):
                        continue
                    observed = observed or modified
                    if latest is None or (observed, modified) >= latest[:2]:
                        latest = observed, modified, {
                            name: (used, reset) for name, used, reset in quota_windows(limits)
                        }
        except FileNotFoundError:
            continue  # rollout rotated during the scan
    return latest[2] if latest else {}


def quota_snapshot(windows):
    return {name: windows.get(name) for name in WINDOWS.values()}


def quota_after(profile, reserved_at):
    reserved = alethe.timestamp(reserved_at)
    if reserved is None:
        return quota_snapshot({})
    try:
        sample = latest_windows(profile, after=reserved)
    except OSError:
        return quota_snapshot({})
    now = dt.datetime.now(dt.timezone.utc)
    return quota_snapshot({
        name: {"remaining_percent": 100 - used, "resets_at": reset.isoformat()}
        for name, (used, reset) in sample.items()
        if used is not None and reset is not None and reset > now
    })


def assess_quota(sample, now, cost):
    windows = {}
    remaining = []
    renewal_opportunities = []
    for name in WINDOWS.values():
        used, reset = sample.get(name, (None, None))
        if reset is not None and reset <= now:
            windows[name] = {"state": "renewed"}
            continue
        if used is None or reset is None:
            windows[name] = {"state": "unknown"}
            continue
        left = 100 - used
        seconds = (reset - now).total_seconds()
        windows[name] = {"state": "active", "remaining_percent": left,
                         "resets_at": reset.isoformat(), "seconds_to_reset": seconds}
        if left <= cost.quota_percent + QUOTA_RESERVE:
            return None, f"quota {name} until {reset.isoformat()}"
        remaining.append(left)
        if seconds >= cost.minutes_with_margin * 60:
            renewal_opportunities.append(seconds)
    # Prefer verified capacity, then capacity that will renew soon and can be used in time.
    rank = (-len(remaining), min(renewal_opportunities, default=float("inf")),
            -min(remaining, default=0))
    return (rank, windows), None


def select_profile(task, cost, now, busy, quota_blocked, samples, backoff):
    homes = task.get("codex_homes", [task["env"].get("CODEX_HOME")])
    eligible = []
    reasons = []
    for index, home in enumerate(homes, start=1):
        try:
            profile = profile_path(home)
        except (OSError, ValueError):
            continue
        if profile in busy:
            reasons.append("account busy")
            continue
        if profile in quota_blocked:
            reasons.append("runner quota")
            continue
        retry = backoff.get("codex-" + profile_key(profile)[:16])
        if retry and alethe.timestamp(retry["until"]) > now:
            reasons.append("runner quota until " + retry["until"])
            continue
        if profile not in samples:
            try:
                samples[profile] = latest_windows(profile)
            except OSError:
                samples[profile] = None
        if samples[profile] is None:
            reasons.append("quota sample unavailable")
            continue
        assessment, reason = assess_quota(samples[profile], now, cost)
        if reason:
            reasons.append(reason)
            continue
        rank, windows = assessment
        eligible.append((rank, index, profile, windows))
    if not eligible:
        return None, "; ".join(dict.fromkeys(reasons)) if reasons else "invalid CODEX_HOME"

    eligible.sort(key=lambda candidate: candidate[:2])
    rank, index, profile, windows = eligible[0]
    if len(eligible) == 1:
        reason = "only eligible candidate"
    else:
        runner_up = eligible[1][0]
        reason = next((label for value, other, label in zip(
            rank, runner_up, ("more verified windows", "earlier renewal with time to finish",
                              "more quota headroom"),
        ) if value != other), "candidate order")
    return (profile, {"candidate": index, "reason": reason, "windows": windows,
                      "other_rejections": list(dict.fromkeys(reasons))}), None


def prepare_plan(task, target):
    source = Path(task["plan"])
    plan = alethe.read_json(source)
    if not isinstance(plan, dict) or not isinstance(plan.get("workers"), list) or not plan["workers"]:
        raise ValueError("invalid Alethe plan")
    for worker in plan["workers"]:
        if not isinstance(worker, dict):
            raise ValueError("invalid Alethe worker")
        provider = worker.get("provider")
        if isinstance(provider, str) and provider.strip().lower() == "custom" and worker.get("command") != "codex":
            raise ValueError("queued plans cannot choose a custom executable")
        # Preserve the meaning of relative paths when storing the attempt plan elsewhere.
        if isinstance(worker.get("cwd"), str) and worker["cwd"].strip():
            worker["cwd"] = str(source.parent / Path(worker["cwd"]).expanduser())
        if task["retry_from"]:
            if worker.get("taskFile") is not None and worker.get("task") is None:
                task_file = source.parent / worker.pop("taskFile")
                worker["task"] = task_file.read_text(encoding="utf-8").strip()
            if isinstance(worker.get("task"), str) and worker["task"].strip():
                worker["task"] += (
                    f"\n\nRetomada após interrupção. Leia o checkpoint em {task['checkpoint']} "
                    f"e os resultados e alterações da tentativa anterior em {task['retry_from']}. "
                    "Preserve o que já foi feito e continue do ponto registrado, sem refazer trabalho."
                )
        elif isinstance(worker.get("taskFile"), str) and worker["taskFile"].strip():
            worker["taskFile"] = str(source.parent / worker["taskFile"])
    alethe.atomic_write_json(target, plan)


@contextmanager
def runner_environment(profile, runner_home, playbooks):
    overrides = {
        "CODEX_HOME": str(profile),
        "GEMINI_API_KEY": None,
        "ALETHE_ORCHESTRATE_HOME": str(runner_home),
        "ALETHE_ORCHESTRATE_PLAYBOOKS": str(playbooks),
    }
    saved = {key: os.environ.get(key) for key in overrides}
    try:
        for key, value in overrides.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        yield
    finally:
        for key, value in saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


def profile_key(profile):
    return hashlib.sha256(os.path.normcase(str(profile)).encode()).hexdigest()


def detach(plan, run_dir, profile):
    # The upstream usage cache is shared by policy directory. Keep samples per profile.
    runner_home = run_dir.parents[2] / "profiles" / profile_key(profile)
    original = alethe.default_policy_path().expanduser().resolve()
    policy = runner_home / original.name
    alethe.atomic_write_json(policy, alethe.load_policy(original))
    playbooks = alethe.effective_playbooks_path(original).resolve()
    with runner_environment(profile, runner_home, playbooks):
        return alethe.detach_run(plan, run_dir, policy, None)


def finished_state(outcomes):
    if all(item.get("failureKind") == "quota_low" for item in outcomes):
        return "quota"
    if any(item.get("status") in ("timeout", "timed_out") for item in outcomes):
        return "timeout"
    if all(item.get("status") == "skipped" for item in outcomes):
        return "skipped"
    if all(item.get("status") == "succeeded" and not item.get("readOnlyViolation")
           and item.get("workerStatus") not in ("BLOCKED", "NEEDS_CONTEXT") for item in outcomes):
        return "succeeded"
    return "failed"


def resolved_workers(run_dir):
    try:
        plan = read_record(run_dir / "plan.json")
    except (OSError, ValueError):
        return None
    if not isinstance(plan, dict) or not isinstance(plan.get("workers"), list):
        return None
    workers = []
    for entry in plan["workers"]:
        if not isinstance(entry, dict):
            continue
        provider = entry.get("provider")
        model = entry.get("model")
        effort = entry.get("effort")
        if provider == "custom" and entry.get("command") == "codex":
            provider = "codex"
            # Only a recognised model name and an enumerated effort are recorded.
            model = None
            args = entry.get("args") if isinstance(entry.get("args"), list) else []
            for flag, value in zip(args, args[1:]):
                if flag in ("-m", "--model"):
                    model = value if isinstance(value, str) and CODEX_MODEL_ARG.fullmatch(value) else None
                elif flag == "-c" and isinstance(value, str) and value.startswith("model_reasoning_effort="):
                    effort = value.split("=", 1)[1].strip('"')
        if (not isinstance(model, str) or not MODEL_LABEL.fullmatch(model)
                or model.lower().startswith(("sk-", "sk_", "ghp_", "github_pat_", "akia", "aiza"))):
            model = None
        worker_id = entry.get("id")
        workers.append({
            "id": worker_id if isinstance(worker_id, str) and alethe.ID_PATTERN.fullmatch(worker_id) else None,
            "provider": provider if provider in alethe.BUILTIN_PROVIDERS else None,
            "model": model,
            "effort": effort if provider in ("codex", "claude", "agy") and effort in EFFORT_LABELS else None,
        })
    return workers or None


class Queue:
    """Access under queue_lock for the entire read, update and dispatch."""

    def __init__(self, directory):
        self.directory = directory
        self.path = directory / "queue.json"
        try:
            self.data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            self.data = {"version": 1, "tasks": {}}
        if (not isinstance(self.data, dict) or self.data.get("version") != 1
                or not isinstance(self.data.get("tasks"), dict)):
            raise ValueError("invalid queue format or version")
        self.tasks = self.data["tasks"]
        self.event_sequence = self.data.get("event_sequence", 0)
        migrated = False
        for task in self.tasks.values():
            if task.get("kind") != "gate":
                continue
            if "argv" in task:
                del task["argv"]
                migrated = True
            for event in task["history"]:
                for field in ("argv", "cwd", "evidence_paths", "diagnostic"):
                    if field in event:
                        del event[field]
                        migrated = True
                if "log" in event:
                    attempt_id = event.get("attempt_id") or ""
                    label = f"runs/{attempt_id}/gate.log" if re.fullmatch(r"[0-9a-f]{32}", attempt_id) else None
                    if event["log"] != label:
                        event["log"] = label
                        migrated = True
        if migrated:
            self.save()
        self.rebuild_events()

    def rebuild_events(self):
        path = self.directory / "events.jsonl"
        events = sorted(
            (event for task in self.tasks.values() for event in task["history"]),
            key=lambda event: (event.get("sequence", 0), event.get("at", "")),
        )
        content = "".join(json.dumps(event) + "\n" for event in events)
        if path.exists():
            if path.read_bytes().replace(b"\r\n", b"\n") == content.encode("utf-8"):
                return
        elif not content:
            return
        alethe.atomic_write_text(path, content)

    def event(self, task, kind, **details):
        self.event_sequence += 1
        self.data["event_sequence"] = self.event_sequence
        event = {"at": alethe.now_iso(), "id": task["id"], "event": kind,
                 "sequence": self.event_sequence, **details}
        task["history"].append(event)
        self.save()
        self.rebuild_events()

    def save(self):
        write_queue_state(self.path, self.data)

    def change(self, task, state, reason=None, **details):
        if not details and (task["state"], task["reason"]) == (state, reason):
            return
        task.update(state=state, reason=reason)
        self.event(task, state, reason=reason, **details)

    def finish_attempt(self, task, result, *, run_state=None, duration=None, reason=None, **details):
        run_dir = Path(task["run_dir"])
        attempt = task.get("attempt") or {}
        gate = task.get("kind") == "gate"
        profile = attempt.get("profile")
        after = quota_snapshot({})
        if run_state is not None:
            duration = alethe.seconds_between(run_state.get("startedAt"), run_state.get("finishedAt"))
        if profile is not None:
            after = quota_after(Path(task["env"]["CODEX_HOME"]), attempt.get("reserved_at"))
        state = result
        backoff = self.data.get("quota_backoff", {})
        if result == "quota":
            task["attempts"] -= 1
            state = "interrupted" if task["retry_from"] else "queued"
            reason = "runner quota"
            previous = backoff.get(profile, {}).get("minutes", 5)
            minutes = min(120, 2 * previous)
            until = dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=minutes)
            self.data.setdefault("quota_backoff", {})[profile] = {
                "minutes": minutes, "until": until.isoformat(),
            }
        elif result == "succeeded":
            backoff.pop(profile, None)
        self.change(task, state, reason, attempt_id=run_dir.name if gate else run_dir.parent.name,
                    profile=profile, quota_before=attempt.get("quota_before", quota_snapshot({})),
                    quota_after=after, workers=None if gate else resolved_workers(run_dir),
                    duration_seconds=duration if duration is not None and duration >= 0 else None,
                    result=result, **details)

    def validate_new_task(self, task_id, depends_on):
        if not TASK_ID.fullmatch(task_id) or task_id in self.tasks:
            raise ValueError("invalid or duplicate task ID")
        if any(item not in self.tasks for item in depends_on):
            raise ValueError("add dependencies before their dependents")

    def add(self, task_id, plan, home, checkpoint, depends_on=(), heavy=False,
            authorized=False, max_attempts=2, cost="small"):
        self.validate_new_task(task_id, depends_on)
        if max_attempts < 1:
            raise ValueError("max_attempts must be positive")
        homes = home if isinstance(home, (list, tuple)) else [home]
        if not homes:
            raise ValueError("at least one CODEX_HOME is required")
        profiles = list(dict.fromkeys(profile_path(value) for value in homes))
        if cost not in COSTS:
            raise ValueError("invalid task cost")
        plan = Path(plan).resolve(strict=True)
        if not plan.is_file():
            raise ValueError("plan must be a file")
        env = {"CODEX_HOME": str(profiles[0])} if len(profiles) == 1 else {}
        task = dict(id=task_id, plan=str(plan), env=env,
                    codex_homes=[str(profile) for profile in profiles], cost=cost,
                    depends_on=list(depends_on), heavy=heavy, authorized=authorized,
                    max_attempts=max_attempts, checkpoint=str(Path(checkpoint).resolve()),
                    state="queued", reason=None, run_dir=None, history=[], attempt=None,
                    attempts=0, retry_from=None, manual_block=False)
        self.tasks[task_id] = task
        self.event(task, "added")

    def add_gate(self, task_id, gate_id, allowlist, depends_on=(), authorized=False):
        self.validate_new_task(task_id, depends_on)
        gate = gate_definition(self.directory, allowlist, gate_id)
        task = self.new_gate(task_id, gate_id, gate_digest(gate), gate["heavy"], authorized,
                             gate["max_attempts"], depends_on)
        self.event(task, "added", gate_id=gate_id, gate_digest=task["gate_digest"])

    def new_gate(self, task_id, gate_id, digest, heavy, authorized, max_attempts, depends_on=()):
        task = dict(id=task_id, kind="gate", gate_id=gate_id, gate_digest=digest,
                    depends_on=list(depends_on), heavy=heavy, authorized=authorized,
                    max_attempts=max_attempts, state="queued", reason=None, history=[], attempts=0,
                    retry_from=None, manual_block=False, run_dir=None, log=None, exit_code=None)
        self.tasks[task_id] = task
        return task

    def clear_gate_lease(self):
        release_heavy_lock(self.data["gate_lease"])
        del self.data["gate_lease"]
        self.save()

    def recover_gate_lease(self):
        lease = self.data.get("gate_lease")
        if lease is None or lease.get("cleanup_unconfirmed"):
            return
        child = lease.get("child")
        if process_is_gone(lease.get("owner")) and (child is None or process_is_gone(child)):
            self.clear_gate_lease()

    def plan_owns_lease(self, task):
        lease = self.data.get("plan_lease")
        return (lease is not None and task["id"] == lease["task"]
                and task["run_dir"] is not None and Path(task["run_dir"]).parent.name == lease["token"])

    def recover_plan_lease(self):
        lease = self.data.get("plan_lease")
        if lease is None:
            return
        task = self.tasks[lease["task"]]
        if task["state"] == "running" and self.plan_owns_lease(task):
            return
        # The queue lock has excluded the reserving tick. A runner cannot have
        # started without a durable dispatch matching the lease's token.
        release_heavy_lock(lease)
        del self.data["plan_lease"]
        self.save()

    def approved_gate(self, task, allowlist, *, migrate=False):
        try:
            gate = gate_definition(self.directory, allowlist, task["gate_id"])
        except GateControlError as error:
            self.change(task, "blocked", str(error))
            return None
        except (OSError, ValueError, RuntimeError):
            self.change(task, "blocked", "operator gate definition unavailable or invalid")
            return None
        digest = gate_digest(gate)
        if digest == task["gate_digest"]:
            return gate
        if migrate and legacy_gate_matches(task, gate, self.directory):
            task["gate_digest"] = digest
            task["max_attempts"] = gate["max_attempts"]
            self.event(task, "gate approval migrated", gate_digest=digest)
            return gate
        self.change(task, "blocked", "operator gate definition or control files changed. Restore or reapprove the gate")
        return None

    def dispatch_gate(self, task, allowlist):
        gate = self.approved_gate(task, allowlist, migrate=True)
        if gate is None:
            return

        if self.data.get("heavy_lock", str(self.directory.resolve() / "heavy.lock")) != gate["heavy_lock"]:
            self.change(task, "blocked", "gate heavy lock differs from the queue's")
            return

        reason = "heavy slot busy" if self.data.get("gate_lease") else gate_headroom(gate, self.directory)
        if reason:
            self.change(task, "queued", reason)
            return
        try:
            commit, dirty = gate_revision(gate["cwd"])
            birth = gate_process_birth(os.getpid())
            if birth is None:
                raise ValueError("missing process identity")
        except (OSError, ValueError, subprocess.SubprocessError):
            self.change(task, "queued", "checkout revision or gate process identity unavailable")
            return

        run_dir = self.directory / "runs" / uuid.uuid4().hex
        log = run_dir / "gate.log"
        owner = {"pid": os.getpid(), "birth": birth}
        lease = {"lock": gate["heavy_lock"], "token": run_dir.name, "owner": owner}
        self.data["gate_lease"] = lease
        self.save()
        try:
            try:
                acquired = acquire_heavy_lock(lease)
            except OSError:
                self.change(task, "queued", "heavy lock unavailable")
                return
            if not acquired:
                self.change(task, "queued", "heavy slot busy")
                return
            # Re-read the approval inputs after Git and lock preparation, before recording the launch.
            if self.approved_gate(task, allowlist) is None:
                return
            task.update(run_dir=str(run_dir), log=str(log), attempts=task["attempts"] + 1,
                        state="running", reason=None, exit_code=None, diagnostic=None,
                        attempt={"owner": owner, "reserved_at": alethe.now_iso()},
                        commit=commit, dirty=dirty, cwd=gate["cwd"],
                        evidence_paths=gate["evidence_paths"])
            self.event(task, "dispatch", attempt=task["attempts"], gate_id=task["gate_id"],
                       gate_digest=task["gate_digest"], attempt_id=run_dir.name,
                       commit=commit, dirty=dirty, log=log.relative_to(self.directory).as_posix())
            started = time.monotonic()

            def record_child(pid):
                birth = gate_process_birth(pid)
                if birth is not None:
                    child = {"pid": pid, "birth": birth}
                    lease["child"] = task["attempt"]["child"] = child
                    self.save()
                elif os.name == "nt":
                    raise ValueError("gate child identity unavailable")

            reason = None
            try:
                run_dir.mkdir(parents=True)
                with log.open("xb") as output:
                    task["exit_code"], timed_out = run_gate(gate, output, record_child)
            except GateCleanupError:
                lease["cleanup_unconfirmed"] = True
                self.save()
                raise
            except KeyboardInterrupt:
                task["max_attempts"] = task["attempts"]
                self.finish_attempt(task, "interrupted", duration=time.monotonic() - started,
                                    reason="gate cancelled", exit_code=None)
                raise
            except (OSError, ValueError, subprocess.SubprocessError):
                state = "failed"
                reason = "gate could not run or record its log"
            else:
                state = "timeout" if timed_out else "failed" if task["exit_code"] else "succeeded"
            duration = time.monotonic() - started
            if state != "succeeded":
                task["diagnostic"] = gate_diagnostic(log, gate["diagnostic_lines"])
                self.enqueue_correction(task, gate, allowlist)
            self.finish_attempt(task, state, duration=duration, reason=reason,
                                exit_code=task["exit_code"],
                                correction_task=task.get("correction_task"))
        finally:
            if not lease.get("cleanup_unconfirmed"):
                self.clear_gate_lease()

    def enqueue_correction(self, task, gate, allowlist):
        remaining = task["max_attempts"] - task["attempts"]
        correction_id = gate["correction_gate"]
        if correction_id is None or remaining <= 0:
            return
        try:
            correction = gate_definition(self.directory, allowlist, correction_id)
        except GateControlError as error:
            task["correction_reason"] = str(error)
            return
        except (OSError, ValueError, RuntimeError):
            task["correction_reason"] = "operator correction definition unavailable or invalid"
            return
        if gate_digest(correction) != gate["correction_digest"]:
            task["correction_reason"] = "operator correction definition or control files changed"
            return
        task_id = "fix-" + Path(task["run_dir"]).name
        if task_id in self.tasks:
            task["correction_reason"] = "correction task ID collision"
            return
        child = self.new_gate(task_id, correction_id, gate["correction_digest"], correction["heavy"],
                              True, min(remaining, correction["max_attempts"]))
        child["correction_for"] = task["id"]
        task["correction_task"] = task_id

    def reconcile_gate(self, task):
        lease = self.data.get("gate_lease") or {}
        if lease.get("cleanup_unconfirmed") and Path(task["run_dir"]).name == lease["token"]:
            self.change(task, "running", "gate Job cleanup requires operator review")
            return
        attempt = task.get("attempt") or {}
        if not process_is_gone(attempt.get("owner")) or (
                attempt.get("child") is not None and not process_is_gone(attempt["child"])):
            self.change(task, "running", "gate process identity live or unavailable")
            return
        self.finish_attempt(task, "interrupted", exit_code=None, reason="gate owner process ended")
        if task["attempts"] < task["max_attempts"]:
            self.change(task, "queued", "gate interrupted before a result")

    def block(self, task_id, enabled):
        task = self.tasks[task_id]
        if (task["state"] not in ("queued", "interrupted", "blocked")
                or task.get("kind") == "gate" and task["attempts"] >= task["max_attempts"]):
            raise ValueError("only pending tasks can be blocked or unblocked")
        if task["manual_block"] == enabled:
            return
        task["manual_block"] = enabled
        state = "interrupted" if task["retry_from"] else "queued"
        self.change(task, "blocked" if enabled else state, "manual" if enabled else None)

    def reconcile(self, task, probe):
        try:
            result, state = self.runner_result(task, probe)
        except (OSError, ValueError, KeyError, TypeError):
            self.change(task, "running", "runner state or process identity unavailable")
            return
        if result is None:
            return
        if result == "interrupted":
            task["retry_from"] = task["run_dir"]
        self.finish_attempt(task, result, run_state=state)

    def runner_result(self, task, probe):
        run_dir = Path(task["run_dir"])
        state = read_record(run_dir / "state.json")
        if state is None:
            # The detached runner cannot start work until its state is published
            # and the launching tick sends the handshake over stdin.
            result = "interrupted"
        else:
            status = state["status"]
            if status == "running" or self.plan_owns_lease(task):
                birth = runner_birth(state, task["attempt"], probe)
                if birth is not None:
                    if task["attempt"].get("runner_birth") is None:
                        task["attempt"]["runner_birth"] = birth
                        self.save()
                    return None, state
                # The runner could have finalized between the first read and the probe.
                state = read_record(run_dir / "state.json")
                status = state["status"]
            outcomes = [read_record(run_dir / "workers" / worker_id / "outcome.json") or worker
                        for worker_id, worker in state["workers"].items()]
            if status == "interrupted":
                result = "interrupted"
            elif status == "stopped":
                result = "skipped"
            elif outcomes and all(item.get("status") in
                                  ("succeeded", "failed", "timed_out", "timeout", "skipped", "stopped")
                                  for item in outcomes):
                result = finished_state(outcomes)
            else:
                result = {"done": "succeeded", "partial": "failed", "failed": "failed",
                          "running": "interrupted"}[status]
        return result, state

    def dispatch(self, task, profile, selection, launch, probe):
        attempt_dir = self.directory / "runs" / uuid.uuid4().hex
        run_dir = attempt_dir / "run"
        plan = attempt_dir / "plan.json"
        try:
            prepare_plan(task, plan)
        except (OSError, ValueError, TypeError, alethe.PlanError):
            self.change(task, "failed", "invalid or unreadable plan")
            return
        if task["heavy"]:
            lease = {"lock": self.data.get("heavy_lock", str(self.directory / "heavy.lock")),
                     "token": attempt_dir.name,
                     "task": task["id"]}
            self.data["plan_lease"] = lease
            self.save()
            try:
                acquired = acquire_heavy_lock(lease)
            except OSError:
                self.recover_plan_lease()
                self.change(task, task["state"], "heavy lock unavailable")
                return
            if not acquired:
                self.recover_plan_lease()
                self.change(task, task["state"], "heavy slot busy")
                return
        task["env"]["CODEX_HOME"] = str(profile)
        before = quota_snapshot({
            name: {"remaining_percent": window["remaining_percent"], "resets_at": window["resets_at"]}
            for name, window in selection["windows"].items() if window["state"] == "active"
        })
        label = "codex-" + profile_key(profile)[:16]
        task.update(run_dir=str(run_dir), attempts=task["attempts"] + 1,
                    attempt={"reserved_at": alethe.now_iso(), "profile": label, "quota_before": before},
                    state="running", reason=None)
        self.event(task, "dispatch", attempt=task["attempts"], attempt_id=attempt_dir.name,
                   profile=label, quota_before=before, cost=task.get("cost", "small"), selection=selection)
        started = time.monotonic()
        try:
            launch(plan, run_dir, profile)
        except (OSError, ValueError, alethe.PlanError) as error:
            if (run_dir / "state.json").exists():
                return  # reconcile the persisted runner state before releasing its slot
            if isinstance(error, alethe.PlanError) and "at or past the" in str(error):
                self.finish_attempt(task, "quota", duration=time.monotonic() - started)
            else:
                self.finish_attempt(task, "failed", duration=time.monotonic() - started,
                                    reason="runner did not start")
            return
        try:
            state = read_record(run_dir / "state.json")
            if state and state["status"] == "running":
                birth = runner_birth(state, task["attempt"], probe)
                if birth is not None:
                    task["attempt"]["runner_birth"] = birth
                    self.save()
        except (OSError, ValueError, KeyError, TypeError):
            return  # retry identity lookup on the next tick

    def remember_heavy_lock(self, allowlist):
        """Pin the gates' heavy lock for plans, from a valid policy and only once.

        Changing it takes an operator editing queue.json while the queue is idle.
        """
        if "heavy_lock" in self.data:
            return
        try:
            data, lock = load_gate_policy(self.directory, allowlist)
            if "heavy_lock" not in data:
                return  # an omitted lock is only the default; do not pin it
            for gate_id in data["gates"]:
                validate_gate(data, gate_id, lock)
            lock = str(lock)
        except (OSError, ValueError, TypeError, RuntimeError):
            return  # gate dispatch reports an invalid allowlist
        self.data["heavy_lock"] = lock
        self.save()

    def tick(self, launch=detach, probe=windows_process_birth, *, gate_allowlist=None, gates_only=False):
        if gate_allowlist:
            self.remember_heavy_lock(gate_allowlist)
        self.recover_gate_lease()
        initial_tasks = list(self.tasks.values())
        running_gates = set()
        quota_blocked = set()
        for task in initial_tasks:
            if task["state"] == "running":
                if task.get("kind") == "gate":
                    running_gates.add(task["id"])
                    self.reconcile_gate(task)
                    continue
                self.reconcile(task, probe)
                if task["reason"] == "runner quota":
                    quota_blocked.add(Path(task["env"]["CODEX_HOME"]))
        self.recover_plan_lease()
        running = [task for task in self.tasks.values() if task["state"] == "running"]
        busy = {Path(task["env"]["CODEX_HOME"]) for task in running if task.get("kind") != "gate"}
        heavy_running = (self.data.get("gate_lease") is not None
                         or any(task["heavy"] or task.get("kind") == "gate" for task in running))
        cpu_slots = max(COSTS["large"].cpu_slots, (os.cpu_count() or 1) // 2)
        cpu_slots -= sum(COSTS[task.get("cost", "small")].cpu_slots for task in running)
        memory_mib = available_memory_mib()
        samples = {}
        now = dt.datetime.now(dt.timezone.utc)
        for task in initial_tasks:
            is_gate = task.get("kind") == "gate"
            if task["id"] in running_gates or (gates_only and not is_gate) or (is_gate and gate_allowlist is None):
                continue
            if task["state"] not in ("queued", "interrupted", "blocked") or task["manual_block"]:
                continue
            if task["attempts"] >= task["max_attempts"]:
                continue
            deps = [self.tasks[item] for item in task["depends_on"]]
            blockers = [dep["id"] for dep in deps if dep["state"] in ("failed", "timeout", "blocked", "skipped")
                        or dep["state"] == "interrupted" and dep["attempts"] >= dep["max_attempts"]]
            if blockers:
                self.change(task, "blocked", "dependencies: " + ", ".join(blockers))
                continue
            pending = "interrupted" if task["retry_from"] else "queued"
            if not all(dep["state"] == "succeeded" for dep in deps) or task["authorized"] is not True:
                self.change(task, pending)
                continue
            if (is_gate or task["heavy"]) and heavy_running:
                self.change(task, pending, "heavy slot busy")
                continue
            if is_gate:
                self.dispatch_gate(task, gate_allowlist)
                continue
            if task["heavy"] and os.path.lexists(self.directory / "heavy.lock"):
                self.change(task, pending, "heavy slot busy")
                continue
            cost = COSTS[task.get("cost", "small")]
            if cost.cpu_slots > cpu_slots:
                self.change(task, pending, "local CPU slots busy")
                continue
            if memory_mib is not None and memory_mib < cost.memory_mib + MEMORY_RESERVE_MIB:
                self.change(task, pending, "local memory headroom")
                continue
            while True:
                choice, reason = select_profile(task, cost, now, busy, quota_blocked, samples,
                                                self.data.get("quota_backoff", {}))
                if choice is None:
                    self.change(task, "failed" if reason == "invalid CODEX_HOME" else pending, reason)
                    break
                profile, selection = choice
                self.dispatch(task, profile, selection, launch, probe)
                self.recover_plan_lease()
                if task["state"] == "running":
                    busy.add(profile)
                    heavy_running = heavy_running or task["heavy"]
                    cpu_slots -= cost.cpu_slots
                    if memory_mib is not None:
                        memory_mib -= cost.memory_mib
                if task["reason"] != "runner quota":
                    break
                quota_blocked.add(profile)


def schedule_identity(directory):
    key = hashlib.sha256(os.path.normcase(str(directory)).encode()).hexdigest()[:24]
    return f"Lia-Alethe-Queue-{key}", f"Lia Alethe Queue v1 {key}"


def schedule_xml(directory, marker, sid, pythonw, gate_allowlist=None):
    task = ET.Element("Task", xmlns=NS, version="1.2")
    registration = ET.SubElement(task, "RegistrationInfo")
    ET.SubElement(registration, "Description").text = marker
    trigger = ET.SubElement(ET.SubElement(task, "Triggers"), "TimeTrigger")
    ET.SubElement(trigger, "StartBoundary").text = dt.datetime.now().astimezone().isoformat(timespec="seconds")
    ET.SubElement(ET.SubElement(trigger, "Repetition"), "Interval").text = "PT5M"
    principal = ET.SubElement(ET.SubElement(task, "Principals"), "Principal", id="CurrentUser")
    ET.SubElement(principal, "UserId").text = sid
    ET.SubElement(principal, "LogonType").text = "InteractiveToken"
    ET.SubElement(principal, "RunLevel").text = "LeastPrivilege"
    settings = ET.SubElement(task, "Settings")
    for key, value in (("MultipleInstancesPolicy", "IgnoreNew"), ("Hidden", "true"),
                       ("DisallowStartIfOnBatteries", "false"), ("StopIfGoingOnBatteries", "false"),
                       ("StartWhenAvailable", "true")):
        ET.SubElement(settings, key).text = value
    action = ET.SubElement(ET.SubElement(task, "Actions", Context="CurrentUser"), "Exec")
    ET.SubElement(action, "Command").text = str(pythonw)
    args = ["-B", str(SCRIPT), "--dir", str(directory),
            "--gate-allowlist", str(gate_allowlist) if gate_allowlist is not None else "", "tick"]
    if gate_allowlist is not None:
        args.append("--gates-only")
    ET.SubElement(action, "Arguments").text = subprocess.list2cmdline(args)
    ET.SubElement(action, "WorkingDirectory").text = str(SCRIPT.parent)
    return task


def system_tool(name, *args):
    if os.name != "nt":
        raise ValueError("Windows Task Scheduler is only available on Windows")
    executable = Path(os.environ["SystemRoot"]) / "System32" / name
    return subprocess.run([str(executable), *args], stdin=subprocess.DEVNULL, capture_output=True,
                          creationflags=subprocess.CREATE_NO_WINDOW, timeout=30)


def parse_schedule_xml(output):
    encoding = "utf-8"
    if isinstance(output, str):
        # The transport has already decoded the text. Its XML declaration may be stale.
        output = output.encode(encoding)
    elif output.startswith((BOM_UTF16_LE, BOM_UTF16_BE, b"<\x00", b"\x00<")):
        # A UTF-16 BOM or the byte order of the opening '<' identifies the encoding.
        encoding = "utf-16"
    elif not output.startswith(BOM_UTF8):
        try:
            return ET.fromstring(output)
        except ET.ParseError as error:
            if error.code != expat.errors.codes[expat.errors.XML_ERROR_INCORRECT_ENCODING]:
                raise
        # Redirected output can be UTF-8 even when the declaration says UTF-16.
    return ET.fromstring(output, parser=ET.XMLParser(encoding=encoding))


def schedule_status(name, marker, expected_action=None):
    result = system_tool("schtasks.exe", "/Query", "/TN", name, "/XML")
    if result.returncode:
        return "absent_or_unavailable"
    root = parse_schedule_xml(result.stdout)
    description = root.findtext(f"{{{NS}}}RegistrationInfo/{{{NS}}}Description")
    if description != marker:
        return "foreign"
    if expected_action is not None:
        actions = root.findall(f"{{{NS}}}Actions")
        fields = ("Command", "Arguments", "WorkingDirectory")
        if (len(actions) != 1 or len(actions[0]) != 1 or actions[0][0].tag != f"{{{NS}}}Exec"
                or any(actions[0][0].findtext(f"{{{NS}}}{field}") != expected_action.findtext(field)
                       for field in fields)):
            return "action_mismatch"
    return "installed"


def schedule(directory, action, apply=False, *, gate_allowlist=None):
    name, marker = schedule_identity(directory)
    if action == "status":
        return schedule_status(name, marker)
    if action == "remove-schedule":
        if schedule_status(name, marker) != "installed":
            raise ValueError("no task with the queue's ownership marker was found")
        result = system_tool("schtasks.exe", "/Delete", "/TN", name, "/F")
        if result.returncode:
            raise ValueError("could not remove the scheduled task")
        return "removed"
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    if gate_allowlist is not None:
        gate_allowlist = gate_allowlist_path(directory, gate_allowlist)
    root = schedule_xml(directory, marker, "CURRENT_USER_SID", pythonw, gate_allowlist)
    expected_action = root.find("Actions/Exec")
    if not apply:
        return ET.tostring(root, encoding="unicode")
    status = schedule_status(name, marker, expected_action)
    if status == "foreign":
        raise ValueError("task name is already in use without the queue's ownership marker")
    if status == "installed":
        return status
    if status == "action_mismatch":
        raise ValueError("installed task action differs from the requested queue mode or configuration")
    if not pythonw.is_file():
        raise ValueError("pythonw.exe was not found next to the current interpreter")
    identity = system_tool("whoami.exe", "/user", "/fo", "csv", "/nh")
    sid = re.search(rb'"(S-1-[0-9-]+)"', identity.stdout)
    if identity.returncode or sid is None:
        raise ValueError("could not determine the current Windows user SID")
    definition = directory / f".schedule-{uuid.uuid4().hex}.xml"
    try:
        root.find("Principals/Principal/UserId").text = sid[1].decode("ascii")
        ET.ElementTree(root).write(definition, encoding="utf-16", xml_declaration=True)
        # No /F and no input, so a same-name task cannot be confirmed for replacement.
        result = system_tool("schtasks.exe", "/Create", "/TN", name, "/XML", str(definition))
        if result.returncode:
            raise ValueError("could not create the scheduled task")
        if schedule_status(name, marker, expected_action) != "installed":
            raise ValueError("could not verify the installed task action")
        return "installed"
    finally:
        definition.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dir", required=True, type=Path)
    parser.add_argument("--gate-allowlist", type=lambda path: Path(path) if path else None,
                        default=os.environ.get(GATE_ALLOWLIST_ENV) or None,
                        help="absolute path to the operator's gate allowlist")
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("add")
    add.add_argument("id")
    add.add_argument("--plan", required=True, type=Path)
    add.add_argument("--codex-home", action="append", required=True,
                     help="dedicated Codex profile, repeat to let tick choose among candidates")
    add.add_argument("--cost", choices=COSTS, default="small",
                     help="estimated cost of the whole plan (default: %(default)s)")
    add.add_argument("--checkpoint", required=True, type=Path)
    add.add_argument("--depends-on", action="append", default=[])
    add.add_argument("--heavy", action="store_true")
    add.add_argument("--authorized", action="store_true")
    add.add_argument("--max-attempts", type=int, default=2)
    add_gate = commands.add_parser("add-gate")
    add_gate.add_argument("id")
    add_gate.add_argument("--gate", required=True, help="ID from the operator's allowlist")
    add_gate.add_argument("--depends-on", action="append", default=[])
    add_gate.add_argument("--authorized", action="store_true")
    for command in ("block", "unblock"):
        commands.add_parser(command).add_argument("id")
    commands.add_parser("tick").add_argument("--gates-only", action="store_true")
    commands.add_parser("status").add_argument("--schedule", action="store_true")
    commands.add_parser("install-schedule").add_argument("--apply", action="store_true")
    commands.add_parser("remove-schedule")
    args = parser.parse_args()
    directory = args.dir.resolve()
    try:
        if args.command == "install-schedule" and not args.apply:
            print(schedule(directory, args.command, gate_allowlist=args.gate_allowlist))
            return 0
        if args.command in ("tick", "install-schedule", "add-gate") and os.environ.get(alethe.WORKER_ENV_FLAG):
            raise ValueError("an Alethe worker cannot start or schedule ticks or add gates")
        with queue_lock(directory):
            if args.command in ("install-schedule", "remove-schedule"):
                print(schedule(directory, args.command, getattr(args, "apply", False),
                               gate_allowlist=args.gate_allowlist))
                return 0
            queue = Queue(directory)
            if args.command == "add":
                queue.add(args.id, args.plan, args.codex_home, args.checkpoint, args.depends_on,
                          args.heavy, args.authorized, args.max_attempts, args.cost)
            elif args.command == "add-gate":
                queue.add_gate(args.id, args.gate, args.gate_allowlist, args.depends_on, args.authorized)
            elif args.command in ("block", "unblock"):
                queue.block(args.id, args.command == "block")
            elif args.command == "tick":
                if os.name != "nt":
                    raise ValueError("tick requires Windows")
                if args.gates_only and not args.gate_allowlist:
                    raise ValueError("operator gate allowlist required")
                if args.gate_allowlist is None and sys.prefix != sys.base_prefix:
                    raise ValueError("plan tick requires the base Python executable on Windows because "
                                     "a venv redirector can report a different runner PID")
                queue.tick(gate_allowlist=args.gate_allowlist,
                           gates_only=args.gates_only or args.gate_allowlist is not None)
            else:
                output = queue.data
                if args.schedule:
                    output = {**output, "schedule": schedule(directory, "status")}
                print(json.dumps(output, indent=2))
    except KeyboardInterrupt:
        return 130
    except (OSError, ValueError, KeyError, RuntimeError, ET.ParseError, subprocess.SubprocessError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
