/*
 * Living background: sky gradient, sun / moon / clouds / fog and a canvas
 * for rain, snow, stars and lightning. Driven by WeatherEffects.set().
 */
(() => {
  "use strict";

  const sky = document.getElementById("sky");
  const decor = document.getElementById("decor");
  const canvas = document.getElementById("fx");
  const flash = document.getElementById("flash");
  const ctx = canvas.getContext("2d");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");

  let W = 0, H = 0, dpr = 1;
  let cfg = null;
  let drops = [], flakes = [], stars = [], bolts = [], splashes = [], motes = [], shooting = null;

  // The cursor (or a finger) is part of the weather: an umbrella in the rain,
  // a hand through the snow, a constellation-maker at night.
  const pointer = { x: -9999, y: -9999, on: false };
  const UMBRELLA = 95;
  window.addEventListener("pointermove", (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.on = true;
  }, { passive: true });
  document.addEventListener("pointerleave", () => (pointer.on = false));
  window.addEventListener("blur", () => (pointer.on = false));
  window.addEventListener("pointerup", (e) => { if (e.pointerType === "touch") pointer.on = false; });

  // In a storm, clicking the open sky calls lightning down on that spot.
  window.addEventListener("pointerdown", (e) => {
    if (!cfg || cfg.kind !== "storm" || motion.matches) return;
    if (e.target.closest("button, a, input, .card, .suggestions")) return;
    strike(performance.now(), e.clientX, e.clientY);
  });
  let raf = 0, last = 0, nextFlash = 0, nextShooting = 0;

  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ------------------------------------------------------------- sky */
  function setSky(theme) {
    if (sky.dataset.theme === theme) return;
    sky.dataset.theme = theme;
    document.body.dataset.theme = theme;
    const layer = document.createElement("div");
    layer.className = `sky-layer sky--${theme}`;
    sky.appendChild(layer);
    requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add("is-visible")));
    const old = [...sky.children].slice(0, -1);
    setTimeout(() => old.forEach((n) => n.remove()), 1800);
  }

  /* ----------------------------------------------------------- decor */
  function el(cls, style = {}) {
    const n = document.createElement("div");
    n.className = cls;
    Object.entries(style).forEach(([k, v]) => n.style.setProperty(k, v));
    return n;
  }

  function cloudCount({ kind, code, cloudCover }) {
    if (kind === "clear") return code === 1 ? 2 : 0;
    if (kind === "partly") return 4;
    if (kind === "fog") return 3;
    if (kind === "snow") return 5;
    if (kind === "storm" || kind === "rain" || kind === "freezing") return 7;
    if (kind === "drizzle") return 6;
    return clamp(Math.round((cloudCover ?? 80) / 12), 4, 8);
  }

  function buildDecor(c) {
    const set = el("decor-set");
    const golden = c.theme === "dawn" || c.theme === "dusk";
    const showBody = ["clear", "partly"].includes(c.kind);

    if (showBody && c.isDay) set.append(el(golden ? "sun sun--low" : "sun"));
    if (showBody && !c.isDay) set.append(el("moon"));

    const dark = ["rain", "storm", "freezing", "drizzle"].includes(c.kind);
    const n = cloudCount(c);
    for (let i = 0; i < n; i++) {
      const dur = rand(70, 150);
      set.append(
        el(`cloud${dark ? " cloud--dark" : ""}${c.isDay ? "" : " cloud--night"}`, {
          "--top": `${rand(-4, c.kind === "partly" ? 38 : 48).toFixed(1)}%`,
          "--s": rand(0.6, 1.5).toFixed(2),
          "--o": rand(0.45, dark ? 0.95 : 0.85).toFixed(2),
          "--dur": `${dur.toFixed(0)}s`,
          "--delay": `${(-rand(0, dur)).toFixed(0)}s`,
        })
      );
    }

    if (c.kind === "fog") {
      for (let i = 0; i < 3; i++) {
        set.append(el("fog-layer", { "--i": i, "--dur": `${40 + i * 18}s` }));
      }
    }

    const old = [...decor.children];
    decor.appendChild(set);
    requestAnimationFrame(() => requestAnimationFrame(() => set.classList.add("is-visible")));
    old.forEach((n) => {
      n.classList.remove("is-visible");
      setTimeout(() => n.remove(), 1600);
    });
  }

  /* ---------------------------------------------------------- canvas */
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (cfg) seed();
  }

  // Scale particle counts to the screen so phones aren't overloaded.
  const density = (n) => Math.round(n * clamp((W * H) / (1440 * 900), 0.35, 1.4));

  function seed() {
    const { kind, intensity, isDay } = cfg;
    drops = [];
    flakes = [];
    stars = [];
    bolts = [];
    splashes = [];
    motes = [];

    // Dust drifting in the sunlight on dry days.
    if (isDay && ["clear", "partly", "cloudy"].includes(kind)) {
      const count = density(kind === "clear" ? 55 : kind === "partly" ? 35 : 15);
      for (let i = 0; i < count; i++) {
        motes.push({ x: rand(0, W), y: rand(0, H), r: rand(0.8, 2.4), vx: rand(-8, 8), vy: rand(-6, 4), ph: rand(0, 6.3), a: rand(0.25, 0.6) });
      }
    }

    const rainCount = { drizzle: [90, 150, 210], rain: [140, 260, 420], storm: [260, 380, 480], freezing: [90, 140, 200] }[kind];
    if (rainCount) {
      const count = density(rainCount[intensity - 1] || rainCount[1]);
      for (let i = 0; i < count; i++) drops.push(newDrop(true));
    }

    const snowCount = { snow: [70, 150, 260], freezing: [30, 50, 70] }[kind];
    if (snowCount) {
      const count = density(snowCount[intensity - 1] || snowCount[1]);
      for (let i = 0; i < count; i++) flakes.push(newFlake(true));
    }

    if (!isDay && ["clear", "partly", "cloudy"].includes(kind)) {
      const count = density(kind === "clear" ? 170 : kind === "partly" ? 90 : 25);
      for (let i = 0; i < count; i++) {
        stars.push({
          x: Math.random() * W,
          y: Math.random() * H * 0.75,
          r: rand(0.4, 1.5),
          a: rand(0.3, 0.9),
          tw: rand(0.6, 2.2),
          ph: rand(0, Math.PI * 2),
        });
      }
    }
  }

  function newDrop(anywhere) {
    const drizzle = cfg.kind === "drizzle";
    const len = drizzle ? rand(6, 11) : rand(12, 24) + cfg.intensity * 3;
    return {
      x: rand(-W * 0.3, W * 1.05),
      y: anywhere ? rand(-H, H) : rand(-80, -len),
      len,
      v: drizzle ? rand(420, 620) : rand(900, 1400) + cfg.intensity * 120,
      a: drizzle ? rand(0.18, 0.35) : rand(0.25, 0.55),
      w: drizzle ? 1 : rand(1, 1.6),
    };
  }

  function newFlake(anywhere) {
    return {
      x: rand(0, W),
      y: anywhere ? rand(-H, H) : rand(-30, -5),
      r: rand(1.2, 3.6),
      v: rand(35, 95),
      sway: rand(10, 35),
      ph: rand(0, Math.PI * 2),
      a: rand(0.55, 0.95),
    };
  }

  function makeBolt(tx, ty) {
    const pts = [];
    const aimed = tx != null;
    const endY = aimed ? ty : H * rand(0.45, 0.75);
    let x = aimed ? tx + rand(-120, 120) : rand(W * 0.15, W * 0.85);
    let y = 0;
    pts.push([x, y]);
    while (y < endY) {
      y = Math.min(endY, y + rand(18, 46));
      // steer towards the target as the bolt comes down
      x += rand(-38, 38) + (aimed ? (tx - x) * 0.25 : 0);
      pts.push([x, y]);
    }
    if (aimed) {
      pts[pts.length - 1] = [tx, ty];
      for (let i = 0; i < 14; i++) {
        const a = rand(Math.PI, Math.PI * 2);
        const v = rand(80, 260);
        splashes.push({ x: tx, y: ty, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.3, 0.6), spark: true });
      }
    }
    return { pts, life: 0.25 };
  }

  function strike(now, tx, ty) {
    bolts.push(makeBolt(tx, ty));
    flash.classList.remove("is-flashing");
    void flash.offsetWidth;
    flash.classList.add("is-flashing");
    nextFlash = now + rand(3500, 9000) / cfg.intensity;
  }

  function frame(now) {
    raf = 0;
    if (!cfg || document.hidden) return;
    const dt = Math.min((now - (last || now)) / 1000, 0.05);
    last = now;
    ctx.clearRect(0, 0, W, H);

    // stars
    for (const s of stars) {
      const a = s.a * (0.65 + 0.35 * Math.sin(now / 1000 * s.tw + s.ph));
      ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // constellations: stars near the cursor join up
    if (stars.length && pointer.on) {
      const near = stars.filter((s) => Math.hypot(s.x - pointer.x, s.y - pointer.y) < 170);
      ctx.lineWidth = 0.8;
      for (let i = 0; i < near.length; i++) {
        for (let j = i + 1; j < near.length; j++) {
          const d = Math.hypot(near[i].x - near[j].x, near[i].y - near[j].y);
          if (d < 95) {
            const fade = 1 - Math.hypot((near[i].x + near[j].x) / 2 - pointer.x, (near[i].y + near[j].y) / 2 - pointer.y) / 170;
            ctx.strokeStyle = `rgba(200,215,255,${(0.5 * fade * (1 - d / 95)).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(near[i].x, near[i].y);
            ctx.lineTo(near[j].x, near[j].y);
            ctx.stroke();
          }
        }
      }
    }

    // sunlit dust that swirls away from the cursor
    for (const m of motes) {
      m.ph += dt * 0.6;
      let vx = m.vx + Math.sin(m.ph) * 6, vy = m.vy + Math.cos(m.ph * 0.8) * 5;
      if (pointer.on) {
        const dx = m.x - pointer.x, dy = m.y - pointer.y, d = Math.hypot(dx, dy);
        if (d < 140 && d > 0.1) {
          const push = (1 - d / 140) * 220;
          vx += (dx / d) * push - (dy / d) * push * 0.6;
          vy += (dy / d) * push + (dx / d) * push * 0.6;
        }
      }
      m.x += vx * dt;
      m.y += vy * dt;
      if (m.x < -10) m.x = W + 10; else if (m.x > W + 10) m.x = -10;
      if (m.y < -10) m.y = H + 10; else if (m.y > H + 10) m.y = -10;
      const g = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 3);
      g.addColorStop(0, `rgba(255,244,214,${m.a})`);
      g.addColorStop(1, "rgba(255,244,214,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r * 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // shooting star, clear nights only
    if (stars.length && cfg.kind === "clear") {
      if (!shooting && now > nextShooting) {
        shooting = { x: rand(W * 0.2, W), y: rand(0, H * 0.3), vx: -rand(500, 800), vy: rand(180, 300), life: 1 };
        nextShooting = now + rand(6000, 14000);
      }
      if (shooting) {
        const s = shooting;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.life -= dt * 1.4;
        const g = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * 0.15, s.y - s.vy * 0.15);
        g.addColorStop(0, `rgba(255,255,255,${Math.max(s.life, 0)})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - s.vx * 0.15, s.y - s.vy * 0.15);
        ctx.stroke();
        if (s.life <= 0) shooting = null;
      }
    }

    // rain: slanted by the real wind speed
    if (drops.length) {
      const slant = clamp(cfg.windKmh / 70, 0.04, 0.55);
      ctx.lineCap = "round";
      for (const d of drops) {
        d.y += d.v * dt;
        d.x += d.v * slant * dt;
        ctx.strokeStyle = `rgba(200,225,255,${d.a})`;
        ctx.lineWidth = d.w;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - d.len * slant, d.y - d.len);
        ctx.stroke();
        if (pointer.on) {
          // the cursor is an umbrella: drops that hit its canopy burst into splashes
          const dx = d.x - pointer.x, dy = d.y - pointer.y;
          if (dy < 10 && dy > -UMBRELLA && Math.hypot(dx, dy) < UMBRELLA) {
            if (Math.random() < 0.5) {
              const out = Math.atan2(dy, dx);
              for (let k = 0; k < 2; k++) {
                const a = out + rand(-0.6, 0.6), v = rand(60, 160);
                splashes.push({ x: d.x, y: d.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, life: rand(0.25, 0.5) });
              }
            }
            Object.assign(d, newDrop(false));
            continue;
          }
        }
        if (d.y - d.len > H || d.x > W + 40) Object.assign(d, newDrop(false));
      }
    }

    // splashes and sparks
    if (splashes.length) {
      for (const p of splashes) {
        p.life -= dt;
        p.vy += 520 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.fillStyle = p.spark ? `rgba(225,235,255,${clamp(p.life * 2, 0, 1)})` : `rgba(210,230,255,${clamp(p.life * 1.6, 0, 0.8)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.spark ? 1.6 : 1.2, 0, Math.PI * 2);
        ctx.fill();
      }
      splashes = splashes.filter((p) => p.life > 0);
    }

    // snow
    if (flakes.length) {
      const drift = clamp(cfg.windKmh / 3, 0, 40);
      for (const f of flakes) {
        f.y += f.v * dt;
        f.ph += dt;
        f.x += (Math.sin(f.ph) * f.sway + drift) * dt;
        if (pointer.on) {
          const dx = f.x - pointer.x, dy = f.y - pointer.y, d = Math.hypot(dx, dy);
          if (d < 110 && d > 0.1) {
            const push = (1 - d / 110) * 180 * dt;
            f.x += (dx / d) * push;
            f.y += (dy / d) * push;
          }
        }
        ctx.fillStyle = `rgba(255,255,255,${f.a})`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
        if (f.y > H + 10 || f.x > W + 20) Object.assign(f, newFlake(false));
        if (f.x < -20) f.x = W + 10;
      }
    }

    // lightning
    if (cfg.kind === "storm") {
      if (!nextFlash) nextFlash = now + rand(1500, 4000);
      if (now > nextFlash) strike(now);
      for (const b of bolts) {
        b.life -= dt;
        ctx.strokeStyle = `rgba(235,240,255,${clamp(b.life / 0.22, 0, 1)})`;
        ctx.lineWidth = 2.2;
        ctx.shadowColor = "rgba(180,200,255,0.9)";
        ctx.shadowBlur = 18;
        ctx.beginPath();
        b.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      bolts = bolts.filter((b) => b.life > 0);
    }

    const busy = stars.length || drops.length || flakes.length || motes.length || splashes.length || cfg.kind === "storm";
    if (busy) raf = requestAnimationFrame(frame);
  }

  function start() {
    cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
    ctx.clearRect(0, 0, W, H);
    if (motion.matches) return drawStill();
    raf = requestAnimationFrame(frame);
  }

  // With reduced motion: draw one calm frame (stars only), no animation.
  function drawStill() {
    for (const s of stars) {
      ctx.fillStyle = `rgba(255,255,255,${s.a})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* -------------------------------------------------------- public */
  function set(next) {
    const key = [next.theme, next.kind, next.intensity, next.code, Math.round(next.windKmh / 10)].join("|");
    const changed = !cfg || cfg.key !== key;
    cfg = { ...next, key };
    setSky(next.theme);
    if (!changed) return;
    buildDecor(next);
    nextFlash = 0;
    seed();
    start();
  }

  window.addEventListener("resize", () => {
    clearTimeout(resize.t);
    resize.t = setTimeout(() => {
      resize();
      if (cfg) start();
    }, 150);
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && cfg) start();
  });

  motion.addEventListener?.("change", () => cfg && start());

  resize();
  window.WeatherEffects = { set };
})();
