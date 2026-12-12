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

  function render() {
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
