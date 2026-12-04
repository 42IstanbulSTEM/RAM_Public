import sys
sys.stdin.readline()
for line in sys.stdin:
    sys.stdout.write("1 0\n")  # never flushed: the runner never sees it
