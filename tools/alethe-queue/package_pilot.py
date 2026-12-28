"""Build a reproducible offline pilot, excluding credentials, profiles and queue data."""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[2]
TOOLS = "tools/alethe-queue/"
SKILL = ".agents/skills/lia-conductor/SKILL.md"
FILES = [TOOLS + name for name in ("queue.py", "conductor.py", "studio_gate.py", "CONDUCTOR.md", "README.md")]
FILES += [".agents/skills/alethe/" + name for name in
          ("LICENSE", "scripts/orchestrate.py", "playbooks.yaml", "prices.json", "SKILL.md")]
FILES += [SKILL, ".agents/skills/lia-agent-orchestration/SKILL.md"]


def build(target):
    files = {name: (ROOT / name).read_bytes().replace(b"\r\n", b"\n") for name in FILES}
    for data in files.values():
        data.decode("utf-8")
    for name in (SKILL, FILES[-1]):
        files[name.replace(".agents/", ".claude/")] = files[name]
    hashes = {key: hashlib.sha256(data).hexdigest() for key, data in files.items()}
    files["manifest.json"] = json.dumps(hashes, sort_keys=True, indent=2).encode()
    with zipfile.ZipFile(target, "x") as archive:
        for name, data in sorted(files.items()):
            archive.writestr(zipfile.ZipInfo(name), data, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(target) as archive:
        if set(archive.namelist()) != set(files) or any(archive.read(n) != b for n, b in files.items()):
            raise ValueError("pilot verification failed")
    return hashes


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path)
    print(json.dumps(build(parser.parse_args().target), indent=2))
