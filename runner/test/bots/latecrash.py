import json, sys, time
sys.stdin.readline()
for line in sys.stdin:
    if json.loads(line)["tick"] == 5:
        # Takes longer than a tick to die, like a Python traceback on a busy machine.
        time.sleep(0.3)
        raise SystemExit(1)
    print("1 0", flush=True)
