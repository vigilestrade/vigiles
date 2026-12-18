// The painting behind the page. Five frescoes: dusk, night, the patrol in the street, the watchtower, dawn. Scrolling burns one away to
// reveal the next: the Vigiles were Rome's firefighters. Falls back to a plain image when WebGL is missing.
(() => {
  const cv = document.getElementById('fresco'), fb = document.getElementById('fallback'), ec = document.getElementById('embers');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, small = innerWidth < 760;
  const files = ['dusk', 'night', 'street', 'tower', 'dawn'].map((n) => `/assets/${n}${small ? '-m' : ''}.webp`);
  const S = { p: 0, dim: 0, wash: 0, tp: 0, tdim: 0, twash: 0, mx: 0.5, my: 0.4, tmx: 0.5, tmy: 0.4 };
  const focus = [0.5, 0.5, 0.2, 0.2, 0.5];          // which part of each painting a narrow screen shows
  const keys = [...document.querySelectorAll('[data-p]')];
  const lerp = (a, b, t) => a + (b - a) * t;

  function read() {
    // blend the scene values of the two sections whose centres surround the middle of the screen
    const mid = innerHeight / 2; let a = null, b = null;
    for (const el of keys) { const r = el.getBoundingClientRect(); const top = r.top, bot = r.bottom; const c = { el, top, bot }; if (top <= mid) a = c; else { b = c; break; } }
    const v = (c) => ({ p: +c.el.dataset.p, dim: +c.el.dataset.dim, wash: +c.el.dataset.wash });
    const A = v(a || b), B = b ? v(b) : A;
    // inside a section hold its values; near its lower edge move toward the next one
    const edge = Math.min(innerHeight * 0.75, a ? (a.bot - a.top) * 0.44 : 1e9); let t = 0;   // never burns while a section is centred
    if (a && b) t = Math.min(1, Math.max(0, 1 - (b.top - mid) / edge));
    t = t * t * (3 - 2 * t);
    S.tp = lerp(A.p, B.p, t); S.tdim = lerp(A.dim, B.dim, t); S.twash = lerp(A.wash, B.wash, t);
    const light = S.twash > 0.3; document.body.classList.toggle('light', light);
    window.dispatchEvent(new CustomEvent('scene', { detail: S }));
  }

  // ------------------------------------------------------------ embers
  const ex = ec.getContext('2d'); let EW = 0, EH = 0, sparks = [];
  function spark(x, y, f) { if (sparks.length < 170) sparks.push({ x, y, vx: (Math.random() - 0.5) * 0.5, vy: -0.5 - Math.random() * 1.3, l: 1, d: 0.004 + Math.random() * 0.01, r: 0.7 + Math.random() * 1.7, f }); }
  function embers(t) {
    ex.clearRect(0, 0, EW, EH);
    const flare = document.querySelector('.flare'), r = flare && flare.getBoundingClientRect();
    if (r && r.bottom > 0 && Math.random() < 0.42) spark(r.left + r.width / 2 + (Math.random() - 0.5) * r.width * 0.18, r.top + r.height / 2, 1);
    const b = S.p % 1, burning = b > 0.06 && b < 0.94; if (burning) for (let i = 0; i < 2; i++) spark(Math.random() * EW, EH * (0.35 + Math.random() * 0.7), 1.2);
    sparks = sparks.filter((s) => s.l > 0);
    for (const s of sparks) { s.x += s.vx + Math.sin(t / 500 + s.y / 40) * 0.35; s.y += s.vy; s.l -= s.d; ex.globalAlpha = Math.max(0, s.l) * 0.9; ex.fillStyle = s.l > 0.6 ? '#ffd98a' : '#e8702a'; ex.beginPath(); ex.arc(s.x, s.y, s.r * s.f, 0, 6.283); ex.fill(); }
    ex.globalAlpha = 1;
  }

  const gl = cv.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  let off = false;
  const plain = () => { if (off) return; off = true; document.body.classList.add('nogl'); const f = () => { read(); const w = `rgba(236,222,198,${S.twash})`, k = `rgba(18,11,6,${S.tdim * 0.85})`; fb.style.backgroundImage = `linear-gradient(${w},${w}),linear-gradient(${k},${k}),url(${files[Math.round(S.tp)]})`; }; addEventListener('scroll', f, { passive: true }); addEventListener('resize', f); f(); };
  if (!gl) return plain();

  const VS = 'attribute vec2 a;varying vec2 v;void main(){v=a*.5+.5;gl_Position=vec4(a,0.,1.);}';
  const FS = `precision highp float;varying vec2 v;uniform sampler2D A,B;uniform float p,dim,wash,time,asp,fa,fb;uniform vec2 m;
  float h(vec2 q){return fract(sin(dot(q,vec2(127.1,311.7)))*43758.5453);}
  float n(vec2 q){vec2 i=floor(q),f=fract(q);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
  float fbm(vec2 q){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*n(q);q=q*2.03+7.1;a*=.5;}return s;}
  vec2 cover(vec2 u,float foc){float ia=1.7778;vec2 s=asp>ia?vec2(1.,ia/asp):vec2(asp/ia,1.);float e=s.x*.47+.012;vec2 c=vec2(clamp(foc,min(e,.5),max(1.-e,.5)),asp>ia?.46:.5);vec2 r=(u-.5)*s*.94+c;return r;}
  void main(){
    vec2 q=v*vec2(asp,1.);
    vec2 drift=vec2(fbm(v*2.6+vec2(time*.018,0.))-.5,fbm(v*2.6+vec2(4.,time*.014))-.5)*.011*smoothstep(.16,.55,v.y);
    vec2 par=(m-.5)*vec2(-.012,.009);
    vec2 ua=cover(v+drift+par,fa),ub=cover(v+drift+par,fb);ua.y=1.-ua.y;ub.y=1.-ub.y;
    vec3 a=texture2D(A,ua).rgb,b=texture2D(B,ub).rgb;
    float f=fbm(q*2.3)*.72+fbm(q*9.)*.2+(1.-v.y)*.16;f=(f-.16)/.78;
    float t=p*1.36-.18;
    float burnt=smoothstep(t-.012,t+.012,f);
    vec3 c=mix(b,a,burnt);
    float on=step(.001,p)*step(p,.999);
    float ed=f-t;
    float char_=smoothstep(.16,.0,ed)*step(0.,ed)*on;c*=mix(1.,.16,char_);
    float glow=exp(-abs(ed)*75.)*on;float fl=.72+.28*n(q*14.+vec2(0.,-time*2.4));
    c+=(vec3(1.,.42,.1)*glow*1.35+vec3(1.,.82,.42)*pow(glow,5.))*fl;
    float d=distance(v*vec2(asp,1.),vec2(m.x,m.y)*vec2(asp,1.));
    float lamp=exp(-d*d*6.5);
    float k=1.-dim*(1.-lamp*.42);
    c=mix(c*k,c*k*vec3(1.1,.98,.84),dim*.35);
    c+=vec3(.16,.075,.02)*lamp*dim*.55;
    vec2 w=v-.5;c*=1.-dot(w,w)*.62*(1.-wash);
    float g=h(gl_FragCoord.xy+fract(time)*61.)-.5;
    float pl=fbm(q*5.5)*.055+fbm(q*31.)*.035;
    vec3 plaster=vec3(.925,.872,.775)-pl;
    c=mix(c,plaster,wash);
    c+=g*.022;
    gl_FragColor=vec4(c,1.);}`;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
  cv.addEventListener('webglcontextlost', plain);
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return plain(); gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {}; for (const n of ['A', 'B', 'p', 'dim', 'wash', 'time', 'asp', 'fa', 'fb', 'm']) U[n] = gl.getUniformLocation(pr, n);
  gl.uniform1i(U.A, 0); gl.uniform1i(U.B, 1);
  read();
  const tex = files.map((src, i) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([23, 17, 11]));
    const im = new Image(); im.onload = () => { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im); for (const [k, val] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, val); if (i === Math.floor(S.tp)) document.body.classList.add('lit'); dirty = true; }; // the first two paintings load at once, the rest when the page is quiet
    if (i < 2 || i === Math.ceil(S.tp) || i === Math.floor(S.tp)) im.src = src; else addEventListener('load', () => setTimeout(() => { im.src = src; }, 300 * i)); return t;
  });
  let dirty = true;
  function size() {
    const d = Math.min(devicePixelRatio || 1, small ? 1.25 : 1.5); cv.width = innerWidth * d; cv.height = innerHeight * d; gl.viewport(0, 0, cv.width, cv.height);
    EW = innerWidth; EH = innerHeight; ec.width = EW; ec.height = EH; read(); dirty = true;
  }
  addEventListener('resize', size); addEventListener('scroll', () => { read(); dirty = true; }, { passive: true });
  if (matchMedia('(pointer:fine)').matches) addEventListener('pointermove', (e) => { S.tmx = e.clientX / innerWidth; S.tmy = 1 - e.clientY / innerHeight; });
  let last = 0;
  function frame(t) {
    if (off) return; requestAnimationFrame(frame); if (document.hidden) return;
    if (small && t - last < 30) return; last = t;
    const k = calm ? 1 : 0.11; S.p += (S.tp - S.p) * k; S.dim += (S.tdim - S.dim) * k; S.wash += (S.twash - S.wash) * k; S.mx += (S.tmx - S.mx) * 0.06; S.my += (S.tmy - S.my) * 0.06;
    if (Math.abs(S.p - S.tp) < 0.0006) S.p = S.tp;
    if (calm && !dirty) return; dirty = false;
    const i = Math.min(files.length - 2, Math.floor(S.p)), f = S.p - i;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex[i]); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex[i + 1]);
    gl.uniform1f(U.p, f); gl.uniform1f(U.dim, S.dim); gl.uniform1f(U.wash, S.wash); gl.uniform1f(U.time, calm ? 0 : t / 1000); gl.uniform1f(U.asp, innerWidth / innerHeight); gl.uniform1f(U.fa, focus[i]); gl.uniform1f(U.fb, focus[i + 1]); gl.uniform2f(U.m, S.mx, S.my);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!calm) embers(t);
  }
  size(); S.p = S.tp; S.dim = S.tdim; S.wash = S.twash; requestAnimationFrame(frame);
  window.FRESCO = S;
})();
