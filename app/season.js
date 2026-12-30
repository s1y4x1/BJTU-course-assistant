// Decorations belong to the full workspace, not its popup and side-panel copies.
(() => {
  if (popupMode || sidePanelView || window.top !== window) return;
  let scene;
  const tree = `<svg viewBox="0 0 120 158" aria-hidden="true">
    <defs>
      <linearGradient id="fir"><stop stop-color="#10634c"/><stop offset=".45" stop-color="#26a974"/><stop offset="1" stop-color="#064432"/></linearGradient>
      <g id="branch"><path fill="url(#fir)" d="M0 0 Q-13 28 -51 54 Q-40 61 -29 56 Q-19 66 -9 60 Q0 69 9 60 Q19 66 29 56 Q40 61 51 54 Q13 28 0 0"/>
        <path fill="none" stroke="#e3fff3" stroke-width="3" stroke-linecap="round" d="M-51 54 Q-40 61 -29 56 Q-19 66 -9 60 Q0 69 9 60 Q19 66 29 56 Q40 61 51 54"/>
        <path d="M-34 40 Q0 62 34 40" stroke="#ffd873" stroke-width="2" fill="none"/>
        <circle cx="-22" cy="49" r="4" fill="#fe4e55"/><circle cx="3" cy="54" r="4" fill="#ffd44d"/><circle cx="24" cy="47" r="4" fill="#87dbff"/>
      </g>
    </defs>
    <path fill="#8b472e" d="M53 119h14v30H53z"/><ellipse cx="60" cy="149" rx="42" ry="5" fill="#fff"/>
    <use href="#branch" transform="translate(60 68)"/><use href="#branch" transform="translate(60 47) scale(-.83 .83)"/>
    <use href="#branch" transform="translate(60 31) scale(.64)"/><use href="#branch" transform="translate(60 16) scale(-.47 .47)"/>
    <path class="season-star" fill="#ffe275" d="M60 1l4 9 10 1-8 7 2 10-8-5-8 5 2-10-8-7 10-1z"/>
  </svg>`;
  const lantern = `<svg viewBox="0 0 120 158" aria-hidden="true">
    <path stroke="#d49433" stroke-width="5" d="M60 0v30m0 80v37"/>
    <rect x="37" y="19" width="46" height="102" rx="6" fill="#c78a2f"/>
    <ellipse cx="60" cy="70" rx="55" ry="44" fill="#b01824"/>
    <ellipse cx="60" cy="70" rx="39" ry="44" fill="#ed3825" stroke="#ffcb61"/>
    <path fill="#e13924" d="M55 126h10l5 28H50z"/>
    <text x="60" y="87" text-anchor="middle" font-size="50" font-family="KaiTi,serif" fill="#ffdf83">福</text>
  </svg>`;

  // All active fireworks receive the same rAF timestamp. Sample each frame once.
  let lastFrame = 0, frameMs = 0, throttled = false, activeBursts = 0;
  function sampleFrame(now) {
    if (now === lastFrame) return;
    const delta = now - lastFrame;
    lastFrame = now;
    frameMs = delta > 500 ? 0 : .8*frameMs + .2*delta;
    throttled = frameMs > (throttled ? 36 : 45);
  }

  function burst(event) {
    if (!event.isTrusted || !event.isPrimary || event.button !== 0 || !BjtuMotion.isEnabled()) return;
    if (throttled && performance.now()-lastFrame < 500) return;
    if (event.clientX < 0 || event.clientX > innerWidth || event.clientY < 0 || event.clientY > innerHeight) return;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const scale = Math.min(devicePixelRatio, 2);
    canvas.width = canvas.height = Math.round(320 * scale);
    canvas.className = 'spring-firework';
    canvas.setAttribute('aria-hidden','true');
    const altitude = innerHeight - event.clientY;
    // Truncated normal launch position, without piling up at screen edges.
    const sigma = Math.min(innerWidth*.18, altitude*.45);
    let dx;
    do {
      dx = sigma * Math.sqrt(-2*Math.log(1-Math.random())) * Math.cos(2*Math.PI*Math.random());
    } while (event.clientX+dx < 0 || event.clientX+dx > innerWidth);
    canvas.style.left = event.clientX + 'px';
    canvas.style.top = event.clientY + 'px';
    scene.append(canvas);
    ctx.scale(scale, scale);
    ctx.translate(160,160);
    ctx.lineCap = 'round';
    const accent = ['#ff394e','#ff7628','#ff5795','#e02936'][Math.floor(Math.random()*4)];
    const sparks = Array.from({length:54}, (_,i) => {
      const angle = (i + Math.random()*.65) * Math.PI / 27;
      const radius = (i%3 ? 110 : 62) * (.8 + Math.random()*.35);
      return {x:radius*Math.cos(angle), y:radius*Math.sin(angle),
        color:i%3 ? accent : '#ffc136', life:.72 + Math.random()*.28};
    });
    const start = performance.now();
    if (!activeBursts++) lastFrame = start;
    const ascent = BjtuMotion.duration(900 * Math.sqrt(altitude / innerHeight));
    // Burst on the rising branch, with 20% of the mean upward speed left.
    const heightOffset = r => altitude*r*(.2 + .8*r);
    let glow;
    const duration = BjtuMotion.duration(1050);
    function draw(now) {
      const elapsed = Math.max(0, now-start);
      const t = (elapsed-ascent)/duration;
      if (!canvas.isConnected || t >= 1 || !BjtuMotion.isEnabled()) {
        if (--activeBursts === 0) {
          frameMs = 0;
          throttled = false;
        }
        glow?.remove();
        canvas.remove();
        return;
      }
      sampleFrame(now);
      ctx.clearRect(-160,-160,320,320);
      if (t < 0) {
        const remaining = 1-elapsed/ascent;
        const x = dx*remaining, y = heightOffset(remaining);
        canvas.style.transform = `translate(-50%,-50%) translate(${x}px,${y}px)`;
        const span = Math.min(1-remaining, .16, 140/Math.hypot(dx, altitude*(.2+.8*(2*remaining+.16))));
        ctx.beginPath();
        ctx.moveTo(0,0);
        for (let i=1;i<=26;i++) {
          const r = remaining + span*i/26;
          const tx = dx*r-x, ty = heightOffset(r)-y;
          ctx.lineTo(tx,ty);
          ctx.fillStyle = 'rgba(255,180,50,.65)';
          ctx.fillRect(tx+(Math.random()-.5)*i*.65,ty,1.6,3);
        }
        const end = remaining+span;
        const trail = ctx.createLinearGradient(0,0,dx*end-x,heightOffset(end)-y);
        trail.addColorStop(0,'#fff6ab');
        trail.addColorStop(.25,'#ffad25');
        trail.addColorStop(1,'transparent');
        ctx.strokeStyle = trail;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#fff7cd';
        ctx.beginPath();
        ctx.arc(0,0,3,0,Math.PI*2);
        ctx.fill();
        requestAnimationFrame(draw);
        return;
      }
      if (!glow) {
        canvas.style.removeProperty('transform');
        glow = document.createElement('div');
        glow.className = 'spring-sky-glow';
        glow.style.background = `radial-gradient(circle at ${event.clientX}px ${event.clientY}px,#fff4ba, ${accent}88 16%, transparent 58%)`;
        canvas.before(glow);
      }
      glow.style.opacity = .16*(1-t)**4;
      // The tails follow the same decelerating path as the sparks.
      const tail = Math.max(0,t-.055);
      const headRadius = 1-(1-t)**4, tailRadius = 1-(1-tail)**4;
      for (const spark of sparks) {
        if (t >= spark.life) continue;
        const fade = 1-t/spark.life;
        ctx.globalAlpha = Math.min(1,fade*2);
        ctx.strokeStyle = spark.color;
        ctx.lineWidth = 1+2*fade;
        ctx.beginPath();
        ctx.moveTo(spark.x*tailRadius,spark.y*tailRadius+32*tail*tail);
        ctx.lineTo(spark.x*headRadius,spark.y*headRadius+32*t*t);
        ctx.stroke();
        ctx.fillStyle = '#fff3af';
        ctx.fillRect(spark.x*headRadius-1,spark.y*headRadius+32*t*t-1,2,2);
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }

  function render() {
    document.removeEventListener('pointerdown', burst, true);
    const player = scene?.querySelector('audio');
    if (player) {
      player.pause();
      player.removeAttribute('src');
      player.load();
    }
    scene?.remove();
    scene = null;
    const skin = document.documentElement.dataset.skin;
    if (!['spring','christmas','sakura'].includes(skin)) return;
    const christmas = skin === 'christmas';
    scene = document.createElement('div');
    scene.className = 'season-scene';
    const flakes = document.createElement('div');
    flakes.className = 'season-flakes';
    flakes.setAttribute('aria-hidden','true');
    for (let i=0; i<(christmas ? 70 : 26); i++) {
      const flake = document.createElement('i');
      flake.style.left = Math.random()*100+'%';
      flake.style.width = 4+Math.random()*5+'px';
      flake.style.animationDuration = 8+Math.random()*10+'s';
      flake.style.animationDelay = -Math.random()*16+'s';
      flakes.append(flake);
    }
    scene.append(flakes);
    document.body.append(scene);
    if (skin === 'spring') document.addEventListener('pointerdown', burst, true);
    if (skin === 'sakura') return;
    const greeting = christmas ? 'Merry Christmas' : '新春快乐';
    const ornament = document.createElement('button');
    ornament.className = 'season-ornament';
    ornament.setAttribute('aria-label',greeting);
    ornament.innerHTML = christmas ? tree : lantern;
    const dialog = document.createElement('dialog');
    dialog.className = 'season-greeting';
    dialog.setAttribute('aria-label',greeting);
    const step = christmas ? .25 : .45;
    const letters = Array.from(greeting, (ch,i) =>
      `<tspan style="animation-delay:${i * step}s">${ch}</tspan>`).join('');
    dialog.innerHTML = `<svg viewBox="0 0 1400 260"><text x="700" y="175" text-anchor="middle"
      font-size="130" font-family="Brush Script MT,Segoe Script,KaiTi,cursive"
      fill="none" stroke="currentColor" stroke-width="2.5">${letters}</text></svg>`;
    ornament.onclick = () => dialog.showModal();
    dialog.onclick = () => dialog.close();
    scene.append(ornament,dialog);
    if (!christmas) return;
    const music = document.createElement('audio');
    music.controls = music.loop = true;
    music.preload = 'auto';
    music.volume = .35;
    music.title = 'Jingle Bells · Million Dollar Quartet';
    music.src = 'https://upload.wikimedia.org/wikipedia/commons/4/4e/JingleBells-Instrumental-.ogg';
    music.addEventListener('canplay', () => {
      if (music.isConnected) music.play().catch(() => {}); // Browser may require a user gesture.
    }, {once:true});
    scene.append(music);
    music.load();
  }
  window.addEventListener('bjtu-skin-change', render);
  render();
})();
