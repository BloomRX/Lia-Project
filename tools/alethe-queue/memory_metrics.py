"""Read-only Windows counters. Nothing here supplies process control or recovery proof."""

from collections import Counter, defaultdict
import ctypes as ct
from ctypes import wintypes as win
import datetime as dt
import json
import os
from pathlib import Path
import re
import struct
import subprocess
from typing import NamedTuple


MIB = 1024 ** 2


class PerformanceInfo(ct.Structure):
    _fields_ = [("size", win.DWORD), ("commit", ct.c_size_t), ("limit", ct.c_size_t),
                ("peak", ct.c_size_t), ("total", ct.c_size_t), ("available", ct.c_size_t),
                ("cache_and_kernel", ct.c_size_t * 4), ("page_size", ct.c_size_t),
                ("counts", win.DWORD * 3)]


def system_memory():
    result = dict(available_mib=None, committed_mib=None, commit_limit_mib=None)
    if os.name != "nt":
        return result

    try:
        info = PerformanceInfo(size=ct.sizeof(PerformanceInfo))
        if ct.WinDLL("psapi").GetPerformanceInfo(ct.byref(info), info.size) and info.page_size:
            result.update(available_mib=info.available * info.page_size // MIB,
                          committed_mib=info.commit * info.page_size // MIB,
                          commit_limit_mib=info.limit * info.page_size // MIB)
    except (OSError, AttributeError):
        pass
    return result


class Process(NamedTuple):
    pid: int
    parent: int
    birth: int
    name: str
    private: int
    private_ws: int
    handles: int


def process_buffer():
    query = ct.WinDLL("ntdll").NtQuerySystemInformation
    size = win.ULONG()
    capacity = MIB
    while capacity <= 64 * MIB:
        buffer = ct.create_string_buffer(capacity)
        status = query(5, buffer, capacity, ct.byref(size))  # SystemProcessInformation
        if status == 0 and 0 < size.value <= capacity:
            return buffer, size.value
        if (status & 0xffffffff) != 0xc0000004:  # STATUS_INFO_LENGTH_MISMATCH
            raise OSError("Windows process information unavailable")
        capacity = max(capacity * 2, size.value)
    raise OSError("Windows process snapshot too large")


def processes():
    # Native SYSTEM_PROCESS_INFORMATION through PrivatePageCount. WorkingSetPrivateSize
    # is resident private memory in bytes. WorkingSetSize would count shared pages repeatedly.
    header = struct.Struct("@I4xq16xq16xH2xPlPPII3PI9P")
    buffer, size = process_buffer()
    base = ct.addressof(buffer)
    offset = 0
    rows = {}
    while True:
        if offset + header.size > size:
            raise ValueError("short process record")
        step, ws, birth, length, address, _, pid, parent, handles, *rest = header.unpack_from(buffer, offset)
        if pid in rows or ws < 0 or (step and (step < header.size or step % ct.sizeof(ct.c_void_p))):
            raise ValueError("invalid process record")
        name = ""
        if length:
            if length % 2 or not base <= address <= base + size - length:
                raise ValueError("invalid image name")
            start = address - base
            name = buffer[start:start + length].decode("utf-16le", "replace").lower()
        rows[pid] = Process(pid, parent, birth, name.removesuffix(".exe"), rest[-1], ws, handles)
        if not step:
            break
        offset += step
    if os.getpid() not in rows or not rows[os.getpid()].handles:
        raise ValueError("unconfirmed process layout")
    return rows


def totals(rows):
    return {"processes": len(rows), "private_bytes": sum(p.private for p in rows),
            "private_working_set_bytes": sum(p.private_ws for p in rows),
            "handles": sum(p.handles for p in rows)}


def job_pids(handle):
    query = ct.WinDLL("kernel32", use_last_error=True).QueryInformationJobObject
    query.argtypes = [win.HANDLE, ct.c_int, ct.c_void_p, win.DWORD, ct.c_void_p]
    capacity = 64
    while capacity <= 65536:
        buffer = ct.create_string_buffer(8 + capacity * ct.sizeof(ct.c_size_t))
        if query(handle, 3, buffer, len(buffer), None):  # JobObjectBasicProcessIdList
            assigned, count = struct.unpack_from("@II", buffer)
            if assigned == count <= capacity:
                return set(struct.unpack_from(f"@{count}P", buffer, 8))
        elif ct.get_last_error() != 234:  # ERROR_MORE_DATA
            raise ct.WinError(ct.get_last_error())
        capacity *= 2
    raise OSError("incomplete Job PID list")


def endpoint_count(pids, tcp):
    """Count owning-PID rows only. Never export addresses, ports or peers."""
    api = ct.WinDLL("iphlpapi")
    query = api.GetExtendedTcpTable if tcp else api.GetExtendedUdpTable
    # AF_INET / AF_INET6. MIB_*ROW_OWNER_PID sizes and PID offsets in DWORDs.
    layouts = ((2, 6, 5), (23, 14, 13)) if tcp else ((2, 3, 2), (23, 6, 5))
    total = 0
    for family, stride, owner in layouts:
        size = win.DWORD()
        buffer = None
        for _ in range(4):
            status = query(buffer, ct.byref(size), False, family, 5 if tcp else 1, 0)
            if status == 0 and buffer is not None:
                count, = struct.unpack_from("<I", buffer)
                if (count * stride + 1) * 4 > len(buffer):
                    raise ValueError("short endpoint table")
                total += sum(struct.unpack_from("<I", buffer, (1 + i * stride + owner) * 4)[0] in pids
                             for i in range(count))
                break
            if status != 122 or not 0 < size.value <= 32 * MIB:
                raise OSError("endpoint table unavailable")
            buffer = ct.create_string_buffer(size.value)
        else:
            raise OSError("unstable endpoint table")
    return total


def hidden_hosts(pids):
    if not pids:
        return 0
    user = ct.WinDLL("user32")
    user.IsWindowVisible.argtypes = [win.HWND]
    user.GetWindowThreadProcessId.argtypes = [win.HWND, ct.POINTER(win.DWORD)]
    visible = set()

    @ct.WINFUNCTYPE(win.BOOL, win.HWND, win.LPARAM)
    def visit(window, _):
        pid = win.DWORD()
        if user.GetWindowThreadProcessId(window, ct.byref(pid)) and pid.value in pids and user.IsWindowVisible(window):
            visible.add(pid.value)
        return True

    user.EnumWindows.argtypes = [type(visit), win.LPARAM]
    if not user.EnumWindows(visit, 0):
        raise OSError("window enumeration unavailable")
    return len(pids - visible)


def optional(probe, *args, **kwargs):
    try:
        return probe(*args, **kwargs)
    except (OSError, ValueError, AttributeError, KeyError, OverflowError, MemoryError,
            struct.error, ct.ArgumentError, subprocess.SubprocessError):
        return None


def job_tree(handle, *, inspect=False, snapshot=processes):
    pids = job_pids(handle)
    rows = snapshot() if pids else {}
    result = totals([rows[pid] for pid in pids])
    if inspect:
        hosts = {pid for pid in pids if rows[pid].name in ("conhost", "openconsole")}
        result.update(console_hosts=len(hosts), hidden_console_hosts=optional(hidden_hosts, hosts),
                      tcp_endpoints=optional(endpoint_count, pids, True) if pids else 0,
                      udp_endpoints=optional(endpoint_count, pids, False) if pids else 0)
    if pids != job_pids(handle):
        return None  # A changing tree cannot safely be joined by PID.
    return result


def named_tree(name, snapshot):
    # Query access only. A name can be reused and is never authority to terminate.
    kernel = ct.WinDLL("kernel32")
    kernel.OpenJobObjectW.argtypes = [win.DWORD, win.BOOL, win.LPCWSTR]
    kernel.OpenJobObjectW.restype = win.HANDLE
    handle = kernel.OpenJobObjectW(4, False, name)
    if not handle:
        return None
    try:
        return job_tree(handle, snapshot=snapshot)
    finally:
        kernel.CloseHandle(win.HANDLE(handle))


def record(folder, event, **values):
    if folder is None:
        return
    row = {"at": dt.datetime.now(dt.timezone.utc).isoformat(), "event": event, **system_memory(), **values}
    try:
        path = folder / "memory.jsonl"
        if path.is_symlink():
            return
        with path.open("ab") as stream:
            info = os.fstat(stream.fileno())
            if info.st_nlink != 1 or not os.path.samestat(info, path.lstat()):
                return
            stream.write((json.dumps(row, separators=(",", ":")) + "\n").encode("ascii"))
    except OSError:
        pass  # Optional diagnostics must never prevent draining or lease release.


def record_job(folder, job, event, *, inspect=False):
    if folder is not None:
        tree = optional(job_tree, job.handle, inspect=inspect)
        token = folder.name
        if folder.parent.name != "runs" or not re.fullmatch(r"[0-9a-f]{32}", token) or token == "0" * 32:
            token = None
        record(folder, event, attempt_id=token, tree=tree)


FAMILIES = {
    "Claude": ("claude", "claude-code"),
    "Codex": ("codex", "codex-cli", "codex-windows-sandbox"),
    "Node": ("node", "nodejs"),
    "Python": ("python", "pythonw", "py"),
    "Electron/Chromium/webview2": ("electron", "chrome", "chromium", "msedge", "msedgewebview2"),
    "PowerShell": ("powershell", "pwsh", "powershell_ise"),
    "Unreal/MSVC": ("unrealeditor", "unrealeditor-cmd", "unrealbuildtool", "shadercompileworker",
                    "unrealheadertool", "ue4editor", "cl", "link", "msbuild", "mspdbsrv", "c1xx"),
}
CATEGORY = {name: family for family, names in FAMILIES.items() for name in names}


def ancestors(rows, pid):
    seen = set()
    while pid in rows and pid not in seen and pid:
        seen.add(pid)
        yield pid
        parent = rows[pid].parent
        if parent not in rows or not 0 < rows[parent].birth <= rows[pid].birth:
            break  # Stale parent PID, or no trustworthy creation time.
        pid = parent


def group_processes(rows):
    names = defaultdict(list)
    trees = defaultdict(list)
    for process in rows.values():
        if process.name not in CATEGORY:
            continue
        names[process.name].append(process)
        root = process.pid
        for pid in ancestors(rows, root):
            if rows[pid].name in CATEGORY:
                root = pid
        trees[root].append(process)
    return {
        "categories": {family: {"by_name": {name: totals(names[name]) for name in images if name in names},
                                **totals([p for name in images for p in names.get(name, [])])}
                       for family, images in FAMILIES.items()},
        "by_tree": [{"root_pid": pid, "root_name": rows[pid].name,
                     "private_bytes_by_category": private_by_family(group), **totals(group)}
                    for pid, group in sorted(trees.items())],
    }


def private_by_family(group):
    sizes = Counter()
    for process in group:
        sizes[CATEGORY[process.name]] += process.private
    return dict(sizes)


# WMI filters on the host. Only numeric query indexes and PIDs cross the boundary.
MCP_COMMANDS = ("@playwright/mcp", "chrome-devtools-mcp", "context7-mcp", "mcp-remote",
                "server-filesystem", "server-sequential-thinking", "server-memory",
                "mcp-server-git", "mcp-server-fetch", "mcp-server-time", "mcp-server-sqlite",
                "mcp-server.js", "mcp_server.py", "mcp.js", "mcp.py", "mcp-stdio",
                "mcp-server", "mcp_server", "mcp serve", "mcp start")


def mcp_matches(commands):
    queries = []
    for command in commands:
        literal = command.replace("_", "[_]").replace("/", r"[/\\]")
        # Match a command, package or module, not e.g. the mcp_servers config switch.
        prefix = r"""%[ "/\\]"""
        suffix = r"""[ "/\\@.]%"""
        queries.append("SELECT ProcessId FROM Win32_Process WHERE "
                       f"(CommandLine LIKE '{prefix}{literal}' OR CommandLine LIKE '{prefix}{literal}{suffix}')")
    script = (
        "$ErrorActionPreference='Stop';"
        "$q=[Console]::In.ReadToEnd().Split([char]10);"
        "try{for($i=0;$i -lt $q.Count;$i++){"
        "foreach($p in (Get-CimInstance -Query $q[$i] -OperationTimeoutSec 3)){"
        "if($null -ne $p){[Console]::WriteLine(('{0} {1}' -f $i,$p.ProcessId))}}}}"
        "catch [Microsoft.Management.Infrastructure.CimException]{if([int]$_.Exception.StatusCode -eq 2){exit 13};exit 1}"
    )
    shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    result = subprocess.run([str(shell), "-NoProfile", "-NonInteractive", "-Command", script],
                            input="\n".join(queries).encode("ascii"), stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW,
                            timeout=10, check=True)
    matches = {}
    for line in result.stdout.splitlines():
        index, pid = map(int, line.split())
        if not 0 <= index < len(commands):
            raise ValueError("invalid MCP query index")
        matches.setdefault(pid, commands[index])
    return matches


def mcp_counts(rows, matches):
    # Ignore wrappers such as npm/uvx if a child hosts the same server.
    commands = {pid: label for pid, label in (matches or {}).items() if pid in rows}
    for pid, p in rows.items():
        if re.fullmatch(r"(?:mcp[-_][a-z0-9_-]+|[a-z0-9_-]+[-_]mcp)", p.name):
            commands.setdefault(pid, p.name)
    wrappers = {parent for pid, label in commands.items() for parent in ancestors(rows, pid)
                if pid != parent and commands.get(parent) == label}
    counts = Counter(label for pid, label in commands.items() if pid not in wrappers)
    return {"command_filter_available": matches is not None,
            "by_command": {key: {"instances": count, "duplicates": count - 1}
                           for key, count in sorted(counts.items())},
            "duplicates": sum(count - 1 for count in counts.values()) if matches is not None else None}


def report(extra_commands):
    if os.name != "nt":
        raise ValueError("memoria requires Windows")
    if any(not re.fullmatch(r"[A-Za-z0-9@./_-]{2,80}", name) for name in extra_commands):
        raise ValueError("invalid MCP command name")
    rows = processes()
    result = {**system_memory(), **group_processes(rows)}
    commands = tuple(dict.fromkeys([*extra_commands, *MCP_COMMANDS]))
    result["mcp"] = mcp_counts(rows, optional(mcp_matches, commands))
    return result
