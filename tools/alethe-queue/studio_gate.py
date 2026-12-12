"""Run the ten Lia Studio Alpha verification parts from an operator-selected checkout."""

import argparse
import os
from pathlib import Path
import subprocess
import sys


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    args = parser.parse_args(argv)
    checkout = args.checkout.resolve()
    verifier = checkout / "verify_alpha.py"
    if not verifier.is_file():
        parser.error("checkout must contain verify_alpha.py")
    env = {key: value for key, value in os.environ.items()
           if not key.upper().startswith(("GEMINI_", "GOOGLE_API", "ANTHROPIC_", "OPENAI_"))}
    for part in range(1, 11):
        print(f"Studio Alpha {part}/10", flush=True)
        try:
            result = subprocess.run([sys.executable, "-B", str(verifier), "--part", str(part)],
                                    cwd=checkout, env=env, check=False)
        except OSError:
            print(f"Studio Alpha: failed to start part {part}/10", file=sys.stderr)
            return 1
        if result.returncode != 0:
            return result.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main())
