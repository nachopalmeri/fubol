# web/'s own reading of ffsubsync's log: offset and the confidence it assigns.
#   python -I tools/web-gate.py <subsync/app.py> <window seconds>  < log
import importlib.util
import json
import sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("subsync_app", sys.argv[1])
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)
offset, confidence, score = app._parse_output(sys.stdin.read(), int(sys.argv[2]))
print(json.dumps({"offset": offset, "confidence": confidence, "score": score}))
