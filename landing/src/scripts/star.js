// Optical study of the Northstar mark. Its rim follows the two Beziers from the brand SVG.
export function sculpture(canvas) {
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: true,
    depth: true,
    preserveDrawingBuffer: true,
  });
  if (!gl) return;
  const vs = `
    attribute vec3 pos,nor;
    uniform vec3 tilt;
    varying vec3 local,normal,world;
    mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
    vec3 applyRotation(vec3 v){
      v.yz=rot(tilt.x)*v.yz;
      v.zx=rot(tilt.y)*v.zx;
      v.xy=rot(tilt.z)*v.xy;
      return v;
    }
    void main(){
      local=pos;
      world=applyRotation(pos);
      normal=applyRotation(nor);
      gl_Position=vec4(world.xy*.937,-world.z*.5,1.-.068*world.z);
    }`;
  const fs = `
    precision highp float;
    varying vec3 local,normal,world;
    uniform float tm,blink,joy;
    uniform vec2 look;
    float sat(float v){return clamp(v,0.,1.);}
    float gauss(float x){return exp(-x*x);}
    float ell(vec2 p,vec2 size){vec2 n=p/size;return exp(-dot(n,n));}
    float beam(vec2 p,vec2 center,vec2 size,float angle) {
      vec2 dir=vec2(cos(angle),sin(angle));
      vec2 q=p-center;
      vec2 z=vec2(dot(q,dir),dot(q,vec2(-dir.y,dir.x)))/size;
      return pow(dot(z*z,z*z),.25);
    }
    float cap(vec2 p,float h,float w){p.y-=clamp(p.y,-h,h);return length(p)-w;}
    void main(){
      vec3 n=normalize(normal);
      vec3 v=normalize(vec3(-world.xy*.066,1.));
      vec3 r=reflect(-v,n);
      vec3 inside=refract(-v,n,.69);
      float f=sat(dot(n,v));
      float edge=1.-f;
      vec2 p=local.xy;
      float drift=.034*sin(tm*1.36);
      float y=p.y+(p.x*.19)+.15*n.y;
      vec3 deep=vec3(.108,.145,.84), azure=vec3(.12,.46,1.);
      vec3 ice=vec3(.35,.94,1.);
      vec3 rose=vec3(.995,.45,.88);
      vec3 c=mix(deep,azure,smoothstep(-.53,.2,y));
      c=mix(c,vec3(.51,.88,1.),smoothstep(.01,.94,y+.15*p.x));
      c=mix(c,vec3(.35,.09,.81),.8*smoothstep(.24,.78,-y));
      c+=vec3(.032,.04,.15);
      float s=p.y-.18*p.x+inside.x*.25+.13*sin(4.*p.x-.8+drift*6.);
      c=mix(c,vec3(.075,.13,.83),.46*ell(p-vec2(-.27,-.21),vec2(.34,.36)));
      c=mix(c,vec3(.45,.25,1.),.50*ell(p-vec2(.33,-.11),vec2(.25,.49)));
      c+=vec3(.02,.24,.20)*ell(p-vec2(-.25,.30),vec2(.37,.28));
      c+=vec3(.13,.15,.024)*ell(p-vec2(.1,.34),vec2(.19,.4));
      c+=vec3(.10,.04,.14)*gauss((s+.31)/.20);
      // Caustics from a soft blue cyclorama and a rising peach strip.
      float h=n.y+.13*sin(n.x*5.+tm*.54)-drift;
      float wave=n.y+.12*n.x+.08*sin(p.x*8.-tm*.63);
      c=mix(c,vec3(.14,.83,1.),.66*gauss((h+.53)/.107)*(1.-smoothstep(.04,.14,p.x)));
      c=mix(c,rose,.86*gauss((wave+.54)/.15)*smoothstep(-.3,.1,p.x));
      c+=vec3(.40,.24,.06)*gauss((wave+.62)/.064);
      c=mix(c,vec3(.27,.07,.82),.75*smoothstep(.36,.75,length(n.xy)));
      c=mix(c,vec3(.025,.12,.49),.50*gauss((f-.59)/.11));
      float a=atan(n.y,n.x)+.23*sin(.75*tm)+.5*p.y;
      vec3 spectrum=.58+.44*cos(vec3(0.,2.,4.)+a*3.+f*13.);
      vec3 env=mix(ice,rose,smoothstep(-.8,.9,n.x-n.y*.5));
      c=mix(c,spectrum,.50*gauss((f-.43)/.12));
      c+=env*.58*gauss((f-.40)/.10);
      c=mix(c,vec3(.08,.11,.39),.72*gauss((f-.25)/.05));
      c+=spectrum*gauss((f-.17)/.039);
      c=mix(c,vec3(.94,.99,1.),.98*sqrt(sat(1.-f*4.8)));
      c+=vec3(.55,.74,1.)*gauss((f-.056)/.03);
      // Bright prismatic refractions along the lower edge
      float arc=dot(n,normalize(vec3(.16,.96,.0)))+.078*cos(n.x*8.0+tm*.44);
      float band=arc+.042*sin(10.*p.x+1.7+tm*.4);
      c=mix(c,vec3(.99,.57,.9),.43*gauss((arc+.35)/.16));
      c+=vec3(.48,.34,.15)*gauss((band+.46)/.05);
      c+=vec3(.26,.3,.15)*gauss((band+.50)/.028);
      c+=vec3(.40,.26,.18)*gauss((f-.57)/.035)*smoothstep(.05,.35,abs(n.y));
      c=mix(c,vec3(.09,.14,.59),.4*gauss((f-.52)/.021));
      c=mix(c,vec3(.32,.71,1.),.25*gauss((n.y+.28)/.28));
      c+=vec3(.1,.12,.12)*gauss((n.y-.07+n.x*.25)/.23);
      // Reflected strips and skylight roll across the curved surface.
      vec2 q=n.xy+.038*world.xy;
      float arch=abs(q.y-.55+.31*q.x*q.x-.10*q.x);
      float box=beam(q,vec2(-.27,.45),vec2(.245,.049),.54);
      float small=beam(q,vec2(-.50,.23),vec2(.108,.024),.94);
      float bar=beam(q,vec2(.45,.42),vec2(.33,.051),-.99);
      c+=vec3(.37,.38,.40)*gauss((box)/1.95)+vec3(.28,.19,.28)*gauss(bar/1.7);
      c+=vec3(.1,.12,.14)*gauss((arch)/.05);
      c+=vec3(.36,.4,.38)*gauss((q.x+.6+.12*sin(6.*p.y))/.065);
      c+=vec3(.16,.24,.39)*gauss((n.x+.50)/.077);
      c=mix(c,vec3(.94,.985,1.),.9*(1.-smoothstep(.73,1.05,box)));
      c=mix(c,vec3(1.),.9*(1.-smoothstep(.72,1.16,small)));
      c=mix(c,vec3(1.,.88,.87),.75*(1.-smoothstep(.56,1.08,bar)));
      c+=vec3(.34,.15,.08)*gauss((q.x-.54+.32*q.y-.09*sin(p.y*8.))/.04);
      c+=vec3(.09,.08,.16)*ell(q-vec2(.03,.25),vec2(.27,.18));
      float sheen=.94*sin(tm*.58);
      c+=vec3(.13,.18,.23)*gauss((q.x-.35*q.y-sheen)/.085)*gauss(sheen/.5);
      // Embossed, blinking face in the surface's local coordinates.
      if(local.z>0.){
        vec2 face=(p-look)*.96; face.y-=.038;
        vec2 eye=vec2(abs(face.x)-.202,face.y);
        float openness=1.-blink;
        float ew=.022+.027*openness;
        float height=.054*openness;
        float e=cap(eye,height,ew);
        float x=clamp(face.x,-.086,.086);
        vec2 mouth=vec2(face.x-x, face.y+.123+joy*.014-(5.9+joy*2.3)*x*x);
        float m=length(mouth)-.024;
        float d=min(m,e);
        float occlusion=min(cap(eye+vec2(0.,.012),height,ew),length(mouth+vec2(0.,.01))-.024);
        c*=1.-.29*gauss(max(0.,occlusion)/.016);
        vec3 ink=mix(vec3(.012,.025,.16),vec3(.048,.11,.33),(1.-smoothstep(-.048,.0,eye.y)));
        ink+=vec3(.085,.12,.25)*gauss((d+.009)/.008)*smoothstep(.0,.08,eye.y);
        vec2 shine=vec2(face.x-sign(face.x)*.202+.014,eye.y-height);
        ink+=vec3(.94,.98,1.)*ell(shine,vec2(.014,.023))*openness;
        ink+=vec3(.1,.12,.2)*ell(shine-vec2(.03,-.10),vec2(.019,.028))*openness;
        if(m<e)ink=vec3(.022,.036,.192)+vec3(.18,.2,.23)*gauss((mouth.y-.013)/.009);
        c=mix(c,ink,1.-smoothstep(-.003,.003,d));
      }
      gl_FragColor=vec4(c,1.);
    }`;
  const program = gl.createProgram();
  for (const [src, type] of [
    [vs, gl.VERTEX_SHADER],
    [fs, gl.FRAGMENT_SHADER],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program));
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGLRenderingContext.useProgram selects a shader program and requires a working WebGL context.
  gl.useProgram(program);

  const pi = Math.PI,
    tau = 2 * pi;
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M50 1 Q55 1 60 9 C69 25 74 32 91 40 Q99 45 99 50");
  const radius = [];
  for (let i = 0, L = path.getTotalLength(); i <= 400; i++) {
    const p = path.getPointAtLength((i * L) / 400),
      x = (p.x - 50) / 49,
      y = (50 - p.y) / 49;
    radius.push([Math.atan2(x, y), Math.hypot(x, y)]);
  }
  const rad = (angle) => {
    angle = (angle + tau) % (pi / 2);
    let lo = 0,
      hi = 400;
    while (hi - lo > 1) {
      const mid = (hi + lo) >> 1;
      if (radius[mid][0] <= angle) lo = mid;
      else hi = mid;
    }
    return (
      radius[lo][1] +
      ((radius[hi][1] - radius[lo][1]) * (angle - radius[lo][0])) / (radius[hi][0] - radius[lo][0])
    );
  };
  function pt(a, b) {
    const rho = Math.sin(b),
      s = rad(a),
      k = 1 - (1 - rho * rho) ** 2;
    const l = rho * (0.835 + (s - 0.835) * k);
    return [l * Math.sin(a), l * Math.cos(a), Math.cos(b) * (0.435 - 0.13 * (s - 0.8) * rho * rho)];
  }
  const verts = [],
    idx = [];
  const cut = 208,
    seg = 76;
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  for (let j = 0; j <= seg; j++)
    for (let i = 0; i < cut; i++) {
      const a = (i * tau) / cut,
        b = Math.max(0.0001, Math.min(pi - 0.0001, (j * pi) / seg)),
        d = 0.006;
      const S = pt(a, b),
        dx = sub(pt(a + d, b), pt(a - d, b)),
        dy = sub(pt(a, b + d), pt(a, b - d));
      const n = cross(dx, dy),
        l = Math.hypot(...n);
      verts.push(...S, ...n.map((v) => v / l));
      const x = j * cut + i,
        y = j * cut + ((i + 1) % cut);
      if (j < seg) idx.push(x, y, x + cut, y, y + cut, x + cut);
    }
  for (const [target, data] of [
    [gl.ARRAY_BUFFER, new Float32Array(verts)],
    [gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx)],
  ]) {
    gl.bindBuffer(target, gl.createBuffer());
    gl.bufferData(target, data, gl.STATIC_DRAW);
  }
  for (const [name, offset] of [
    ["pos", 0],
    ["nor", 12],
  ]) {
    const l = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, offset);
  }
  const [tilt, tm, blink, look, joy] = ["tilt", "tm", "blink", "look", "joy"].map((name) =>
    gl.getUniformLocation(program, name),
  );
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  return function draw(t, tx = 0, ty = 0, spin = 0, wink = 0, happy = 0) {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(tm, t);
    gl.uniform1f(blink, wink);
    gl.uniform1f(joy, happy);
    gl.uniform2f(look, 0.042 * tx, -0.035 * ty);
    gl.uniform3f(
      tilt,
      0.075 + 0.14 * ty + 0.051 * Math.sin(t * 1.55),
      -0.1 + 0.27 * tx + 0.106 * Math.sin(t * 0.97) + spin,
      -0.198 + 0.045 * Math.sin(t * 1.35) + 0.07 * ty - 0.09 * tx,
    );
    gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
  };
}
