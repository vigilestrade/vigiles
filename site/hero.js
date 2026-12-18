// Brings the captain to life: the torch burns, the cloak and crest move in the wind, the fire lights his armour.
(() => {
  const box = document.querySelector('.captain'), img = box && box.querySelector('img'); if (!img || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = document.createElement('canvas'), gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false }); if (!gl) return;
  const VS = 'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x*.5+.5,.5-a.y*.5);gl_Position=vec4(a,0.,1.);}';
  const FS = `precision highp float;varying vec2 v;uniform sampler2D T;uniform float t;
  float h(vec2 q){return fract(sin(dot(q,vec2(127.1,311.7)))*43758.5453);}
  float n(vec2 q){vec2 i=floor(q),f=fract(q);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
  void main(){
    float fire=smoothstep(.135,.04,v.y)*smoothstep(.5,.36,v.x);
    vec2 d=vec2(n(vec2(v.x*9.,v.y*17.+t*2.3))-.5+(n(vec2(v.x*22.,v.y*34.+t*4.1))-.5)*.5,(n(vec2(v.x*12.+7.,v.y*13.+t*2.9))-.5)*.75)*.052*fire;
    float cape=smoothstep(.37,.04,v.x)*smoothstep(.43,.62,v.y)*smoothstep(1.,.82,v.y);
    float ph=v.y*8.5-t*1.5+v.x*6.;d+=vec2(sin(ph)*.013+sin(ph*2.1+1.)*.004,cos(ph*.8)*.006)*cape;
    float cr=smoothstep(.13,.0,distance(vec2(v.x,v.y*1.6),vec2(.70,.56)));d+=vec2(sin(t*2.1+v.y*26.)*.007,0.)*cr;
    vec4 c=texture2D(T,clamp(v+d,0.,1.));
    float fl=n(vec2(t*5.,1.))*.6+n(vec2(t*11.,4.))*.4;
    float lit=exp(-distance(vec2(v.x*.63,v.y),vec2(.12,.08))*3.2);
    c.rgb*=1.+(fl-.5)*(.16*lit+.5*fire);
    gl_FragColor=c;}`;
  const sh = (k, s) => { const o = gl.createShader(k); gl.shaderSource(o, s); gl.compileShader(o); return o; }, p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return; gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); const l = gl.getAttribLocation(p, 'a'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
  const ut = gl.getUniformLocation(p, 't'); let lost = false; cv.addEventListener('webglcontextlost', () => { lost = true; box.classList.remove('alive'); cv.remove(); });
  function size() { const r = Math.min(devicePixelRatio || 1, 1.75); cv.width = box.clientWidth * r; cv.height = box.clientHeight * r; gl.viewport(0, 0, cv.width, cv.height); }
  let last = 0; function frame(t) { if (lost) return; requestAnimationFrame(frame); if (document.hidden || scrollY > innerHeight * 1.05 || t - last < 24) return; last = t; gl.uniform1f(ut, t / 1000); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  img.decode().then(() => { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); for (const [k, x] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, x); box.insertBefore(cv, img); size(); addEventListener('resize', size); box.classList.add('alive'); requestAnimationFrame(frame); }).catch(() => {});
})();
