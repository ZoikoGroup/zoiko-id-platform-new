/*! Zoiko iD verification embed (CR-186). Add this one script to your page, create a session on YOUR server, and pass the launch link it returns:
 *
 *   <script src="https://YOUR-ZOIKO-ID-ADDRESS/embed/zoiko-verify.js"></script>
 *   <div id="verify"></div>
 *   <script>
 *     const flow = ZoikoVerify.open({
 *       link: launchUrlFromYourServer,          // the launch_url your server got from POST /verification-sessions
 *       container: "#verify",                   // an element or a selector; omit it for a full-page overlay
 *       onEvent(e) { console.log(e); },         // { type: "ready" | "step" | "finished" | "error", ... }
 *     });
 *     // flow.close() removes it
 *   </script>
 *
 * Your page's address must be one of the "redirect origins" registered on the application, or the browser refuses to show the page.
 * The events only tell your page where the person is. The decision reaches you by the signed webhook and the API, never by this script.
 */
(function () {
  "use strict";
  var SOURCE = "zoiko-verify";
  var script = document.currentScript;
  var BASE = script && script.src ? new URL(script.src).origin : null;

  function tokenOf(link) {
    var value = String(link || "");
    var m = /(zvl_[A-Za-z0-9_-]{20,80})/.exec(value);
    return m ? m[1] : null;
  }

  function open(options) {
    options = options || {};
    var token = tokenOf(options.link);
    if (!BASE || !token) throw new Error("ZoikoVerify.open needs the launch link your server received.");
    var url = BASE + "/verify/session/" + token + "?embed=1&parent=" + encodeURIComponent(window.location.origin);

    var holder;
    var overlay = null;
    if (options.container) {
      holder = typeof options.container === "string" ? document.querySelector(options.container) : options.container;
      if (!holder) throw new Error("ZoikoVerify.open: the container was not found.");
    } else {
      overlay = document.createElement("div");
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", "Verify your identity");
      overlay.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:12px";
      holder = document.createElement("div");
      holder.style.cssText = "width:100%;max-width:640px;height:100%;max-height:820px;background:#fff;border-radius:16px;overflow:hidden";
      overlay.appendChild(holder);
      document.body.appendChild(overlay);
    }

    var frame = document.createElement("iframe");
    frame.src = url;
    frame.title = "Verify your identity";
    frame.setAttribute("allow", "camera"); // the page photographs a document and a face; the person is still asked by the browser
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.style.cssText = "width:100%;height:" + (options.container ? options.height || "720px" : "100%") + ";border:0;display:block";
    holder.appendChild(frame);

    function onMessage(ev) {
      // only the frame we made, from the address we opened, with our own shape
      if (ev.source !== frame.contentWindow || ev.origin !== BASE) return;
      var d = ev.data;
      if (!d || d.source !== SOURCE || d.version !== 1 || typeof d.type !== "string") return;
      if (typeof options.onEvent === "function") options.onEvent(d);
      if (d.type === "finished" && typeof options.onFinished === "function") options.onFinished(d);
    }
    window.addEventListener("message", onMessage);

    return {
      close: function () {
        window.removeEventListener("message", onMessage);
        if (frame.parentNode) frame.parentNode.removeChild(frame);
        if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
      },
    };
  }

  window.ZoikoVerify = { open: open };
})();
