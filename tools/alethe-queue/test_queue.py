import datetime as dt
from contextlib import ExitStack, contextmanager, redirect_stderr, redirect_stdout
import importlib.util
from io import StringIO
import json
import os
from pathlib import Path, PurePosixPath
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
            "status": "running", "workers": {"worker": {"status": "running"}},
        })

    def publish(self, call, **fields):
        path = self.calls[call][1].parent / "runner.json"
        queue.alethe.atomic_write_json(path, {**queue.read_record(path), **fields})

    def drained(self, call):
        self.publish(call, job_empty=True)

    def finish(self, call, status, failure_kind=None, source="auto"):
        _, run_dir, _, pid = self.calls[call]
        self.births.pop(pid)
        if source == "auto":
            source = "closing_event" if failure_kind == "rate_limited" else None
        queue.alethe.atomic_write_json(run_dir / "workers/worker/outcome.json", {
            "status": status, "failureKind": failure_kind, "failureSource": source,
        })
        state = queue.read_record(run_dir / "state.json")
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
            "id": "worker", "cwd": ".", "taskFile": "brief.md",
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

        def run_with_lock(*args):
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
            "'from threading import Event; Event().wait()']); "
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
            "queue.run_gate = lambda *args: os._exit(77)\n"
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

        def replace_before_open(path, expected):
            path.unlink()
            path.write_text("other operator", encoding="ascii")
            unlink(path, expected)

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

    def accounts(self, **labels):
        queue.alethe.atomic_write_json(self.directory / "accounts.json",
                                       {label: str(self.root / name) for label, name in labels.items()})

    def finish_worker(self, **fields):
        self.runner.finish(0, "succeeded")
        run = self.runner.calls[0][1]
        path = run / "workers/worker/outcome.json"
        queue.alethe.atomic_write_json(path, {**queue.read_record(path), **fields})
        return run

    def test_two_plan_dispatches_do_not_collect_git_under_queue_lock(self):
        self.add("A")
        self.add("B", "profile-b")
        with patch.object(queue, "gate_revision", return_value=("a" * 40, False)) as git:
            self.tick()
        self.assertEqual(len(self.runner.calls), 2)
        git.assert_not_called()

    @unittest.skipUnless(os.name == "nt", "Windows runner handshake")
    def test_runner_identifies_itself_before_slow_git_and_runs_after_timeout(self):
        handshake = self.plan.parent / "runner.json"
        pid = os.getpid()
        birth = queue.windows_process_birth(pid)
        queue.write_queue_state(handshake, {"expected_pid": pid, "expected_birth": birth})
        payload = queue.read_record(self.plan)
        payload["workers"][0]["cwd"] = str(self.root)
        queue.write_queue_state(self.plan, payload)

        def slow_git(cwd):
            self.assertEqual(queue.read_record(handshake), {
                "attempt_id": self.plan.parent.name, "pid": pid, "birth": birth,
            })
            batch.assert_not_called()
            raise subprocess.TimeoutExpired("git", 15)

        with (patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
              patch.object(sys, "prefix", sys.base_prefix), patch.object(queue.alethe, "run_batch") as batch,
              patch.object(queue, "gate_revision", side_effect=slow_git) as git):
            queue.run_plan_process("_runner", self.plan, self.root / "policy.json")
        git.assert_called_once_with(str(self.root))
        batch.assert_called_once()
        self.assertEqual(queue.read_record(handshake)["git_before"]["worker"]["status"], "collection_failed")

    def test_worker_receipt_uses_session_and_pins_account_and_checkout(self):
        self.quota_sample("profile-b", short=(20, 120))
        self.add("A", ["profile-a", "profile-b"])
        self.accounts(P3="profile-b")
        self.tick()
        plan, _, profile, _ = self.runner.calls[0]
        self.assertEqual(profile, self.root / "profile-b")
        with patch.object(queue, "gate_revision", return_value=("a" * 40, False)) as git:
            self.runner.publish(0, git_before=queue.initial_checkouts(queue.read_record(plan)["workers"]))
            git.assert_called_once_with(str(self.root))
        self.accounts(P1="profile-b")
        self.quota_sample("profile-b", short=(23, 120))
        sessions = self.root / "profile-b/sessions/nested"
        sessions.mkdir()
        events = [{"type": "session_meta", "payload": {"id": "synthetic", "private": "private-data"}},
                  {"type": "turn_context", "payload": {"model": "first", "effort": "low"}},
                  {"type": "turn_context", "payload": {"model": "effective", "effort": "high"}}]
        (sessions / "rollout-example-synthetic.jsonl").write_text(
            "\n".join(map(json.dumps, events)), encoding="utf-8")
        (sessions / "rollout-example-other.jsonl").write_text(json.dumps(events[1]), encoding="utf-8")
        run = self.finish_worker(sessionId="synthetic", durationSeconds=1.25, cwd=str(self.root / "isolated"),
                                 metrics={"usage": {"inputTokens": 7, "cacheReadTokens": 5, "outputTokens": 4}})
        queue.alethe.atomic_write_json(run / "plan.json", {"workers": [
            {"id": "worker", "provider": "codex", "model": "requested", "effort": "low"}]})
        state = queue.read_record(run / "state.json")
        state["runId"] = "run-test"
        state["workers"]["worker"]["cwd"] = str(self.root / "isolated")
        queue.alethe.atomic_write_json(run / "state.json", state)
        with patch.object(queue, "gate_revision", return_value=("b" * 40, True)) as git:
            self.runner.publish(0, git_after=queue.final_checkouts(run))
            git.assert_called_once_with(str(self.root / "isolated"))
        with patch.object(queue, "gate_revision", side_effect=AssertionError):
            self.tick()
        receipt, = self.receipts("A")[0]["worker_receipts"]
        self.assertEqual(receipt["attempt_id"], self.dispatches()[0]["attempt_id"])
        self.assertEqual(receipt["run_id"], "run-test")
        self.assertEqual(receipt["profile"], "P3")
        self.assertEqual((receipt["model"], receipt["effort"]), ("effective", "high"))
        self.assertEqual((receipt["duration_seconds"], receipt["tokens"]), (1.25, 11))
        self.assertEqual(receipt["result"], "succeeded")
        self.assertEqual(receipt["quota_before"]["5h"]["remaining_percent"], 80)
        self.assertEqual(receipt["quota_after"]["5h"]["remaining_percent"], 77)
        self.assertEqual(receipt["quota_after"]["week"], "not_reported")
        self.assertEqual(receipt["git_before"], {"head": "a" * 40, "dirty": False})
        self.assertEqual(receipt["git_after"], {"head": "b" * 40, "dirty": True})
        for private in ("private-data", "profile-b", "isolated", "synthetic", "requested"):
            self.assertNotIn(private, json.dumps(receipt))

    def test_accounts_block_before_sampling_and_recheck_after_correction(self):
        self.add("A")
        self.accounts(P2="other")
        with patch.object(queue, "latest_windows") as sample:
            self.tick()
            task = self.tasks()["A"]
            self.assertEqual((task["state"], task["attempts"]), ("blocked", 0))
            self.assertIn("accounts.json", task["reason"])
            for invalid in ("{", "null", '{"P5":"x"}', '{"P1":"x","P2":"x"}', '{"P1":"x","P1":"y"}'):
                (self.directory / "accounts.json").write_text(invalid, encoding="utf-8")
                self.tick()
                self.assertEqual(self.tasks()["A"]["state"], "blocked")
            self.accounts(P1=".codex")
            with patch.object(queue.Path, "home", return_value=self.root):
                self.tick()
            self.assertFalse(self.runner.calls)
            sample.assert_not_called()
        self.accounts(P4="profile-a")
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)

    def test_receipt_missing_sources_do_not_invent_metrics(self):
        self.add("A")
        self.tick()
        self.finish_worker(metrics={"usage": {"inputTokens": 8}})
        with patch.object(queue, "gate_revision", return_value=("c" * 40, True)) as late_git:
            self.tick()
        receipt, = self.receipts("A")[0]["worker_receipts"]
        self.assertEqual(receipt["profile"]["status"], "collection_failed")
        self.assertIn("accounts.json", receipt["profile"]["reason"])
        for field in ("model", "effort", "tokens", "duration_seconds", "run_id"):
            self.assertEqual(receipt[field], "not_reported")
        self.assertEqual(receipt["git_after"].get("status"), "collection_failed")
        late_git.assert_not_called()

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
        self.tick()
        self.tick()

        receipt, = self.receipts("A")
        dispatch, = self.dispatches()
        self.assertEqual(receipt["attempt_id"], dispatch["attempt_id"])
        self.assertEqual(receipt["profile"], dispatch["profile"])
        self.assertRegex(receipt["profile"], r"^codex-[0-9a-f]{16}$")
        self.assertEqual(receipt["quota_before"], dispatch["quota_before"])
        self.assertEqual(receipt["quota_before"]["5h"]["remaining_percent"], 65)
        self.assertEqual(receipt["quota_before"]["week"]["remaining_percent"], 60)
        self.assertEqual(receipt["quota_after"]["5h"]["remaining_percent"], 48)
        self.assertEqual(receipt["quota_after"]["week"]["remaining_percent"], 56)
        self.assertEqual(receipt["duration_seconds"], 2.5)
        self.assertEqual(receipt["workers"], [
            {"id": "worker", "provider": "codex", "model": "gpt-example", "effort": "high"},
            {"id": "review", "provider": "claude", "model": None, "effort": None},
            {"id": "default", "provider": "codex", "model": None, "effort": None},
        ])
        self.assertEqual(receipt["result"], "succeeded")
        log = (self.directory / "events.jsonl").read_text(encoding="utf-8")
        for private in ("profile-b", "private-model", "private-prompt", "fake-secret", "Tokens", "run_dir"):
            self.assertNotIn(private, log)

    def test_collection_failures_preserve_success_and_never_redispatch(self):
        self.add("A")
        self.tick()
        plan = self.runner.calls[0][0]
        with patch.object(queue, "gate_revision", side_effect=PermissionError("private-data")):
            self.runner.publish(0, git_before=queue.initial_checkouts(queue.read_record(plan)["workers"]))
        run = self.finish_worker(sessionId="invalid", metrics={"usage": {"total_tokens": 0}})
        sessions = self.root / "profile-a/sessions"
        sessions.mkdir(parents=True)
        (sessions / "rollout-invalid.jsonl").write_text('{"private-data":', encoding="utf-8")
        (sessions / "rollout-unreadable.jsonl").mkdir()
        state = queue.read_record(run / "state.json")
        state["workers"]["worker"]["cwd"] = str(self.root)
        for key in ("absent", "unreadable", "broken"):
            state["workers"][key] = {"status": "succeeded", "sessionId": key}
        del state["workers"]["broken"]["sessionId"]
        state["workers"]["broken"]["status"] = "running"
        bad = run / "workers/broken/outcome.json"
        bad.parent.mkdir()
        bad.write_text("{", encoding="utf-8")
        queue.alethe.atomic_write_json(run / "state.json", state)
        with patch.object(queue, "gate_revision", side_effect=subprocess.TimeoutExpired("private-data", 1)):
            self.runner.publish(0, git_after=queue.final_checkouts(run))
        with patch.object(queue, "latest_windows", side_effect=OSError("private-data")):
            self.tick()
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")
        self.assertEqual(len(self.runner.calls), 1)
        event, = self.receipts("A")
        rows = {row["worker_id"]: row for row in event["worker_receipts"]}
        self.assertEqual(len(rows), 4)
        for row in rows.values():
            for metric in ("model", "effort", "git_before", "git_after"):
                self.assertEqual(row[metric]["status"], "collection_failed")
                self.assertTrue(row[metric]["reason"])
            self.assertEqual(row["quota_after"]["5h"]["status"], "collection_failed")
        self.assertEqual(rows["worker"]["tokens"], 0)
        self.assertIn("JSON", rows["worker"]["model"]["reason"])
        self.assertIn("not found", rows["absent"]["model"]["reason"])
        self.assertIn("unreadable", rows["unreadable"]["model"]["reason"])
        self.assertEqual(rows["broken"]["tokens"]["status"], "collection_failed")
        self.assertNotIn("private-data", json.dumps(event))

    def test_report_only_uses_durable_receipts_with_partial_totals_and_legacy_attempt(self):
        self.add("A")
        self.tick()
        run = self.finish_worker(sessionId="one", durationSeconds=1, metrics={"usage": {"total_tokens": 5}})
        state = queue.read_record(run / "state.json")
        state["workers"].update({
            "second": {"status": "succeeded", "sessionId": "two", "durationSeconds": 2,
                       "metrics": {"usage": {"totalTokens": 7}}},
            "third": {"status": "failed", "sessionId": "three"},
        })
        queue.alethe.atomic_write_json(run / "state.json", state)
        sessions = self.root / "profile-a/sessions"
        sessions.mkdir(parents=True)
        for key, effort in [("one", "high"), ("two", "high"), ("three", "low")]:
            event = {"type": "turn_context", "payload": {"model": "actual", "effort": effort}}
            (sessions / f"rollout-{key}.jsonl").write_text(json.dumps(event) + "\n", encoding="utf-8")
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "failed")
        self.assertEqual(self.receipts("A")[0]["worker_receipts"][2]["result"], "failed")
        saved = queue.read_record(self.directory / "queue.json")
        saved["tasks"]["A"]["history"].append({
            "id": "A", "event": "succeeded", "attempt_id": "old", "result": "succeeded",
            "duration_seconds": 888, "workers": [{"model": "private-legacy"}],
        })
        queue.alethe.atomic_write_json(self.directory / "queue.json", saved)
        (self.directory / "events.jsonl").unlink()
        shutil.rmtree(run)
        shutil.rmtree(sessions)
        with (patch.object(sys, "argv", [str(SCRIPT), "--dir", str(self.directory), "report"]),
              patch.object(queue, "session_context", side_effect=AssertionError),
              patch.object(queue, "gate_revision", side_effect=AssertionError),
              patch.object(queue, "account_labels", side_effect=AssertionError),
              redirect_stdout(StringIO()) as output):
            self.assertEqual(queue.main(), 0)
        markdown = output.getvalue()
        self.assertIn("| actual / high | 2 | 12 (2/2) | 3 (2/2) |", markdown)
        self.assertIn("| actual / low | 1 | — (0/1) | — (0/1) |", markdown)
        self.assertIn("| A | 3 | 12 (2/3) | 3 (2/3) |", markdown)
        self.assertIn("A / old — sem recibo", markdown)
        self.assertIn("collection_failed", markdown)
        self.assertIn("not_reported", markdown)
        self.assertNotIn("private-legacy", markdown)
        self.assertFalse((self.directory / "events.jsonl").exists())
        self.assertEqual(queue.read_record(self.directory / "queue.json"), saved)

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
        self.assertEqual(receipt["quota_before"]["5h"]["remaining_percent"], 90)
        self.assertEqual(receipt["quota_after"], {"5h": None, "week": None})
        self.assertIsNone(receipt["duration_seconds"])
        self.assertIsNone(receipt["workers"])
        self.assertEqual(receipt["result"], "interrupted")
        self.assertEqual(receipt["worker_receipts"][0]["result"], "interrupted")
        self.assertEqual(receipt["worker_receipts"][0]["duration_seconds"], "not_reported")

    def test_unreadable_quota_does_not_prevent_completion(self):
        self.add("A")
        self.tick()
        self.runner.finish(0, "timed_out")
        with patch.object(queue, "latest_windows", side_effect=PermissionError("private path")):
            self.tick()
        receipt, = self.receipts("A")
        self.assertEqual(receipt["quota_after"], {"5h": None, "week": None})
        self.assertEqual(receipt["result"], "timeout")
        self.assertEqual(receipt["worker_receipts"][0]["result"], "timed_out")
        self.assertEqual(self.tasks()["A"]["state"], "timeout")
        self.assertNotIn("private path", json.dumps(receipt))

    @unittest.skipUnless(os.name == "nt", "Windows detached guard")
    def test_recovery_session_exits_while_plan_runs_then_next_tick_collects_once(self):
        from threading import Event

        plan = queue.read_record(self.plan)
        plan["workers"][0]["provider"] = "codex"
        queue.write_queue_state(self.plan, plan)
        self.add("A", heavy=True)
        self.add("B", depends_on=["A"])
        # The session owns the initial tick. Only the last step of the detached
        # runner is synthetic, and it may finish only after the session exits.
        script = self.root / "session.py"
        script.write_text(f"""
import os, runpy, sys
from pathlib import Path
from threading import Event
q = runpy.run_path({str(Path(__file__).resolve())!r})["queue"]
q.SCRIPT = Path(__file__)
root = Path(__file__).parent
def batch(plan, run, *args, **kwargs):
    state = {{"runnerPid": os.getpid(), "workers": {{"worker": {{"status": "running"}}}}, "status": "running"}}
    q.write_queue_state(run / "state.json", state)
    (root / "ready").touch()
    for _ in range(200):
        if (root / "closed").exists():
            q.alethe.atomic_write_json(run / "workers/worker/outcome.json", {{"status": "succeeded"}})
            return 0
        Event().wait(0.05)
    return 1
q.alethe.run_batch = batch
if sys.argv[1] == "session":
    q.alethe.refuse_low_quota = lambda *args: None
    q.available_memory_mib = lambda: 8192
    with q.queue_lock(root / "queue"):
        instance = q.Queue(root / "queue")
        instance.tick()
        assert instance.tasks["A"]["state"] == "running", instance.tasks["A"]["reason"]
    for _ in range(200):
        if (root / "ready").exists():
            os._exit(77)
        Event().wait(0.05)
    sys.exit(1)
sys.exit(q.run_plan_process(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]), *map(int, sys.argv[4:])))
""", encoding="utf-8")
        policy = self.root / "policy.json"
        queue.write_queue_state(policy, queue.alethe.DEFAULT_POLICY)
        env = {queue.alethe.WORKER_ENV_FLAG: "", "ALETHE_ORCHESTRATE_POLICY": str(policy)}
        with patch.dict(os.environ, env):
            session = subprocess.run([sys._base_executable, "-I", "-B", str(script), "session"],
                                     creationflags=subprocess.CREATE_NO_WINDOW, timeout=20)
        self.assertEqual(session.returncode, 77)
        folder = Path(self.tasks()["A"]["run_dir"]).parent
        (self.root / "closed").touch()
        for _ in range(200):
            if (folder / "guard.json").exists():
                break
            Event().wait(0.05)
        self.assertTrue((folder / "guard.json").exists())
        self.assertEqual(self.tasks()["A"]["state"], "running")
        self.assertFalse(self.receipts("A"))
        self.tick()
        self.tick()
        self.assertEqual([r["result"] for r in self.receipts("A")], ["succeeded"])
        self.assertEqual([r["id"] for r in self.dispatches()], ["A", "B"])
        self.assertFalse((self.directory / "heavy.lock").exists())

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

    def test_recovery_concurrent_ticks_collect_once_and_dispatch_one_dependent(self):
        from threading import Barrier

        self.add("A", heavy=True)
        self.add("B", heavy=True, depends_on=["A"])
        self.tick()
        self.runner.finish(0, "succeeded")
        ready = Barrier(2, timeout=10)
        errors = []

        def tick():
            try:
                ready.wait()
                self.tick()
            except Exception as error:
                errors.append(error)

        passes = [Thread(target=tick) for _ in range(2)]
        for worker in passes:
            worker.start()
        for worker in passes:
            worker.join()
        self.assertEqual(errors, [])
        self.assertEqual(len(self.runner.calls), 2)
        self.assertEqual([r["id"] for r in self.dispatches()], ["A", "B"])
        self.assertEqual([r["result"] for r in self.receipts("A")], ["succeeded"])
        self.assertEqual((self.directory / "heavy.lock").read_text(), self.runner.calls[1][1].parent.name)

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

    def test_recovery_unread_outcome_without_state_preserves_receipt_and_dependents(self):
        self.add("A", heavy=True)
        self.add("B", depends_on=["A"])
        self.tick()
        run = self.finish_worker(metrics={"usage": {"total_tokens": 41}})
        (run / "state.json").unlink()
        self.tick()
        self.tick()
        self.assertEqual([r["id"] for r in self.dispatches()], ["A", "B"])
        receipt, = self.receipts("A")
        self.assertEqual(receipt["result"], "succeeded")
        self.assertEqual(receipt["worker_receipts"][0]["tokens"], 41)
        self.assertIsNone(receipt["duration_seconds"])

    def test_recovery_result_text_alone_never_proves_success_or_permits_replay(self):
        self.add("A", heavy=True)
        self.add("B", depends_on=["A"])
        self.tick()
        run = self.runner.calls[0][1]
        output = run / "workers/worker"
        output.mkdir(parents=True)
        result = output / "result.md"
        result.write_text("STATUS: DONE", encoding="utf-8")
        self.runner.births.clear()
        self.runner.drained(0)
        self.tick()
        (run / "state.json").unlink()
        self.tick()
        self.assertFalse(self.receipts("A"))
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        self.assertIn("worker result", self.tasks()["A"]["reason"])
        self.assertTrue((self.directory / "heavy.lock").exists())
        self.assertEqual(result.read_text(), "STATUS: DONE")
        queue.write_queue_state(output / "outcome.json", {"status": "succeeded", "workerStatus": "BLOCKED"})
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "failed")
        self.assertEqual(self.tasks()["B"]["state"], "blocked")
        self.assertEqual(len(self.runner.calls), 1)

    def test_recovery_partial_outcomes_never_repeat_a_finished_worker(self):
        plan = queue.read_record(self.plan)
        plan["workers"].append({**plan["workers"][0], "id": "other"})
        queue.write_queue_state(self.plan, plan)
        self.add("A")
        self.tick()
        run = self.finish_worker()
        state = queue.read_record(run / "state.json")
        state["status"] = "interrupted"
        state["workers"]["other"] = {"status": "running"}
        queue.write_queue_state(run / "state.json", state)
        self.tick()
        self.assertFalse(self.receipts("A"))
        self.assertEqual(len(self.runner.calls), 1)
        queue.alethe.atomic_write_json(run / "workers/other/outcome.json", {"status": "timed_out"})
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "timeout")
        self.assertEqual(len(self.runner.calls), 1)

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_explicit_recover_releases_an_unconfirmed_result_without_calling_it_success(self):
        plan = queue.read_record(self.plan)
        plan["workers"].append({**plan["workers"][0], "id": "second"})
        queue.write_queue_state(self.plan, plan)
        self.add("A", heavy=True)
        self.add("B", depends_on=["A"])
        self.tick()
        run = self.runner.calls[0][1]
        queue.alethe.atomic_write_json(run / "workers/worker/outcome.json", {"status": "succeeded"})
        state = queue.read_record(run / "state.json")
        state["workers"] = {"worker": {"status": "succeeded"}, "second": {"status": "running"}}
        queue.alethe.atomic_write_json(run / "state.json", state)
        self.runner.births.clear()
        with simulated_restart():
            for _ in range(2):
                self.tick()
            self.assertEqual(self.tasks()["A"]["state"], "running")  # automatic recovery still refuses
            self.assertFalse(self.receipts("A"))
            with queue.queue_lock(self.directory):
                queue.Queue(self.directory).recover("A", run.parent.name)
        task = self.tasks()["A"]
        self.assertEqual((task["state"], task["attempts"]), ("interrupted", 1))
        self.assertEqual(task["retry_from"], str(run))
        self.assertFalse((self.directory / "heavy.lock").exists())
        receipt, = self.receipts("A")
        self.assertEqual(receipt["result"], "interrupted")
        self.assertEqual(receipt["decision"], "explicit")
        self.assertNotEqual(self.tasks()["B"]["state"], "succeeded")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_explicit_recover_releases_a_result_file_without_outcome(self):
        self.add("A")
        self.tick()
        run = self.runner.calls[0][1]
        (run / "workers/worker").mkdir(parents=True)
        (run / "workers/worker/result.md").write_text("", encoding="utf-8")
        self.runner.births.clear()
        with simulated_restart():
            self.tick()
            self.assertEqual(self.tasks()["A"]["state"], "running")
            with queue.queue_lock(self.directory):
                queue.Queue(self.directory).recover("A", run.parent.name)
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_plan_that_provably_never_ran_is_not_charged_and_has_its_own_limit(self):
        self.add("A", max_attempts=2)
        self.add("B", depends_on=["A"])
        launched = []

        def launch(plan, run_dir, profile):
            launched.append(plan)
            run_dir.mkdir()

        for _ in range(14):
            with queue.queue_lock(self.directory):
                queue.Queue(self.directory).tick(launch=launch)
            task = self.tasks()["A"]
            if task["state"] == "running":
                folder = Path(task["run_dir"]).parent
                # What the real guard writes once it saw the Job empty after a supervisor that never started a runner.
                queue.write_queue_state(folder / "guard.json", {"attempt_id": folder.name, "job_empty": True})
                self.assertFalse((folder / "runner.json").exists())
            self.assertEqual(task["attempts"], 1 if task["state"] == "running" else 0)
        self.assertEqual(len(launched), queue.DISPATCH_RETURN_LIMIT)
        self.assertEqual((task["state"], task["dispatch_returns"], task["attempts"]),
                         ("blocked", queue.DISPATCH_RETURN_LIMIT, 0))
        self.assertIn("unblock A", task["reason"])
        self.assertIsNone(task["retry_from"])
        self.assertEqual(self.tasks()["B"]["state"], "blocked")
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).block("A", False)
        self.assertEqual((self.tasks()["A"]["state"], self.tasks()["A"]["dispatch_returns"]), ("queued", 0))

    def test_dispatch_interrupted_before_authorization_has_its_own_limit(self):
        self.add("A")
        self.add("B", profile="profile-b")
        launched = []

        def die(plan, run_dir, profile):
            if profile.name == "profile-b":
                return self.runner.launch(plan, run_dir, profile)
            launched.append(plan)
            raise KeyboardInterrupt

        for _ in range(9):
            try:
                with queue.queue_lock(self.directory):
                    queue.Queue(self.directory).tick(die, self.runner.births.get)
            except KeyboardInterrupt:
                pass
        task = self.tasks()["A"]
        self.assertEqual(len(launched), queue.DISPATCH_RETURN_LIMIT)
        self.assertEqual((task["state"], task["attempts"], task["dispatch_returns"]),
                         ("blocked", 0, queue.DISPATCH_RETURN_LIMIT))
        self.assertIn("unblock A", task["reason"])
        self.assertEqual(self.tasks()["B"]["state"], "running")

    def test_worker_closed_by_the_system_is_an_interruption_not_a_verdict(self):
        cases = (("exit", 3221225786), ("exit", 1073807364), ("exit", 3221225786 - 2 ** 32), ("break", None))
        for index, (kind, code) in enumerate(cases):
            with self.subTest(kind=kind, code=code):
                name = f"A{index}"
                self.add(name, f"profile-{index}")
                self.add(f"B{index}", f"profile-{index}", depends_on=[name])
                self.tick()
                call = len(self.runner.calls) - 1
                run = self.runner.calls[call][1]
                if kind == "exit":
                    self.runner.finish(call, "failed", "error")
                    outcome = queue.read_record(run / "workers/worker/outcome.json")
                    queue.alethe.atomic_write_json(run / "workers/worker/outcome.json", {**outcome, "exitCode": code})
                else:  # the runner took Ctrl+Break: batch interrupted, worker stopped
                    self.runner.finish(call, "stopped", "stopped")
                    state = queue.read_record(run / "state.json")
                    queue.alethe.atomic_write_json(run / "state.json", {**state, "status": "interrupted"})
                self.tick()
                task = self.tasks()[name]
                # Resumed on the same pass, with the first attempt charged and pointed to.
                self.assertEqual((task["state"], task["attempts"]), ("running", 2))
                self.assertEqual(task["retry_from"], str(run))
                self.assertNotEqual(self.tasks()[f"B{index}"]["state"], "blocked")
                self.assertEqual(len(self.runner.calls), call + 2)

    def test_ordinary_nonzero_exit_is_still_a_final_failure(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.tick()
        run = self.runner.calls[0][1]
        self.runner.finish(0, "failed", "error")
        outcome = queue.read_record(run / "workers/worker/outcome.json")
        queue.alethe.atomic_write_json(run / "workers/worker/outcome.json", {**outcome, "exitCode": 1})
        self.tick()
        self.tick()
        self.assertEqual((self.tasks()["A"]["state"], self.tasks()["B"]["state"]), ("failed", "blocked"))

    def test_final_state_without_the_dispatched_workers_does_not_release_dependents(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.tick()
        run = self.runner.calls[0][1]
        state = queue.read_record(run / "state.json")
        state.update(status="done", workers={})
        queue.alethe.atomic_write_json(run / "state.json", state)
        self.runner.births.clear()
        self.runner.drained(0)
        self.tick()
        self.assertEqual((self.tasks()["A"]["state"], self.tasks()["B"]["state"]), ("running", "queued"))
        self.assertFalse(self.receipts("A"))

    def test_recovery_interrupted_summary_cannot_replace_missing_final_outcome(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.tick()
        run = self.finish_worker()
        state = queue.read_record(run / "state.json")
        state.update(status="interrupted", workers={"worker": {"status": "succeeded"}})
        queue.write_queue_state(run / "state.json", state)
        (run / "workers/worker/outcome.json").unlink()
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "running")
        self.assertEqual(len(self.runner.calls), 1)
        self.assertFalse(self.receipts("A"))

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
    def test_recovery_restart_retries_only_with_proof_and_keeps_checkpoint(self):
        self.add("A", heavy=True)
        self.tick()
        previous = self.runner.calls[0][1]
        self.runner.births.clear()
        self.tick()
        with simulated_restart(), patch.object(queue, "windows_machine_id", return_value="0" * 64):
            self.tick()
        with simulated_restart(), patch.object(queue, "windows_boot_time", return_value=1):
            self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual((self.directory / "heavy.lock").read_text(), previous.parent.name)
        with simulated_restart():
            self.tick()
            self.tick()
            self.assertEqual(len(self.runner.calls), 2)
            retry = queue.read_record(self.runner.calls[1][0])["workers"][0]["task"]
            self.assertIn(str(self.checkpoint), retry)
            self.assertIn(str(previous), retry)
            self.runner.finish(1, "succeeded")
            self.tick()
        self.assertEqual([r["result"] for r in self.receipts("A")], ["interrupted", "succeeded"])
        self.assertFalse((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recovery_restart_collects_finished_result_without_supervisor(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.tick()
        self.runner.finish(0, "succeeded")
        self.runner.publish(0, job_empty=False)
        with simulated_restart():
            self.tick()
            self.tick()
        self.assertEqual(self.tasks()["A"]["attempt"]["cleanup"], "reboot")
        self.assertEqual([r["result"] for r in self.receipts("A")], ["succeeded"])
        self.assertEqual([r["id"] for r in self.dispatches()], ["A", "B"])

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

        def attach(command, output, record_child, *, job_name, inherited_job):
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

    def recover_guarded(self, token, *, never_ran=False):
        with queue.queue_lock(self.directory), patch.object(queue, "gate_revision", side_effect=AssertionError):
            queue.Queue(self.directory).recover("A", token)
        if never_ran:
            # No runner ever existed: the attempt is given back, not charged and not resumed.
            task = self.tasks()["A"]
            self.assertEqual((task["state"], task["attempts"], task["retry_from"]), ("queued", 0, None))
            self.assertEqual(task["attempt"]["cleanup"], "empty")
            self.assertFalse((self.directory / "heavy.lock").exists())
            self.assertFalse(self.receipts("A"))
            return
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertEqual(self.tasks()["A"]["attempt"]["cleanup"], "empty")
        self.assertFalse((self.directory / "heavy.lock").exists())
        event, = self.receipts("A")
        receipt, = event["worker_receipts"]
        self.assertEqual((receipt["attempt_id"], receipt["result"]), (token, "interrupted"))
        self.assertEqual(receipt["git_after"]["status"], "collection_failed")

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_stalled_runner_and_child_are_drained_before_retry(self):
        plan = queue.read_record(self.plan)
        plan["budget"] = {"maxWallSeconds": 2}
        queue.alethe.atomic_write_json(self.plan, plan)
        folder, guard = self.guarded_plan(grandchild=True)
        guard.wait(timeout=12)
        self.assertTrue((folder / "ready.json").exists(), guard.stderr.read())
        for pid in queue.read_record(folder / "ready.json"):
            self.assertIsNone(queue.windows_process_birth(pid))
        for name in ("runner.json", "guard.json"):
            self.assertIs(queue.read_record(folder / name)["job_empty"], True)
        self.assertTrue((self.directory / "heavy.lock").is_file())
        self.tick()
        self.assertEqual(self.tasks()["A"]["attempts"], 2)

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_guard_recovers_dead_supervisor(self):
        token = self.crash_supervisor()
        self.recover_guarded(token)
        identity = queue.read_record(self.directory / "runs" / token / "runner.json")
        self.assertEqual(self.receipts("A")[0]["worker_receipts"][0]["git_before"],
                         identity["git_before"]["worker"])

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_guard_drains_live_grandchild_before_recovery(self):
        self.recover_guarded(self.crash_supervisor(grandchild=True))

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_dead_guard_and_supervisor_still_require_restart(self):
        token = self.crash_supervisor(grandchild=True, kill_guard=True)
        plan = self.directory / "runs" / token / "plan.json"
        with (patch.object(subprocess, "Popen", side_effect=AssertionError("second supervisor")),
              self.assertRaises(FileExistsError)):
            queue.guard_plan(plan, self.root / "policy.json")
        with queue.queue_lock(self.directory), self.assertRaisesRegex(ValueError, "restart"):
            queue.Queue(self.directory).recover("A", token)
        self.assertTrue((self.directory / "heavy.lock").exists())
        with queue.queue_lock(self.directory), simulated_restart():
            queue.Queue(self.directory).recover("A", token)
        self.assertFalse((self.directory / "heavy.lock").exists())

    @unittest.skipUnless(os.name == "nt", "Windows byte lock")
    def test_guard_proves_empty_after_supervisor_lock_timeout(self):
        folder, guard = self.guarded_plan(timeout=True)
        self.assertIn(b"timed out waiting", guard.stderr.read())
        self.assertFalse((folder / "runner.json").exists())
        self.tick()
        self.recover_guarded(folder.name, never_ran=True)

    @unittest.skipUnless(os.name == "nt", "Windows Job Object")
    def test_recovery_orphan_lock_requires_matching_guard_and_preserves_replacement(self):
        self.add("A", heavy=True)
        self.add("B", heavy=True, depends_on=["A"])
        self.tick()
        folder = self.finish_worker().parent
        self.runner.publish(0, job_empty=False)
        lock = self.directory / "heavy.lock"
        marker = queue.lease_marker(lock, folder.name)
        self.tick()
        for token, empty in ((uuid.uuid4().hex, True), (folder.name, 1)):
            queue.write_queue_state(folder / "guard.json", {"attempt_id": token, "job_empty": empty})
            self.tick()
            self.assertTrue(marker.samefile(lock))
            self.assertFalse(self.receipts("A"))
        lock.unlink()
        lock.write_text(folder.name, encoding="ascii")
        queue.write_queue_state(folder / "guard.json", {"attempt_id": folder.name, "job_empty": True})
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")
        self.assertFalse(marker.exists())
        self.assertEqual(lock.read_text(), folder.name)
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        lock.unlink()  # The external owner releases its own file.
        self.tick()
        self.assertEqual([r["id"] for r in self.dispatches()], ["A", "B"])
        self.runner.finish(1, "succeeded")
        self.tick()
        self.assertFalse(lock.exists())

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

    def test_two_profiles_cannot_write_the_same_worktree(self):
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

    @unittest.skipUnless(os.name == "nt", "Windows dispatch and supervisor")
    def test_recovery_tick_dies_before_launch_confirmation_rejects_late_supervisor(self):
        self.add("A", heavy=True, max_attempts=1)
        fixture = """
import os, runpy, sys
from pathlib import Path
q = runpy.run_path(sys.argv[1])["queue"]
def crash(plan, run_dir, profile):
    run_dir.mkdir()
    os._exit(77)
q.available_memory_mib = lambda: 8192
with q.queue_lock(Path(sys.argv[2])):
    q.Queue(Path(sys.argv[2])).tick(launch=crash)
"""
        crashed = subprocess.run([sys.executable, "-I", "-B", "-c", fixture, str(Path(__file__).resolve()),
                                  str(self.directory)], timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)
        self.assertEqual(crashed.returncode, 77)
        old = Path(self.tasks()["A"]["run_dir"]).parent
        self.assertEqual((self.directory / "heavy.lock").read_text(), old.name)
        with (patch.object(sys, "prefix", sys.base_prefix),
              patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: ""}),
              patch.object(queue, "run_gate", side_effect=AssertionError("stale launch")),
              self.assertRaisesRegex(ValueError, "no authorized plan reservation")):
            queue.run_plan_process("_supervise", old / "plan.json", self.root / "policy.json", object())
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertNotEqual(self.runner.calls[0][0].parent, old)
        self.assertEqual(self.tasks()["A"]["attempts"], 1)
        self.assertEqual([entry["attempt_id"] for entry in self.dispatches()], [self.runner.calls[0][0].parent.name])
        self.runner.finish(0, "succeeded")
        self.tick()
        self.assertFalse((self.directory / "heavy.lock").exists())
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")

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

    def test_account_exhausted_mid_run_returns_task_without_spending_attempt(self):
        self.add("A")
        self.tick()
        self.runner.finish(0, "failed", "rate_limited")
        self.tick()
        # Work may have been done before the account ran out: pending as a resumption, not as a fresh start.
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertEqual(self.tasks()["A"]["attempts"], 0)
        journal = json.loads((self.directory / "queue.json").read_text(encoding="utf-8"))
        self.assertEqual(len(journal["quota_backoff"]), 1)
        self.assertEqual(len(self.runner.calls), 1)

    def test_exhaustion_not_named_by_the_closing_event_is_an_ordinary_failure(self):
        for source in (None, "stderr"):
            with self.subTest(source=source):
                self.runner.calls.clear()
                self.add(f"S{source}", max_attempts=1)
                self.tick()
                self.runner.finish(len(self.runner.calls) - 1, "failed", "rate_limited", source=source)
                self.tick()
                task = self.tasks()[f"S{source}"]
                self.assertEqual((task["state"], task["attempts"]), ("failed", 1))
        journal = json.loads((self.directory / "queue.json").read_text(encoding="utf-8"))
        self.assertFalse(journal.get("quota_backoff"))

    def exhaust_cycle(self, current, minutes=121):
        """The running task works, the account runs out, the pass returns it, the backoff expires."""
        self.tick()
        index = len(self.runner.calls) - 1
        self.runner.finish(index, "failed", "rate_limited")
        self.tick()
        current[0] += dt.timedelta(minutes=minutes)

    def test_account_exhaustion_returns_are_limited_per_task_and_survive_restarts(self):
        self.add("A", max_attempts=2)
        current = [dt.datetime.now(dt.timezone.utc)]
        with patch.object(queue.dt, "datetime", self.frozen_clock(current)):
            for _ in range(3):
                self.exhaust_cycle(current)
            self.tick()
            task = self.tasks()["A"]
            self.assertEqual(len(self.runner.calls), 3)
            self.assertEqual((task["state"], task["attempts"], task["quota_returns"]), ("blocked", 0, 3))
            self.assertIn("3 vezes", task["reason"])
            self.assertIn("unblock A", task["reason"])
            current[0] += dt.timedelta(days=2)
            self.tick()
            self.assertEqual(len(self.runner.calls), 3)
            with queue.queue_lock(self.directory):
                queue.Queue(self.directory).block("A", False)
            task = self.tasks()["A"]
            self.assertEqual((task["state"], task["quota_returns"]), ("interrupted", 0))
            self.tick()
            self.assertEqual(len(self.runner.calls), 4)

    def resume_text(self, call):
        return queue.read_record(self.runner.calls[call][0])["workers"][0]["task"]

    def test_run_after_exhaustion_receives_checkpoint_and_the_latest_attempt(self):
        self.add("A", max_attempts=3)
        current = [dt.datetime.now(dt.timezone.utc)]
        with patch.object(queue.dt, "datetime", self.frozen_clock(current)):
            self.tick()
            first = self.runner.calls[0][1]
            self.assertNotIn("Retomada", queue.read_record(self.runner.calls[0][0])["workers"][0].get("task", ""))
            self.runner.finish(0, "failed", "rate_limited")  # worked, then the account ran out
            self.tick()
            self.assertEqual(self.tasks()["A"]["state"], "interrupted")
            current[0] += dt.timedelta(minutes=121)
            self.tick()
            text = self.resume_text(1)
            self.assertIn(str(self.checkpoint), text)
            self.assertIn(str(first), text)
            second = self.runner.calls[1][1]
            self.runner.births.clear()
            self.runner.drained(1)  # an interruption, then exhaustion again
            self.tick()
            self.runner.finish(2, "failed", "rate_limited")
            self.tick()
            current[0] += dt.timedelta(minutes=121)
            self.tick()
        text = self.resume_text(3)
        self.assertIn(str(self.runner.calls[2][1]), text)
        self.assertNotIn(str(second), text)
        self.assertEqual(self.tasks()["A"]["attempts"], 2)

    def test_task_returned_for_exhaustion_waits_behind_the_others_for_the_same_account(self):
        self.add("A")
        self.add("B")
        current = [dt.datetime.now(dt.timezone.utc)]
        with patch.object(queue.dt, "datetime", self.frozen_clock(current)):
            self.exhaust_cycle(current)
            self.tick()
            self.assertEqual([event["id"] for event in self.dispatches()], ["A", "B"])
            self.runner.finish(1, "succeeded")
            self.tick()
            self.assertEqual([event["id"] for event in self.dispatches()], ["A", "B", "A"])

    def test_old_queue_without_return_counters_still_runs(self):
        self.add("A")
        path = self.directory / "queue.json"
        saved = queue.read_record(path)
        self.assertNotIn("quota_returns", saved["tasks"]["A"])
        self.tick()
        self.runner.finish(0, "failed", "rate_limited")
        self.tick()
        self.assertEqual(self.tasks()["A"]["quota_returns"], 1)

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
        self.accounts(P1="profile-a", P2="profile-b")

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
        self.assertEqual(receipt["worker_receipts"][0]["result"], "quota")
        self.assertEqual(receipt["attempt_id"], first["attempt_id"])
        self.assertNotEqual(receipt["attempt_id"], second["attempt_id"])
        self.assertNotEqual(receipt["profile"], second["profile"])
        self.runner.finish(0, "succeeded")
        self.tick()
        workers = [event["worker_receipts"][0] for event in self.receipts("A")]
        self.assertEqual([item["profile"] for item in workers], ["P1", "P2"])
        self.assertEqual([item["attempt_id"] for item in workers], [first["attempt_id"], second["attempt_id"]])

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
        runner = self.root / ".agents/skills/alethe/scripts/orchestrate.py"
        runner.parent.mkdir(parents=True)
        # Exercise run_batch and its thread pool without invoking an agent or reading real quotas.
        runner.write_text(f"""
import runpy
globals().update(runpy.run_path({str(queue.RUNNER)!r}))
def synthetic_worker(worker, run_id, run_dir, *args):
    child = subprocess.Popen([sys.executable, "-I", "-c", "from threading import Event; Event().wait(30)"])
    (run_dir / "child").write_text(str(child.pid))
    return {{"status": "succeeded", "failureKind": None}}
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
            process = popen(*args, **kwargs)
            if "_guard" in args[0]:
                launched.append(process)
            return process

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
        self.assertEqual(queue.read_record(folder / "guard.json"), {"attempt_id": folder.name, "job_empty": True})
        identity = queue.read_record(folder / "runner.json")
        self.assertNotEqual(identity["pid"], guard.pid)
        self.assertEqual(identity["pid"], queue.read_record(run_dir / "state.json")["runnerPid"])
        self.assertGreater(identity["birth"], 0)
        self.assertIs(identity["job_empty"], True)
        initial = identity["git_before"]["worker"]
        final = identity["git_after"]["worker"]
        self.assertEqual(final["head"], subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=self.root, text=True).strip())
        self.assertEqual(initial["head"], final["head"])
        self.assertIsNone(queue.windows_process_birth(int((run_dir / "child").read_text())))
        with queue.queue_lock(self.directory), patch.object(queue, "gate_revision", side_effect=AssertionError):
            queue.Queue(self.directory).tick(gates_only=True)
        receipt, = self.receipts("A")[0]["worker_receipts"]
        self.assertEqual(receipt["git_before"], initial)
        self.assertEqual(receipt["git_after"], final)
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

    @patch.object(sys, "prefix", sys.base_prefix)
    def test_recovery_plan_schedule_round_trip_preserves_queue(self):
        self.add("A")
        self.tick()
        self.runner.finish(0, "succeeded")
        self.tick()
        journal = self.directory / "queue.json"
        original = journal.read_bytes()
        name, marker = queue.schedule_identity(self.directory)
        pythonw = self.root / "pythonw.exe"
        pythonw.touch()
        tasks = {"other": b"unchanged"}

        def scheduler(tool, command, *args):
            if tool == "whoami.exe":
                return subprocess.CompletedProcess([], 0, b'"test","S-1-5-21-1"')
            self.assertEqual((tool, *args[:2]), ("schtasks.exe", "/TN", name))
            if command == "/Query":
                return subprocess.CompletedProcess([], int(name not in tasks), tasks.get(name))
            if command == "/Create":
                self.assertNotIn(name, tasks)
                tasks[name] = Path(args[-1]).read_bytes()
            else:
                self.assertEqual((command, args[-1]), ("/Delete", "/F"))
                del tasks[name]
            return subprocess.CompletedProcess([], 0)

        with (patch.object(sys, "executable", str(pythonw)),
              patch.object(queue, "system_tool", side_effect=scheduler)):
            self.assertEqual(queue.schedule(self.directory, "install-schedule", apply=True), "installed")
            self.assertEqual(queue.schedule_status(name, marker), "installed")
            self.assertEqual(queue.schedule(self.directory, "remove-schedule"), "removed")
            self.assertEqual(queue.schedule_status(name, marker), "absent_or_unavailable")
        self.assertEqual(tasks, {"other": b"unchanged"})
        self.assertEqual(journal.read_bytes(), original)
        self.assertFalse(list(self.directory.glob(".schedule-*.xml")))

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

    def write_reserve_plan(self, workers=None, path=None):
        target = path or self.plan
        if workers is None:
            workers = [{
                "id": "worker", "provider": "custom", "command": "codex",
                "args": ["exec", "-"], "cwd": ".", "taskFile": "brief.md",
                "mode": "write", "isolate": True,
            }]
        target.write_text(json.dumps({"version": 1, "workers": workers}), encoding="utf-8")
        return target

    def write_reserve_file(self, profile, floor=20):
        path = self.directory / "reserve.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"codex_home": str(profile), "floor_percent": floor}), encoding="utf-8")
        return path

    def official_sample(self, now, *, short=(20, 120), weekly=(20, 1000)):
        sample = {}
        for name, reading in (("5h", short), ("week", weekly)):
            if reading is not None:
                used, minutes = reading
                reset = (now + dt.timedelta(minutes=minutes)) if minutes is not None else None
                sample[name] = (used, reset)
        return sample

    def frozen_clock(self, current):
        class Clock(dt.datetime):
            @classmethod
            def now(cls, tz=None):
                return current[0]
        return Clock

    def test_default_profile_still_refused_even_with_reserve_json(self):
        default = self.root / ".codex"
        default.mkdir()
        self.write_reserve_file(default, 20)
        with patch.object(queue.Path, "home", return_value=self.root):
            self.assertEqual(queue.reserve_account(self.directory, {}), (default.resolve(), 20))
            with self.assertRaisesRegex(ValueError, "default .codex"):
                queue.profile_path(str(default))
            cli = [str(SCRIPT), "--dir", str(self.directory), "add", "A", "--plan", str(self.plan),
                   "--checkpoint", str(self.checkpoint), "--codex-home", str(default), "--reserve"]
            with patch.object(sys, "argv", cli), redirect_stderr(StringIO()):
                self.assertEqual(queue.main(), 2)
            self.add("A")
            self.accounts(P1=".codex")
            self.tick()
            self.assertEqual(self.tasks()["A"]["state"], "blocked")
            self.assertFalse(self.runner.calls)

    @unittest.skipUnless(os.name == "nt", "Windows plan dispatch")
    def test_personal_sessions_private_in_detach_and_runner(self):
        personal = self.root / ".codex"
        dedicated = self.root / "profile-a"
        rollout = Path("sessions/2026/06/01/rollout-sentinel.jsonl")
        for profile in (personal, dedicated):
            sentinel = profile / rollout
            sentinel.parent.mkdir(parents=True)
            sentinel.write_text("{}\n", encoding="utf-8")
        original_open = Path.open
        original_quota = queue.alethe.codex_quota
        opened = []

        def track_open(path, *args, **kwargs):
            if path.name == rollout.name:
                opened.append(path)
            return original_open(path, *args, **kwargs)

        def batch(*args, **kwargs):
            self.assertIsNone(queue.alethe.codex_quota())
            self.assertIsNone(queue.alethe.worker_quota("codex", [], policy))

        self.write_reserve_plan()
        policy = self.root / "policy.json"
        queue.alethe.atomic_write_json(policy, queue.alethe.DEFAULT_POLICY)
        folder = self.root / "attempts" / "test"
        folder.mkdir(parents=True)
        env = {queue.alethe.WORKER_ENV_FLAG: "", "ALETHE_ORCHESTRATE_POLICY": str(policy)}
        with (patch.object(Path, "home", return_value=self.root), patch.object(Path, "open", track_open),
              patch.dict(os.environ, env), patch.object(subprocess, "Popen") as launch):
            queue.detach(self.plan, folder / "run", personal)
            launch.assert_called_once()
            self.assertEqual(opened, [])
            self.assertIs(queue.alethe.codex_quota, original_quota)
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                with queue.runner_environment(personal, self.root, self.plan):
                    self.assertIsNone(queue.alethe.codex_quota("sentinel"))
                    raise RuntimeError("interrupted")
            self.assertIs(queue.alethe.codex_quota, original_quota)
            queue.detach(self.plan, folder / "next", dedicated)
            self.assertEqual(opened, [dedicated / rollout])

            pid = os.getpid()
            queue.write_queue_state(self.root / "runner.json", {
                "expected_pid": pid, "expected_birth": queue.windows_process_birth(pid),
            })
            with (patch.dict(os.environ, {"CODEX_HOME": str(personal)}),
                  patch.object(sys, "prefix", sys.base_prefix),
                  patch.object(queue, "initial_checkouts", return_value={}),
                  patch.object(queue.alethe, "run_batch", side_effect=batch) as run):
                queue.run_plan_process("_runner", self.plan, policy)
                run.assert_called_once()
            self.assertEqual(opened, [dedicated / rollout])
            self.assertIs(queue.alethe.codex_quota, original_quota)

    def test_reserve_requires_opt_in_accounts_and_reserve_json(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
        self.add("A")
        self.assertNotIn("reserve", self.tasks()["A"])
        self.accounts(P1="profile-a")
        self.write_reserve_file(reserve, 20)
        with patch.object(queue, "official_windows") as probe:
            self.tick()
            probe.assert_not_called()
            self.assertEqual(self.tasks()["A"]["state"], "queued")
            self.assertNotIn("reserve", self.tasks()["A"]["reason"])

        (self.directory / "accounts.json").unlink()
        cli = [str(SCRIPT), "--dir", str(self.directory), "add", "B", "--plan", str(self.plan),
               "--checkpoint", str(self.checkpoint), "--codex-home", str(self.root / "profile-a"),
               "--authorized", "--reserve"]
        with patch.object(sys, "argv", cli):
            self.assertEqual(queue.main(), 0)
        self.assertIs(self.tasks()["B"]["reserve"], True)
        with patch.object(queue, "official_windows", side_effect=AssertionError("must not query")) as probe:
            # No accounts.json even with valid reserve.json.
            self.tick()
            self.assertNotIn("reserve", self.tasks()["A"]["reason"])
            self.assertNotIn("reserve", self.tasks()["B"]["reason"])
            # With accounts.json but without reserve.json.
            self.accounts(P1="profile-a")
            (self.directory / "reserve.json").unlink()
            self.tick()
            self.assertNotIn("reserve", self.tasks()["A"]["reason"])
            self.assertNotIn("reserve", self.tasks()["B"]["reason"])
            probe.assert_not_called()
        self.write_reserve_file(reserve, 20)
        now = dt.datetime.now(dt.timezone.utc)
        with patch.object(queue, "official_windows", return_value=self.official_sample(now)) as probe:
            self.tick()
            probe.assert_called_once_with(reserve.resolve())
        self.assertEqual(self.tasks()["A"]["state"], "queued")
        self.assertNotIn("reserve", self.tasks()["A"]["reason"])
        self.assertEqual(self.tasks()["B"]["state"], "running")
        self.assertEqual(self.tasks()["B"]["attempt"]["account"], "RESERVA")

    def test_reserve_preserves_profile_configuration_errors(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve)
        self.accounts(P1="profile-a")
        self.quota_sample("profile-a", weekly=(100, 1000))
        for name in ("Unmapped", "Invalid"):
            self.add(name, "profile-b")
            self.add(name + "OptIn", "profile-b", reserve=True)
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            for name in ("Invalid", "InvalidOptIn"):
                instance.tasks[name]["codex_homes"] = [""]
            instance.save()
        with patch.object(queue, "official_windows", return_value={}) as probe:
            self.tick()
            tasks = self.tasks()
            for name, state, reason in (("Unmapped", "blocked", queue.UNMAPPED),
                                        ("Invalid", "failed", "invalid CODEX_HOME")):
                with self.subTest(name=name):
                    for task in (tasks[name], tasks[name + "OptIn"]):
                        self.assertEqual((task["state"], task["reason"]), (state, reason))
            probe.assert_not_called()
        self.add("Mixed", ["profile-b", "profile-a"], reserve=True)
        now = dt.datetime.now(dt.timezone.utc)
        with patch.object(queue, "official_windows", return_value=self.official_sample(now)) as probe:
            self.tick()
            probe.assert_called_once_with(reserve.resolve())
        self.assertEqual(self.tasks()["Mixed"]["attempt"]["account"], "RESERVA")

    def test_reserve_invalid_json_keeps_task_pending(self):
        self.write_reserve_plan()
        p1 = self.root / "profile-a"
        p1.mkdir()
        reserve = self.root / "reserve-home"
        reserve.mkdir()
        regular = self.root / "not-a-dir"
        regular.write_text("x", encoding="utf-8")
        self.accounts(P1="profile-a")
        self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
        self.add("A", reserve=True)
        labels = queue.account_labels(self.directory)
        invalid = [
            json.dumps({"codex_home": str(reserve), "floor_percent": 20, "extra": 1}),
            json.dumps({"codex_home": str(reserve)}),
            f'{{"codex_home": {json.dumps(str(reserve))}, "floor_percent": 20, "floor_percent": 25}}',
            json.dumps({"codex_home": str(reserve), "floor_percent": 9}),
            json.dumps({"codex_home": str(reserve), "floor_percent": 19}),
            json.dumps({"codex_home": str(reserve), "floor_percent": 91}),
            json.dumps({"codex_home": str(reserve), "floor_percent": 20.0}),
            json.dumps({"codex_home": str(reserve), "floor_percent": True}),
            json.dumps({"codex_home": str(self.root / "missing"), "floor_percent": 20}),
            json.dumps({"codex_home": str(regular), "floor_percent": 20}),
            json.dumps({"codex_home": str(p1), "floor_percent": 20}),
        ]
        path = self.directory / "reserve.json"
        with patch.object(queue, "official_windows", side_effect=AssertionError("must not query")):
            for content in invalid:
                with self.subTest(content=content):
                    path.write_text(content, encoding="utf-8")
                    with self.assertRaises(ValueError):
                        queue.reserve_account(self.directory, labels)
                    self.tick()
                    task = self.tasks()["A"]
                    self.assertEqual(task["state"], "queued")
                    self.assertIn("quota week until", task["reason"])
                    self.assertIn("reserve.json invalid", task["reason"])
        self.assertFalse(self.runner.calls)

    def test_reserve_held_when_main_weekly_has_headroom_even_if_busy_or_5h_exhausted(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        self.add("A", reserve=True)
        with patch.object(queue, "official_windows", side_effect=AssertionError("must not query")):
            # 5h exhausted, weekly still has headroom (30 left > 5 + 5).
            self.quota_sample("profile-a", short=(100, 120), weekly=(70, 1000))
            self.tick()
            self.assertIn("quota 5h until", self.tasks()["A"]["reason"])
            self.assertIn("reserve waiting: main accounts have quota", self.tasks()["A"]["reason"])
            # Weekly renewed counts as 100 remaining.
            self.quota_sample("profile-a", short=(100, 120), weekly=(99, -5))
            self.tick()
            self.assertIn("reserve waiting: main accounts have quota", self.tasks()["A"]["reason"])
            # Unreadable main account counts as 100 remaining.
            with patch.object(queue, "latest_windows", side_effect=OSError("boom")):
                self.tick()
                self.assertIn("reserve waiting: main accounts have quota", self.tasks()["A"]["reason"])
            # Busy main account with headroom still holds reserve.
            self.quota_sample("profile-a", short=(10, 120), weekly=(20, 1000))
            self.add("Busy")
            with queue.queue_lock(self.directory):
                instance = queue.Queue(self.directory)
                busy_task = instance.tasks["Busy"]
                busy_task["state"] = "running"
                busy_task["env"]["CODEX_HOME"] = str((self.root / "profile-a").resolve())
                busy_task["attempt"] = {"account": "P1", "cleanup": "pending",
                                        "runner_pid": 999, "runner_birth": 1}
                busy_task["run_dir"] = str(self.directory / "runs" / ("a" * 32) / "run")
                queue.alethe.atomic_write_json(Path(busy_task["run_dir"]).parent / "runner.json", {
                    "attempt_id": "a" * 32, "pid": 999, "birth": 1,
                })
                instance.save()
            with patch.object(queue, "windows_process_birth", return_value=1):
                self.tick()
            self.assertIn("account busy", self.tasks()["A"]["reason"])
            self.assertIn("reserve waiting: main accounts have quota", self.tasks()["A"]["reason"])

    def test_reserve_demand_of_prior_tasks_releases_third_task(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        # P1 weekly left = 25 -> usable = 25 - 5 = 20 for medium (10 + 5 = 15 < 25).
        self.quota_sample("profile-a", short=(10, 120), weekly=(75, 1000))
        self.add("G_like", cost="large", authorized=False)
        self.add("Blocked", cost="large")
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).block("Blocked", True)
        self.add("A", cost="medium", reserve=True)
        self.add("B", cost="medium", reserve=True)
        self.add("C", cost="medium", reserve=True)
        now = dt.datetime.now(dt.timezone.utc)
        with patch.object(queue, "official_windows",
                          return_value=self.official_sample(now, short=(10, 120), weekly=(10, 1000))) as probe:
            self.tick()
        self.assertEqual(probe.call_count, 1)
        self.assertEqual(self.tasks()["A"]["attempt"]["account"], "P1")
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        self.assertIn("reserve waiting: main accounts have quota", self.tasks()["B"]["reason"])
        self.assertEqual(self.tasks()["C"]["attempt"]["account"], "RESERVA")
        dispatch_c = [e for e in self.dispatches() if e["id"] == "C"][0]
        self.assertEqual(dispatch_c["selection"]["reserve"], {"usable_percent": 20, "demand_percent": 30})

    def test_reserve_counts_interrupted_task_only_with_attempts_left(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve)
        self.accounts(P1="profile-a")
        # Seven usable weekly points cover B alone, but not A and B together.
        self.quota_sample("profile-a", short=(100, 120), weekly=(88, 1000))
        self.add("A", max_attempts=1)
        self.add("B", reserve=True)
        with queue.queue_lock(self.directory):
            instance = queue.Queue(self.directory)
            instance.tasks["A"].update(state="interrupted", attempts=1, retry_from="previous")
            instance.save()
        now = dt.datetime.now(dt.timezone.utc)
        with patch.object(queue, "official_windows", return_value=self.official_sample(now)) as probe:
            self.tick()
            self.assertEqual(self.tasks()["B"]["state"], "queued")
            self.assertIn("reserve waiting: main accounts have quota", self.tasks()["B"]["reason"])
            probe.assert_not_called()
            with queue.queue_lock(self.directory):
                instance = queue.Queue(self.directory)
                instance.tasks["A"]["max_attempts"] = 2
                instance.save()
            self.tick()
            probe.assert_called_once_with(reserve.resolve())
        self.assertEqual(self.tasks()["B"]["attempt"]["account"], "RESERVA")
        self.assertEqual(self.dispatches()[0]["selection"]["reserve"], {"usable_percent": 7, "demand_percent": 10})

    def reserve_recovery_setup(self):
        self.write_reserve_plan()
        reserve = self.root / "reserve-home"
        reserve.mkdir()
        self.write_reserve_file(reserve)
        self.accounts(P1="profile-a")
        self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
        self.add("A", reserve=True)
        self.add("B", reserve=True)
        return reserve

    def test_recovery_reserve_suspension_prevents_receipt_probe_and_retry(self):
        self.reserve_recovery_setup()
        sample = self.official_sample(dt.datetime.now(dt.timezone.utc))
        with patch.object(queue, "official_windows", return_value=sample) as probe:
            self.tick()
            self.assertEqual(probe.call_count, 1)
            self.runner.births.clear()
            self.runner.drained(0)
            (self.directory / "reserve.json").unlink()
            self.tick()
            self.tick()
            self.assertEqual(probe.call_count, 1)
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        self.assertEqual(self.receipts("A")[0]["quota_after"], {"5h": None, "week": None})

    def test_recovery_reserve_slot_survives_profile_change_during_unconfirmed_exit(self):
        self.reserve_recovery_setup()
        sample = self.official_sample(dt.datetime.now(dt.timezone.utc))
        with patch.object(queue, "official_windows", return_value=sample) as probe:
            self.tick()
            self.runner.births.clear()
            replacement = self.root / "other-reserve"
            replacement.mkdir()
            self.write_reserve_file(replacement)
            self.tick()
            self.assertEqual(len(self.runner.calls), 1)
            self.assertEqual(probe.call_count, 1)
            self.assertIn("reserve busy", self.tasks()["B"]["reason"])

    @unittest.skipUnless(os.name == "nt", "Windows restart proof")
    def test_recovery_reserve_restart_reads_fresh_quota_before_each_retry(self):
        reserve = self.reserve_recovery_setup()
        now = [dt.datetime.now(dt.timezone.utc)]
        good = self.official_sample(now[0])
        floor = self.official_sample(now[0], weekly=(75, 1000))
        with (patch.object(queue.dt, "datetime", self.frozen_clock(now)),
              patch.object(queue, "official_windows", side_effect=[good, good, floor, good]) as probe):
            self.tick()
            self.runner.births.clear()
            with simulated_restart():
                self.tick()
                self.assertEqual(len(self.runner.calls), 1)
                self.assertEqual(probe.call_count, 3)  # dispatch, receipt, fresh decision
                self.assertIn("reserve quota week", self.tasks()["A"]["reason"])
                now[0] += dt.timedelta(minutes=61)
                self.tick()
                self.assertEqual(probe.call_count, 4)
                self.assertEqual(len(self.runner.calls), 2)
                self.assertEqual(self.runner.calls[1][2], reserve)
                self.assertEqual(self.tasks()["A"]["attempts"], 2)
                self.assertIn("reserve busy", self.tasks()["B"]["reason"])

    def test_recovery_reserve_config_removed_during_quota_read_cancels_dispatch(self):
        self.reserve_recovery_setup()

        def suspend(profile):
            (self.directory / "reserve.json").unlink()
            return self.official_sample(dt.datetime.now(dt.timezone.utc))

        with patch.object(queue, "official_windows", side_effect=suspend):
            self.tick()
        self.assertFalse(self.runner.calls)
        self.assertEqual(self.tasks()["A"]["attempts"], 0)

    @unittest.skipUnless(os.name == "nt", "Windows supervisor")
    def test_recovery_reserve_suspended_while_supervisor_waits_for_lock(self):
        reserve = self.reserve_recovery_setup()
        with (queue.queue_lock(self.directory),
              patch.object(queue, "official_windows", return_value=self.official_sample(dt.datetime.now(dt.timezone.utc)))):
            queue.Queue(self.directory).tick(launch=lambda plan, run_dir, profile: run_dir.mkdir())
        plan = Path(self.tasks()["A"]["run_dir"]).parent / "plan.json"
        with (patch.object(sys, "prefix", sys.base_prefix),
              patch.dict(os.environ, {queue.alethe.WORKER_ENV_FLAG: "", "CODEX_HOME": str(reserve)}),
              patch.object(queue, "run_gate", return_value=(0, False)) as launch):
            queue.run_plan_process("_supervise", plan, self.root / "policy.json", object())
            launch.assert_called_once()
            (self.directory / "reserve.json").unlink()
            with self.assertRaisesRegex(ValueError, "reserve"):
                queue.run_plan_process("_supervise", plan, self.root / "policy.json", object())
            launch.assert_called_once()

    def test_reserve_floor_respected_on_both_sides(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        current = [dt.datetime(2026, 6, 1, 12, 0, tzinfo=dt.timezone.utc)]
        self.add("A", cost="small", reserve=True)
        with patch.object(queue.dt, "datetime", self.frozen_clock(current)):
            self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
            with patch.object(queue, "official_windows",
                              return_value=self.official_sample(current[0], short=(75, 120), weekly=(10, 1000))):
                self.tick()
            self.assertEqual(self.tasks()["A"]["state"], "queued")
            self.assertIn("reserve quota 5h until", self.tasks()["A"]["reason"])
            self.assertFalse(self.runner.calls)
            current[0] += dt.timedelta(minutes=60)
            self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
            with patch.object(queue, "official_windows",
                              return_value=self.official_sample(current[0], short=(74, 120), weekly=(10, 1000))):
                self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "running")
        self.assertEqual(self.tasks()["A"]["attempt"]["account"], "RESERVA")

    def test_reserve_unknown_missing_or_error_quota_refuses(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
        self.add("A", reserve=True)
        now = dt.datetime.now(dt.timezone.utc)
        cases = [
            OSError("app-server failed"),
            {},
            {"5h": (10, now + dt.timedelta(hours=2))},
            {"5h": (10, now + dt.timedelta(hours=2)), "week": (None, now + dt.timedelta(days=1))},
            {"5h": (10, now + dt.timedelta(hours=2)), "week": (10, None)},
            {"5h": (10, now + dt.timedelta(hours=2)), "week": (10, now - dt.timedelta(seconds=1))},
        ]
        for case in cases:
            with self.subTest(case=case):
                with queue.queue_lock(self.directory):
                    instance = queue.Queue(self.directory)
                    instance.data.pop("reserve_quota", None)
                    instance.data.pop("reserve_quota_retry", None)
                    instance.save()
                kwargs = {"side_effect": case} if isinstance(case, Exception) else {"return_value": case}
                with patch.object(queue, "official_windows", **kwargs):
                    self.tick()
                task = self.tasks()["A"]
                self.assertEqual(task["state"], "queued")
                self.assertIn("reserve quota unavailable", task["reason"])
        self.assertFalse(self.runner.calls)

    def test_reserve_refusal_cooldown_and_accepted_not_reused(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        current = [dt.datetime(2026, 6, 1, 12, 0, tzinfo=dt.timezone.utc)]
        self.add("A", reserve=True)
        self.add("B", reserve=True)
        with patch.object(queue.dt, "datetime", self.frozen_clock(current)):
            # 1. Error refusal waits 15 minutes.
            self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
            with patch.object(queue, "official_windows", side_effect=OSError("down")) as probe:
                self.tick()
                self.assertEqual(probe.call_count, 1)
                self.assertEqual(set(queue.read_record(self.directory / "queue.json")["reserve_quota"]),
                                 {"at", "windows"})
                current[0] += dt.timedelta(minutes=14)
                self.tick()
                self.assertEqual(probe.call_count, 1)
                current[0] += dt.timedelta(minutes=1)
                self.tick()
                self.assertEqual(probe.call_count, 2)
            # 2. Quota refusal with short reset (5 min) still waits 15 min.
            current[0] += dt.timedelta(minutes=15)
            with patch.object(queue, "official_windows",
                              return_value=self.official_sample(current[0], short=(90, 5), weekly=(10, 1000))) as probe:
                self.tick()
                current[0] += dt.timedelta(minutes=14)
                self.tick()
                self.assertEqual(probe.call_count, 1)
                current[0] += dt.timedelta(minutes=1)
                self.tick()
                self.assertEqual(probe.call_count, 2)
            # 3. Quota refusal with reset at 30 min waits 30 min.
            current[0] += dt.timedelta(minutes=15)
            with patch.object(queue, "official_windows",
                              return_value=self.official_sample(current[0], short=(90, 30), weekly=(10, 1000))) as probe:
                self.tick()
                current[0] += dt.timedelta(minutes=29)
                self.tick()
                self.assertEqual(probe.call_count, 1)
                current[0] += dt.timedelta(minutes=1)
                self.tick()
                self.assertEqual(probe.call_count, 2)
            # 4. Quota refusal with long reset (5 days) is capped at 60 min.
            current[0] += dt.timedelta(minutes=30)
            with patch.object(queue, "official_windows",
                              return_value=self.official_sample(current[0], short=(90, 7200), weekly=(10, 7200))) as probe:
                self.tick()
                current[0] += dt.timedelta(minutes=59)
                self.tick()
                self.assertEqual(probe.call_count, 1)
                current[0] += dt.timedelta(minutes=1)
                self.tick()
                self.assertEqual(probe.call_count, 2)
            # 5. Accepted reading is not reused for the next mission.
            current[0] += dt.timedelta(minutes=61)
            with patch.object(queue, "official_windows",
                              return_value=self.official_sample(current[0], short=(10, 120), weekly=(10, 1000))) as probe:
                self.tick()
                self.assertEqual(probe.call_count, 1)
                self.runner.finish(0, "succeeded")
                current[0] += dt.timedelta(minutes=1)
                self.tick()  # reconciles A (calls quota_after -> official_windows) and dispatches B (calls official_windows again)
                self.assertEqual(probe.call_count, 3)

    def test_reserve_dispatch_inserts_isolation_args_only_on_copy_and_retry_on_main_is_clean(self):
        self.write_reserve_plan()
        original_plan = self.plan.read_text(encoding="utf-8")
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
        self.add("A", reserve=True)
        now = dt.datetime.now(dt.timezone.utc)
        with patch.object(queue, "official_windows",
                          return_value=self.official_sample(now, short=(10, 120), weekly=(10, 1000))):
            self.tick()
        attempt_plan, _, profile, pid = self.runner.calls[0]
        self.assertEqual(profile, reserve.resolve())
        self.assertEqual(self.tasks()["A"]["attempt"]["account"], "RESERVA")
        self.assertEqual(self.plan.read_text(encoding="utf-8"), original_plan)
        copied_args = queue.read_record(attempt_plan)["workers"][0]["args"]
        self.assertEqual(copied_args, ["exec", *queue.RESERVE_EXTRA_ARGS, "-"])
        # Interrupt and retry on P1: no reserve isolation args.
        self.runner.births.pop(pid)
        self.runner.drained(0)
        self.quota_sample("profile-a", short=(10, 120), weekly=(10, 1000))
        with patch.object(queue, "official_windows",
                          return_value=self.official_sample(now, short=(10, 120), weekly=(10, 1000))):
            self.tick()
            self.tick()
        self.assertEqual(len(self.runner.calls), 2)
        retry_plan, _, retry_profile, _ = self.runner.calls[1]
        self.assertEqual(retry_profile, (self.root / "profile-a").resolve())
        self.assertEqual(self.tasks()["A"]["attempt"]["account"], "P1")
        self.assertEqual(queue.read_record(retry_plan)["workers"][0]["args"], ["exec", "-"])

    def test_reserve_forbidden_plan_fails_without_launching(self):
        reserve = self.root / ".codex"
        reserve.mkdir()
        self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
        now = dt.datetime.now(dt.timezone.utc)
        base = {"id": "w1", "provider": "custom", "command": "codex",
                "cwd": ".", "taskFile": "brief.md", "mode": "write", "isolate": True}
        cases = [
            [{**base, "args": ["exec", "danger-full-access", "-"]}],
            [{**base, "args": ["exec", "-c", "sandbox_mode=danger-full-access", "-"]}],
            [{**base, "args": ["exec", "--dangerously-bypass-approvals-and-sandbox", "-"]}],
            [{**base, "args": ["exec", "--dangerously-bypass-hook-trust", "-"]}],
            [{**base, "args": ["exec", "--enable", "apps", "-"]}],
            [{**base, "args": ["exec", "--enable=apps", "-"]}],
            [{**base, "args": ["exec", "--profile", "personal", "-"]}],
            [{**base, "args": ["exec", "--profile=personal", "-"]}],
            [{**base, "args": ["exec", "-p", "personal", "-"]}],
            [{**base, "args": ["exec", "-ppersonal", "-"]}],
            [{**base, "args": ["resume", "-"]}],
            [{**base, "provider": "codex", "args": ["exec", "-"]}],
            [{**base, "args": ["exec", "-"]}, {**base, "id": "w2", "args": ["exec", "-p", "x", "-"]}],
        ]
        for index, workers in enumerate(cases):
            with self.subTest(case=index):
                plan_path = self.root / f"bad-{index}.json"
                self.write_reserve_plan(workers, plan_path)
                with queue.queue_lock(self.directory):
                    queue.Queue(self.directory).add(f"T{index}", plan_path,
                                                    str(self.root / "profile-a"),
                                                    self.checkpoint, authorized=True,
                                                    heavy=True, reserve=True)
                with patch.object(queue, "official_windows",
                                  return_value=self.official_sample(now, short=(10, 120), weekly=(10, 1000))):
                    self.tick()
                task = self.tasks()[f"T{index}"]
                self.assertEqual((task["state"], task["reason"], task["attempts"]),
                                 ("failed", "plan not allowed on reserve", 0))
                self.assertFalse((self.directory / "heavy.lock").exists())
        self.assertFalse(self.runner.calls)

    def test_reserve_runs_one_at_a_time_and_delete_disables_immediately(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        reserve.mkdir()
        reserve_file = self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
        self.add("A", reserve=True)
        self.add("B", reserve=True)
        now = dt.datetime.now(dt.timezone.utc)
        with patch.object(queue, "official_windows",
                          return_value=self.official_sample(now, short=(10, 120), weekly=(10, 1000))) as probe:
            self.tick()
            self.assertEqual(probe.call_count, 1)
            self.assertEqual(self.tasks()["A"]["attempt"]["account"], "RESERVA")
            self.assertEqual(self.tasks()["B"]["state"], "queued")
            self.assertIn("reserve busy", self.tasks()["B"]["reason"])
            self.runner.finish(0, "succeeded")
            reserve_file.unlink()
            self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "succeeded")
        self.assertEqual(self.tasks()["B"]["state"], "queued")
        self.assertNotIn("reserve", self.tasks()["B"]["reason"])
        self.assertEqual(len(self.runner.calls), 1)

    def test_reserve_quota_after_and_receipt_never_read_sessions(self):
        self.write_reserve_plan()
        reserve = self.root / ".codex"
        sessions = reserve / "sessions"
        sessions.mkdir(parents=True)
        (sessions / "rollout-personal.jsonl").write_text(
            json.dumps({"type": "turn_context", "payload": {"model": "personal-model", "effort": "high"}}) + "\n",
            encoding="utf-8",
        )
        self.write_reserve_file(reserve, 20)
        self.accounts(P1="profile-a")
        self.quota_sample("profile-a", short=(10, 120), weekly=(95, 1000))
        self.add("A", reserve=True)
        now = dt.datetime.now(dt.timezone.utc)
        real_latest = queue.latest_windows

        def guarded_latest(profile, *args, **kwargs):
            self.assertNotEqual(Path(profile).resolve(), reserve.resolve())
            return real_latest(profile, *args, **kwargs)

        with (patch.object(queue, "latest_windows", side_effect=guarded_latest),
              patch.object(queue, "session_context", side_effect=AssertionError("must not read sessions"))):
            with patch.object(queue, "official_windows",
                              return_value=self.official_sample(now, short=(10, 120), weekly=(15, 1000))):
                self.tick()
            self.finish_worker(sessionId="personal")
            with patch.object(queue, "official_windows",
                              return_value=self.official_sample(now, short=(25, 120), weekly=(20, 1000))):
                self.tick()
        receipt, = self.receipts("A")[0]["worker_receipts"]
        self.assertEqual(receipt["profile"], "RESERVA")
        self.assertEqual((receipt["model"], receipt["effort"]), ("not_reported", "not_reported"))
        self.assertEqual(receipt["quota_after"]["5h"]["remaining_percent"], 75)
        self.assertEqual(receipt["quota_after"]["week"]["remaining_percent"], 80)
        self.assertIn("RESERVA", queue.report(self.tasks()))
        # Failure in official_windows produces the existing collection_failed quota record.
        errors = []
        with patch.object(queue, "official_windows", side_effect=OSError("secret-path")):
            after = queue.quota_after(str(reserve), now.isoformat(), errors, reserve=True)
        self.assertEqual(errors, ["quota unavailable"])
        self.assertEqual(queue.receipt_quota(after, errors[0]), {
            "5h": {"status": "collection_failed", "reason": "quota unavailable"},
            "week": {"status": "collection_failed", "reason": "quota unavailable"},
        })

    def test_official_windows_fake_process(self):
        reserve = self.root / ".codex"
        reserve.mkdir()
        fake = self.root / "fake_codex.py"
        fake.write_text("""
import json, os, sys, time
from pathlib import Path

mode = os.environ["FAKE_MODE"]
Path(os.environ["FAKE_PID"]).write_text(str(os.getpid()), encoding="ascii")
assert sys.argv[1:] == ["app-server"], sys.argv
assert os.environ.get("CODEX_HOME") == os.environ["EXPECTED_HOME"]
assert "GEMINI_API_KEY" not in os.environ
assert "OPENAI_API_KEY" not in os.environ

if mode == "silent":
    time.sleep(30)
    raise SystemExit(0)

init = json.loads(sys.stdin.readline())
assert init == {"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "alethe-queue", "version": "1"}}}
if mode == "init_error":
    print(json.dumps({"id": 1, "error": {"code": -1, "message": "secret-token"}}), flush=True)
    time.sleep(30)
    raise SystemExit(0)
print(json.dumps({"id": 1, "result": {}}), flush=True)

initialized = json.loads(sys.stdin.readline())
assert initialized == {"method": "initialized"}
read = json.loads(sys.stdin.readline())
assert read == {"id": 2, "method": "account/rateLimits/read"}
if mode == "error":
    print(json.dumps({"id": 2, "error": {"code": -32000, "message": "secret-token"}}), flush=True)
    time.sleep(30)
    raise SystemExit(0)
print(json.dumps({"method": "notification/ignored", "params": {}}), flush=True)
print(json.dumps({
    "id": 2,
    "result": {
        "rateLimits": {
            "primary": {"usedPercent": 30, "windowDurationMins": 300, "resetsAt": int(os.environ["RESET_5H"])},
            "secondary": {"usedPercent": 45.5, "windowDurationMins": 10080, "resetsAt": int(os.environ["RESET_WEEK"])},
        }
    }
}), flush=True)
time.sleep(30)
""", encoding="utf-8")
        reset_5h = int((dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=3)).timestamp())
        reset_week = int((dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=5)).timestamp())
        pid_file = self.root / "fake.pid"
        base_env = {
            "GEMINI_API_KEY": "should-be-removed",
            "OPENAI_API_KEY": "should-be-removed",
            "FAKE_PID": str(pid_file),
            "EXPECTED_HOME": str(reserve),
            "RESET_5H": str(reset_5h),
            "RESET_WEEK": str(reset_week),
        }
        with (patch.object(queue.alethe, "resolve_executable", return_value="fake-codex") as resolve,
              patch.object(queue.alethe, "launch_command", return_value=[sys.executable, "-I", "-B", str(fake)])):
            with patch.dict(os.environ, {**base_env, "FAKE_MODE": "ok"}):
                windows = queue.official_windows(reserve, timeout=10)
            resolve.assert_called_with("codex")
            self.assertEqual(windows, {
                "5h": (30, dt.datetime.fromtimestamp(reset_5h, dt.timezone.utc)),
                "week": (45.5, dt.datetime.fromtimestamp(reset_week, dt.timezone.utc)),
            })
            self.assertFalse(queue.alethe.pid_alive(int(pid_file.read_text(encoding="ascii"))))
            for mode in ("init_error", "error"):
                with self.subTest(mode=mode), patch.dict(os.environ, {**base_env, "FAKE_MODE": mode}):
                    with self.assertRaises(ValueError) as error:
                        queue.official_windows(reserve, timeout=10)
                    self.assertNotIn("secret-token", str(error.exception))
                    self.assertFalse(queue.alethe.pid_alive(int(pid_file.read_text(encoding="ascii"))))
            with patch.dict(os.environ, {**base_env, "FAKE_MODE": "silent"}):
                with self.assertRaises(TimeoutError):
                    queue.official_windows(reserve, timeout=2)
                self.assertFalse(queue.alethe.pid_alive(int(pid_file.read_text(encoding="ascii"))))


if __name__ == "__main__":
    unittest.main()
