// A complete "Sign in with Zoiko iD" server in one file. Run: node examples/quickstart/app.js
// It reads the two files you downloaded from the console, from the config/ folder next to this file:
//   config/zoiko-id-connection.json   and, for a server app,   config/private-key.pem
// Nothing is typed into an env file or on the command line.
import http from "node:http";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { ZoikoSignIn, ZoikoSignInError } from "../../src/index.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const configFile = path.join(dir, "config", "zoiko-id-connection.json");
const zoiko = await ZoikoSignIn.fromFiles({ configFile }); // finds config/private-key.pem by itself

const port = new URL(zoiko.config.redirect_uris[0]).port;
const waiting = new Map(); // state -> session. Keep this in your own session store in a real app.
let idToken = null; // the signed-in person's ID token, needed to sign them out. One person only: this is a demo.
const returnTo = process.env.ZOIKO_SIGNED_OUT_URL; // optional: an "after sign-out" address registered for the app

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const page = (html, code = 200) => { res.writeHead(code, { "content-type": "text/html; charset=utf-8" }); res.end(html); };
    try {
      if (url.pathname === "/") return page(`<a href="/login">Sign in with Zoiko iD</a>`);
      if (url.pathname === "/login") {
        const { url: next, session } = await zoiko.startSignIn({ scope: "openid email" });
        waiting.set(session.state, session);
        res.writeHead(302, { location: next });
        return res.end();
      }
      if (url.pathname === "/callback") {
        const session = waiting.get(url.searchParams.get("state"));
        waiting.delete(url.searchParams.get("state"));
        const { claims, userinfo, tokens } = await zoiko.finishSignIn(url.searchParams, session);
        idToken = tokens.id_token;
        return page(`<h1>Signed in</h1><p><a href="/logout">Sign out</a></p><pre>${JSON.stringify({ claims, userinfo }, null, 2).replace(/</g, "&lt;")}</pre>`);
      }
      if (url.pathname === "/logout") {
        const next = await zoiko.signOutUrl({ idToken, returnTo });
        idToken = null; // forget the person in this app as well
        res.writeHead(302, { location: next });
        return res.end();
      }
      page("Not found", 404);
    } catch (e) {
      page(`Sign-in did not finish: ${e instanceof ZoikoSignInError ? e.code : "unexpected error"}`, 400);
    }
  })
  .listen(Number(port), "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
