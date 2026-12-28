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
        self.assertIn("decisoes", worker["task"])
        self.assertIn("SUMMARY: ", worker["task"])
        self.runner.finish(0, "succeeded")
        handoff = dict(resumo="pass", arquivos="", decisoes="", testes="check 0", limites="", proximo="")
        (run_dir / "workers/worker/result.md").write_text(json.dumps(handoff) + "\nSTATUS: DONE\nSUMMARY: pass")
        outcome = run_dir / "workers/worker/outcome.json"
        q.alethe.atomic_write_json(outcome, dict(status="succeeded", metrics=dict(
            usage=dict(input_tokens=40, output_tokens=5, total_tokens=45, cached_input_tokens=10), totalCostUsd=0.04)))
        self.tick()
        tasks = self.tasks()
        row = tasks["B"]["history"][-1]["worker_receipts"][0]
        self.assertEqual(row["handoff"], dict(fields=handoff, status="DONE", summary="pass"))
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
    result = dict(id=worker['id'], status='succeeded', failureKind=None, metrics=dict(usage=dict(input_tokens=10, output_tokens=2, cached_input_tokens=0)))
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
        separate = self.root / "separate-claude"
        separate.mkdir()
        task = self.tasks()["A"]
        overrides = c.provider_environment(task, self.root / "unused", {"claude_config_dir": str(separate)})
        self.assertEqual(overrides["CLAUDE_CONFIG_DIR"], str(separate))

    def test_snapshot_compatibility(self):
        self.submit()
        dest = self.root / "recovery"
        self.assertEqual(c.snapshot(self.directory, dest)["tasks"], 1)
        self.assertEqual(q.Queue(dest, read_only=True).tasks, self.tasks())
        pin = c.digest(self.policy.read_bytes())
        entry = "policy-history/" + pin + ".json"
        self.assertEqual(q.read_record(dest / "manifest.json")[entry], pin)
        self.assertEqual((dest / entry).read_bytes(), self.policy.read_bytes())
        self.config["tokens"] += 10
        self.write_config()
        (self.directory / entry).write_bytes(b"corrupt")
        with self.assertRaisesRegex(ValueError, "checksum"):
            c.snapshot(self.directory, self.root / "corrupt")
        shutil.copyfile(dest / entry, self.directory / entry)
        self.assertEqual(c.verify(self.directory, self.tasks()["A"]["conductor"]["envelope"])[1]["tokens"], 110)
        with self.assertRaises(FileExistsError):
            c.snapshot(self.directory, dest)


    def test_verified_interruption_resumes_once(self):
        self.submit()
        self.assertIsNot(self.tasks()["A"]["authorized"], True)
        self.tick()
        self.runner.finish(0, "failed", "error")
        path = self.runner.calls[0][1] / "workers/worker/outcome.json"
        q.alethe.atomic_write_json(path, {**q.read_record(path), "exitCode": 3221225786,
                                        "metrics": {"usage": {"input_tokens": 10, "output_tokens": 2, "cached_input_tokens": 0}}})
        self.tick()
        self.tick()
        self.assertEqual(len(self.runner.calls), 2)
        task = self.tasks()["A"]
        checkpoint = q.read_record(Path(task["checkpoint"]))
        brief = q.read_record(Path(task["plan"]))["workers"][0]["task"]
        self.assertEqual(checkpoint, dict(version=1, task_id="A", worker_id="worker", handoff=None,
                         attempt=path.parents[3].name, previous=str(path.with_name("result.md")),
                         request_sha256=task["conductor"]["digest"], brief_sha256=c.digest(brief.encode())))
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

    def test_renew_caps_preserves_authority_but_blocks_revocations(self):
        self.config["tokens"] = 10
        self.write_config()
        self.submit()
        self.tick()
        self.assertEqual(self.tasks()["A"]["reason"], "budget exhausted")
        self.config["tokens"] = 200
        self.project["tokens"] = 150
        self.write_config()
        self.route["mode"] = "write"
        self.write_config()
        self.tick()
        self.assertFalse(self.runner.calls)
        self.assertEqual(self.tasks()["A"]["reason"], "policy changed")
        self.route["mode"] = "read-only"
        self.write_config()
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(c.balance(self.tasks())["reserved"], 60)
        self.config["tokens"] = False
        self.write_config()
        with self.assertRaises(ValueError):
            c.verify(self.directory, self.tasks()["A"]["conductor"]["envelope"])

    def test_prepare_submit_track_and_wrapper(self):
        out = self.root / "new request.json"
        cmd = [*self.cli, "prepare", "demo", out, "--brief", self.source,
               "--project", "lia", "--tier", "T1", "--requester", "requester", "--approver", "approver"]
        result = json.loads(subprocess.check_output(cmd))
        self.assertEqual(result["state"], "awaiting_signatures")
        self.assertFalse((self.directory / "queue.json").exists())
        self.assertEqual(result["sha256"], c.digest(out.read_bytes()))
        self.assertNotEqual(subprocess.run([*self.cli, "submit", out], capture_output=True).returncode, 0)
        for role in self.roles:
            subprocess.run(["ssh-keygen", "-Y", "sign", "-q", "-n", "lia-" + role,
                            "-f", self.root / role, out], check=True)
            Path(str(out) + ".sig").replace(str(out) + "." + role)
        self.config["tokens"] += 10
        self.write_config()
        with q.queue_lock(self.directory):
            wrapper = q.Queue(self.directory)
            with self.assertRaisesRegex(ValueError, "signed submission"):
                wrapper.add("bypass", out, str(self.root / "P1"), out, authorized=True)
            q.submit_signed(wrapper, out)
        subprocess.run([*self.cli, "submit", out], check=True)
        track = [*self.cli, "track", "demo"]
        first = json.loads(subprocess.check_output(track))
        self.assertEqual(first["state"], "queued")
        self.assertEqual(len(first["events"]), 1)
        self.assertEqual(json.loads(subprocess.check_output([*track, "--after", str(first["cursor"])]))["events"], [])

    def test_event_replay_and_units(self):
        usage = dict(input_tokens=18, output_tokens=6, cached_input_tokens=8, total_tokens=24)
        turn = dict(type="turn.completed", event_id="1", usage=usage)
        stream = [turn, turn.copy(), dict(turn, event_id="2")]
        a = q.alethe
        observed = a.observed_usage(stream)
        self.assertEqual(observed["samples"], 2)
        self.assertEqual(a.observed_budget(observed), 32)
        self.assertEqual(a.reported_total_tokens(a.extract_metrics(stream)["usage"]), 32)
        final = dict(type="result", usage=dict(input_tokens=12, output_tokens=2,
                     cache_creation_input_tokens=2, cache_read_input_tokens=8, total_tokens=24))
        self.assertEqual(a.observed_budget(a.observed_usage(stream + [final])), 16)
        for bad in ([turn, dict(turn, usage=dict(usage, output_tokens=2))],
                    [dict(type="result", usage={"total_tokens": 42})]):
            self.assertIsNone(a.observed_budget(a.observed_usage(bad)))
        self.assertTrue(a.extract_metrics([turn, dict(turn, usage={})])["usageConflict"])
        event = dict(attempt_id="id", settlement=12)
        tasks = dict(a=dict(conductor=dict(project="lia"), history=[event, event.copy()]))
        self.assertEqual(c.balance(tasks)["reported"], 12)
        tasks["a"]["history"].append(dict(event, settlement=13))
        with self.assertRaisesRegex(ValueError, "conflicting"):
            c.balance(tasks)

    def test_context_only_codex_has_sandbox_without_shell_or_approval_override(self):
        from unittest.mock import patch
        import threading
        a = q.alethe
        worker = dict(provider="codex", mode="read-only", model=None, effort=None, resume=None, mcp=False)
        with (patch.dict(os.environ, {"LIA_CONDUCTOR_CONTEXT_ONLY": "1"}),
              patch.object(a, "resolve_executable", return_value="codex"),
              patch.object(a, "launch_command", return_value=["codex"]),
              patch.object(a, "command_output", return_value="shell_tool stable true")):
            args, *_ = a.build_invocation(worker, self.root, self.root, {}, threading.Lock(), 30)
            self.assertEqual(args[args.index("--sandbox") + 1], "read-only")
            self.assertIn("shell_tool", args)
            self.assertNotIn("--ask-for-approval", args)
            with self.assertRaises(a.PlanError):
                a.build_invocation(dict(worker, mcp=True), self.root, self.root, {}, threading.Lock(), 30)

    def test_claude_native_handoff_and_receipt(self):
        a = q.alethe
        fields = dict.fromkeys(a.CONDUCTOR_FIELDS, "value")
        result = dict(type="result", structured_output=dict(fields, status="DONE", summary="ok"))
        model = a.claude_primary_model([dict(type="system", subtype="init", model="claude-sonnet-5-6"), result])
        self.assertEqual(model, "claude-sonnet-5-6")
        handoff = a.conductor_claude_handoff("", [result], True)
        self.assertEqual(a.conductor_claude_handoff(handoff, [], False), handoff)
        invalid = dict(result, structured_output=dict(result["structured_output"], testes={"command": "Read"}))
        with self.assertRaises(a.PlanError):
            a.conductor_claude_handoff("", [invalid], True)
        task = dict(id="A", run_dir=str(self.root / "run"), conductor=dict(provider="claude"),
                    attempt=dict(worker_ids=["worker"]))
        rows = q.worker_receipts(task, dict(workers=dict(worker=dict(reportedModel=model))), "succeeded", {}, [])
        self.assertEqual(rows[0]["model"], model)

    def test_project_alias_sandbox_and_workspace_preserve_checkout(self):
        from types import SimpleNamespace
        from unittest.mock import patch

        repo = self.root / "repo"
        repo.mkdir()
        def git(*args):
            return subprocess.check_output(["git", "-C", repo, *args], text=True).strip()
        git("init", "-q")
        git("remote", "add", "origin", "https://example.test/team/game.git")
        original = repo / "game.txt"
        original.write_text("committed")
        git("add", "game.txt")
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "base")
        original.write_text("in progress")
        self.route.update(attempts=1, mode="write", project_sandbox=True)
        self.project.update(cwd=str(repo), aliases=["Lia Game"], origin="https://example.test/team/game.git",
                            base="HEAD")
        self.project["windows_missions"] = {
            "develop": dict(initial="develop", max_tasks=1, hours=1, tokens=100, prompt_required=True,
                            templates=dict(develop=dict(tier="T1", brief="Scoped", context=[])))}
        self.config["projects"].pop("game")
        self.config["windows_authorization"] = True
        self.write_config()
        prompt = self.root / "prompt"
        prompt.write_text("Change game.txt")
        args = SimpleNamespace(id="dev", project="Lia Game", workflow="develop",
                               chat_ref="thread/test", brief=prompt)
        with patch.object(q.alethe, "project_sandbox_probe", side_effect=ValueError("sandbox unavailable")):
            with self.assertRaisesRegex(ValueError, "sandbox unavailable"):
                c.authorize_local(q.Queue(self.directory), args, q)
        self.assertFalse((self.directory / "workspaces").exists())
        with patch.object(q.alethe, "project_sandbox_probe"):
            c.authorize_local(q.Queue(self.directory), args, q)
        task = self.tasks()["dev"]
        plan = q.read_record(Path(task["plan"]))
        isolated = Path(plan["workers"][0]["cwd"])
        self.assertEqual((isolated / "game.txt").read_text(), "committed")
        self.assertEqual(original.read_text(), "in progress")
        self.assertIn("Change game.txt", plan["workers"][0]["task"])
        self.assertEqual(task["conductor"]["project"], "lia")
        self.assertEqual(c.project_key(self.config, "LIA GAME"), "lia")

    def test_windows_chat_authorization_followup_and_revoke(self):
        from unittest.mock import patch
        self.route["attempts"] = 1
        self.config["windows_authorization"] = True
        self.config["tokens"] = self.project["tokens"] = 500
        template = dict(tier="T1", brief="Approved brief", context=["report"])
        self.project["windows_missions"] = {"review": dict(
            initial="read", tokens=150, max_tasks=2, hours=1,
            templates=dict(read=dict(template, next={"failed": "fix"}), fix=dict(template, after="read")))}
        self.write_config()
        command = [*self.cli, "authorize-local", "missionA", "--project", "lia",
                   "--workflow", "review", "--chat-ref", "thread/test"]
        self.assertEqual(json.loads(subprocess.check_output(command))["state"], "queued")
        self.assertEqual(json.loads(subprocess.check_output(command))["state"], "queued")
        env = {**os.environ, q.alethe.WORKER_ENV_FLAG: "1"}
        self.assertNotEqual(subprocess.run(command, env=env, capture_output=True).returncode, 0)
        with patch.object(c, "executor", return_value="S-1-0-0"):
            with self.assertRaisesRegex(ValueError, "unauthorized Windows operator"):
                c.windows_policy(q.Queue(self.directory))
        self.tick()
        self.runner.finish(0, "failed")
        run = self.runner.calls[0][1]
        path = run / "workers/worker/outcome.json"
        outcome = q.read_record(path)
        outcome["metrics"] = dict(usage=dict(input_tokens=3, output_tokens=2, cached_input_tokens=0))
        q.alethe.atomic_write_json(path, outcome)
        self.tick()
        self.tick()
        self.assertEqual(self.tasks()["missionA-fix"]["state"], "running")
        subprocess.run([*self.cli, "revoke-local", "missionA"], check=True)
        self.tick()
        self.assertTrue((self.runner.calls[1][1] / q.alethe.STOP_FILE).exists())
        saved = q.Queue(self.directory).data["grants"]["missionA"]
        self.assertEqual(saved["windows"]["chat_ref"], "thread/test")
        self.assertIn("revocation", saved)
        self.assertNotIn("envelope", saved)

    def test_delegated_cycle_with_bounded_authority(self):
        self.route["attempts"] = 1
        exchange = self.root / "exchange"
        self.config["delegation_exchange"] = str(exchange)
        self.config["tokens"] = self.project["tokens"] = 500
        self.write_config()
        token = "a" * 64
        default = dict(tier="T1", brief="fixed approved task", context=["report"])
        self.submit("grant1", action="grant", tokens=70, max_tasks=3, token_sha256=c.digest(token.encode()),
                    expires="2099-01-01T00:00:00Z",
                    templates=dict(initial=default, fix=dict(default, after="initial"),
                                   check=dict(default, after="fix")))
        root = exchange / "grant1"
        inbox, outbox = root / "inbox", root / "outbox"
        inbox.mkdir(parents=True)
        outbox.mkdir()

        def send(index, key, template=None, parent=None, credential=token):
            name = f"{index:032x}.json"
            request = dict(token=credential, id=key, action="submit" if template else "track",
                           template=template, parent=parent, brief="untrusted replacement")
            q.alethe.atomic_write_json(inbox / name, request)
            self.tick()
            return q.read_record(outbox / name)

        def finish(index, status):
            run = self.runner.calls[index][1]
            self.runner.finish(index, status)
            path = run / "workers/worker/outcome.json"
            outcome = q.read_record(path)
            outcome["metrics"] = dict(usage=dict(input_tokens=3, output_tokens=2, cached_input_tokens=0))
            q.alethe.atomic_write_json(path, outcome)
            self.tick()

        self.assertFalse(send(1, "task-a", "initial", credential="b" * 64)["ok"])
        self.assertTrue(send(2, "task-a", "initial")["ok"])
        plan = q.read_record(self.runner.calls[0][0])
        self.assertNotIn("untrusted replacement", plan["workers"][0]["task"])
        finish(0, "failed")
        credential = self.root / "credential"
        credential.write_text(token)
        response = json.loads(subprocess.check_output([
            sys.executable, "-I", "-B", q.SCRIPT.with_name("conductor.py"),
            "--exchange", exchange, "--grant", "grant1", "--credential", credential,
            "track", "task-a",
        ]))
        self.tick()
        tracked = q.read_record(outbox / response["pending"])
        self.assertEqual(tracked["task"]["state"], "failed")
        self.assertEqual(tracked["task"]["receipts"][0]["tokens"], 5)
        self.assertFalse(send(4, "task-b", "check", "task-a")["ok"])
        self.assertTrue(send(5, "task-b", "fix", "task-a")["ok"])
        finish(1, "succeeded")
        self.assertTrue(send(6, "task-c", "check", "task-b")["ok"])
        finish(2, "succeeded")
        self.assertFalse(send(7, "task-d", "initial")["ok"])
        self.assertNotIn(token, (self.directory / "queue.json").read_text())
        self.submit("grant1", action="revoke")
        self.assertFalse(send(8, "task-b")["ok"])

    def test_delegated_reservation_and_revocation(self):
        self.route["attempts"] = 1
        exchange = self.root / "exchange"
        self.config["delegation_exchange"] = str(exchange)
        self.config["tokens"] = self.project["tokens"] = 500
        self.write_config()
        token = "a" * 64
        self.submit("grant1", action="grant", tokens=60, max_tasks=2, token_sha256=c.digest(token.encode()),
                    expires="2099-01-01T00:00:00Z", templates=dict(
                        initial=dict(tier="T1", brief="fixed", context=["report"])))
        inbox = exchange / "grant1/inbox"
        inbox.mkdir(parents=True)
        (inbox.parent / "outbox").mkdir()
        for index in range(2):
            q.alethe.atomic_write_json(inbox / f"{index:032x}.json",
                                      dict(action="submit", id=f"task-{index}", template="initial", token=token))
        self.tick()
        self.assertEqual(len(self.runner.calls), 1)
        self.assertEqual(c.balance(self.tasks(), grant="grant1")["reserved"], 60)
        self.assertEqual(self.tasks()["task-1"]["reason"], "grant budget exhausted")
        self.submit("grant1", action="revoke")
        self.tick()
        self.assertEqual(self.tasks()["task-1"]["state"], "cancelled")
        self.assertTrue((self.runner.calls[0][1] / q.alethe.STOP_FILE).exists())

    def test_strict_handoff(self):
        path = self.root / "workers/worker/result.md"
        path.parent.mkdir(parents=True)
        fields = dict(resumo="ok", arquivos="", decisoes="", testes="cmd 0", limites="", proximo="")
        line = json.dumps(fields)
        tail = "\nSTATUS: DONE\nSUMMARY: ok"
        for bad in [line, line + tail + "\nmore", line + tail.replace("DONE", "UNKNOWN"),
                    line + tail.replace("ok", ""), json.dumps(dict(fields, extra="")) + tail,
                    json.dumps(dict(fields, testes=[])) + tail,
                    json.dumps(dict(fields, arquivos="á"*1100), ensure_ascii=False) + tail]:
            path.write_text(bad, encoding="utf-8")
            self.assertIsNone(c.handoff(self.root, "worker"))
        path.write_text(line + tail, encoding="utf-8")
        self.assertEqual(c.handoff(self.root, "worker")["fields"], fields)

    def test_pilot_bundle_and_scheduled_entry(self):
        import zipfile
        import xml.etree.ElementTree as ET
        archive = self.root / "bundle.zip"
        subprocess.run([sys.executable, "-I", "-B", q.SCRIPT.with_name("package_pilot.py"), archive],
                       check=True, stdout=subprocess.DEVNULL)
        distribution = self.root / "pilot with spaces"
        with zipfile.ZipFile(archive) as packed:
            manifest = json.loads(packed.read("manifest.json"))
            self.assertEqual(set(packed.namelist()), set(manifest) | {"manifest.json"})
            for name, pin in manifest.items():
                self.assertEqual(c.digest(packed.read(name)), pin)
            for host in (".agents", ".claude"):
                self.assertIn(host + "/skills/lia-conductor/SKILL.md", manifest)
            packed.extractall(distribution)
        script = distribution / "tools/alethe-queue/queue.py"
        cli = [sys.executable, "-I", "-B", script, "--dir", self.directory]
        xml = ET.fromstring(subprocess.check_output([*cli, "install-schedule"]))
        args = xml.findtext(".//{*}Arguments")
        self.assertIn(str(script), args)
        self.assertEqual(xml.findtext(".//{*}WorkingDirectory"), str(script.parent))
        # Run the generated arguments on an empty fixture, never register a task.
        self.assertEqual(subprocess.run(subprocess.list2cmdline([sys.executable]) + " " + args,
                                        cwd=script.parent).returncode, 0)
        script.with_name("conductor.py").rename(script.with_name("missing"))
        for command in ("tick", "install-schedule"):
            result = subprocess.run([*cli, command], capture_output=True)
            self.assertEqual(result.returncode, 2)
            self.assertIn(b"conductor.py", result.stderr)
