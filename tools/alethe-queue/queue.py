"""Dispatch authorized Alethe plans and operator-approved local gates."""

import argparse
from codecs import BOM_UTF8, BOM_UTF16_BE, BOM_UTF16_LE
from collections import Counter
from contextlib import ExitStack, contextmanager
import datetime as dt
import errno
import hashlib
import importlib.util
import json
import math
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
UUID_HEX = re.compile(r"[0-9a-f]{32}")
# A command-line value is recorded only when it looks like a Codex model name.
CODEX_MODEL_ARG = re.compile(r"(gpt-|o)[0-9][a-z0-9.-]{0,24}")
MODEL_LABEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
EFFORT_LABELS = ("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra")
WINDOWS = {300: "5h", 10080: "week"}
NS = "http://schemas.microsoft.com/windows/2004/02/mit/task"
GATE_ALLOWLIST_ENV = "ALETHE_QUEUE_GATE_ALLOWLIST"
CODEX_IMAGE = "codex.exe"
GATE_FIELDS_V1 = {"argv", "cwd", "heavy", "timeout_seconds"}
DISK_OPERATIONS = ("copy", "build", "download", "render")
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
HEAVY_MEMORY_ENV = "ALETHE_QUEUE_MIN_AVAILABLE_MIB"
DEFAULT_HEAVY_MEMORY_MIB = 2048
MAX_MEMORY_DEFERRALS = 3
SUPERVISOR_LOCK_TIMEOUT = 15 * 60
# The supervisor starts before BudgetTracker and must also allow final cleanup.
RUNNER_GRACE_SECONDS = 15 * 60
# Two Git snapshots (up to 120 s each) plus setup, even with serial workers.
WORKER_GRACE_SECONDS = 5 * 60


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    runner = importlib.util.module_from_spec(spec)
    # The skill checkout is read-only.
    previous = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        spec.loader.exec_module(runner)
    finally:
        sys.dont_write_bytecode = previous
    return runner


alethe = load_module("alethe_runner", RUNNER)
metrics = load_module("alethe_memory", SCRIPT.with_name("memory_metrics.py"))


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
    if not lock.parent.is_dir() or lock.is_dir():
        raise ValueError("heavy_lock requires an existing parent directory and a file destination")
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


def attempt_job_name(token):
    # The scheduled tick and the operator may be in different Windows sessions.
    if not valid_uuid_hex(token):
        raise ValueError("invalid Job token")
    return "Global\\AletheQueue-" + token


class WindowsJob:
    """Create a fresh Job or use the exact handle inherited from the guard."""

    def __init__(self, name, *, inherited=None):
        import ctypes
        from ctypes import wintypes as win

        self.kernel = alethe.windows_kernel()
        if inherited is not None:
            os.set_handle_inheritable(inherited, False)
            self.handle = inherited
            return

        class BasicLimits(ctypes.Structure):
            _fields_ = [
                ("times", ctypes.c_longlong * 2), ("LimitFlags", win.DWORD),
                ("working_sets", ctypes.c_size_t * 2), ("ActiveProcessLimit", win.DWORD),
                ("Affinity", ctypes.c_size_t), ("PriorityClass", win.DWORD),
                ("SchedulingClass", win.DWORD),
            ]

        class ExtendedLimits(ctypes.Structure):
            _fields_ = [("basic", BasicLimits), ("io", ctypes.c_ulonglong * 6),
                        ("memory", ctypes.c_size_t * 4)]

        limits = ExtendedLimits()
        # Set only KILL_ON_JOB_CLOSE, with neither breakaway flag.
        limits.basic.LimitFlags = alethe.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ctypes.set_last_error(0)
        self.handle = self.kernel.CreateJobObjectW(None, name)
        error = ctypes.get_last_error()
        if not self.handle:
            raise ctypes.WinError(error)
        try:
            if error == 183:  # ERROR_ALREADY_EXISTS
                raise FileExistsError("attempt Job already exists")
            if not self.kernel.SetInformationJobObject(
                    self.handle, alethe.JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
                    ctypes.byref(limits), ctypes.sizeof(limits)):
                raise ctypes.WinError(ctypes.get_last_error())
        except BaseException:
            self.close()
            raise

    def close(self):
        self.kernel.CloseHandle(self.handle)


def job_active_processes(kernel, handle):
    import ctypes
    from ctypes import wintypes as win

    class BasicAccounting(ctypes.Structure):
        _fields_ = [
            ("TotalUserTime", ctypes.c_longlong), ("TotalKernelTime", ctypes.c_longlong),
            ("ThisPeriodTotalUserTime", ctypes.c_longlong), ("ThisPeriodTotalKernelTime", ctypes.c_longlong),
            ("TotalPageFaultCount", win.DWORD), ("TotalProcesses", win.DWORD),
            ("ActiveProcesses", win.DWORD), ("TotalTerminatedProcesses", win.DWORD),
        ]

    query = kernel.QueryInformationJobObject
    query.argtypes = [win.HANDLE, ctypes.c_int, ctypes.c_void_p, win.DWORD, ctypes.c_void_p]
    query.restype = win.BOOL
    JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION = 1
    accounting = BasicAccounting()
    size = win.DWORD()
    if not query(handle, JOB_OBJECT_BASIC_ACCOUNTING_INFORMATION,
                 ctypes.byref(accounting), ctypes.sizeof(accounting), ctypes.byref(size)):
        raise ctypes.WinError(ctypes.get_last_error())
    if size.value != ctypes.sizeof(accounting):
        raise OSError("incomplete Job accounting information")
    return accounting.ActiveProcesses


def reject_active_job(name):
    """A name can be reused. Neither absence nor zero here proves original Job exit."""
    import ctypes
    from ctypes import wintypes as win

    kernel = alethe.windows_kernel()
    open_job = kernel.OpenJobObjectW
    open_job.argtypes, open_job.restype = [win.DWORD, win.BOOL, win.LPCWSTR], win.HANDLE
    ctypes.set_last_error(0)
    handle = open_job(0x0004, False, name)  # JOB_OBJECT_QUERY
    if not handle:
        error = ctypes.get_last_error()
        if error == 2:  # ERROR_FILE_NOT_FOUND only
            return
        raise ctypes.WinError(error)
    try:
        if job_active_processes(kernel, handle) != 0:
            raise ValueError("attempt Job still has active processes")
    finally:
        kernel.CloseHandle(handle)


def drain_windows_gate_job(job):
    import ctypes
    from ctypes import wintypes as win

    terminate = job.kernel.TerminateJobObject
    terminate.argtypes, terminate.restype = [win.HANDLE, win.UINT], win.BOOL
    if not terminate(job.handle, 1):
        raise ctypes.WinError(ctypes.get_last_error())
    deadline = time.monotonic() + 5
    while True:
        if job_active_processes(job.kernel, job.handle) == 0:
            return
        if time.monotonic() >= deadline:
            raise TimeoutError("Job still has active processes")
        time.sleep(0.01)


def run_gate(gate, output, record_child, job_empty=None, job_name=None, *, inherited_job=None, metrics_dir=None):
    args, cwd = gate["argv"], Path(gate["cwd"])
    timeout = gate["timeout_seconds"]
    if os.name == "nt":
        import _winapi
        import ctypes
        from ctypes import wintypes

        # The kernel attaches the suspended child before making it visible to the tick.
        job = WindowsJob(job_name, inherited=inherited_job)
        process = None
        try:
            try:
                process = create_windows_gate_process(job, args, cwd, output)
                record_child(process.pid)
                metrics.record_job(metrics_dir, job, "attached")
                resume = job.kernel.ResumeThread
                resume.argtypes, resume.restype = [wintypes.HANDLE], wintypes.DWORD
                if resume(process.thread) == 0xFFFFFFFF:
                    raise ctypes.WinError(ctypes.get_last_error())
                # Sampling runs while the child is live. Never extend its deadline.
                deadline = time.monotonic() + timeout if timeout is not None else None
                interval = 1000
                sample_seconds = 0
                timed_out = False
                while True:
                    if deadline is not None:
                        # A sample can span the deadline. A zero-time poll would
                        # then accept a child that exited late during the sample.
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            timed_out = True
                            break
                        interval = min(interval, math.ceil(remaining * 1000))
                    if _winapi.WaitForSingleObject(process.handle, interval) == _winapi.WAIT_OBJECT_0:
                        timed_out = deadline is not None and time.monotonic() > deadline
                        break
                    interval = 60000
                    started = time.monotonic()
                    # Skip another sample if its last measured cost won't fit.
                    if deadline is None or started + sample_seconds < deadline:
                        metrics.record_job(metrics_dir, job, "active")
                        sample_seconds = time.monotonic() - started
            finally:
                try:
                    drain_observed_job(job, metrics_dir)
                    if job_empty is not None:
                        job_empty()
                except (OSError, KeyboardInterrupt) as error:
                    raise GateCleanupError("gate Job could not be confirmed empty. Heavy lock retained.") from error
            return _winapi.GetExitCodeProcess(process.handle), timed_out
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
    return metrics.system_memory()["available_mib"]


def memory_intensive(task):
    return task["heavy"] or task.get("cost") == "large"


def drain_observed_job(job, folder):
    try:
        metrics.record_job(folder, job, "before_cleanup", inspect=True)
    finally:
        # Only the original, exclusively created/inherited handle authorizes termination.
        # Never act on a sampled PID, process name, network endpoint or named lookup.
        try:
            drain_windows_gate_job(job)
        except (OSError, KeyboardInterrupt):
            metrics.record_job(folder, job, "cleanup_unconfirmed", inspect=True)
            raise
        metrics.record_job(folder, job, "after_cleanup", inspect=True)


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


def unlink_windows_lock(lock, expected, *, temporary=None, marker_token=None):
    import ctypes
    import msvcrt
    from ctypes import wintypes

    kernel = alethe.windows_kernel()
    open_file = kernel.CreateFileW
    open_file.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                          wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    open_file.restype = wintypes.HANDLE
    # Hold the checked link against replacement, and open reparse points as entries.
    access = 0x10000 | 0x80
    verify_contents = temporary is not None or marker_token is not None
    if verify_contents:
        access |= 0x80000000  # GENERIC_READ, deny concurrent writers during verification
    handle = open_file(str(lock), access, 1 if verify_contents else 3, None, 3, 0x200000, None)
    if handle == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
    except BaseException:
        kernel.CloseHandle(handle)
        raise
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or not info.st_ino or not os.path.samestat(info, expected)
                or info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            return False
        if marker_token is not None and os.read(fd, 33) != marker_token.encode("ascii"):
            return False
        if temporary is not None and not verified_temporary(fd, temporary):
            return False
        set_info = kernel.SetFileInformationByHandle
        set_info.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD]
        set_info.restype = wintypes.BOOL
        delete_file = wintypes.BYTE(1)  # FILE_DISPOSITION_INFO.DeleteFile
        if not set_info(handle, 4, ctypes.byref(delete_file), ctypes.sizeof(delete_file)):
            raise ctypes.WinError(ctypes.get_last_error())
        return True
    finally:
        os.close(fd)


def lock_marker_identity(marker, token):
    try:
        if marker.is_symlink():
            return None
        with marker.open("rb") as handle:
            if handle.read(33) == token.encode("ascii"):
                return os.fstat(handle.fileno())
    except FileNotFoundError:
        pass
    return None


def unlink_owned_lock(lock, expected, *, temporary=None):
    try:
        entry = lock.lstat()
        if expected is None or not os.path.samestat(entry, expected):
            return False
        # POSIX unlink (including dir_fd) resolves the name again after verification.
        if os.name != "nt":
            return False
        if temporary is not None:
            return unlink_windows_lock(lock, expected, temporary=temporary)
        return unlink_windows_lock(lock, expected)
    except FileNotFoundError:
        # A legacy reservation may have been saved before the link was published.
        return temporary is None


def release_heavy_lock(lease, *, require_owned=False):
    lock = Path(lease["lock"])
    marker = lease_marker(lock, lease["token"])
    expected = lock_marker_identity(marker, lease["token"])
    if expected is None and not require_owned:
        return
    if not unlink_owned_lock(lock, expected) and require_owned:
        raise ValueError("gate lock ownership unconfirmed")
    if expected is not None and os.name == "nt":
        try:
            unlink_windows_lock(marker, expected, marker_token=lease["token"])
        except FileNotFoundError:
            pass


def plan_headroom(task, directory):
    paths = task.get("disk_paths", [])
    minimum = task.get("min_disk_mib", GATE_DEFAULTS["min_disk_mib"])
    if (type(minimum) is not int or minimum < 1 or not isinstance(paths, list)
            or (task.get("operation") and not paths)):
        return "local disk requirements invalid"
    try:
        for index, path in enumerate([*paths, str(directory.absolute())]):
            target = absolute_path(path, "disk_path")
            if not target.is_dir():
                return f"local disk destination {index + 1} unavailable"
            if shutil.disk_usage(target).free < minimum * 1024 ** 2:
                return f"local disk destination {index + 1} requires {minimum} MiB free"
    except (OSError, ValueError):
        return f"local disk measurement unavailable for destination {index + 1}"
    return None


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


def lock_windows_queue(handle, timeout):
    import msvcrt

    if timeout is None:
        msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        return

    # The dispatching tick can still be preparing other plans when we start.
    deadline = time.monotonic() + timeout
    while True:
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            return
        except OSError as error:
            if error.errno not in (errno.EACCES, errno.EAGAIN):
                raise
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("supervisor timed out waiting for the queue lock") from error
            time.sleep(min(0.25, remaining))


@contextmanager
def queue_lock(directory, *, timeout=None):
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / ".queue.lock").open("a+b") as handle:
        if os.name == "nt":
            import msvcrt

            # Windows allows locking a byte beyond EOF. Keep the lock file in place.
            handle.seek(0)
            lock_windows_queue(handle, timeout)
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


def windows_boot_time():
    """Read BootTime and CurrentTime as UTC FILETIMEs, without estimating uptime."""
    import ctypes

    info = (ctypes.c_longlong * 6)()  # SYSTEM_TIMEOFDAY_INFORMATION
    size = ctypes.c_ulong()
    query = ctypes.WinDLL("ntdll").NtQuerySystemInformation
    if query(3, info, ctypes.sizeof(info), ctypes.byref(size)) != 0 or size.value != ctypes.sizeof(info):
        raise OSError("Windows kernel boot time unavailable")
    if not 0 < info[0] < info[1]:
        raise ValueError("invalid Windows kernel boot time")
    return info[0]


def windows_system_birth():
    """Read System's fixed CreateTime without opening the protected PID 4."""
    import ctypes
    import struct

    # SYSTEM_PROCESS_INFORMATION through UniqueProcessId, with native alignment.
    # Verify the layout against GetProcessTimes on our own process on every read.
    header = struct.Struct("@I28xq16xHHPlP")
    buffer, size = metrics.process_buffer()

    current = os.getpid()
    births = {}
    offset = 0
    while True:
        if offset + header.size > size:
            raise ValueError("incomplete Windows process snapshot")
        step, created, *_, pid = header.unpack_from(buffer, offset)
        if pid in (4, current):
            if pid in births or created <= 0:
                raise ValueError("ambiguous Windows process creation time")
            births[pid] = created
        if not step:
            break
        if step < header.size or step % ctypes.sizeof(ctypes.c_void_p):
            raise ValueError("invalid Windows process offset")
        offset += step
    if (4 not in births or current not in births or births[4] >= births[current]
            or births[current] != windows_process_birth(current)):
        raise ValueError("Windows System creation time unconfirmed")
    return births[4]


def boot_id():
    """Successful boot counter. BootIdentifier (class 90) can survive a cold boot."""
    import winreg

    path = r"SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management\PrefetchParameters"
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, path, 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as key:
        counter, kind = winreg.QueryValueEx(key, "BootId")
    if kind != winreg.REG_DWORD or not valid_boot_counter(counter):
        raise ValueError("invalid Windows boot counter")
    return counter


def valid_boot_counter(value):
    return type(value) is int and 0 < value <= 0xffffffff


def windows_machine_id():
    """Bind an attempt to one Windows installation without storing its MachineGuid."""
    import winreg

    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography",
                        0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as key:
        identity = uuid.UUID(winreg.QueryValueEx(key, "MachineGuid")[0])
    if not identity.int:
        raise ValueError("missing Windows installation identity")
    return hashlib.sha256(identity.bytes).hexdigest()


def restart_baseline(token=None):
    if os.name != "nt":
        return {}
    baseline = {"windows_machine": windows_machine_id(), "boot_counter": boot_id()}
    if token is not None:
        baseline["job_name"] = attempt_job_name(token)
    return baseline


def valid_uuid_hex(value):
    return isinstance(value, str) and UUID_HEX.fullmatch(value) is not None and value != "0" * 32


def reservation_filetime(value):
    # Accept the journal's timezone-aware ISO timestamp without rounding via float.
    if not isinstance(value, str) or value.endswith("-00:00") or not re.fullmatch(
            r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:[0-5]\d)", value):
        raise ValueError("missing or ambiguous reservation time")
    stamp = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    delta = stamp - dt.datetime(1601, 1, 1, tzinfo=dt.timezone.utc)
    return delta // dt.timedelta(microseconds=1) * 10


def event_filetime(value):
    # Event XML can carry one more digit than datetime's microsecond precision.
    match = re.fullmatch(r"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,7}))?Z",
                         value or "")
    if not match:
        raise ValueError("invalid System clock change time")
    return reservation_filetime(match[1] + "Z") + int((match[2] or "").ljust(7, "0"))


def windows_boot_events():
    # One reverse query. If the marker has rolled off or exceeds the read
    # limit, there is no proof. Never filter by the clock being checked.
    query = ("*[System[(Provider[@Name='Microsoft-Windows-Kernel-Boot'] and EventID=27)"
             " or (Provider[@Name='Microsoft-Windows-Kernel-General'] and EventID=1)"
             " or (Provider[@Name='Microsoft-Windows-Eventlog'] and EventID=104)]]")
    result = system_tool("wevtutil.exe", "qe", "System", "/q:" + query, "/rd:true",
                         "/c:1024", "/f:xml", "/e:Events", "/uni:true")
    if result.returncode or result.stderr:
        raise OSError("Windows System log unavailable")
    try:
        events = ET.fromstring(result.stdout.decode("utf-16"))
    except ET.ParseError as error:
        raise ValueError("invalid Windows System log XML") from error

    if events.tag != "Events" or events.attrib or (events.text or "").strip():
        raise ValueError("unexpected System log envelope")
    return events


def verify_legacy_boot_log():
    """Return the latest boot record only if its clock history is trustworthy."""
    ns = "{http://schemas.microsoft.com/win/2004/08/events/event}"

    def fields(parent, *, named=False):
        values = {}
        if (parent.text or "").strip():
            raise ValueError("unexpected System log text")
        for item in parent:
            key = item.get("Name") if named else item.tag.removeprefix(ns)
            if (not item.tag.startswith(ns) or (named and item.tag != ns + "Data")
                    or not key or key in values or len(item) or (item.tail or "").strip()):
                raise ValueError("unexpected or ambiguous System log field")
            values[key] = item.get("Name") if item.tag == ns + "Provider" else item.text
        return values

    previous = 1 << 64
    boot_record = None
    drift = 0
    for event in windows_boot_events():
        if (event.tag != ns + "Event" or (event.text or "").strip() or (event.tail or "").strip()
                or len(event) != 2 or event[0].tag != ns + "System" or (event[0].tail or "").strip()
                or event[1].tag not in (ns + "EventData", ns + "UserData") or (event[1].tail or "").strip()):
            raise ValueError("unexpected System log event")
        system = fields(event[0])
        record = system.get("EventRecordID") or ""
        if (system.get("Channel") != "System" or not re.fullmatch("[1-9][0-9]{0,19}", record)
                or int(record) >= previous):
            raise ValueError("ambiguous System log order")
        previous = int(record)
        source = system.get("Provider"), system.get("EventID")
        if source == ("Microsoft-Windows-Eventlog", "104"):
            if boot_record is None:
                raise ValueError("log cleared since boot")
            continue
        if event[1].tag != ns + "EventData":
            raise ValueError("missing System log event data")
        data = fields(event[1], named=True)
        if source == ("Microsoft-Windows-Kernel-Boot", "27"):
            if boot_record is None:
                boot_record = previous
            continue
        if source != ("Microsoft-Windows-Kernel-General", "1"):
            raise ValueError("unexpected System log source")
        if boot_record is not None:
            continue
        change = event_filetime(data.get("NewTime")) - event_filetime(data.get("OldTime"))
        drift += abs(change)  # Accumulate so several small steps cannot hide a large one.
        if drift > 60 * 10_000_000:
            raise ValueError("Windows clock changed by more than 60 seconds since boot")
    if boot_record is None:
        raise ValueError("Windows boot marker unavailable in System log")
    return boot_record


def recovery_proof(record, token=None, *, plan=False, job_empty=False):
    machine = record.get("windows_machine")
    if (not isinstance(machine, str) or not re.fullmatch("[0-9a-f]{64}", machine)
            or machine != windows_machine_id()):
        raise ValueError("original Windows installation unconfirmed")

    same_boot = False
    if "boot_counter" in record:
        previous, current = record["boot_counter"], boot_id()
        if not valid_boot_counter(previous) or not valid_boot_counter(current) or current < previous:
            raise ValueError("ambiguous Windows boot counter")
        same_boot = current == previous
    elif not valid_uuid_hex(record.get("boot")):
        raise ValueError("missing boot baseline")

    if "job_name" in record:
        if "boot_counter" not in record or token is None or record["job_name"] != attempt_job_name(token):
            raise ValueError("inconsistent attempt Job name")
        reject_active_job(record["job_name"])
        if same_boot and job_empty is True:
            return "empty"

    if same_boot:
        raise ValueError("original Job cleanup unconfirmed. Windows restart required")
    times = [reservation_filetime(record.get("reserved_at"))]
    if "runner_birth" in record or "runner_pid" in record or (plan and "boot_counter" not in record):
        times.append(record.get("runner_birth"))
    for key in ("owner", "child"):
        if key in record:
            identity = record[key]
            times.append(identity.get("birth") if isinstance(identity, dict) else None)
    boot = windows_boot_time()
    if type(boot) is not int or any(type(t) is not int or not 0 < t < boot for t in times):
        raise ValueError("kernel boot must be later than all attempt timestamps")
    if "boot_counter" not in record:
        # Adjusting the wall clock can move BootTime forward on the same boot.
        system = windows_system_birth()
        if type(system) is not int or system <= max(times):
            raise ValueError("System creation must be later than all attempt timestamps")
        # The attempt itself could have run while the clock was set back.
        verify_legacy_boot_log()
    return "reboot"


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


def latest_windows(profile):
    latest = None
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
                    observed = alethe.timestamp(event.get("timestamp")) or modified
                    if latest is None or (observed, modified) >= latest[:2]:
                        latest = observed, modified, {
                            name: (used, reset) for name, used, reset in quota_windows(limits)
                        }
        except FileNotFoundError:
            continue  # rollout rotated during the scan
    return latest[2] if latest else {}


def quota_snapshot(windows):
    return {name: windows.get(name) for name in WINDOWS.values()}


def reported_tokens(state):
    budget = state.get("budgetUsage")
    total = budget.get("reportedTokens") if isinstance(budget, dict) else None
    if type(total) is int and total > 0:
        return total
    # Without a batch total, count only measured worker usage, once per worker.
    observed = []
    cache_only = False
    for worker in state.get("workers", {}).values():
        metrics = worker.get("metrics")
        usage = metrics.get("usage") if isinstance(metrics, dict) else None
        if not isinstance(usage, dict):
            continue
        # The runner pads missing parts with zeros and can propagate that zero to the batch.
        cached = any(type(usage.get(key)) is int and usage[key] > 0
                     for key in ("cacheReadTokens", "cache_read_input_tokens", "cached_input_tokens"))
        if any(key in usage for key in alethe.TOKEN_PARTS):
            fields = ("inputTokens", "cacheWriteTokens", "outputTokens")
        elif any(key in usage for key in alethe.RAW_TOKEN_PARTS):
            fields = ("input_tokens", "cache_creation_input_tokens", "output_tokens")
        else:
            fields = ("total_tokens", "totalTokens")
        values = [usage[key] for key in fields if key in usage]
        if not values:
            cache_only |= cached
            continue
        if any(type(value) is not int or value < 0 for value in values):
            continue
        try:
            count = alethe.reported_total_tokens(usage)
        except (ValueError, OverflowError):
            continue
        if count == 0 and cached:
            cache_only = True
        elif count is not None:
            observed.append(count)
    if type(total) is int and total == 0 and (observed or not cache_only):
        return 0
    return sum(observed) if observed else None


def quota_after(state):
    """Only project fresh Codex windows captured by this run, never scan the profile."""
    start = alethe.timestamp(state.get("startedAt"))
    end = alethe.timestamp(state.get("finishedAt"))
    samples = {}
    for worker in state.get("workers", {}).values():
        quota = worker.get("quota")
        if (not isinstance(quota, dict) or quota.get("provider") != "codex"
                or worker.get("provider") != "codex" or not isinstance(quota.get("windows"), dict)):
            continue
        observed = alethe.timestamp(quota.get("observedAt"))
        if not start or not end or not observed or not start <= observed <= end:
            continue
        for name in WINDOWS.values():
            window = quota["windows"].get(name)
            if not isinstance(window, dict):
                continue
            used = window.get("usedPercent")
            reset = alethe.timestamp(window.get("resetsAt"))
            if (type(used) in (int, float) and 0 <= used <= 100 and reset and reset > end
                    and (name not in samples or observed > samples[name][0])):
                samples[name] = observed, {"remaining_percent": 100 - used, "resets_at": reset.isoformat()}
    return quota_snapshot({name: value for name, (_, value) in samples.items()})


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


class QueuePlanError(ValueError):
    """Messages safe for the public attempt receipt."""


def plan_error_reason(error):
    # PlanError can interpolate filenames, arbitrary arguments and task content.
    message = str(error)
    worker = re.fullmatch(
        r"worker [A-Za-z0-9._-]+[ .](mode must be read-only or write|must set exactly one of task or taskFile|"
        r"only needs isolate in write mode|uses an unsafe flag without allowUnsafe|"
        r"cannot combine resume with isolate|timeoutSeconds must be between 1 and 86400|"
        r"cannot combine provider auto with model or effort|args must be an array of strings)", message)
    if worker:
        return "invalid worker: " + worker[1]
    if message.startswith(("cannot read task file ", "task file ")):
        return "invalid or unreadable worker task file"
    if message.startswith("invalid JSON in "):
        return "invalid JSON in plan or policy"
    if message.startswith("unsupported provider "):
        return "unsupported worker provider"
    if message.startswith("unknown plan fields:"):
        return "unknown plan fields"
    if re.match(r"worker \S+ has unknown fields:", message):
        return "unknown worker fields"
    if re.fullmatch(r"(worker\.(provider|task|taskFile|cwd) must be a non-empty string|"
                    r"plan.version must be \d+|maxConcurrent must be (an integer|between 1 and \d+)|"
                    r"defaultTimeoutSeconds must be (an integer|between 1 and 86400))", message):
        return message
    if re.match(r"worker \S+ cwd is not a directory:", message):
        return "worker cwd is not a directory"
    if re.fullmatch(r"strategy (research accepts read-only workers only|parallel requires every writer to use isolate: true|"
                    r"rescue requires exactly one worker with resume|[a-z]+ allows at most \d+ workers)|"
                    r"no unconserved built-in provider can run a (read-only )?worker|"
                    r"estimated prompt tokens \d+ exceed budget maxEstimatedPromptTokens \d+", message):
        return message
    return "Alethe PlanError during preflight (check plan, provider and policy)"


def read_plan(source):
    plan = alethe.read_json(source)
    if not isinstance(plan, dict) or not isinstance(plan.get("workers"), list) or not plan["workers"]:
        raise QueuePlanError("invalid Alethe plan")
    seen = set()
    for index, worker in enumerate(plan["workers"]):
        if not isinstance(worker, dict) or not isinstance(worker.get("id"), str):
            raise QueuePlanError("invalid Alethe worker")
        worker_id = worker["id"].strip()
        if (not alethe.ID_PATTERN.fullmatch(worker_id) or worker_id.endswith(".")
                or worker_id.lower() in seen):
            raise QueuePlanError("invalid or duplicate worker ID")
        worker["id"] = worker_id
        seen.add(worker_id.lower())
        if worker.get("mode", "read-only") not in ("read-only", "write"):
            raise QueuePlanError(f"workers[{index}] mode must be read-only or write")
    return plan


def plan_digest(plan):
    return hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest()


def external_writer_reason(worktrees):
    """Advisory check for an explicit absolute worktree argument, never proof of exit."""
    if not worktrees or os.name != "nt":
        return None
    matches = []
    for root in worktrees:
        # Escape LIKE metacharacters before inserting a character class per separator.
        literal = "".join("[" + c + "]" if c in "[%_" else c for c in root)
        literal = literal.replace("\\", "/").replace("/", r"[/\\]").replace("'", "\\'")
        for prefix in ('[ "=]', '[ "]-C'):
            for suffix in ("", r'[ "/\\]%'):
                matches.append(f"CommandLine LIKE '%{prefix}{literal}{suffix}'")
    query = f"SELECT ProcessId FROM Win32_Process WHERE Name='{CODEX_IMAGE}' AND (" + " OR ".join(matches) + ")"
    # Keep the query out of the shell program. WMI returns only PIDs and PowerShell
    # sends a fixed answer, never command lines, to the queue.
    script = (
        "$ErrorActionPreference='Stop';"
        "$query=[IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.Encoding]::UTF8).ReadToEnd();"
        "try{if(Get-CimInstance -Query $query -OperationTimeoutSec 5){'busy'}else{'clear'}}"
        "catch [Microsoft.Management.Infrastructure.CimException]{if([int]$_.Exception.StatusCode -eq 2){exit 13};exit 1}"
    )
    try:
        shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        result = subprocess.run([str(shell), "-NoProfile", "-NonInteractive", "-Command", script],
                                input=query.encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                creationflags=subprocess.CREATE_NO_WINDOW, timeout=8)
    except subprocess.TimeoutExpired:
        return "WMI timed out after 8s; worktree occupancy unconfirmed"
    except (OSError, KeyError):
        result = None
    if result is not None and result.returncode == 13:
        return "WMI access denied; worktree occupancy unconfirmed"
    if result is None or result.returncode or result.stdout.strip() not in (b"busy", b"clear"):
        return "WMI unavailable; worktree occupancy unconfirmed"
    if result.stdout.strip() == b"busy":
        return "possible external Codex on this worktree"
    return None


class WorktreeBusy(Exception):
    pass


def temporary_identity(info):
    return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns]


def verified_temporary(fd, proof):
    info = os.fstat(fd)
    if (not stat.S_ISREG(info.st_mode) or not info.st_ino or info.st_nlink != 1
            or temporary_identity(info) != proof["identity"]
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        return False
    digest = hashlib.sha256()
    while chunk := os.read(fd, 65536):
        digest.update(chunk)
    return digest.hexdigest() == proof["sha256"]


def discard_staged_plan(directory, task):
    """Only the queue's exclusive input copy, never the runner's plan or a directory."""
    try:
        attempt = task["attempt"]
        proof = attempt.get("staged_plan")
        if not proof or attempt.get("cleanup") != "empty":
            return 0
        token = proof["attempt_id"]
        if not UUID_HEX.fullmatch(token):
            return 0
        folder = directory / "runs" / token
        target = folder / "plan.json"
        if Path(task["run_dir"]) != folder / "run" or not target.is_absolute():
            return 0
        # DevFlow retention guard, applied lexically before opening anything.
        filesystem = load_module("devflow_filesystem", SCRIPT.parents[1] / "devflow/filesystem.py")
        for path in (*reversed(target.parents), target):
            if filesystem.is_redirection(path):
                return 0
        for parent in (directory / "runs", folder):
            try:
                (parent / ".git").lstat()
            except FileNotFoundError:
                continue
            return 0
        entry = target.lstat()
        if (stat.S_ISREG(entry.st_mode) and entry.st_nlink == 1
                and temporary_identity(entry) == proof["identity"]
                and unlink_owned_lock(target, entry, temporary=proof)):
            return entry.st_size
    except (OSError, ValueError, TypeError, KeyError, ImportError, AttributeError):
        pass  # Missing proof or unavailable retention guard: keep the file.
    return 0


def prepare_plan(task, target, running=(), *, staging=None):
    source = Path(task["plan"])
    plan = read_plan(source)
    for worker in plan["workers"]:
        cwd = alethe.require_string(worker.get("cwd"), "worker.cwd")
        worker["cwd"] = str((source.parent / Path(cwd).expanduser()).resolve())
        provider = worker.get("provider")
        if isinstance(provider, str) and provider.strip().lower() == "custom":
            if worker.get("command") != "codex":
                raise QueuePlanError("queued plans cannot choose a custom executable")
            args = worker.get("args", [])
            if not isinstance(args, list) or not all(isinstance(arg, str) for arg in args):
                raise QueuePlanError("invalid worker: args must be an array of strings")
            arguments = iter(args)
            for arg in arguments:
                if arg in ("--cd", "-C"):
                    value = next(arguments, "")
                elif arg.startswith("--cd="):
                    value = arg.removeprefix("--cd=")
                elif arg.startswith("-C"):
                    value = arg[2:].removeprefix("=")
                else:
                    continue
                # Only the runner knows the actual cwd of an isolated worker.
                if value not in (".", "{cwd}") and (worker.get("isolate") or Path(value) != Path(worker["cwd"])):
                    raise QueuePlanError("custom worker must use the declared cwd")
        # Freeze the actual brief before hashing. The runner must not reopen a mutable taskFile.
        if worker.get("taskFile") is not None:
            if worker.get("task") is not None:
                raise QueuePlanError("worker must set exactly one of task or taskFile")
            brief = source.parent / alethe.require_string(worker.pop("taskFile"), "worker.taskFile")
            try:
                worker["task"] = brief.read_text(encoding="utf-8").strip()
            except (OSError, UnicodeError) as error:
                raise QueuePlanError("invalid or unreadable worker task file") from error

    digest = plan_digest(plan)
    if task.get("plan_digest", digest) != digest:
        raise QueuePlanError("plan or task file changed since dispatch; review before requeueing")
    completed = set()
    if task["retry_from"]:
        # Public labels are local to a receipt. Only private IDs can identify work across retries.
        prior = [event for event in task["history"] if event.get("result") == "interrupted"]
        by_attempt = task.get("completed_by_attempt", {})
        if (not prior or "plan_digest" not in task
                or any(event.get("attempt_id") not in by_attempt for event in prior)):
            # A legacy single-worker attempt cannot have a partial success.
            previous = read_plan(Path(task["retry_from"]).parent / "plan.json")
            if (len(plan["workers"]) != 1 or len(previous["workers"]) != 1
                    or previous["workers"][0]["id"] != plan["workers"][0]["id"]):
                raise QueuePlanError("legacy retry lacks original plan proof; review completed workers")
        for event in prior:
            completed.update(by_attempt.get(event.get("attempt_id"), []))
    if completed:
        # Infer from the full batch so the last reader keeps its original tier.
        key = "preset" if "preset" in plan else "strategy"
        requested = plan[key] if key in plan else alethe.load_policy(alethe.default_policy_path())["defaultStrategy"]
        if alethe.normalized_strategy(requested, "plan.strategy") == "auto":
            workers = [{"mode": "read-only", "isolate": False, **worker} for worker in plan["workers"]]
            plan[key] = alethe.infer_strategy(workers)[0]
    plan["workers"] = [worker for worker in plan["workers"] if worker["id"] not in completed]
    if not plan["workers"]:
        raise QueuePlanError("no pending workers; review attempt history")
    worktrees = set()
    for worker in plan["workers"]:
        if worker.get("mode") == "write" and not worker.get("isolate"):
            cwd = Path(worker["cwd"])
            root = next((p for p in (cwd, *cwd.parents) if (p / ".git").exists()), cwd)
            key = os.path.normcase(str(root))
            if key in worktrees:
                raise QueuePlanError("multiple non-isolated writers in the same worktree")
            worktrees.add(key)
        if task["retry_from"] and isinstance(worker.get("task"), str) and worker["task"].strip():
            worker["task"] += (
                f"\n\nRetomada após interrupção. Leia o checkpoint em {task['checkpoint']} "
                f"e os resultados e alterações da tentativa anterior em {task['retry_from']}. "
                "Preserve o que já foi feito e continue do ponto registrado, sem refazer trabalho."
            )
    for other in running:
        occupied = (other.get("attempt") or {}).get("worktrees")
        if worktrees and (occupied is None or worktrees.intersection(occupied)):
            raise WorktreeBusy("worktree already reserved by another writer")
    reason = external_writer_reason(worktrees)
    if reason:
        raise WorktreeBusy(reason)
    if staging is None:
        alethe.atomic_write_json(target, plan)
    else:
        target.parent.mkdir(parents=True, exist_ok=False)
        payload = json.dumps(plan, ensure_ascii=False).encode("utf-8")
        with target.open("xb") as stream:
            stream.write(payload)
            stream.flush()
            created = os.fstat(stream.fileno())
        entry = target.lstat()  # Windows finalizes mtime on close.
        if os.path.samestat(created, entry):
            staging.update(attempt_id=target.parent.name, identity=temporary_identity(entry),
                           sha256=hashlib.sha256(payload).hexdigest())
    return sorted(worktrees), digest, plan_digest(plan)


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
        # Keep Alethe's preflight synchronous, including same-tick quota fallback.
        validated = alethe.validate_plan(alethe.read_json(plan), plan.resolve(), alethe.load_policy(policy))
        alethe.refuse_low_quota(validated["workers"], policy)
        run_dir.mkdir()
        flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
        with (run_dir / alethe.RUNNER_STDERR_FILE).open("xb") as errors:
            subprocess.Popen([sys.executable, "-I", "-B", str(SCRIPT), "_guard", str(plan), str(policy)],
                             stdin=subprocess.DEVNULL, stdout=errors, stderr=errors, creationflags=flags)


def start_witness(plan, policy, job, owner):
    """Pass the original Job and a wait-only handle to this exact supervisor."""
    import _winapi

    current = _winapi.GetCurrentProcess()
    supervisor = _winapi.DuplicateHandle(current, int(owner._handle), current, 0x100000, True, 0)
    try:
        startup = subprocess.STARTUPINFO(lpAttributeList={"handle_list": [job.handle, supervisor]})
        command = [sys.executable, "-I", "-B", str(SCRIPT), "_witness",
                   str(plan), str(policy), str(job.handle), str(supervisor)]
        return subprocess.Popen(command, startupinfo=startup, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=sys.stderr, creationflags=subprocess.CREATE_NO_WINDOW)
    finally:
        _winapi.CloseHandle(supervisor)


def certify_empty(job, path):
    # Only after supervisor exit. It can no longer attach a suspended process.
    if job_active_processes(job.kernel, job.handle):
        drain_observed_job(job, path.parent)
    write_queue_state(path, {"attempt_id": path.parent.name, "job_empty": True})


def witness_plan(plan, inherited_job, supervisor):
    import _winapi

    job = WindowsJob(attempt_job_name(plan.parent.name), inherited=inherited_job)
    try:
        if _winapi.WaitForSingleObject(supervisor, _winapi.INFINITE) != _winapi.WAIT_OBJECT_0:
            raise OSError("supervisor exit unconfirmed")
        certify_empty(job, plan.parent / "witness.json")
        return 0
    finally:
        _winapi.CloseHandle(supervisor)
        job.close()


def guard_plan(plan, policy):
    """Keep the original Job across supervisor death, including startup lock timeout."""
    folder = plan.parent
    # Exclusive creation also prevents a second guard from certifying a replacement Job.
    with (folder / "run" / alethe.RUNNER_STDOUT_FILE).open("xb") as output:
        job = WindowsJob(attempt_job_name(folder.name))
        try:
            os.set_handle_inheritable(job.handle, True)
            startup = subprocess.STARTUPINFO(lpAttributeList={"handle_list": [job.handle]})
            # Neither process joins this Job. Only the suspended runner does.
            command = [sys.executable, "-I", "-B", str(SCRIPT), "_supervise",
                       str(plan), str(policy), str(job.handle)]
            with subprocess.Popen(command, startupinfo=startup, stdin=subprocess.DEVNULL, stdout=output,
                                  stderr=sys.stderr, creationflags=subprocess.CREATE_NO_WINDOW) as owner:
                try:
                    witness = start_witness(plan, policy, job, owner)
                except (OSError, ValueError, AttributeError):
                    # Retain the original recovery path even if the additional process cannot start.
                    witness = None
                    print("Job witness unavailable; guard still active", file=sys.stderr)
                code = owner.wait()
            certify_empty(job, folder / "guard.json")
            if witness is not None:
                witness.wait(timeout=10)
            return code
        finally:
            job.close()


def runner_timeout(plan, policy):
    budget = {**alethe.load_policy(policy)["budget"],
              **alethe.validate_budget(plan.get("budget"), "plan.budget")}
    wall = budget.get("maxWallSeconds")
    if wall is None:
        # Without a batch limit even a fully serial run must fit.
        default = plan.get("defaultTimeoutSeconds", alethe.DEFAULT_TIMEOUT_SECONDS)
        wall = sum(worker.get("timeoutSeconds", default) for worker in plan["workers"])
    return wall + RUNNER_GRACE_SECONDS + len(plan["workers"]) * WORKER_GRACE_SECONDS


def run_plan_process(mode, plan, policy, inherited_job=None, supervisor=None):
    """Only the runner identifies itself. The guard never writes its handshake."""
    if os.name != "nt" or os.environ.get(alethe.WORKER_ENV_FLAG):
        raise ValueError("plan process requires Windows outside a worker")
    require_base_python(None)
    if mode == "_guard":
        return guard_plan(plan, policy)
    if mode == "_witness":
        return witness_plan(plan, inherited_job, supervisor)
    run_dir = plan.parent / "run"
    handshake = plan.parent / "runner.json"
    if mode == "_runner":
        pid = os.getpid()
        birth = windows_process_birth(pid)
        if birth is None or read_record(handshake) != {"expected_pid": pid, "expected_birth": birth}:
            raise ValueError("runner does not match the suspended Job process")
        write_queue_state(handshake, {"attempt_id": plan.parent.name, "pid": pid, "birth": birth})
        return alethe.run_batch(plan, run_dir, policy, None, background=True)

    def expect_runner(pid):
        write_queue_state(handshake, {"expected_pid": pid, "expected_birth": windows_process_birth(pid)})
        startup.close()  # The suspended process is now counted in the named Job.

    # Isolate sys.path so the thread pool imports stdlib queue instead of this script.
    prepared = alethe.read_json(plan)
    command = {"argv": [sys.executable, "-I", "-B", str(SCRIPT), "_runner", str(plan), str(policy)],
               "cwd": str(Path.cwd()), "timeout_seconds": runner_timeout(prepared, policy)}
    # Serialize authorization through attachment so a delayed supervisor cannot
    # start a runner after recover has released the reservation.
    with ExitStack() as startup:
        directory = plan.parents[2]
        startup.enter_context(queue_lock(directory, timeout=SUPERVISOR_LOCK_TIMEOUT))
        # Recovery or a new attempt may have replaced our reservation while we waited.
        journal = read_record(directory / "queue.json")
        name = attempt_job_name(plan.parent.name)
        if not journal or not any(task.get("run_dir") == str(run_dir) and task["state"] == "running"
                                  and task["authorized"] is True and task["attempt"].get("cleanup") == "pending"
                                  and task["attempt"].get("job_name") == name
                                  and task["attempt"].get("plan_digest") == plan_digest(prepared)
                                  for task in journal["tasks"].values()):
            raise ValueError("no authorized plan reservation")
        if inherited_job is None:
            raise ValueError("missing inherited plan Job")
        code, _ = run_gate(command, sys.stdout, expect_runner, job_name=name, inherited_job=inherited_job,
                           metrics_dir=plan.parent)
    # run_gate returned only after terminating descendants and observing zero active processes.
    identity = read_record(handshake)
    if identity and identity.get("attempt_id") == plan.parent.name:
        write_queue_state(handshake, {**identity, "job_empty": True, "exit_code": code})
    return code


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


def anonymize_worker_labels(event):
    """Keep the correspondence between workers and exit codes local to one receipt."""
    labels = {}

    def label(key):
        return labels.setdefault(key, f"worker-{len(labels) + 1}")

    changed = False
    for worker in event.get("workers") or ():
        key = worker.get("id")
        if isinstance(key, str):
            worker["id"] = label(key)
            changed |= worker["id"] != key
    codes = event.get("worker_exit_codes")
    if codes:
        safe = {label(key): code for key, code in codes.items() if type(code) is int}
        if codes != safe:
            event["worker_exit_codes"] = safe or None
            changed = True
    if "completed_workers" in event:
        completed = event["completed_workers"]
        event["completed_workers"] = [label(key) for key in completed]
        changed |= completed != event["completed_workers"]
        # A missing private record must never turn public labels into retry evidence.
        changed |= event.get("completed_workers_anonymized") is not True
        event["completed_workers_anonymized"] = True
    return changed


def queue_data(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"version": 1, "tasks": {}}
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("tasks"), dict):
        raise ValueError("invalid queue format or version")
    return data


def wait_causes(event):
    """Use fixed categories. A legacy reason can contain private text."""
    reason = event.get("reason")
    if not reason:
        return {"retry" if event["event"] == "interrupted" else "awaiting_dispatch"}
    labels = {
        "manual": "manual", "authorization pending": "authorization", "dependencies": "dependencies",
        "account busy": "account_busy", "runner quota": "quota", "quota ": "quota",
        "heavy slot busy": "heavy_slot", "heavy lock": "heavy_lock", "local CPU": "cpu",
        "local memory": "memory", "local disk": "disk", "local resource": "resource_check",
        "worktree": "worktree", "possible external": "worktree", "WMI": "worktree_check",
        "gate interrupted": "retry", "checkout revision": "checkout", "operator gate": "gate_approval",
        "gate control": "gate_approval", "required gate": "gate_approval", "gate heavy": "heavy_lock",
    }
    return {next((label for prefix, label in labels.items() if part.startswith(prefix)), "unknown")
            for part in reason.split("; ")}


def idle_periods(events, tasks, now):
    """Sweep queue transitions once. A reservation, including a hold, excludes idle time."""
    running, waiting = set(), {}
    counts = Counter()
    periods = []
    start, causes = None, []
    for event in events:
        at = alethe.timestamp(event.get("at"))
        if at is None:
            continue
        key, kind = event["id"], event["event"]
        if kind == "gate approval migrated":
            continue
        running.discard(key)
        counts.subtract(waiting.pop(key, ()))
        if kind in ("dispatch", "running"):
            running.add(key)
        elif kind in ("added", "queued", "blocked", "interrupted"):
            # Older receipts have no attempt counter. Use the current task only for its last event.
            task = tasks[key]
            last = event is task["history"][-1]
            attempt = event.get("attempt", task.get("attempts", 0) if last else 0)
            limit = event.get("max_attempts", task.get("max_attempts", math.inf))
            exhausted = kind == "interrupted" and event.get("result") != "quota" and attempt >= limit
            if not exhausted:
                waiting[key] = wait_causes(event)
                counts.update(waiting[key])
        current = sorted(label for label, count in counts.items() if count) if not running else []
        if current == causes:
            continue
        if start is not None and at > start:
            periods.append({"start": start.isoformat(), "end": at.isoformat(),
                            "seconds": (at - start).total_seconds(), "causes": causes})
        start, causes = at if current else None, current
    if start is not None and now >= start:
        periods.append({"start": start.isoformat(), "end": None,
                        "seconds": (now - start).total_seconds(), "causes": causes})
    return periods


def queue_events(tasks):
    return sorted((e for task in tasks.values() for e in task["history"]),
                  key=lambda e: (e.get("sequence", 0), e.get("at", "")))


def queue_report(tasks, now):
    events = queue_events(tasks)
    results = Counter()
    durations, tokens = [], []
    freed = 0
    known = ("succeeded", "failed", "interrupted", "timeout", "skipped", "quota")
    for event in events:
        if "result" not in event:
            continue
        result = event["result"]
        size = event.get("freed_bytes")
        if result == "succeeded" and type(size) is int and size > 0:
            freed += size
        results[result if result in known else "unknown"] += 1
        duration = event.get("duration_seconds")
        if type(duration) in (int, float) and 0 <= duration < math.inf:
            durations.append(duration)
        reported = event.get("reported_tokens")
        if type(reported) is int and reported >= 0:
            tokens.append(reported)
    durations.sort()
    periods = idle_periods(events, tasks, now)
    return {
        "tasks": len(tasks), "dispatches": sum(e["event"] == "dispatch" for e in events),
        "receipts": sum(results.values()), "results": results,
        "freed_bytes": freed,
        "duration_samples": len(durations),
        "p95_duration_seconds": durations[math.ceil(.95 * len(durations)) - 1] if durations else None,
        "token_samples": len(tokens), "reported_tokens": sum(tokens) if tokens else None,
        "idle_seconds": sum(period["seconds"] for period in periods), "idle_periods": periods,
    }


class Queue:
    """Access under queue_lock for the entire read, update and dispatch."""

    def __init__(self, directory):
        self.directory = directory
        self.path = directory / "queue.json"
        self.data = queue_data(self.path)
        self.tasks = self.data["tasks"]
        self.event_sequence = self.data.get("event_sequence", 0)
        migrated = False
        for task in self.tasks.values():
            if task.get("kind") != "gate":
                attempt = task.get("attempt") or {}
                if "completed_workers" in attempt:
                    del attempt["completed_workers"]
                    migrated = True
                for event in task["history"]:
                    if "result" in event:
                        if "completed_workers" in event and not event.get("completed_workers_anonymized"):
                            by_attempt = task.setdefault("completed_by_attempt", {})
                            by_attempt[event["attempt_id"]] = event["completed_workers"]
                            migrated = True
                        migrated |= anonymize_worker_labels(event)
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
        events = queue_events(self.tasks)
        content = "".join(json.dumps(event) + "\n" for event in events)
        if path.exists():
            if path.read_bytes().replace(b"\r\n", b"\n") == content.encode("utf-8"):
                return
        elif not content:
            return
        alethe.atomic_write_text(path, content)

    def memory_token(self, task):
        # Validate the journal entry lexically, without opening an untrusted path.
        if not isinstance(task.get("run_dir"), str):
            return None
        token = self.attempt_token(task)
        if not valid_uuid_hex(token):
            return None
        folder = self.directory / "runs" / token
        expected = folder if task.get("kind") == "gate" else folder / "run"
        return token if Path(task["run_dir"]) == expected else None

    def attempt_tree(self, task, snapshot=metrics.processes):
        attempt = task.get("attempt") or {}
        if attempt.get("cleanup") in ("empty", "reboot", "not_started"):
            return metrics.totals([])
        token = self.memory_token(task)
        if os.name != "nt" or token is None:
            return None
        name = attempt_job_name(token)
        if name != attempt.get("job_name"):
            return None
        return metrics.optional(metrics.named_tree, name, snapshot)

    def record_tick(self):
        rows = None

        def snapshot():
            nonlocal rows
            if rows is None:
                rows = metrics.processes()
            return rows

        attempts = {token: self.attempt_tree(task, snapshot) for task in self.tasks.values()
                    if task["state"] == "running" and (token := self.memory_token(task)) is not None}
        metrics.record(self.directory, "tick", attempts=attempts)

    def append_event(self, task, kind, **details):
        self.event_sequence += 1
        self.data["event_sequence"] = self.event_sequence
        memory = metrics.system_memory()
        if task.get("run_dir") and (kind == "running" or "result" in details):
            memory["tree"] = self.attempt_tree(task)
        elif kind == "dispatch":
            memory["tree"] = metrics.totals([])  # Durable reservation precedes launch.
        event = {"at": alethe.now_iso(), "id": task["id"], "event": kind,
                 "sequence": self.event_sequence, "memory": memory, **details}
        task["history"].append(event)
        return event

    def event(self, task, kind, **details):
        self.append_event(task, kind, **details)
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
        number = task["attempts"]
        run = run_state or {}
        worker_codes = {key: worker["exitCode"] for key, worker in run.get("workers", {}).items()
                        if type(worker.get("exitCode")) is int}
        details.setdefault("exit_code", attempt.get("exit_code"))
        if run_state is not None:
            duration = alethe.seconds_between(run_state.get("startedAt"), run_state.get("finishedAt"))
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
            details["freed_bytes"] = 0
        elif result == "interrupted" and not gate and "plan_digest" in attempt:
            completed = attempt.pop("completed_workers", [])
            task.setdefault("completed_by_attempt", {})[run_dir.parent.name] = completed
            details["completed_workers"] = completed
        task.update(state=state, reason=reason)
        receipt = self.append_event(
            task, state, reason=reason, attempt_id=run_dir.name if gate else run_dir.parent.name,
            attempt=number, max_attempts=task["max_attempts"],
            dispatch_number=sum(e.get("event") == "dispatch" for e in task["history"]) or None,
            profile=profile, quota_before=quota_snapshot({}), quota_after=quota_after(run),
            reported_tokens=reported_tokens(run),
            worker_exit_codes=worker_codes or None, workers=None if gate else resolved_workers(run_dir),
            duration_seconds=duration if duration is not None and duration >= 0 else None,
            result=result, **details)
        anonymize_worker_labels(receipt)
        # Persist success first. A crash must never leave an active attempt without its input.
        self.save()
        if result == "succeeded" and not gate:
            freed = discard_staged_plan(self.directory, task)
            if freed:
                receipt["freed_bytes"] = freed
                self.save()
        self.rebuild_events()

    def validate_new_task(self, task_id, depends_on):
        if not TASK_ID.fullmatch(task_id) or task_id in self.tasks:
            raise ValueError("invalid or duplicate task ID")
        if any(item not in self.tasks for item in depends_on):
            raise ValueError("add dependencies before their dependents")

    def add(self, task_id, plan, home, checkpoint, depends_on=(), heavy=False,
            authorized=False, max_attempts=2, cost="small", *, operation=None,
            disk_paths=(), min_disk_mib=None):
        self.validate_new_task(task_id, depends_on)
        if operation is not None and (operation not in DISK_OPERATIONS or not disk_paths):
            raise ValueError("disk operation requires a destination directory (--disk-path)")
        if min_disk_mib is not None and (type(min_disk_mib) is not int or min_disk_mib < 1):
            raise ValueError("min_disk_mib must be a positive integer")
        if min_disk_mib is not None and not (heavy or disk_paths):
            raise ValueError("min_disk_mib requires --disk-path or --heavy")
        destinations = []
        for index, path in enumerate(disk_paths, 1):
            target = absolute_path(str(path), "disk_path")
            if not target.is_dir():
                raise ValueError(f"--disk-path {index} must be an existing directory")
            destinations.append(str(target))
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
        read_plan(plan)
        env = {"CODEX_HOME": str(profiles[0])} if len(profiles) == 1 else {}
        task = dict(id=task_id, plan=str(plan), env=env,
                    codex_homes=[str(profile) for profile in profiles], cost=cost,
                    depends_on=list(depends_on), heavy=heavy or operation is not None, authorized=authorized,
                    operation=operation, disk_paths=destinations,
                    min_disk_mib=min_disk_mib or GATE_DEFAULTS["min_disk_mib"],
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

    def clear_gate_lease(self, *, require_owned=False):
        release_heavy_lock(self.data["gate_lease"], require_owned=require_owned)
        del self.data["gate_lease"]
        self.save()

    def orphan_gate_lease(self, lease):
        # Before cleanup tracking, the reservation was saved before the dispatch.
        # It has no task ID. Never infer one from the order of queued gates.
        if (not lease or "cleanup" in lease or "child" in lease or lease.get("cleanup_unconfirmed")
                or not valid_uuid_hex(lease.get("token"))
                or lease.get("lock") != self.data.get("heavy_lock", str(self.directory.resolve() / "heavy.lock"))):
            return False
        return not any(task.get("kind") == "gate" and task.get("run_dir")
                       and self.attempt_token(task) == lease["token"] for task in self.tasks.values())

    def recover_gate_lease(self):
        lease = self.data.get("gate_lease")
        if os.name == "nt" and self.orphan_gate_lease(lease) and "windows_machine" not in lease:
            lease.update(restart_baseline())
            lease.setdefault("reserved_at", alethe.now_iso())
            lease["reason"] = f"After Windows restart: recover --gate-lease --attempt {lease['token']}"
            self.save()
        if lease is None or lease.get("cleanup_unconfirmed") or lease.get("cleanup") not in ("not_started", "empty"):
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

    def dispatch_gate(self, task, allowlist, *, exclusive=False):
        gate = self.approved_gate(task, allowlist, migrate=True)
        if gate is None:
            return

        if self.data.get("heavy_lock", str(self.directory.resolve() / "heavy.lock")) != gate["heavy_lock"]:
            self.change(task, "blocked", "gate heavy lock differs from the queue's")
            return

        reason = "heavy slot busy" if self.data.get("gate_lease") else gate_headroom(gate, self.directory)
        if reason:
            if exclusive and reason == "local memory headroom":
                self.change(task, "blocked", f"local memory: gate requires {gate['min_memory_mib']} MiB")
            else:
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
        lease = {"lock": gate["heavy_lock"], "token": run_dir.name, "owner": owner, "cleanup": "not_started"}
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
            task.pop("memory_deferrals", None)
            task.update(run_dir=str(run_dir), log=str(log), attempts=task["attempts"] + 1,
                        state="running", reason=None, exit_code=None, diagnostic=None,
                        attempt={"owner": owner, "reserved_at": alethe.now_iso(), **restart_baseline(run_dir.name),
                                 "cleanup": "not_started"},
                        commit=commit, dirty=dirty, cwd=gate["cwd"],
                        evidence_paths=gate["evidence_paths"])
            if exclusive:
                task["attempt"]["memory_exclusive"] = True
            self.event(task, "dispatch", attempt=task["attempts"], gate_id=task["gate_id"],
                       gate_digest=task["gate_digest"], attempt_id=run_dir.name,
                       commit=commit, dirty=dirty, log=log.relative_to(self.directory).as_posix())
            started = time.monotonic()

            def record_child(pid):
                birth = gate_process_birth(pid)
                if birth is not None:
                    child = {"pid": pid, "birth": birth}
                    lease["child"] = task["attempt"]["child"] = child
                    if os.name == "nt":
                        lease["cleanup"] = task["attempt"]["cleanup"] = "pending"
                    self.save()
                elif os.name == "nt":
                    raise ValueError("gate child identity unavailable")

            def job_empty():
                lease["cleanup"] = task["attempt"]["cleanup"] = "empty"
                self.save()

            reason = None
            try:
                run_dir.mkdir(parents=True)
                with log.open("xb") as output:
                    task["exit_code"], timed_out = run_gate(
                        gate, output, record_child, job_empty, task["attempt"].get("job_name"), metrics_dir=run_dir)
            except GateCleanupError:
                lease["cleanup_unconfirmed"] = True
                self.hold(task, "gate Job cleanup unconfirmed")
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
            if not lease.get("cleanup_unconfirmed") and lease["cleanup"] != "pending":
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
        # Publish the addition and the parent's failure in the same journal update.
        self.append_event(child, "added", gate_id=correction_id, gate_digest=child["gate_digest"])

    def reconcile_gate(self, task):
        lease = self.data.get("gate_lease") or {}
        attempt = task.get("attempt") or {}
        if (attempt.get("cleanup") not in ("not_started", "empty")
                or lease.get("token") == Path(task["run_dir"]).name and (
                    lease.get("cleanup_unconfirmed") or lease.get("cleanup") not in ("not_started", "empty"))):
            self.hold(task, "gate Job cleanup unconfirmed")
            return
        if not process_is_gone(attempt.get("owner")) or (
                attempt.get("child") is not None and not process_is_gone(attempt["child"])):
            self.hold(task, "gate process identity live or unavailable")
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

    def hold(self, task, reason):
        # Retain the running reservation: ordinary "blocked" tasks are eligible every tick.
        attempt = task.get("attempt") or {}
        task["attempt"] = attempt
        if os.name == "nt" and not {"windows_machine", "boot_counter", "job_name"}.intersection(attempt):
            # A pre-upgrade boot alone has no verifiable origin. Start a fresh baseline.
            attempt.update(restart_baseline())
            self.save()
        token = self.attempt_token(task)
        when = "" if attempt.get("job_name") else "After Windows restart: "
        self.change(task, "running", f"{reason}. {when}recover {task['id']} --attempt {token}")

    @staticmethod
    def attempt_token(task):
        path = Path(task["run_dir"])
        return path.name if task.get("kind") == "gate" else path.parent.name

    def recover(self, task_id, token):
        if os.name != "nt":
            raise ValueError("recover requires Windows")
        if not valid_uuid_hex(token):
            raise ValueError("invalid attempt token")
        if task_id is None:
            lease = self.data.get("gate_lease")
            if not self.orphan_gate_lease(lease) or lease["token"] != token:
                raise ValueError("no matching orphan gate lease")
            recovery_proof(lease)
            self.clear_gate_lease(require_owned=True)
            return
        task = self.tasks[task_id]
        attempt = task.get("attempt") or {}
        if task["state"] != "running" or not task.get("reason") or token != self.attempt_token(task):
            raise ValueError("no matching running attempt")
        result, state = "interrupted", None
        if task.get("kind") == "gate":
            lease = self.data.get("gate_lease")
            drained = (attempt.get("cleanup") == "empty" and lease is not None
                       and lease["token"] == token and lease.get("cleanup") == "empty"
                       and not lease.get("cleanup_unconfirmed"))
            proof = recovery_proof(attempt, token, job_empty=drained)
            if lease and lease["token"] == token:
                self.clear_gate_lease()
        else:
            # Read the guard's proof first so we cannot miss a late runner handshake.
            folder = Path(task["run_dir"]).parent
            guarded = any(isinstance(record, dict) and record.get("attempt_id") == token
                          and record.get("job_empty") is True
                          for record in (read_record(folder / name) for name in ("guard.json", "witness.json")))
            identity = self.pin_runner(task, recovering=True)
            proof = recovery_proof(attempt, token, plan=True,
                                   job_empty=guarded or (identity is not None and identity.get("job_empty") is True))
            # Termination alone says nothing about the result.
            state = self.runner_state(task)
            try:
                result = self.plan_result(task, state)
            except (KeyError, TypeError, AttributeError) as error:
                raise ValueError("inconsistent runner result") from error
            if result == "interrupted":
                task["retry_from"] = task["run_dir"]
        attempt["cleanup"] = proof
        reason = "operator verified Windows restart" if proof == "reboot" else "operator verified Job empty"
        self.finish_attempt(task, result, run_state=state, reason=reason)
        if self.plan_owns_lease(task):
            self.recover_plan_lease()

    def pin_runner(self, task, *, recovering=False):
        folder = Path(task["run_dir"]).parent
        record = read_record(folder / "runner.json")
        if recovering and record is None:
            return None  # Legacy plans predate the runner handshake.
        pending = recovering and isinstance(record, dict) and set(record) == {"expected_pid", "expected_birth"}
        if pending:
            if (Path(task["run_dir"]) / "state.json").exists():
                raise ValueError("runner state without confirmed handshake")
            pid, birth = record["expected_pid"], record["expected_birth"]
        elif isinstance(record, dict) and record.get("attempt_id") == folder.name:
            pid, birth = record.get("pid"), record.get("birth")
        else:
            raise ValueError("runner handshake unavailable")
        attempt = task["attempt"]
        if (type(pid) is not int or not 0 < pid <= 0xffffffff or type(birth) is not int or birth <= 0
                or attempt.get("runner_pid", pid) != pid or attempt.get("runner_birth", birth) != birth):
            raise ValueError("runner handshake identity mismatch")
        if "runner_pid" not in attempt or "runner_birth" not in attempt:
            attempt.update(runner_pid=pid, runner_birth=birth)
            if not recovering:
                self.save()
        if record.get("job_empty") is True and type(record.get("exit_code")) is int:
            attempt["exit_code"] = record["exit_code"]
        return record

    def reconcile(self, task, probe):
        try:
            result, state = self.runner_result(task, probe)
        except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
            self.hold(task, "runner handshake, state or process identity unavailable or inconsistent")
            return
        if result is None:
            return
        task["attempt"]["cleanup"] = "empty"
        if result == "interrupted":
            task["retry_from"] = task["run_dir"]
        self.finish_attempt(task, result, run_state=state)

    def runner_state(self, task):
        state = read_record(Path(task["run_dir"]) / "state.json")
        if state is not None:
            pid = task["attempt"].get("runner_pid")
            if not isinstance(state, dict) or (pid is not None and state.get("runnerPid") != pid):
                raise ValueError("runner PID changed")
        return state

    def runner_result(self, task, probe):
        identity = self.pin_runner(task)
        state = self.runner_state(task)
        if probe(identity["pid"]) == identity["birth"]:
            self.change(task, "running")
            return None, state
        if identity.get("job_empty") is not True:
            self.hold(task, "runner Job cleanup unconfirmed")
            return None, state
        return self.plan_result(task, state), state

    @staticmethod
    def plan_result(task, state):
        run_dir = Path(task["run_dir"])
        expected = task["attempt"].get("plan_digest")
        if expected is not None:
            plan = read_plan(run_dir.parent / "plan.json")
            if plan_digest(plan) != expected:
                raise ValueError("attempt plan changed")
            ids = {w["id"] for w in plan["workers"]}
            if state is not None and (not isinstance(state["workers"], dict) or set(state["workers"]) != ids):
                raise ValueError("runner worker set changed")
        if state is None:
            if (run_dir / "state.json").exists() or (run_dir / "workers").exists():
                raise ValueError("worker artifacts without runner state")
            return "interrupted"
        status = state["status"]
        if not state["workers"] or status not in ("running", "interrupted", "done", "stopped", "partial", "failed"):
            raise ValueError("inconsistent runner state")
        terminal = ("succeeded", "failed", "timed_out", "timeout", "skipped", "stopped")
        outcomes, successes = [], []
        for worker_id, worker in state["workers"].items():
            if not alethe.ID_PATTERN.fullmatch(worker_id) or worker.get("id", worker_id) != worker_id:
                raise ValueError("invalid worker ID in state")
            path = run_dir / "workers" / worker_id / "outcome.json"
            item = read_record(path)
            if item is not None:
                if item.get("id") != worker_id or item.get("status") not in terminal:
                    raise ValueError("outcome does not match worker")
                # The runner writes outcome.json before updating the worker in state.json.
                if worker.get("status") not in ("queued", "running", "interrupted", item["status"]):
                    raise ValueError("conflicting worker status")
                for field in ("workerStatus", "failureKind", "timedOut", "exitCode", "readOnlyViolation"):
                    if worker.get(field) is not None and worker[field] != item.get(field):
                        raise ValueError("conflicting worker outcome")
                if item["status"] == "succeeded":
                    if item.get("failureKind") or item.get("timedOut") or item.get("exitCode") not in (None, 0):
                        raise ValueError("conflicting worker success")
                    successes.append(item)
                # Use the validated outcome even if the runner died before updating state.json.
                state["workers"][worker_id] = {**worker, **item}
            elif path.exists() or status == "done" or worker.get("status") == "succeeded":
                raise ValueError("missing or invalid final outcome")
            outcomes.append(item or worker)
        if successes and finished_state(successes) != "succeeded":
            return "failed"
        if status == "stopped":
            return "skipped"
        # A late interruption cannot reopen a finished batch or replay a terminal failure.
        if (all(item.get("status") in terminal for item in outcomes)
                or any(item.get("status") in ("failed", "timed_out", "timeout") for item in outcomes)):
            return finished_state(outcomes)
        result = {"done": "succeeded", "partial": "failed", "failed": "failed",
                  "running": "interrupted", "interrupted": "interrupted"}[status]
        if result == "interrupted" and successes:
            if expected is None:
                raise ValueError("legacy partial result lacks plan identity")
            # Saved together with the interruption receipt, never before Job proof.
            task["attempt"]["completed_workers"] = [item["id"] for item in successes]
        return result

    def dispatch(self, task, profile, selection, launch, *, exclusive=False):
        attempt_dir = self.directory / "runs" / uuid.uuid4().hex
        run_dir = attempt_dir / "run"
        plan = attempt_dir / "plan.json"
        try:
            running = (other for other in self.tasks.values() if other["state"] == "running"
                       and other.get("kind") != "gate")
            staging = {}
            worktrees, digest, attempt_digest = prepare_plan(task, plan, running, staging=staging)
        except WorktreeBusy as error:
            self.change(task, "interrupted" if task["retry_from"] else "queued", str(error))
            return
        except QueuePlanError as error:
            self.change(task, "failed", str(error))
            return
        except alethe.PlanError as error:
            self.change(task, "failed", plan_error_reason(error))
            return
        except (OSError, ValueError, TypeError):
            self.change(task, "failed", "invalid or unreadable plan")
            return
        if memory_intensive(task):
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
        task.pop("memory_deferrals", None)
        task.update(run_dir=str(run_dir), attempts=task["attempts"] + 1, plan_digest=digest,
                    attempt={"plan_digest": attempt_digest, "staged_plan": staging, "reserved_at": alethe.now_iso(),
                             "profile": label,
                             **restart_baseline(attempt_dir.name), "cleanup": "pending", "worktrees": worktrees},
                    state="running", reason=None)
        if exclusive:
            task["attempt"]["memory_exclusive"] = True
        self.event(task, "dispatch", attempt=task["attempts"], attempt_id=attempt_dir.name,
                   profile=label, quota_before=before, cost=task.get("cost", "small"), selection=selection)
        started = time.monotonic()
        try:
            launch(plan, run_dir, profile)
        except (subprocess.TimeoutExpired, TimeoutError):
            self.hold(task, "runner launch timed out; start unconfirmed")
            return
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            if not isinstance(error, alethe.PlanError) or run_dir.exists():
                self.hold(task, "runner launch unconfirmed")
                return
            task["attempt"]["cleanup"] = "not_started"
            if re.search(r"at or past the (?:quota|\d+(?:\.\d+)?%) stop line", str(error)):
                self.finish_attempt(task, "quota", duration=time.monotonic() - started)
            else:
                self.finish_attempt(task, "failed", duration=time.monotonic() - started,
                                    reason=plan_error_reason(error))
            return
        try:
            self.pin_runner(task)
        except (OSError, ValueError, KeyError, TypeError):
            return  # The detached supervisor may still be starting.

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

    def defer_for_memory(self, task, pending, available, estimate, minimum):
        count = task.get("memory_deferrals", 0)
        if count >= MAX_MEMORY_DEFERRALS:
            return False
        task["memory_deferrals"] = count + 1
        if not count:
            self.change(task, pending, "local memory headroom", warning="low_memory",
                        available_mib=available, estimated_available_mib=estimate, minimum_mib=minimum)
            if sys.stderr:
                print(f"warning: {task['id']} deferred, estimated available memory "
                      f"{estimate} MiB < {minimum} MiB", file=sys.stderr)
        else:
            self.save()  # Each scheduled tick reloads the journal. Emit the warning only once.
        return True

    def tick(self, launch=detach, probe=windows_process_birth, *, gate_allowlist=None, gates_only=False):
        self.record_tick()
        try:
            minimum = int(os.environ.get(HEAVY_MEMORY_ENV, DEFAULT_HEAVY_MEMORY_MIB))
            if minimum < 0:
                raise ValueError
        except ValueError:
            minimum = DEFAULT_HEAVY_MEMORY_MIB
            if sys.stderr:
                print(f"warning: invalid {HEAVY_MEMORY_ENV}, using {minimum} MiB", file=sys.stderr)
        if gate_allowlist:
            self.remember_heavy_lock(gate_allowlist)
        self.recover_gate_lease()
        initial_tasks = list(self.tasks.values())
        running_gates = set()
        quota_blocked = set()
        for task in initial_tasks:
            if (task["state"] in ("queued", "interrupted", "blocked") and task.get("run_dir")
                    and (task.get("attempt") or {}).get("cleanup") not in ("not_started", "empty", "reboot")):
                self.hold(task, "previous attempt has no proof of cleanup")
                continue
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
        if any((task.get("attempt") or {}).get("memory_exclusive") for task in running):
            return
        busy = {Path(task["env"]["CODEX_HOME"]) for task in running if task.get("kind") != "gate"}
        heavy_running = (self.data.get("gate_lease") is not None
                         or any(memory_intensive(task) or task.get("kind") == "gate" for task in running))
        cpu_slots = max(COSTS["large"].cpu_slots, (os.cpu_count() or 1) // 2)
        cpu_slots -= sum(COSTS[task.get("cost", "small")].cpu_slots for task in running)
        memory_mib = available_memory_mib()
        samples = {}
        now = dt.datetime.now(dt.timezone.utc)
        # Give a waiting task the first free slot, even with a stream of small plans.
        initial_tasks.sort(key=lambda task: task.get("memory_deferrals", 0) < MAX_MEMORY_DEFERRALS)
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
                self.change(task, pending, "authorization pending" if not task["authorized"] else "dependencies pending")
                continue
            if (is_gate or memory_intensive(task)) and heavy_running:
                self.change(task, pending, "heavy slot busy")
                continue
            exclusive = False
            estimate = memory_mib
            if minimum and memory_intensive(task):
                available = available_memory_mib()
                estimate = min((v for v in (available, memory_mib) if v is not None), default=None)
                if estimate is not None and estimate < minimum:
                    if self.defer_for_memory(task, pending, available, estimate, minimum):
                        continue
                    if running or busy:
                        self.change(task, pending, "local memory: waiting for exclusive slot")
                        return
                    exclusive = True
            if not exclusive and task.pop("memory_deferrals", None) is not None:
                self.save()
            if is_gate:
                attempts = task["attempts"]
                self.dispatch_gate(task, gate_allowlist, exclusive=exclusive)
                if exclusive and task["attempts"] != attempts:
                    return
                continue
            if memory_intensive(task) and os.path.lexists(self.directory / "heavy.lock"):
                self.change(task, pending, "heavy slot busy")
                continue
            if task["heavy"] or task.get("operation") or task.get("disk_paths"):
                reason = plan_headroom(task, self.directory)
                if reason:
                    self.change(task, pending, reason)
                    continue
            cost = COSTS[task.get("cost", "small")]
            if cost.cpu_slots > cpu_slots:
                self.change(task, pending, "local CPU slots busy")
                continue
            required = cost.memory_mib + MEMORY_RESERVE_MIB
            if estimate is not None and estimate < required:
                if exclusive:
                    self.change(task, "blocked", f"local memory: plan requires {required} MiB including reserve")
                else:
                    self.change(task, pending, "local memory headroom")
                continue
            while True:
                choice, reason = select_profile(task, cost, now, busy, quota_blocked, samples,
                                                self.data.get("quota_backoff", {}))
                if choice is None:
                    self.change(task, "failed" if reason == "invalid CODEX_HOME" else pending, reason)
                    break
                profile, selection = choice
                self.dispatch(task, profile, selection, launch, exclusive=exclusive)
                self.recover_plan_lease()
                if task["state"] == "running":
                    if exclusive:
                        return
                    busy.add(profile)
                    heavy_running = heavy_running or memory_intensive(task)
                    cpu_slots -= cost.cpu_slots
                    if memory_mib is not None:
                        memory_mib -= cost.memory_mib
                if task["reason"] != "runner quota":
                    break
                quota_blocked.add(profile)


def require_base_python(gate_allowlist):
    if os.name == "nt" and gate_allowlist is None and sys.prefix != sys.base_prefix:
        raise ValueError("plans require the base Python executable on Windows because "
                         "a venv redirector can report a different runner PID")


def schedule_identity(directory):
    key = hashlib.sha256(os.path.normcase(str(directory)).encode()).hexdigest()[:24]
    return f"Lia-Alethe-Queue-{key}", f"Lia Alethe Queue v1 {key}"


def schedule_xml(directory, marker, sid, pythonw, gate_allowlist=None):
    require_base_python(gate_allowlist)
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
    try:
        return subprocess.run([str(executable), *args], stdin=subprocess.DEVNULL, capture_output=True,
                              creationflags=subprocess.CREATE_NO_WINDOW, timeout=30)
    except subprocess.TimeoutExpired:
        label = "Task Scheduler" if name == "schtasks.exe" else name
        raise ValueError(f"{label} timed out after 30s; result unconfirmed") from None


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
    parser.add_argument("--dir", type=Path)
    parser.add_argument("--gate-allowlist", type=lambda path: Path(path) if path else None,
                        default=os.environ.get(GATE_ALLOWLIST_ENV) or None,
                        help="absolute path to the operator's gate allowlist")
    commands = parser.add_subparsers(dest="command", required=True)
    memory = commands.add_parser("memoria", help="show Windows memory and MCP duplicates as JSON")
    memory.add_argument("--mcp-command", action="append", default=[], help="extra public MCP command name")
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
    add.add_argument("--operation", choices=DISK_OPERATIONS)
    add.add_argument("--disk-path", action="append", default=[], help="absolute destination directory, repeatable")
    add.add_argument("--min-disk-mib", type=int)
    add.add_argument("--authorized", action="store_true")
    add.add_argument("--max-attempts", type=int, default=2)
    add_gate = commands.add_parser("add-gate")
    add_gate.add_argument("id")
    add_gate.add_argument("--gate", required=True, help="ID from the operator's allowlist")
    add_gate.add_argument("--depends-on", action="append", default=[])
    add_gate.add_argument("--authorized", action="store_true")
    for command in ("block", "unblock"):
        commands.add_parser(command).add_argument("id")
    recover = commands.add_parser("recover")
    target = recover.add_mutually_exclusive_group(required=True)
    target.add_argument("id", nargs="?")
    target.add_argument("--gate-lease", action="store_true", help="recover a pre-dispatch legacy gate reservation")
    recover.add_argument("--attempt", required=True)
    commands.add_parser("tick").add_argument("--gates-only", action="store_true")
    commands.add_parser("status").add_argument("--schedule", action="store_true")
    commands.add_parser("report", help="summarize attempt receipts and queue idle periods as JSON")
    commands.add_parser("install-schedule").add_argument("--apply", action="store_true")
    commands.add_parser("remove-schedule")
    args = parser.parse_args()
    if args.dir is None and args.command != "memoria":
        parser.error("--dir is required for queue operations")
    try:
        if args.command == "memoria":
            print(json.dumps(metrics.report(args.mcp_command), indent=2))
            return 0
        directory = args.dir.resolve()
        if args.command in ("tick", "recover") and os.name != "nt":
            raise ValueError(f"{args.command} requires Windows")
        if args.command == "report":
            # On Windows an open journal can prevent the tick's atomic replacement.
            # Lock only for the snapshot, without migrations or event rebuilds.
            with queue_lock(directory):
                tasks = queue_data(directory / "queue.json")["tasks"]
            print(json.dumps(queue_report(tasks, dt.datetime.now(dt.timezone.utc)), indent=2))
            return 0
        if args.command == "install-schedule" and not args.apply:
            print(schedule(directory, args.command, gate_allowlist=args.gate_allowlist))
            return 0
        if args.command in ("tick", "install-schedule", "add-gate", "recover") and os.environ.get(alethe.WORKER_ENV_FLAG):
            raise ValueError("an Alethe worker cannot start or schedule ticks or add gates")
        with queue_lock(directory):
            if args.command in ("install-schedule", "remove-schedule"):
                print(schedule(directory, args.command, getattr(args, "apply", False),
                               gate_allowlist=args.gate_allowlist))
                return 0
            queue = Queue(directory)
            if args.command == "add":
                queue.add(args.id, args.plan, args.codex_home, args.checkpoint, args.depends_on,
                          args.heavy, args.authorized, args.max_attempts, args.cost,
                          operation=args.operation, disk_paths=args.disk_path, min_disk_mib=args.min_disk_mib)
            elif args.command == "add-gate":
                queue.add_gate(args.id, args.gate, args.gate_allowlist, args.depends_on, args.authorized)
            elif args.command in ("block", "unblock"):
                queue.block(args.id, args.command == "block")
            elif args.command == "recover":
                queue.recover(args.id, args.attempt)
            elif args.command == "tick":
                if args.gates_only and not args.gate_allowlist:
                    raise ValueError("operator gate allowlist required")
                require_base_python(args.gate_allowlist)
                queue.tick(gate_allowlist=args.gate_allowlist,
                           gates_only=args.gates_only or args.gate_allowlist is not None)
            else:
                output = {**queue.data, "tasks": {
                    key: {k: v for k, v in task.items() if k != "completed_by_attempt"}
                    for key, task in queue.tasks.items()
                }}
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
    if len(sys.argv) == 6 and sys.argv[1] == "_witness":
        sys.exit(run_plan_process("_witness", Path(sys.argv[2]), Path(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])))
    if len(sys.argv) == 5 and sys.argv[1] == "_supervise":
        sys.exit(run_plan_process("_supervise", Path(sys.argv[2]), Path(sys.argv[3]), int(sys.argv[4])))
    if len(sys.argv) == 4 and sys.argv[1] in ("_guard", "_runner"):
        sys.exit(run_plan_process(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])))
    sys.exit(main())
