import datetime as dt
from contextlib import ExitStack
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch
import uuid
import xml.etree.ElementTree as ET


SCRIPT = Path(__file__).with_name("queue.py")
spec = importlib.util.spec_from_file_location("alethe_queue", SCRIPT)
queue = importlib.util.module_from_spec(spec)
spec.loader.exec_module(queue)


class FakeRunner:
    def __init__(self):
        self.births = {}
        self.calls = []

    def launch(self, plan, run_dir, profile):
        pid = 100 + len(self.calls)
        self.births[pid] = queue.filetime(dt.datetime.now(dt.timezone.utc))
        self.calls.append((plan, run_dir, profile, pid))
        queue.alethe.atomic_write_json(run_dir / "state.json", {
            "runnerPid": pid, "startedAt": queue.alethe.now_iso(),
            "status": "running", "workers": {"worker": {"status": "running"}},
        })

    def finish(self, call, status, failure_kind=None):
        _, run_dir, _, pid = self.calls[call]
        self.births.pop(pid)
        queue.alethe.atomic_write_json(run_dir / "workers/worker/outcome.json", {
            "status": status, "failureKind": failure_kind,
        })
        state = queue.read_record(run_dir / "state.json")
        state["status"] = "done" if status == "succeeded" else "failed"
        queue.alethe.atomic_write_json(run_dir / "state.json", state)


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

    def add(self, name, profile="profile-a", *, authorized=True, **kwargs):
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).add(name, self.plan, str(self.root / profile),
                                            self.checkpoint, authorized=authorized, **kwargs)

    def tick(self):
        with queue.queue_lock(self.directory):
            queue.Queue(self.directory).tick(self.runner.launch, self.runner.births.get)

    def tasks(self):
        return queue.Queue(self.directory).tasks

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

    def test_pid_reuse_retries_once_with_checkpoint_and_previous_run(self):
        self.add("A")
        self.add("B", depends_on=["A"])
        self.tick()
        _, previous_run, _, pid = self.runner.calls[0]
        self.runner.births[pid] += 10_000_000  # identical PID, different process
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
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 2)
        self.assertEqual(self.tasks()["A"]["state"], "interrupted")
        self.assertEqual(self.tasks()["B"]["state"], "blocked")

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
        self.runner.finish(1, "timed_out")
        self.tick()
        self.assertEqual([self.tasks()[name]["state"] for name in "ABC"],
                         ["timeout", "running", "running"])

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

    def test_runner_quota_skip_keeps_attempt_available(self):
        self.add("A")
        self.tick()
        self.runner.finish(0, "skipped", "quota_low")
        with patch.object(queue, "quota_reason", return_value="quota 5h"):
            self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "queued")
        self.assertEqual(self.tasks()["A"]["attempts"], 0)

    def test_dispatch_environment_removes_key_and_preserves_worker_guard(self):
        profile = self.root / "profile-a"
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake", queue.alethe.WORKER_ENV_FLAG: "1"}):
            with queue.runner_environment(profile, self.root, self.plan):
                self.assertEqual(os.environ["CODEX_HOME"], str(profile))
                self.assertNotIn("GEMINI_API_KEY", os.environ)
                self.assertEqual(os.environ[queue.alethe.WORKER_ENV_FLAG], "1")
            self.assertEqual(os.environ["GEMINI_API_KEY"], "fake")

    @unittest.skipUnless(os.name == "nt", "Windows process identity")
    def test_native_process_identity_and_pythonw_handshake(self):
        pythonw = Path(sys.executable).with_name("pythonw.exe")
        if not pythonw.is_file():
            self.skipTest("pythonw is unavailable")
        attempt = {"reserved_at": queue.alethe.now_iso()}
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
        with subprocess.Popen(
            [str(pythonw), "-c", "import sys; sys.stdout.write(sys.stdin.read(1))"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=flags,
        ) as child:
            try:
                state = {"runnerPid": child.pid, "startedAt": queue.alethe.now_iso()}
                self.assertIsNotNone(queue.runner_birth(state, attempt, queue.windows_process_birth))
                output, _ = child.communicate(b"1", timeout=5)
                self.assertEqual(output, b"1")
                self.assertEqual(child.returncode, 0)
                self.assertIsNone(queue.windows_process_birth(child.pid))
            finally:
                if child.poll() is None:
                    child.kill()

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


if __name__ == "__main__":
    unittest.main()
