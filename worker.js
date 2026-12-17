export default {
  async fetch(request, env) {
    const reqUrl = new URL(request.url);
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Expose-Headers": "Accept-Ranges, Content-Encoding, Content-Length, Content-Range, Content-Type"
    };

    if (reqUrl.pathname === "/proxy" || reqUrl.pathname === "/proxy/") {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: cors });
      }
      if (reqUrl.searchParams.get("ping") === "1") {
        return new Response("ok", { status: 200, headers: { ...cors, "Content-Type": "text/plain" } });
      }
      const target = reqUrl.searchParams.get("url") || "";
      if (!target.startsWith("http://") && !target.startsWith("https://")) {
        return new Response("Invalid url", { status: 400, headers: cors });
      }

      const fwd = new Headers({ "User-Agent": "Mozilla/5.0" });
      for (const h of ["range", "content-type", "pallycon-customdata-v2"]) {
        const v = request.headers.get(h);
        if (v) fwd.set(h, v);
      }
      if (request.method === "POST" && !fwd.has("content-type")) {
        fwd.set("content-type", "application/octet-stream");
      }

      try {
        const up = await fetch(target, {
          method: request.method,
          headers: fwd,
          body: request.method === "POST" ? await request.arrayBuffer() : undefined,
          redirect: "follow"
        });

        const ct = up.headers.get("content-type") || "application/octet-stream";
        const out = new Headers(cors);
        out.set("Content-Type", ct);
        for (const h of ["content-range", "accept-ranges"]) {
          const v = up.headers.get(h);
          if (v) out.set(h, v);
        }
        if (!up.headers.get("content-encoding")) {
          const cl = up.headers.get("content-length");
          if (cl) out.set("Content-Length", cl);
        }

        const lowUrl = target.split(/[?#]/)[0].toLowerCase();
        const lowCt = ct.toLowerCase();

        if (lowUrl.endsWith(".m3u8") || lowCt.includes("mpegurl")) {
          const text = await up.text();
          const base = reqUrl.origin;
          const toProxy = (u) => {
            try { return base + "/proxy?url=" + encodeURIComponent(new URL(u, target).toString()); }
            catch { return u; }
          };
          const rewritten = text.split("\n").map((line) => {
            const s = line.trim();
            if (!s) return line;
            if (s.startsWith("#")) return line.replace(/URI="([^"]+)"/g, (_, u) => 'URI="' + toProxy(u) + '"');
            return toProxy(s);
          }).join("\n");
          out.delete("Content-Length");
          out.set("Content-Type", "application/vnd.apple.mpegurl");
          return new Response(rewritten, { status: up.status, headers: out });
        }

        if (lowUrl.endsWith(".mpd") || lowCt.includes("dash+xml")) {
          let xml = await up.text();
          if (!/<BaseURL[\s>]/i.test(xml)) {
            const baseDir = target.slice(0, target.lastIndexOf("/") + 1).replace(/&/g, "&amp;");
            xml = xml.replace(/(<MPD\b[^>]*>)/i, "$1<BaseURL>" + baseDir + "</BaseURL>");
          }
          out.delete("Content-Length");
          out.set("Content-Type", "application/dash+xml");
          return new Response(xml, { status: up.status, headers: out });
        }

        return new Response(up.body, { status: up.status, headers: out });
      } catch (err) {
        return new Response(String(err), { status: 502, headers: cors });
      }
    }

    const assetRes = await env.ASSETS.fetch(request);
    const out = new Response(assetRes.body, assetRes);
    out.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    return out;
  }
};
