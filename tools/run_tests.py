#!/usr/bin/env python3
"""Unified parallel test runner for theta-protos.

Runs all tests/test_*.py scripts (plus optional offline evals and syntax checks)
and exits 0 iff every test passes.

Usage:
    python3 tools/run_tests.py              # run all tests in parallel
    python3 tools/run_tests.py --evals      # also run offline evals/run.py
    python3 tools/run_tests.py -k agent     # filter test files by substring
"""

import argparse
import concurrent.futures
import glob
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _run_one(path: str, timeout: int):
    t0 = time.monotonic()
    try:
        r = subprocess.run(
            [sys.executable, path],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        dt = time.monotonic() - t0
        return path, r.returncode, dt, r.stdout, r.stderr
    except subprocess.TimeoutExpired:
        return path, -1, time.monotonic() - t0, "", f"TIMEOUT after {timeout}s"


def main():
    ap = argparse.ArgumentParser(description="Run theta-protos test suite")
    ap.add_argument("-k", "--filter", default="", help="Only run test files containing this substring")
    ap.add_argument("-j", "--jobs", type=int, default=min(8, os.cpu_count() or 4), help="Parallel workers")
    ap.add_argument("--timeout", type=int, default=45, help="Per-file timeout in seconds")
    ap.add_argument("--evals", action="store_true", help="Also run offline evals/run.py")
    args = ap.parse_args()

    tests = sorted(glob.glob(os.path.join(ROOT, "tests", "test_*.py")))
    if args.filter:
        tests = [t for t in tests if args.filter.lower() in os.path.basename(t).lower()]
    if not tests:
        print("No matching test files.", file=sys.stderr)
        sys.exit(1)

    t0 = time.monotonic()
    passed, failed = [], []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.jobs)) as ex:
        futs = [ex.submit(_run_one, t, args.timeout) for t in tests]
        for f in concurrent.futures.as_completed(futs):
            path, rc, dt, out, err = f.result()
            rel = os.path.relpath(path, ROOT)
            if rc == 0:
                passed.append((rel, dt))
            else:
                failed.append((rel, rc, dt, out, err))
                print(f"FAIL {rel} (rc={rc}, {dt:.1f}s)")
                tail = [ln for ln in (out + "\n" + err).splitlines() if ln.strip()][-6:]
                for ln in tail:
                    print(f"     {ln}")

    total_dt = time.monotonic() - t0
    print(f"\nTests: {len(passed)}/{len(tests)} passed, {len(failed)} failed in {total_dt:.1f}s")

    if args.evals:
        print("\nRunning offline evals...")
        r = subprocess.run([sys.executable, os.path.join(ROOT, "evals", "run.py")], cwd=ROOT)
        if r.returncode != 0:
            print("FAIL evals/run.py")
            sys.exit(1)

    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
