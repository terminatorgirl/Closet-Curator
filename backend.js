/* Backend adapter for GitHub Pages: Supabase accounts + shared database, optional Claude photo recognition.
   It exposes the same small API the app already uses (window.claude.use("user" | "db" | "sample")).
   If config.js isn't filled in, nothing is defined and the app runs in "this device only" mode. */
(function () {
  const C = window.CC_CONFIG || {};
  let resolveReady;
  window.claudeReady = new Promise(r => (resolveReady = r));
  const ok = C.SUPABASE_URL && C.SUPABASE_ANON_KEY && !/YOUR_/.test(C.SUPABASE_URL + C.SUPABASE_ANON_KEY) && window.supabase;
  if (!ok) { window.ccStatus = !window.supabase ? "the Supabase library did not load (check your connection or ad blocker)" : "config.js is missing or still has placeholder values"; resolveReady(); return; }

  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  let session = null;
  const esc = s => s.replace(/[\\%_]/g, m => "\\" + m);

  const db = {
    collection(path) {
      return {
        async get() {
          const p = esc(path);
          const { data, error } = await sb.from("docs").select("path,data").like("path", p + "/%").not("path", "like", p + "/%/%");
          if (error) throw error;
          return { docs: data.map(r => ({ id: r.path.slice(path.length + 1), data: () => r.data })) };
        }
      };
    },
    doc(path) {
      return {
        async set(obj) {
          const { error } = await sb.from("docs").upsert({ path, data: obj, updated_at: new Date().toISOString() });
          if (error) throw error;
        },
        async delete() {
          const { error } = await sb.from("docs").delete().eq("path", path);
          if (error) throw error;
        }
      };
    }
  };

  const user = {
    id: async () => (session ? session.user.id : null),
    can: async () => !!session
  };

  const toB64 = blob => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
  const sample = {
    limits: async () => ({ images: true }),
    json: async (prompt, opts = {}) => {
      const image = opts.images && opts.images[0] ? await toB64(opts.images[0]) : null;
      const r = await fetch(C.SUPABASE_URL + "/functions/v1/claude", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token, apikey: C.SUPABASE_ANON_KEY },
        body: JSON.stringify({ prompt, image })
      });
      if (!r.ok) throw new Error("ai " + r.status);
      return await r.json();
    }
  };

  window.claude = { use: async n => (n === "db" ? db : n === "user" ? user : n === "sample" ? (C.AI_FUNCTION ? sample : null) : null) };
  window.claudeSignOut = async () => { await sb.auth.signOut(); location.reload(); };

  function gate() {
    return new Promise(done => {
      const st = document.createElement("style");
      st.textContent = `#authgate{position:fixed;inset:0;z-index:300;display:grid;place-items:center;padding:16px;background:var(--bg,#fbf1ec);font-family:"Times New Roman",Times,serif;color:var(--ink,#4a2c3a)}
#authgate form{width:min(380px,100%);background:var(--card,#fffaf7);border:1px solid var(--line,#efd5d3);border-radius:6px;padding:22px;box-shadow:0 10px 28px rgba(150,70,100,.18)}
#authgate h2{margin:0 0 8px;font-size:1.6rem;color:var(--acc,#e0607e)}
#authgate label{display:block;margin-top:12px;font-weight:700}
#authgate input{display:block;width:100%;margin-top:4px;padding:10px;font:inherit;border:1px solid var(--line,#efd5d3);border-radius:4px;background:var(--card,#fffaf7);color:inherit}
#authgate .row{display:flex;gap:8px;margin-top:16px;flex-wrap:wrap}
#authgate button{font:inherit;font-weight:700;padding:10px 16px;border-radius:4px;border:1px solid var(--acc,#e0607e);background:var(--acc,#e0607e);color:#fff;cursor:pointer}
#authgate button.alt{background:transparent;color:var(--acc,#e0607e)}
#authgate button.lnk{border:0;background:none;color:inherit;text-decoration:underline;padding:10px 0;font-weight:400}
#authgate p{margin:0;min-height:1.4em}`;
      document.head.appendChild(st);
      const d = document.createElement("div");
      d.id = "authgate";
      d.innerHTML = `<form novalidate><h2>Closet Curator</h2><p id="agm" role="status">Sign in or create an account to keep your closet and add friends.</p>
<label>Email<input id="age" type="email" autocomplete="email"></label>
<label>Password<input id="agp" type="password" autocomplete="current-password"></label>
<div class="row"><button type="submit">Sign in</button><button type="button" class="alt" id="agu">Create account</button></div>
<button type="button" class="lnk" id="agr">Forgot password?</button></form>`;
      document.body.appendChild(d);
      const $ = s => d.querySelector(s), msg = t => ($("#agm").textContent = t);
      const creds = () => ({ email: $("#age").value.trim(), password: $("#agp").value });
      const finish = s => { session = s; d.remove(); st.remove(); done(); };
      $("form").addEventListener("submit", async e => {
        e.preventDefault();
        const { data, error } = await sb.auth.signInWithPassword(creds());
        if (error) msg(error.message); else finish(data.session);
      });
      $("#agu").addEventListener("click", async () => {
        const c = creds();
        if (c.password.length < 6) { msg("Use a password with at least 6 characters."); return; }
        const { data, error } = await sb.auth.signUp(c);
        if (error) msg(error.message);
        else if (data.session) finish(data.session);
        else msg("Check your email to confirm your account, then sign in.");
      });
      $("#agr").addEventListener("click", async () => {
        const email = $("#age").value.trim();
        if (!email) { msg("Type your email first."); return; }
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split("#")[0] });
        msg(error ? error.message : "Password reset email sent.");
      });
    });
  }

  (async () => {
    const { data } = await sb.auth.getSession();
    session = data.session;
    sb.auth.onAuthStateChange((ev, s) => {
      session = s;
      if (ev === "SIGNED_OUT") location.reload();
      if (ev === "PASSWORD_RECOVERY") {
        const p = prompt("Choose a new password (at least 6 characters)");
        if (p && p.length >= 6) sb.auth.updateUser({ password: p }).then(r => alert(r.error ? r.error.message : "Password updated."));
      }
    });
    if (!session) await gate();
    resolveReady();
  })();
})();
