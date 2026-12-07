"""Tiny stdio MCP client for OpenSpriteLab's osl-mcp."""
import json, subprocess, sys, base64, os
BIN = os.environ.get("OSL_MCP", os.path.expanduser("~/projects/uxcentury/OpenSpriteLab/target/release/osl-mcp"))
class OSL:
    def __init__(self, file):
        self.p = subprocess.Popen([BIN, "--file", file], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.n = 0
        self.req("initialize", {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "aster-build", "version": "1"}})
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n"); self.p.stdin.flush()
    def req(self, method, params):
        self.n += 1
        self.p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}) + "\n"); self.p.stdin.flush()
        while True:
            line = self.p.stdout.readline()
            if not line: raise RuntimeError("osl-mcp closed")
            m = json.loads(line)
            if m.get("id") == self.n:
                if "error" in m: raise RuntimeError(m["error"])
                return m["result"]
    def call(self, tool, **args):
        r = self.req("tools/call", {"name": tool, "arguments": args})
        texts = [c.get("text", "") for c in r.get("content", []) if c.get("type") == "text"]
        imgs = [c for c in r.get("content", []) if c.get("type") == "image"]
        if r.get("isError"): raise RuntimeError(f"{tool}: {' '.join(texts)}")
        return " ".join(texts), imgs
    def save_image(self, imgs, path):
        with open(path, "wb") as f: f.write(base64.b64decode(imgs[0]["data"]))
if __name__ == "__main__":
    o = OSL(sys.argv[1])
    tools = o.req("tools/list", {})["tools"]
    for t in tools:
        if t["name"] in sys.argv[2:]: print(json.dumps(t, indent=1)[:3000])
    print([t["name"] for t in tools])
