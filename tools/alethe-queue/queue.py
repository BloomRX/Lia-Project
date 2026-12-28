"""Dispatch authorized Alethe plans and operator-approved local gates."""

import argparse
from codecs import BOM_UTF8, BOM_UTF16_BE, BOM_UTF16_LE
from collections import deque
from contextlib import ExitStack, contextmanager
import datetime as dt
import errno
import hashlib
import importlib.util
from types import SimpleNamespace
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import threading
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
RESERVE_LABEL = "RESERVA"
RESERVE_FILE = "reserve.json"
RESERVE_MIN_FLOOR = 20
RESERVE_MAX_FLOOR = 90
RESERVE_RETRY_MIN_MINUTES = 15
RESERVE_RETRY_MAX_MINUTES = 60
RESERVE_EXTRA_ARGS = (
    "--ignore-user-config", "--ignore-rules", "--ephemeral",
    "--disable", "hooks", "--disable", "plugins",
    "--disable", "apps", "--disable", "computer_use",
    "--disable", "browser_use",
)
RESERVE_FORBIDDEN_FLAGS = (
    "--dangerously-bypass-approvals-and-sandbox",
    "--dangerously-bypass-hook-trust",
    "--enable",
    "--profile",
)
MEMORY_RESERVE_MIB = 512
NOT_REPORTED = "not_reported"
UNMAPPED = "CODEX_HOME not mapped in accounts.json"
TERMINAL_WORKER = ("succeeded", "failed", "timed_out", "timeout", "skipped", "stopped")
SUPERVISOR_LOCK_TIMEOUT = 15 * 60
# The supervisor starts before BudgetTracker and must also allow final cleanup.
RUNNER_GRACE_SECONDS = 15 * 60
# Two Git snapshots (up to 120 s each) plus setup, even with serial workers.
WORKER_GRACE_SECONDS = 5 * 60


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


def conductor():
    # -I excludes sibling modules. Legacy deployments also copy queue.py on its own.
    spec = importlib.util.spec_from_file_location("lia_conductor", SCRIPT.with_name("conductor.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def check_runtime(directory):
    # Never admit/schedule a partial Conductor installation. Leave standalone legacy copies alone.
    if entry_present(directory / "conductor.json"):
        module = conductor()
        if not all(callable(f) for f in (module.reserve, module.settle, module.submit, module.handoff,
                                         alethe.observed_usage, alethe.observed_budget)):
            raise ValueError("incompatible Conductor runtime")


def submit_signed(queue, path):
    # importlib wrappers need not register queue.py under sys.modules.
    check_runtime(queue.directory)
    if os.environ.get(alethe.WORKER_ENV_FLAG):
        raise ValueError("workers cannot admit missions")
    conductor().submit(queue, path, SimpleNamespace(alethe=alethe, account_labels=account_labels))


def admitted(task):
    # An old tick must never launch a signed plan without checking its policy.
    return task.get("authorized") is True or (
        task.get("kind") != "gate" and task.get("authorized") == "signed-v1" and "conductor" in task)


def read_record(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None


def entry_present(path):
    # Path.exists() may hide permission and I/O failures. Only a missing
    # record is evidence of absence when considering another dispatch.
    try:
        path.lstat()
        return True
    except FileNotFoundError:
        return False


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


def run_gate(gate, output, record_child, job_empty=None, job_name=None, *, inherited_job=None):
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
                resume = job.kernel.ResumeThread
                resume.argtypes, resume.restype = [wintypes.HANDLE], wintypes.DWORD
                if resume(process.thread) == 0xFFFFFFFF:
                    raise ctypes.WinError(ctypes.get_last_error())
                remaining = timeout * 1000 if timeout is not None else _winapi.INFINITE
                while remaining:
                    interval = min(remaining, _winapi.INFINITE - 1)
                    if _winapi.WaitForSingleObject(process.handle, interval) == _winapi.WAIT_OBJECT_0:
                        break
                    if timeout is not None:
                        remaining -= interval
            finally:
                try:
                    drain_windows_gate_job(job)
                    if job_empty is not None:
                        job_empty()
                except (OSError, KeyboardInterrupt) as error:
                    raise GateCleanupError("gate Job could not be confirmed empty. Heavy lock retained.") from error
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


def account_labels(directory):
    path = directory / "accounts.json"
    try:
        path.lstat()
    except FileNotFoundError:
        return None

    def unique(pairs):
        if len(dict(pairs)) != len(pairs):
            raise ValueError("duplicate label")
        return dict(pairs)

    accounts = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)
    if not isinstance(accounts, dict):
        raise ValueError("invalid accounts")
    labels = {}
    for label, home in accounts.items():
        if not re.fullmatch(r"P[1-4]", label):
            raise ValueError("invalid label")
        profile = profile_path(home)
        if profile in labels:
            raise ValueError("ambiguous profile")
        labels[profile] = label
    return labels


def reserve_account(directory, labels):
    path = directory / RESERVE_FILE
    try:
        path.lstat()
    except FileNotFoundError:
        return None

    def unique(pairs):
        if len(dict(pairs)) != len(pairs):
            raise ValueError("duplicate key")
        return dict(pairs)

    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)
    except OSError as error:
        raise ValueError("reserve.json unreadable") from error
    if not isinstance(data, dict) or set(data) != {"codex_home", "floor_percent"}:
        raise ValueError("invalid reserve.json")
    floor = data["floor_percent"]
    if type(floor) is not int or not RESERVE_MIN_FLOOR <= floor <= RESERVE_MAX_FLOOR:
        raise ValueError("invalid reserve floor_percent")
    home = data["codex_home"]
    if not isinstance(home, str) or not home.strip() or "\x00" in home:
        raise ValueError("invalid reserve codex_home")
    try:
        profile = Path(home).expanduser().resolve(strict=True)
    except (OSError, RuntimeError) as error:
        raise ValueError("reserve codex_home must be an existing directory") from error
    if not profile.is_dir():
        raise ValueError("reserve codex_home must be an existing directory")
    for main_profile in labels or ():
        other = Path(main_profile).resolve()
        if same_profile(profile, other):
            raise ValueError("reserve codex_home must differ from accounts.json")
    return profile, floor


def same_profile(profile, other):
    if profile == other:
        return True
    try:
        return profile.exists() and other.exists() and profile.samefile(other)
    except OSError:
        return True


def current_reserve_floor(directory, profile):
    """Recheck consent after a wait, including before collecting quota."""
    try:
        labels = account_labels(directory)
        reserve = reserve_account(directory, labels) if labels else None
    except (OSError, ValueError, RuntimeError):
        return None
    return reserve[1] if reserve and reserve[0] == Path(profile) else None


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


def unlink_owned_lock(lock, expected):
    try:
        entry = lock.lstat()
        if expected is None or not os.path.samestat(entry, expected):
            return False
        if os.name == "nt":
            return unlink_windows_lock(lock, expected)
        lock.unlink()
    except FileNotFoundError:
        # A legacy reservation may have been saved before the link was published.
        pass
    return True


def release_heavy_lock(lease, *, require_owned=False):
    lock = Path(lease["lock"])
    marker = lease_marker(lock, lease["token"])
    expected = lock_marker_identity(marker, lease["token"])
    if expected is None and not require_owned:
        return
    if not unlink_owned_lock(lock, expected) and require_owned:
        raise ValueError("gate lock ownership unconfirmed")
    if expected is not None:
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
    query = ctypes.WinDLL("ntdll").NtQuerySystemInformation
    size = ctypes.c_ulong()
    capacity = 1024 * 1024
    while capacity <= 64 * 1024 * 1024:
        buffer = ctypes.create_string_buffer(capacity)
        status = query(5, buffer, capacity, ctypes.byref(size))  # SystemProcessInformation
        if status == 0 and 0 < size.value <= capacity:
            break
        if (status & 0xffffffff) != 0xc0000004:  # STATUS_INFO_LENGTH_MISMATCH
            raise OSError("Windows process information unavailable")
        capacity = max(capacity * 2, size.value)
    else:
        raise OSError("Windows process snapshot too large")

    current = os.getpid()
    births = {}
    offset = 0
    while True:
        if offset + header.size > size.value:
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


def latest_windows(profile, *, after=None, errors=None):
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
                    except (ValueError, RecursionError):
                        if errors is not None and not errors:
                            errors.append("invalid quota JSON")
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


def normalize_official_limits(raw_limits):
    if not isinstance(raw_limits, dict):
        raise ValueError("invalid app-server rate limits")
    limits = {}
    for key in ("primary", "secondary"):
        raw = raw_limits.get(key)
        if not isinstance(raw, dict):
            continue
        resets_at = raw.get("resetsAt")
        if isinstance(resets_at, bool) or type(resets_at) not in (int, float) or not math.isfinite(resets_at):
            resets_at = None
        limits[key] = {
            "window_minutes": raw.get("windowDurationMins"),
            "used_percent": raw.get("usedPercent"),
            "resets_at": resets_at,
        }
    return {name: (used, reset) for name, used, reset in quota_windows(limits)}


def official_windows(profile, timeout=20):
    launch = alethe.launch_command(alethe.resolve_executable("codex"))
    env = {
        key: value for key, value in os.environ.items()
        if key.upper() not in ("GEMINI_API_KEY", "OPENAI_API_KEY")
    }
    env["CODEX_HOME"] = str(profile)
    process = alethe.start_process(
        [*launch, "app-server"], Path(profile),
        subprocess.PIPE, subprocess.PIPE, subprocess.DEVNULL, env=env,
    )
    buffer = deque()
    condition = threading.Condition()
    deadline = time.monotonic() + timeout
    max_line = 1024 * 1024

    def read_lines():
        try:
            while True:
                line = process.stdout.readline(max_line + 1)
                if not line:
                    break
                with condition:
                    buffer.append(line)
                    condition.notify()
        except (OSError, ValueError):
            pass
        finally:
            with condition:
                buffer.append(None)
                condition.notify()

    reader = threading.Thread(target=read_lines, daemon=True)

    def send(payload):
        try:
            process.stdin.write((json.dumps(payload) + "\n").encode("utf-8"))
            process.stdin.flush()
        except (OSError, ValueError) as error:
            raise ValueError("app-server stdin closed") from error

    def wait_response(target_id):
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("app-server quota request timed out")
            with condition:
                if not buffer:
                    condition.wait(timeout=remaining)
                if not buffer:
                    raise TimeoutError("app-server quota request timed out")
                line = buffer.popleft()
            if line is None:
                raise ValueError("app-server exited before responding")
            if len(line) > max_line:
                raise ValueError("app-server response too large")
            try:
                message = json.loads(line)
            except (ValueError, RecursionError):
                continue
            if not isinstance(message, dict) or type(message.get("id")) is not int or message["id"] != target_id:
                continue
            if message.get("error") is not None:
                raise ValueError("app-server returned an error")
            return message.get("result")

    try:
        reader.start()
        send({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "alethe-queue", "version": "1"}}})
        wait_response(1)
        send({"method": "initialized"})
        send({"id": 2, "method": "account/rateLimits/read"})
        result = wait_response(2)
        if not isinstance(result, dict):
            raise ValueError("invalid app-server response")
        return normalize_official_limits(result.get("rateLimits"))
    finally:
        try:
            if process.stdin is not None:
                process.stdin.close()
        except (OSError, ValueError):
            pass
        alethe.stop_process_tree(process)
        reader.join(timeout=2)
        try:
            if process.stdout is not None:
                process.stdout.close()
        except (OSError, ValueError):
            pass


def serialize_windows(sample):
    return {
        name: {"used_percent": used, "resets_at": reset.isoformat() if reset is not None else None}
        for name, (used, reset) in sample.items()
    }


def assess_reserve_quota(sample, now, cost, floor_percent):
    windows = {}
    for name in WINDOWS.values():
        if name not in sample:
            return None, "reserve quota unavailable", None
        used, reset = sample[name]
        if used is None or reset is None or reset <= now:
            return None, "reserve quota unavailable", None
        windows[name] = {
            "state": "active",
            "remaining_percent": 100 - used,
            "resets_at": reset.isoformat(),
            "seconds_to_reset": (reset - now).total_seconds(),
        }
    for name in WINDOWS.values():
        window = windows[name]
        if window["remaining_percent"] <= cost.quota_percent + floor_percent:
            return None, f"reserve quota {name} until {window['resets_at']}", alethe.timestamp(window["resets_at"])
    return windows, None, None


def reserve_retry_until(at, reset):
    low = at + dt.timedelta(minutes=RESERVE_RETRY_MIN_MINUTES)
    high = at + dt.timedelta(minutes=RESERVE_RETRY_MAX_MINUTES)
    if reset is None:
        return low
    return min(high, max(low, reset))


def main_weekly_usable(labels, samples, now, cost):
    usable = 0
    threshold = cost.quota_percent + QUOTA_RESERVE
    for profile in labels:
        if profile not in samples:
            errors = []
            try:
                samples[profile] = latest_windows(profile, errors=errors), errors
            except (OSError, ValueError, RuntimeError):
                samples[profile] = None
        if samples[profile] is None:
            left = 100
        else:
            sample, _ = samples[profile]
            used, reset = sample.get("week", (None, None))
            if used is None or reset is None or reset <= now:
                left = 100
            else:
                left = 100 - used
        if left > threshold:
            usable += left - QUOTA_RESERVE
    return usable


def reserve_demand(tasks, task, cost):
    demand = cost.quota_percent
    for other in tasks.values():
        if other["id"] == task["id"]:
            break
        if (other.get("kind") == "gate" or not admitted(other)
                or other.get("manual_block")):
            continue
        state = other["state"]
        running_main = (state == "running"
                        and (other.get("attempt") or {}).get("account") != RESERVE_LABEL)
        if running_main or (state in ("queued", "interrupted") and other["attempts"] < other["max_attempts"]):
            demand += COSTS[other.get("cost", "small")].quota_percent
    return demand


def quota_after(profile, reserved_at, errors, *, reserve=False):
    reserved = alethe.timestamp(reserved_at)
    if reserved is None:
        return quota_snapshot({})
    try:
        if reserve:
            sample = official_windows(Path(profile))
        else:
            sample = latest_windows(profile_path(profile), after=reserved, errors=errors)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
        errors.append("quota unavailable")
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


def select_profile(task, cost, now, busy, quota_blocked, samples, backoff, labels=None):
    homes = task.get("codex_homes", [task["env"].get("CODEX_HOME")])
    eligible = []
    reasons = []
    for index, home in enumerate(homes, start=1):
        try:
            profile = profile_path(home)
        except (OSError, ValueError, RuntimeError):
            continue
        if labels is not None and profile not in labels:
            reasons.append(UNMAPPED)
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
            errors = []
            try:
                samples[profile] = latest_windows(profile, errors=errors), errors
            except OSError:
                samples[profile] = None
        if samples[profile] is None:
            reasons.append("quota sample unavailable")
            continue
        sample, _ = samples[profile]
        assessment, reason = assess_quota(sample, now, cost)
        if reason:
            reasons.append(reason)
            continue
        rank, windows = assessment
        eligible.append((rank, index, profile, windows))
    if not eligible:
        if reasons and all(reason == UNMAPPED for reason in reasons):
            return None, UNMAPPED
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
    selection = {"candidate": index, "reason": reason, "windows": windows,
                 "other_rejections": list(dict.fromkeys(reasons))}
    if samples[profile][1]:
        selection["quota_error"] = samples[profile][1][0]
    return (profile, selection), None


# How many times the account may run out in the middle of one task before it stops waiting
# its turn. Each return costs a real account window.
QUOTA_RETURN_LIMIT = 3
# Returns of a dispatch that never started a runner (pass interrupted, supervisor refused).
DISPATCH_RETURN_LIMIT = 5


class ReservePlanError(ValueError):
    pass


class UnconfirmedWorkerResult(ValueError):
    pass


def reserve_arg_forbidden(arg):
    if "danger-full-access" in arg:
        return True
    for flag in RESERVE_FORBIDDEN_FLAGS:
        if arg == flag or arg.startswith(flag + "="):
            return True
    return arg == "-p" or (arg.startswith("-p") and not arg.startswith("--"))


def is_reserve_worker(worker):
    provider = worker.get("provider")
    args = worker.get("args")
    return (isinstance(provider, str) and provider.strip().lower() == "custom"
            and worker.get("command") == "codex"
            and isinstance(args, list) and bool(args)
            and all(isinstance(arg, str) for arg in args)
            and args[0] == "exec"
            and not any(reserve_arg_forbidden(arg) for arg in args))


def prepare_plan(task, target, running=(), *, reserve=False):
    source = Path(task["plan"])
    if "conductor" in task:
        raw = source.read_bytes()
        if hashlib.sha256(raw).hexdigest() != task["conductor"]["plan"]:
            raise ValueError("mission plan changed")
        plan = json.loads(raw)
    else:
        plan = alethe.read_json(source)
    if not isinstance(plan, dict) or not isinstance(plan.get("workers"), list) or not plan["workers"]:
        raise ValueError("invalid Alethe plan")
    worktrees = set()
    for worker in plan["workers"]:
        if not isinstance(worker, dict):
            raise ValueError("invalid Alethe worker")
        if reserve:
            if not is_reserve_worker(worker):
                raise ReservePlanError("plan not allowed on reserve")
            args = worker["args"]
            worker["args"] = [args[0], *RESERVE_EXTRA_ARGS, *args[1:]]
        provider = worker.get("provider")
        if isinstance(provider, str) and provider.strip().lower() == "custom" and worker.get("command") != "codex":
            raise ValueError("queued plans cannot choose a custom executable")
        # Preserve the meaning of relative paths when storing the attempt plan elsewhere.
        if isinstance(worker.get("cwd"), str) and worker["cwd"].strip():
            worker["cwd"] = str(source.parent / Path(worker["cwd"]).expanduser())
            if worker.get("mode") == "write" and not worker.get("isolate"):
                cwd = Path(worker["cwd"]).resolve()
                root = next((p for p in (cwd, *cwd.parents) if (p / ".git").exists()), cwd)
                worktrees.add(os.path.normcase(str(root)))
        if task["retry_from"]:
            if worker.get("taskFile") is not None and worker.get("task") is None:
                task_file = source.parent / worker.pop("taskFile")
                worker["task"] = task_file.read_text(encoding="utf-8").strip()
            if "conductor" in task:
                checkpoint = Path(task["checkpoint"])
                previous = Path(task["retry_from"]) / "workers" / worker["id"] / "result.md"
                alethe.atomic_write_json(checkpoint, dict(
                    version=1, task_id=task["id"], worker_id=worker["id"],
                    attempt=Path(task["retry_from"]).parent.name, previous=str(previous),
                    handoff=conductor().handoff(Path(task["retry_from"]), worker["id"]),
                    request_sha256=task["conductor"]["digest"],
                    brief_sha256=hashlib.sha256(worker["task"].encode()).hexdigest()))
            if isinstance(worker.get("task"), str) and worker["task"].strip():
                worker["task"] += (
                    f"\n\nRetomada após interrupção. Leia o checkpoint em {task['checkpoint']} "
                    f"e os resultados e alterações da tentativa anterior em {task['retry_from']}. "
                    "Preserve o que já foi feito e continue do ponto registrado, sem refazer trabalho."
                )
        elif isinstance(worker.get("taskFile"), str) and worker["taskFile"].strip():
            worker["taskFile"] = str(source.parent / worker["taskFile"])
    for other in running:
        occupied = (other.get("attempt") or {}).get("worktrees")
        if worktrees and (occupied is None or worktrees.intersection(occupied)):
            return None
    alethe.atomic_write_json(target, plan)
    return sorted(worktrees), plan["workers"]


@contextmanager
def runner_quota():
    # Alethe estimates quota from rollouts, including after a worker finishes.
    if not same_profile(alethe.codex_home(), Path.home() / ".codex"):
        yield
        return
    original = alethe.codex_quota
    try:
        alethe.codex_quota = lambda thread_id=None: None
        yield
    finally:
        alethe.codex_quota = original


@contextmanager
def runner_environment(profile, runner_home, playbooks):
    overrides = {
        "CODEX_HOME": str(profile),
        "GEMINI_API_KEY": None,
        "ALETHE_ORCHESTRATE_HOME": str(runner_home),
        "ALETHE_ORCHESTRATE_PLAYBOOKS": str(playbooks),
    }
    with scoped_environment(overrides), runner_quota():
        yield


@contextmanager
def scoped_environment(overrides):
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
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
        with (run_dir / alethe.RUNNER_STDERR_FILE).open("xb") as errors:
            subprocess.Popen([sys.executable, "-I", "-B", str(SCRIPT), "_guard", str(plan), str(policy)],
                             stdin=subprocess.DEVNULL, stdout=errors, stderr=errors, creationflags=flags)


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
                code = owner.wait()
            # No supervisor remains that could attach a runner after this check.
            if job_active_processes(job.kernel, job.handle):
                drain_windows_gate_job(job)
            write_queue_state(folder / "guard.json", {"attempt_id": folder.name, "job_empty": True})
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


def run_plan_process(mode, plan, policy, inherited_job=None):
    """Only the runner identifies itself. The guard never writes its handshake."""
    if os.name != "nt" or os.environ.get(alethe.WORKER_ENV_FLAG):
        raise ValueError("plan process requires Windows outside a worker")
    require_base_python(None)
    if mode == "_guard":
        return guard_plan(plan, policy)
    run_dir = plan.parent / "run"
    handshake = plan.parent / "runner.json"
    if mode == "_runner":
        pid = os.getpid()
        birth = windows_process_birth(pid)
        if birth is None or read_record(handshake) != {"expected_pid": pid, "expected_birth": birth}:
            raise ValueError("runner does not match the suspended Job process")
        identity = {"attempt_id": plan.parent.name, "pid": pid, "birth": birth}
        write_queue_state(handshake, identity)
        # The supervisor released queue_lock before resuming us. Publish identity
        # first so even slow Git reads cannot delay this or another handshake.
        try:
            before = initial_checkouts(read_record(plan)["workers"])
            write_queue_state(handshake, {**identity, "git_before": before})
        except (OSError, ValueError, TypeError, KeyError, AttributeError, RuntimeError):
            pass  # Optional telemetry must not prevent the authorized run.
        with runner_quota():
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
        task = next((item for item in (journal or {}).get("tasks", {}).values()
                     if item.get("run_dir") == str(run_dir)), None)
        if (not task or task["state"] != "running" or not admitted(task)
                or task["attempt"].get("cleanup") != "pending" or task["attempt"].get("job_name") != name):
            raise ValueError("no authorized plan reservation")
        if "conductor" in task:
            attempt = task["attempt"]
            if (attempt["executor"] != conductor().executor()
                    or attempt["plan_hash"] != hashlib.sha256(plan.read_bytes()).hexdigest()
                    or task["env"]["CODEX_HOME"] != os.environ.get("CODEX_HOME")):
                raise ValueError("mission reservation changed")
        if task["attempt"].get("account") == RESERVE_LABEL:
            profile = task["env"]["CODEX_HOME"]
            floor = current_reserve_floor(directory, profile)
            before = task["attempt"]["quota_before"]
            now = dt.datetime.now(dt.timezone.utc)
            if (floor is None or task.get("reserve") is not True or os.environ.get("CODEX_HOME") != profile
                    or any(not before.get(key) or alethe.timestamp(before[key]["resets_at"]) <= now
                           or before[key]["remaining_percent"] <= COSTS[task["cost"]].quota_percent + floor
                           for key in WINDOWS.values())):
                raise ValueError("reserve authorization or quota no longer valid")
        if inherited_job is None:
            raise ValueError("missing inherited plan Job")
        code, _ = run_gate(command, sys.stdout, expect_runner, job_name=name, inherited_job=inherited_job)
    # run_gate returned only after terminating descendants and observing zero active processes.
    identity = read_record(handshake)
    if identity and identity.get("attempt_id") == plan.parent.name:
        # A later tick may see unrelated changes in the checkout.
        write_queue_state(handshake, {**identity, "job_empty": True, "git_after": final_checkouts(run_dir)})
    return code


def finished_state(outcomes):
    # quota_low: refused before starting. rate_limited: the account ran out while working,
    # which only the provider's closing event may say. Words found elsewhere are an ordinary failure.
    if all(item.get("failureKind") == "quota_low"
           or item.get("failureKind") == "rate_limited" and item.get("failureSource") == "closing_event"
           for item in outcomes):
        return "quota"
    if any(item.get("status") in ("timeout", "timed_out") for item in outcomes):
        return "timeout"
    if all(item.get("status") == "skipped" for item in outcomes):
        return "skipped"
    if all(item.get("status") == "succeeded" and not item.get("readOnlyViolation")
           and item.get("workerStatus") not in ("BLOCKED", "NEEDS_CONTEXT") for item in outcomes):
        return "succeeded"
    return "failed"


# STATUS_CONTROL_C_EXIT and DBG_TERMINATE_PROCESS, also as signed values: what a codex closed by the
# system (shutdown, logoff, console close) leaves behind. That is an interruption, not a verdict.
SYSTEM_STOP_EXITS = (3221225786, 1073807364, 3221225786 - 2 ** 32)


def stopped_by_system(outcomes, batch_status):
    def hit(item):
        return (item.get("status") == "stopped" and batch_status == "interrupted"
                or item.get("status") == "failed" and item.get("exitCode") in SYSTEM_STOP_EXITS)
    return bool(outcomes) and all(hit(item) for item in outcomes)


def safe_model(model):
    return (isinstance(model, str) and MODEL_LABEL.fullmatch(model)
            and not model.lower().startswith(("sk-", "sk_", "ghp_", "github_pat_", "akia", "aiza")))


def resolved_workers(run_dir):
    try:
        plan = read_record(run_dir / "plan.json")
    except (OSError, ValueError, RecursionError):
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
        if not safe_model(model):
            model = None
        worker_id = entry.get("id")
        workers.append({
            "id": worker_id if isinstance(worker_id, str) and alethe.ID_PATTERN.fullmatch(worker_id) else None,
            "provider": provider if isinstance(provider, str) and provider in alethe.BUILTIN_PROVIDERS else None,
            "model": model,
            "effort": effort if provider in ("codex", "claude", "agy") and effort in EFFORT_LABELS else None,
        })
    return workers or None


def collection_failed(reason):
    return {"status": "collection_failed", "reason": reason}


def checkout_snapshot(cwd, cache):
    if not isinstance(cwd, str) or not cwd or not Path(cwd).is_absolute():
        return collection_failed("cwd unavailable")
    if cwd not in cache:
        try:
            head, dirty = gate_revision(cwd)
            cache[cwd] = {"head": head, "dirty": dirty}
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            cache[cwd] = collection_failed("git unavailable")
    return cache[cwd]


def plan_workers(workers):
    for worker in workers:
        key = worker.get("id")
        if isinstance(key, str) and alethe.ID_PATTERN.fullmatch(key):
            yield key, worker


def initial_checkouts(workers):
    cache = {}
    return {key: checkout_snapshot(worker.get("cwd"), cache) for key, worker in plan_workers(workers)}


def final_checkouts(run_dir):
    cache = {}
    try:
        workers = read_record(run_dir / "state.json")["workers"]
        return {key: checkout_snapshot(worker.get("cwd"), cache) for key, worker in workers.items()}
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RuntimeError):
        # Optional telemetry must never prevent the supervisor from publishing job_empty.
        return {}


def receipt_checkout(entry, missing):
    if (isinstance(entry, dict) and type(entry.get("dirty")) is bool
            and isinstance(entry.get("head"), str) and re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", entry["head"])):
        return {"head": entry["head"], "dirty": entry["dirty"]}
    return collection_failed(missing)


def session_context(home, session_id):
    """Read only the named rollout. Never infer a session from recency or cwd."""
    if session_id is None:
        return NOT_REPORTED, NOT_REPORTED
    if not isinstance(session_id, str) or not MODEL_LABEL.fullmatch(session_id):
        raise ValueError("invalid session ID")
    sessions = profile_path(home) / "sessions"
    matches = list(sessions.rglob(f"rollout*-{session_id}.jsonl"))
    if len(matches) != 1:
        failure = collection_failed("session not found" if not matches else "ambiguous session")
        return failure, failure
    context = {}
    with matches[0].open("rb") as handle:
        for line in handle:
            if not line.strip():
                continue
            event = json.loads(line)
            if not isinstance(event, dict):
                raise ValueError("invalid session event")
            payload = event.get("payload")
            if event.get("type") == "session_meta":
                if not isinstance(payload, dict) or payload.get("id") != session_id:
                    raise ValueError("session mismatch")
            if event.get("type") == "turn_context":
                if not isinstance(payload, dict):
                    raise ValueError("invalid turn context")
                context = payload
    model = context.get("model")
    effort = context.get("effort", context.get("reasoning_effort"))
    mode = context.get("collaboration_mode")
    if effort is None and isinstance(mode, dict) and isinstance(mode.get("settings"), dict):
        effort = mode["settings"].get("reasoning_effort")
    if model is not None and not safe_model(model):
        model = collection_failed("invalid model")
    if effort is not None and effort not in EFFORT_LABELS:
        effort = collection_failed("invalid effort")
    return model or NOT_REPORTED, effort or NOT_REPORTED


def worker_tokens(outcome):
    metrics = outcome.get("metrics", {})
    if not isinstance(metrics, dict):
        return collection_failed("invalid metrics")
    usage = metrics.get("usage")
    if usage is None:
        return NOT_REPORTED
    if not isinstance(usage, dict):
        return collection_failed("invalid usage")
    # Keep the runner's accounting convention. Never fill an absent input or output with zero.
    for key in ("total_tokens", "totalTokens"):
        if key in usage:
            value = usage[key]
            return value if type(value) is int and value >= 0 else collection_failed("invalid tokens")
    if not ({"inputTokens", "outputTokens"} <= usage.keys()
            or {"input_tokens", "output_tokens"} <= usage.keys()):
        return NOT_REPORTED
    try:
        return alethe.reported_total_tokens(usage)
    except (ValueError, TypeError, OverflowError):
        return collection_failed("invalid tokens")


def receipt_quota(windows, error):
    missing = collection_failed(error) if error else NOT_REPORTED
    return {name: windows.get(name) or missing for name in WINDOWS.values()}


def worker_receipts(task, state, result, after, quota_errors):
    attempt = task.get("attempt") or {}
    legacy = attempt.get("worker_snapshots", {})
    planned = attempt.get("worker_ids", legacy)
    outcomes = (state or {}).get("workers", {})
    run_id = (state or {}).get("runId")
    receipts = []
    is_reserve = attempt.get("account") == RESERVE_LABEL
    for key in dict.fromkeys([*planned, *outcomes]):
        if not alethe.ID_PATTERN.fullmatch(key):
            continue
        before = attempt.get("git_before", {}).get(key, legacy.get(key, {}).get("before"))
        outcome = outcomes.get(key, {})
        if task.get("conductor", {}).get("provider") == "claude":
            reported = outcome.get("reportedModel")
            model = (reported if isinstance(reported, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", reported)
                     else NOT_REPORTED)
            effort = NOT_REPORTED
        elif is_reserve:
            model = effort = NOT_REPORTED
        else:
            try:
                model, effort = session_context(task["env"]["CODEX_HOME"], outcome.get("sessionId"))
            except OSError:
                model = effort = collection_failed("session unreadable")
            except (ValueError, RuntimeError):
                model = effort = collection_failed("invalid session JSON or metadata")
        duration = outcome.get("durationSeconds")
        if duration is None:
            duration = alethe.seconds_between(outcome.get("startedAt"), outcome.get("finishedAt"))
        if duration is None:
            duration = NOT_REPORTED
        elif (type(duration) not in (int, float) or duration < 0
              or isinstance(duration, float) and not math.isfinite(duration)):
            duration = collection_failed("invalid duration")
        status = outcome.get("status")
        tokens = worker_tokens(outcome)
        if outcome.get("_outcome_error"):
            missing = collection_failed("outcome unavailable")
            if outcome.get("sessionId") is None:
                model = effort = missing
            if tokens == NOT_REPORTED:
                tokens = missing
            if duration == NOT_REPORTED:
                duration = missing
        metrics = outcome.get("metrics")
        metrics = metrics if isinstance(metrics, dict) else {}
        price = metrics.get("totalCostUsd")
        observed = metrics.get("observed")
        if "conductor" in task:
            # Older wrappers can supply raw usage without the runner's observation.
            if observed is None:
                observed = alethe.observed_usage([{"type": "result", "usage": metrics.get("usage")}])
            if not isinstance(observed, dict):
                observed = {}
            cache = observed.get("cache_read")
            count = alethe.observed_budget(observed)
            tokens = count if count is not None else NOT_REPORTED
        receipts.append({
            "task_id": task["id"], "worker_id": key, "attempt_id": Queue.attempt_token(task),
            "run_id": run_id if isinstance(run_id, str) and alethe.ID_PATTERN.fullmatch(run_id) else NOT_REPORTED,
            "profile": attempt.get("account", collection_failed("accounts.json missing")),
            "model": model, "effort": effort, "duration_seconds": duration,
            **({"cache_read_tokens": cache, "observed": observed,
                "cost_usd": price if type(price) in (float, int) and 0 <= price < math.inf else None}
               if "conductor" in task else {}),
            "tokens": tokens, "result": status if status in TERMINAL_WORKER else result,
            "quota_before": receipt_quota(attempt.get("quota_before", {}), attempt.get("quota_error")),
            "quota_after": receipt_quota(after, quota_errors[0] if quota_errors else None),
            "git_before": receipt_checkout(before, "dispatch snapshot unavailable"),
            "git_after": receipt_checkout(attempt.get("git_after", {}).get(key), "final checkout unavailable"),
        })
    return receipts


def metric_text(value):
    if isinstance(value, dict):
        return f"collection_failed ({value['reason']})"
    return str(value)


def report(tasks):
    """Aggregate only persisted worker receipts, never revisit a run or a session."""
    rows, legacy = [], []
    for task in tasks.values():
        if task.get("kind") == "gate":
            continue
        for event in task["history"]:
            if "result" not in event:
                continue
            if event.get("worker_receipts"):
                rows.extend(event["worker_receipts"])
            else:
                legacy.append(f"- {task['id']} / {event.get('attempt_id', NOT_REPORTED)} — sem recibo")

    lines = ["# Balanço da fila", "", "Totais medidos com cobertura (valores informados/recibos)."]
    for title, fields in (("Modelo e esforço", ("model", "effort")), ("Tarefa", ("task_id",))):
        groups = {}
        for row in rows:
            key = tuple(metric_text(row[field]) for field in fields)
            groups.setdefault(key, []).append(row)
        lines.extend(["", f"## {title}", "", "| Grupo | Recibos | Tokens | Segundos |",
                      "| --- | ---: | ---: | ---: |"])
        for key, group in sorted(groups.items()):
            cells = [" / ".join(key), str(len(group))]
            for field in ("tokens", "duration_seconds"):
                values = [row[field] for row in group if type(row[field]) in (int, float)]
                total = str(round(sum(values), 3)) if values else "—"
                cells.append(f"{total} ({len(values)}/{len(group)})")
            lines.append("| " + " | ".join(cells) + " |")
    lines.extend(["", "## Tentativas", "",
                  "| Tarefa | Tentativa | Execução | Worker | Perfil | Modelo | Esforço | Resultado | Tokens | Segundos |",
                  "| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: |"])
    for row in rows:
        fields = ("task_id", "attempt_id", "run_id", "worker_id", "profile", "model", "effort",
                  "result", "tokens", "duration_seconds")
        lines.append("| " + " | ".join(metric_text(row[field]) for field in fields) + " |")
    if legacy:
        lines.extend(["", "## Tentativas sem recibo", "", *legacy])
    return "\n".join(lines)


class Queue:
    """Access under queue_lock for the entire read, update and dispatch."""

    def __init__(self, directory, *, read_only=False):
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
        if read_only:
            return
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
        if not gate:
            quota_errors = []
            if profile is not None:
                is_reserve = attempt.get("account") == RESERVE_LABEL
                home = task["env"]["CODEX_HOME"]
                if is_reserve and current_reserve_floor(self.directory, home) is None:
                    quota_errors.append("reserve disabled or changed")
                else:
                    after = quota_after(home, attempt.get("reserved_at"), quota_errors, reserve=is_reserve)
            details["worker_receipts"] = worker_receipts(task, run_state, result, after, quota_errors)
            if "conductor" in task:
                conductor().settle(task, details)
        state = result
        backoff = self.data.get("quota_backoff", {})
        if result == "quota":
            task["attempts"] -= 1
            state = "interrupted" if task["retry_from"] else "queued"
            reason = "runner quota"
            exhausted = run_state is not None and any(
                isinstance(item, dict) and item.get("failureKind") == "rate_limited"
                for item in run_state.get("workers", {}).values())
            if exhausted:
                # Only an account that ran out mid-run counts; a refusal before starting costs nothing.
                task["quota_returns"] = task.get("quota_returns", 0) + 1
                # Behind the others waiting for the same account, even in the next passes.
                task["quota_return_seq"] = self.event_sequence + 1
                # It may have changed files before the account ran out: the next run must see the latest attempt.
                task["retry_from"] = task["run_dir"]
                state = "interrupted"
                if task["quota_returns"] >= QUOTA_RETURN_LIMIT:
                    state, task["manual_block"], task["quota_stopped"] = "blocked", True, True
                    reason = (f"a conta acabou {task['quota_returns']} vezes no meio desta missao; "
                              f"parada para nao gastar mais. Para liberar: unblock {task['id']}")
            previous = backoff.get(profile, {}).get("minutes", 5)
            minutes = min(120, 2 * previous)
            until = dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=minutes)
            self.data.setdefault("quota_backoff", {})[profile] = {
                "minutes": minutes, "until": until.isoformat(),
            }
        elif result == "succeeded":
            backoff.pop(profile, None)
        if task.get("cancel_requested") and result != "succeeded":
            state, reason = "cancelled", "signed cancellation"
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
            authorized=False, max_attempts=2, cost="small", reserve=False, *, conductor=None):
        if conductor is None and entry_present(self.directory / "conductor.json"):
            raise ValueError("signed submission required")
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
        if conductor is not None:
            task["conductor"] = conductor
        if reserve:
            task["reserve"] = True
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
            task.update(run_dir=str(run_dir), log=str(log), attempts=task["attempts"] + 1,
                        state="running", reason=None, exit_code=None, diagnostic=None,
                        attempt={"owner": owner, "reserved_at": alethe.now_iso(), **restart_baseline(run_dir.name),
                                 "cleanup": "not_started"},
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
                        gate, output, record_child, job_empty, task["attempt"].get("job_name"))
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
        if not enabled and task.pop("quota_stopped", None):
            task["quota_returns"] = 0
        if not enabled and task.pop("dispatch_stopped", None):
            task["dispatch_returns"] = 0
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
        result, state, details = "interrupted", None, {}
        if task.get("kind") == "gate":
            lease = self.data.get("gate_lease")
            drained = (attempt.get("cleanup") == "empty" and lease is not None
                       and lease["token"] == token and lease.get("cleanup") == "empty"
                       and not lease.get("cleanup_unconfirmed"))
            proof = recovery_proof(attempt, token, job_empty=drained)
            if lease and lease["token"] == token:
                self.clear_gate_lease()
        else:
            proof, result, state = self.recover_plan(task, token, explicit=True)
            if result == "unconfirmed":
                # The operator decided with the result unconfirmed: never a success, the work is redone.
                result, state, details = "interrupted", None, {"decision": "explicit"}
            if result == "not_started":
                attempt["cleanup"] = proof
                self.return_unstarted(task, "operator verified the plan never started")
                if self.plan_owns_lease(task):
                    self.recover_plan_lease()
                return
            if result == "interrupted":
                task["retry_from"] = task["run_dir"]
        attempt["cleanup"] = proof
        reason = "operator verified Windows restart" if proof == "reboot" else "operator verified Job empty"
        if details:
            reason += "; operator decided with the worker result unconfirmed"
        self.finish_attempt(task, result, run_state=state, reason=reason, **details)
        if self.plan_owns_lease(task):
            self.recover_plan_lease()

    def recover_plan(self, task, token, explicit=False):
        # Read the guard's proof first so we cannot miss a late runner handshake.
        guard = read_record(Path(task["run_dir"]).parent / "guard.json")
        guarded = (isinstance(guard, dict) and guard.get("attempt_id") == token
                   and guard.get("job_empty") is True)
        identity = self.pin_runner(task, recovering=True)
        proof = recovery_proof(task["attempt"], token, plan=True,
                               job_empty=guarded or (identity is not None and identity.get("job_empty") is True))
        # Termination alone says nothing about the result.
        folder = Path(task["run_dir"]).parent
        if (guarded and not entry_present(folder / "runner.json")
                and not entry_present(Path(task["run_dir"]) / "state.json")
                and not entry_present(Path(task["run_dir"]) / "workers")):
            return proof, "not_started", None  # the guard saw the Job empty and no runner ever existed
        try:
            state = self.runner_state(task)
            return proof, self.plan_result(task, state), state
        except UnconfirmedWorkerResult:
            if explicit:
                return proof, "unconfirmed", None  # the proof above shows no process of the plan is alive
            raise
        except (KeyError, TypeError, AttributeError) as error:
            raise ValueError("inconsistent runner result") from error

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
        if isinstance(record.get("git_before"), dict):
            attempt["git_before"] = record["git_before"]
        if record.get("job_empty") is True and isinstance(record.get("git_after"), dict):
            attempt["git_after"] = record["git_after"]
        return record

    def reconcile(self, task, probe):
        try:
            attempt = task["attempt"]
            run_dir = Path(task["run_dir"])
            if task.get("cancel_requested") and run_dir.is_dir():
                (run_dir / alethe.STOP_FILE).touch()
            if (attempt.get("cleanup") == "dispatching" and "runner_pid" not in attempt
                    and not entry_present(run_dir.parent / "runner.json")
                    and not entry_present(run_dir / "state.json") and not entry_present(run_dir / "workers")):
                # The previous tick lost the queue lock before authorizing its
                # supervisor. Even a delayed supervisor must recheck "pending".
                attempt["cleanup"] = "not_started"
                self.return_unstarted(task, "dispatch interrupted before authorization")
                return
            proof = "empty"
            # On the same boot let the supervisor publish first. A subsequent
            # tick can use the original guard's proof for a held reservation.
            if (os.name == "nt" and attempt.get("job_name") and valid_boot_counter(attempt.get("boot_counter"))
                    and (boot_id() != attempt["boot_counter"]
                         or task.get("reason") and (run_dir.parent / "guard.json").is_file())):
                proof, result, state = self.recover_plan(task, self.attempt_token(task))
            else:
                result, state = self.runner_result(task, probe)
        except UnconfirmedWorkerResult as error:
            self.hold(task, str(error))
            return
        except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
            self.hold(task, "runner handshake, state or process identity unavailable or inconsistent")
            return
        if result is None:
            return
        attempt["cleanup"] = proof
        if result == "not_started":
            self.return_unstarted(task, "plan never started; no attempt charged")
            return
        if result == "interrupted":
            task["retry_from"] = task["run_dir"]
        self.finish_attempt(task, result, run_state=state,
                            reason="verified Windows restart" if proof == "reboot" else None)

    def return_unstarted(self, task, reason):
        """Give back an attempt that provably never ran. Not charged, but not endless either."""
        task["attempts"] -= 1
        task.pop("reservation", None)
        if task.get("cancel_requested"):
            self.change(task, "cancelled", reason)
            return
        task["dispatch_returns"] = task.get("dispatch_returns", 0) + 1
        state = "interrupted" if task["retry_from"] else "queued"
        if task["dispatch_returns"] >= DISPATCH_RETURN_LIMIT:
            state, task["manual_block"], task["dispatch_stopped"] = "blocked", True, True
            reason = (f"o lancamento desta missao falhou {task['dispatch_returns']} vezes sem chegar a rodar; "
                      f"parada para nao segurar as outras. Para liberar: unblock {task['id']}")
        self.change(task, state, reason, attempt_id=Path(task["run_dir"]).parent.name)

    def runner_state(self, task):
        run_dir = Path(task["run_dir"])
        state = read_record(run_dir / "state.json")
        if state is not None:
            pid = task["attempt"].get("runner_pid")
            if not isinstance(state, dict) or (pid is not None and state.get("runnerPid") != pid):
                raise ValueError("runner PID changed")
        else:
            # Outcomes are published before the batch summary. Use only the
            # worker IDs pinned at dispatch, never a possibly edited source plan.
            try:
                found = {path.name for path in (run_dir / "workers").iterdir()}
            except FileNotFoundError:
                return None
            attempt = task["attempt"]
            planned = attempt.get("worker_ids", attempt.get("worker_snapshots", ()))
            if found.difference(planned):
                raise UnconfirmedWorkerResult("unidentified worker results")
            state = {"status": "interrupted", "workers": {key: {} for key in planned}}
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
        if state is None:
            result = "interrupted"
        else:
            run_dir = Path(task["run_dir"])
            status = state["status"]
            unfinished = status in ("running", "interrupted")
            pinned = task["attempt"].get("worker_ids")
            if not unfinished and status != "stopped" and pinned and set(pinned).difference(state["workers"]):
                # A final summary must account for every worker the dispatch pinned.
                raise ValueError("final state lacks workers of the dispatched plan")
            if unfinished:
                for key in task["attempt"].get("worker_ids", ()):
                    state["workers"].setdefault(key, {})
            # Reuse the exact outcomes that determined the result for the receipts.
            outcomes = []
            for worker_id, worker in state["workers"].items():
                if not alethe.ID_PATTERN.fullmatch(worker_id):
                    raise ValueError("invalid worker ID")
                folder = run_dir / "workers" / worker_id
                try:
                    outcome = read_record(folder / "outcome.json")
                    if outcome is not None and (not isinstance(outcome, dict)
                                                or outcome.get("status") not in TERMINAL_WORKER
                                                or outcome.get("id", worker_id) != worker_id):
                        raise ValueError("invalid worker outcome")
                except (OSError, ValueError, RecursionError):
                    if status == "interrupted" or (worker.get("status") not in TERMINAL_WORKER and status == "running"):
                        # Without an authoritative result, keep the reservation rather than retry.
                        raise UnconfirmedWorkerResult("worker result unavailable")
                    outcome = {"_outcome_error": True}
                if outcome:
                    state["workers"][worker_id] = {**worker, **outcome}
                elif unfinished:
                    # A handoff is evidence of work, never an authorization to
                    # release dependents or to repeat the worker.
                    if (status == "interrupted" and worker.get("status") in TERMINAL_WORKER
                            or entry_present(folder / "result.md") or entry_present(folder / "outcome.json")):
                        raise UnconfirmedWorkerResult("worker result awaiting confirmation")
                outcomes.append(state["workers"][worker_id])
            if status == "stopped":
                result = "skipped"
            elif outcomes and all(item.get("status") in TERMINAL_WORKER for item in outcomes):
                result = finished_state(outcomes)
                if result == "failed" and stopped_by_system(outcomes, status):
                    result = "interrupted"
                if result == "quota" and any(item["status"] == "succeeded" for item in outcomes):
                    raise ValueError("conflicting success and quota outcomes")
            elif unfinished:
                if any(item.get("status") in TERMINAL_WORKER for item in outcomes):
                    raise UnconfirmedWorkerResult("partial worker results require review before retry")
                result = "interrupted"
            else:
                result = {"done": "succeeded", "partial": "failed", "failed": "failed"}[status]
        return result

    def dispatch(self, task, profile, selection, launch, account):
        overrides = {}
        if "conductor" in task:
            try:
                sid, estimate, overrides = conductor().reserve(self, task, profile, account)
            except (KeyError, TypeError, OSError, ValueError, subprocess.SubprocessError) as exc:
                self.change(task, "blocked", str(exc) if type(exc) is ValueError else "authorization unavailable")
                return
        attempt_dir = self.directory / "runs" / uuid.uuid4().hex
        run_dir = attempt_dir / "run"
        plan = attempt_dir / "plan.json"
        try:
            running = (other for other in self.tasks.values() if other["state"] == "running"
                       and other.get("kind") != "gate")
            prepared = prepare_plan(task, plan, running, reserve=account == RESERVE_LABEL)
            if prepared is None:
                self.change(task, task["state"], "worktree already reserved by another writer")
                return
            worktrees, workers = prepared
        except ReservePlanError:
            self.change(task, "failed", "plan not allowed on reserve")
            return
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
        worker_ids = [key for key, _ in plan_workers(workers)]
        task.update(run_dir=str(run_dir), attempts=task["attempts"] + 1,
                    attempt={"reserved_at": alethe.now_iso(), "profile": label, "quota_before": before,
                             "account": account, "worker_ids": worker_ids,
                             "quota_error": selection.get("quota_error"),
                             **restart_baseline(attempt_dir.name), "cleanup": "dispatching", "worktrees": worktrees},
                    state="running", reason=None)
        if "conductor" in task:
            task["reservation"] = estimate
            task["attempt"].update(executor=sid, plan_hash=hashlib.sha256(plan.read_bytes()).hexdigest())
        self.save()
        started = time.monotonic()
        error = None
        try:
            with scoped_environment(overrides):
                launch(plan, run_dir, profile)
        except (OSError, ValueError, alethe.PlanError) as failure:
            error = failure
            task["attempt"]["cleanup"] = "unconfirmed"
        else:
            # Authorize the waiting supervisor and record the dispatch atomically.
            task["attempt"]["cleanup"] = "pending"
        self.event(task, "dispatch", attempt=task["attempts"], attempt_id=attempt_dir.name,
                   profile=label, quota_before=before, cost=task.get("cost", "small"), selection=selection)
        if error is not None:
            if not isinstance(error, alethe.PlanError) or run_dir.exists():
                self.hold(task, "runner launch unconfirmed")
                return
            task["attempt"]["cleanup"] = "not_started"
            if "at or past the" in str(error):
                self.finish_attempt(task, "quota", duration=time.monotonic() - started)
            else:
                self.finish_attempt(task, "failed", duration=time.monotonic() - started,
                                    reason="runner did not start")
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

    def select_reserve(self, task, cost, now, busy, quota_blocked, samples, labels, original_reason):
        try:
            reserve = reserve_account(self.directory, labels)
        except (OSError, ValueError, RuntimeError):
            return None, "reserve.json invalid"
        if reserve is None:
            return None, None
        profile, floor = reserve
        usable = main_weekly_usable(labels, samples, now, cost)
        demand = reserve_demand(self.tasks, task, cost)
        if usable >= demand:
            return None, "reserve waiting: main accounts have quota"
        if (any(other["state"] == "running" and (other.get("attempt") or {}).get("account") == RESERVE_LABEL
                for other in self.tasks.values()) or any(same_profile(profile, item) for item in busy)):
            return None, "reserve busy"
        retry = self.data.get("quota_backoff", {}).get("codex-" + profile_key(profile)[:16])
        retry_until = alethe.timestamp(retry["until"]) if isinstance(retry, dict) and retry.get("until") else None
        if retry_until is not None and retry_until > now:
            return None, "reserve quota until " + retry["until"]
        if any(same_profile(profile, item) for item in quota_blocked):
            return None, "reserve quota until " + (retry["until"] if isinstance(retry, dict) and retry.get("until") else "reset")
        cached = self.data.get("reserve_quota")
        cached_retry = self.data.get("reserve_quota_retry")
        if isinstance(cached, dict) and isinstance(cached_retry, dict):
            at = alethe.timestamp(cached.get("at"))
            until = alethe.timestamp(cached_retry.get("until"))
            if (at is not None and until is not None and isinstance(cached_retry.get("reason"), str)
                    and at <= now < min(until, at + dt.timedelta(minutes=RESERVE_RETRY_MAX_MINUTES))):
                return None, cached_retry["reason"]
        try:
            sample = official_windows(profile)
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            sample = {}
        if current_reserve_floor(self.directory, profile) != floor:
            return None, "reserve disabled or changed"
        now = dt.datetime.now(dt.timezone.utc)
        windows, reason, reset = assess_reserve_quota(sample, now, cost, floor)
        self.data["reserve_quota"] = {"at": now.isoformat(), "windows": serialize_windows(sample)}
        if reason is not None:
            retry_at = reserve_retry_until(now, reset)
            self.data["reserve_quota_retry"] = {"until": retry_at.isoformat(), "reason": reason}
            self.save()
            return None, reason
        self.data.pop("reserve_quota_retry", None)
        self.save()
        selection = {
            "candidate": None,
            "reason": "reserve authorized and main accounts below demand",
            "windows": windows,
            "other_rejections": list(dict.fromkeys(original_reason.split("; "))) if original_reason else [],
            "reserve": {"usable_percent": usable, "demand_percent": demand},
        }
        return (profile, selection), None

    def tick(self, launch=detach, probe=windows_process_birth, *, gate_allowlist=None, gates_only=False):
        check_runtime(self.directory)
        if not gates_only and self.data.get("grants"):
            conductor().service_delegation(self, SimpleNamespace(alethe=alethe, account_labels=account_labels))
        if gate_allowlist:
            self.remember_heavy_lock(gate_allowlist)
        self.recover_gate_lease()
        # Stable: tasks the account ran out on go behind the rest, the latest return last.
        initial_tasks = sorted(self.tasks.values(), key=lambda task: (
            -task.get("conductor", {}).get("priority", 0), task.get("quota_return_seq", 0)))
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
            blockers = [dep["id"] for dep in deps if dep["state"] in ("failed", "timeout", "blocked", "skipped", "cancelled")
                        or dep["state"] == "interrupted" and dep["attempts"] >= dep["max_attempts"]]
            if blockers:
                self.change(task, "blocked", "dependencies: " + ", ".join(blockers))
                continue
            pending = "interrupted" if task["retry_from"] else "queued"
            if not all(dep["state"] == "succeeded" for dep in deps) or not admitted(task):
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
            try:
                labels = account_labels(self.directory)
            except (OSError, ValueError, RuntimeError):
                self.change(task, "blocked", "accounts.json invalid or unreadable")
                continue
            while True:
                choice, reason = select_profile(task, cost, now, busy, quota_blocked, samples,
                                                self.data.get("quota_backoff", {}), labels)
                if choice is None:
                    config_state = {UNMAPPED: "blocked", "invalid CODEX_HOME": "failed"}.get(reason)
                    if config_state:
                        self.change(task, config_state, reason)
                        break
                    reserve_choice = None
                    if task.get("reserve") is True and labels is not None:
                        reserve_choice, reserve_reason = self.select_reserve(
                            task, cost, now, busy, quota_blocked, samples, labels, reason,
                        )
                        if reserve_reason:
                            reason = f"{reason}; {reserve_reason}"
                    if reserve_choice is None:
                        self.change(task, pending, reason)
                        break
                    profile, selection = reserve_choice
                    account = RESERVE_LABEL
                else:
                    profile, selection = choice
                    account = labels[profile] if labels is not None else collection_failed("accounts.json missing")
                self.dispatch(task, profile, selection, launch, account)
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
    check_runtime(directory)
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
    add.add_argument("--reserve", action="store_true")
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
    commands.add_parser("report")
    prepare = commands.add_parser("prepare")
    prepare.add_argument("id")
    prepare.add_argument("output", type=Path)
    for name in ("project", "tier", "requester", "approver"):
        prepare.add_argument("--" + name, required=True)
    prepare.add_argument("--brief", required=True, type=Path)
    prepare.add_argument("--priority", type=int, default=0)
    prepare.add_argument("--context", action="append", default=[])
    prepare.add_argument("--depends-on", action="append", default=[])
    track = commands.add_parser("track")
    track.add_argument("id")
    track.add_argument("--after", type=int, default=0)
    commands.add_parser("submit").add_argument("request", type=Path)
    authorize = commands.add_parser("authorize-local")
    authorize.add_argument("id")
    authorize.add_argument("--project", required=True)
    authorize.add_argument("--workflow", required=True)
    authorize.add_argument("--chat-ref", required=True)
    authorize.add_argument("--brief", type=Path)
    commands.add_parser("projects")
    commands.add_parser("revoke-local").add_argument("id")
    commands.add_parser("notifications").add_argument("--after", type=int, default=0)
    commands.add_parser("snapshot").add_argument("destination", type=Path)
    commands.add_parser("receipts").add_argument("id")
    commands.add_parser("balance").add_argument("--project")
    commands.add_parser("install-schedule").add_argument("--apply", action="store_true")
    commands.add_parser("remove-schedule")
    args = parser.parse_args()
    directory = args.dir.resolve()
    try:
        if args.command in ("tick", "recover") and os.name != "nt":
            raise ValueError(f"{args.command} requires Windows")
        if args.command == "install-schedule" and not args.apply:
            print(schedule(directory, args.command, gate_allowlist=args.gate_allowlist))
            return 0
        if args.command in ("tick", "install-schedule", "add-gate", "recover") and os.environ.get(alethe.WORKER_ENV_FLAG):
            raise ValueError("an Alethe worker cannot start or schedule ticks or add gates")
        if args.command == "prepare":
            print(json.dumps(conductor().prepare(directory, args)))
            return 0
        if args.command == "projects":
            config = conductor().parse(conductor().read(directory / "conductor.json"))
            print(json.dumps({key: dict(aliases=project.get("aliases", []), cwd=project["cwd"],
                                       workflows=list(project.get("windows_missions", {})))
                              for key, project in config["projects"].items()}))
            return 0
        if args.command == "track":
            print(json.dumps(conductor().track(Queue(directory, read_only=True).tasks, args.id, args.after)))
            return 0
        if args.command == "snapshot":
            print(json.dumps(conductor().snapshot(directory, args.destination)))
            return 0
        if args.command == "receipts":
            task = Queue(directory, read_only=True).tasks[args.id]
            events = conductor().unique_events(task) if "conductor" in task else task["history"]
            for event in events:
                for receipt in event.get("worker_receipts", []):
                    print(json.dumps(dict(receipt, estimate=event.get("estimate"))))
            return 0
        if args.command in ("notifications", "balance"):
            tasks = Queue(directory, read_only=True).tasks
            module = conductor()
            print(json.dumps(module.notifications(tasks, args.after) if args.command == "notifications"
                             else module.balance(tasks, args.project)))
            return 0
        if args.command in ("submit", "authorize-local", "revoke-local") and os.environ.get(alethe.WORKER_ENV_FLAG):
            raise ValueError("workers cannot admit missions")
        with queue_lock(directory, timeout=SUPERVISOR_LOCK_TIMEOUT if args.command in ("submit", "authorize-local", "revoke-local", "add", "add-gate") else None):
            if args.command in ("install-schedule", "remove-schedule"):
                print(schedule(directory, args.command, getattr(args, "apply", False),
                               gate_allowlist=args.gate_allowlist))
                return 0
            queue = Queue(directory, read_only=args.command == "report")
            if args.command == "submit":
                submit_signed(queue, args.request)
            elif args.command == "authorize-local":
                api = SimpleNamespace(alethe=alethe, account_labels=account_labels)
                print(json.dumps(conductor().authorize_local(queue, args, api)))
            elif args.command == "revoke-local":
                conductor().revoke_local(queue, args.id)
            elif args.command == "add":
                if entry_present(directory / "conductor.json"):
                    raise ValueError("signed submission required")
                queue.add(args.id, args.plan, args.codex_home, args.checkpoint, args.depends_on,
                          args.heavy, args.authorized, args.max_attempts, args.cost, args.reserve)
            elif args.command == "add-gate":
                queue.add_gate(args.id, args.gate, args.gate_allowlist, args.depends_on, args.authorized)
            elif args.command in ("block", "unblock"):
                queue.block(args.id, args.command == "block")
            elif args.command == "recover":
                queue.recover(args.id, args.attempt)
            elif args.command == "report":
                print(report(queue.tasks))
            elif args.command == "tick":
                if args.gates_only and not args.gate_allowlist:
                    raise ValueError("operator gate allowlist required")
                require_base_python(args.gate_allowlist)
                queue.tick(gate_allowlist=args.gate_allowlist,
                           gates_only=args.gates_only or args.gate_allowlist is not None)
            else:
                output = queue.data
                if args.schedule:
                    output = {**output, "schedule": schedule(directory, "status")}
                print(json.dumps(output, indent=2))
    except KeyboardInterrupt:
        return 130
    except (OSError, ValueError, KeyError, TypeError, AttributeError, ImportError, RuntimeError, ET.ParseError, subprocess.SubprocessError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    if len(sys.argv) == 5 and sys.argv[1] == "_supervise":
        sys.exit(run_plan_process("_supervise", Path(sys.argv[2]), Path(sys.argv[3]), int(sys.argv[4])))
    if len(sys.argv) == 4 and sys.argv[1] in ("_guard", "_runner"):
        sys.exit(run_plan_process(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])))
    sys.exit(main())
