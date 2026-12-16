"""Pin the public fingerprint shown by setupShowBell. Never enter a private key."""
import os
import re
import subprocess
import sys
from pathlib import Path

if __name__ == "__main__":
    fp = (sys.argv[1] if len(sys.argv)==2 else input("ShowBell public fingerprint: ")).strip()
    if not re.fullmatch(r"[0-9a-f]{64}",fp):
        sys.exit("Use the public fingerprint from the Apps Script execution log.")
    sql = ("INSERT INTO mail_service(id,fingerprint) VALUES(1,'" + fp + "') ON CONFLICT(id) DO UPDATE "
           "SET fingerprint=excluded.fingerprint,heartbeat=0,remaining=0 WHERE fingerprint!=excluded.fingerprint")
    result = subprocess.run(["node","node_modules/wrangler/bin/wrangler.js","d1","execute",
                             "showbell-watches","--remote","--command",sql,"--yes"],
                            cwd=Path(__file__).resolve().parent,env={**os.environ,"WRANGLER_SEND_METRICS":"false"})
    sys.exit(result.returncode)
