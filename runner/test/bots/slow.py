import json, sys, time
sys.stdin.readline()
for line in sys.stdin:
    t = json.loads(line)["tick"]
    if t == 5:
        time.sleep(0.05)
    print("1 0", flush=True)
