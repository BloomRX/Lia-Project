"""Windows integration tests. Never invoke a provider."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

spec = importlib.util.spec_from_file_location("fixtures", Path(__file__).with_name("test_queue.py"))
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)
q = fixtures.queue
c = q.conductor()


class Missions(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.directory = self.root / "queue"
        self.directory.mkdir()
        self.runner = fixtures.FakeRunner()
        self.cli = [sys.executable, "-I", "-B", str(q.SCRIPT), "--dir", str(self.directory)]
        self.roles = ("requester", "approver")
        auth = self.root / "trusted"
        for role in self.roles:
            subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", self.root / role], check=True)
            with auth.open("a", encoding="ascii") as file:
                file.write(role + " " + (self.root / (role + ".pub")).read_text())
        self.route = dict(provider="codex", model="test", effort="low", mode="read-only", mcp=False,
                          heavy=False, cost="small", attempts=2, estimate=60, accounts=["P1", "P2"])
        self.source = self.root / "result.md"
        self.source.write_bytes(b"verified evidence")
        ref = dict(path=str(self.source), sha256=c.digest(self.source.read_bytes()))
        self.project = dict(requester=["requester"], approver=["approver"], tokens=100, cwd=str(self.root),
                            bytes=512, sources={"report": ref, "alias": ref}, routes={"T1": self.route})
        self.config = dict(executor=c.executor(), signers=str(auth), queue=str(self.directory),
                           heavy_lock=str(self.root / "heavy.lock"), tokens=100,
                           projects={"lia": self.project, "game": self.project})
        self.policy = self.directory / "conductor.json"
        q.alethe.atomic_write_json(self.directory / "accounts.json",
                                   {label: str(self.root / label) for label in ("P1", "P2")})
        self.config["accounts_sha256"] = c.digest((self.directory / "accounts.json").read_bytes())
        self.write_config()

    def write_config(self):
        q.alethe.atomic_write_json(self.policy, self.config)

    def request(self, name="A", **options):
        body = dict(id=name, action="submit", project="lia", policy=c.digest(self.policy.read_bytes()),
                    tier="T1", priority=1, requester="requester", approver="approver", depends_on=[],
                    brief="Check output", context=["report", "alias"])
        path = self.root / (name + ".json")
        path.write_bytes(json.dumps({**body, **options}).encode())
        for role in self.roles:
            subprocess.run(["ssh-keygen", "-Y", "sign", "-q", "-n", "lia-" + role,
                            "-f", self.root / role, path], check=True)
            Path(str(path) + ".sig").replace(str(path) + "." + role)
        return path

    def submit(self, *args, **kwargs):
        c.submit(q.Queue(self.directory), self.request(*args, **kwargs), q)

    def tick(self):
        with q.queue_lock(self.directory):
            q.Queue(self.directory).tick(self.runner.launch, self.runner.births.get)

    def tasks(self):
        return q.Queue(self.directory, read_only=True).tasks

    def test_global_budget_priority_cache_history(self):
        self.submit()
        self.submit("B", priority=9, project="game")
        self.tick()
        tasks = self.tasks()
        self.assertEqual(tasks["B"]["state"], "running")
        self.assertEqual(tasks["A"]["reason"], "budget exhausted")
        self.assertEqual(c.balance(tasks)["reserved"], 60)
        plan, run_dir, *_ = self.runner.calls[0]
        worker = q.read_record(plan)["workers"][0]
        self.assertEqual(worker["task"].count("verified evidence"), 1)
        self.assertFalse(worker["mcp"])
        self.runner.finish(0, "succeeded")
        handoff = dict(resumo="pass", arquivos="", decisoes="", testes="check 0", limites="", proximo="")
        (run_dir / "workers/worker/result.md").write_text(json.dumps(handoff) + "\nSTATUS: DONE")
        outcome = run_dir / "workers/worker/outcome.json"
        q.alethe.atomic_write_json(outcome, dict(status="succeeded", metrics=dict(
            usage=dict(total_tokens=35, cached_input_tokens=10), totalCostUsd=0.04)))
        self.tick()
        tasks = self.tasks()
        row = tasks["B"]["history"][-1]["worker_receipts"][0]
        self.assertEqual(row["handoff"], handoff)
        self.assertEqual((row["tokens"], row["cache_read_tokens"], row["cost_usd"]), (35, 10, 0.04))
        self.assertEqual(c.balance(tasks), dict(reported=35, reserved=60, unknown_attempts=0, reviewed_debits=0))
        self.assertEqual(c.balance(tasks, "game")["reserved"], 0)
        cursor = c.notifications(tasks, 0)[-1]["sequence"]
        self.assertEqual(c.notifications(tasks, cursor), [])
        self.runner.finish(1, "succeeded")
        self.tick()
        self.assertEqual(c.balance(self.tasks())["unknown_attempts"], 1)
        self.assertEqual(c.notifications(self.tasks(), cursor)[-1]["event"], "succeeded")
        task = self.tasks()["A"]
        self.submit(action="review", target=task["conductor"]["digest"], attempt=q.Queue.attempt_token(task),
                    reason="no counter", debit=60)
        self.assertEqual(c.balance(self.tasks())["reported"], 35)
        self.assertEqual(c.balance(self.tasks())["reviewed_debits"], 60)

    def test_identity_replay_cancel_dependencies(self):
        path = self.request()
        raw = path.read_bytes()
        path.write_bytes(raw + b" ")
        with self.assertRaises(subprocess.CalledProcessError):
            c.submit(q.Queue(self.directory), path, q)
        path.write_bytes(raw)
        for _ in range(2):
            c.submit(q.Queue(self.directory), path, q)
        self.assertEqual(len(self.tasks()["A"]["history"]), 1)
        with self.assertRaisesRegex(ValueError, "conflict"):
            self.submit(priority=3)
        self.submit("child", depends_on=["A"])
        self.submit(action="cancel", target=c.digest(raw))
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "cancelled")
        self.assertEqual(self.tasks()["child"]["state"], "blocked")
        self.assertFalse(self.runner.calls)

    def test_changed_evidence_and_plan(self):
        self.submit()
        self.source.write_bytes(b"stale")
        with self.assertRaisesRegex(ValueError, "stale"):
            self.submit("B")
        Path(self.tasks()["A"]["plan"]).write_bytes(b"{}")
        self.tick()
        self.assertFalse(self.runner.calls)
        self.assertEqual(c.balance(self.tasks())["reserved"], 0)

    def test_contention_and_independent_clients(self):
        request = self.request()
        with q.queue_lock(self.directory):
            clients = [subprocess.Popen([*self.cli, "submit", request]) for _ in range(3)]
            time.sleep(12)
            self.assertTrue(all(child.poll() is None for child in clients))
        self.assertEqual([child.wait(30) for child in clients], [0, 0, 0])
        self.assertEqual(len(self.tasks()["A"]["history"]), 1)

    def test_executor_and_profile(self):
        self.config["executor"] = "S-1-0-0"
        self.write_config()
        self.submit()
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "blocked")
        self.assertFalse(self.runner.calls)

    def test_submitter_exits_before_synthetic_worker_finishes(self):
        folder = self.root / "tools/alethe-queue"
        folder.mkdir(parents=True)
        for name in ("queue.py", "conductor.py"):
            shutil.copyfile(q.SCRIPT.with_name(name), folder / name)
        shim = self.root / ".agents/skills/alethe/scripts/orchestrate.py"
        shim.parent.mkdir(parents=True)
        shim.write_text(f"""
import runpy
globals().update(runpy.run_path({str(q.RUNNER)!r}))
def synthetic(worker, run_id, run_dir, *args):
    import time
    time.sleep(2)
    (run_dir / 'proof').write_text(str(os.getpid()))
    result = dict(id=worker['id'], status='succeeded', failureKind=None, metrics=dict(usage=dict(total_tokens=12)))
    atomic_write_json(run_dir / 'workers' / worker['id'] / 'outcome.json', result)
    return result
run_batch.__globals__.update(run_worker=synthetic, codex_quota=lambda: None, quota_samples=lambda *_: [])
""", encoding="utf8")
        policy = self.root / "policy.json"
        q.alethe.atomic_write_json(policy, q.alethe.DEFAULT_POLICY)
        env = {**os.environ, q.alethe.WORKER_ENV_FLAG: "", "ALETHE_ORCHESTRATE_POLICY": str(policy)}
        cmd = [sys._base_executable, "-I", "-B", folder / "queue.py", "--dir", self.directory]
        subprocess.run([*cmd, "submit", self.request()], check=True, env=env)
        subprocess.run([*cmd, "tick"], check=True, env=env)
        task = self.tasks()["A"]
        self.assertEqual(task["state"], "running", task["reason"])
        run = Path(task["run_dir"])
        self.assertFalse((run / "proof").exists())
        for _ in range(150):
            if (run.parent / "guard.json").exists():
                break
            time.sleep(.1)
        self.assertTrue((run / "proof").exists(), (run / q.alethe.RUNNER_STDERR_FILE).read_text()[-400:])
        subprocess.run([*cmd, "tick"], check=True, env=env)
        self.assertEqual(self.tasks()["A"]["state"], "succeeded", (self.tasks()["A"]["reason"], (run / q.alethe.RUNNER_STDOUT_FILE).read_text()[-600:], q.read_record(run / "state.json").get("status")))
        self.assertEqual(self.tasks()["A"]["attempts"], 1)

    def test_running_cancel_waits_for_drain(self):
        self.submit()
        self.tick()
        task = self.tasks()["A"]
        self.submit(action="cancel", target=task["conductor"]["digest"])
        self.assertTrue((Path(task["run_dir"]) / q.alethe.STOP_FILE).exists())
        self.assertEqual(c.balance(self.tasks())["reserved"], 60)
        self.runner.finish(0, "stopped", "stopped")
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "cancelled")
        self.assertEqual(c.balance(self.tasks())["reserved"], 0)
        self.assertEqual(len(self.runner.calls), 1)

    def test_observations_keep_missing_fields_and_prefer_final(self):
        events = [dict(type="turn.completed", usage=dict(input_tokens=8, output_tokens=2)),
                  dict(type="turn.completed", usage=dict(input_tokens=3, cached_input_tokens=1))]
        observed = q.alethe.observed_usage(events)
        self.assertEqual(observed["input"], 11)
        self.assertIsNone(observed["output"])
        self.assertIsNone(observed["cache_read"])
        events.append(dict(type="result", usage=dict(input_tokens=15, output_tokens=7)))
        self.assertEqual(q.alethe.observed_usage(events)["input"], 15)

    def test_global_heavy_and_claude_profile(self):
        self.route.update(provider="claude", tools=["Read"], heavy=True)
        self.config["tokens"] = 200
        self.write_config()
        for label in ("P1", "P2"):
            (self.root / label / "claude").mkdir(parents=True)
        self.submit()
        self.submit("B", project="game")
        def launch(plan, run, profile):
            self.assertEqual(os.environ["CLAUDE_CONFIG_DIR"], str(profile / "claude"))
            self.assertEqual(os.environ["LIA_CONDUCTOR_TOOLS"], "Read")
            self.runner.launch(plan, run, profile)
        q.Queue(self.directory).tick(launch, self.runner.births.get)
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(self.tasks()["B"]["reason"], "heavy slot busy")
        self.assertTrue(Path(self.config["heavy_lock"]).exists())

    def test_snapshot_compatibility(self):
        self.submit()
        dest = self.root / "recovery"
        self.assertEqual(c.snapshot(self.directory, dest)["tasks"], 1)
        self.assertEqual(q.Queue(dest, read_only=True).tasks, self.tasks())
        with self.assertRaises(FileExistsError):
            c.snapshot(self.directory, dest)


    def test_verified_interruption_resumes_once(self):
        self.submit()
        self.assertIsNot(self.tasks()["A"]["authorized"], True)
        self.tick()
        self.runner.finish(0, "failed", "error")
        path = self.runner.calls[0][1] / "workers/worker/outcome.json"
        q.alethe.atomic_write_json(path, {**q.read_record(path), "exitCode": 3221225786,
                                        "metrics": {"usage": {"total_tokens": 12}}})
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 2)
        task = self.tasks()["A"]
        self.assertEqual(q.read_record(Path(task["checkpoint"]))["attempt"], path.parents[3].name)
        self.assertEqual(c.balance(self.tasks())["reported"], 12)
        self.assertEqual(c.balance(self.tasks())["reserved"], 60)

    def test_changed_profile_map_prevents_launch(self):
        self.submit()
        q.alethe.atomic_write_json(self.directory / "accounts.json", {"P1": str(self.root / "P1")})
        self.tick()
        self.assertEqual(self.tasks()["A"]["state"], "blocked")
        self.assertFalse(self.runner.calls)


    def test_inputs_changed_since_admission(self):
        manifest = self.root / "inputs"
        manifest.write_bytes(b"checkout-a")
        self.project["sources"]["report"]["inputs"] = [
            dict(path=str(manifest), sha256=c.digest(manifest.read_bytes()))]
        self.write_config()
        self.submit()
        manifest.write_bytes(b"checkout-b")
        self.tick()
        self.assertEqual(self.tasks()["A"]["reason"], "stale inputs")
        self.assertFalse(self.runner.calls)
