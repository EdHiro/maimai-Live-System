import tempfile, subprocess, time, argparse
from pathlib import Path
edge=Path(r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')
root=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser()
parser.add_argument('--monitor',action='store_true')
parser.add_argument('--size',default='1440,810')
args=parser.parse_args()
url=(root/'index.html').as_uri()+('' if args.monitor else '?air=1')
output=root/'tests'/('monitor.png' if args.monitor else 'layout.png')
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    subprocess.run([edge,'--headless','--no-first-run','--disable-gpu','--inprivate','--disable-background-mode',
        '--disable-features=msEdgeStartupBoost,NoVarySearchCache',
        '--user-data-dir='+tmp,'--window-size='+args.size,'--virtual-time-budget=600',
        '--screenshot='+str(output),url],capture_output=True,timeout=25,check=True)
    time.sleep(.8)
