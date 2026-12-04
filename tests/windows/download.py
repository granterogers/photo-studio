# Downloads one file the way AI Toolkit downloads model weights (its own resolver, into MODELS_PATH).
# Run with PYTHONPATH set to an unpacked AI Toolkit and MODELS_PATH set as Photo Studio sets it.
import os
import sys

from toolkit.models.v2.resolver import resolve_comfy_candidates

repo, rel = sys.argv[1], sys.argv[2]
print("MODELS_PATH", os.environ["MODELS_PATH"], flush=True)
path = resolve_comfy_candidates([rel], repo_id=repo)
print("DOWNLOADED", path, os.path.getsize(path), flush=True)
