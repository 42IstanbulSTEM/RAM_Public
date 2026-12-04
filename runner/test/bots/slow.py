import json, sys, time
sys.stdin.readline()
for line in sys.stdin:
    t = json.loads(line)["tick"]
    if t == 5:
        time.sleep(1.0)
    print("1 0", flush=True)
