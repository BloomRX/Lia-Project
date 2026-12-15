import datetime as dt
from contextlib import ExitStack, contextmanager, redirect_stderr, redirect_stdout
from fnmatch import fnmatchcase
import importlib.util
from io import StringIO
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
from threading import Thread
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import uuid
import xml.etree.ElementTree as ET


SCRIPT = Path(__file__).with_name("queue.py")
spec = importlib.util.spec_from_file_location("alethe_queue", SCRIPT)
queue = importlib.util.module_from_spec(spec)
spec.loader.exec_module(queue)


def system_event(record_id, source="Kernel-Boot", event_id=27, data=""):
    return (f"<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'>"
            f"<System><Provider Name='Microsoft-Windows-{source}'/><EventID>{event_id}</EventID>"
            f"<EventRecordID>{record_id}</EventRecordID><Channel>System</Channel></System>"
            f"<EventData>{data}</EventData></Event>")


def clock_change(record_id, old, new):
    return system_event(record_id, "Kernel-General", 1,
                        f"<Data Name='NewTime'>2024-01-01T{new}Z</Data>"
                        f"<Data Name='OldTime'>2024-01-01T{old}Z</Data>")


def system_log(*events):
    xml = "<Events>" + "".join(events) + "</Events>"
    return subprocess.CompletedProcess([], 0, xml.encode("utf-16"), b"")


@contextmanager
def simulated_restart():
    with (patch.object(queue, "boot_id", return_value=queue.boot_id() + 1),
          patch.object(queue, "windows_boot_time", return_value=queue.reservation_filetime(
              "2100-01-01T00:00:00Z"))):
        yield


class FakeRunner:
    def __init__(self):
        self.births = {}
        self.calls = []

    def launch(self, plan, run_dir, profile):
        pid = 100 + len(self.calls)
        self.births[pid] = int((dt.datetime.now(dt.timezone.utc) -
                                dt.datetime(1601, 1, 1, tzinfo=dt.timezone.utc)).total_seconds() * 10_000_000)
        self.calls.append((plan, run_dir, profile, pid))
        queue.alethe.atomic_write_json(run_dir.parent / "runner.json", {
            "attempt_id": run_dir.parent.name, "pid": pid, "birth": self.births[pid],
        })
        queue.alethe.atomic_write_json(run_dir / "state.json", {
            "runnerPid": pid, "startedAt": queue.alethe.now_iso(),
            "status": "running", "workers": {w["id"]: {"status": "running"}
                                            for w in queue.read_record(plan)["workers"]},
        })

    def drained(self, call):
        path = self.calls[call][1].parent / "runner.json"
        queue.alethe.atomic_write_json(path, {**queue.read_record(path), "job_empty": True})

    def finish(self, call, status, failure_kind=None):
        _, run_dir, _, pid = self.calls[call]
        self.births.pop(pid)
        state = queue.read_record(run_dir / "state.json")
        for worker in state["workers"]:
            queue.alethe.atomic_write_json(run_dir / "workers" / worker / "outcome.json", {
                "id": worker, "status": status, "failureKind": failure_kind,
            })
        state["status"] = "done" if status == "succeeded" else "failed"
        started = queue.alethe.timestamp(state["startedAt"])
        state["finishedAt"] = (started + dt.timedelta(seconds=2.5)).isoformat()
        queue.alethe.atomic_write_json(run_dir / "state.json", state)
        self.drained(call)


class QueueTest(unittest.TestCase):
    def setUp(self):
        scratch = SCRIPT.parent / ".tmp"
        scratch.mkdir(exist_ok=True)
        # Python 3.13+ gives tempfile.mkdtemp a Windows DACL that can exclude the sandbox.
        self.root = scratch / uuid.uuid4().hex
        self.root.mkdir()
        self.addCleanup(shutil.rmtree, self.root)
        self.directory = self.root / "queue"
        self.plan = self.root / "plan.json"
        self.checkpoint = self.root / "checkpoint.md"
        self.plan.write_text(json.dumps({"version": 1, "workers": [{
            "id": "worker", "cwd": ".", "taskFile": "brief.md", "provider": "codex",
            "mode": "write", "isolate": True,
        }]}), encoding="utf-8")
        (self.root / "brief.md").write_text("Original brief.", encoding="utf-8")
        self.runner = FakeRunner()
        resources = ExitStack()
        self.addCleanup(resources.close)
        self.cpu_count = resources.enter_context(patch.object(queue.os, "cpu_count", return_value=8))
        self.memory = resources.enter_context(patch.object(queue, "available_memory_mib", return_value=8192))

    def add(self, name, profile="profile-a", *, authorized=True, **kwargs):
        homes = [str(self.root / item) for item in profile] if isinstance(profile, list) else str(self.root / profile)
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).add(name, self.plan, homes,
                                            self.checkpoint, authorized=authorized, **kwargs)

    def tick(self, **kwargs):
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(self.runner.launch, self.runner.births.get, **kwargs)

    def memory_rows(self, directory):
        return [json.loads(line) for line in (directory / "memory.jsonl").read_text().splitlines()]

    @unittest.skipUnless(os.name == "nt", "Windows gate wait")
    def test_gate_deadline_after_active_sample(self):
        import _winapi

        def wait(handle, milliseconds):
            nonlocal now
            until = now + milliseconds / 1000
            if until >= finish:
                now = max(now, finish)
                return _winapi.WAIT_OBJECT_0
            now = until
            return _winapi.WAIT_TIMEOUT

        def sample(folder, job, event):
            nonlocal now
            if event == "active":
                now += duration

        for timeout, duration, finish, expired in [
            (2, 1.2, 2.1, True),
            (2, 0.5, 1.9, False),
            (64, 2, 63.5, False),  # At 63 s another two-second sample would overrun.
        ]:
            gate = {"argv": [], "cwd": ".", "timeout_seconds": timeout}
            now = 0
            with (self.subTest(duration=duration),
                  patch.object(queue, "WindowsJob"),
                  patch.object(queue, "create_windows_gate_process"),
                  patch.object(queue, "drain_observed_job") as drain,
                  patch.object(queue, "time", SimpleNamespace(monotonic=lambda: now)),
                  patch.object(queue.metrics, "record_job", side_effect=sample),
                  patch.object(_winapi, "WaitForSingleObject", side_effect=wait),
                  patch.object(_winapi, "GetExitCodeProcess", return_value=0),
                  patch.object(_winapi, "CloseHandle")):
                self.assertEqual(queue.run_gate(gate, None, Mock(), metrics_dir=self.root), (0, expired))
                drain.assert_called_once()

    def test_memory_tick_and_receipt_keep_aggregate_metrics_only(self):
        self.add("A")
        self.tick()
        token = queue.Queue.attempt_token(self.tasks()["A"])
        with patch.object(queue.metrics, "named_tree", side_effect=PermissionError):
            self.tick()
        self.runner.finish(0, "succeeded")
        self.tick()
        self.tick()
        ticks = self.memory_rows(self.directory)
        self.assertEqual(len(ticks), 4)
        self.assertFalse(ticks[0]["attempts"])
        self.assertEqual(ticks[1]["attempts"], {token: None})
        self.assertFalse(ticks[-1]["attempts"])
        for event in self.events():
            self.assertIn("available_mib", event["memory"])
            self.assertIn("committed_mib", event["memory"])
        self.assertEqual(self.receipts("A")[0]["memory"]["tree"], queue.metrics.totals([]))
        self.assertNotIn(str(self.root), json.dumps(ticks))

    def test_memory_tick_omits_invalid_run_directories(self):
        self.add("A")
        self.add_gate(self.gate_policy("pass"))
        journal = queue.Queue(self.directory)
        runs = self.directory / "runs"
        token = uuid.uuid4().hex
        for task in journal.tasks.values():
            task["state"] = "running"
        for plan, gate in (
            (runs / "private-plan" / "run", runs / "private-gate"),
            (runs / token / "wrong", self.root / token),
            (runs / ("0" * 32) / "run", runs / ("0" * 32)),
            (42, ["private-gate"]),
        ):
            journal.tasks["A"]["run_dir"] = str(plan) if isinstance(plan, Path) else plan
            journal.tasks["G"]["run_dir"] = str(gate) if isinstance(gate, Path) else gate
            journal.record_tick()
            self.assertEqual(self.memory_rows(self.directory)[-1]["attempts"], {})
        journal.tasks["G"]["run_dir"] = str(runs / token)
        journal.record_tick()
        self.assertEqual(self.memory_rows(self.directory)[-1]["attempts"], {token: None})
        self.assertNotIn("private-", (self.directory / "memory.jsonl").read_text())

    def test_memory_pressure_defers_heavy_plan_and_gate_once_with_no_reservation(self):
        self.add("A", heavy=True)
        policy = self.gate_policy("pass", heavy=True)
        self.add_gate(policy)
        self.add("B", "profile-b")
        self.memory.return_value = 2999
        with patch.dict(os.environ, {queue.HEAVY_MEMORY_ENV: "3000"}), redirect_stderr(StringIO()) as warnings:
            self.tick(gate_allowlist=policy)
            self.tick(gate_allowlist=policy)
            for key in ("A", "G"):
                task = self.tasks()[key]
                self.assertEqual((task["state"], task["attempts"]), ("queued", 0))
                self.assertEqual(task["history"][-1]["minimum_mib"], 3000)
                self.assertEqual(task["history"][-1]["warning"], "low_memory")
            self.assertEqual(warnings.getvalue().count("deferred"), 2)
            self.assertFalse((self.directory / "heavy.lock").exists())
            self.assertEqual(self.tasks()["B"]["state"], "running")
            self.memory.return_value = 3000
            self.tick()
            self.assertEqual(self.tasks()["A"]["state"], "running")

    @patch.dict(os.environ, {queue.HEAVY_MEMORY_ENV: "2048"})
    def test_memory_pressure_bounded_wait_and_exclusive_dispatch(self):
        self.memory.return_value = 1800
        self.add("A", heavy=True, cost="large")
        self.add("B", "profile-b", depends_on=["A"])
        self.add("C", "profile-c", heavy=True)
        with redirect_stderr(StringIO()):
            for _ in range(3):
                self.tick()
                self.assertFalse(self.runner.calls)
        self.add("D", "profile-d")
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "running")
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertEqual(self.tasks()["C"]["state"], "running")
        self.assertEqual(len(self.runner.calls), 2)
        self.runner.finish(1, "succeeded")
        self.tick()
        self.assertEqual(self.tasks()["B"]["state"], "running")
        self.assertEqual(self.tasks()["D"]["state"], "running")

    @patch.dict(os.environ, {queue.HEAVY_MEMORY_ENV: "2048"})
    def test_memory_pressure_preserves_hard_limits_and_waits_for_drain(self):
        self.memory.return_value = 1800
        self.add("A", "profile-a")
        self.add("B", "profile-b", cost="large")
        with redirect_stderr(StringIO()):
            for _ in range(4):
                self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.runner.finish(0, "succeeded")
        with patch.object(queue, "available_memory_mib", side_effect=[1800, 1535]):
            self.tick()
        self.assertEqual(self.tasks()["B"]["state"], "blocked")
        self.assertIn("1536 MiB", self.tasks()["B"]["reason"])
        self.assertEqual(self.tasks()["B"]["attempts"], 0)
        self.tick()
        self.assertEqual(self.tasks()["B"]["state"], "running")

    def test_large_plan_shares_heavy_lock_even_without_memory_pressure(self):
        self.add("A", cost="large")
        self.add("B", "profile-b", heavy=True)
        self.tick()
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.assertEqual(self.tasks()["B"]["reason"], "heavy slot busy")
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertEqual(self.tasks()["B"]["state"], "running")

    @patch.dict(os.environ, {queue.HEAVY_MEMORY_ENV: "2048"})
    def test_memory_pressure_gate_keeps_approved_minimum(self):
        policy = self.gate_policy("pass", heavy=True, min_memory_mib=1900)
        self.add_gate(policy)
        self.memory.return_value = 1800
        with redirect_stderr(StringIO()):
            for _ in range(4):
                self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["state"], "blocked")
        self.assertEqual(self.tasks()["G"]["attempts"], 0)
        self.memory.return_value = 1900
        self.add("B", depends_on=["G"])
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["state"], "succeeded")
        self.assertFalse(self.runner.calls)
        self.tick()
        self.assertEqual(self.tasks()["B"]["state"], "running")

    def test_memory_groups_disjoint_trees_pid_reuse_and_mcp_wrappers(self):
        metrics = queue.metrics
        rows = {p.pid: p for p in (
            metrics.Process(1, 0, 10, "claude", 30, 20, 4),
            metrics.Process(2, 1, 11, "node", 20, 10, 5),
            metrics.Process(3, 2, 11, "node", 10, 7, 2),
            metrics.Process(4, 1, 5, "node", 50, 9, 6),
            metrics.Process(5, 0, 20, "unrelated", 900, 500, 50),
        )}
        report = metrics.group_processes(rows)
        self.assertEqual(report["categories"]["Node"]["by_name"]["node"]["private_bytes"], 80)
        first, second = report["by_tree"]
        self.assertEqual((first["private_bytes"], first["private_working_set_bytes"], first["handles"]), (60, 37, 11))
        self.assertEqual(second["root_pid"], 4)
        self.assertNotIn("unrelated", json.dumps(report))
        mcp = metrics.mcp_counts(rows, {2: "mcp-a", 3: "mcp-a", 4: "mcp-a", 1: "mcp-b"})
        self.assertEqual(mcp["by_command"]["mcp-a"], {"instances": 2, "duplicates": 1})
        self.assertEqual(mcp["duplicates"], 1)

    @unittest.skipUnless(os.name == "nt", "native memory counters")
    def test_memoria_without_queue_never_projects_arguments(self):
        with (patch.object(sys, "argv", ["queue.py", "memoria"]),
              patch.object(subprocess, "run", side_effect=PermissionError) as run,
              redirect_stdout(StringIO()) as output):
            self.assertEqual(queue.main(), 0)
        result = json.loads(output.getvalue())
        self.assertGreater(result["committed_mib"], 0)
        self.assertGreater(result["categories"]["Python"]["private_working_set_bytes"], 0)
        self.assertFalse(result["mcp"]["command_filter_available"])
        self.assertIsNone(result["mcp"]["duplicates"])
        for query in run.call_args.kwargs["input"].splitlines():
            self.assertTrue(query.startswith(b"SELECT ProcessId FROM Win32_Process WHERE "))
        self.assertFalse(self.directory.exists())

    @unittest.skipUnless(os.name == "nt", "Windows WMI command filtering")
    def test_memory_mcp_queries_return_only_numeric_matches(self):
        metrics = queue.metrics
        response = subprocess.CompletedProcess([], 0, b"0 100\n0 200\n1 100\n")
        with patch.object(subprocess, "run", return_value=response) as run:
            self.assertEqual(metrics.mcp_matches(["mcp-extra", "mcp-other"]), {100: "mcp-extra", 200: "mcp-extra"})
        self.assertNotIn("mcp-extra", str(run.call_args.args))
        self.assertNotIn(b"SELECT CommandLine", run.call_args.kwargs["input"])
        with self.assertRaises(ValueError):
            metrics.report(["unsafe' OR CommandLine LIKE '%"])

    @unittest.skipUnless(os.name == "nt", "Windows WMI command filtering")
    def test_memory_wmi_counts_two_local_stand_ins(self):
        command = "synthetic-mcp-" + uuid.uuid4().hex
        with ExitStack() as children:
            for _ in range(2):
                child = children.enter_context(subprocess.Popen(
                    [sys.executable, "-I", "-B", "-c", "import sys; sys.stdin.read()", command],
                    stdin=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW))
                children.callback(child.stdin.close)
            try:
                matches = queue.metrics.mcp_matches([command])
            except subprocess.CalledProcessError as error:
                if error.returncode == 13:
                    self.skipTest("WMI access denied")
                raise
            result = queue.metrics.mcp_counts(queue.metrics.processes(), matches)
            self.assertEqual(result["by_command"][command], {"instances": 2, "duplicates": 1})

    def test_memory_missing_counters_never_prevent_job_drain(self):
        job = SimpleNamespace(handle=1)
        with (patch.object(queue.metrics, "job_pids", side_effect=PermissionError),
              patch.object(queue, "drain_windows_gate_job") as drain):
            queue.drain_observed_job(job, self.root)
            drain.assert_called_once_with(job)
        readings = self.memory_rows(self.root)
        self.assertEqual([row["tree"] for row in readings], [None, None])
        self.assertEqual([row["attempt_id"] for row in readings], [None, None])

    def gate_policy(self, script, *, heavy=False, timeout=30, lock=None, **options):
        self.cwd = self.root / "gate cwd"
        self.cwd.mkdir(exist_ok=True)
        policy = self.root / "gates.json"
        data = {"version": 1, "gates": {"check": {
            "argv": [sys.executable, "-I", "-B", "-c", script],
            "cwd": str(self.cwd), "heavy": heavy, "timeout_seconds": timeout, **options,
        }}}
        if lock is not None:
            data["heavy_lock"] = str(lock)
        policy.write_text(json.dumps(data), encoding="utf-8")
        return policy

    def add_gate(self, policy, *, authorized=True):
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).add_gate("G", "check", policy, authorized=authorized)

    def test_gate_runs_real_process_and_releases_dependent(self):
        heavy_lock = self.directory / "heavy.lock"
        script = (
            "from pathlib import Path; import sys; "
            f"assert Path({str(heavy_lock)!r}).is_file(); "
            "assert Path.cwd().name == 'gate cwd'; "
            "assert not sys.stdin.read(); "
            "print('gate stdout'); print('gate stderr', file=sys.stderr); "
            "with_marker = Path('ran'); assert not with_marker.exists(); with_marker.touch()"
        )
        policy = self.gate_policy(script, heavy=True)
        cli = [str(SCRIPT), "--dir", str(self.directory), "--gate-allowlist", str(policy),
               "add-gate", "G", "--gate", "check", "--authorized"]
        with patch.object(sys, "argv", cli), patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: "1"}):
            with redirect_stderr(StringIO()):
                self.assertEqual(queue.main(), 2)
            self.assertFalse(self.tasks())
            os.environ.pop(queue.alethe.WORKER_ENV_FLAG)
            self.assertEqual(queue.main(), 0)
        self.add("A", depends_on=["G"])
        heavy_lock.write_text("external", encoding="utf-8")
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["reason"], "heavy slot busy")
        self.assertEqual(heavy_lock.read_text(encoding="utf-8"), "external")
        self.assertFalse(self.runner.calls)
        heavy_lock.unlink()
        self.tick(gate_allowlist=policy)
        self.tick(gate_allowlist=policy)
        gate = self.tasks()["G"]
        self.assertEqual((gate["state"], gate["exit_code"], gate["attempts"]), ("succeeded", 0, 1))
        self.assertEqual(gate["kind"], "gate")
        self.assertNotIn("plan", gate)
        self.assertNotIn("env", gate)
        log = Path(gate["log"]).read_text(encoding="utf-8")
        self.assertIn("gate stdout", log)
        self.assertIn("gate stderr", log)
        self.assertFalse(heavy_lock.exists())
        self.assertEqual(len(self.runner.calls), 1)
        receipt, = self.receipts("G")
        self.assertEqual(receipt["result"], "succeeded")
        self.assertGreater(receipt["duration_seconds"], 0)
        dispatch, = [event for event in gate["history"] if event["event"] == "dispatch"]
        self.assertEqual(dispatch["commit"], subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=self.cwd, text=True).strip())
        self.assertEqual(dispatch["dirty"], bool(subprocess.check_output(
            ["git", "--no-optional-locks", "status", "--porcelain=v1"], cwd=self.cwd)))
        self.assertEqual(dispatch["log"], f'runs/{dispatch["attempt_id"]}/gate.log')
        for record in (dispatch, receipt):
            self.assertTrue({"argv", "cwd", "evidence_paths", "diagnostic"}.isdisjoint(record))
            self.assertNotIn(str(self.root), str(record))
        self.assertEqual(receipt["exit_code"], 0)
        self.assertEqual((receipt["attempt"], receipt["dispatch_number"]), (1, 1))
        self.assertIsNone(receipt["reported_tokens"])
        self.assertIsNone(receipt["profile"])
        self.assertIsNone(receipt["workers"])
        self.assertEqual(receipt["quota_before"], {"5h": None, "week": None})
        self.assertEqual(receipt["quota_after"], receipt["quota_before"])

    def test_gate_failure_records_exit_and_blocks_dependent(self):
        policy = self.gate_policy("raise SystemExit(7)")
        self.add_gate(policy)
        self.add("A", depends_on=["G"])
        self.tick(gate_allowlist=policy)
        gate = self.tasks()["G"]
        self.assertEqual((gate["state"], gate["exit_code"]), ("failed", 7))
        self.assertEqual(self.tasks()["A"]["reason"], "dependencies: G")
        self.assertFalse(self.runner.calls)

    @unittest.skipUnless(os.name == "nt", "the tick CLI requires Windows")
    def test_tick_cli_reads_operator_allowlist_from_environment(self):
        policy = self.gate_policy("print('from operator allowlist')")
        self.add_gate(policy)
        self.add("A")
        cli = [str(SCRIPT), "--dir", str(self.directory), "tick"]
        with (patch.object(sys, "argv", cli), patch.dict(os.environ, {queue.GATE_ALLOWLIST_ENV: str(policy)}),
              patch.object(queue, "select_profile", side_effect=AssertionError("plan dispatched"))):
            os.environ.pop(queue.alethe.WORKER_ENV_FLAG, None)
            self.assertEqual(queue.main(), 0)
        gate = self.tasks()["G"]
        self.assertEqual((gate["state"], gate["exit_code"]), ("succeeded", 0))
        self.assertIn("from operator allowlist", Path(gate["log"]).read_text(encoding="utf-8"))

    def test_gate_needs_authorization_and_original_operator_definition(self):
        policy = self.gate_policy("from pathlib import Path; Path('ran').touch()")
        self.add_gate(policy, authorized=False)
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["attempts"], 0)
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).add_gate("H", "check", policy, authorized=True)
        self.tick()
        self.assertEqual(self.tasks()["H"]["attempts"], 0)
        self.gate_policy("from pathlib import Path; Path('ran').touch()", heavy=True)
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["H"]["state"], "blocked")
        self.assertFalse((self.cwd / "ran").exists())

    def test_gate_blocks_changes_to_argv_and_declared_control_files(self):
        policy = self.gate_policy("unused", control_files=["helper.py", str(self.root / "config.txt")])
        script = self.cwd / "check.py"
        helper = self.cwd / "helper.py"
        config = self.root / "config.txt"
        script.write_bytes(b"from pathlib import Path; Path('ran').touch()\n")
        helper.write_bytes(b"helper")
        config.write_bytes(b"config")
        data = queue.read_record(policy)
        data["gates"]["check"]["argv"] = [sys.executable, "-B", script.name]
        queue.alethe.atomic_write_json(policy, data)
        self.add_gate(policy)

        for path in (script, helper, config):
            original = path.read_bytes()
            with self.subTest(file=path.name):
                replacement = path.with_suffix(".new")
                replacement.write_bytes(b"# different control content\n")
                replacement.replace(path)
                self.tick(gate_allowlist=policy)
                gate = self.tasks()["G"]
                self.assertEqual((gate["state"], gate["attempts"]), ("blocked", 0))
                self.assertIn("control file", gate["reason"])
                path.unlink()
                self.tick(gate_allowlist=policy)
                gate = self.tasks()["G"]
                self.assertEqual((gate["state"], gate["attempts"]), ("blocked", 0))
                self.assertIn("control file", gate["reason"])
                self.assertFalse((self.cwd / "ran").exists())
            path.write_bytes(original)

        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["state"], "succeeded")
        self.assertTrue((self.cwd / "ran").exists())

    def test_gate_rechecks_control_files_after_preparing_the_checkout_receipt(self):
        policy = self.gate_policy("unused")
        script = self.cwd / "check.py"
        script.write_text("raise SystemExit(0)", encoding="utf-8")
        data = queue.read_record(policy)
        data["gates"]["check"]["argv"] = [sys.executable, "-B", str(script)]
        queue.alethe.atomic_write_json(policy, data)
        self.add_gate(policy)
        revision = queue.gate_revision

        def change_control(cwd):
            result = revision(cwd)
            script.write_text("from pathlib import Path; Path('ran').touch()", encoding="utf-8")
            return result

        with patch.object(queue, "gate_revision", side_effect=change_control):
            self.tick(gate_allowlist=policy)
        gate = self.tasks()["G"]
        self.assertEqual((gate["state"], gate["attempts"]), ("blocked", 0))
        self.assertIn("control file", gate["reason"])
        self.assertFalse((self.cwd / "ran").exists())
        self.assertFalse((self.directory / "heavy.lock").exists())

    def test_unlisted_candidate_source_can_change_without_reapproval(self):
        policy = self.gate_policy("unused", control_files=["helper.py"])
        (self.cwd / "helper.py").write_text("# approved helper", encoding="utf-8")
        (self.cwd / "check.py").write_text("exec(open('candidate.py').read())", encoding="utf-8")
        candidate = self.cwd / "candidate.py"
        candidate.write_text("raise SystemExit(9)", encoding="utf-8")
        data = queue.read_record(policy)
        data["gates"]["check"]["argv"] = [sys.executable, "-B", str(self.cwd / "check.py"), str(self.cwd)]
        queue.alethe.atomic_write_json(policy, data)
        self.add_gate(policy)
        candidate.write_text("print('updated candidate')", encoding="utf-8")
        self.tick(gate_allowlist=policy)
        gate = self.tasks()["G"]
        self.assertEqual(gate["state"], "succeeded")
        self.assertIn("updated candidate", Path(gate["log"]).read_text(encoding="utf-8"))
        dispatch, = [event for event in gate["history"] if event["event"] == "dispatch"]
        commit, dirty = queue.gate_revision(self.cwd)
        self.assertEqual((dispatch["commit"], dispatch["dirty"]), (commit, dirty))
        self.assertNotIn(str(self.root), str(dispatch))

    def test_gate_has_no_plan_option(self):
        cli = [str(SCRIPT), "--dir", str(self.directory), "add-gate", "G", "--gate", "check",
               "--authorized", "--plan", str(self.plan)]
        with patch.object(sys, "argv", cli), redirect_stderr(StringIO()):
            with self.assertRaises(SystemExit) as error:
                queue.main()
        self.assertEqual(error.exception.code, 2)
        self.assertFalse(self.tasks())

    def test_custom_codex_worker_reports_model_and_effort_from_arguments(self):
        run_dir = self.root
        (run_dir / "plan.json").write_text(json.dumps({"workers": [{
            "id": "a", "provider": "custom", "command": "codex",
            "args": ["exec", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"', "-"],
        }]}), encoding="utf-8")
        self.assertEqual(queue.resolved_workers(run_dir),
                         [{"id": "a", "provider": "codex", "model": "gpt-6.2-sol", "effort": "medium"}])
        (run_dir / "plan.json").write_text(json.dumps({"workers": [{
            "id": "a", "provider": "custom", "command": "codex",
            "args": ["exec", "-m", "opaque-secret-sentinel", "-"],
        }]}), encoding="utf-8")
        self.assertIsNone(queue.resolved_workers(run_dir)[0]["model"])

    def test_allowlist_heavy_lock_is_remembered_for_plans(self):
        lock = self.root / "shared.lock"
        allowlist = self.root / "allowlist.json"
        allowlist.write_text(json.dumps({"version": 1, "heavy_lock": str(lock), "gates": {}}), encoding="utf-8")
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.remember_heavy_lock(str(allowlist))
            self.assertEqual(queue.Queue(self.directory).data["heavy_lock"], str(lock))
            allowlist.write_text(json.dumps({"version": 1, "heavy_lock": str(self.root / "other.lock"),
                                             "gates": {}}), encoding="utf-8")
            instance.remember_heavy_lock(str(allowlist))
            self.assertEqual(instance.data["heavy_lock"], str(lock))

    def test_heavy_lock_is_pinned_only_from_valid_policy_and_normalized(self):
        (self.root / "sub").mkdir()
        allowlist = self.root / "allowlist.json"
        policy = {"version": True, "heavy_lock": str(self.root / "wrong.lock"), "gates": {}}
        allowlist.write_text(json.dumps(policy), encoding="utf-8")
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.remember_heavy_lock(str(allowlist))
            self.assertNotIn("heavy_lock", instance.data)
            allowlist.write_text(json.dumps({"version": 1, "gates": {}}), encoding="utf-8")
            instance.remember_heavy_lock(str(allowlist))
            self.assertNotIn("heavy_lock", instance.data)
            policy.update(version=1, heavy_lock=str(self.root / "sub" / ".." / "shared.lock"))
            allowlist.write_text(json.dumps(policy), encoding="utf-8")
            instance.remember_heavy_lock(str(allowlist))
            self.assertEqual(instance.data["heavy_lock"], str(self.root.resolve() / "shared.lock"))

    def test_gate_cannot_use_external_lock_until_it_is_persisted(self):
        lock = self.root / "shared.lock"
        policy = self.gate_policy("unused", lock=lock)
        self.add_gate(policy)
        load = queue.load_gate_policy

        def run_with_lock(*args, metrics_dir):
            self.assertTrue(lock.is_file())
            return 0, False

        with (patch.object(queue, "load_gate_policy", side_effect=[
                  OSError("policy temporarily unavailable"), load(self.directory, policy),
                  load(self.directory, policy),
              ]), patch.object(queue, "gate_revision", return_value=(None, None)),
              patch.object(queue, "run_gate", side_effect=run_with_lock) as run):
            self.tick(gate_allowlist=policy)
            task = self.tasks()["G"]
            self.assertEqual((task["state"], task["attempts"]), ("blocked", 0))
            self.assertIn("heavy lock differs", task["reason"])
            self.assertNotIn("heavy_lock", queue.read_record(self.directory / "queue.json"))
            run.assert_not_called()

        with (patch.object(queue, "gate_revision", return_value=(None, None)),
              patch.object(queue, "run_gate", side_effect=run_with_lock)):
            self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["state"], "succeeded")
        self.assertEqual(queue.read_record(self.directory / "queue.json")["heavy_lock"], str(lock))

    def test_lock_requires_directory_parent_and_non_directory_target(self):
        lock = self.root / "foreign.lock"
        lock.write_text("foreign", encoding="ascii")
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            for path in (self.root, lock / "child", self.root / "absent" / "lock"):
                with self.subTest(path=path):
                    instance = queue.Queue(self.directory)
                    instance.remember_heavy_lock(self.gate_policy("pass", lock=path))
                    self.assertNotIn("heavy_lock", instance.data)
            instance.remember_heavy_lock(self.gate_policy("pass", lock=lock))
            self.assertEqual(instance.data["heavy_lock"], str(lock))
            self.assertEqual(lock.read_text(encoding="ascii"), "foreign")

    def test_invalid_allowlist_entries_cannot_pin_the_lock(self):
        lock = self.root / "shared.lock"
        policy = self.gate_policy("unused", lock=lock)
        data = queue.read_record(policy)
        gate = data["gates"]["check"]
        invalid_entries = [
            {"bad ID": gate},
            {"other": {**gate, "argv": ["relative.exe"]}},
            {"other": {**gate, "correction_gate": "missing"}},
        ]
        for index, entries in enumerate(invalid_entries):
            directory = self.directory / str(index)
            with self.subTest(case=index), queue.queue_lock(directory):
                queue.alethe.atomic_write_json(policy, {**data, "gates": {"check": gate, **entries}})
                queue.Queue(directory).remember_heavy_lock(policy)
                self.assertNotIn("heavy_lock", queue.Queue(directory).data)

    def test_queued_plan_cannot_supply_a_custom_executable(self):
        plan = json.loads(self.plan.read_text(encoding="utf-8"))
        plan["workers"][0].update(provider=" CuStOm ", command=sys.executable, args=["-V"])
        self.plan.write_text(json.dumps(plan), encoding="utf-8")
        self.add("A")
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "failed")
        self.assertFalse(self.runner.calls)

    def test_queued_plan_may_run_codex_as_custom_worker(self):
        plan = json.loads(self.plan.read_text(encoding="utf-8"))
        plan["workers"][0].update(provider="custom", command="codex", args=["exec", "-"])
        self.plan.write_text(json.dumps(plan), encoding="utf-8")
        self.add("A")
        task = self.tasks()["A"]
        target = self.directory / "prepared.json"
        queue.prepare_plan(task, target)
        self.assertTrue(target.is_file())

    def test_custom_worker_can_repeat_its_cwd(self):
        plan = queue.read_record(self.plan)
        worker = plan["workers"][0]
        worker.update(provider="custom", command="codex", isolate=False)
        target = self.root / "prepared.json"
        for args in (["-C", "{cwd}"], ["--cd=."], ["-C{cwd}"], ["--cd", str(self.root.resolve())]):
            with self.subTest(args=args), patch.object(queue, "external_writer_reason", return_value=None):
                worker["args"] = ["exec", *args, "-"]
                queue.alethe.atomic_write_json(self.plan, plan)
                queue.prepare_plan({"plan": self.plan, "retry_from": None}, target)
                self.assertEqual(queue.read_record(target)["workers"][0]["args"], worker["args"])

    @patch.object(queue, "external_writer_reason", return_value=None)
    def test_custom_worker_cannot_redirect_reserved_worktree(self, probe):
        other = self.root / "other"
        (other / ".git").mkdir(parents=True)
        plan = queue.read_record(self.plan)
        worker = plan["workers"][0]
        worker.update(provider=" CuStOm ", command="codex", isolate=False)
        for index, args in enumerate((["--cd", str(other)], ["--cd=other"], ["-C", "other"], ["-Cother"])):
            with self.subTest(args=args):
                worker["args"] = ["exec", *args, "-"]
                queue.alethe.atomic_write_json(self.plan, plan)
                name = f"A{index}"
                self.add(name)
                self.tick()
                task = self.tasks()[name]
                self.assertEqual((task["state"], task["attempts"]), ("failed", 0))
                self.assertIn("cwd", task["reason"])
        probe.assert_not_called()
        self.assertFalse(self.runner.calls)

    def test_gate_rejects_unknown_id_internal_policy_and_relative_executable(self):
        policy = self.gate_policy("raise SystemExit(0)")
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            with self.assertRaises(ValueError):
                instance.add_gate("G", "missing", policy, authorized=True)
            internal = self.directory / policy.name
            shutil.copyfile(policy, internal)
            with self.assertRaises(ValueError):
                instance.add_gate("G", "check", internal, authorized=True)
            data = json.loads(policy.read_text(encoding="utf-8"))
            data["gates"]["check"]["argv"][0] = "python"
            policy.write_text(json.dumps(data), encoding="utf-8")
            with self.assertRaises(ValueError):
                instance.add_gate("G", "check", policy, authorized=True)
        self.assertFalse(self.tasks())

    def test_gate_timeout_clears_heavy_lock_and_blocks_dependent(self):
        policy = self.gate_policy("from threading import Event; Event().wait()", heavy=True, timeout=1)
        self.add_gate(policy)
        self.add("A", depends_on=["G"])
        self.tick(gate_allowlist=policy)
        gate = self.tasks()["G"]
        self.assertEqual(gate["state"], "timeout")
        self.assertIsInstance(gate["exit_code"], int)
        self.assertFalse((self.directory / "heavy.lock").exists())
        self.assertEqual(self.tasks()["A"]["reason"], "dependencies: G")
        self.assertFalse(self.runner.calls)

    @unittest.skipUnless(os.name == "nt", "native Windows Job Object")
    def test_gate_drains_descendants_before_publishing_result_and_releasing_lock(self):
        import _winapi

        script = (
            "import subprocess, sys; "
            "child = subprocess.Popen([sys.executable, '-B', '-c', "
            "'import socket; from threading import Event; s=socket.socket(); "
            's.bind(("127.0.0.1",0)); s.listen(); print(1,flush=True); Event().wait(30)\'], '
            "stdout=subprocess.PIPE); assert child.stdout.readline(); "
            "print(child.pid, flush=True)"
        )
        policy = self.gate_policy(script, timeout=5)
        self.add_gate(policy)
        lock = self.directory / "heavy.lock"
        create = queue.create_windows_gate_process
        finish = queue.Queue.finish_attempt
        observed = []
        with ExitStack() as handles:
            def retain_job(job, *args):
                current = _winapi.GetCurrentProcess()
                duplicate = _winapi.DuplicateHandle(current, job.handle, current, 0, False,
                                                   _winapi.DUPLICATE_SAME_ACCESS)
                handles.callback(_winapi.CloseHandle, duplicate)
                return create(job, *args)

            def observe_result(instance, task, state, **kwargs):
                pid = int(Path(task["log"]).read_text(encoding="utf-8").strip())
                observed.append((state, lock.is_file(), queue.windows_process_birth(pid)))
                return finish(instance, task, state, **kwargs)

            with (patch.object(queue, "create_windows_gate_process", side_effect=retain_job),
                  patch.object(queue.Queue, "finish_attempt", new=observe_result),
                  patch.object(queue, "gate_revision", return_value=(None, None))):
                self.tick(gate_allowlist=policy)
            self.assertEqual(observed, [("succeeded", True, None)])
            self.assertFalse(lock.exists())
            readings = self.memory_rows(Path(self.tasks()["G"]["run_dir"]))
            before, after = readings[-2:]
            self.assertEqual((before["event"], after["event"]), ("before_cleanup", "after_cleanup"))
            self.assertGreaterEqual(before["tree"]["processes"], 1)
            self.assertGreater(before["tree"]["private_bytes"], 0)
            self.assertGreater(before["tree"]["handles"], 0)
            self.assertGreaterEqual(before["tree"]["tcp_endpoints"], 1)
            self.assertEqual(after["tree"]["processes"], 0)
            self.assertEqual(after["tree"]["tcp_endpoints"], 0)
            self.assertEqual(after["tree"]["hidden_console_hosts"], 0)
            self.assertNotIn("127.0.0.1", json.dumps(readings))

    @unittest.skipUnless(os.name == "nt", "native Windows process creation and Job Object")
    def test_windows_gate_child_dies_if_parent_is_killed_on_creation(self):
        from _queue import SimpleQueue
        import _winapi

        fixture = """
import runpy
import sys
from pathlib import Path
from threading import Event

queue = runpy.run_path(sys.argv[1])["queue"]
def pause_after_creation(pid):
    print(pid, flush=True)
    Event().wait()

queue.gate_child_created = pause_after_creation
cwd = Path(sys.argv[2])
gate = {"argv": [sys.executable, "-B", "-c", "raise SystemExit(23)"],
        "cwd": str(cwd), "timeout_seconds": 30}
with (cwd / "child.log").open("wb") as output:
    queue.run_gate(gate, output, lambda pid: None)
"""
        kernel = queue.alethe.windows_kernel()
        synchronize_and_terminate = 0x00100000 | 0x0001
        with subprocess.Popen([sys.executable, "-B", "-c", fixture, __file__, str(self.root)],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              creationflags=subprocess.CREATE_NO_WINDOW) as parent:
            messages = SimpleQueue()
            reader = Thread(target=lambda: messages.put(parent.stdout.readline()), daemon=True)
            reader.start()
            child = None
            try:
                ready = messages.get(timeout=15)
                self.assertTrue(ready.strip().isdigit(), ready.decode(errors="replace"))
                child = kernel.OpenProcess(synchronize_and_terminate, False, int(ready))
                self.assertTrue(child, "the suspended child must exist before killing its parent")
                self.assertEqual(_winapi.WaitForSingleObject(child, 0), _winapi.WAIT_TIMEOUT)
                parent.kill()
                parent.wait(timeout=10)
                self.assertEqual(_winapi.WaitForSingleObject(child, 2000), _winapi.WAIT_OBJECT_0,
                                 "the suspended child survived forced termination of its parent")
            finally:
                if parent.poll() is None:
                    parent.kill()
                    parent.wait(timeout=10)
                reader.join(timeout=5)
                if child:
                    try:
                        if _winapi.WaitForSingleObject(child, 0) == _winapi.WAIT_TIMEOUT:
                            _winapi.TerminateProcess(child, 1)
                            _winapi.WaitForSingleObject(child, 5000)
                    finally:
                        _winapi.CloseHandle(child)

    @unittest.skipUnless(os.name == "nt", "native Windows Job Object")
    def test_recover_waits_for_grandchild_even_after_gate_process_exits(self):
        import _winapi

        policy = self.gate_policy(
            "import subprocess, sys; "
            "print(subprocess.Popen([sys.executable, '-I', '-c', "
            "'from threading import Event; Event().wait(30)']).pid, flush=True)", heavy=True)
        self.add_gate(policy)
        lock = self.directory / "heavy.lock"
        with ExitStack() as handles:
            def lose_supervisor(job):
                current = _winapi.GetCurrentProcess()
                handle = _winapi.DuplicateHandle(current, job.handle, current, 0, False,
                                                 _winapi.DUPLICATE_SAME_ACCESS)
                handles.callback(_winapi.CloseHandle, handle)
                retained.handle, retained.kernel = handle, job.kernel
                raise OSError("cleanup unconfirmed")

            retained = SimpleNamespace()
            with (patch.object(queue, "drain_windows_gate_job", side_effect=lose_supervisor),
                  self.assertRaises(queue.GateCleanupError)):
                self.tick(gate_allowlist=policy)
            task = self.tasks()["G"]
            token = Path(task["run_dir"]).name
            pid = int(Path(task["log"]).read_text().strip())
            self.assertIsNone(queue.windows_process_birth(task["attempt"]["child"]["pid"]))
            self.assertIsNotNone(queue.windows_process_birth(pid))
            child = retained.kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
            self.assertTrue(child)
            handles.callback(_winapi.CloseHandle, child)
            with queue.queue_lock(self.directory):
                with self.assertRaisesRegex(ValueError, "active processes"):
                    queue.Queue(self.directory).recover("G", token)
                self.assertTrue(lock.is_file())
                self.assertEqual(self.tasks()["G"]["state"], "running")
                queue.drain_windows_gate_job(retained)
                self.assertEqual(_winapi.WaitForSingleObject(child, 5000), _winapi.WAIT_OBJECT_0)
                with (patch.object(queue, "job_active_processes", side_effect=PermissionError),
                      self.assertRaises(PermissionError)):
                    queue.Queue(self.directory).recover("G", token)
                self.assertTrue(lock.is_file())
                self.assertEqual(self.tasks()["G"]["state"], "running")
                # Only the test holds the original handle. Recover knows just a name.
                with self.assertRaises(ValueError):
                    queue.Queue(self.directory).recover("G", token)
                self.assertTrue(lock.is_file())
                with simulated_restart():
                    queue.Queue(self.directory).recover("G", token)
            self.assertFalse(lock.exists())
            self.assertEqual(self.tasks()["G"]["state"], "interrupted")

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_job_drain_deadline_retains_reservation(self):
        policy = self.gate_policy("pass")
        self.add_gate(policy)
        real_drain = queue.drain_windows_gate_job

        def stuck(job):
            def active(handle, kind, info, size, returned):
                info._obj.ActiveProcesses = 1
                returned._obj.value = size
                return True

            kernel = SimpleNamespace(TerminateJobObject=lambda *_: True, QueryInformationJobObject=active)
            with (patch.object(queue.time, "monotonic", side_effect=[0, 1000]),
                  patch.object(queue.time, "sleep", side_effect=AssertionError("deadline exceeded"))):
                real_drain(SimpleNamespace(kernel=kernel, handle=job.handle))

        with (patch.object(queue, "drain_windows_gate_job", side_effect=stuck),
              self.assertRaises(queue.GateCleanupError)):
            self.tick(gate_allowlist=policy)
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.assertFalse(self.receipts("G"))

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_crash_during_drain_preserves_lock_even_without_error_write(self):
        policy = self.gate_policy("pass")
        self.add_gate(policy)
        snapshot = None

        def crash(job):
            nonlocal snapshot
            snapshot = queue.read_record(self.directory / "queue.json")
            raise OSError("query failed")

        with (patch.object(queue, "drain_windows_gate_job", side_effect=crash),
              self.assertRaises(queue.GateCleanupError)):
            self.tick(gate_allowlist=policy)
        queue.write_queue_state(self.directory / "queue.json", snapshot)
        with patch.object(queue, "gate_process_birth", return_value=None):
            self.tick(gate_allowlist=policy)
            self.tick(gate_allowlist=policy)
        self.assertTrue((self.directory / "heavy.lock").is_file())
        self.assertIn("recover G", self.tasks()["G"]["reason"])
        self.assertFalse(self.receipts("G"))
        token = Path(self.tasks()["G"]["run_dir"]).name
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            with self.assertRaises(ValueError):
                instance.recover("G", token)
            with simulated_restart():
                instance.recover("G", token)
        self.assertFalse((self.directory / "heavy.lock").exists())
        self.assertEqual(self.tasks()["G"]["state"], "interrupted")

    def reserve_legacy_gate(self, *, publish=True):
        policy = self.gate_policy("pass")
        self.add_gate(policy)
        lock = self.directory / "heavy.lock"
        token = uuid.uuid4().hex
        lease = {"token": token, "lock": str(lock),
                 "owner": {"pid": os.getpid(), "birth": queue.gate_process_birth(os.getpid())}}
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.data["gate_lease"] = lease
            instance.save()
            if publish:
                self.assertTrue(queue.acquire_heavy_lock(lease))
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["attempts"], 0)
        return policy, lock, token

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recover_legacy_reservation_before_lock_publication(self):
        policy, lock, token = self.reserve_legacy_gate(publish=False)
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            with self.assertRaises(ValueError):
                instance.recover(None, token)
            with simulated_restart():
                instance.recover(None, token)
        self.assertFalse(lock.exists())
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["state"], "succeeded")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recover_keeps_legacy_reservation_if_lock_replaced_during_removal(self):
        policy, lock, token = self.reserve_legacy_gate()
        unlink = queue.unlink_windows_lock

        def replace_before_open(path, expected):
            path.unlink()
            path.write_text("other operator", encoding="ascii")
            return unlink(path, expected)

        with (queue.queue_lock(self.directory), simulated_restart(),
              patch.object(queue, "unlink_windows_lock", side_effect=replace_before_open),
              self.assertRaises(ValueError)):
            queue.Queue(self.directory).recover(None, token)
        self.tick(gate_allowlist=policy)
        self.assertIn("gate_lease", queue.Queue(self.directory).data)
        self.assertEqual(self.tasks()["G"]["attempts"], 0)
        self.assertEqual(lock.read_text(), "other operator")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recover_orphan_legacy_gate_lease_requires_restart_token_and_owned_lock(self):
        policy, lock, token = self.reserve_legacy_gate()
        lease = queue.Queue(self.directory).data["gate_lease"]
        self.assertEqual(lease.get("boot_counter"), queue.boot_id())
        self.assertIn(f"recover --gate-lease --attempt {token}", lease["reason"])
        cli = [str(SCRIPT), "--dir", str(self.directory), "recover", "--gate-lease", "--attempt", token]
        with (patch.object(sys, "argv", cli), patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
              ExitStack() as stack, redirect_stderr(StringIO())):
            self.assertEqual(queue.main(), 2)
            stack.enter_context(simulated_restart())
            self.tick(gate_allowlist=policy)
            cli[-1] = uuid.uuid4().hex
            self.assertEqual(queue.main(), 2)
            cli[-1] = token
            self.assertEqual(lock.read_text(), token)
            lock.unlink()
            lock.write_text(token)  # Same contents, different file.
            self.assertEqual(queue.main(), 2)
            self.assertIn("gate_lease", queue.Queue(self.directory).data)
            self.assertEqual(lock.read_text(), token)
            lock.unlink()
            os.link(queue.lease_marker(lock, token), lock)
            self.assertEqual(queue.main(), 0)
            self.assertEqual(queue.main(), 2)
        self.assertFalse(lock.exists())
        self.assertNotIn("gate_lease", queue.Queue(self.directory).data)
        self.assertEqual(self.tasks()["G"]["attempts"], 0)
        self.tick(gate_allowlist=policy)
        self.assertEqual((self.tasks()["G"]["state"], self.tasks()["G"]["attempts"]), ("succeeded", 1))

    def test_cancelled_gate_clears_lock_and_is_not_retried(self):
        policy = self.gate_policy("raise SystemExit(0)", heavy=True)
        self.add_gate(policy)
        self.add("A", depends_on=["G"])
        with patch.object(queue, "run_gate", side_effect=KeyboardInterrupt) as run:
            with self.assertRaises(KeyboardInterrupt):
                self.tick(gate_allowlist=policy)
            self.tick(gate_allowlist=policy)
            run.assert_called_once()
        self.assertEqual(self.tasks()["G"]["state"], "interrupted")
        self.assertEqual(self.tasks()["A"]["reason"], "dependencies: G")
        self.assertFalse((self.directory / "heavy.lock").exists())
        self.assertFalse(self.runner.calls)
        with queue.queue_lock(self.directory), self.assertRaises(ValueError):
            queue.Queue(self.directory).block("G", True)

    def abandon_gate(self, policy, lock, *, claim_lock):
        self.add_gate(policy)
        token = uuid.uuid4().hex
        identity = {"pid": os.getpid(), "birth": queue.gate_process_birth(os.getpid())}
        lease = {"lock": str(lock), "token": token, "owner": identity, "cleanup": "not_started"}
        if claim_lock:
            self.assertTrue(queue.acquire_heavy_lock(lease))
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.data["gate_lease"] = lease
            gate = instance.tasks["G"]
            gate.update(attempts=1, run_dir=str(self.directory / "runs" / token),
                        attempt={"owner": identity, "cleanup": "not_started"})
            instance.change(gate, "running")
        return identity

    def test_gate_recovers_after_pid_reuse_preserving_foreign_lock(self):
        lock = self.root / "heavy.lock"
        policy = self.gate_policy("raise SystemExit(0)", heavy=True, lock=lock)
        lock.write_text("requires operator review", encoding="utf-8")
        identity = self.abandon_gate(policy, lock, claim_lock=False)
        with patch.object(queue, "gate_process_birth", return_value=str(identity["birth"]) + "-reused"):
            self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["state"], "queued")
        self.assertEqual(lock.read_text(encoding="utf-8"), "requires operator review")

    def test_owned_lock_is_retained_when_alive_or_unknown_and_recovered_when_dead(self):
        lock = self.root / "heavy.lock"
        policy = self.gate_policy("raise SystemExit(0)", heavy=True, lock=lock)
        identity = self.abandon_gate(policy, lock, claim_lock=True)
        for bad_probe in ({"return_value": identity["birth"]}, {"side_effect": PermissionError()}):
            with self.subTest(probe=bad_probe), patch.object(queue, "gate_process_birth", **bad_probe):
                self.tick(gate_allowlist=policy)
                self.assertTrue(lock.is_file())
                self.assertEqual(self.tasks()["G"]["state"], "running")
        with patch.object(queue, "gate_process_birth", return_value=None):
            self.tick(gate_allowlist=policy)
        self.assertFalse(lock.exists())
        self.assertEqual((self.tasks()["G"]["state"], self.tasks()["G"]["attempts"]), ("queued", 1))
        self.tick(gate_allowlist=policy)
        self.assertEqual((self.tasks()["G"]["state"], self.tasks()["G"]["attempts"]), ("succeeded", 2))

    def test_gate_recovers_from_a_real_tick_exit_without_cleanup(self):
        lock = self.root / "heavy.lock"
        policy = self.gate_policy("print('retried')", lock=lock)
        self.add_gate(policy)
        fixture = (
            "import importlib.util, os, sys\nfrom pathlib import Path\n"
            "spec = importlib.util.spec_from_file_location('queue_fixture', sys.argv[1])\n"
            "queue = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(queue)\n"
            "queue.available_memory_mib = lambda: 8192\n"
            "queue.run_gate = lambda *args, **kwargs: os._exit(77)\n"
            "directory = Path(sys.argv[2])\n"
            "with queue.queue_lock(directory):\n"
            "    queue.Queue(directory).tick(gate_allowlist=Path(sys.argv[3]), gates_only=True)\n"
        )
        crashed = subprocess.run([sys.executable, "-B", "-c", fixture, str(SCRIPT),
                                  str(self.directory), str(policy)], timeout=30)
        self.assertEqual(crashed.returncode, 77)
        self.assertTrue(lock.exists())
        self.assertEqual(self.tasks()["G"]["state"], "running")
        self.tick(gate_allowlist=policy)
        self.assertFalse(lock.exists())
        self.assertEqual(self.tasks()["G"]["state"], "queued")
        self.tick(gate_allowlist=policy)
        self.assertEqual((self.tasks()["G"]["state"], self.tasks()["G"]["attempts"]), ("succeeded", 2))

    def test_release_preserves_marker_replaced_after_identity_check(self):
        lock = self.root / "heavy.lock"
        token = uuid.uuid4().hex
        lease = {"lock": str(lock), "token": token}
        self.assertTrue(queue.acquire_heavy_lock(lease))
        marker = queue.lease_marker(lock, token)
        unlink = queue.unlink_owned_lock

        def swap_after_check(path, expected, **kwargs):
            if path == lock:
                marker.rename(self.root / "original")
                marker.write_text("other owner", encoding="ascii")
            return unlink(path, expected, **kwargs)

        with patch.object(queue, "unlink_owned_lock", side_effect=swap_after_check):
            queue.release_heavy_lock(lease)
        self.assertEqual(marker.read_text(), "other owner")

    def test_gate_preserves_foreign_replacement_even_when_its_own_marker_exists(self):
        lock = self.root / "heavy.lock"
        policy = self.gate_policy("raise SystemExit(0)", lock=lock)
        self.abandon_gate(policy, lock, claim_lock=True)
        owner_token = lock.read_text(encoding="ascii")
        lock.unlink()
        # Equal contents alone are not proof that the published lock is ours.
        lock.write_text(owner_token, encoding="ascii")
        with patch.object(queue, "gate_process_birth", return_value=None):
            self.tick(gate_allowlist=policy)
        self.assertEqual(lock.read_text(encoding="ascii"), owner_token)
        self.assertEqual(self.tasks()["G"]["state"], "queued")

    @unittest.skipUnless(os.name == "nt", "Windows lock removal by handle")
    def test_gate_checks_the_opened_file_after_concurrent_lock_replacement(self):
        lock = self.root / "heavy.lock"
        policy = self.gate_policy("raise SystemExit(0)", lock=lock)
        self.abandon_gate(policy, lock, claim_lock=True)
        unlink = queue.unlink_windows_lock

        def replace_before_open(path, expected, **kwargs):
            if path == lock:
                path.unlink()
                path.write_text("other operator", encoding="ascii")
            return unlink(path, expected, **kwargs)

        with (patch.object(queue, "gate_process_birth", return_value=None),
              patch.object(queue, "unlink_windows_lock", side_effect=replace_before_open)):
            self.tick(gate_allowlist=policy)
        self.assertEqual(lock.read_text(encoding="ascii"), "other operator")

    def test_gate_keeps_its_lock_until_the_child_is_also_gone(self):
        lock = self.root / "heavy.lock"
        policy = self.gate_policy("raise SystemExit(0)", lock=lock)
        owner = self.abandon_gate(policy, lock, claim_lock=True)
        child = {"pid": owner["pid"] + 1, "birth": 42}
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.data["gate_lease"]["child"] = child
            instance.tasks["G"]["attempt"]["child"] = child
            instance.save()
        with patch.object(queue, "gate_process_birth", side_effect={owner["pid"]: None, child["pid"]: 42}.get):
            self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["state"], "running")
        self.assertTrue(lock.is_file())

    def test_gate_can_migrate_an_unchanged_legacy_approval(self):
        policy = self.gate_policy("raise SystemExit(0)")
        self.add_gate(policy)
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            gate = queue.gate_definition(self.directory, policy, "check")
            legacy = {key: gate[key] for key in queue.GATE_FIELDS_V1}
            instance.tasks["G"].update(gate_digest=queue.gate_digest(legacy), max_attempts=1)
            instance.save()
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["state"], "succeeded")

    def test_gate_cannot_reuse_a_pre_content_approval_with_a_control_file(self):
        policy = self.gate_policy("unused")
        script = self.cwd / "check.py"
        script.write_text("from pathlib import Path; Path('ran').touch()", encoding="utf-8")
        data = queue.read_record(policy)
        data["gates"]["check"]["argv"] = [sys.executable, "-B", script.name]
        queue.alethe.atomic_write_json(policy, data)
        self.add_gate(policy)
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            gate = queue.gate_definition(self.directory, policy, "check")
            prior = {key: gate[key] for key in queue.GATE_FIELDS_V1 | queue.GATE_DEFAULTS.keys() | {"heavy_lock"}}
            instance.tasks["G"]["gate_digest"] = queue.gate_digest(prior)
            oldest = {key: gate[key] for key in queue.GATE_FIELDS_V1}
            instance.new_gate("H", "check", queue.gate_digest(oldest), False, True, 1)
            instance.save()
        self.tick(gate_allowlist=policy)
        for task in self.tasks().values():
            self.assertEqual((task["state"], task["attempts"]), ("blocked", 0))
            self.assertIn("control file", task["reason"])
        self.assertFalse((self.cwd / "ran").exists())

    def test_gate_defers_for_configured_lock_and_headroom_without_consuming_attempt(self):
        lock = self.root / "heavy.lock"
        policy = self.gate_policy("raise SystemExit(0)", lock=lock, min_memory_mib=1024, min_disk_mib=512)
        self.add_gate(policy)
        lock.write_text("other operator", encoding="utf-8")
        self.memory.return_value = 512
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["reason"], "heavy slot busy")
        lock.unlink()
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["reason"], "local memory headroom")
        self.memory.return_value = 1024
        with patch.object(queue.shutil, "disk_usage", return_value=SimpleNamespace(free=511 << 20)):
            self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()["G"]["reason"], "local disk headroom")
        self.assertEqual(self.tasks()["G"]["attempts"], 0)
        self.assertFalse(lock.exists())

    def test_gate_queues_only_one_pinned_correction_and_records_public_tail(self):
        evidence = self.root / "gate cwd" / "receipt.txt"
        policy = self.gate_policy("exec(open('check.py').read())", correction_gate="fix",
                                  evidence_paths=[str(evidence)], diagnostic_lines=["known gate failure"])
        (self.cwd / "check.py").write_text(
            "print('known gate failure')\nprint('arbitrary-secret-sentinel')\nraise SystemExit(7)\n",
            encoding="utf-8")
        fix = self.cwd / "fix.py"
        original_fix = "raise SystemExit(8)"
        fix.write_text(original_fix, encoding="utf-8")
        data = queue.read_record(policy)
        data["gates"]["fix"] = {
            **data["gates"]["check"], "correction_gate": None,
            "argv": [sys.executable, "-B", fix.name],
        }
        queue.alethe.atomic_write_json(policy, data)
        self.add_gate(policy)
        fix.write_text("raise SystemExit(0)", encoding="utf-8")
        self.tick(gate_allowlist=policy)
        self.assertEqual((self.tasks()["G"]["state"], self.tasks()["G"]["attempts"]), ("blocked", 0))
        fix.write_text(original_fix, encoding="utf-8")
        self.tick(gate_allowlist=policy)
        failed = self.tasks()["G"]
        correction = failed["correction_task"]
        self.assertEqual(failed["evidence_paths"], [str(evidence)])
        self.assertEqual(failed["diagnostic"], ["known gate failure", "[output withheld]"])
        self.assertNotIn("arbitrary-secret-sentinel", (self.directory / "events.jsonl").read_text())
        self.assertEqual(self.tasks()[correction]["state"], "queued")
        self.assertEqual(self.tasks()[correction]["max_attempts"], 1)
        fix.write_text("raise SystemExit(0)", encoding="utf-8")
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()[correction]["state"], "blocked")
        self.assertEqual(self.tasks()[correction]["attempts"], 0)
        self.assertIn("control file", self.tasks()[correction]["reason"])
        fix.write_text(original_fix, encoding="utf-8")
        data["gates"]["fix"]["argv"].insert(1, "-I")
        queue.alethe.atomic_write_json(policy, data)
        self.tick(gate_allowlist=policy)
        self.assertEqual(self.tasks()[correction]["state"], "blocked")
        self.assertEqual(self.tasks()[correction]["attempts"], 0)
        data["gates"]["fix"]["argv"].remove("-I")
        queue.alethe.atomic_write_json(policy, data)
        self.tick(gate_allowlist=policy)
        self.tick(gate_allowlist=policy)
        self.assertEqual(set(self.tasks()), {"G", correction})
        self.assertEqual(self.tasks()[correction]["exit_code"], 8)

    def test_studio_gate_uses_checkout_and_stops_on_first_failure(self):
        self.gate_policy("raise SystemExit(0)")
        verifier = self.cwd / "verify_alpha.py"
        verifier.write_text(
            "import sys\nfrom pathlib import Path\n"
            "assert Path.cwd() == Path(__file__).parent\n"
            "assert sys.argv[1] == '--part'\nprint(f'checked {sys.argv[2]}')\n"
            "if Path('fail').exists() and sys.argv[2] == '4': raise SystemExit(17)\n",
            encoding="utf-8")
        command = [sys.executable, "-B", str(SCRIPT.with_name("studio_gate.py")), str(self.cwd)]
        for failure, expected_parts in ((False, 10), (True, 4)):
            if failure:
                (self.cwd / "fail").touch()
            result = subprocess.run(command, capture_output=True, text=True, timeout=20)
            self.assertEqual(result.returncode, 17 if failure else 0, result.stderr)
            self.assertEqual([line for line in result.stdout.splitlines() if line.startswith("checked ")],
                             [f"checked {part}" for part in range(1, expected_parts + 1)])

    def tasks(self):
        return queue.Queue(self.directory).tasks

    def test_storage_destination_defers_and_retries(self):
        destination = self.root / "output"
        destination.mkdir()
        self.add("A", operation="build", disk_paths=[self.root, destination], min_disk_mib=400)
        self.add("B", "profile-b")

        def space(path):
            return SimpleNamespace(free=(399 if path == destination else 400) * 1024 ** 2)

        with patch.object(queue.shutil, "disk_usage", side_effect=space):
            self.tick()
        task = self.tasks()["A"]
        self.assertEqual((task["state"], task["attempts"]), ("queued", 0))
        self.assertIn("destination 2 requires 400 MiB", task["reason"])
        self.assertEqual(self.tasks()["B"]["state"], "running")
        with patch.object(queue.shutil, "disk_usage", side_effect=OSError("private")):
            self.tick()
        self.assertEqual(self.tasks()["A"]["reason"], "local disk measurement unavailable for destination 1")
        with patch.object(queue.shutil, "disk_usage", return_value=SimpleNamespace(free=400 * 1024 ** 2)):
            self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "running")

    def test_add_refuses_file_destination_before_enqueuing(self):
        with self.assertRaisesRegex(ValueError, "--disk-path.*directory"):
            self.add("A", operation="build", disk_paths=[self.root, self.plan])
        self.assertFalse(self.tasks())

    def test_storage_default_and_invalid_declarations(self):
        for options in ({"operation": "copy"}, {"disk_paths": ["relative"]},
                        {"min_disk_mib": 0}, {"min_disk_mib": True}):
            with self.assertRaises(ValueError):
                self.add("invalid", **options)
        for name in queue.DISK_OPERATIONS:
            self.add(name, operation=name, disk_paths=[self.root])
        with patch.object(queue.shutil, "disk_usage", return_value=SimpleNamespace(free=256 * 1024 ** 2 - 1)):
            self.tick()
        self.assertFalse(self.runner.calls)
        self.assertTrue(all("256 MiB" in task["reason"] for task in self.tasks().values()))

    def test_storage_success_removes_only_staging_copy(self):
        self.add("A")
        self.tick()
        staged, run, _, _ = self.runner.calls[0]
        size = staged.stat().st_size
        kept = [run / name for name in ("plan.json", "asset.tmp", "failure.log", ".env", ".git")]
        for path in kept:
            path.write_bytes(b"fixture")
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertEqual(staged.exists(), os.name != "nt")
        if os.name != "nt":
            size = 0
        self.assertTrue(self.plan.exists())
        self.assertTrue(all(path.exists() for path in kept))
        self.assertEqual(self.tasks()["A"]["history"][-1]["freed_bytes"], size)
        self.assertEqual(queue.queue_report(self.tasks(), dt.datetime.now(dt.timezone.utc))["freed_bytes"], size)

    def test_storage_keeps_verified_file_without_handle_deletion(self):
        info = self.plan.stat()
        proof = {"identity": queue.temporary_identity(info),
                 "sha256": queue.hashlib.sha256(self.plan.read_bytes()).hexdigest()}
        with patch.object(queue.os, "name", "posix"):
            self.assertFalse(queue.unlink_owned_lock(self.plan, info, temporary=proof))
        self.assertTrue(self.plan.exists())

    def test_success_without_cleanup_publishes_receipt_once(self):
        self.add("A")
        self.tick()
        staged, _, _, _ = self.runner.calls[0]
        other = self.root / "other"
        os.link(staged, other)
        self.runner.finish(0, "succeeded")
        with (patch.object(queue, "write_queue_state", wraps=queue.write_queue_state) as writes,
              patch.object(queue.alethe, "atomic_write_text", wraps=queue.alethe.atomic_write_text) as logs):
            self.tick()
        self.assertEqual(writes.call_count, 1)
        self.assertEqual(logs.call_count, 1)
        receipt, = self.receipts("A")
        self.assertEqual((receipt["result"], receipt["freed_bytes"]), ("succeeded", 0))
        self.assertTrue(staged.samefile(other))

    def test_storage_preserves_failure(self):
        self.add("A")
        self.tick()
        self.runner.finish(0, "failed")
        self.tick()
        self.assertTrue(self.runner.calls[0][0].exists())
        self.assertEqual(self.tasks()["A"]["state"], "failed")

    def test_storage_refuses_uncertain_ownership(self):
        self.add("A")
        self.tick()
        task = self.tasks()["A"]
        staged = self.runner.calls[0][0]
        discard = queue.discard_staged_plan
        self.assertEqual(discard(self.directory, task), 0)
        task["attempt"]["cleanup"] = "empty"
        marker = staged.parent / ".git"
        marker.touch()
        self.assertEqual(discard(self.directory, task), 0)
        marker.unlink()
        with patch.object(queue, "load_module", return_value=SimpleNamespace(
                is_redirection=lambda path: path == staged.parent)):
            self.assertEqual(discard(self.directory, task), 0)
        link = self.root / "other"
        os.link(staged, link)
        self.assertEqual(discard(self.directory, task), 0)
        link.unlink()
        info = staged.stat()
        staged.write_bytes(b"x" * info.st_size)
        os.utime(staged, ns=(info.st_atime_ns, info.st_mtime_ns))
        self.assertEqual(discard(self.directory, task), 0)
        staged.rename(link)
        staged.write_bytes(link.read_bytes())
        self.assertEqual(discard(self.directory, task), 0)
        self.assertTrue(staged.exists())

    def test_storage_refuses_redirected_parent(self):
        self.add("A")
        self.tick()
        task = self.tasks()["A"]
        task["attempt"]["cleanup"] = "empty"
        folder = self.runner.calls[0][0].parent
        moved = self.root / "outside"
        folder.rename(moved)
        if os.name == "nt":
            import _winapi
            _winapi.CreateJunction(str(moved), str(folder))
        else:
            folder.symlink_to(moved, target_is_directory=True)
        self.assertEqual(queue.discard_staged_plan(self.directory, task), 0)
        self.assertTrue((moved / "plan.json").exists())

    def test_storage_refuses_symlink_before_open(self):
        self.add("A")
        self.tick()
        task = self.tasks()["A"]
        task["attempt"]["cleanup"] = "empty"
        staged = self.runner.calls[0][0]
        with (patch.object(Path, "is_symlink", autospec=True, side_effect=lambda path: path == staged),
              patch.object(queue, "unlink_owned_lock") as unlink):
            self.assertEqual(queue.discard_staged_plan(self.directory, task), 0)
            unlink.assert_not_called()
        self.assertTrue(staged.exists())

    def quota_sample(self, profile, *, short=None, weekly=None, age=0):
        now = dt.datetime.now(dt.timezone.utc)
        limits = {}
        for key, minutes, reading in (("primary", 300, short), ("secondary", 10080, weekly)):
            if reading is not None:
                used, until_reset = reading
                limits[key] = {"window_minutes": minutes, "used_percent": used}
                if until_reset is not None:
                    limits[key]["resets_at"] = (now + dt.timedelta(minutes=until_reset)).timestamp()
        sessions = self.root / profile / "sessions"
        sessions.mkdir(parents=True, exist_ok=True)
        event = {"timestamp": (now - dt.timedelta(minutes=age)).isoformat(),
                 "payload": {"rate_limits": limits}}
        with (sessions / "rollout-fake.jsonl").open("a", encoding="utf-8") as output:
            output.write(json.dumps(event) + "\n")

    def events(self):
        events = (self.directory / "events.jsonl").read_text(encoding="utf-8").splitlines()
        return list(map(json.loads, events))

    def dispatches(self):
        return [event for event in self.events() if event["event"] == "dispatch"]

    def receipts(self, task_id):
        return [event for event in self.events() if event["id"] == task_id and "result" in event]

    def test_report_nearest_rank_uses_receipts_only_and_never_rebuilds_private_files(self):
        history = []
        for n in range(1, 22):
            at = f"2026-01-01T00:00:{n:02}+00:00"
            history.append(dict(at=at, id="private-id", event="dispatch", sequence=2*n))
            history.append(dict(at=at, id="private-id", event="succeeded", sequence=2*n+1,
                                result="succeeded", duration_seconds=n if n <= 20 else None,
                                reported_tokens=0 if n == 2 else 15 if n == 3 else None,
                                reason="private-reason", quota_after="private-source"))
        journal = self.directory / "queue.json"
        queue.alethe.atomic_write_json(journal, {"version": 1, "tasks": {"private-id": {"history": history}}})
        original = journal.read_bytes()
        output = StringIO()
        load = queue.queue_data

        def read_locked(path):
            if os.name == "nt":
                with self.assertRaises(TimeoutError), queue.queue_lock(self.directory, timeout=0):
                    self.fail("report must protect journal replacement while reading")
            return load(path)

        with (patch.object(sys, "argv", ["queue.py", "--dir", str(self.directory), "report"]),
              patch.object(queue, "queue_data", side_effect=read_locked),
              redirect_stdout(output)):
            self.assertEqual(queue.main(), 0)
        self.assertNotIn("private", output.getvalue())
        report = json.loads(output.getvalue())
        self.assertEqual((report["dispatches"], report["receipts"]), (21, 21))
        self.assertEqual(report["results"], {"succeeded": 21})
        self.assertEqual((report["duration_samples"], report["p95_duration_seconds"]), (20, 19))
        self.assertEqual((report["token_samples"], report["reported_tokens"]), (2, 15))
        self.assertEqual(report["idle_periods"], [])
        self.assertEqual(journal.read_bytes(), original)
        self.assertFalse((self.directory / "events.jsonl").exists())

    def test_report_legacy_cancelled_gate_has_no_open_wait(self):
        task = {"attempts": 1, "max_attempts": 1, "history": [
            {"at": "2026-01-01T00:00:00+00:00", "id": "G", "event": "dispatch", "attempt": 1},
            {"at": "2026-01-01T00:00:03+00:00", "id": "G", "event": "interrupted",
             "result": "interrupted", "reason": "gate cancelled"},
        ]}
        report = queue.queue_report({"G": task}, dt.datetime(2026, 1, 2, tzinfo=dt.timezone.utc))
        self.assertEqual(report["idle_periods"], [])
        self.assertEqual(report["results"], {"interrupted": 1})

    def test_report_counts_wait_once_only_without_running_reservations(self):
        start = dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc)
        tasks = {"A": {"history": []}, "B": {"history": []}}

        def event(second, key, kind, **details):
            at = start + dt.timedelta(seconds=second)
            tasks[key]["history"].append(dict(at=at.isoformat(), id=key, event=kind, sequence=second, **details))

        event(0, "A", "queued", reason="heavy slot busy")
        event(1, "B", "queued", reason="heavy slot busy")
        event(3, "B", "blocked", reason="manual")
        event(5, "A", "dispatch")
        event(7, "A", "running", reason="private hold")
        event(10, "A", "queued", result="quota", reason="runner quota", duration_seconds=-1)
        event(12, "A", "dispatch")
        event(15, "A", "interrupted", result="interrupted", attempt=2, max_attempts=2)
        event(16, "B", "queued", reason="private detail")
        report = queue.queue_report(tasks, start + dt.timedelta(seconds=20))
        self.assertEqual(report["idle_seconds"], 12)
        self.assertEqual([(p["seconds"], p["causes"]) for p in report["idle_periods"]],
                         [(3, ["heavy_slot"]), (2, ["heavy_slot", "manual"]),
                          (2, ["manual", "quota"]), (1, ["manual"]), (4, ["unknown"])])
        self.assertIsNone(report["idle_periods"][-1]["end"])
        self.assertIsNone(report["p95_duration_seconds"])
        self.assertIsNone(report["reported_tokens"])
        self.assertNotIn("private", json.dumps(report))

    def test_report_counts_idle_time_until_automatic_correction_dispatch(self):
        policy = self.gate_policy("raise SystemExit(7)", correction_gate="fix")
        data = queue.read_record(policy)
        data["gates"]["fix"] = dict(data["gates"]["check"], correction_gate=None)
        queue.alethe.atomic_write_json(policy, data)
        self.add_gate(policy)
        self.tick(gate_allowlist=policy)
        tasks = self.tasks()
        failure = queue.alethe.timestamp(tasks["G"]["history"][-1]["at"])
        report = queue.queue_report(tasks, failure + dt.timedelta(seconds=15))
        period = report["idle_periods"][-1]
        self.assertEqual((period["seconds"], period["causes"], period["end"]),
                         (15, ["awaiting_dispatch"], None))

    def test_cache_read_alone_is_unknown_even_after_runner_normalization(self):
        for usage in ({"cacheReadTokens": 9}, {"cache_read_input_tokens": 9},
                      {"input_tokens": 9, "cached_input_tokens": 9}):
            normalized = queue.alethe.normalized_usage(usage)
            for sample in (usage, normalized):
                state = {"workers": {"a": {"metrics": {"usage": sample}}}}
                with self.subTest(sample=sample):
                    self.assertIsNone(queue.reported_tokens(state))
                    state["budgetUsage"] = {"reportedTokens": 0}
                    self.assertIsNone(queue.reported_tokens(state))
        self.assertEqual(queue.reported_tokens({"budgetUsage": {"reportedTokens": 0}}), 0)

    def test_receipt_anonymizes_worker_exit_codes_and_resolved_ids(self):
        private = "private-worker-label"
        plan = queue.read_record(self.plan)
        plan["workers"][0]["id"] = private
        queue.alethe.atomic_write_json(self.plan, plan)
        self.add("A")
        self.tick()
        staged, run, _, _ = self.runner.calls[0]
        shutil.copyfile(staged, run / "plan.json")
        self.runner.finish(0, "failed")
        outcome = run / "workers" / private / "outcome.json"
        queue.alethe.atomic_write_json(outcome, dict(queue.read_record(outcome), exitCode=7))
        self.tick()
        receipt, = self.receipts("A")
        self.assertNotIn(private, (self.directory / "events.jsonl").read_text())
        self.assertEqual(receipt["worker_exit_codes"], {receipt["workers"][0]["id"]: 7})
        journal = self.directory / "queue.json"
        old = queue.read_record(journal)
        event = old["tasks"]["A"]["history"][-1]
        event["workers"][0]["id"] = private
        event["worker_exit_codes"] = {"second-private-label": 9, private: 7}
        queue.alethe.atomic_write_json(journal, old)
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory)
        restored, = self.receipts("A")
        self.assertEqual(restored["worker_exit_codes"], {"worker-1": 7, "worker-2": 9})
        self.assertNotIn(private, journal.read_text())

    def test_receipt_counts_observed_worker_usage_only_when_batch_total_is_unavailable(self):
        state = {"workers": {
            "a": {"metrics": {"usage": {"inputTokens": 9, "outputTokens": 4, "cacheReadTokens": 20}}},
            "b": {"metrics": {"usage": {"totalTokens": 7}}},
            "c": {"metrics": {"usage": {"totalTokens": 1.5}}},
            "d": {"metrics": {"usage": {"input_tokens": 4, "cached_input_tokens": 5}}},
        }}
        self.assertEqual(queue.reported_tokens(state), 20)
        state["budgetUsage"] = {"reportedTokens": 0}
        self.assertEqual(queue.reported_tokens(state), 0)
        self.assertIsNone(queue.reported_tokens({"workers": {"a": {"metrics": {"usage": {"cacheReadTokens": 2}}}}}))

    def test_receipt_rejects_stale_quota_and_estimates_and_distinguishes_worker_exit(self):
        self.add("A")
        self.tick()
        self.runner.finish(0, "failed")
        _, run_dir, _, _ = self.runner.calls[0]
        state = queue.read_record(run_dir / "state.json")
        state["budgetUsage"] = {"reportedTokens": True, "estimatedPromptTokens": 700}
        queue.alethe.atomic_write_json(run_dir / "state.json", state)
        outcome = run_dir / "workers/worker/outcome.json"
        start = queue.alethe.timestamp(state["startedAt"])
        queue.alethe.atomic_write_json(outcome, {
            **queue.read_record(outcome), "exitCode": 7, "provider": "codex",
            "quota": {"provider": "codex", "observedAt": (start - dt.timedelta(seconds=1)).isoformat(),
                      "windows": {"5h": {"usedPercent": 5, "resetsAt": (start + dt.timedelta(hours=1)).isoformat()}}},
        })
        self.tick()
        receipt, = self.receipts("A")
        self.assertIsNone(receipt["exit_code"])
        self.assertEqual(receipt["worker_exit_codes"], {"worker-1": 7})
        self.assertIsNone(receipt["reported_tokens"])
        self.assertEqual(receipt["quota_after"], {"5h": None, "week": None})

    def test_receipt_records_selected_profile_quota_and_resolved_workers(self):
        self.quota_sample("profile-a", short=(85, 150), weekly=(20, 240))
        self.quota_sample("profile-b", short=(35, 75), weekly=(40, 240))
        self.add("A", ["profile-a", "profile-b"], cost="medium")
        self.tick()
        _, run_dir, profile, _ = self.runner.calls[0]
        self.assertEqual(profile, self.root / "profile-b")
        queue.alethe.atomic_write_json(run_dir / "plan.json", {"workers": [
            {"id": "worker", "provider": "codex", "model": "gpt-example", "effort": "high",
             "cwd": str(self.root), "estimatedPromptTokens": 123, "why": "private-prompt"},
            {"id": "review", "provider": "claude", "model": "sk-fake-secret", "effort": str(self.root)},
            {"id": "default", "provider": "codex", "model": str(self.root / "private-model")},
        ]})
        self.quota_sample("profile-a", short=(99, 150), weekly=(99, 240))
        self.quota_sample("profile-b", short=(52, 75), weekly=(44, 240))
        self.runner.finish(0, "succeeded")
        handshake = run_dir.parent / "runner.json"
        queue.alethe.atomic_write_json(handshake, {**queue.read_record(handshake), "exit_code": 0})
        state = queue.read_record(run_dir / "state.json")
        state["budgetUsage"] = {"reportedTokens": 42, "estimatedPromptTokens": 999}
        queue.alethe.atomic_write_json(run_dir / "state.json", state)
        outcome = run_dir / "workers/worker/outcome.json"
        observed = queue.alethe.timestamp(state["startedAt"]) + dt.timedelta(seconds=1)
        window = {"usedPercent": 51, "resetsAt": (observed + dt.timedelta(hours=2)).isoformat()}
        queue.alethe.atomic_write_json(outcome, {
            **queue.read_record(outcome), "exitCode": 0, "provider": "codex",
            "metrics": {"usage": {"outputTokens": 42}},
            "quota": {"provider": "codex", "source": "private-source", "observedAt": observed.isoformat(),
                      "windows": {"5h": window, "week": dict(window, usedPercent=True)}},
        })
        self.tick()
        self.tick()

        receipt, = self.receipts("A")
        dispatch, = self.dispatches()
        self.assertEqual(receipt["attempt_id"], dispatch["attempt_id"])
        self.assertEqual(receipt["profile"], dispatch["profile"])
        self.assertRegex(receipt["profile"], r"^codex-[0-9a-f]{16}$")
        self.assertEqual(dispatch["quota_before"]["5h"]["remaining_percent"], 65)
        self.assertEqual(dispatch["quota_before"]["week"]["remaining_percent"], 60)
        self.assertEqual(receipt["quota_before"], {"5h": None, "week": None})
        self.assertEqual(receipt["quota_after"]["5h"]["remaining_percent"], 49)
        self.assertIsNone(receipt["quota_after"]["week"])
        self.assertEqual(receipt["reported_tokens"], 42)
        self.assertEqual(receipt["exit_code"], 0)
        self.assertEqual(receipt["worker_exit_codes"], {"worker-1": 0})
        self.assertEqual(receipt["duration_seconds"], 2.5)
        self.assertEqual(receipt["workers"], [
            {"id": "worker-1", "provider": "codex", "model": "gpt-example", "effort": "high"},
            {"id": "worker-2", "provider": "claude", "model": None, "effort": None},
            {"id": "worker-3", "provider": "codex", "model": None, "effort": None},
        ])
        self.assertEqual(receipt["result"], "succeeded")
        log = (self.directory / "events.jsonl").read_text(encoding="utf-8")
        for private in ("profile-b", "private-model", "private-prompt", "private-source", "fake-secret", "Tokens", "run_dir"):
            self.assertNotIn(private, log)

    def test_receipt_does_not_reuse_old_quota_or_guess_interrupted_duration(self):
        self.quota_sample("profile-a", short=(10, 150), weekly=(20, 240))
        self.add("A", max_attempts=1)
        self.tick()
        self.runner.births.clear()
        self.runner.drained(0)
        # A new write without its own timestamp cannot prove a new observation.
        rollout = self.root / "profile-a/sessions/rollout-fake.jsonl"
        event = json.loads(rollout.read_text(encoding="utf-8"))
        del event["timestamp"]
        with rollout.open("a", encoding="utf-8") as output:
            output.write(json.dumps(event) + "\n")
        self.tick()
        receipt, = self.receipts("A")
        self.assertEqual(receipt["quota_before"], {"5h": None, "week": None})
        self.assertIsNone(receipt["reported_tokens"])
        self.assertIsNone(receipt["exit_code"])
        self.assertEqual(receipt["quota_after"], {"5h": None, "week": None})
        self.assertIsNone(receipt["duration_seconds"])
        self.assertIsNone(receipt["workers"])
        self.assertEqual(receipt["result"], "interrupted")

    def test_unreadable_quota_does_not_prevent_completion(self):
        self.add("A")
        self.tick()
        self.runner.finish(0, "timed_out")
        with patch.object(queue, "latest_windows", side_effect=AssertionError("private path")):
            self.tick()
        receipt, = self.receipts("A")
        self.assertEqual(receipt["quota_after"], {"5h": None, "week": None})
        self.assertEqual(receipt["result"], "timeout")
        self.assertEqual(self.tasks()["A"]["state"], "timeout")
        self.assertNotIn("private path", json.dumps(receipt))

    def test_chain_and_idempotent_ticks(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.tick()
        first = (self.directory / "queue.json").read_bytes()
        self.tick()
        self.assertEqual(first, (self.directory / "queue.json").read_bytes())
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")
        self.assertEqual(self.tasks()["B"]["state"], "running")
        self.runner.finish(1, "succeeded")
        self.tick()
        self.assertEqual(self.tasks()["B"]["state"], "succeeded")
        events = [json.loads(line) for line in (self.directory / "events.jsonl").read_text().splitlines()]
        self.assertEqual([event["id"] for event in events if event["event"] == "dispatch"], ["A", "B"])

    def test_concurrent_cli_add_preserves_both_tasks(self):
        cli = [sys.executable, "-B", str(SCRIPT), "--dir", str(self.directory)]
        with ExitStack() as stack:
            processes = []
            for name in ("A", "B"):
                args = cli + ["add", name, "--plan", str(self.plan),
                              "--checkpoint", str(self.checkpoint),
                              "--codex-home", str(self.root / "profile-a")]
                child = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                stack.enter_context(child)
                stack.callback(lambda process: process.kill() if process.poll() is None else None, child)
                processes.append(child)
            for child in processes:
                _, stderr = child.communicate(timeout=15)
                self.assertEqual(child.returncode, 0, stderr.decode(errors="replace"))
        self.assertEqual(set(self.tasks()), {"A", "B"})

    def test_failure_blocks_only_dependents(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.add("C", depends_on=["B"])
        self.add("D")
        self.tick()
        self.runner.finish(0, "failed")
        self.tick()
        self.assertEqual([self.tasks()[name]["state"] for name in "ABCD"],
                         ["failed", "blocked", "blocked", "running"])

    def test_invalid_mode_rejected_at_add_and_after_plan_edit(self):
        self.add("A")
        raw = queue.read_record(self.plan)
        raw["workers"][0]["mode"] = "workspace-write"
        queue.alethe.atomic_write_json(self.plan, raw)
        with self.assertRaisesRegex(ValueError, "mode must be read-only or write"):
            self.add("B")
        self.tick()
        self.assertNotIn("B", self.tasks())
        self.assertIn("mode must be read-only or write", self.tasks()["A"]["reason"])
        self.assertFalse(self.runner.calls)

    def test_preflight_preserves_safe_plan_error_without_private_arguments(self):
        self.add("A")
        self.add("B")
        errors = [queue.alethe.PlanError("worker worker mode must be read-only or write"),
                  queue.alethe.PlanError("cannot read task file private-brief: private-detail")]
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(Mock(side_effect=errors))
        self.assertIn("mode must be read-only or write", self.receipts("A")[0]["reason"])
        self.assertIn("task file", self.receipts("B")[0]["reason"])
        self.assertNotIn("private-", (self.directory / "events.jsonl").read_text())

    def multi_plan(self, count=2):
        raw = queue.read_record(self.plan)
        raw["workers"] = [dict(raw["workers"][0], id=f"w{i}") for i in range(count)]
        queue.alethe.atomic_write_json(self.plan, raw)
        self.add("A", ["profile-a", "profile-b"], max_attempts=4, heavy=True)
        self.add("B", "profile-c", depends_on=["A"])
        self.tick()

    def interrupt_partial(self, worker, status="interrupted", **fields):
        _, folder, _, pid = self.runner.calls[-1]
        del self.runner.births[pid]
        state = queue.read_record(folder / "state.json")
        state["status"] = status
        queue.alethe.atomic_write_json(folder / "state.json", state)
        queue.alethe.atomic_write_json(folder / "workers" / worker / "outcome.json",
                                       {"id": worker, "status": "succeeded", **fields})
        self.runner.drained(-1)
        return folder

    def worker_ids(self):
        return [[w["id"] for w in queue.read_record(plan)["workers"]] for plan, *_ in self.runner.calls]

    def test_partial_receipt_keeps_worker_identity_private_across_restart(self):
        pending, done = "pending.X9-a", "done_Y7.b"
        plan = queue.read_record(self.plan)
        plan["workers"] = [dict(plan["workers"][0], id=name) for name in (pending, done)]
        queue.alethe.atomic_write_json(self.plan, plan)
        self.add("A", max_attempts=2)
        self.tick()
        folder = self.interrupt_partial(done, exitCode=0)
        shutil.copyfile(self.runner.calls[0][0], folder / "plan.json")
        self.memory.return_value = 0
        self.tick()
        journal = self.directory / "queue.json"
        for source in (self.events(), queue.read_record(journal)["tasks"]["A"]["history"]):
            for name in (pending, done):
                self.assertNotIn(name, json.dumps(source))
        receipt, = self.receipts("A")
        self.assertEqual(receipt["completed_workers"], ["worker-2"])
        self.assertEqual(receipt["worker_exit_codes"], {"worker-2": 0})
        output = StringIO()
        with (patch.object(sys, "argv", ["queue.py", "--dir", str(self.directory), "status"]),
              redirect_stdout(output)):
            self.assertEqual(queue.main(), 0)
        for name in (pending, done):
            self.assertNotIn(name, output.getvalue())
        self.memory.return_value = 8192
        self.tick()
        self.assertEqual(self.worker_ids(), [[pending, done], [pending]])

    def test_legacy_partial_receipt_migrates_once_and_resumes_with_original_id(self):
        self.multi_plan()
        self.interrupt_partial("w1")
        self.memory.return_value = 0
        self.tick()
        journal = self.directory / "queue.json"
        data = queue.read_record(journal)
        task = data["tasks"]["A"]
        del task["completed_by_attempt"]
        task["attempt"]["completed_workers"] = ["w1"]
        receipt, = [e for e in task["history"] if "result" in e]
        del receipt["completed_workers_anonymized"]
        receipt["completed_workers"] = ["w1"]
        queue.alethe.atomic_write_json(journal, data)
        (self.directory / "events.jsonl").write_text(json.dumps(receipt) + "\n", encoding="utf-8")
        task = self.tasks()["A"]
        self.assertNotIn("completed_workers", task["attempt"])
        for source in (self.events(), task["history"]):
            self.assertNotIn("w1", json.dumps(source))
        self.memory.return_value = 8192
        self.tick()
        self.assertEqual(self.worker_ids(), [["w0", "w1"], ["w0"]])

    def test_partial_receipt_labels_cannot_replace_missing_private_evidence(self):
        self.multi_plan()
        self.interrupt_partial("w1")
        self.memory.return_value = 0
        self.tick()
        journal = self.directory / "queue.json"
        data = queue.read_record(journal)
        del data["tasks"]["A"]["completed_by_attempt"]
        queue.alethe.atomic_write_json(journal, data)
        self.memory.return_value = 8192
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertIn("review completed workers", self.tasks()["A"]["reason"])

    def test_replan_accumulates_success_across_crashes_and_quota(self):
        self.multi_plan(3)
        first = self.interrupt_partial("w0", status="running")
        self.tick()
        self.runner.finish(1, "skipped", "quota_low")
        self.tick()
        last = self.interrupt_partial("w1")
        self.tick()
        self.assertEqual(self.worker_ids(), [["w0", "w1", "w2"], ["w1", "w2"], ["w1", "w2"], ["w2"]])
        self.assertEqual([(r["attempt_id"], r["completed_workers"]) for r in self.receipts("A")
                          if r["result"] == "interrupted"], [(first.parent.name, ["worker-1"]),
                                                           (last.parent.name, ["worker-1"])])
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        self.runner.finish(3, "succeeded")
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")
        self.assertEqual(self.tasks()["B"]["state"], "running")

    def test_replan_preserves_auto_strategy_and_tier_for_last_reader(self):
        plan = {"version": 1, "strategy": "auto", "workers": [
            {"id": "reader", "provider": "codex", "cwd": ".", "task": "Read."},
        ]}
        queue.alethe.atomic_write_json(self.plan, plan)
        self.multi_plan()
        self.interrupt_partial("w0")
        self.tick()
        self.assertEqual(self.worker_ids(), [["w0", "w1"], ["w1"]])
        for path, *_ in self.runner.calls:
            validated = queue.alethe.validate_plan(queue.read_record(path), path, policy_path=self.root / "policy.json")
            self.assertEqual((validated["strategy"], validated["workers"][-1]["tier"]), ("research", "standard"))

    def test_replan_refuses_changed_task_file_even_with_same_ids(self):
        self.multi_plan()
        self.interrupt_partial("w0")
        (self.root / "brief.md").write_text("Different work.", encoding="utf-8")
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertIn("changed", self.tasks()["A"]["reason"])

    def test_replan_rejects_conflicting_success_and_incomplete_manifest(self):
        self.multi_plan()
        folder = self.interrupt_partial("w0", id="w1")
        self.tick()
        state = queue.read_record(folder / "state.json")
        del state["workers"]["w1"]
        queue.alethe.atomic_write_json(folder / "state.json", state)
        queue.alethe.atomic_write_json(folder / "workers/w0/outcome.json", {"id": "w0", "status": "succeeded"})
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.assertEqual(self.tasks()["B"]["state"], "queued")

    def test_replan_never_turns_blocked_worker_into_success(self):
        self.multi_plan()
        self.interrupt_partial("w0", workerStatus="BLOCKED")
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(self.tasks()["A"]["state"], "failed")
        self.assertEqual(self.tasks()["B"]["state"], "blocked")

    def test_blocked_worker_cannot_hide_conflict_in_either_order(self):
        self.multi_plan()
        folder = self.interrupt_partial("w0", workerStatus="BLOCKED")
        queue.alethe.atomic_write_json(folder / "workers/w1/outcome.json", {
            "id": "w1", "status": "succeeded", "workerStatus": "DONE",
        })
        state = queue.read_record(folder / "state.json")
        state["workers"]["w1"].update(status="succeeded", workerStatus="BLOCKED")
        for order in (("w0", "w1"), ("w1", "w0")):
            state["workers"] = {key: state["workers"][key] for key in order}
            with self.subTest(order=order), self.assertRaisesRegex(ValueError, "conflicting worker outcome"):
                queue.Queue.plan_result(self.tasks()["A"], state)

    def test_interrupted_batch_preserves_published_timeout(self):
        self.multi_plan()
        folder = self.interrupt_partial("w0")
        queue.alethe.atomic_write_json(folder / "workers/w1/outcome.json", {
            "id": "w1", "status": "timed_out", "timedOut": True, "failureKind": "timed_out",
        })
        self.tick()
        self.tick()
        self.assertEqual(self.worker_ids(), [["w0", "w1"]])
        self.assertEqual([r["result"] for r in self.receipts("A")], ["timeout"])
        self.assertEqual(self.tasks()["A"]["state"], "timeout")
        self.assertEqual(self.tasks()["B"]["state"], "blocked")
        self.assertFalse((self.directory / "heavy.lock").exists())

    def test_running_batch_with_pending_worker_cannot_replay_terminal_timeout(self):
        self.multi_plan(3)
        folder = self.interrupt_partial("w0", status="running")
        queue.alethe.atomic_write_json(folder / "workers/w1/outcome.json", {
            "id": "w1", "status": "timed_out", "timedOut": True,
        })
        self.tick()
        self.assertEqual(self.worker_ids(), [["w0", "w1", "w2"]])
        self.assertEqual(self.tasks()["A"]["state"], "timeout")
        self.assertEqual(self.tasks()["B"]["state"], "blocked")

    def test_conflicting_worker_handoffs_hold_reservation_and_dependents(self):
        self.multi_plan()
        folder = self.interrupt_partial("w0", workerStatus="DONE")
        state = queue.read_record(folder / "state.json")
        state["workers"]["w0"].update(status="succeeded", workerStatus="BLOCKED")
        queue.alethe.atomic_write_json(folder / "state.json", state)
        self.tick()
        self.assertEqual(self.worker_ids(), [["w0", "w1"]])
        self.assertFalse(self.receipts("A"))
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        queue.alethe.atomic_write_json(folder / "workers/w1/outcome.json", {"id": "w1", "status": "succeeded"})
        state["status"] = "done"
        queue.alethe.atomic_write_json(folder / "state.json", state)
        self.tick()
        self.assertFalse(self.receipts("A"))
        self.assertEqual(self.tasks()["A"]["state"], "running")
        self.assertEqual(self.tasks()["B"]["state"], "queued")

    def test_replan_requires_final_results_even_on_last_reduced_batch(self):
        self.multi_plan()
        self.interrupt_partial("w0")
        self.tick()
        self.runner.finish(1, "succeeded")
        (self.runner.calls[1][1] / "workers/w1/outcome.json").unlink()
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "running")
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.assertEqual(self.tasks()["B"]["state"], "queued")

    def test_replan_cannot_skip_worker_with_null_or_contradictory_evidence(self):
        self.multi_plan()
        folder = self.interrupt_partial("w0")
        outcome = folder / "workers/w0/outcome.json"
        queue.alethe.atomic_write_json(outcome, None)
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        queue.alethe.atomic_write_json(outcome, {"id": "w0", "status": "succeeded"})
        state = queue.read_record(folder / "state.json")
        state["workers"]["w0"]["status"] = "failed"
        queue.alethe.atomic_write_json(folder / "state.json", state)
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertTrue((self.directory / "heavy.lock").exists())

    def test_replan_does_not_repeat_workers_if_attempt_plan_was_replaced(self):
        self.multi_plan()
        folder = self.interrupt_partial("w0")
        queue.alethe.atomic_write_json(folder.parent / "plan.json", queue.read_record(self.plan))
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertTrue((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows Job proof")
    def test_replan_after_operator_recovery(self):
        self.multi_plan()
        folder = self.interrupt_partial("w0")
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.tick(self.runner.launch, Mock(side_effect=PermissionError))
            instance.recover("A", folder.parent.name)
        self.tick()
        self.assertEqual(self.worker_ids(), [["w0", "w1"], ["w1"]])

    def test_pid_reuse_retries_once_with_checkpoint_and_previous_run(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.tick()
        _, previous_run, _, pid = self.runner.calls[0]
        self.runner.births[pid] += 10_000_000  # identical PID, different process
        self.runner.drained(0)
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 2)
        plan, _, _, retry_pid = self.runner.calls[1]
        worker = queue.read_record(plan)["workers"][0]
        self.assertIn("Original brief.", worker["task"])
        self.assertIn(str(self.checkpoint), worker["task"])
        self.assertIn(str(previous_run), worker["task"])
        self.assertEqual(worker["mode"], "write")
        self.assertIs(worker["isolate"], True)
        self.assertEqual(worker["cwd"], str(self.root))
        del self.runner.births[retry_pid]
        self.runner.drained(1)
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 2)
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertEqual(self.tasks()["B"]["state"], "blocked")

    @unittest.skipUnless(os.name == "nt", "Windows venv redirector")
    def test_plan_tick_refuses_windows_venv_before_dispatch(self):
        self.add("A")
        cli = [str(SCRIPT), "--dir", str(self.directory), "tick"]
        with (patch.object(sys, "argv", cli), patch.object(sys, "prefix", str(self.root / "venv")),
              patch.dict(os.environ),
              patch.object(queue.Queue, "dispatch") as launch,
              redirect_stderr(StringIO()) as errors):
            os.environ.pop(queue.alethe.WORKER_ENV_FLAG, None)
            os.environ.pop(queue.GATE_ALLOWLIST_ENV, None)
            self.assertEqual(queue.main(), 2)
        self.assertIn("base Python", errors.getvalue())
        self.assertEqual(self.tasks()["A"]["attempts"], 0)
        launch.assert_not_called()

    def test_incident_1148_launcher_pid_switch_never_redispatches_live_runner(self):
        self.add("A", heavy=True)
        self.tick()
        _, run_dir, _, launcher = self.runner.calls[0]
        actual = launcher + 1
        birth = self.runner.births.pop(launcher) + 10000
        self.runner.births[actual] = birth
        state = queue.read_record(run_dir / "state.json")
        state.update(runnerPid=actual, startedAt=(
            queue.alethe.timestamp(state["startedAt"]) + dt.timedelta(milliseconds=10)).isoformat())
        queue.alethe.atomic_write_json(run_dir / "state.json", state)
        # The old launcher left only its own birth, with no runner handshake.
        (run_dir.parent / "runner.json").unlink()
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.tasks["A"]["attempt"].pop("runner_pid", None)
            instance.save()
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertFalse(self.receipts("A"))
        self.assertTrue((self.directory / "heavy.lock").exists())

    def test_interrupted_after_success_does_not_redispatch(self):
        self.add("A", heavy=True)
        self.tick()
        self.runner.finish(0, "succeeded")
        state_path = self.runner.calls[0][1] / "state.json"
        state = queue.read_record(state_path)
        state["status"] = "interrupted"
        queue.alethe.atomic_write_json(state_path, state)
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")
        self.assertIsNone(self.tasks()["A"]["retry_from"])
        self.assertEqual([r["result"] for r in self.receipts("A")], ["succeeded"])
        self.assertFalse((self.directory / "heavy.lock").exists())

    def test_no_retry_without_job_proof_even_if_runner_disappears(self):
        self.add("A", heavy=True)
        self.tick()
        _, run_dir, _, pid = self.runner.calls[0]
        self.runner.births.clear()
        self.tick()
        (run_dir / "state.json").unlink()
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertTrue((self.directory / "heavy.lock").is_file())
        task = self.tasks()["A"]
        self.assertEqual(task["attempt"]["runner_pid"], pid)
        self.assertIn("recover A", task["reason"])
        self.runner.drained(0)
        self.tick()
        self.assertEqual(len(self.runner.calls), 2)

    def test_legacy_interrupted_task_cannot_bypass_recovery(self):
        self.add("A")
        self.tick()
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            task = instance.tasks["A"]
            task.update(state="interrupted", retry_from=task["run_dir"], attempt={})
            instance.save()
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertIn("recover A", self.tasks()["A"]["reason"])

    def test_denied_probe_keeps_profile_and_lock_despite_terminal_state(self):
        self.add("A", heavy=True)
        self.add("B")
        self.tick()
        self.runner.finish(0, "succeeded")

        def denied(pid):
            raise PermissionError

        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(self.runner.launch, denied)
        self.assertIn("recover A", self.tasks()["A"]["reason"])
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.assertEqual(len(self.runner.calls), 1)
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")

    def test_recover_rejects_non_windows_before_reading_another_kernel_boot_id(self):
        self.add("A", heavy=True)
        self.tick()
        self.runner.births.clear()
        self.tick()
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.tasks["A"]["run_dir"] = r"C:\queue\runs\attempt\run"
            with (patch.object(queue, "os", SimpleNamespace(name="posix")),
                  patch.object(queue, "Path", PurePosixPath),
                  patch.object(queue, "boot_id", side_effect=AssertionError("foreign kernel queried")),
                  self.assertRaisesRegex(ValueError, "Windows")):
                instance.recover("A", "")
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertTrue((self.directory / "heavy.lock").exists())

    def held_plan(self):
        self.add("A", heavy=True)
        self.tick()
        folder = self.runner.calls[0][1].parent
        (folder / "runner.json").unlink()
        self.tick()
        return folder.name

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_same_boot_with_advanced_clock_retains_lock(self):
        token = self.held_plan()
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            attempt = instance.tasks["A"]["attempt"]
            del attempt["boot_counter"], attempt["job_name"]
            attempt["boot"] = uuid.uuid4().hex
            instance.save()
            # Shift only the kernel's adjustable BootTime. Read PID 4 for real.
            later = attempt["runner_birth"] + 86400 * 10_000_000
            with patch.object(queue, "windows_boot_time", return_value=later), self.assertRaises(ValueError):
                instance.recover("A", token)
        self.assertTrue((self.directory / "heavy.lock").is_file())
        self.assertEqual(self.tasks()["A"]["state"], "running")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_reads_real_windows_system_log(self):
        self.assertGreater(queue.verify_legacy_boot_log(), 0)

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_clock_rollback_then_correction_retains_lock(self):
        token = self.held_plan()
        boot = queue.reservation_filetime("2024-01-01T10:00:00Z")
        log = system_log(clock_change(103, "09:06:00", "10:06:00"),
                         clock_change(101, "10:01:00", "09:01:00"), system_event(99))
        with (queue.queue_lock(self.directory),
              patch.object(queue, "windows_boot_time", return_value=boot),
              patch.object(queue, "windows_system_birth", return_value=boot + 1),
              patch.object(queue, "system_tool", return_value=log)):
            instance = queue.Queue(self.directory)
            instance.tasks["A"]["attempt"] = {
                "windows_machine": queue.windows_machine_id(), "boot": uuid.uuid4().hex,
                "reserved_at": "2024-01-01T09:05:00Z",
                "runner_birth": queue.reservation_filetime("2024-01-01T09:05:01Z"),
            }
            instance.save()
            with self.assertRaises(ValueError):
                instance.recover("A", token)
        self.assertTrue((self.directory / "heavy.lock").is_file())
        self.assertEqual(self.tasks()["A"]["state"], "running")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_small_clock_steps_accumulate(self):
        log = system_log(clock_change(103, "09:06:00", "09:06:50"), clock_change(102, "09:05:00", "09:05:50"),
                         clock_change(101, "10:01:00", "10:00:10"), system_event(99))
        with patch.object(queue, "system_tool", return_value=log), self.assertRaises(ValueError):
            queue.verify_legacy_boot_log()

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_requires_unambiguous_system_log_since_latest_boot(self):
        record = {"reserved_at": "2001-01-01T00:00:00Z", "boot": uuid.uuid4().hex,
                  "windows_machine": queue.windows_machine_id()}
        marker = system_event(99)
        jump = clock_change(100, "10:01:00.0000001", "10:00:00")
        boot = queue.reservation_filetime("2024-01-01T10:00:00Z")
        with (patch.object(queue, "windows_boot_time", return_value=boot),
              patch.object(queue, "windows_system_birth", return_value=boot + 1),
              patch.object(queue, "system_tool") as read):
            for log in (
                    system_log(), system_log(clock_change(100, "10:01:00", "10:01:01")),
                    system_log(jump, marker),
                    system_log(clock_change(100, "10:00:00", "10:01:00.0000001"), marker),
                    system_log(system_event(100, "Eventlog", 104), marker),
                    system_log(system_event(100, "Kernel-General", 1), marker),
                    system_log(jump.replace("OldTime", "NewTime"), marker),
                    system_log(jump.replace("10:01:00.0000001", "invalid"), marker),
                    system_log(system_event("unknown")), system_log(system_event(100, "Other"), marker),
                    system_log(marker.replace("99", "99<Extra/>")),
                    system_log(marker.replace("<Channel>System", "<Channel>Application")),
                    system_log(marker, marker), system_log(marker, jump),
                    system_log("<unexpected/>", marker), system_log("<broken", marker),
                    subprocess.CompletedProcess([], 1, system_log(marker).stdout, b""),
                    subprocess.CompletedProcess([], 0, system_log(marker).stdout, b"warning")):
                read.return_value = log
                with self.subTest(log=log), self.assertRaises((ValueError, OSError)):
                    queue.recovery_proof(record)
            read.side_effect = PermissionError()
            with self.assertRaises(OSError):
                queue.recovery_proof(record)
            read.side_effect = None
            read.return_value = system_log(
                clock_change(105, "10:00:30", "10:00:00"),
                clock_change(103, "10:01:00.0000001", "10:01:00.0000002"),
                marker, clock_change(98, "15:00:00", "09:00:00"), system_event(90))
            self.assertEqual(queue.recovery_proof(record), "reboot")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_requires_fixed_time_after_every_attempt_timestamp(self):
        reserved = queue.reservation_filetime("2024-01-01T00:00:00Z")
        record = {"reserved_at": "2024-01-01T00:00:00Z", "boot": uuid.uuid4().hex,
                  "windows_machine": queue.windows_machine_id(), "runner_birth": reserved + 1,
                  "owner": {"birth": reserved + 2}, "child": {"birth": reserved + 3}}
        with (patch.object(queue, "system_tool", return_value=system_log(system_event(99))),
              patch.object(queue, "windows_boot_time", return_value=reserved + 10),
              patch.object(queue, "windows_system_birth") as system):
            for value in (None, True, "unknown", 0, reserved + 3, PermissionError()):
                system.side_effect = value if isinstance(value, Exception) else None
                system.return_value = value
                with self.subTest(value=value), self.assertRaises((ValueError, OSError)):
                    queue.recovery_proof(record)
            system.side_effect = None
            system.return_value = reserved + 4
            self.assertEqual(queue.recovery_proof(record), "reboot")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_plan_constant_guid_and_no_handshake_after_kernel_boot(self):
        token = self.held_plan()
        with (queue.queue_lock(self.directory), patch.object(queue, "boot_id", return_value=uuid.uuid4().hex),
              patch.object(queue, "system_tool", return_value=system_log(system_event(99)))):
            instance = queue.Queue(self.directory)
            instance.tasks["A"]["attempt"] = {
                "windows_machine": queue.windows_machine_id(), "boot": queue.boot_id(),
                "reserved_at": "2001-01-01T00:00:00+00:00", "runner_birth": 126227808010000000,
            }
            instance.save()
            queue.Queue(self.directory).recover("A", token)
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertFalse((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_plan_needs_both_times_strictly_before_boot_and_same_machine(self):
        token = self.held_plan()
        stamp = "2024-01-01T00:00:00.123456+00:00"
        reserved = queue.reservation_filetime(stamp)
        birth = reserved + 100
        record = {"reserved_at": stamp, "runner_birth": birth, "boot": uuid.uuid4().hex,
                  "windows_machine": queue.windows_machine_id()}
        with (queue.queue_lock(self.directory), patch.object(queue, "windows_boot_time") as boot,
              patch.object(queue, "system_tool", return_value=system_log(system_event(99)))):
            instance = queue.Queue(self.directory)
            for timestamp, changes in (
                    (birth, {}), (birth - 1, {}), (reserved, {"runner_birth": reserved - 1}),
                    (birth + 1, {"reserved_at": "2024-01-01T00:00:00"}),
                    (birth + 1, {"reserved_at": None}), (birth + 1, {"runner_birth": None}),
                    (birth + 1, {"runner_birth": True}), (birth + 1, {"runner_birth": str(birth)}),
                    (birth + 1, {"windows_machine": "f" * 64}), (birth + 1, {"boot": ""}),
                    (None, {})):
                boot.return_value = timestamp
                instance.tasks["A"]["attempt"] = {**record, **changes}
                with self.subTest(timestamp=timestamp, changes=list(changes)), self.assertRaises(ValueError):
                    instance.recover("A", token)
                self.assertTrue((self.directory / "heavy.lock").is_file())
                self.assertEqual(instance.tasks["A"]["state"], "running")
            boot.return_value = birth + 1  # One FILETIME tick, below float resolution.
            instance.tasks["A"]["attempt"] = record
            instance.recover("A", token)
        self.assertFalse((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_restart_needs_counter_advance_and_later_kernel_time(self):
        token = self.held_plan()
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            attempt = instance.tasks["A"]["attempt"]
            del attempt["job_name"]
            count, birth = attempt["boot_counter"], attempt["runner_birth"]
            for counter, boot in ((count, birth + 10), (count - 1, birth + 10), (count + 1, birth)):
                with (patch.object(queue, "boot_id", return_value=counter),
                      patch.object(queue, "windows_boot_time", return_value=boot),
                      self.assertRaises(ValueError)):
                    instance.recover("A", token)
                self.assertTrue((self.directory / "heavy.lock").is_file())
            with simulated_restart(), patch.object(queue, "system_tool", side_effect=AssertionError("legacy log")):
                instance.recover("A", token)
        self.assertEqual(self.tasks()["A"]["attempt"]["cleanup"], "reboot")

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_recover_rejects_wrong_job_name_and_open_errors(self):
        import ctypes

        token = self.held_plan()
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            attempt = instance.tasks["A"]["attempt"]
            name = attempt["job_name"]
            for invalid in (None, "", queue.attempt_job_name(uuid.uuid4().hex)):
                attempt["job_name"] = invalid
                with self.assertRaises(ValueError):
                    instance.recover("A", token)
            attempt["job_name"] = name
            kernel = SimpleNamespace(OpenJobObjectW=Mock(return_value=None))
            for error in (0, 3, 5, 6):
                with (patch.object(queue.alethe, "windows_kernel", return_value=kernel),
                      patch.object(ctypes, "get_last_error", return_value=error),
                      self.assertRaises(OSError)):
                    instance.recover("A", token)
            self.assertTrue((self.directory / "heavy.lock").is_file())
            self.assertEqual(instance.tasks["A"]["state"], "running")

    @contextmanager
    def contended_supervisor(self, *, release_after=11, recover=False):
        import msvcrt

        self.add("A", heavy=True)
        with ExitStack() as tick:
            tick.enter_context(queue.queue_lock(self.directory))
            instance = queue.Queue(self.directory)
            instance.tick(launch=lambda plan, run_dir, profile: run_dir.mkdir())
            run_dir = Path(instance.tasks["A"]["run_dir"])
            elapsed = 0

            def advance(seconds):
                nonlocal elapsed
                elapsed += seconds
                if elapsed >= release_after:
                    if recover:
                        instance.reconcile(instance.tasks["A"], self.runner.births.get)
                        with simulated_restart():
                            instance.recover("A", run_dir.parent.name)
                    tick.close()

            # Keep the real byte lock, but skip the CRT's ten-second wait on contention.
            clock = SimpleNamespace(monotonic=lambda: elapsed, sleep=advance)
            with (patch.object(msvcrt, "LK_LOCK", msvcrt.LK_NBLCK),
                  patch.object(queue, "time", clock),
                  patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
                  patch.object(sys, "prefix", sys.base_prefix)):
                yield run_dir.parent / "plan.json"

    @unittest.skipUnless(os.name == "nt", "Windows byte lock")
    def test_supervisor_outwaits_tick_and_records_runner(self):
        original = object()

        def attach(command, output, record_child, *, job_name, inherited_job, metrics_dir):
            self.assertEqual(job_name, queue.attempt_job_name(plan.parent.name))
            self.assertIs(inherited_job, original)
            record_child(os.getpid())
            return 0, False

        with self.contended_supervisor() as plan, patch.object(queue, "run_gate", side_effect=attach):
            queue.run_plan_process("_supervise", plan, self.root / "policy.json", original)
        self.assertEqual(queue.read_record(plan.parent / "runner.json"), {
            "expected_pid": os.getpid(), "expected_birth": queue.windows_process_birth(os.getpid()),
        })
        self.assertTrue((self.directory / "heavy.lock").is_file())

    def test_runner_timeout_uses_effective_policy_or_serial_worker_limits(self):
        policy = self.root / "policy.json"
        plan = {"defaultTimeoutSeconds": 13, "workers": [{}, {"timeoutSeconds": 17}]}
        grace = 15 * 60 + 2 * 5 * 60
        self.assertEqual(queue.runner_timeout(plan, policy), 13 + 17 + grace)
        queue.alethe.atomic_write_json(policy, {"budget": {"maxWallSeconds": 7}})
        self.assertEqual(queue.runner_timeout(plan, policy), 7 + grace)
        plan["budget"] = {"maxWallSeconds": 11}
        self.assertEqual(queue.runner_timeout(plan, policy), 11 + grace)
        plan["workers"].append({})
        self.assertEqual(queue.runner_timeout(plan, policy), 11 + grace + 5 * 60)

    @unittest.skipUnless(os.name == "nt", "Windows byte lock")
    def test_supervisor_bounds_runner_without_certifying_failed_drain(self):
        payload = queue.read_record(self.plan)
        payload["budget"] = {"maxWallSeconds": 23}
        queue.alethe.atomic_write_json(self.plan, payload)
        with (self.contended_supervisor() as plan,
              patch.object(queue, "run_gate", side_effect=queue.GateCleanupError("not empty")) as gate,
              self.assertRaises(queue.GateCleanupError)):
            queue.run_plan_process("_supervise", plan, self.root / "policy.json", object())
        self.assertEqual(gate.call_args.args[0]["timeout_seconds"], 23 + 15 * 60 + 5 * 60)
        self.tick()
        self.assertEqual(self.tasks()["A"]["attempt"]["cleanup"], "pending")
        self.assertTrue((self.directory / "heavy.lock").is_file())
        self.assertFalse((plan.parent / "runner.json").exists())

    @unittest.skipUnless(os.name == "nt", "Windows byte lock")
    def test_supervisor_lock_timeout_keeps_reservation(self):
        with (self.contended_supervisor() as plan,
              patch.object(queue, "SUPERVISOR_LOCK_TIMEOUT", 0.4),
              patch.object(queue, "run_gate", side_effect=AssertionError("unlocked launch")),
              self.assertRaisesRegex(TimeoutError, "queue lock")):
            queue.run_plan_process("_supervise", plan, self.root / "policy.json")
        self.assertFalse((plan.parent / "runner.json").exists())
        task = self.tasks()["A"]
        self.assertEqual(task["state"], "running")
        self.assertEqual(task["attempt"]["cleanup"], "pending")
        self.assertTrue((self.directory / "heavy.lock").is_file())

    @unittest.skipUnless(os.name == "nt", "Windows byte lock")
    def test_supervisor_rechecks_reservation_after_waiting(self):
        with (self.contended_supervisor(recover=True) as plan,
              patch.object(queue, "run_gate", side_effect=AssertionError("recovered attempt launched")),
              self.assertRaisesRegex(ValueError, "no authorized plan reservation")):
            queue.run_plan_process("_supervise", plan, self.root / "policy.json")
        self.assertFalse((plan.parent / "runner.json").exists())
        self.assertFalse((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_supervisor_arriving_after_recovery_cannot_start_runner(self):
        token = self.held_plan()
        plan = self.runner.calls[0][0]
        with queue.queue_lock(self.directory), simulated_restart():
            queue.Queue(self.directory).recover("A", token)
        with (patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
              patch.object(queue, "run_gate", side_effect=AssertionError("late launch")),
              patch.object(sys, "prefix", sys.base_prefix),
              self.assertRaisesRegex(ValueError, "no authorized plan reservation")):
            queue.run_plan_process("_supervise", plan, self.root / "policy.json")

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_recover_missing_job_same_boot_without_runner_handshake(self):
        token = self.held_plan()
        with queue.queue_lock(self.directory), self.assertRaises(ValueError):
            queue.Queue(self.directory).recover("A", token)
        self.assertEqual(self.tasks()["A"]["state"], "running")
        self.assertTrue((self.directory / "heavy.lock").is_file())

    def guarded_plan(self, grandchild=False, timeout=False):
        self.add("A", heavy=True)
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.tick(launch=lambda plan, run_dir, profile: run_dir.mkdir())
        folder = Path(self.tasks()["A"]["run_dir"]).parent
        # The real supervisor and runner handshake, with a local stand-in for run_batch.
        script = self.root / "fixture.py"
        script.write_text(f"""
import os, runpy, subprocess, sys
from pathlib import Path
from threading import Event
queue = runpy.run_path({str(Path(__file__).resolve())!r})["queue"]
queue.SCRIPT = Path(__file__)
import ctypes
queue.write_queue_state(Path(sys.argv[2]).parent / (sys.argv[1] + ".console"),
                        bool(ctypes.windll.kernel32.GetConsoleWindow()))
queue.RUNNER_GRACE_SECONDS = 1
queue.WORKER_GRACE_SECONDS = 0
def batch(plan, *args, **kwargs):
    pids = [os.getppid(), os.getpid()]
    if {grandchild}:
        child = subprocess.Popen([sys.executable, "-I", "-c", "from threading import Event; Event().wait(30)"])
        pids.append(child.pid)
    queue.write_queue_state(plan.parent / "ready.json", pids)
    Event().wait(30)
    return 0
queue.alethe.run_batch = batch
if {timeout}:
    queue.SUPERVISOR_LOCK_TIMEOUT = 0
sys.exit(queue.run_plan_process(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]), *map(int, sys.argv[4:])))
""", encoding="utf-8")
        with ExitStack() as startup, patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}):
            if timeout:
                startup.enter_context(queue.queue_lock(self.directory))
            guard = subprocess.Popen([sys._base_executable, "-I", "-B", str(script), "_guard",
                                      str(folder / "plan.json"), str(self.root / "policy.json")],
                                     stdin=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                     creationflags=subprocess.CREATE_NO_WINDOW)
            self.addCleanup(guard.stderr.close)
            self.addCleanup(guard.wait, timeout=10)
            self.addCleanup(guard.kill)
            if timeout:
                guard.wait(timeout=10)
        return folder, guard

    def crash_supervisor(self, *, grandchild=False, kill_guard=False):
        import _winapi
        from threading import Event

        folder, guard = self.guarded_plan(grandchild)
        ready = folder / "ready.json"
        for _ in range(200):
            if ready.exists() or guard.poll() is not None:
                break
            Event().wait(0.05)
        if not ready.exists():
            self.fail(guard.stderr.read() if guard.poll() is not None else "runner did not start")
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).record_tick()
        tree = self.memory_rows(self.directory)[-1]["attempts"][folder.name]
        self.assertGreaterEqual(tree["processes"], 2 if grandchild else 1)
        self.assertGreater(tree["private_working_set_bytes"], 0)
        with ExitStack() as stack:
            handles = []
            for pid in queue.read_record(ready):
                handle = _winapi.OpenProcess(0x100001, False, pid)  # SYNCHRONIZE | PROCESS_TERMINATE
                stack.callback(_winapi.CloseHandle, handle)
                self.assertEqual(_winapi.WaitForSingleObject(handle, 0), _winapi.WAIT_TIMEOUT)
                handles.append(handle)
            if kill_guard:
                guard.kill()
                guard.wait(timeout=10)
            _winapi.TerminateProcess(handles[0], 77)
            guard.wait(timeout=10)
            for handle in handles:
                self.assertEqual(_winapi.WaitForSingleObject(handle, 5000), _winapi.WAIT_OBJECT_0)
        self.tick()
        self.assertTrue((self.directory / "heavy.lock").exists())
        return folder.name

    def recover_guarded(self, token):
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).recover("A", token)
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertEqual(self.tasks()["A"]["attempt"]["cleanup"], "empty")
        self.assertFalse((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_stalled_runner_and_child_are_drained_before_retry(self):
        plan = queue.read_record(self.plan)
        plan["budget"] = {"maxWallSeconds": 2}
        queue.alethe.atomic_write_json(self.plan, plan)
        folder, guard = self.guarded_plan(grandchild=True)
        guard.wait(timeout=12)
        self.assertTrue((folder / "ready.json").exists(), guard.stderr.read())
        readings = self.memory_rows(folder)
        self.assertTrue(any(row["event"] == "active" and row["tree"]["processes"] >= 1 for row in readings))
        self.assertGreaterEqual(readings[-2]["tree"]["processes"], 2)
        self.assertEqual(readings[-1]["tree"]["processes"], 0)
        for mode in ("_guard", "_supervise", "_runner", "_witness"):
            self.assertIs(queue.read_record(folder / (mode + ".console")), False)
        for pid in queue.read_record(folder / "ready.json"):
            self.assertIsNone(queue.windows_process_birth(pid))
        for name in ("runner.json", "guard.json"):
            self.assertIs(queue.read_record(folder / name)["job_empty"], True)
        self.assertTrue((self.directory / "heavy.lock").is_file())
        self.tick()
        self.assertEqual(self.tasks()["A"]["attempts"], 2)

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_guard_recovers_dead_supervisor(self):
        self.recover_guarded(self.crash_supervisor())

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_guard_drains_live_grandchild_before_recovery(self):
        self.recover_guarded(self.crash_supervisor(grandchild=True))

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_dead_guard_and_supervisor_need_original_job_witness(self):
        from threading import Event

        token = self.crash_supervisor(grandchild=True, kill_guard=True)
        plan = self.directory / "runs" / token / "plan.json"
        witness = plan.parent / "witness.json"
        for _ in range(100):
            if witness.exists():
                break
            Event().wait(0.05)
        self.assertEqual(queue.read_record(witness), {"attempt_id": token, "job_empty": True})
        self.assertFalse((plan.parent / "guard.json").exists())
        with (patch.object(subprocess, "Popen", side_effect=AssertionError("second supervisor")),
              self.assertRaises(FileExistsError)):
            queue.guard_plan(plan, self.root / "policy.json")
        read = queue.read_record
        for invalid in (None, {"attempt_id": uuid.uuid4().hex, "job_empty": True},
                        {"attempt_id": token, "job_empty": 1}):
            with (patch.object(queue, "read_record", side_effect=lambda p: invalid if p == witness else read(p)),
                  queue.queue_lock(self.directory), self.assertRaisesRegex(ValueError, "restart")):
                queue.Queue(self.directory).recover("A", token)
            self.assertTrue((self.directory / "heavy.lock").exists())
        self.recover_guarded(token)

    def test_timeout_after_launch_retains_slot_across_ticks(self):
        self.add("A", heavy=True)
        self.add("B")

        def delayed(plan, run_dir, profile):
            self.runner.launch(plan, run_dir, profile)
            raise subprocess.TimeoutExpired(["private-command"], 7)

        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(delayed, self.runner.births.get)
        self.assertIn("timed out", self.tasks()["A"]["reason"])
        self.assertNotIn("private-command", self.tasks()["A"]["reason"])
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.assertFalse(self.receipts("A"))

    @unittest.skipUnless(os.name == "nt", "Windows Task Scheduler")
    def test_scheduler_timeout_never_implies_absence(self):
        with (patch.object(subprocess, "run", side_effect=subprocess.TimeoutExpired(["private"], 30)) as run,
              self.assertRaisesRegex(ValueError, "Task Scheduler.*timed out.*unconfirmed")):
            queue.schedule(self.directory, "remove-schedule")
        self.assertEqual(run.call_count, 1)
        self.assertEqual(run.call_args.kwargs["timeout"], 30)

    @unittest.skipUnless(os.name == "nt", "Windows Task Scheduler")
    @patch.object(sys, "prefix", sys.base_prefix)
    def test_scheduler_mutation_timeout_leaves_result_unconfirmed(self):
        self.directory.mkdir()
        pythonw = self.root / "pythonw.exe"
        pythonw.touch()
        marker = queue.schedule_identity(self.directory)[1]
        xml = queue.schedule_xml(self.directory, marker, "sid", pythonw)
        installed = subprocess.CompletedProcess([], 0, ET.tostring(xml))
        absent = subprocess.CompletedProcess([], 1, b"")
        identity = subprocess.CompletedProcess([], 0, b'"test","S-1-5-21-1"')
        for action, command, before in (("remove-schedule", "/Delete", [installed]),
                                        ("install-schedule", "/Create", [absent, identity])):
            responses = [*before, subprocess.TimeoutExpired(["private"], 30)]
            with (self.subTest(action=action), patch.object(sys, "executable", str(self.root / "python.exe")),
                  patch.object(subprocess, "run", side_effect=responses) as run):
                with self.assertRaisesRegex(ValueError, "Task Scheduler.*timed out.*unconfirmed"):
                    queue.schedule(self.directory, action, apply=True)
                self.assertEqual(run.call_count, len(responses))
                self.assertEqual(run.call_args.args[0][1], command)
                self.assertEqual(run.call_args.kwargs["timeout"], 30)
                self.assertFalse(list(self.directory.glob(".schedule-*.xml")))

    @unittest.skipUnless(os.name == "nt", "Windows byte lock")
    def test_guard_proves_empty_after_supervisor_lock_timeout(self):
        folder, guard = self.guarded_plan(timeout=True)
        self.assertIn(b"timed out waiting", guard.stderr.read())
        self.assertFalse((folder / "runner.json").exists())
        self.tick()
        self.recover_guarded(folder.name)

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_recover_rejects_foreign_or_incomplete_guard_proof(self):
        token = self.held_plan()
        proof = self.directory / "runs" / token / "guard.json"
        for attempt, empty in ((uuid.uuid4().hex, True), (token, False), (token, 1)):
            queue.write_queue_state(proof, {"attempt_id": attempt, "job_empty": empty})
            with queue.queue_lock(self.directory), self.assertRaisesRegex(ValueError, "restart"):
                queue.Queue(self.directory).recover("A", token)
            self.assertTrue((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_recover_reused_empty_job_is_not_the_original(self):
        self.add("A", heavy=True)
        self.tick()
        self.runner.births.clear()
        self.tick()
        token = self.runner.calls[0][1].parent.name
        name = queue.attempt_job_name(token)
        queue.WindowsJob(name).close()
        replacement = queue.WindowsJob(name)
        self.addCleanup(replacement.close)
        self.assertEqual(queue.job_active_processes(replacement.kernel, replacement.handle), 0)
        with queue.queue_lock(self.directory), self.assertRaises(ValueError):
            queue.Queue(self.directory).recover("A", token)
        self.assertTrue((self.directory / "heavy.lock").is_file())
        self.assertEqual(self.tasks()["A"]["state"], "running")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recover_rejects_malformed_token_even_when_it_matches_the_path(self):
        self.add("A")
        self.tick()
        self.runner.births.clear()
        self.tick()
        with queue.queue_lock(self.directory), simulated_restart():
            instance = queue.Queue(self.directory)
            for token in ("", "a" * 31, "x" * 32):
                instance.tasks["A"]["run_dir"] = str(Path(token) / "run")
                with self.subTest(token=token), self.assertRaises(ValueError):
                    instance.recover("A", token)
        self.assertEqual(self.tasks()["A"]["state"], "running")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recover_rejects_a_different_windows_installation(self):
        self.add("A", heavy=True)
        self.tick()
        self.runner.births.clear()
        with (simulated_restart(),
              patch.object(queue, "windows_machine_id", return_value="another")):
            self.tick()
            with queue.queue_lock(self.directory), self.assertRaises(ValueError):
                queue.Queue(self.directory).recover("A", self.runner.calls[0][1].parent.name)
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertTrue((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recover_preserves_completed_plan_after_denied_probe(self):
        self.add("A", heavy=True)
        self.tick()
        self.runner.finish(0, "succeeded")
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(self.runner.launch, Mock(side_effect=PermissionError))
        self.assertIn("recover A", self.tasks()["A"]["reason"])
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).recover("A", self.runner.calls[0][1].parent.name)
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(self.tasks()["A"]["attempt"]["cleanup"], "empty")
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")
        self.assertIsNone(self.tasks()["A"]["retry_from"])
        self.assertFalse((self.directory / "heavy.lock").exists())
        receipt, = self.receipts("A")
        self.assertEqual((receipt["result"], receipt["duration_seconds"]), ("succeeded", 2.5))

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recover_without_job_name_preserves_terminal_outcome_only_after_restart(self):
        self.add("A")
        self.tick()
        _, run_dir, _, _ = self.runner.calls[0]
        handshake = run_dir.parent / "runner.json"
        identity = queue.read_record(handshake)
        self.runner.finish(0, "timed_out")
        queue.alethe.atomic_write_json(handshake, identity)
        self.tick()
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            del instance.tasks["A"]["attempt"]["job_name"]
            with self.assertRaises(ValueError):
                instance.recover("A", run_dir.parent.name)
            with simulated_restart():
                instance.recover("A", run_dir.parent.name)
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "timeout")
        self.assertEqual(len(self.runner.calls), 1)

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recover_after_crash_before_runner_handshake(self):
        self.add("A", heavy=True)

        def crash(plan, run_dir, profile):
            queue.alethe.atomic_write_json(run_dir.parent / "runner.json", {"expected_pid": 123, "expected_birth": 1})
            raise OSError("runner did not confirm startup")

        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.tick(crash)
            token = Path(instance.tasks["A"]["run_dir"]).parent.name
            with self.assertRaises(ValueError):
                instance.recover("A", token)
            self.assertTrue((self.directory / "heavy.lock").is_file())
            with simulated_restart():
                instance.recover("A", token)
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertFalse((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_legacy_identity_requires_explicit_recovery_after_reboot(self):
        self.add("A", heavy=True)
        self.tick()
        _, run_dir, _, _ = self.runner.calls[0]
        (run_dir.parent / "runner.json").unlink()
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.tasks["A"]["attempt"] = {"reserved_at": queue.alethe.now_iso()}
            instance.save()
            instance.tick(self.runner.launch, lambda pid: self.fail("legacy PID is not proof"))
        self.assertIn("recover A", self.tasks()["A"]["reason"])
        cli = [str(SCRIPT), "--dir", str(self.directory), "recover", "A", "--attempt", run_dir.parent.name]
        with (patch.object(sys, "argv", cli), patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
              ExitStack() as stack,
              redirect_stderr(StringIO())):
            self.assertEqual(queue.main(), 2)
            self.assertTrue((self.directory / "heavy.lock").exists())
            stack.enter_context(simulated_restart())
            cli[-1] = uuid.uuid4().hex
            self.assertEqual(queue.main(), 2)
            cli[-1] = run_dir.parent.name
            self.assertEqual(queue.main(), 0)
            self.assertEqual(queue.main(), 2)
        self.tick()
        self.assertEqual(len(self.runner.calls), 2)

    @unittest.skipUnless(os.name == "nt", "Windows WMI")
    def test_external_codex_or_wmi_timeout_defers_writer_without_reservation(self):
        (self.root / ".git").mkdir()
        plan = queue.read_record(self.plan)
        plan["workers"][0]["isolate"] = False
        queue.alethe.atomic_write_json(self.plan, plan)
        self.add("A", heavy=True)
        results = [subprocess.CompletedProcess([], 0, b"busy"),
                   subprocess.TimeoutExpired(["private-wmi-argument"], 8),
                   subprocess.CompletedProcess([], 1, b""),
                   subprocess.CompletedProcess([], 0, b"clear")]
        with patch.object(subprocess, "run", side_effect=results) as run:
            for reason in ("Codex", "WMI timed out", "WMI unavailable"):
                self.tick()
                task = self.tasks()["A"]
                self.assertEqual((task["state"], task["attempts"]), ("queued", 0))
                self.assertIn(reason, task["reason"])
                self.assertFalse((self.directory / "heavy.lock").exists())
                self.assertFalse(self.runner.calls)
            self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(run.call_args.kwargs["timeout"], 8)
        self.assertEqual(run.call_args.kwargs["creationflags"], subprocess.CREATE_NO_WINDOW)
        self.assertIn(b"SELECT ProcessId FROM Win32_Process", run.call_args.kwargs["input"])
        self.assertNotIn("private-wmi-argument", str(self.events()))

    def wmi_matches(self, root):
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, b"clear")) as run:
            self.assertIsNone(queue.external_writer_reason([root]))
        query = run.call_args.kwargs["input"].decode()
        # These inputs use only LIKE character classes and % wildcards.
        patterns = [s.replace("\\\\", "\\").replace("%", "*") for s in re.findall(r"LIKE '([^']+)'", query)]

        def matches(command):
            return any(fnmatchcase(command, pattern) for pattern in patterns)

        return matches

    @unittest.skipUnless(os.name == "nt", "Windows WMI")
    def test_wmi_detects_attached_short_cwd_argument(self):
        matches = self.wmi_matches(r"X:\repo")
        self.assertTrue(matches("worker -CX:/repo"))
        self.assertTrue(matches('worker "-CX:/repo/subdir"'))
        self.assertFalse(matches("worker -CX:/repo-other"))

    @unittest.skipUnless(os.name == "nt", "Windows WMI")
    def test_wmi_accepts_either_separator_at_each_path_boundary(self):
        matches = self.wmi_matches(r"X:\first\second\repo_1")
        self.assertTrue(matches(r"worker --cd X:/first\second/repo_1"))
        self.assertTrue(matches(r'worker --cd="X:\first/second\repo_1/subdir"'))
        self.assertFalse(matches(r'worker --cd "X:/first\second/repo_1-other"'))
        self.assertFalse(matches(r"worker --cd X:\first\second\repoX1"))

    @unittest.skipUnless(os.name == "nt", "Windows WMI")
    def test_wmi_detects_explicit_worktree_with_local_stand_in(self):
        prefix = self.root / "synthetic folder_1"
        prefix.mkdir()
        target = self.root / "synthetic folder_1-other"
        target.mkdir()
        mixed = self.root.as_posix() + "\\" + target.name
        with patch.object(queue, "CODEX_IMAGE", Path(sys.executable).name):
            with subprocess.Popen([sys.executable, "-I", "-B", "-c", "import sys; sys.stdin.read()",
                                   "--cd", mixed], stdin=subprocess.PIPE,
                                  creationflags=subprocess.CREATE_NO_WINDOW) as process:
                try:
                    reason = queue.external_writer_reason([str(target)])
                    if reason and reason.startswith("WMI access denied"):
                        self.skipTest(reason)
                    self.assertIn("Codex", reason or "")
                    self.assertIsNone(queue.external_writer_reason([str(prefix)]))
                finally:
                    process.stdin.close()
                    process.wait(timeout=10)

    @patch.object(queue, "external_writer_reason", return_value=None)
    def test_same_plan_cannot_reserve_two_writers_in_one_worktree(self, probe):
        (self.root / ".git").touch()
        (self.root / "subdir").mkdir()
        plan = queue.read_record(self.plan)
        writer = plan["workers"][0]
        writer["isolate"] = False
        plan["workers"].append(dict(writer, id="second", cwd="subdir"))
        queue.alethe.atomic_write_json(self.plan, plan)
        self.add("A", heavy=True)
        self.tick()
        task = self.tasks()["A"]
        self.assertEqual((task["state"], task["attempts"]), ("failed", 0))
        self.assertIn("worktree", task["reason"])
        probe.assert_not_called()
        self.assertFalse(self.runner.calls)
        self.assertFalse((self.directory / "heavy.lock").exists())

    @patch.object(queue, "external_writer_reason", return_value=None)
    def test_same_plan_reserves_distinct_worktrees_and_ignores_isolated_writer(self, probe):
        other = self.root / "other"
        (self.root / ".git").touch()
        (other / ".git").mkdir(parents=True)
        plan = queue.read_record(self.plan)
        writer = plan["workers"][0]
        plan["workers"].extend([dict(writer, id="first", isolate=False),
                                dict(writer, id="second", isolate=False, cwd="other")])
        queue.alethe.atomic_write_json(self.plan, plan)
        self.add("A")
        self.tick()
        expected = {os.path.normcase(str(path.resolve())) for path in (self.root, other)}
        probe.assert_called_once_with(expected)
        self.assertEqual(self.tasks()["A"]["attempt"]["worktrees"], sorted(expected))

    @patch.object(queue, "external_writer_reason", return_value=None)
    def test_two_profiles_cannot_write_the_same_worktree(self, _probe):
        plan = queue.read_record(self.plan)
        plan["workers"][0]["isolate"] = False
        queue.alethe.atomic_write_json(self.plan, plan)
        self.add("A")
        self.add("B", "profile-b")
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertIn("worktree", self.tasks()["B"]["reason"])
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertEqual(len(self.runner.calls), 2)

    def test_legacy_launcher_birth_cannot_release_a_live_runner_slot(self):
        self.add("A", heavy=True)
        self.tick()
        _, run_dir, _, launcher_pid = self.runner.calls[0]
        birth = self.tasks()["A"]["attempt"]["runner_birth"]
        state = queue.read_record(run_dir / "state.json")
        runner_pid = launcher_pid + 100
        runner_birth = birth + 10_000
        state.update(runnerPid=runner_pid, startedAt=(
            queue.alethe.timestamp(state["startedAt"]) + dt.timedelta(milliseconds=10)).isoformat())
        queue.alethe.atomic_write_json(run_dir / "state.json", state)
        self.runner.births[runner_pid] = runner_birth

        self.tick()
        task = self.tasks()["A"]
        self.assertEqual((task["state"], task["attempts"], len(self.runner.calls)), ("running", 1, 1))
        self.assertEqual(task["attempt"]["runner_birth"], birth)
        self.assertTrue((self.directory / "heavy.lock").is_file())

        self.runner.births[runner_pid] = runner_birth + 10_000_000
        self.tick()
        self.assertEqual((self.tasks()["A"]["attempts"], len(self.runner.calls)), (1, 1))
        self.assertIn("recover A", self.tasks()["A"]["reason"])

    def test_recovers_reservation_when_tick_dies_before_recording_birth(self):
        self.add("A")

        def interrupted_tick(plan, run_dir, profile):
            self.runner.launch(plan, run_dir, profile)
            raise KeyboardInterrupt

        with self.assertRaises(KeyboardInterrupt), queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(interrupted_tick, self.runner.births.get)
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertIsNotNone(self.tasks()["A"]["attempt"]["runner_birth"])

    def test_external_heavy_lock_and_global_heavy_slot(self):
        self.add("A", heavy=True)
        self.add("B", "profile-b", heavy=True)
        self.add("C", "profile-c")
        heavy = self.directory / "heavy.lock"
        heavy.write_text("external")
        self.tick()
        self.assertEqual(heavy.read_text(), "external")
        self.assertEqual([self.tasks()[name]["state"] for name in "ABC"],
                         ["queued", "queued", "running"])
        heavy.unlink()  # the fixture represents the external owner
        self.tick()
        self.assertEqual([self.tasks()[name]["state"] for name in "ABC"],
                         ["running", "queued", "running"])
        with self.assertRaises(FileExistsError):
            with heavy.open("x"):
                pass
        _, run_dir, _, pid = self.runner.calls[1]
        birth = self.runner.births[pid]
        self.runner.finish(1, "timed_out")
        self.runner.births[pid] = birth  # result is durable before the runner exits
        self.tick()
        self.assertTrue(heavy.exists())
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        del self.runner.births[pid]
        self.tick()
        self.assertEqual([self.tasks()[name]["state"] for name in "ABC"],
                         ["timeout", "running", "running"])
        self.runner.finish(2, "succeeded")
        self.tick()
        self.assertFalse(heavy.exists())

    def test_heavy_plan_recovers_after_tick_dies_without_touching_foreign_lock(self):
        self.add("A", heavy=True, max_attempts=1)
        heavy = self.directory / "heavy.lock"

        def interrupted_tick(plan, run_dir, profile):
            self.runner.launch(plan, run_dir, profile)
            raise KeyboardInterrupt

        with self.assertRaises(KeyboardInterrupt), queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(interrupted_tick, self.runner.births.get)
        token = heavy.read_text(encoding="ascii")
        self.tick()
        self.assertEqual(heavy.read_text(encoding="ascii"), token)
        heavy.unlink()
        heavy.write_text(token, encoding="ascii")
        self.runner.births.clear()
        self.runner.drained(0)
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertEqual(heavy.read_text(encoding="ascii"), token)

    def test_heavy_plan_defers_when_external_owner_wins_publication_race(self):
        self.add("A", heavy=True)
        heavy = self.directory / "heavy.lock"
        link = os.link

        def external_wins(src, dest):
            self.assertEqual(dest, heavy)
            with heavy.open("x", encoding="ascii") as owner:
                owner.write("external")
            link(src, dest)

        with patch.object(queue.os, "link", side_effect=external_wins):
            self.tick()
        self.assertEqual(self.tasks()["A"]["attempts"], 0)
        self.assertFalse(self.runner.calls)
        self.assertEqual(heavy.read_text(encoding="ascii"), "external")

    def test_heavy_plan_recovers_reservation_interrupted_before_dispatch(self):
        self.add("A", heavy=True)
        acquire = queue.acquire_heavy_lock

        def crash_after_link(lease):
            self.assertTrue(acquire(lease))
            raise KeyboardInterrupt

        with patch.object(queue, "acquire_heavy_lock", side_effect=crash_after_link):
            with self.assertRaises(KeyboardInterrupt):
                self.tick()
        self.assertEqual(self.tasks()["A"]["attempts"], 0)
        self.assertFalse(self.runner.calls)
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertFalse((self.directory / "heavy.lock").exists())

    def test_events_rebuild_from_durable_history_before_dependent_runs(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.tick()
        self.runner.finish(0, "succeeded")
        log = self.directory / "events.jsonl"
        with patch.object(queue.alethe, "atomic_write_text", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.tick()
        self.assertEqual(queue.read_record(self.directory / "queue.json")["tasks"]["A"]["state"], "succeeded")
        self.assertFalse(self.receipts("A"))
        log.write_text("partial json", encoding="utf-8")
        launch = self.runner.launch

        def check_receipt(*args):
            self.assertEqual(len(self.receipts("A")), 1)
            launch(*args)

        with patch.object(self.runner, "launch", side_effect=check_receipt):
            self.tick()
        expected = log.read_bytes()
        log.unlink()
        self.tick()
        self.assertEqual(log.read_bytes(), expected)
        self.tick()
        self.assertEqual(log.read_bytes(), expected)

    def test_legacy_gate_receipts_drop_private_fields_when_rebuilt(self):
        policy = self.gate_policy("raise SystemExit(0)")
        self.add_gate(policy)
        state_file = self.directory / "queue.json"
        data = queue.read_record(state_file)
        attempt = uuid.uuid4().hex
        legacy = {"event": "dispatch", "id": "G", "at": queue.alethe.now_iso(), "attempt_id": attempt,
                  "argv": ["opaque-secret-sentinel"], "cwd": str(self.root),
                  "log": str(self.directory / "runs" / attempt / "gate.log"),
                  "evidence_paths": [str(self.root / "evidence.txt")]}
        data.pop("event_sequence")
        gate = data["tasks"]["G"]
        gate["history"][0].pop("sequence")
        gate["history"].append(legacy)
        gate["argv"] = legacy["argv"]
        queue.alethe.atomic_write_json(state_file, data)
        log = self.directory / "events.jsonl"
        log.write_text(json.dumps(legacy) + "\n", encoding="utf-8")
        self.tick()
        self.assertNotIn("opaque-secret-sentinel", state_file.read_text(encoding="utf-8"))
        receipts = log.read_text(encoding="utf-8")
        self.assertNotIn("opaque-secret-sentinel", receipts)
        self.assertNotIn(json.dumps(str(self.root)), receipts)
        dispatch, = self.dispatches()
        self.assertEqual(dispatch["log"], f"runs/{attempt}/gate.log")

    def test_refuses_default_or_empty_codex_home(self):
        for home in (" ", str(Path.home() / ".codex"), str(Path.home() / ".codex" / ".." / ".codex")):
            with self.subTest(home=bool(home.strip())), self.assertRaisesRegex(ValueError, "CODEX_HOME"):
                queue.profile_path(home)

    def test_authorization_account_slot_and_manual_block(self):
        self.add("A", authorized=False)
        self.add("B")
        self.add("C")
        self.add("D", "profile-b", depends_on=["B"])
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).block("B", True)
        self.tick()
        self.assertEqual([self.tasks()[name]["state"] for name in "ABCD"],
                         ["queued", "blocked", "running", "blocked"])
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).block("B", False)
        self.tick()
        self.assertEqual(self.tasks()["B"]["reason"], "account busy")
        self.assertEqual(self.tasks()["D"]["state"], "queued")
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertEqual(self.tasks()["B"]["state"], "running")
        self.assertEqual(self.tasks()["A"]["state"], "queued")

    def test_latest_quota_holds_only_its_profile_until_reset(self):
        self.add("A")
        self.add("B", "profile-b")
        now = dt.datetime.now(dt.timezone.utc)
        sessions = self.root / "profile-a/sessions/2026/12/01"
        sessions.mkdir(parents=True)
        latest = sessions / "rollout-latest.jsonl"
        older = sessions / "rollout-older.jsonl"

        def sample(path, timestamp, used, reset):
            limits = {"secondary": {"window_minutes": 10080, "used_percent": used,
                                    "resets_at": reset.timestamp()}}
            path.write_text(json.dumps({"timestamp": timestamp.isoformat(),
                                        "payload": {"rate_limits": limits}}) + "\n{", encoding="utf-8")

        sample(latest, now, 90, now + dt.timedelta(days=1))
        sample(older, now - dt.timedelta(hours=1), 5, now + dt.timedelta(days=1))
        self.tick()
        self.assertIn("quota week", self.tasks()["A"]["reason"])
        self.assertEqual(self.tasks()["B"]["state"], "running")
        sample(latest, now, 90, now - dt.timedelta(seconds=1))
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "running")

    def test_cli_candidates_use_earlier_renewal_and_record_the_decision(self):
        self.quota_sample("profile-a", short=(20, 150), weekly=(20, 240))
        self.quota_sample("profile-b", short=(55, 75), weekly=(40, 240))
        args = ["queue.py", "--dir", str(self.directory), "add", "A", "--plan", str(self.plan),
                "--checkpoint", str(self.checkpoint), "--authorized", "--cost", "medium",
                "--codex-home", str(self.root / "profile-a"), "--codex-home", str(self.root / "profile-b")]
        with patch.object(sys, "argv", args):
            self.assertEqual(queue.main(), 0)
        self.tick()
        self.assertEqual(self.runner.calls[0][2], self.root / "profile-b")
        dispatch = self.dispatches()[0]
        self.assertEqual(dispatch["cost"], "medium")
        selection = dispatch["selection"]
        self.assertEqual(selection["candidate"], 2)
        self.assertEqual(selection["reason"], "earlier renewal with time to finish")
        self.assertEqual(selection["windows"]["5h"]["remaining_percent"], 45)
        self.assertEqual(selection["windows"]["week"]["remaining_percent"], 60)
        self.assertGreater(selection["windows"]["5h"]["seconds_to_reset"], 70 * 60)

    def test_weekly_renewal_can_decide_when_short_windows_are_too_close(self):
        self.quota_sample("profile-a", short=(20, 5), weekly=(10, 240))
        self.quota_sample("profile-b", short=(50, 15), weekly=(50, 75))
        self.add("A", ["profile-a", "profile-b"], cost="medium")
        self.tick()
        self.assertEqual(self.runner.calls[0][2], self.root / "profile-b")

    def test_cost_changes_which_account_fits_both_windows(self):
        self.quota_sample("profile-a", short=(50, 40), weekly=(80, 800))
        self.quota_sample("profile-b", short=(40, 180), weekly=(30, 800))
        self.quota_sample("profile-c", short=(80, 130), weekly=(30, 800))
        self.add("A", ["profile-c", "profile-a", "profile-b"], cost="large")
        self.tick()
        self.assertEqual(self.runner.calls[0][2], self.root / "profile-b")
        rejections = self.dispatches()[0]["selection"]["other_rejections"]
        self.assertTrue(any(reason.startswith("quota 5h") for reason in rejections))
        self.assertTrue(any(reason.startswith("quota week") for reason in rejections))
        self.runner.finish(0, "succeeded")
        self.add("B", ["profile-a", "profile-b"], cost="small")
        self.tick()
        self.assertEqual(self.runner.calls[1][2], self.root / "profile-a")

    def test_missing_and_expired_quota_stay_unknown(self):
        self.quota_sample("profile-a", short=(100, 180), weekly=(100, 800), age=10)
        self.quota_sample("profile-a", short=(100, None), weekly=(None, 800))
        self.quota_sample("profile-b", short=(100, -5), weekly=(25, 800))
        self.add("A", ["profile-a", "profile-b"])
        self.add("B", ["profile-b", "profile-a"])
        self.tick()
        self.assertEqual([call[2].name for call in self.runner.calls], ["profile-b", "profile-a"])
        first, second = [event["selection"] for event in self.dispatches()]
        self.assertEqual(first["reason"], "more verified windows")
        self.assertEqual(first["windows"]["5h"], {"state": "renewed"})
        self.assertEqual(second["windows"], {"5h": {"state": "unknown"}, "week": {"state": "unknown"}})
        self.assertEqual(second["other_rejections"], ["account busy"])

    def test_legacy_queue_and_default_profile_guard(self):
        self.add("A", "legacy")
        self.add("B", ["profile-a", "profile-b"])
        path = self.directory / "queue.json"
        saved = queue.read_record(path)
        legacy = saved["tasks"]["A"]
        del legacy["codex_homes"], legacy["cost"]
        # Even an invalid candidate in a persisted queue must never be sampled.
        saved["tasks"]["B"]["codex_homes"][0] = str(self.root / ".codex")
        queue.alethe.atomic_write_json(path, saved)
        with patch.object(queue.Path, "home", return_value=self.root):
            with patch.object(queue, "latest_windows", wraps=queue.latest_windows) as telemetry:
                self.tick()
        self.assertEqual([call[2].name for call in self.runner.calls], ["legacy", "profile-b"])
        self.assertEqual([call.args[0].name for call in telemetry.call_args_list], ["legacy", "profile-b"])
        self.assertEqual(self.dispatches()[0]["cost"], "small")

    def test_pc_limits_defer_large_work_but_allow_smaller_work(self):
        self.cpu_count.return_value = 4
        self.memory.return_value = 1024
        self.add("A", ["profile-a", "profile-b"], cost="large")
        self.add("B", "profile-c", cost="small")
        self.tick()
        self.assertEqual(self.tasks()["A"]["reason"], "local memory headroom")
        self.assertEqual(self.runner.calls[0][2].name, "profile-c")
        self.memory.return_value = 8192
        self.tick()
        self.assertEqual(self.tasks()["A"]["reason"], "local CPU slots busy")
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertEqual(self.runner.calls[1][2].name, "profile-a")

    def test_runner_quota_skip_keeps_attempt_available(self):
        self.add("A")
        self.tick()
        self.runner.finish(0, "skipped", "quota_low")
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "queued")
        self.assertEqual(self.tasks()["A"]["attempts"], 0)

    def test_quota_refusal_backs_off_across_ticks_and_tasks_for_same_profile(self):
        self.add("A")
        self.add("B")
        self.add("C", "profile-b")
        now = dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc)
        launch_runner = self.runner.launch
        refused = []

        class Clock(dt.datetime):
            @classmethod
            def now(cls, tz=None):
                return now

        def launch(plan, run_dir, profile):
            if profile.name == "profile-a":
                refused.append(now)
                raise queue.alethe.PlanError("at or past the quota stop line")
            launch_runner(plan, run_dir, profile)

        with patch.object(queue.dt, "datetime", Clock):
            with patch.object(self.runner, "launch", side_effect=launch):
                self.tick()
                now += dt.timedelta(minutes=5)
                self.tick()
                self.assertEqual(len(refused), 1)
                now += dt.timedelta(minutes=5)
                self.tick()
                self.assertEqual(len(refused), 2)
                now += dt.timedelta(minutes=10)
                self.tick()
                self.assertEqual(len(refused), 2)
                now += dt.timedelta(minutes=10)
                self.tick()
                self.assertEqual(len(refused), 3)
        self.assertEqual(self.tasks()["B"]["attempts"], 0)
        self.assertEqual(self.tasks()["C"]["state"], "running")

    def test_runner_quota_refusal_uses_another_candidate(self):
        self.add("A", ["profile-a", "profile-b"])
        self.tick()
        self.runner.finish(0, "skipped", "quota_low")
        self.tick()
        self.assertEqual(self.runner.calls[1][2].name, "profile-b")
        self.assertEqual(self.tasks()["A"]["attempts"], 1)

    def test_detach_quota_refusal_tries_next_candidate_in_same_tick(self):
        self.add("A", ["profile-a", "profile-b"])

        def launch(plan, run_dir, profile):
            if profile.name == "profile-a":
                raise queue.alethe.PlanError("at or past the quota stop line")
            self.runner.launch(plan, run_dir, profile)

        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(launch, self.runner.births.get)
        self.assertEqual(self.runner.calls[0][2].name, "profile-b")
        self.assertEqual(self.tasks()["A"]["attempts"], 1)
        first, second = self.dispatches()
        self.assertEqual([event["selection"]["candidate"] for event in [first, second]], [1, 2])
        receipt, = self.receipts("A")
        self.assertEqual(receipt["result"], "quota")
        self.assertEqual(receipt["attempt_id"], first["attempt_id"])
        self.assertNotEqual(receipt["attempt_id"], second["attempt_id"])
        self.assertNotEqual(receipt["profile"], second["profile"])
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertEqual([(r["attempt"], r["dispatch_number"]) for r in self.receipts("A")],
                         [(1, 1), (1, 2)])

    def test_dispatch_environment_removes_key_and_preserves_worker_guard(self):
        profile = self.root / "profile-a"
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake", queue.alethe.WORKER_ENV_FLAG: "1"}):
            with queue.runner_environment(profile, self.root, self.plan):
                self.assertEqual(os.environ["CODEX_HOME"], str(profile))
                self.assertNotIn("GEMINI_API_KEY", os.environ)
                self.assertEqual(os.environ[queue.alethe.WORKER_ENV_FLAG], "1")
            self.assertEqual(os.environ["GEMINI_API_KEY"], "fake")

    @unittest.skipUnless(os.name == "nt", "Windows process identity")
    def test_supervisor_gets_real_runner_identity_and_drains_its_child(self):
        script = self.root / "tools/alethe-queue/queue.py"
        script.parent.mkdir(parents=True)
        shutil.copyfile(SCRIPT, script)
        shutil.copyfile(SCRIPT.with_name("memory_metrics.py"), script.with_name("memory_metrics.py"))
        runner = self.root / ".agents/skills/alethe/scripts/orchestrate.py"
        runner.parent.mkdir(parents=True)
        # Exercise run_batch and its thread pool without invoking an agent or reading real quotas.
        runner.write_text(f"""
import runpy
globals().update(runpy.run_path({str(queue.RUNNER)!r}))
def synthetic_worker(worker, run_id, run_dir, *args):
    child = subprocess.Popen([sys.executable, "-I", "-c", "from threading import Event; Event().wait(30)"])
    (run_dir / "child").write_text(str(child.pid))
    result = {{"id": worker["id"], "status": "succeeded", "failureKind": None}}
    atomic_write_json(run_dir / "workers" / worker["id"] / "outcome.json", result)
    return result
run_batch.__globals__.update(run_worker=synthetic_worker, codex_quota=lambda: None,
                             quota_samples=lambda *_: [])
""", encoding="utf-8")
        payload = queue.read_record(self.plan)
        payload["workers"][0]["provider"] = "codex"
        queue.alethe.atomic_write_json(self.plan, payload)
        self.add("A", heavy=True)
        policy = self.root / "policy.json"
        queue.alethe.atomic_write_json(policy, queue.alethe.DEFAULT_POLICY)
        launched = []
        popen = subprocess.Popen

        def capture(*args, **kwargs):
            self.assertEqual(args[0][0], sys._base_executable)
            self.assertTrue(kwargs["creationflags"] & subprocess.CREATE_NO_WINDOW)
            self.assertFalse(kwargs["creationflags"] & subprocess.DETACHED_PROCESS)
            launched.append(popen(*args, **kwargs))
            return launched[-1]

        with (patch.object(queue, "SCRIPT", script), patch.object(sys, "executable", sys._base_executable),
              patch.object(subprocess, "Popen", side_effect=capture),
              patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: "", "ALETHE_ORCHESTRATE_POLICY": str(policy)}),
              queue.queue_lock(self.directory)):
            queue.Queue(self.directory).tick()
        guard, = launched
        guard.wait(timeout=20)
        run_dir = Path(self.tasks()["A"]["run_dir"])
        folder = run_dir.parent
        errors = (run_dir / queue.alethe.RUNNER_STDERR_FILE).read_text(encoding="utf-8")
        log = (run_dir / queue.alethe.RUNNER_STDOUT_FILE).read_text(encoding="utf-8")
        self.assertEqual(guard.returncode, 0, errors + log)
        identity = queue.read_record(folder / "runner.json")
        self.assertNotEqual(identity["pid"], guard.pid)
        self.assertEqual(identity["pid"], queue.read_record(run_dir / "state.json")["runnerPid"])
        self.assertGreater(identity["birth"], 0)
        self.assertIs(identity["job_empty"], True)
        self.assertEqual(identity["exit_code"], 0)
        self.assertIsNone(queue.windows_process_birth(int((run_dir / "child").read_text())))
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(gates_only=True)
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")
        self.assertFalse((self.directory / "heavy.lock").exists())
        with (patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
              patch.object(queue.alethe, "run_batch") as batch, patch.object(sys, "prefix", sys.base_prefix)):
            with self.assertRaises(ValueError):
                queue.run_plan_process("_runner", folder / "plan.json", policy)
            batch.assert_not_called()

    @unittest.skipUnless(os.name == "nt", "Windows process identity")
    def test_native_process_identity_and_pythonw_handshake(self):
        pythonw = Path(sys._base_executable).with_name("pythonw.exe")
        if not pythonw.is_file():
            self.skipTest("pythonw is unavailable")
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
        with subprocess.Popen(
            [str(pythonw), "-c", "import sys; sys.stdout.write(sys.stdin.read(1))"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=flags,
        ) as child:
            try:
                self.assertIsNotNone(queue.windows_process_birth(child.pid))
                output, _ = child.communicate(b"1", timeout=5)
                self.assertEqual(output, b"1")
                self.assertEqual(child.returncode, 0)
                self.assertIsNone(queue.windows_process_birth(child.pid))
            finally:
                if child.poll() is None:
                    child.kill()

    @patch.object(sys, "prefix", sys.base_prefix)
    def test_status_schedule_reads_xml_from_schtasks(self):
        name, marker = queue.schedule_identity(self.directory)
        task = queue.schedule_xml(self.directory, marker, "S-1-5-21-1", Path("Lia-\u00e1.exe"))
        xml = '<?xml version="1.0" encoding="UTF-16"?>\r\n' + ET.tostring(task, encoding="unicode")
        utf8_xml = xml.replace('encoding="UTF-16"', 'encoding="UTF-8"', 1)
        for encoding, output in (
            ("text", xml),
            ("text with BOM", "\ufeff" + xml),
            ("UTF-8", utf8_xml.encode("utf-8")),
            ("UTF-8 declaring UTF-16", xml.encode("utf-8")),
            ("UTF-8 with BOM declaring UTF-16", xml.encode("utf-8-sig")),
            ("UTF-16 LE with BOM", b"\xff\xfe" + xml.encode("utf-16-le")),
            ("UTF-16 BE with BOM", b"\xfe\xff" + xml.encode("utf-16-be")),
            ("UTF-16 LE", xml.encode("utf-16-le")),
            ("UTF-16 BE", xml.encode("utf-16-be")),
            ("UTF-16 LE with BOM declaring UTF-8", b"\xff\xfe" + utf8_xml.encode("utf-16-le")),
        ):
            with self.subTest(encoding=encoding), ExitStack() as stack:
                tool = stack.enter_context(patch.object(
                    queue, "system_tool", return_value=subprocess.CompletedProcess([], 0, output),
                ))
                stack.enter_context(patch.object(sys, "argv", [
                    "queue.py", "--dir", str(self.directory), "status", "--schedule",
                ]))
                stdout, stderr = StringIO(), StringIO()
                stack.enter_context(redirect_stdout(stdout))
                stack.enter_context(redirect_stderr(stderr))
                self.assertEqual(queue.main(), 0, stderr.getvalue())
                self.assertEqual(json.loads(stdout.getvalue())["schedule"], "installed")
                tool.assert_called_once_with("schtasks.exe", "/Query", "/TN", name, "/XML")

    @unittest.skipUnless(os.name == "nt", "Windows venv redirector")
    def test_schedule_refuses_venv_before_xml_or_apply_for_plans_only(self):
        policy = self.gate_policy("pass")
        with patch.object(sys, "prefix", sys.base_prefix):
            xml = queue.schedule_xml(self.directory, queue.schedule_identity(self.directory)[1],
                                     "sid", Path(sys.executable).with_name("pythonw.exe"))
        with (patch.object(sys, "prefix", str(self.root / "venv")),
              patch.object(queue, "system_tool", return_value=subprocess.CompletedProcess(
                  [], 0, ET.tostring(xml))) as tool):
            with self.assertRaisesRegex(ValueError, "base Python"):
                queue.schedule_xml(self.directory, "marker", "sid", Path("pythonw.exe"))
            for apply in (False, True):
                with self.subTest(apply=apply), self.assertRaisesRegex(ValueError, "base Python"):
                    queue.schedule(self.directory, "install-schedule", apply)
            self.assertIn("--gates-only", queue.schedule(self.directory, "install-schedule", gate_allowlist=policy))
            tool.assert_not_called()

    @patch.object(sys, "prefix", sys.base_prefix)
    def test_schedule_uses_xml_and_refuses_foreign_task(self):
        name, marker = queue.schedule_identity(self.directory)
        pythonw = Path("pythonw.exe")
        xml = queue.schedule_xml(self.directory, marker, "S-1-5-21-1", pythonw)
        root = ET.fromstring(ET.tostring(xml))
        namespaces = {"t": queue.NS}
        for tag, expected in (("Interval", "PT5M"), ("MultipleInstancesPolicy", "IgnoreNew"),
                              ("Hidden", "true"), ("RunLevel", "LeastPrivilege"),
                              ("LogonType", "InteractiveToken"), ("Command", "pythonw.exe")):
            self.assertEqual(root.findtext(f".//t:{tag}", namespaces=namespaces), expected)
        local = ET.tostring(xml, encoding="utf-16")
        xml.find("RegistrationInfo/Description").text = "other"
        foreign = ET.tostring(xml, encoding="utf-16")
        with patch.object(queue, "system_tool", return_value=subprocess.CompletedProcess([], 0, local)) as tool:
            self.assertEqual(queue.schedule_status(name, marker), "installed")
            tool.assert_called_once_with("schtasks.exe", "/Query", "/TN", name, "/XML")
        for action in ("install-schedule", "remove-schedule"):
            with patch.object(queue, "system_tool", return_value=subprocess.CompletedProcess([], 0, foreign)) as tool:
                with self.assertRaises(ValueError):
                    queue.schedule(self.directory, action, apply=True)
                tool.assert_called_once_with("schtasks.exe", "/Query", "/TN", name, "/XML")
        with patch.object(queue, "system_tool") as tool:
            self.assertIn("CURRENT_USER_SID", queue.schedule(self.directory, "install-schedule"))
            tool.assert_not_called()

    def test_schedule_cli_pins_allowlist_and_validates_created_and_existing_actions(self):
        self.directory.mkdir()
        policy = self.root / "política com espaços.json"
        policy.write_text('{"version":1,"gates":{}}', encoding="utf-8")
        pythonw = self.root / "pythonw.exe"
        pythonw.touch()
        installed = None

        def scheduler(tool, command, *args):
            nonlocal installed
            if tool == "whoami.exe":
                return subprocess.CompletedProcess([], 0, b'"test","S-1-5-21-1"')
            if command == "/Create":
                self.assertIsNone(installed)
                installed = ET.parse(args[-1]).getroot()
                return subprocess.CompletedProcess([], 0)
            self.assertEqual(command, "/Query")
            return subprocess.CompletedProcess([], int(installed is None),
                                               ET.tostring(installed) if installed is not None else b"")

        cli = ["queue.py", "--dir", str(self.directory), "--gate-allowlist", str(policy),
               "install-schedule", "--apply"]
        with (patch.object(sys, "argv", cli), patch.object(sys, "executable", str(pythonw)),
              patch.object(queue, "system_tool", side_effect=scheduler),
              patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
              redirect_stdout(StringIO()), redirect_stderr(StringIO()) as stderr):
            self.assertEqual(queue.main(), 0, stderr.getvalue())
            action = installed.find(f"{{{queue.NS}}}Actions/{{{queue.NS}}}Exec")
            arguments = action.find(f"{{{queue.NS}}}Arguments")
            self.assertEqual(arguments.text, subprocess.list2cmdline(
                ["-B", str(queue.SCRIPT), "--dir", str(self.directory),
                 "--gate-allowlist", str(policy), "tick", "--gates-only"]))
            self.assertEqual(queue.main(), 0)
            arguments.text = "tick"
            self.assertEqual(queue.main(), 2)

        def alter_on_create(tool, command, *args):
            result = scheduler(tool, command, *args)
            if command == "/Create":
                installed.find(f".//{{{queue.NS}}}Command").text = "foreign.exe"
            return result

        installed = None
        with (patch.object(sys, "argv", cli), patch.object(sys, "executable", str(pythonw)),
              patch.object(queue, "system_tool", side_effect=alter_on_create),
              patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
              redirect_stdout(StringIO()), redirect_stderr(StringIO())):
            self.assertEqual(queue.main(), 2)

    @unittest.skipUnless(os.name == "nt", "scheduled tick requires Windows")
    @patch.object(sys, "prefix", sys.base_prefix)
    def test_schedule_without_policy_pins_plan_mode_despite_later_environment(self):
        root = queue.schedule_xml(self.directory, "marker", "sid", Path("pythonw.exe"))
        arguments = root.findtext("Actions/Exec/Arguments")
        self.assertEqual(arguments, subprocess.list2cmdline(
            ["-B", str(queue.SCRIPT), "--dir", str(self.directory), "--gate-allowlist", "", "tick"]))
        cli = ["queue.py", "--dir", str(self.directory), "--gate-allowlist", "", "tick"]
        with (patch.object(sys, "argv", cli),
              patch.dict(os.environ, {queue.GATE_ALLOWLIST_ENV: str(self.root / "later.json"),
                                      queue.alethe.WORKER_ENV_FLAG: ""}),
              patch.object(sys, "prefix", sys.base_prefix),
              patch.object(queue.Queue, "tick") as tick, redirect_stderr(StringIO())):
            self.assertEqual(queue.main(), 0)
            tick.assert_called_once_with(gate_allowlist=None, gates_only=False)


if __name__ == "__main__":
    unittest.main()
